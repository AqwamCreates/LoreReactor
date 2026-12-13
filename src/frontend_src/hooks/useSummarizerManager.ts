// src/frontend_src/hooks/useSummarizerManager.ts

import { useState } from 'react';
import type { Summarizer } from '../types';
import { loadAllRawSummarizers, saveRawSummarizer, deleteRawSummarizer } from '../storages/serverStorage';

export function useSummarizerManager() {
    const [summarizers, setSummarizers] = useState<Summarizer[]>([]);
    const [isLoading, setIsLoading] = useState(false);

    const loadSummarizers = async () => {
        setIsLoading(true);
        try {
            const data = await loadAllRawSummarizers();
            setSummarizers(data);
        } catch (error) {
            console.error("Failed to load summarizers", error);
        } finally {
            setIsLoading(false);
        }
    };

    // Load on mount without useEffect
    useState(() => { loadSummarizers(); });

    const saveSummarizer = async (summarizer: Summarizer) => {
        try {
            await saveRawSummarizer(summarizer);
            await loadSummarizers();
            return true;
        } catch (error) {
            console.error("Failed to save summarizer", error);
            return false;
        }
    };

    const deleteSummarizer = async (id: string) => {
        try {
            await deleteRawSummarizer(id);
            await loadSummarizers();
            return true;
        } catch (error) {
            console.error("Failed to delete summarizer", error);
            return false;
        }
    };

    return { summarizers, isLoading, saveSummarizer, deleteSummarizer, refresh: loadSummarizers };
}
