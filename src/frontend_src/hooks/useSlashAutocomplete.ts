// src/frontend_src/hooks/useSlashAutocomplete.ts
//
// Shared state + keyboard handling for the slash-command dropdown.
// ChatInput and CompanionOverlay used to carry two diverging copies of this; both now use this hook
// together with <SlashAutocompleteMenu />.

import type React from 'react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { InteractionData, Character } from '../types';
import {
    computeSlashAutocomplete,
    commitSlashSelection,
    resolveSlashEnterAction,
    type AutocompleteOption,
    type SlashArg,
    type SlashCrumb,
} from '../utilities/slashCommandLogic';
import { useEntitiesStore } from './useEntitiesStore';

export interface UseSlashAutocompleteOptions {
    inputText: string;
    setInputText: (text: string) => void;
    interactionData: InteractionData | null;
    localProtagonist: Character | null;
    /** Set to false to switch the menu off entirely (e.g. video chat has no text input). */
    enabled?: boolean;
    /** Puts focus back into the input after a pick made with the mouse. */
    focusInput: () => void;
    /** Whether Enter may send the message right now (not loading, model ready, ...). */
    canSubmit: boolean;
    onSubmit: () => void;
}

export interface SlashMenuProps {
    /** Id of the listbox element. */
    id: string;
    listRef: React.RefObject<HTMLDivElement | null>;
    crumbs: SlashCrumb[];
    options: AutocompleteOption[];
    selectedIndex: number;
    /** The part of the typed text that matched, used to highlight option names. */
    highlight: string;
    activeArg?: SlashArg;
    getOptionId: (index: number) => string;
    onPick: (option: AutocompleteOption) => void;
    onHover: (index: number, e: React.MouseEvent) => void;
}

export interface SlashInputAriaProps {
    role?: React.AriaRole;
    'aria-autocomplete'?: 'list';
    'aria-expanded'?: boolean;
    'aria-controls'?: string;
    'aria-activedescendant'?: string;
}

export interface UseSlashAutocompleteResult {
    isOpen: boolean;
    menuProps: SlashMenuProps;
    /** Spread onto the <input>/<textarea>. Empty while the menu is closed so the field keeps its normal semantics. */
    inputAriaProps: SlashInputAriaProps;
    /** Call first in the input's onKeyDown. Returns true when the key was consumed. */
    handleKeyDown: (e: React.KeyboardEvent<HTMLElement>) => boolean;
}

type ScrollIntent = 'none' | 'keyboard' | 'reset';

export function useSlashAutocomplete({
    inputText, setInputText, interactionData, localProtagonist,
    enabled = true, focusInput, canSubmit, onSubmit,
}: UseSlashAutocompleteOptions): UseSlashAutocompleteResult {
    const listId = useId();
    const listRef = useRef<HTMLDivElement>(null);
    const lastPointer = useRef<{ x: number; y: number } | null>(null);
    const scrollIntent = useRef<ScrollIntent>('none');

    const [selectedIndex, setSelectedIndex] = useState(0);
    const [hasNavigated, setHasNavigated] = useState(false);
    const [lastResetKey, setLastResetKey] = useState('');
    const [dismissedText, setDismissedText] = useState<string | null>(null);

    // Live entity additions should refresh the list while the user is typing a command.
    const isSlashInput = inputText.trimStart().startsWith('/');
    const entitiesVersion = useEntitiesStore(s => (isSlashInput ? s : null));

    const computed = useMemo(
        () => computeSlashAutocomplete(inputText, interactionData, localProtagonist),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [inputText, interactionData, localProtagonist, entitiesVersion],
    );
    const { crumbs, options, isComplete, isSlash, activeIndex, currentQuery, effectiveQuery, activeArg } = computed;

    // Escape hides the menu until the text changes again.
    if (dismissedText !== null && dismissedText !== inputText) setDismissedText(null);
    const isDismissed = dismissedText !== null && dismissedText === inputText;

    const isOpen = enabled && isSlash && !isComplete && !isDismissed;

    // A new list (different level, different matches) starts at its first row again.
    const resetKey = isOpen
        ? `${crumbs.map(c => c.label).join('|')}|${activeIndex}|${effectiveQuery}|${options.length}|${options[0]?.value ?? ''}`
        : '';
    if (resetKey !== lastResetKey) {
        setLastResetKey(resetKey);
        setSelectedIndex(0);
        setHasNavigated(false);
        scrollIntent.current = resetKey ? 'reset' : 'none';
    }

    const safeIndex = options.length === 0 ? 0 : Math.min(selectedIndex, options.length - 1);

    // Keep the highlighted row visible. Only keyboard moves and list resets scroll; hovering never does,
    // otherwise a list scrolling under a resting mouse pointer would keep stealing the selection.
    useEffect(() => {
        if (!isOpen) return;
        const list = listRef.current;
        if (!list) return;
        const intent = scrollIntent.current;
        scrollIntent.current = 'none';
        if (intent === 'none') return;
        if (intent === 'reset') {
            list.scrollTop = 0;
            return;
        }
        const row = list.querySelector<HTMLElement>(`[data-slash-index="${safeIndex}"]`);
        if (!row) return;
        const top = row.offsetTop;
        const bottom = top + row.offsetHeight;
        if (top < list.scrollTop) list.scrollTop = top;
        else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    }, [isOpen, safeIndex, resetKey]);

    const commit = useCallback((option: AutocompleteOption) => {
        setInputText(commitSlashSelection(option, inputText, activeIndex));
        focusInput();
    }, [setInputText, inputText, activeIndex, focusInput]);

    const move = (delta: 1 | -1) => {
        if (options.length === 0) return;
        scrollIntent.current = 'keyboard';
        setHasNavigated(true);
        setSelectedIndex((safeIndex + delta + options.length) % options.length);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>): boolean => {
        if (!isOpen || e.nativeEvent.isComposing) return false;

        if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) {
            e.preventDefault();
            move(1);
            return true;
        }
        if (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) {
            e.preventDefault();
            move(-1);
            return true;
        }
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            const action = resolveSlashEnterAction({
                options, selectedIndex: safeIndex, effectiveQuery, activeArg, hasNavigated,
            });
            if (action.kind === 'apply') commit(action.option);
            else if (canSubmit) onSubmit();
            return true;
        }
        if (e.key === 'Escape') {
            e.preventDefault();
            setDismissedText(inputText);
            return true;
        }
        if (e.key === 'Backspace' && currentQuery === '' && activeIndex > 0) {
            // Nothing typed for this level yet: step back one level instead of deleting a single character.
            e.preventDefault();
            const parts = inputText.split(/\s+/).filter(p => p.length > 0);
            parts.pop();
            setInputText(parts.length > 0 ? `${parts.join(' ')} ` : '/');
            return true;
        }
        return false;
    };

    const getOptionId = useCallback((index: number) => `${listId}-opt-${index}`, [listId]);

    const onHover = useCallback((index: number, e: React.MouseEvent) => {
        const last = lastPointer.current;
        lastPointer.current = { x: e.clientX, y: e.clientY };
        if (last && last.x === e.clientX && last.y === e.clientY) return; // content moved, the pointer did not
        scrollIntent.current = 'none';
        setSelectedIndex(index);
    }, []);

    // For entity lists the match applies to the part after the last comma only.
    const highlight = effectiveQuery.includes(',')
        ? effectiveQuery.slice(effectiveQuery.lastIndexOf(',') + 1)
        : effectiveQuery;

    const inputAriaProps: SlashInputAriaProps = isOpen
        ? {
            role: 'combobox',
            'aria-autocomplete': 'list',
            'aria-expanded': true,
            'aria-controls': listId,
            'aria-activedescendant': options.length > 0 ? getOptionId(safeIndex) : undefined,
        }
        : {};

    return {
        isOpen,
        menuProps: {
            id: listId,
            listRef,
            crumbs,
            options,
            selectedIndex: safeIndex,
            highlight,
            activeArg,
            getOptionId,
            onPick: commit,
            onHover,
        },
        inputAriaProps,
        handleKeyDown,
    };
}