// src/frontend_src/hooks/useImageGenerationModelStrategyManager.ts

import { useState, useEffect } from 'react';
import type { ImageGenerationModelStrategy } from '../types';
import {
    loadAllRawImageGenerationModelStrategies,
    saveRawImageGenerationModelStrategy,
    deleteRawImageGenerationModelStrategy,
    saveRawSessionData,
} from '../storages/serverStorage';
import { useChatStore } from './useChatStore';

export function useImageGenerationModelStrategyManager() {
    const [strategies, setStrategies] = useState<ImageGenerationModelStrategy[]>([]);
    const [isLoading, setIsLoading] = useState(true);

    const refresh = async () => {
        setIsLoading(true);
        try {
            const data = await loadAllRawImageGenerationModelStrategies();
            setStrategies(data);
        } catch (error) {
            console.error("Failed to load image generation model strategies", error);
        } finally {
            setIsLoading(false);
        }
    };

    const saveStrategy = async (strategy: ImageGenerationModelStrategy) => {
        try {
            await saveRawImageGenerationModelStrategy(strategy);
            await refresh();
            const state = useChatStore.getState();
            if (state.selectedImageGenerationModelStrategyId === strategy.id || state.activeImageGenerationModelStrategy?.id === strategy.id) {
                useChatStore.setState({ activeImageGenerationModelStrategy: strategy });
            }
            return true;
        } catch (error) {
            console.error("Failed to save image generation model strategy", error);
            return false;
        }
    };

    const deleteStrategy = async (id: string) => {
        try {
            await deleteRawImageGenerationModelStrategy(id);
            const state = useChatStore.getState();
            if (state.selectedImageGenerationModelStrategyId === id || state.activeImageGenerationModelStrategy?.id === id) {
                useChatStore.setState({
                    selectedImageGenerationModelStrategyId: null,
                    activeImageGenerationModelStrategy: null,
                });
                saveRawSessionData({ selectedImageGenerationModelStrategyId: null }).catch(() => {});
            }
            await refresh();
            return true;
        } catch (error) {
            console.error("Failed to delete image generation model strategy", error);
            return false;
        }
    };

    useEffect(() => {
        let ignore = false;

        loadAllRawImageGenerationModelStrategies()
            .then(data => {
                if (!ignore) {
                    setStrategies(data);
                }
            })
            .catch(error => {
                console.error("Failed to load image generation model strategies", error);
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