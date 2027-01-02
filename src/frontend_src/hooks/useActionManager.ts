// src/frontend_src/hooks/useActionManager.ts

import { useEffect, useCallback, useRef } from 'react';
import type { InterjectableActions } from '../types';
import { saveInterjectableActions } from '../storages/serverStorage';
import { useRuntimeStore } from './useRuntimeStore';

export function useActionManager(
    addToast?: (msg: string, type: 'success' | 'error' | 'info') => void,
) {
    const allActions = useRuntimeStore((s) => s.actions);
    const actionsLoading = useRuntimeStore((s) => !s.isReady);

    const addToastRef = useRef(addToast);
    useEffect(() => {
        addToastRef.current = addToast;
    }, [addToast]);

    const notify = useCallback(
        (msg: string, type: 'success' | 'error' | 'info') => {
            const fn = addToastRef.current ?? useRuntimeStore.getState().addToast;
            fn?.(msg, type);
        },
        [],
    );

    const actionsSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pendingActionsRef = useRef<InterjectableActions | null>(null);

    const scheduleActionsSave = useCallback(
        (actionsToSave: InterjectableActions) => {
            pendingActionsRef.current = actionsToSave;
            if (actionsSaveTimerRef.current !== null) {
                clearTimeout(actionsSaveTimerRef.current);
            }
            actionsSaveTimerRef.current = setTimeout(() => {
                actionsSaveTimerRef.current = null;
                const snapshot = pendingActionsRef.current;
                pendingActionsRef.current = null;
                if (!snapshot) return;
                saveInterjectableActions(snapshot).catch((e) =>
                    console.warn('Failed to save interjectable actions:', e),
                );
            }, 500);
        },
        [],
    );

    // Flush any debounced save on unmount so recent increments/edits are never dropped
    useEffect(() => {
        return () => {
            if (actionsSaveTimerRef.current !== null) {
                clearTimeout(actionsSaveTimerRef.current);
                actionsSaveTimerRef.current = null;
            }
            if (pendingActionsRef.current) {
                const snapshot = pendingActionsRef.current;
                pendingActionsRef.current = null;
                saveInterjectableActions(snapshot).catch((e) =>
                    console.warn('Failed to flush interjectable actions:', e),
                );
            }
        };
    }, []);

    const incrementActionCount = useCallback(
        async (label: string) => {
            const prev = useRuntimeStore.getState().actions;
            const next: InterjectableActions = {
                ...prev,
                [label]: (prev[label] ?? 0) + 1,
            };
            useRuntimeStore.getState().setActions(next);
            scheduleActionsSave(next);
        },
        [scheduleActionsSave],
    );

    const handleAddAction = useCallback(
        (label: string) => {
            const trimmed = label.trim();
            if (!trimmed) return;
            const prev = useRuntimeStore.getState().actions;
            if (trimmed in prev) {
                notify(`Action "${trimmed}" already exists.`, 'info');
                return;
            }
            const next: InterjectableActions = { ...prev, [trimmed]: 0 };
            useRuntimeStore.getState().setActions(next);
            scheduleActionsSave(next);
            notify(`Added action "${trimmed}".`, 'success');
        },
        [notify, scheduleActionsSave],
    );

    const handleDeleteAction = useCallback(
        (label: string) => {
            const prev = useRuntimeStore.getState().actions;
            if (!(label in prev)) return;
            const { [label]: _, ...next } = prev;
            useRuntimeStore.getState().setActions(next);
            scheduleActionsSave(next);
            notify(`Removed action "${label}".`, 'info');
        },
        [notify, scheduleActionsSave],
    );

    return {
        allActions,
        actionsLoading,
        incrementActionCount,
        handleAddAction,
        handleDeleteAction,
    };
}