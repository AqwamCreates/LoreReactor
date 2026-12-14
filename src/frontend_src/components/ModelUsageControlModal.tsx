// src/frontend_src/components/ModelUsageControlModal.tsx

import { useMemo, useState } from 'react';
import type {
    LanguageModelStrategy,
    TextToSpeechModelStrategy,
    SpeechToTextModelStrategy,
    ImageGenerationModelStrategy,
    VideoGenerationModelStrategy,
    DecisionModelStrategy,
} from '../types';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { useChatStore } from '../hooks/useChatStore';
import { useModelUsageDataManager, type ModelModality } from '../hooks/useModelUsageDataManager';
import { defaultLanguageModelStrategy } from '../dictionaries/defaults';
import '../main.css';

const MODALITY_TABS: { id: ModelModality; label: string; icon: string }[] = [
    { id: 'language', label: 'Language', icon: '🤖' },
    { id: 'textToSpeech', label: 'Text-To-Speech', icon: '🔊' },
    { id: 'speechToText', label: 'Speech-To-Text', icon: '🎙️' },
    { id: 'image', label: 'Image', icon: '🎨' },
    { id: 'video', label: 'Video', icon: '🎬' },
    { id: 'decision', label: 'Decision', icon: '⚖️' },
];

const RESET_PRESETS = [
    { label: 'Off', value: 0 },
    { label: 'Hourly', value: 60 * 60 * 1000 },
    { label: 'Daily', value: 24 * 60 * 60 * 1000 },
    { label: 'Weekly', value: 7 * 24 * 60 * 60 * 1000 },
    { label: 'Monthly', value: 30 * 24 * 60 * 60 * 1000 },
];

/** Number of uses at which quality score confidence saturates to 1.0 */
const QUALITY_CONFIDENCE_THRESHOLD = 20;

type SortField = 'name' | 'speed' | 'ttft' | 'reliability' | 'quality' | 'spent' | 'uses' | 'regenerations' | 'errors' | 'censorship' | 'broken' | 'duration';
type SortDirection = 'asc' | 'desc';

function formatCost(value: number): string {
    return value.toFixed(4);
}

function formatDuration(ms: number | null | undefined): string {
    if (ms === null || ms === undefined) return '—';
    if (ms <= 0) return 'Disabled';
    const totalSeconds = Math.ceil(ms / 1000);
    if (totalSeconds < 60) return `${totalSeconds}s`;
    const totalMinutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (totalMinutes < 60) return seconds > 0 ? `${totalMinutes}m ${seconds}s` : `${totalMinutes}m`;
    const totalHours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (totalHours < 24) return minutes > 0 ? `${totalHours}h ${minutes}m` : `${totalHours}h`;
    const days = Math.floor(totalHours / 24);
    const hours = totalHours % 24;
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
}

function formatSessionDuration(ms: number): string {
    if (!ms || ms <= 0) return '—';
    const totalSeconds = Math.round(ms / 1000);
    if (totalSeconds < 60) return `${totalSeconds}s`;
    const totalMinutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (totalMinutes < 60) return seconds > 0 ? `${totalMinutes}m ${seconds}s` : `${totalMinutes}m`;
    const totalHours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (totalHours < 24) return minutes > 0 ? `${totalHours}h ${minutes}m` : `${totalHours}h`;
    const days = Math.floor(totalHours / 24);
    const hours = totalHours % 24;
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
}

function formatTimestamp(ts?: number): string {
    if (!ts) return 'Never';
    return new Date(ts).toLocaleString();
}

function formatMs(ms: number): string {
    if (!Number.isFinite(ms) || ms <= 0) return '—';
    return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(2)}s`;
}

function countKeys(obj?: Record<string, number>): number {
    return obj ? Object.keys(obj).length : 0;
}

function getLatestTimestamp(obj?: Record<string, number>): number | undefined {
    if (!obj) return undefined;
    const values = Object.values(obj).filter(v => typeof v === 'number' && v > 0);
    if (values.length === 0) return undefined;
    return Math.max(...values);
}

/**
 * Compute user-driven quality score:
 * Formula: acceptanceRate × confidence
 *   acceptanceRate = (used - effectiveRegens) / used   (0 to 1)
 *   confidence = min(1, used / QUALITY_CONFIDENCE_THRESHOLD)  (0 to 1)
 *   effectiveRegens = min(regens, used)  (clamped)
 * Returns 0 for models with no usage.
 */
function computeQualityScore(used: number, regens: number): number {
    if (used === 0) return 0;
    const effectiveRegens = Math.min(regens, used);
    const acceptanceRate = (used - effectiveRegens) / used;
    const confidence = Math.min(1, used / QUALITY_CONFIDENCE_THRESHOLD);
    return acceptanceRate * confidence;
}

interface ModelRow {
    id: string;
    name: string;
    speed: number;
    ttft: number;
    uses: number;
    regenerations: number;
    qualityScore: number;
    quotaHits: number;
    errorHits: number;
    censorshipHits: number;
    brokenHits: number;
    reliability: number;
    spent: number;
    lastUsed: number;
    totalSessionDuration: number;
}

export function ModelUsageControlModal() {
    const {
        modals,
        allLanguageModels,
        allTextToSpeechModels,
        allSpeechToTextModels,
        allImageGenerationModels,
        allVideoGenerationModels,
        allDecisionModels,
    } = useEntitiesStore();

    const onClose = modals.modelUsageControl.onClose;
    const isReadOnly = Boolean((modals.modelUsageControl as any).isReadOnly);

    const activeLanguageModelStrategy = useChatStore(state => (state as any).activeLanguageModelStrategy ?? null) as LanguageModelStrategy | null;
    const activeTextToSpeechModelStrategy = useChatStore(state => (state as any).activeTextToSpeechModelStrategy ?? null) as TextToSpeechModelStrategy | null;
    const activeSpeechToTextModelStrategy = useChatStore(state => (state as any).activeSpeechToTextModelStrategy ?? null) as SpeechToTextModelStrategy | null;
    const activeImageGenerationModelStrategy = useChatStore(state => (state as any).activeImageGenerationModelStrategy ?? null) as ImageGenerationModelStrategy | null;
    const activeVideoGenerationModelStrategy = useChatStore(state => (state as any).activeVideoGenerationModelStrategy ?? null) as VideoGenerationModelStrategy | null;
    const activeDecisionModelStrategy = useChatStore(state => (state as any).activeDecisionModelStrategy ?? null) as DecisionModelStrategy | null;

    const {
        modelUsageData,
        isLoading,
        createModelUsageData,
        updateModelUsageData,
        resetBudget,
        setBudgetSpent,
        setResetDuration,
        clearModelLastUsedTimestamps,
        clearQuotaTimestamps,
        clearErrorTimestamps,
        clearDurationTimestamps,
        clearAllModelTelemetry,
        getTimeUntilReset,
        getBudgetUsagePercent,
    } = useModelUsageDataManager();

    const [activeModality, setActiveModality] = useState<ModelModality>('language');
    const [customResetHours, setCustomResetHours] = useState<number>(24);
    const [budgetAdjustAmount, setBudgetAdjustAmount] = useState<string>('');
    const [isSaving, setIsSaving] = useState(false);
    const [latencyAlpha, setLatencyAlpha] = useState<string>('');
    const [speedAlpha, setSpeedAlpha] = useState<string>('');
    const [ttftAlpha, setTtftAlpha] = useState<string>('');
    const [sortField, setSortField] = useState<SortField>('quality');
    const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

    const modalityContext = useMemo(() => {
        switch (activeModality) {
            case 'language': {
                const strategy = activeLanguageModelStrategy ?? modelUsageData?.languageModelStrategy ?? null;
                return {
                    strategyName: strategy?.name || null,
                    hasStrategy: Boolean(strategy),
                    modelIds: strategy?.languageModelIds ?? [],
                    modelsList: allLanguageModels as { id: string; name: string }[],
                    isTokenStreaming: true,
                    totalBudgetSpent: modelUsageData?.totalLanguageModelBudgetSpent ?? 0,
                    maximumBudget: modelUsageData?.languageModelStrategy?.maximumBudget ?? activeLanguageModelStrategy?.maximumBudget ?? 0,
                    usedCountMap: modelUsageData?.languageModelUsedCount,
                    regenCountMap: modelUsageData?.languageModelRegenerationCount,
                    quotaHitsMap: modelUsageData?.languageModelQuotaHitCount,
                    errorHitsMap: modelUsageData?.languageModelErrorHitCount,
                    censorshipHitsMap: modelUsageData?.languageModelCensorshipHitCount,
                    brokenHitsMap: modelUsageData?.languageModelBrokenCount,
                    spentMap: modelUsageData?.languageModelBudgetSpent,
                    lastUsedMap: modelUsageData?.languageModelLastUsedTimestamps,
                    lastQuotaMap: modelUsageData?.languageModelLastQuotaHitTimeStamps,
                    lastErrorMap: modelUsageData?.languageModelLastErrorHitTimeStamps,
                    durationMap: modelUsageData?.languageModelTotalSessionDuration,
                    speedMap: modelUsageData?.languageModelAverageLatencyMsPerToken,
                    ttftMap: modelUsageData?.languageModelAverageTimeToFirstToken,
                };
            }
            case 'textToSpeech': {
                const strategy = activeTextToSpeechModelStrategy ?? modelUsageData?.textToSpeechModelStrategy ?? null;
                return {
                    strategyName: strategy?.name || null,
                    hasStrategy: Boolean(strategy),
                    modelIds: strategy?.textToSpeechModelIds ?? [],
                    modelsList: (allTextToSpeechModels ?? []) as { id: string; name: string }[],
                    isTokenStreaming: false,
                    totalBudgetSpent: modelUsageData?.totalTextToSpeechModelBudgetSpent ?? 0,
                    maximumBudget: modelUsageData?.textToSpeechModelStrategy?.maximumBudget ?? activeTextToSpeechModelStrategy?.maximumBudget ?? 0,
                    usedCountMap: modelUsageData?.textToSpeechModelUsedCount,
                    regenCountMap: modelUsageData?.textToSpeechModelRegenerationCount,
                    quotaHitsMap: modelUsageData?.textToSpeechModelQuotaHitCount,
                    errorHitsMap: modelUsageData?.textToSpeechModelErrorHitCount,
                    censorshipHitsMap: modelUsageData?.textToSpeechModelCensorshipHitCount,
                    brokenHitsMap: modelUsageData?.textToSpeechModelBrokenCount,
                    spentMap: modelUsageData?.textToSpeechModelBudgetSpent,
                    lastUsedMap: modelUsageData?.textToSpeechModelLastUsedTimestamps,
                    lastQuotaMap: modelUsageData?.textToSpeechModelLastQuotaHitTimeStamps,
                    lastErrorMap: modelUsageData?.textToSpeechModelLastErrorHitTimeStamps,
                    durationMap: modelUsageData?.textToSpeechModelTotalSessionDuration,
                    speedMap: modelUsageData?.textToSpeechModelAverageLatencyMs,
                    ttftMap: undefined,
                };
            }
            case 'speechToText': {
                const strategy = activeSpeechToTextModelStrategy ?? modelUsageData?.speechToTextModelStrategy ?? null;
                return {
                    strategyName: strategy?.name || null,
                    hasStrategy: Boolean(strategy),
                    modelIds: strategy?.speechToTextModelIds ?? [],
                    modelsList: (allSpeechToTextModels ?? []) as { id: string; name: string }[],
                    isTokenStreaming: false,
                    totalBudgetSpent: modelUsageData?.totalSpeechToTextModelBudgetSpent ?? 0,
                    maximumBudget: modelUsageData?.speechToTextModelStrategy?.maximumBudget ?? activeSpeechToTextModelStrategy?.maximumBudget ?? 0,
                    usedCountMap: modelUsageData?.speechToTextModelUsedCount,
                    regenCountMap: modelUsageData?.speechToTextModelRegenerationCount,
                    quotaHitsMap: modelUsageData?.speechToTextModelQuotaHitCount,
                    errorHitsMap: modelUsageData?.speechToTextModelErrorHitCount,
                    censorshipHitsMap: modelUsageData?.speechToTextModelCensorshipHitCount,
                    brokenHitsMap: modelUsageData?.speechToTextModelBrokenCount,
                    spentMap: modelUsageData?.speechToTextModelBudgetSpent,
                    lastUsedMap: modelUsageData?.speechToTextModelLastUsedTimestamps,
                    lastQuotaMap: modelUsageData?.speechToTextModelLastQuotaHitTimeStamps,
                    lastErrorMap: modelUsageData?.speechToTextModelLastErrorHitTimeStamps,
                    durationMap: modelUsageData?.speechToTextModelTotalSessionDuration,
                    speedMap: modelUsageData?.speechToTextModelAverageLatencyMs,
                    ttftMap: undefined,
                };
            }
            case 'image': {
                const strategy = activeImageGenerationModelStrategy ?? modelUsageData?.imageGenerationModelStrategy ?? null;
                return {
                    strategyName: strategy?.name || null,
                    hasStrategy: Boolean(strategy),
                    modelIds: strategy?.imageGenerationModelIds ?? [],
                    modelsList: (allImageGenerationModels ?? []) as { id: string; name: string }[],
                    isTokenStreaming: false,
                    totalBudgetSpent: modelUsageData?.totalImageGenerationModelBudgetSpent ?? 0,
                    maximumBudget: modelUsageData?.imageGenerationModelStrategy?.maximumBudget ?? activeImageGenerationModelStrategy?.maximumBudget ?? 0,
                    usedCountMap: modelUsageData?.imageGenerationModelUsedCount,
                    regenCountMap: modelUsageData?.imageGenerationModelRegenerationCount,
                    quotaHitsMap: modelUsageData?.imageGenerationModelQuotaHitCount,
                    errorHitsMap: modelUsageData?.imageGenerationModelErrorHitCount,
                    censorshipHitsMap: modelUsageData?.imageGenerationModelCensorshipHitCount,
                    brokenHitsMap: modelUsageData?.imageGenerationModelBrokenCount,
                    spentMap: modelUsageData?.imageGenerationModelBudgetSpent,
                    lastUsedMap: modelUsageData?.imageGenerationModelLastUsedTimestamps,
                    lastQuotaMap: modelUsageData?.imageGenerationModelLastQuotaHitTimeStamps,
                    lastErrorMap: modelUsageData?.imageGenerationModelLastErrorHitTimeStamps,
                    durationMap: modelUsageData?.imageGenerationModelTotalSessionDuration,
                    speedMap: modelUsageData?.imageGenerationModelAverageLatencyMs,
                    ttftMap: undefined,
                };
            }
            case 'video': {
                const strategy = activeVideoGenerationModelStrategy ?? modelUsageData?.videoGenerationModelStrategy ?? null;
                return {
                    strategyName: strategy?.name || null,
                    hasStrategy: Boolean(strategy),
                    modelIds: strategy?.videoGenerationModelIds ?? [],
                    modelsList: (allVideoGenerationModels ?? []) as { id: string; name: string }[],
                    isTokenStreaming: false,
                    totalBudgetSpent: modelUsageData?.totalVideoGenerationModelBudgetSpent ?? 0,
                    maximumBudget: modelUsageData?.videoGenerationModelStrategy?.maximumBudget ?? activeVideoGenerationModelStrategy?.maximumBudget ?? 0,
                    usedCountMap: modelUsageData?.videoGenerationModelUsedCount,
                    regenCountMap: modelUsageData?.videoGenerationModelRegenerationCount,
                    quotaHitsMap: modelUsageData?.videoGenerationModelQuotaHitCount,
                    errorHitsMap: modelUsageData?.videoGenerationModelErrorHitCount,
                    censorshipHitsMap: modelUsageData?.videoGenerationModelCensorshipHitCount,
                    brokenHitsMap: modelUsageData?.videoGenerationModelBrokenCount,
                    spentMap: modelUsageData?.videoGenerationModelBudgetSpent,
                    lastUsedMap: modelUsageData?.videoGenerationModelLastUsedTimestamps,
                    lastQuotaMap: modelUsageData?.videoGenerationModelLastQuotaHitTimeStamps,
                    lastErrorMap: modelUsageData?.videoGenerationModelLastErrorHitTimeStamps,
                    durationMap: modelUsageData?.videoGenerationModelTotalSessionDuration,
                    speedMap: modelUsageData?.videoGenerationModelAverageLatencyMs,
                    ttftMap: undefined,
                };
            }
            case 'decision': {
                const strategy = activeDecisionModelStrategy ?? modelUsageData?.decisionModelStrategy ?? null;
                return {
                    strategyName: strategy?.name || null,
                    hasStrategy: Boolean(strategy),
                    modelIds: strategy?.decisionModelIds ?? [],
                    modelsList: (allDecisionModels ?? []) as { id: string; name: string }[],
                    isTokenStreaming: true,
                    totalBudgetSpent: modelUsageData?.totalDecisionModelBudgetSpent ?? 0,
                    maximumBudget: modelUsageData?.decisionModelStrategy?.maximumBudget ?? activeDecisionModelStrategy?.maximumBudget ?? 0,
                    usedCountMap: modelUsageData?.decisionModelUsedCount,
                    regenCountMap: modelUsageData?.decisionModelRegenerationCount,
                    quotaHitsMap: modelUsageData?.decisionModelQuotaHitCount,
                    errorHitsMap: modelUsageData?.decisionModelErrorHitCount,
                    censorshipHitsMap: modelUsageData?.decisionModelCensorshipHitCount,
                    brokenHitsMap: modelUsageData?.decisionModelBrokenCount,
                    spentMap: modelUsageData?.decisionModelBudgetSpent,
                    lastUsedMap: modelUsageData?.decisionModelLastUsedTimestamps,
                    lastQuotaMap: modelUsageData?.decisionModelLastQuotaHitTimeStamps,
                    lastErrorMap: modelUsageData?.decisionModelLastErrorHitTimeStamps,
                    durationMap: modelUsageData?.decisionModelTotalSessionDuration,
                    speedMap: modelUsageData?.decisionModelAverageLatencyMsPerToken,
                    ttftMap: modelUsageData?.decisionModelAverageTimeToFirstToken,
                };
            }
        }
    }, [
        activeModality,
        modelUsageData,
        activeLanguageModelStrategy,
        activeTextToSpeechModelStrategy,
        activeSpeechToTextModelStrategy,
        activeImageGenerationModelStrategy,
        activeVideoGenerationModelStrategy,
        activeDecisionModelStrategy,
        allLanguageModels,
        allTextToSpeechModels,
        allSpeechToTextModels,
        allImageGenerationModels,
        allVideoGenerationModels,
        allDecisionModels,
    ]);

    const strategyModelIds = useMemo(() => new Set(modalityContext.modelIds), [modalityContext.modelIds]);

    const strategyNameMap = useMemo(() => {
        const map = new Map<string, string>();
        for (const modelId of modalityContext.modelIds) {
            const model = modalityContext.modelsList.find(m => m.id === modelId);
            if (model) {
                map.set(modelId, model.name);
            }
        }
        return map;
    }, [modalityContext.modelIds, modalityContext.modelsList]);

    const usagePercent = modelUsageData ? getBudgetUsagePercent(activeModality) : 0;
    const timeUntilReset = modelUsageData ? getTimeUntilReset() : null;

    const latestUsed = getLatestTimestamp(modalityContext.lastUsedMap);
    const latestQuota = getLatestTimestamp(modalityContext.lastQuotaMap);
    const latestError = getLatestTimestamp(modalityContext.lastErrorMap);

    const modelRows = useMemo<ModelRow[]>(() => {
        if (!modelUsageData || strategyModelIds.size === 0) return [];

        const rows: ModelRow[] = [];
        for (const id of strategyModelIds) {
            const uses = modalityContext.usedCountMap?.[id] ?? 0;
            const regenerations = modalityContext.regenCountMap?.[id] ?? 0;
            const quotaHits = modalityContext.quotaHitsMap?.[id] ?? 0;
            const errorHits = modalityContext.errorHitsMap?.[id] ?? 0;
            const censorshipHits = modalityContext.censorshipHitsMap?.[id] ?? 0;
            const brokenHits = modalityContext.brokenHitsMap?.[id] ?? 0;
            const totalHits = quotaHits + errorHits;
            const reliability = uses > 0 ? Math.min(1, totalHits / uses) : 0;
            const qualityScore = computeQualityScore(uses, regenerations);
            rows.push({
                id,
                name: strategyNameMap.get(id) || id.substring(0, 8),
                speed: modalityContext.speedMap?.[id] ?? Number.POSITIVE_INFINITY,
                ttft: modalityContext.ttftMap?.[id] ?? Number.POSITIVE_INFINITY,
                uses,
                regenerations,
                qualityScore,
                quotaHits,
                errorHits,
                censorshipHits,
                brokenHits,
                reliability,
                spent: modalityContext.spentMap?.[id] ?? 0,
                lastUsed: modalityContext.lastUsedMap?.[id] ?? 0,
                totalSessionDuration: modalityContext.durationMap?.[id] ?? 0,
            });
        }
        return rows;
    }, [modelUsageData, strategyModelIds, strategyNameMap, modalityContext]);

    const aggregateStats = useMemo(() => {
        const totalUses = modelRows.reduce((sum, r) => sum + r.uses, 0);
        const totalRegenerations = modelRows.reduce((sum, r) => sum + r.regenerations, 0);
        const totalQuotaHits = modelRows.reduce((sum, r) => sum + r.quotaHits, 0);
        const totalErrorHits = modelRows.reduce((sum, r) => sum + r.errorHits, 0);
        const totalCensorshipHits = modelRows.reduce((sum, r) => sum + r.censorshipHits, 0);
        const totalBrokenHits = modelRows.reduce((sum, r) => sum + r.brokenHits, 0);
        const totalDuration = modelRows.reduce((sum, r) => sum + r.totalSessionDuration, 0);
        const speedValues = modelRows.filter(r => Number.isFinite(r.speed) && r.speed > 0).map(r => r.speed);
        const ttftValues = modelRows.filter(r => Number.isFinite(r.ttft) && r.ttft > 0).map(r => r.ttft);
        const avgSpeed = speedValues.length > 0 ? speedValues.reduce((a, b) => a + b, 0) / speedValues.length : 0;
        const avgTtft = ttftValues.length > 0 ? ttftValues.reduce((a, b) => a + b, 0) / ttftValues.length : 0;
        const overallReliability = totalUses > 0 ? Math.min(1, (totalQuotaHits + totalErrorHits) / totalUses) : 0;
        const overallQuality = computeQualityScore(totalUses, totalRegenerations);
        const successfulCount = Math.max(0, totalUses - totalQuotaHits - totalErrorHits);
        const successPct = totalUses > 0 ? Math.round((successfulCount / totalUses) * 100) : 0;
        return {
            totalUses, totalRegenerations, totalQuotaHits, totalErrorHits,
            totalCensorshipHits, totalBrokenHits, totalDuration,
            avgSpeed, avgTtft, overallReliability, overallQuality, successfulCount, successPct,
        };
    }, [modelRows]);

    const sortedRows = useMemo(() => {
        const sorted = [...modelRows];
        sorted.sort((a, b) => {
            let cmp = 0;
            switch (sortField) {
                case 'name': cmp = a.name.localeCompare(b.name); break;
                case 'speed': cmp = a.speed - b.speed; break;
                case 'ttft': cmp = a.ttft - b.ttft; break;
                case 'reliability': cmp = a.reliability - b.reliability; break;
                case 'quality': cmp = a.qualityScore - b.qualityScore; break;
                case 'spent': cmp = a.spent - b.spent; break;
                case 'uses': cmp = a.uses - b.uses; break;
                case 'regenerations': cmp = a.regenerations - b.regenerations; break;
                case 'errors': cmp = (a.quotaHits + a.errorHits) - (b.quotaHits + b.errorHits); break;
                case 'censorship': cmp = a.censorshipHits - b.censorshipHits; break;
                case 'broken': cmp = a.brokenHits - b.brokenHits; break;
                case 'duration': cmp = a.totalSessionDuration - b.totalSessionDuration; break;
            }
            return sortDirection === 'asc' ? cmp : -cmp;
        });
        return sorted;
    }, [modelRows, sortField, sortDirection]);

    const handleSort = (field: SortField) => {
        if (sortField === field) {
            setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
        } else {
            setSortField(field);
            setSortDirection('desc');
        }
    };

    const sortIndicator = (field: SortField) => {
        if (sortField !== field) return '';
        return sortDirection === 'asc' ? ' ↑' : ' ↓';
    };

    const runAction = async (action: () => Promise<boolean>) => {
        if (isReadOnly) return false;
        setIsSaving(true);
        try { return await action(); } finally { setIsSaving(false); }
    };

    const hasAnyActiveStrategy = Boolean(
        activeLanguageModelStrategy ||
        activeTextToSpeechModelStrategy ||
        activeSpeechToTextModelStrategy ||
        activeImageGenerationModelStrategy ||
        activeVideoGenerationModelStrategy ||
        activeDecisionModelStrategy
    );

    const handleCreate = async () => {
        if (isReadOnly || !hasAnyActiveStrategy) return;
        await runAction(() =>
            createModelUsageData(
                activeLanguageModelStrategy ?? defaultLanguageModelStrategy,
                24 * 60 * 60 * 1000,
                activeTextToSpeechModelStrategy ?? undefined,
                activeSpeechToTextModelStrategy ?? undefined,
                activeImageGenerationModelStrategy ?? undefined,
                activeVideoGenerationModelStrategy ?? undefined,
                activeDecisionModelStrategy ?? undefined,
            )
        );
    };

    const handlePresetResetDuration = async (duration: number) => {
        if (isReadOnly || !modelUsageData) return;
        await runAction(() => setResetDuration(duration));
    };

    const handleCustomResetDuration = async () => {
        if (isReadOnly || !modelUsageData) return;
        const duration = Math.max(0, customResetHours) * 60 * 60 * 1000;
        await runAction(() => setResetDuration(duration));
    };

    const handleSetBudgetSpent = async () => {
        if (isReadOnly || !modelUsageData) return;
        const value = Number(budgetAdjustAmount);
        if (!Number.isFinite(value) || value < 0) return;
        await runAction(() => setBudgetSpent(value, activeModality));
        setBudgetAdjustAmount('');
    };

    const handleAddBudgetSpent = async () => {
        if (isReadOnly || !modelUsageData) return;
        const value = Number(budgetAdjustAmount);
        if (!Number.isFinite(value) || value <= 0) return;
        const max = modalityContext.maximumBudget;
        const current = modalityContext.totalBudgetSpent;
        const newSpent = max > 0 ? Math.min(max, current + value) : current + value;
        await runAction(() => setBudgetSpent(newSpent, activeModality));
        setBudgetAdjustAmount('');
    };

    const handleSubtractBudgetSpent = async () => {
        if (isReadOnly || !modelUsageData) return;
        const value = Number(budgetAdjustAmount);
        if (!Number.isFinite(value) || value <= 0) return;
        const newSpent = Math.max(0, modalityContext.totalBudgetSpent - value);
        await runAction(() => setBudgetSpent(newSpent, activeModality));
        setBudgetAdjustAmount('');
    };

    const handleLatencyAlphaSave = async () => {
        if (isReadOnly || !modelUsageData) return;
        const value = Number(latencyAlpha);
        if (!Number.isFinite(value) || value <= 0 || value >= 1) return;
        await runAction(() =>
            updateModelUsageData(data => ({
                ...data,
                averageLatencyMsExponentialMovingAverageSmoothing: value,
            }))
        );
        setLatencyAlpha('');
    };

    const handleSpeedAlphaSave = async () => {
        if (isReadOnly || !modelUsageData) return;
        const value = Number(speedAlpha);
        if (!Number.isFinite(value) || value <= 0 || value >= 1) return;
        await runAction(() =>
            updateModelUsageData(data => ({
                ...data,
                averageLatencyMsPerTokenExponentialMovingAverageSmoothing: value,
            }))
        );
        setSpeedAlpha('');
    };

    const handleTtftAlphaSave = async () => {
        if (isReadOnly || !modelUsageData) return;
        const value = Number(ttftAlpha);
        if (!Number.isFinite(value) || value <= 0 || value >= 1) return;
        await runAction(() =>
            updateModelUsageData(data => ({
                ...data,
                averageTimeToFirstTokenExponentialMovingAverageSmoothing: value,
            }))
        );
        setTtftAlpha('');
    };

    const activeModalityLabel = MODALITY_TABS.find(t => t.id === activeModality)?.label ?? 'Model';

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content modal-content-manager" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>Model Usage Control</h2>
                    <div className="modal-header-actions">
                        <button type="button" className="close-button close-button-spaced" onClick={onClose}>×</button>
                    </div>
                </div>

                {/* Modality Tabs */}
                <div className="entity-tab-bar" style={{ padding: '0 20px', marginBottom: 0, borderBottom: '1px solid var(--border)', background: 'var(--social-bg)' }}>
                    {MODALITY_TABS.map(tab => (
                        <button
                            key={tab.id}
                            type="button"
                            onClick={() => setActiveModality(tab.id)}
                            className={`entity-tab-button ${activeModality === tab.id ? 'entity-tab-button-active' : ''}`}
                        >
                            {tab.icon} {tab.label}
                        </button>
                    ))}
                </div>

                <div className="modal-body">
                    {isLoading ? (
                        <div className="empty-state">Loading model usage data...</div>
                    ) : (
                        <fieldset disabled={isReadOnly} style={{ margin: 0, border: 'none', background: 'transparent', padding: 0, minWidth: 0 }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                {!modelUsageData && (
                                    <div className="model-usage-section">
                                        <span className="model-usage-section-title">Initialize Model Usage Data</span>
                                        <div className="model-usage-hint" style={{ marginBottom: '8px' }}>
                                            No global model usage data exists yet. Activate a model strategy first, then initialize tracking from it.
                                        </div>
                                        {activeLanguageModelStrategy ? (
                                            <div style={{ marginBottom: '8px', padding: '8px', background: 'var(--social-bg)', border: '1px solid var(--border)', borderRadius: '6px', fontSize: '0.75rem' }}>
                                                Active Language Model strategy: <strong>{activeLanguageModelStrategy.name}</strong> — ${formatCost(activeLanguageModelStrategy.maximumBudget)}
                                            </div>
                                        ) : hasAnyActiveStrategy ? (
                                            <div style={{ marginBottom: '8px', padding: '8px', background: 'var(--social-bg)', border: '1px solid var(--border)', borderRadius: '6px', fontSize: '0.75rem' }}>
                                                Active strategy detected. Language model strategy will use defaults until one is activated.
                                            </div>
                                        ) : (
                                            <div className="editor-error-message" style={{ marginTop: '4px', fontSize: '0.7rem' }}>
                                                No active model strategy. Activate a strategy from a Model Strategies manager first.
                                            </div>
                                        )}
                                        {!isReadOnly && (
                                            <button type="button" className="model-usage-button model-usage-button-primary" disabled={!hasAnyActiveStrategy || isSaving || isReadOnly} onClick={handleCreate} style={{ marginTop: '8px' }}>
                                                Create Model Usage Data
                                            </button>
                                        )}
                                    </div>
                                )}

                                {modelUsageData && (
                                    <>
                                        <div className="model-usage-section">
                                            <span className="model-usage-section-title">{activeModalityLabel} Overview</span>
                                            <div className="model-usage-stat-grid">
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Strategy</span>
                                                    <span className="model-usage-stat-value">{modalityContext.strategyName || 'None'}</span>
                                                </div>
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Budget Spent</span>
                                                    <span className="model-usage-stat-value">${formatCost(modalityContext.totalBudgetSpent)} / ${formatCost(modalityContext.maximumBudget)} ({Math.round(usagePercent)}%)</span>
                                                </div>
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Reset Duration</span>
                                                    <span className="model-usage-stat-value">{formatDuration(modelUsageData.resetDuration)}</span>
                                                </div>
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Next Reset</span>
                                                    <span className="model-usage-stat-value">{timeUntilReset === null ? 'Disabled' : timeUntilReset <= 0 ? 'Due now' : `in ${formatDuration(timeUntilReset)}`}</span>
                                                </div>
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Last Reset</span>
                                                    <span className="model-usage-stat-value">{formatTimestamp(modelUsageData.lastResetTimestamp)}</span>
                                                </div>
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Last Updated</span>
                                                    <span className="model-usage-stat-value">{formatTimestamp(modelUsageData.lastUpdatedTimestamp)}</span>
                                                </div>
                                            </div>
                                            <div className="model-usage-progress-track">
                                                <div className="model-usage-progress-fill" style={{ width: `${usagePercent}%`, background: usagePercent >= 95 ? '#ff4444' : usagePercent >= 80 ? '#ffaa00' : undefined }} />
                                            </div>
                                        </div>

                                        <div className="model-usage-section">
                                            <span className="model-usage-section-title">Aggregate Performance</span>
                                            <div className="model-usage-stat-grid">
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Total Requests</span>
                                                    <span className="model-usage-stat-value">{aggregateStats.totalUses}</span>
                                                </div>
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Successful</span>
                                                    <span className="model-usage-stat-value" style={{ color: '#10b981' }}>
                                                        {aggregateStats.successfulCount}
                                                        {aggregateStats.totalUses > 0 && ` (${aggregateStats.successPct}%)`}
                                                    </span>
                                                </div>
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Regenerations</span>
                                                    <span className="model-usage-stat-value" style={{ color: aggregateStats.totalRegenerations > 0 ? '#f59e0b' : undefined }}>
                                                        {aggregateStats.totalRegenerations}
                                                    </span>
                                                </div>
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Quality Score</span>
                                                    <span className="model-usage-stat-value" style={{
                                                        color: aggregateStats.overallQuality >= 0.8 ? '#10b981'
                                                             : aggregateStats.overallQuality >= 0.5 ? '#f59e0b'
                                                             : aggregateStats.totalUses > 0 ? '#ef4444'
                                                             : undefined,
                                                        fontWeight: 'bold',
                                                    }}>
                                                        {aggregateStats.totalUses > 0 ? `${Math.round(aggregateStats.overallQuality * 100)}%` : '—'}
                                                    </span>
                                                </div>
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Censorship Hits</span>
                                                    <span className="model-usage-stat-value" style={{ color: '#a855f7' }}>{aggregateStats.totalCensorshipHits}</span>
                                                </div>
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Broken Responses</span>
                                                    <span className="model-usage-stat-value" style={{ color: '#f59e0b' }}>{aggregateStats.totalBrokenHits}</span>
                                                </div>
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Quota Hits</span>
                                                    <span className="model-usage-stat-value" style={{ color: '#f97316' }}>{aggregateStats.totalQuotaHits}</span>
                                                </div>
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Error Hits</span>
                                                    <span className="model-usage-stat-value" style={{ color: '#ef4444' }}>{aggregateStats.totalErrorHits}</span>
                                                </div>
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Reliability</span>
                                                    <span className="model-usage-stat-value">{aggregateStats.totalUses > 0 ? `${Math.round((1 - aggregateStats.overallReliability) * 100)}%` : '—'}</span>
                                                </div>
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">{modalityContext.isTokenStreaming ? 'Average Speed' : 'Average Latency'}</span>
                                                    <span className="model-usage-stat-value">
                                                        {aggregateStats.avgSpeed > 0
                                                            ? (modalityContext.isTokenStreaming ? `${formatMs(aggregateStats.avgSpeed)}/token` : formatMs(aggregateStats.avgSpeed))
                                                            : '—'}
                                                    </span>
                                                </div>
                                                {modalityContext.isTokenStreaming && (
                                                    <div className="model-usage-stat-row">
                                                        <span className="model-usage-stat-label">Average TTFT</span>
                                                        <span className="model-usage-stat-value">{aggregateStats.avgTtft > 0 ? formatMs(aggregateStats.avgTtft) : '—'}</span>
                                                    </div>
                                                )}
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Total Session Time</span>
                                                    <span className="model-usage-stat-value">{formatSessionDuration(aggregateStats.totalDuration)}</span>
                                                </div>
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Active Models</span>
                                                    <span className="model-usage-stat-value">{modelRows.filter(r => r.uses > 0).length} / {modelRows.length}</span>
                                                </div>
                                            </div>
                                        </div>

                                        {modelRows.length > 0 && (
                                            <div className="model-usage-section">
                                                <span className="model-usage-section-title">Model Performance</span>
                                                <div className="model-usage-table-wrapper">
                                                    <table className="model-usage-table">
                                                        <thead>
                                                            <tr>
                                                                <th onClick={() => handleSort('name')}>Model{sortIndicator('name')}</th>
                                                                <th className="sort-right" onClick={() => handleSort('quality')}>Quality{sortIndicator('quality')}</th>
                                                                <th className="sort-right" onClick={() => handleSort('uses')}>Uses{sortIndicator('uses')}</th>
                                                                <th className="sort-right" onClick={() => handleSort('regenerations')}>Regen{sortIndicator('regenerations')}</th>
                                                                <th className="sort-right" onClick={() => handleSort('speed')}>{modalityContext.isTokenStreaming ? 'Speed' : 'Latency'}{sortIndicator('speed')}</th>
                                                                {modalityContext.isTokenStreaming && (
                                                                    <th className="sort-right" onClick={() => handleSort('ttft')}>TTFT{sortIndicator('ttft')}</th>
                                                                )}
                                                                <th className="sort-right" onClick={() => handleSort('duration')}>Duration{sortIndicator('duration')}</th>
                                                                <th className="sort-right" onClick={() => handleSort('reliability')}>Rel%{sortIndicator('reliability')}</th>
                                                                <th className="sort-right" onClick={() => handleSort('spent')}>Spent{sortIndicator('spent')}</th>
                                                                <th className="sort-right" onClick={() => handleSort('censorship')}>Cens{sortIndicator('censorship')}</th>
                                                                <th className="sort-right" onClick={() => handleSort('broken')}>Brkn{sortIndicator('broken')}</th>
                                                                <th className="sort-right" onClick={() => handleSort('errors')}>Errs{sortIndicator('errors')}</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody>
                                                            {sortedRows.map(row => {
                                                                const relPct = row.uses > 0 ? Math.max(0, Math.round((1 - Math.min(1, row.reliability)) * 100)) : null;
                                                                const relColor = relPct === null ? undefined : relPct >= 95 ? '#10b981' : relPct >= 80 ? '#f59e0b' : '#ef4444';
                                                                const qualityPct = row.uses > 0 ? Math.round(row.qualityScore * 100) : null;
                                                                const qualityColor = qualityPct === null ? undefined
                                                                    : qualityPct >= 80 ? '#10b981'
                                                                    : qualityPct >= 50 ? '#f59e0b'
                                                                    : '#ef4444';
                                                                const confidencePct = row.uses > 0 ? Math.min(100, Math.round((row.uses / QUALITY_CONFIDENCE_THRESHOLD) * 100)) : 0;
                                                                return (
                                                                    <tr key={row.id}>
                                                                        <td className="name-cell" title={row.name}>{row.name}</td>
                                                                        <td className="num" style={{ color: qualityColor, fontWeight: 'bold' }} title={row.uses > 0 ? `Acceptance × Confidence (${confidencePct}%)` : 'No data'}>
                                                                            {qualityPct !== null ? `${qualityPct}%` : '—'}
                                                                        </td>
                                                                        <td className="num">{row.uses}</td>
                                                                        <td className="num" style={{ color: row.regenerations > 0 ? '#f59e0b' : undefined }}>
                                                                            {row.regenerations > 0 ? row.regenerations : '—'}
                                                                        </td>
                                                                        <td className="num">{Number.isFinite(row.speed) && row.speed > 0 ? formatMs(row.speed) : '—'}</td>
                                                                        {modalityContext.isTokenStreaming && (
                                                                            <td className="num">{Number.isFinite(row.ttft) && row.ttft > 0 ? formatMs(row.ttft) : '—'}</td>
                                                                        )}
                                                                        <td className="num">{row.totalSessionDuration > 0 ? formatSessionDuration(row.totalSessionDuration) : '—'}</td>
                                                                        <td className="num" style={{ color: relColor }}>{relPct !== null ? `${relPct}%` : '—'}</td>
                                                                        <td className="num">{row.spent > 0 ? `$${formatCost(row.spent)}` : '—'}</td>
                                                                        <td className="num" style={{ color: row.censorshipHits > 0 ? '#a855f7' : undefined }}>{row.censorshipHits > 0 ? row.censorshipHits : '—'}</td>
                                                                        <td className="num" style={{ color: row.brokenHits > 0 ? '#f97316' : undefined }}>{row.brokenHits > 0 ? row.brokenHits : '—'}</td>
                                                                        <td className="num" style={{ color: row.errorHits > 0 ? '#ef4444' : undefined }}>{row.errorHits > 0 ? `${row.errorHits}` : '—'}</td>
                                                                    </tr>
                                                                );
                                                            })}
                                                        </tbody>
                                                    </table>
                                                </div>
                                                <div className="model-usage-hint">
                                                    Quality = acceptance rate × confidence ({QUALITY_CONFIDENCE_THRESHOLD} uses for full confidence).
                                                    Regen = user-initiated regenerations.
                                                    Rel% = 100 − (quota+error hits ÷ uses).
                                                    Cens = censorship refusals. Brkn = empty responses.
                                                    Click headers to sort. Default sort: Quality (descending).
                                                </div>
                                            </div>
                                        )}

                                        {modelRows.length === 0 && modalityContext.hasStrategy && (
                                            <div className="model-usage-section">
                                                <div className="model-usage-hint">No models in the active {activeModalityLabel.toLowerCase()} strategy. Add models to the strategy to see performance data.</div>
                                            </div>
                                        )}

                                        <div className="model-usage-section">
                                            <span className="model-usage-section-title">Runtime Timestamps ({activeModalityLabel})</span>
                                            <div className="model-usage-stat-grid">
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Models Used</span>
                                                    <span className="model-usage-stat-value">{countKeys(modalityContext.lastUsedMap)}</span>
                                                </div>
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Last Use</span>
                                                    <span className="model-usage-stat-value">{formatTimestamp(latestUsed)}</span>
                                                </div>
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Quota Hit Models</span>
                                                    <span className="model-usage-stat-value">{countKeys(modalityContext.lastQuotaMap)}</span>
                                                </div>
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Latest Quota Hit</span>
                                                    <span className="model-usage-stat-value">{formatTimestamp(latestQuota)}</span>
                                                </div>
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Error Hit Models</span>
                                                    <span className="model-usage-stat-value">{countKeys(modalityContext.lastErrorMap)}</span>
                                                </div>
                                                <div className="model-usage-stat-row">
                                                    <span className="model-usage-stat-label">Latest Error Hit</span>
                                                    <span className="model-usage-stat-value">{formatTimestamp(latestError)}</span>
                                                </div>
                                            </div>
                                            {!isReadOnly && (
                                                <div className="model-usage-button-group" style={{ marginTop: '10px' }}>
                                                    <button type="button" className="model-usage-button" disabled={isSaving || isReadOnly} onClick={() => runAction(() => clearModelLastUsedTimestamps(activeModality))}>Clear Used</button>
                                                    <button type="button" className="model-usage-button" disabled={isSaving || isReadOnly} onClick={() => runAction(() => clearQuotaTimestamps(activeModality))}>Clear Quotas</button>
                                                    <button type="button" className="model-usage-button" disabled={isSaving || isReadOnly} onClick={() => runAction(() => clearErrorTimestamps(activeModality))}>Clear Errors</button>
                                                    <button type="button" className="model-usage-button" disabled={isSaving || isReadOnly} onClick={() => runAction(() => clearDurationTimestamps(activeModality))}>Clear Duration</button>
                                                    <button type="button" className="model-usage-button model-usage-button-danger" disabled={isSaving || isReadOnly} onClick={() => runAction(() => clearAllModelTelemetry(activeModality))}>Clear Telemetry</button>
                                                </div>
                                            )}
                                        </div>

                                        <div className="model-usage-section">
                                            <span className="model-usage-section-title">Reset Schedule (Global)</span>
                                            <div className="model-usage-button-group" style={{ marginBottom: '10px' }}>
                                                {RESET_PRESETS.map(preset => (
                                                    <button
                                                        key={preset.label}
                                                        type="button"
                                                        className={`model-usage-button ${modelUsageData.resetDuration === preset.value ? 'model-usage-button-active' : ''}`}
                                                        disabled={isSaving || isReadOnly}
                                                        onClick={() => handlePresetResetDuration(preset.value)}
                                                    >
                                                        {preset.label}
                                                    </button>
                                                ))}
                                            </div>
                                            <div className="model-usage-control-row">
                                                <div className="model-usage-control-field">
                                                    <label className="model-usage-control-label">Custom Hours</label>
                                                    <input
                                                        type="number"
                                                        className="model-usage-control-input"
                                                        min="0"
                                                        step="1"
                                                        value={customResetHours}
                                                        readOnly={isReadOnly}
                                                        disabled={isSaving || isReadOnly}
                                                        onChange={e => setCustomResetHours(Number(e.target.value) || 0)}
                                                    />
                                                </div>
                                                {!isReadOnly && (
                                                    <button type="button" className="model-usage-button model-usage-button-primary model-usage-button-action" disabled={isSaving || isReadOnly} onClick={handleCustomResetDuration}>Apply</button>
                                                )}
                                            </div>
                                        </div>

                                        <div className="model-usage-section">
                                            <span className="model-usage-section-title">EMA Sensitivity (Global)</span>
                                            <div className="model-usage-hint" style={{ marginBottom: '8px' }}>
                                                Controls adaptation speed. Lower = smoother historical weighting. Higher = faster reaction to recent changes. Range: 0–1.
                                            </div>
                                            <div className="model-usage-control-row">
                                                <div className="model-usage-control-field">
                                                    <label className="model-usage-control-label">Latency α (current: {(modelUsageData.averageLatencyMsExponentialMovingAverageSmoothing ?? 0.2).toFixed(3)})</label>
                                                    <input
                                                        type="text"
                                                        inputMode="decimal"
                                                        className="model-usage-control-input"
                                                        placeholder={(modelUsageData.averageLatencyMsExponentialMovingAverageSmoothing ?? 0.2).toFixed(3)}
                                                        value={latencyAlpha}
                                                        readOnly={isReadOnly}
                                                        disabled={isSaving || isReadOnly}
                                                        onChange={e => setLatencyAlpha(e.target.value)}
                                                    />
                                                </div>
                                                {!isReadOnly && (
                                                    <button type="button" className="model-usage-button model-usage-button-primary model-usage-button-action" disabled={isSaving || isReadOnly || latencyAlpha === ''} onClick={handleLatencyAlphaSave}>Save</button>
                                                )}
                                            </div>
                                            <div className="model-usage-control-row">
                                                <div className="model-usage-control-field">
                                                    <label className="model-usage-control-label">Speed α (current: {(modelUsageData.averageLatencyMsPerTokenExponentialMovingAverageSmoothing ?? 0.2).toFixed(3)})</label>
                                                    <input
                                                        type="text"
                                                        inputMode="decimal"
                                                        className="model-usage-control-input"
                                                        placeholder={(modelUsageData.averageLatencyMsPerTokenExponentialMovingAverageSmoothing ?? 0.2).toFixed(3)}
                                                        value={speedAlpha}
                                                        readOnly={isReadOnly}
                                                        disabled={isSaving || isReadOnly}
                                                        onChange={e => setSpeedAlpha(e.target.value)}
                                                    />
                                                </div>
                                                {!isReadOnly && (
                                                    <button type="button" className="model-usage-button model-usage-button-primary model-usage-button-action" disabled={isSaving || isReadOnly || speedAlpha === ''} onClick={handleSpeedAlphaSave}>Save</button>
                                                )}
                                            </div>
                                            <div className="model-usage-control-row">
                                                <div className="model-usage-control-field">
                                                    <label className="model-usage-control-label">TTFT α (current: {(modelUsageData.averageTimeToFirstTokenExponentialMovingAverageSmoothing ?? 0.2).toFixed(3)})</label>
                                                    <input
                                                        type="text"
                                                        inputMode="decimal"
                                                        className="model-usage-control-input"
                                                        placeholder={(modelUsageData.averageTimeToFirstTokenExponentialMovingAverageSmoothing ?? 0.2).toFixed(3)}
                                                        value={ttftAlpha}
                                                        readOnly={isReadOnly}
                                                        disabled={isSaving || isReadOnly}
                                                        onChange={e => setTtftAlpha(e.target.value)}
                                                    />
                                                </div>
                                                {!isReadOnly && (
                                                    <button type="button" className="model-usage-button model-usage-button-primary model-usage-button-action" disabled={isSaving || isReadOnly || ttftAlpha === ''} onClick={handleTtftAlphaSave}>Save</button>
                                                )}
                                            </div>
                                        </div>

                                        {!isReadOnly && (
                                            <div className="model-usage-section">
                                                <span className="model-usage-section-title">Budget Editing ({activeModalityLabel})</span>
                                                <div className="model-usage-control-row">
                                                    <div className="model-usage-control-field">
                                                        <label className="model-usage-control-label">Amount ($)</label>
                                                        <input
                                                            type="text"
                                                            inputMode="decimal"
                                                            className="model-usage-control-input"
                                                            placeholder="0.0000"
                                                            value={budgetAdjustAmount}
                                                            readOnly={isReadOnly}
                                                            disabled={isSaving || isReadOnly}
                                                            onChange={e => setBudgetAdjustAmount(e.target.value)}
                                                        />
                                                    </div>
                                                </div>
                                                <div className="model-usage-button-group" style={{ marginTop: '8px' }}>
                                                    <button type="button" className="model-usage-button model-usage-button-primary" disabled={isSaving || isReadOnly || budgetAdjustAmount === ''} onClick={handleAddBudgetSpent}>+ Add</button>
                                                    <button type="button" className="model-usage-button" disabled={isSaving || isReadOnly || budgetAdjustAmount === ''} onClick={handleSubtractBudgetSpent}>− Subtract</button>
                                                    <button type="button" className="model-usage-button" disabled={isSaving || isReadOnly || budgetAdjustAmount === ''} onClick={handleSetBudgetSpent} style={{ borderColor: 'var(--accent)' }}>Set Exact</button>
                                                </div>
                                                <div className="model-usage-button-group" style={{ marginTop: '10px' }}>
                                                    <button type="button" className="model-usage-button model-usage-button-danger" disabled={isSaving || isReadOnly} onClick={() => runAction(() => resetBudget(activeModality))}>Reset {activeModalityLabel} Budget</button>
                                                    <button type="button" className="model-usage-button model-usage-button-danger" disabled={isSaving || isReadOnly} onClick={() => runAction(() => resetBudget())}>Reset All Budgets</button>
                                                </div>
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>
                        </fieldset>
                    )}
                </div>
            </div>
        </div>
    );
}