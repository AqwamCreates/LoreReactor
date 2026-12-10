// src/frontend_src/hooks/useLanguageModelStrategyManager.ts

import { useState, useEffect } from 'react';
import type { LanguageModelStrategy } from '../types';
import {
    loadAllRawLanguageModelStrategies,
    saveRawLanguageModelStrategy,
    deleteRawLanguageModelStrategy,
    saveRawSessionData,
} from '../storages/serverStorage';
import { useChatStore } from './useChatStore';

export function useLanguageModelStrategyManager() {
    const [strategies, setStrategies] = useState<LanguageModelStrategy[]>([]);
    const [isLoading, setIsLoading] = useState(true);

    const refresh = async () => {
        setIsLoading(true);
        try {
            const data = await loadAllRawLanguageModelStrategies();
            setStrategies(data);
        } catch (error) {
            console.error("Failed to load language model strategies", error);
        } finally {
            setIsLoading(false);
        }
    };

    const saveStrategy = async (strategy: LanguageModelStrategy) => {
        try {
            await saveRawLanguageModelStrategy(strategy);
            await refresh();
            const state = useChatStore.getState();
            if (state.selectedLanguageModelStrategyId === strategy.id || state.activeLanguageModelStrategy?.id === strategy.id) {
                useChatStore.setState({ activeLanguageModelStrategy: strategy });
            }
            return true;
        } catch (error) {
            console.error("Failed to save language model strategy", error);
            return false;
        }
    };

    const deleteStrategy = async (id: string) => {
        try {
            await deleteRawLanguageModelStrategy(id);
            const state = useChatStore.getState();
            if (state.selectedLanguageModelStrategyId === id || state.activeLanguageModelStrategy?.id === id) {
                useChatStore.setState({
                    selectedLanguageModelStrategyId: null,
                    activeLanguageModelStrategy: null,
                });
                saveRawSessionData({ selectedLanguageModelStrategyId: null }).catch(() => {});
            }
            await refresh();
            return true;
        } catch (error) {
            console.error("Failed to delete language model strategy", error);
            return false;
        }
    };

    useEffect(() => {
        let ignore = false;

        loadAllRawLanguageModelStrategies()
            .then(data => {
                if (!ignore) {
                    setStrategies(data);
                }
            })
            .catch(error => {
                console.error("Failed to load language model strategies", error);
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