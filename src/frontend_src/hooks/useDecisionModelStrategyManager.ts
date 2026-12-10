// src/frontend_src/hooks/useDecisionModelStrategyManager.ts

import { useState, useEffect } from 'react';
import type { DecisionModelStrategy } from '../types';
import {
    loadAllRawDecisionModelStrategies,
    saveRawDecisionModelStrategy,
    deleteRawDecisionModelStrategy,
    saveRawSessionData,
} from '../storages/serverStorage';
import { useChatStore } from './useChatStore';

export function useDecisionModelStrategyManager() {
    const [strategies, setStrategies] = useState<DecisionModelStrategy[]>([]);
    const [isLoading, setIsLoading] = useState(true);

    const refresh = async () => {
        setIsLoading(true);
        try {
            const data = await loadAllRawDecisionModelStrategies();
            setStrategies(data);
        } catch (error) {
            console.error("Failed to load decision model strategies", error);
        } finally {
            setIsLoading(false);
        }
    };

    const saveStrategy = async (strategy: DecisionModelStrategy) => {
        try {
            await saveRawDecisionModelStrategy(strategy);
            await refresh();
            const state = useChatStore.getState();
            if (state.selectedDecisionModelStrategyId === strategy.id || state.activeDecisionModelStrategy?.id === strategy.id) {
                useChatStore.setState({ activeDecisionModelStrategy: strategy });
            }
            return true;
        } catch (error) {
            console.error("Failed to save decision model strategy", error);
            return false;
        }
    };

    const deleteStrategy = async (id: string) => {
        try {
            await deleteRawDecisionModelStrategy(id);
            const state = useChatStore.getState();
            if (state.selectedDecisionModelStrategyId === id || state.activeDecisionModelStrategy?.id === id) {
                useChatStore.setState({
                    selectedDecisionModelStrategyId: null,
                    activeDecisionModelStrategy: null,
                });
                saveRawSessionData({ selectedDecisionModelStrategyId: null }).catch(() => {});
            }
            await refresh();
            return true;
        } catch (error) {
            console.error("Failed to delete decision model strategy", error);
            return false;
        }
    };

    useEffect(() => {
        let ignore = false;

        loadAllRawDecisionModelStrategies()
            .then(data => {
                if (!ignore) {
                    setStrategies(data);
                }
            })
            .catch(error => {
                console.error("Failed to load decision model strategies", error);
            })
            .finally(() => {
                if (!ignore) {
                    setIsLoading(false);
                }
            });

        return () => {
            ignore = true;
        };
    }, []);

    return { strategies, isLoading, saveStrategy, deleteStrategy, refresh };
}