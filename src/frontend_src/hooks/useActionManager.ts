import { useState, useEffect, useCallback, useRef } from 'react';
import type { InterjectableActions } from '../types';
import { loadInterjectableActions, saveInterjectableActions } from '../storages/serverStorage';

export function useActionManager(addToast?: (msg: string, type: 'success' | 'error' | 'info') => void) {
    const [allActions, setAllActions] = useState<InterjectableActions>({});
    const [actionsLoading, setActionsLoading] = useState(true);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const loaded = await loadInterjectableActions();
                if (!cancelled) setAllActions(loaded);
            } catch (e) {
                console.warn('Failed to load interjectable actions:', e);
            } finally {
                if (!cancelled) setActionsLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, []);

    const actionsSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const scheduleActionsSave = useCallback((actionsToSave: InterjectableActions) => {
        if (actionsSaveTimerRef.current !== null) clearTimeout(actionsSaveTimerRef.current);
        actionsSaveTimerRef.current = setTimeout(() => {
            actionsSaveTimerRef.current = null;
            saveInterjectableActions(actionsToSave).catch(e =>
                console.warn('Failed to save interjectable actions:', e)
            );
        }, 500);
    }, []);

    useEffect(() => {
        return () => { 
            if (actionsSaveTimerRef.current !== null) clearTimeout(actionsSaveTimerRef.current); 
        };
    }, []);

    const incrementActionCount = useCallback(async (label: string) => {
        setAllActions(prev => {
            const next = { ...prev, [label]: (prev[label] ?? 0) + 1 };
            scheduleActionsSave(next);
            return next;
        });
    }, [scheduleActionsSave]);

    const handleAddAction = useCallback((label: string) => {
        const trimmed = label.trim();
        if (!trimmed) return;
        if (trimmed in allActions) {
            addToast?.(`Action "${trimmed}" already exists.`, 'info');
            return;
        }
        const next = { ...allActions, [trimmed]: 0 };
        setAllActions(next);
        scheduleActionsSave(next);
        addToast?.(`Added action "${trimmed}".`, 'success');
    }, [allActions, addToast, scheduleActionsSave]);

    const handleDeleteAction = useCallback((label: string) => {
        setAllActions(prev => {
            const { [label]: _, ...next } = prev;
            scheduleActionsSave(next);
            return next;
        });
        addToast?.(`Removed action "${label}".`, 'info');
    }, [addToast, scheduleActionsSave]);

    return {
        allActions,
        actionsLoading,
        incrementActionCount,
        handleAddAction,
        handleDeleteAction,
    };
}