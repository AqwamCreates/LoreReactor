// src/frontend_src/hooks/useModelUsageDataManager.ts
import { useState, useEffect, useCallback } from 'react';
import type {
    ModelUsageData,
    LanguageModelStrategy,
    ImageGenerationModelStrategy,
    VideoGenerationModelStrategy,
    DecisionModelStrategy,
} from '../types';
import { loadRawModelUsageData, saveRawModelUsageData } from '../storages/serverStorage';

export type ModelModality = 'language' | 'image' | 'video' | 'decision';

const DEFAULT_RESET_DURATION_MS = 24 * 60 * 60 * 1000;

const MODEL_USAGE_DATA_UPDATED_EVENT = 'model-usage-data-updated';

function emitModelUsageDataUpdated(data: ModelUsageData | null) {
    window.dispatchEvent(new CustomEvent(MODEL_USAGE_DATA_UPDATED_EVENT, { detail: data }));
}

function applyResetIfDue(data: ModelUsageData): ModelUsageData {
    if (data.resetDuration <= 0) return data;

    const now = Date.now();
    const elapsed = now - data.lastResetTimestamp;

    if (elapsed < data.resetDuration) return data;

    return {
        ...data,
        totalLanguageModelBudgetSpent: 0,
        languageModelBudgetSpent: {},
        languageModelLastQuotaHitTimeStamps: {},
        languageModelLastErrorHitTimeStamps: {},

        totalImageGenerationModelBudgetSpent: 0,
        imageGenerationModelBudgetSpent: {},
        imageGenerationModelLastQuotaHitTimeStamps: {},
        imageGenerationModelLastErrorHitTimeStamps: {},

        totalVideoGenerationModelBudgetSpent: 0,
        videoGenerationModelBudgetSpent: {},
        videoGenerationModelLastQuotaHitTimeStamps: {},
        videoGenerationModelLastErrorHitTimeStamps: {},

        totalDecisionModelBudgetSpent: 0,
        decisionModelBudgetSpent: {},
        decisionModelLastQuotaHitTimeStamps: {},
        decisionModelLastErrorHitTimeStamps: {},

        lastResetTimestamp: now,
        lastUpdatedTimestamp: now,
    };
}

function createDefaultModelUsageData(
    languageModelStrategy: LanguageModelStrategy,
    resetDuration = DEFAULT_RESET_DURATION_MS,
    imageGenerationModelStrategy?: ImageGenerationModelStrategy,
    videoGenerationModelStrategy?: VideoGenerationModelStrategy,
    decisionModelStrategy?: DecisionModelStrategy,
): ModelUsageData {
    const now = Date.now();

    return {
        id: 'global-model-usage-data',
        name: 'Global Model Usage Data',
        description: 'Persistent runtime model usage tracking',
        resetDuration,
        lastResetTimestamp: now,
        averageLatencyMsExponentialMovingAverageSmoothing: 0.2,
        averageLatencyMsPerTokenExponentialMovingAverageSmoothing: 0.2,
        averageTimeToFirstTokenExponentialMovingAverageSmoothing: 0.2,

        totalLanguageModelBudgetSpent: 0,
        languageModelStrategy,
        languageModelLastUsedTimestamps: {},
        languageModelLastQuotaHitTimeStamps: {},
        languageModelLastErrorHitTimeStamps: {},
        languageModelUsedCount: {},
        languageModelRegenerationCount: {},
        languageModelCensorshipHitCount: {},
        languageModelBrokenCount: {},
        languageModelQuotaHitCount: {},
        languageModelErrorHitCount: {},
        languageModelBudgetSpent: {},
        languageModelAverageLatencyMsPerToken: {},
        languageModelAverageTimeToFirstToken: {},
        languageModelTotalSessionDuration: {},

        totalImageGenerationModelBudgetSpent: 0,
        imageGenerationModelStrategy,
        imageGenerationModelLastUsedTimestamps: {},
        imageGenerationModelLastQuotaHitTimeStamps: {},
        imageGenerationModelLastErrorHitTimeStamps: {},
        imageGenerationModelUsedCount: {},
        imageGenerationModelRegenerationCount: {},
        imageGenerationModelCensorshipHitCount: {},
        imageGenerationModelBrokenCount: {},
        imageGenerationModelQuotaHitCount: {},
        imageGenerationModelErrorHitCount: {},
        imageGenerationModelBudgetSpent: {},
        imageGenerationModelAverageLatencyMs: {},
        imageGenerationModelTotalSessionDuration: {},

        totalVideoGenerationModelBudgetSpent: 0,
        videoGenerationModelStrategy,
        videoGenerationModelLastUsedTimestamps: {},
        videoGenerationModelLastQuotaHitTimeStamps: {},
        videoGenerationModelLastErrorHitTimeStamps: {},
        videoGenerationModelUsedCount: {},
        videoGenerationModelRegenerationCount: {},
        videoGenerationModelCensorshipHitCount: {},
        videoGenerationModelBrokenCount: {},
        videoGenerationModelQuotaHitCount: {},
        videoGenerationModelErrorHitCount: {},
        videoGenerationModelBudgetSpent: {},
        videoGenerationModelAverageLatencyMs: {},
        videoGenerationModelTotalSessionDuration: {},

        totalDecisionModelBudgetSpent: 0,
        decisionModelStrategy,
        decisionModelLastUsedTimestamps: {},
        decisionModelLastQuotaHitTimeStamps: {},
        decisionModelLastErrorHitTimeStamps: {},
        decisionModelUsedCount: {},
        decisionModelRegenerationCount: {},
        decisionModelCensorshipHitCount: {},
        decisionModelBrokenCount: {},
        decisionModelQuotaHitCount: {},
        decisionModelErrorHitCount: {},
        decisionModelBudgetSpent: {},
        decisionModelAverageLatencyMsPerToken: {},
        decisionModelAverageTimeToFirstToken: {},
        decisionModelTotalSessionDuration: {},

        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
    };
}

export function useModelUsageDataManager() {
    const [modelUsageData, setModelUsageData] = useState<ModelUsageData | null>(null);
    const [isLoading, setIsLoading] = useState(true);

    const loadData = useCallback(async () => {
        setIsLoading(true);
        try {
            const loaded = await loadRawModelUsageData();

            if (!loaded) {
                setModelUsageData(null);
                emitModelUsageDataUpdated(null);
                return null;
            }

            const resetChecked = applyResetIfDue(loaded);

            if (resetChecked !== loaded) {
                await saveRawModelUsageData(resetChecked);
            }

            setModelUsageData(resetChecked);
            emitModelUsageDataUpdated(resetChecked);
            return resetChecked;
        } catch (error) {
            console.error('Failed to load model usage data:', error);
            setModelUsageData(null);
            emitModelUsageDataUpdated(null);
            return null;
        } finally {
            setIsLoading(false);
        }
    }, []);

    const saveModelUsageData = useCallback(async (data: ModelUsageData): Promise<boolean> => {
        try {
            const updated: ModelUsageData = {
                ...data,
                lastUpdatedTimestamp: Date.now(),
            };

            await saveRawModelUsageData(updated);
            setModelUsageData(updated);
            emitModelUsageDataUpdated(updated);
            return true;
        } catch (error) {
            console.error('Failed to save model usage data:', error);
            return false;
        }
    }, []);

    const createModelUsageData = useCallback(async (
        languageModelStrategy: LanguageModelStrategy,
        resetDuration = DEFAULT_RESET_DURATION_MS,
        imageGenerationModelStrategy?: ImageGenerationModelStrategy,
        videoGenerationModelStrategy?: VideoGenerationModelStrategy,
        decisionModelStrategy?: DecisionModelStrategy,
    ): Promise<boolean> => {
        try {
            const created = createDefaultModelUsageData(
                languageModelStrategy,
                resetDuration,
                imageGenerationModelStrategy,
                videoGenerationModelStrategy,
                decisionModelStrategy,
            );
            await saveRawModelUsageData(created);
            setModelUsageData(created);
            emitModelUsageDataUpdated(created);
            return true;
        } catch (error) {
            console.error('Failed to create model usage data:', error);
            return false;
        }
    }, []);

    const updateModelUsageData = useCallback(async (
        updater: (data: ModelUsageData) => ModelUsageData,
    ): Promise<boolean> => {
        if (!modelUsageData) return false;

        try {
            const updated: ModelUsageData = {
                ...updater(modelUsageData),
                lastUpdatedTimestamp: Date.now(),
            };

            await saveRawModelUsageData(updated);
            setModelUsageData(updated);
            emitModelUsageDataUpdated(updated);
            return true;
        } catch (error) {
            console.error('Failed to update model usage data:', error);
            return false;
        }
    }, [modelUsageData]);

    const resetBudget = useCallback(async (modality?: ModelModality): Promise<boolean> => {
        if (!modelUsageData) return false;

        const now = Date.now();

        return updateModelUsageData(data => ({
            ...data,
            ...(!modality || modality === 'language' ? {
                totalLanguageModelBudgetSpent: 0,
                languageModelBudgetSpent: {},
                languageModelLastQuotaHitTimeStamps: {},
                languageModelLastErrorHitTimeStamps: {},
            } : {}),
            ...(!modality || modality === 'image' ? {
                totalImageGenerationModelBudgetSpent: 0,
                imageGenerationModelBudgetSpent: {},
                imageGenerationModelLastQuotaHitTimeStamps: {},
                imageGenerationModelLastErrorHitTimeStamps: {},
            } : {}),
            ...(!modality || modality === 'video' ? {
                totalVideoGenerationModelBudgetSpent: 0,
                videoGenerationModelBudgetSpent: {},
                videoGenerationModelLastQuotaHitTimeStamps: {},
                videoGenerationModelLastErrorHitTimeStamps: {},
            } : {}),
            ...(!modality || modality === 'decision' ? {
                totalDecisionModelBudgetSpent: 0,
                decisionModelBudgetSpent: {},
                decisionModelLastQuotaHitTimeStamps: {},
                decisionModelLastErrorHitTimeStamps: {},
            } : {}),
            lastResetTimestamp: now,
        }));
    }, [modelUsageData, updateModelUsageData]);

    const setBudgetSpent = useCallback(async (amount: number, modality: ModelModality = 'language'): Promise<boolean> => {
        const clamped = Math.max(0, amount);
        return updateModelUsageData(data => {
            switch (modality) {
                case 'language': return { ...data, totalLanguageModelBudgetSpent: clamped };
                case 'image': return { ...data, totalImageGenerationModelBudgetSpent: clamped };
                case 'video': return { ...data, totalVideoGenerationModelBudgetSpent: clamped };
                case 'decision': return { ...data, totalDecisionModelBudgetSpent: clamped };
            }
        });
    }, [updateModelUsageData]);

    const setResetDuration = useCallback(async (durationMs: number): Promise<boolean> => {
        return updateModelUsageData(data => ({
            ...data,
            resetDuration: Math.max(0, durationMs),
        }));
    }, [updateModelUsageData]);

    const setLanguageModelStrategy = useCallback(async (strategy: LanguageModelStrategy): Promise<boolean> => {
        return updateModelUsageData(data => ({
            ...data,
            languageModelStrategy: strategy,
        }));
    }, [updateModelUsageData]);

    const setImageGenerationModelStrategy = useCallback(async (strategy: ImageGenerationModelStrategy | undefined): Promise<boolean> => {
        return updateModelUsageData(data => ({
            ...data,
            imageGenerationModelStrategy: strategy,
        }));
    }, [updateModelUsageData]);

    const setVideoGenerationModelStrategy = useCallback(async (strategy: VideoGenerationModelStrategy | undefined): Promise<boolean> => {
        return updateModelUsageData(data => ({
            ...data,
            videoGenerationModelStrategy: strategy,
        }));
    }, [updateModelUsageData]);

    const setDecisionModelStrategy = useCallback(async (strategy: DecisionModelStrategy | undefined): Promise<boolean> => {
        return updateModelUsageData(data => ({
            ...data,
            decisionModelStrategy: strategy,
        }));
    }, [updateModelUsageData]);

    const clearModelLastUsedTimestamps = useCallback(async (modality?: ModelModality): Promise<boolean> => {
        return updateModelUsageData(data => ({
            ...data,
            ...(!modality || modality === 'language' ? { languageModelLastUsedTimestamps: {} } : {}),
            ...(!modality || modality === 'image' ? { imageGenerationModelLastUsedTimestamps: {} } : {}),
            ...(!modality || modality === 'video' ? { videoGenerationModelLastUsedTimestamps: {} } : {}),
            ...(!modality || modality === 'decision' ? { decisionModelLastUsedTimestamps: {} } : {}),
        }));
    }, [updateModelUsageData]);

    const clearQuotaTimestamps = useCallback(async (modality?: ModelModality): Promise<boolean> => {
        return updateModelUsageData(data => ({
            ...data,
            ...(!modality || modality === 'language' ? { languageModelLastQuotaHitTimeStamps: {} } : {}),
            ...(!modality || modality === 'image' ? { imageGenerationModelLastQuotaHitTimeStamps: {} } : {}),
            ...(!modality || modality === 'video' ? { videoGenerationModelLastQuotaHitTimeStamps: {} } : {}),
            ...(!modality || modality === 'decision' ? { decisionModelLastQuotaHitTimeStamps: {} } : {}),
        }));
    }, [updateModelUsageData]);

    const clearErrorTimestamps = useCallback(async (modality?: ModelModality): Promise<boolean> => {
        return updateModelUsageData(data => ({
            ...data,
            ...(!modality || modality === 'language' ? { languageModelLastErrorHitTimeStamps: {} } : {}),
            ...(!modality || modality === 'image' ? { imageGenerationModelLastErrorHitTimeStamps: {} } : {}),
            ...(!modality || modality === 'video' ? { videoGenerationModelLastErrorHitTimeStamps: {} } : {}),
            ...(!modality || modality === 'decision' ? { decisionModelLastErrorHitTimeStamps: {} } : {}),
        }));
    }, [updateModelUsageData]);

    const clearDurationTimestamps = useCallback(async (modality?: ModelModality): Promise<boolean> => {
        return updateModelUsageData(data => ({
            ...data,
            ...(!modality || modality === 'language' ? { languageModelTotalSessionDuration: {} } : {}),
            ...(!modality || modality === 'image' ? { imageGenerationModelTotalSessionDuration: {} } : {}),
            ...(!modality || modality === 'video' ? { videoGenerationModelTotalSessionDuration: {} } : {}),
            ...(!modality || modality === 'decision' ? { decisionModelTotalSessionDuration: {} } : {}),
        }));
    }, [updateModelUsageData]);

    const clearAllModelTelemetry = useCallback(async (modality?: ModelModality): Promise<boolean> => {
        return updateModelUsageData(data => ({
            ...data,
            ...(!modality || modality === 'language' ? {
                languageModelLastUsedTimestamps: {},
                languageModelLastQuotaHitTimeStamps: {},
                languageModelLastErrorHitTimeStamps: {},
                languageModelUsedCount: {},
                languageModelRegenerationCount: {},
                languageModelCensorshipHitCount: {},
                languageModelBrokenCount: {},
                languageModelQuotaHitCount: {},
                languageModelErrorHitCount: {},
                languageModelAverageLatencyMsPerToken: {},
                languageModelAverageTimeToFirstToken: {},
                languageModelBudgetSpent: {},
                languageModelTotalSessionDuration: {},
            } : {}),
            ...(!modality || modality === 'image' ? {
                imageGenerationModelLastUsedTimestamps: {},
                imageGenerationModelLastQuotaHitTimeStamps: {},
                imageGenerationModelLastErrorHitTimeStamps: {},
                imageGenerationModelUsedCount: {},
                imageGenerationModelRegenerationCount: {},
                imageGenerationModelCensorshipHitCount: {},
                imageGenerationModelBrokenCount: {},
                imageGenerationModelQuotaHitCount: {},
                imageGenerationModelErrorHitCount: {},
                imageGenerationModelAverageLatencyMs: {},
                imageGenerationModelBudgetSpent: {},
                imageGenerationModelTotalSessionDuration: {},
            } : {}),
            ...(!modality || modality === 'video' ? {
                videoGenerationModelLastUsedTimestamps: {},
                videoGenerationModelLastQuotaHitTimeStamps: {},
                videoGenerationModelLastErrorHitTimeStamps: {},
                videoGenerationModelUsedCount: {},
                videoGenerationModelRegenerationCount: {},
                videoGenerationModelCensorshipHitCount: {},
                videoGenerationModelBrokenCount: {},
                videoGenerationModelQuotaHitCount: {},
                videoGenerationModelErrorHitCount: {},
                videoGenerationModelAverageLatencyMs: {},
                videoGenerationModelBudgetSpent: {},
                videoGenerationModelTotalSessionDuration: {},
            } : {}),
            ...(!modality || modality === 'decision' ? {
                decisionModelLastUsedTimestamps: {},
                decisionModelLastQuotaHitTimeStamps: {},
                decisionModelLastErrorHitTimeStamps: {},
                decisionModelUsedCount: {},
                decisionModelRegenerationCount: {},
                decisionModelCensorshipHitCount: {},
                decisionModelBrokenCount: {},
                decisionModelQuotaHitCount: {},
                decisionModelErrorHitCount: {},
                decisionModelAverageLatencyMsPerToken: {},
                decisionModelAverageTimeToFirstToken: {},
                decisionModelBudgetSpent: {},
                decisionModelTotalSessionDuration: {},
            } : {}),
        }));
    }, [updateModelUsageData]);

    const getTimeUntilReset = useCallback((): number | null => {
        if (!modelUsageData || modelUsageData.resetDuration <= 0) return null;

        const elapsed = Date.now() - modelUsageData.lastResetTimestamp;
        return Math.max(0, modelUsageData.resetDuration - elapsed);
    }, [modelUsageData]);

    const getBudgetUsagePercent = useCallback((modality: ModelModality = 'language'): number => {
        if (!modelUsageData) return 0;

        let spent = 0;
        let max = 0;

        switch (modality) {
            case 'language':
                spent = modelUsageData.totalLanguageModelBudgetSpent;
                max = modelUsageData.languageModelStrategy?.maximumBudget ?? 0;
                break;
            case 'image':
                spent = modelUsageData.totalImageGenerationModelBudgetSpent;
                max = modelUsageData.imageGenerationModelStrategy?.maximumBudget ?? 0;
                break;
            case 'video':
                spent = modelUsageData.totalVideoGenerationModelBudgetSpent;
                max = modelUsageData.videoGenerationModelStrategy?.maximumBudget ?? 0;
                break;
            case 'decision':
                spent = modelUsageData.totalDecisionModelBudgetSpent;
                max = modelUsageData.decisionModelStrategy?.maximumBudget ?? 0;
                break;
        }

        if (max <= 0) return 0;
        return Math.min(100, (spent / max) * 100);
    }, [modelUsageData]);

    useEffect(() => {
        let ignore = false;

        loadRawModelUsageData()
            .then(async (loaded) => {
                if (ignore) return;
                if (!loaded) {
                    setModelUsageData(null);
                    emitModelUsageDataUpdated(null);
                    return;
                }

                const resetChecked = applyResetIfDue(loaded);
                if (resetChecked !== loaded) {
                    await saveRawModelUsageData(resetChecked);
                }

                if (!ignore) {
                    setModelUsageData(resetChecked);
                    emitModelUsageDataUpdated(resetChecked);
                }
            })
            .catch((error) => {
                console.error('Failed to load model usage data:', error);
                if (!ignore) {
                    setModelUsageData(null);
                    emitModelUsageDataUpdated(null);
                }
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

    return {
        modelUsageData,
        isLoading,

        refresh: loadData,
        saveModelUsageData,
        createModelUsageData,
        updateModelUsageData,

        resetBudget,
        setBudgetSpent,
        setResetDuration,
        setLanguageModelStrategy,
        setImageGenerationModelStrategy,
        setVideoGenerationModelStrategy,
        setDecisionModelStrategy,

        clearModelLastUsedTimestamps,
        clearQuotaTimestamps,
        clearErrorTimestamps,
        clearDurationTimestamps,
        clearAllModelTelemetry,

        getTimeUntilReset,
        getBudgetUsagePercent,
    };
}