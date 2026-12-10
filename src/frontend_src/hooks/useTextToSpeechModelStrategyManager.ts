// src/frontend_src/hooks/useTextToSpeechModelStrategyManager.ts

import { useState, useEffect } from 'react';
import type { TextToSpeechModelStrategy } from '../types';
import {
    loadAllRawTextToSpeechModelStrategies,
    saveRawTextToSpeechModelStrategy,
    deleteRawTextToSpeechModelStrategy,
    saveRawSessionData,
} from '../storages/serverStorage';
import { useChatStore } from './useChatStore';

export function useTextToSpeechModelStrategyManager() {
    const [strategies, setStrategies] = useState<TextToSpeechModelStrategy[]>([]);
    const [isLoading, setIsLoading] = useState(true);

    const refresh = async () => {
        setIsLoading(true);
        try {
            const data = await loadAllRawTextToSpeechModelStrategies();
            setStrategies(data);
        } catch (error) {
            console.error("Failed to load text to speech model strategies", error);
        } finally {
            setIsLoading(false);
        }
    };

    const saveStrategy = async (strategy: TextToSpeechModelStrategy) => {
        try {
            await saveRawTextToSpeechModelStrategy(strategy);
            await refresh();
            const state = useChatStore.getState();
            if (state.selectedTextToSpeechModelStrategyId === strategy.id || state.activeTextToSpeechModelStrategy?.id === strategy.id) {
                useChatStore.setState({ activeTextToSpeechModelStrategy: strategy });
            }
            return true;
        } catch (error) {
            console.error("Failed to save text to speech model strategy", error);
            return false;
        }
    };

    const deleteStrategy = async (id: string) => {
        try {
            await deleteRawTextToSpeechModelStrategy(id);
            const state = useChatStore.getState();
            if (state.selectedTextToSpeechModelStrategyId === id || state.activeTextToSpeechModelStrategy?.id === id) {
                useChatStore.setState({
                    selectedTextToSpeechModelStrategyId: null,
                    activeTextToSpeechModelStrategy: null,
                });
                saveRawSessionData({ selectedTextToSpeechModelStrategyId: null }).catch(() => {});
            }
            await refresh();
            return true;
        } catch (error) {
            console.error("Failed to delete text to speech model strategy", error);
            return false;
        }
    };

    useEffect(() => {
        let ignore = false;

        loadAllRawTextToSpeechModelStrategies()
            .then(data => {
                if (!ignore) {
                    setStrategies(data);
                }
            })
            .catch(error => {
                console.error("Failed to load text to speech model strategies", error);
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