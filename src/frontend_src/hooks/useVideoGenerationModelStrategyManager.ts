// src/frontend_src/hooks/useVideoGenerationModelStrategyManager.ts

import { useState, useEffect } from 'react';
import type { VideoGenerationModelStrategy } from '../types';
import {
    loadAllRawVideoGenerationModelStrategies,
    saveRawVideoGenerationModelStrategy,
    deleteRawVideoGenerationModelStrategy,
    saveRawSessionData,
} from '../storages/serverStorage';
import { useChatStore } from './useChatStore';

export function useVideoGenerationModelStrategyManager() {
    const [strategies, setStrategies] = useState<VideoGenerationModelStrategy[]>([]);
    const [isLoading, setIsLoading] = useState(true);

    const refresh = async () => {
        setIsLoading(true);
        try {
            const data = await loadAllRawVideoGenerationModelStrategies();
            setStrategies(data);
        } catch (error) {
            console.error("Failed to load video generation model strategies", error);
        } finally {
            setIsLoading(false);
        }
    };

    const saveStrategy = async (strategy: VideoGenerationModelStrategy) => {
        try {
            await saveRawVideoGenerationModelStrategy(strategy);
            await refresh();
            const state = useChatStore.getState();
            if (state.selectedVideoGenerationModelStrategyId === strategy.id || state.activeVideoGenerationModelStrategy?.id === strategy.id) {
                useChatStore.setState({ activeVideoGenerationModelStrategy: strategy });
            }
            return true;
        } catch (error) {
            console.error("Failed to save video generation model strategy", error);
            return false;
        }
    };

    const deleteStrategy = async (id: string) => {
        try {
            await deleteRawVideoGenerationModelStrategy(id);
            const state = useChatStore.getState();
            if (state.selectedVideoGenerationModelStrategyId === id || state.activeVideoGenerationModelStrategy?.id === id) {
                useChatStore.setState({
                    selectedVideoGenerationModelStrategyId: null,
                    activeVideoGenerationModelStrategy: null,
                });
                saveRawSessionData({ selectedVideoGenerationModelStrategyId: null }).catch(() => {});
            }
            await refresh();
            return true;
        } catch (error) {
            console.error("Failed to delete video generation model strategy", error);
            return false;
        }
    };

    useEffect(() => {
        let ignore = false;

        loadAllRawVideoGenerationModelStrategies()
            .then(data => {
                if (!ignore) {
                    setStrategies(data);
                }
            })
            .catch(error => {
                console.error("Failed to load video generation model strategies", error);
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