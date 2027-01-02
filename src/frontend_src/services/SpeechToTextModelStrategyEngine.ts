// src/frontend_src/services/SpeechToTextModelStrategyEngine.ts

import type { SpeechToTextModelStrategy, ModelUsageData, SpeechToTextModel } from '../types';
import { getSpeechToTextModelEngine, type AutoListenOptions } from './SpeechToTextModelEngine';
import { saveRawModelUsageData } from '../storages/serverStorage';
import { useRuntimeStore } from '../hooks/useRuntimeStore';

// ─── Types ───────────────────────────────────────────────────────────

export interface RunningSpeechToTextModelState {
    isRunning: boolean;
    port?: number;
    status?: string;
    isIdle?: boolean;
}

export interface SpeechToTextPricing {
    inputCostPerMillion: number;
    outputCostPerMillion: number;
    costPerSecond: number;
}

// ─── Helpers ────────────────────────────────────────────────────────

function buildPricing(model: SpeechToTextModel): SpeechToTextPricing {
    return {
        inputCostPerMillion: model.inputCostPerOneMillionTokens ?? 0,
        outputCostPerMillion: model.outputCostPerOneMillionTokens ?? 0,
        costPerSecond: model.costPerSecond ?? 0,
    };
}

function isFreeSpeechToTextModel(model: SpeechToTextModel): boolean {
    const pricing = buildPricing(model);
    return (
        pricing.inputCostPerMillion <= 0 &&
        pricing.outputCostPerMillion <= 0 &&
        pricing.costPerSecond <= 0
    );
}

function estimateAudioDurationFromBuffer(buffer: Float32Array, sampleRate = 16000): number {
    return Math.max(0.1, buffer.length / sampleRate);
}

function estimateAudioDurationFromFile(file: File): number {
    if (file.size > 44) {
        return Math.max(0.5, (file.size - 44) / 32000);
    }
    return 1.0;
}

function calculateSpeechToTextCost(
    durationSeconds: number,
    transcriptionText: string,
    pricing: SpeechToTextPricing,
): number {
    const tokens = Math.ceil(transcriptionText.length / 4);
    const outputCost = (tokens / 1_000_000) * pricing.outputCostPerMillion;
    const timeCost = durationSeconds * pricing.costPerSecond;
    return outputCost + timeCost;
}

function isAbortError(e: unknown): boolean {
    const err = e as { name?: string };
    return err?.name === 'AbortError';
}

function isQuotaError(e: unknown): boolean {
    const obj = e as Record<string, unknown>;
    const status = obj?.status ?? obj?.statusCode;
    const message = ((e as Error)?.message || '').toLowerCase();

    return (
        status === 429 ||
        status === 403 ||
        status === 503 ||
        message.includes('rate limit') ||
        message.includes('usage limit') ||
        message.includes('quota') ||
        message.includes('credit') ||
        message.includes('exceeded') ||
        message.includes('insufficient') ||
        message.includes('billing') ||
        message.includes('allowance') ||
        message.includes('subscribe') ||
        message.includes('too many requests') ||
        message.includes('429') ||
        message.includes('api error')
    );
}

function isConnectionDeadError(e: unknown): boolean {
    const message = ((e as Error)?.message || '').toLowerCase();
    return (
        message.includes('failed to fetch') ||
        message.includes('networkerror') ||
        message.includes('econnrefused') ||
        message.includes('enotfound') ||
        message.includes('etimedout') ||
        message.includes('socket hang up') ||
        message.includes('502') ||
        message.includes('504')
    );
}

function isResetDue(data: ModelUsageData): boolean {
    if (data.resetDuration <= 0) return false;
    return Date.now() - data.lastResetTimestamp >= data.resetDuration;
}

function applyResetIfDue(data: ModelUsageData): void {
    if (!isResetDue(data)) return;

    data.totalSpeechToTextModelBudgetSpent = 0;
    data.speechToTextModelLastQuotaHitTimeStamps = {};
    data.speechToTextModelLastErrorHitTimeStamps = {};
    data.lastResetTimestamp = Date.now();
}

// ─── Sliding Window Rate Limiter ─────────────────────────────────────

const RATE_LIMIT_COOLDOWN_MS = 30_000;
const SLIDING_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 30;

interface RateLimitState {
    requestTimestamps: number[];
    lastRateLimitTimestamp: number;
}

// ─── Engine ──────────────────────────────────────────────────────────

const QUALITY_CONFIDENCE_THRESHOLD = 20;

export class SpeechToTextModelStrategyEngine {
    private strategy: SpeechToTextModelStrategy;
    private modelUsageData: ModelUsageData;
    private runningSpeechToTextModels: Record<string, RunningSpeechToTextModelState>;
    private loadLocalModel: ((id: string) => Promise<number | null>) | null;
    private allSpeechToTextModelsById: Map<string, SpeechToTextModel>;
    private engine = getSpeechToTextModelEngine();
    private _selectedSpeechToTextModelId: string | null = null;

    private rateLimitStates: Map<string, RateLimitState> = new Map();
    private inFlightLoads: Map<string, Promise<boolean>> = new Map();
    private usageSaveTimer: ReturnType<typeof setTimeout> | null = null;
    private readonly USAGE_SAVE_DEBOUNCE_MS = 2000;

    constructor(
        strategy: SpeechToTextModelStrategy,
        modelUsageData: ModelUsageData,
        runningSpeechToTextModels: Record<string, RunningSpeechToTextModelState>,
        allSpeechToTextModels: SpeechToTextModel[],
        loadLocalModel?: (id: string) => Promise<number | null>,
    ) {
        this.strategy = strategy;
        this.modelUsageData = modelUsageData;
        this.runningSpeechToTextModels = runningSpeechToTextModels;
        this.allSpeechToTextModelsById = new Map(allSpeechToTextModels.map((m) => [m.id, m]));
        this.loadLocalModel = loadLocalModel ?? null;

        if (!this.modelUsageData.speechToTextModelBrokenCount)
            this.modelUsageData.speechToTextModelBrokenCount = {};
        if (!this.modelUsageData.speechToTextModelRegenerationCount)
            this.modelUsageData.speechToTextModelRegenerationCount = {};
        if (!this.modelUsageData.speechToTextModelBudgetSpent)
            this.modelUsageData.speechToTextModelBudgetSpent = {};

        applyResetIfDue(this.modelUsageData);
    }

    setStrategy(strategy: SpeechToTextModelStrategy): void {
        this.strategy = strategy;
    }

    setModelUsageData(modelUsageData: ModelUsageData): void {
        this.modelUsageData = modelUsageData;
        if (!this.modelUsageData.speechToTextModelBrokenCount)
            this.modelUsageData.speechToTextModelBrokenCount = {};
        if (!this.modelUsageData.speechToTextModelRegenerationCount)
            this.modelUsageData.speechToTextModelRegenerationCount = {};
        if (!this.modelUsageData.speechToTextModelBudgetSpent)
            this.modelUsageData.speechToTextModelBudgetSpent = {};
        applyResetIfDue(this.modelUsageData);
    }

    setRunningSpeechToTextModels(
        runningModels: Record<string, RunningSpeechToTextModelState>,
    ): void {
        this.runningSpeechToTextModels = runningModels;
        this.engine.setRunningModels(runningModels);
    }

    setAllSpeechToTextModels(allModels: SpeechToTextModel[]): void {
        this.allSpeechToTextModelsById = new Map(allModels.map((m) => [m.id, m]));
    }

    setLoadLocalModel(loadLocalModel: (id: string) => Promise<number | null>): void {
        this.loadLocalModel = loadLocalModel;
    }

    getModelUsageData(): ModelUsageData {
        return this.modelUsageData;
    }
    getLastSelectedSpeechToTextModelId(): string | null {
        return this._selectedSpeechToTextModelId;
    }

    private syncAndScheduleUsageSave(): void {
        useRuntimeStore.getState().setModelUsageData({ ...this.modelUsageData });
        if (this.usageSaveTimer !== null) clearTimeout(this.usageSaveTimer);
        this.usageSaveTimer = setTimeout(() => {
            this.usageSaveTimer = null;
            saveRawModelUsageData(this.modelUsageData).catch((e) =>
                console.warn('[SpeechToTextModelStrategyEngine] Failed to save usage data:', e),
            );
        }, this.USAGE_SAVE_DEBOUNCE_MS);
    }

    async persistUsageData(): Promise<void> {
        if (this.usageSaveTimer !== null) {
            clearTimeout(this.usageSaveTimer);
            this.usageSaveTimer = null;
        }
        await saveRawModelUsageData(this.modelUsageData);
    }

    private readonly strategyBufferTranscriber = (buffer: Float32Array): Promise<string | null> => {
        if (!useRuntimeStore.getState().activeSpeechToTextModelStrategy) {
            return this.engine.transcribeBuffer(buffer);
        }
        return this.transcribeBuffer(buffer);
    };

    // ── Rate Limit Logic ─────────────────────────────────────────────

    private getRateLimitState(modelId: string): RateLimitState {
        let state = this.rateLimitStates.get(modelId);
        if (!state) {
            state = { requestTimestamps: [], lastRateLimitTimestamp: 0 };
            this.rateLimitStates.set(modelId, state);
        }
        return state;
    }

    private recordRequestTimestamp(modelId: string): void {
        const state = this.getRateLimitState(modelId);
        const now = Date.now();
        state.requestTimestamps.push(now);
        const cutoff = now - SLIDING_WINDOW_MS;
        while (state.requestTimestamps.length > 0 && state.requestTimestamps[0] < cutoff) {
            state.requestTimestamps.shift();
        }
    }

    private recordRateLimitHit(modelId: string): void {
        const state = this.getRateLimitState(modelId);
        state.lastRateLimitTimestamp = Date.now();
    }

    private isModelOnCooldown(modelId: string): boolean {
        const state = this.getRateLimitState(modelId);
        if (state.lastRateLimitTimestamp === 0) return false;
        return Date.now() - state.lastRateLimitTimestamp < RATE_LIMIT_COOLDOWN_MS;
    }

    private isModelThrottled(modelId: string): boolean {
        const state = this.getRateLimitState(modelId);
        const now = Date.now();
        const cutoff = now - SLIDING_WINDOW_MS;
        const recentCount = state.requestTimestamps.filter((t) => t >= cutoff).length;
        return recentCount >= MAX_REQUESTS_PER_WINDOW;
    }

    // ── Model Resolution ──────────────────────────────────────────────

    private getSelectedSpeechToTextModels(): SpeechToTextModel[] {
        const models: SpeechToTextModel[] = [];
        for (const id of this.strategy.speechToTextModelIds) {
            const model = this.allSpeechToTextModelsById.get(id);
            if (model) models.push(model);
        }
        return models;
    }

    private getEligibleCandidates(failedIds: Set<string>): SpeechToTextModel[] {
        const selected = this.getSelectedSpeechToTextModels();
        const budgetExceeded =
            this.modelUsageData.totalSpeechToTextModelBudgetSpent >= this.strategy.maximumBudget;

        return selected.filter((model) => {
            if (failedIds.has(model.id)) return false;
            if (budgetExceeded && !isFreeSpeechToTextModel(model)) return false;
            if (this.isModelOnCooldown(model.id)) return false;
            if (this.isModelThrottled(model.id)) return false;
            return true;
        });
    }

    getSpeechToTextModelQualityScore(modelId: string): number {
        const used = this.modelUsageData.speechToTextModelUsedCount?.[modelId] ?? 0;
        const regens = this.modelUsageData.speechToTextModelRegenerationCount?.[modelId] ?? 0;

        if (used === 0) return 0;

        const effectiveRegens = Math.min(regens, used);
        const acceptanceRate = (used - effectiveRegens) / used;
        const confidence = Math.min(1, used / QUALITY_CONFIDENCE_THRESHOLD);

        return acceptanceRate * confidence;
    }

    private computeCompositeQuality(model: SpeechToTextModel): number {
        const modelId = model.id;
        const latency =
            this.modelUsageData.speechToTextModelAverageLatencyMs?.[modelId] ??
            Number.POSITIVE_INFINITY;
        const totalDuration =
            this.modelUsageData.speechToTextModelTotalSessionDuration?.[modelId] ?? 0;
        const usedCount = this.modelUsageData.speechToTextModelUsedCount?.[modelId] ?? 0;
        const quotaHits = this.modelUsageData.speechToTextModelQuotaHitCount?.[modelId] ?? 0;
        const errorHits = this.modelUsageData.speechToTextModelErrorHitCount?.[modelId] ?? 0;
        const brokenHits = this.modelUsageData.speechToTextModelBrokenCount?.[modelId] ?? 0;

        const speedFactor = Number.isFinite(latency) && latency > 0 ? 1 / latency : 1;
        const avgSessionSeconds =
            usedCount > 0 ? Math.max(0.1, totalDuration / usedCount / 1000) : 1;

        const totalFailures = quotaHits + errorHits + brokenHits;
        const reliabilityFactor =
            usedCount > 0 ? Math.max(0.05, (usedCount - totalFailures) / usedCount) : 1;

        return speedFactor * avgSessionSeconds * reliabilityFactor;
    }

    private rankCandidates(candidates: SpeechToTextModel[]): SpeechToTextModel[] {
        const sorted = [...candidates];
        sorted.sort((a, b) => {
            const qualityA = this.strategy.speechToTextModelQualityTiers?.[a.id] ?? 0;
            const qualityB = this.strategy.speechToTextModelQualityTiers?.[b.id] ?? 0;
            if (qualityA !== qualityB) return qualityB - qualityA;

            const costA = this.strategy.speechToTextModelCostTiers?.[a.id] ?? 0;
            const costB = this.strategy.speechToTextModelCostTiers?.[b.id] ?? 0;
            if (costA !== costB) return costA - costB;

            const latencyA = this.strategy.speechToTextModelLatencyMsTiers?.[a.id] ?? 0;
            const latencyB = this.strategy.speechToTextModelLatencyMsTiers?.[b.id] ?? 0;
            if (latencyA !== latencyB) return latencyB - latencyA;

            const aggA = this.getSpeechToTextModelQualityScore(a.id);
            const aggB = this.getSpeechToTextModelQualityScore(b.id);
            if (Math.abs(aggA - aggB) > 0.001) return aggB - aggA;

            const compA = this.computeCompositeQuality(a);
            const compB = this.computeCompositeQuality(b);
            if (Math.abs(compA - compB) > 0.0001) return compB - compA;

            return Math.random() - 0.5;
        });
        return sorted;
    }

    private selectFreeSpeechToTextModel(failedIds: Set<string>): SpeechToTextModel | null {
        const selected = this.getSelectedSpeechToTextModels();
        const freeModels = selected.filter((m) => {
            if (!isFreeSpeechToTextModel(m)) return false;
            if (failedIds.has(m.id)) return false;
            if (this.isModelOnCooldown(m.id)) return false;
            if (this.isModelThrottled(m.id)) return false;
            return true;
        });
        if (freeModels.length === 0) return null;

        const ranked = [...freeModels].sort((a, b) => {
            const scoreA = this.computeCompositeQuality(a);
            const scoreB = this.computeCompositeQuality(b);
            if (Math.abs(scoreA - scoreB) > 0.0001) return scoreB - scoreA;
            return Math.random() - 0.5;
        });

        return ranked[0] ?? null;
    }

    async selectSpeechToTextModelForRequest(
        failedIds: Set<string> = new Set(),
    ): Promise<{ model: SpeechToTextModel; modelId: string } | null> {
        while (true) {
            const candidates = this.getEligibleCandidates(failedIds);
            const ranked = this.rankCandidates(candidates);

            if (ranked.length === 0) {
                const freeModel = this.selectFreeSpeechToTextModel(failedIds);
                if (!freeModel) return null;
                ranked.push(freeModel);
            }

            const target = ranked[0];
            const loaded = await this.ensureSpeechToTextModelLoaded(target);
            if (!loaded) {
                failedIds.add(target.id);
                this.recordError(target.id);
                continue;
            }

            this.engine.setContext(target, this.runningSpeechToTextModels[target.id]?.port);
            this._selectedSpeechToTextModelId = target.id;
            return { model: target, modelId: target.id };
        }
    }

    // ── Transcription Routing & Execution ────────────────────────────

    async transcribeBuffer(buffer: Float32Array): Promise<string | null> {
        if (!buffer || buffer.length === 0) return null;

        applyResetIfDue(this.modelUsageData);
        const failedIds = new Set<string>();
        const durationSec = estimateAudioDurationFromBuffer(buffer);

        while (true) {
            const candidates = this.getEligibleCandidates(failedIds);
            const ranked = this.rankCandidates(candidates);

            if (ranked.length === 0) {
                const freeModel = this.selectFreeSpeechToTextModel(failedIds);
                if (!freeModel) break;
                ranked.push(freeModel);
            }

            const selectedModel = ranked[0];

            const loaded = await this.ensureSpeechToTextModelLoaded(selectedModel);
            if (!loaded) {
                failedIds.add(selectedModel.id);
                this.recordError(selectedModel.id);
                console.warn(
                    `[SpeechToTextModelStrategyEngine] Model ${selectedModel.name} could not be loaded, skipping.`,
                );
                continue;
            }

            this.engine.setContext(
                selectedModel,
                this.runningSpeechToTextModels[selectedModel.id]?.port,
            );
            this._selectedSpeechToTextModelId = selectedModel.id;
            this.recordRequestTimestamp(selectedModel.id);

            const sessionStart = Date.now();
            const pricing = buildPricing(selectedModel);

            try {
                const text = await this.engine.transcribeBuffer(buffer);
                const sessionDuration = Date.now() - sessionStart;

                if (text === null) {
                    this.recordBroken(selectedModel.id);
                    this.recordSessionDuration(selectedModel.id, sessionDuration);
                    this.syncAndScheduleUsageSave();
                    failedIds.add(selectedModel.id);
                    console.warn(
                        `[SpeechToTextModelStrategyEngine] Model ${selectedModel.name} failed transcription buffer pass, rotating.`,
                    );
                    continue;
                }

                const cost = calculateSpeechToTextCost(durationSec, text, pricing);

                this.recordSuccess(selectedModel.id, cost);
                this.recordLatency(selectedModel.id, sessionDuration);
                this.recordSessionDuration(selectedModel.id, sessionDuration);
                this.syncAndScheduleUsageSave();

                return text;
            } catch (e) {
                if (isAbortError(e)) throw e;

                const sessionDuration = Date.now() - sessionStart;
                this.recordSessionDuration(selectedModel.id, sessionDuration);

                if (
                    isConnectionDeadError(e) &&
                    !selectedModel.apiKey &&
                    selectedModel.backend !== 'Other'
                ) {
                    this.clearDeadLocalModelPort(selectedModel.id);
                }

                if (isQuotaError(e)) {
                    failedIds.add(selectedModel.id);
                    this.recordRateLimitHit(selectedModel.id);
                    this.recordQuotaError(selectedModel.id);
                    this.syncAndScheduleUsageSave();
                    console.warn(
                        `[SpeechToTextModelStrategyEngine] Model ${selectedModel.name} hit quota/rate limit, rotating.`,
                    );
                    continue;
                }

                this.recordError(selectedModel.id);
                this.syncAndScheduleUsageSave();
                failedIds.add(selectedModel.id);
                console.warn(
                    `[SpeechToTextModelStrategyEngine] Transcription error with model ${selectedModel.name}, rotating:`,
                    e,
                );
            }
        }

        console.warn(
            '[SpeechToTextModelStrategyEngine] All speech-to-text models exhausted for buffer. Returning null.',
        );
        return null;
    }

    async transcribeFile(file: File, language?: string): Promise<string | null> {
        if (!file || file.size === 0) return null;

        applyResetIfDue(this.modelUsageData);
        const failedIds = new Set<string>();
        const durationSec = estimateAudioDurationFromFile(file);

        while (true) {
            const candidates = this.getEligibleCandidates(failedIds);
            const ranked = this.rankCandidates(candidates);

            if (ranked.length === 0) {
                const freeModel = this.selectFreeSpeechToTextModel(failedIds);
                if (!freeModel) break;
                ranked.push(freeModel);
            }

            const selectedModel = ranked[0];

            const loaded = await this.ensureSpeechToTextModelLoaded(selectedModel);
            if (!loaded) {
                failedIds.add(selectedModel.id);
                this.recordError(selectedModel.id);
                console.warn(
                    `[SpeechToTextModelStrategyEngine] Model ${selectedModel.name} could not be loaded, skipping.`,
                );
                continue;
            }

            this.engine.setContext(
                selectedModel,
                this.runningSpeechToTextModels[selectedModel.id]?.port,
            );
            this._selectedSpeechToTextModelId = selectedModel.id;
            this.recordRequestTimestamp(selectedModel.id);

            const sessionStart = Date.now();
            const pricing = buildPricing(selectedModel);

            try {
                const text = await this.engine.transcribeFile(file, language);
                const sessionDuration = Date.now() - sessionStart;

                if (text === null) {
                    this.recordBroken(selectedModel.id);
                    this.recordSessionDuration(selectedModel.id, sessionDuration);
                    this.syncAndScheduleUsageSave();
                    failedIds.add(selectedModel.id);
                    console.warn(
                        `[SpeechToTextModelStrategyEngine] Model ${selectedModel.name} failed file transcription, rotating.`,
                    );
                    continue;
                }

                const cost = calculateSpeechToTextCost(durationSec, text, pricing);

                this.recordSuccess(selectedModel.id, cost);
                this.recordLatency(selectedModel.id, sessionDuration);
                this.recordSessionDuration(selectedModel.id, sessionDuration);
                this.syncAndScheduleUsageSave();

                return text;
            } catch (e) {
                if (isAbortError(e)) throw e;

                const sessionDuration = Date.now() - sessionStart;
                this.recordSessionDuration(selectedModel.id, sessionDuration);

                if (
                    isConnectionDeadError(e) &&
                    !selectedModel.apiKey &&
                    selectedModel.backend !== 'Other'
                ) {
                    this.clearDeadLocalModelPort(selectedModel.id);
                }

                if (isQuotaError(e)) {
                    failedIds.add(selectedModel.id);
                    this.recordRateLimitHit(selectedModel.id);
                    this.recordQuotaError(selectedModel.id);
                    this.syncAndScheduleUsageSave();
                    console.warn(
                        `[SpeechToTextModelStrategyEngine] Model ${selectedModel.name} hit quota/rate limit, rotating.`,
                    );
                    continue;
                }

                this.recordError(selectedModel.id);
                this.syncAndScheduleUsageSave();
                failedIds.add(selectedModel.id);
                console.warn(
                    `[SpeechToTextModelStrategyEngine] Transcription error with model ${selectedModel.name}, rotating:`,
                    e,
                );
            }
        }

        console.warn(
            '[SpeechToTextModelStrategyEngine] All speech-to-text models exhausted for file. Returning null.',
        );
        return null;
    }

    async startAutoListening(
        onPartial: (text: string) => void,
        onAutoSend: (text: string) => void,
        options?: AutoListenOptions,
    ): Promise<boolean> {
        const failedIds = new Set<string>();
        while (true) {
            const selection = await this.selectSpeechToTextModelForRequest(failedIds);
            if (!selection) return false;
            const started = await this.engine.startAutoListening(onPartial, onAutoSend, {
                ...options,
                transcribeBufferOverride: this.strategyBufferTranscriber,
            });
            if (started) return true;
            failedIds.add(selection.modelId);
            this.recordError(selection.modelId);
        }
    }

    async startRecording(onPartial: (text: string) => void): Promise<boolean> {
        const failedIds = new Set<string>();
        while (true) {
            const selection = await this.selectSpeechToTextModelForRequest(failedIds);
            if (!selection) return false;
            const started = await this.engine.startRecording(onPartial, {
                transcribeBufferOverride: this.strategyBufferTranscriber,
            });
            if (started) return true;
            failedIds.add(selection.modelId);
            this.recordError(selection.modelId);
        }
    }

    async stopRecording(): Promise<string | null> {
        return this.engine.stopRecording(this.strategyBufferTranscriber);
    }

    cancelRecording(): void {
        this.engine.cancelRecording();
    }

    // ── Usage Metrics Recording ──────────────────────────────────────

    private recordSuccess(modelId: string, cost: number): void {
        this.modelUsageData.totalSpeechToTextModelBudgetSpent += cost;
        if (!this.modelUsageData.speechToTextModelBudgetSpent)
            this.modelUsageData.speechToTextModelBudgetSpent = {};
        this.modelUsageData.speechToTextModelBudgetSpent[modelId] =
            (this.modelUsageData.speechToTextModelBudgetSpent[modelId] ?? 0) + cost;

        if (!this.modelUsageData.speechToTextModelLastUsedTimestamps)
            this.modelUsageData.speechToTextModelLastUsedTimestamps = {};
        this.modelUsageData.speechToTextModelLastUsedTimestamps[modelId] = Date.now();

        if (!this.modelUsageData.speechToTextModelUsedCount)
            this.modelUsageData.speechToTextModelUsedCount = {};
        this.modelUsageData.speechToTextModelUsedCount[modelId] =
            (this.modelUsageData.speechToTextModelUsedCount[modelId] ?? 0) + 1;

        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordQuotaError(modelId: string): void {
        if (!this.modelUsageData.speechToTextModelLastQuotaHitTimeStamps)
            this.modelUsageData.speechToTextModelLastQuotaHitTimeStamps = {};
        this.modelUsageData.speechToTextModelLastQuotaHitTimeStamps[modelId] = Date.now();

        if (!this.modelUsageData.speechToTextModelQuotaHitCount)
            this.modelUsageData.speechToTextModelQuotaHitCount = {};
        this.modelUsageData.speechToTextModelQuotaHitCount[modelId] =
            (this.modelUsageData.speechToTextModelQuotaHitCount[modelId] ?? 0) + 1;

        this.modelUsageData.lastUpdatedTimestamp = Date.now();
        this.syncAndScheduleUsageSave();
    }

    private recordError(modelId: string): void {
        if (!this.modelUsageData.speechToTextModelLastErrorHitTimeStamps)
            this.modelUsageData.speechToTextModelLastErrorHitTimeStamps = {};
        this.modelUsageData.speechToTextModelLastErrorHitTimeStamps[modelId] = Date.now();

        if (!this.modelUsageData.speechToTextModelErrorHitCount)
            this.modelUsageData.speechToTextModelErrorHitCount = {};
        this.modelUsageData.speechToTextModelErrorHitCount[modelId] =
            (this.modelUsageData.speechToTextModelErrorHitCount[modelId] ?? 0) + 1;

        this.modelUsageData.lastUpdatedTimestamp = Date.now();
        this.syncAndScheduleUsageSave();
    }

    private recordBroken(modelId: string): void {
        if (!this.modelUsageData.speechToTextModelBrokenCount)
            this.modelUsageData.speechToTextModelBrokenCount = {};
        this.modelUsageData.speechToTextModelBrokenCount[modelId] =
            (this.modelUsageData.speechToTextModelBrokenCount[modelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordLatency(modelId: string, observedMs: number): void {
        if (!this.modelUsageData.speechToTextModelAverageLatencyMs) {
            this.modelUsageData.speechToTextModelAverageLatencyMs = {};
        }
        const alpha =
            this.modelUsageData.averageLatencyMsExponentialMovingAverageSmoothing ?? 0.3;
        const previous = this.modelUsageData.speechToTextModelAverageLatencyMs[modelId];
        if (previous === undefined) {
            this.modelUsageData.speechToTextModelAverageLatencyMs[modelId] = observedMs;
        } else {
            this.modelUsageData.speechToTextModelAverageLatencyMs[modelId] =
                alpha * observedMs + (1 - alpha) * previous;
        }
    }

    private recordSessionDuration(modelId: string, durationMs: number): void {
        if (!this.modelUsageData.speechToTextModelTotalSessionDuration) {
            this.modelUsageData.speechToTextModelTotalSessionDuration = {};
        }
        this.modelUsageData.speechToTextModelTotalSessionDuration[modelId] =
            (this.modelUsageData.speechToTextModelTotalSessionDuration[modelId] ?? 0) + durationMs;
    }

    private clearDeadLocalModelPort(modelId: string): void {
        if (!this.runningSpeechToTextModels[modelId]) return;
        const next = { ...this.runningSpeechToTextModels };
        delete next[modelId];
        this.runningSpeechToTextModels = next;
        this.engine.setRunningModels(next);
        useRuntimeStore.getState().updateRunningSpeechToTextModels(next);
    }

    private isSpeechToTextModelReady(model: SpeechToTextModel): boolean {
        const isCloudOrClient =
            (!!model.apiKey && !!model.backend) ||
            (model.backend === 'Transformers' && !model.apiKey) ||
            model.backend === 'Other';
        if (isCloudOrClient) return true;
        const running = this.runningSpeechToTextModels[model.id];
        return !!(running?.port || (model.parameters as Record<string, unknown>)?._runtimePort);
    }

    private async ensureSpeechToTextModelLoaded(model: SpeechToTextModel): Promise<boolean> {
        if (this.isSpeechToTextModelReady(model)) return true;

        const existingLoad = this.inFlightLoads.get(model.id);
        if (existingLoad) return existingLoad;

        if (!this.loadLocalModel) return false;

        const loadPromise = (async () => {
            try {
                const port = await this.loadLocalModel!(model.id);
                if (port !== null && port !== undefined) {
                    const nextRunning = {
                        ...this.runningSpeechToTextModels,
                        [model.id]: { isRunning: true, isIdle: true, port },
                    };
                    this.runningSpeechToTextModels = nextRunning;
                    this.engine.setRunningModels(nextRunning);
                    useRuntimeStore.getState().updateRunningSpeechToTextModels(nextRunning);
                    return true;
                }
            } catch (e) {
                console.warn(
                    `[SpeechToTextModelStrategyEngine] Failed to auto-load model ${model.name}:`,
                    e,
                );
            } finally {
                this.inFlightLoads.delete(model.id);
            }
            return false;
        })();

        this.inFlightLoads.set(model.id, loadPromise);
        return loadPromise;
    }
}

// ─── Singleton Accessor ──────────────────────────────────────────────

let instance: SpeechToTextModelStrategyEngine | null = null;

export function getSpeechToTextModelStrategyEngine(): SpeechToTextModelStrategyEngine {
    if (!instance) {
        throw new Error(
            'SpeechToTextModelStrategyEngine not initialized. Call initializeSpeechToTextModelStrategyEngine() first.',
        );
    }
    return instance;
}

export function initializeSpeechToTextModelStrategyEngine(
    strategy: SpeechToTextModelStrategy,
    modelUsageData: ModelUsageData,
    runningSpeechToTextModels: Record<string, RunningSpeechToTextModelState>,
    allSpeechToTextModels: SpeechToTextModel[],
    loadLocalModel?: (id: string) => Promise<number | null>,
): SpeechToTextModelStrategyEngine {
    instance = new SpeechToTextModelStrategyEngine(
        strategy,
        modelUsageData,
        runningSpeechToTextModels,
        allSpeechToTextModels,
        loadLocalModel,
    );
    return instance;
}

export function resetSpeechToTextModelStrategyEngine(): void {
    instance = null;
}