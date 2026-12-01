import { useState, useEffect } from 'react';
import type { LanguageModelStrategy } from '../types';
import { loadAllRawLanguageModelStrategies, saveRawLanguageModelStrategy, deleteRawLanguageModelStrategy } from '../storages/serverStorage';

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
            return true;
        } catch (error) {
            console.error("Failed to save language model strategy", error);
            return false;
        }
    };

    const deleteStrategy = async (id: string) => {
        try {
            await deleteRawLanguageModelStrategy(id);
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