// src/frontend_src/hooks/useSpeechToTextModelStrategyManager.ts

import { useState, useEffect } from 'react';
import type { SpeechToTextModelStrategy } from '../types';
import {
    loadAllRawSpeechToTextModelStrategies,
    saveRawSpeechToTextModelStrategy,
    deleteRawSpeechToTextModelStrategy,
    saveRawSessionData,
} from '../storages/serverStorage';
import { useChatStore } from './useChatStore';

export function useSpeechToTextModelStrategyManager() {
    const [strategies, setStrategies] = useState<SpeechToTextModelStrategy[]>([]);
    const [isLoading, setIsLoading] = useState(true);

    const refresh = async () => {
        setIsLoading(true);
        try {
            const data = await loadAllRawSpeechToTextModelStrategies();
            setStrategies(data);
        } catch (error) {
            console.error("Failed to load speech to text model strategies", error);
        } finally {
            setIsLoading(false);
        }
    };

    const saveStrategy = async (strategy: SpeechToTextModelStrategy) => {
        try {
            await saveRawSpeechToTextModelStrategy(strategy);
            await refresh();
            const state = useChatStore.getState();
            if (state.selectedSpeechToTextModelStrategyId === strategy.id || state.activeSpeechToTextModelStrategy?.id === strategy.id) {
                useChatStore.setState({ activeSpeechToTextModelStrategy: strategy });
            }
            return true;
        } catch (error) {
            console.error("Failed to save speech to text model strategy", error);
            return false;
        }
    };

    const deleteStrategy = async (id: string) => {
        try {
            await deleteRawSpeechToTextModelStrategy(id);
            const state = useChatStore.getState();
            if (state.selectedSpeechToTextModelStrategyId === id || state.activeSpeechToTextModelStrategy?.id === id) {
                useChatStore.setState({
                    selectedSpeechToTextModelStrategyId: null,
                    activeSpeechToTextModelStrategy: null,
                });
                saveRawSessionData({ selectedSpeechToTextModelStrategyId: null }).catch(() => {});
            }
            await refresh();
            return true;
        } catch (error) {
            console.error("Failed to delete speech to text model strategy", error);
            return false;
        }
    };

    useEffect(() => {
        let ignore = false;

        loadAllRawSpeechToTextModelStrategies()
            .then(data => {
                if (!ignore) {
                    setStrategies(data);
                }
            })
            .catch(error => {
                console.error("Failed to load speech to text model strategies", error);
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