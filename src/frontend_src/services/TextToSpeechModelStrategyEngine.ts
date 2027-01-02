// src/frontend_src/services/TextToSpeechModelStrategyEngine.ts

import type { TextToSpeechModelStrategy, ModelUsageData, TextToSpeechModel, TokenSampler } from '../types';
import { getTextToSpeechModelEngine } from './TextToSpeechModelEngine';
import { saveRawModelUsageData } from '../storages/serverStorage';
import { useRuntimeStore } from '../hooks/useRuntimeStore';

// ─── Types ───────────────────────────────────────────────────────────

export interface RunningTextToSpeechModelState {
    isRunning: boolean;
    port?: number;
    status?: string;
    isIdle?: boolean;
}

export interface TextToSpeechPricing {
    inputCostPerMillion: number;
    outputCostPerMillion: number;
    costPerSecond: number;
}

// ─── Helpers ────────────────────────────────────────────────────────

function buildPricing(model: TextToSpeechModel): TextToSpeechPricing {
    return {
        inputCostPerMillion: model.inputCostPerOneMillionTokens ?? 0,
        outputCostPerMillion: model.outputCostPerOneMillionTokens ?? 0,
        costPerSecond: model.costPerSecond ?? 0,
    };
}

function isFreeTextToSpeechModel(model: TextToSpeechModel): boolean {
    const pricing = buildPricing(model);
    return pricing.inputCostPerMillion <= 0 &&
           pricing.outputCostPerMillion <= 0 &&
           pricing.costPerSecond <= 0;
}

function estimateAudioDurationSeconds(blob: Blob, text: string): number {
    if (blob.type.includes('wav') && blob.size > 44) {
        const pcmBytes = blob.size - 44;
        return Math.max(0.5, pcmBytes / 48000);
    }
    return Math.max(0.5, text.length / 15);
}

function calculateTextToSpeechCost(
    text: string,
    durationSeconds: number,
    pricing: TextToSpeechPricing,
    voicePrompt?: string,
): number {
    const totalChars = text.length + (voicePrompt ? voicePrompt.length : 0);
    const tokens = Math.ceil(totalChars / 4);
    const inputCost = (tokens / 1_000_000) * pricing.inputCostPerMillion;
    const timeCost = durationSeconds * pricing.costPerSecond;
    return inputCost + timeCost;
}

function isAbortError(e: unknown): boolean {
    const err = e as { name?: string };
    return err?.name === 'AbortError';
}

function isQuotaError(e: unknown): boolean {
    const obj = e as Record<string, unknown>;
    const status = obj?.status ?? obj?.statusCode;
    const message = ((e as Error)?.message || '').toLowerCase();

    return status === 429 || status === 403 || status === 503 ||
        message.includes('rate limit') || message.includes('usage limit') ||
        message.includes('quota') || message.includes('credit') ||
        message.includes('exceeded') || message.includes('insufficient') ||
        message.includes('billing') || message.includes('allowance') ||
        message.includes('subscribe') || message.includes('too many requests') ||
        message.includes('429') || message.includes('api error');
}

function isConnectionDeadError(e: unknown): boolean {
    const message = ((e as Error)?.message || '').toLowerCase();
    return message.includes('failed to fetch') ||
        message.includes('networkerror') ||
        message.includes('econnrefused') ||
        message.includes('enotfound') ||
        message.includes('etimedout') ||
        message.includes('socket hang up') ||
        message.includes('502') ||
        message.includes('504') ||
        message.includes('not loaded on any port');
}

function isResetDue(data: ModelUsageData): boolean {
    if (data.resetDuration <= 0) return false;
    return Date.now() - data.lastResetTimestamp >= data.resetDuration;
}

function applyResetIfDue(data: ModelUsageData): void {
    if (!isResetDue(data)) return;

    data.totalTextToSpeechModelBudgetSpent = 0;
    data.textToSpeechModelLastQuotaHitTimeStamps = {};
    data.textToSpeechModelLastErrorHitTimeStamps = {};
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

export class TextToSpeechModelStrategyEngine {
    private strategy: TextToSpeechModelStrategy;
    private modelUsageData: ModelUsageData;
    private runningTextToSpeechModels: Record<string, RunningTextToSpeechModelState>;
    private loadLocalModel: ((id: string) => Promise<number | null>) | null;
    private allTextToSpeechModelsById: Map<string, TextToSpeechModel>;
    private engine = getTextToSpeechModelEngine();
    private _selectedTextToSpeechModelId: string | null = null;

    private rateLimitStates: Map<string, RateLimitState> = new Map();
    private inFlightLoads: Map<string, Promise<boolean>> = new Map();
    private usageSaveTimer: ReturnType<typeof setTimeout> | null = null;
    private readonly USAGE_SAVE_DEBOUNCE_MS = 2000;

    constructor(
        strategy: TextToSpeechModelStrategy,
        modelUsageData: ModelUsageData,
        runningTextToSpeechModels: Record<string, RunningTextToSpeechModelState>,
        allTextToSpeechModels: TextToSpeechModel[],
        loadLocalModel?: (id: string) => Promise<number | null>,
    ) {
        this.strategy = strategy;
        this.modelUsageData = modelUsageData;
        this.runningTextToSpeechModels = runningTextToSpeechModels;
        this.allTextToSpeechModelsById = new Map(allTextToSpeechModels.map(m => [m.id, m]));
        this.loadLocalModel = loadLocalModel ?? null;

        if (!this.modelUsageData.textToSpeechModelBrokenCount) this.modelUsageData.textToSpeechModelBrokenCount = {};
        if (!this.modelUsageData.textToSpeechModelRegenerationCount) this.modelUsageData.textToSpeechModelRegenerationCount = {};
        if (!this.modelUsageData.textToSpeechModelBudgetSpent) this.modelUsageData.textToSpeechModelBudgetSpent = {};

        applyResetIfDue(this.modelUsageData);
    }

    setStrategy(strategy: TextToSpeechModelStrategy): void { this.strategy = strategy; }

    setModelUsageData(modelUsageData: ModelUsageData): void {
        this.modelUsageData = modelUsageData;
        if (!this.modelUsageData.textToSpeechModelBrokenCount) this.modelUsageData.textToSpeechModelBrokenCount = {};
        if (!this.modelUsageData.textToSpeechModelRegenerationCount) this.modelUsageData.textToSpeechModelRegenerationCount = {};
        if (!this.modelUsageData.textToSpeechModelBudgetSpent) this.modelUsageData.textToSpeechModelBudgetSpent = {};
        applyResetIfDue(this.modelUsageData);
    }

    setRunningTextToSpeechModels(runningModels: Record<string, RunningTextToSpeechModelState>): void {
        this.runningTextToSpeechModels = runningModels;
        this.engine.setRunningModels(runningModels);
    }

    setAllTextToSpeechModels(allModels: TextToSpeechModel[]): void {
        this.allTextToSpeechModelsById = new Map(allModels.map(m => [m.id, m]));
    }

    setLoadLocalModel(loadLocalModel: (id: string) => Promise<number | null>): void {
        this.loadLocalModel = loadLocalModel;
    }

    getModelUsageData(): ModelUsageData { return this.modelUsageData; }
    getLastSelectedTextToSpeechModelId(): string | null { return this._selectedTextToSpeechModelId; }

    private syncAndScheduleUsageSave(): void {
        useRuntimeStore.getState().setModelUsageData({ ...this.modelUsageData });
        if (this.usageSaveTimer !== null) clearTimeout(this.usageSaveTimer);
        this.usageSaveTimer = setTimeout(() => {
            this.usageSaveTimer = null;
            saveRawModelUsageData(this.modelUsageData).catch(e =>
                console.warn('[TextToSpeechModelStrategyEngine] Failed to save usage data:', e)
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
        const recentCount = state.requestTimestamps.filter(t => t >= cutoff).length;
        return recentCount >= MAX_REQUESTS_PER_WINDOW;
    }

    // ── Model Resolution ──────────────────────────────────────────────

    private getSelectedTextToSpeechModels(): TextToSpeechModel[] {
        const models: TextToSpeechModel[] = [];
        for (const id of this.strategy.textToSpeechModelIds) {
            const model = this.allTextToSpeechModelsById.get(id);
            if (model) models.push(model);
        }
        return models;
    }

    private getEligibleCandidates(failedIds: Set<string>): TextToSpeechModel[] {
        const selected = this.getSelectedTextToSpeechModels();
        const budgetExceeded = this.modelUsageData.totalTextToSpeechModelBudgetSpent >= this.strategy.maximumBudget;

        return selected.filter(model => {
            if (failedIds.has(model.id)) return false;
            if (budgetExceeded && !isFreeTextToSpeechModel(model)) return false;
            if (this.isModelOnCooldown(model.id)) return false;
            if (this.isModelThrottled(model.id)) return false;
            return true;
        });
    }

    getTextToSpeechModelQualityScore(modelId: string): number {
        const used = this.modelUsageData.textToSpeechModelUsedCount?.[modelId] ?? 0;
        const regens = this.modelUsageData.textToSpeechModelRegenerationCount?.[modelId] ?? 0;

        if (used === 0) return 0;

        const effectiveRegens = Math.min(regens, used);
        const acceptanceRate = (used - effectiveRegens) / used;
        const confidence = Math.min(1, used / QUALITY_CONFIDENCE_THRESHOLD);

        return acceptanceRate * confidence;
    }

    private computeCompositeQuality(model: TextToSpeechModel): number {
        const modelId = model.id;
        const latency = this.modelUsageData.textToSpeechModelAverageLatencyMs?.[modelId] ?? Number.POSITIVE_INFINITY;
        const totalDuration = this.modelUsageData.textToSpeechModelTotalSessionDuration?.[modelId] ?? 0;
        const usedCount = this.modelUsageData.textToSpeechModelUsedCount?.[modelId] ?? 0;
        const quotaHits = this.modelUsageData.textToSpeechModelQuotaHitCount?.[modelId] ?? 0;
        const errorHits = this.modelUsageData.textToSpeechModelErrorHitCount?.[modelId] ?? 0;
        const brokenHits = this.modelUsageData.textToSpeechModelBrokenCount?.[modelId] ?? 0;

        const speedFactor = Number.isFinite(latency) && latency > 0 ? 1 / latency : 1;
        const avgSessionSeconds = usedCount > 0 ? Math.max(0.1, (totalDuration / usedCount) / 1000) : 1;

        const totalFailures = quotaHits + errorHits + brokenHits;
        const reliabilityFactor = usedCount > 0 ? Math.max(0.05, (usedCount - totalFailures) / usedCount) : 1;

        return speedFactor * avgSessionSeconds * reliabilityFactor;
    }

    private rankCandidates(candidates: TextToSpeechModel[]): TextToSpeechModel[] {
        const sorted = [...candidates];
        sorted.sort((a, b) => {
            const qualityA = this.strategy.textToSpeechModelQualityTiers?.[a.id] ?? 0;
            const qualityB = this.strategy.textToSpeechModelQualityTiers?.[b.id] ?? 0;
            if (qualityA !== qualityB) return qualityB - qualityA;

            const costA = this.strategy.textToSpeechModelCostTiers?.[a.id] ?? 0;
            const costB = this.strategy.textToSpeechModelCostTiers?.[b.id] ?? 0;
            if (costA !== costB) return costA - costB;

            const latencyA = this.strategy.textToSpeechModelLatencyMsTiers?.[a.id] ?? 0;
            const latencyB = this.strategy.textToSpeechModelLatencyMsTiers?.[b.id] ?? 0;
            if (latencyA !== latencyB) return latencyB - latencyA;

            const aggA = this.getTextToSpeechModelQualityScore(a.id);
            const aggB = this.getTextToSpeechModelQualityScore(b.id);
            if (Math.abs(aggA - aggB) > 0.001) return aggB - aggA;

            const compA = this.computeCompositeQuality(a);
            const compB = this.computeCompositeQuality(b);
            if (Math.abs(compA - compB) > 0.0001) return compB - compA;

            return Math.random() - 0.5;
        });
        return sorted;
    }

    private selectFreeTextToSpeechModel(failedIds: Set<string>): TextToSpeechModel | null {
        const selected = this.getSelectedTextToSpeechModels();
        const freeModels = selected.filter(m => {
            if (!isFreeTextToSpeechModel(m)) return false;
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

    async selectTextToSpeechModelForRequest(): Promise<{ model: TextToSpeechModel; modelId: string } | null> {
        const failedIds = new Set<string>();
        const candidates = this.getEligibleCandidates(failedIds);

        let target: TextToSpeechModel | null = null;
        if (candidates.length > 0) {
            target = this.rankCandidates(candidates)[0] ?? null;
        } else {
            target = this.selectFreeTextToSpeechModel(failedIds);
        }

        if (!target) return null;

        const loaded = await this.ensureTextToSpeechModelLoaded(target);
        if (!loaded) return null;

        this.engine.setContext(target, this.runningTextToSpeechModels[target.id]?.port);
        this._selectedTextToSpeechModelId = target.id;
        return { model: target, modelId: target.id };
    }

    // ── Synthesis Routing & Execution ────────────────────────────────

    async synthesize(
        text: string,
        tokenSampler?: TokenSampler,
        audioBase64 = '',
        transcript = '',
        language?: string,
        voicePrompt?: string,
        signal?: AbortSignal,
    ): Promise<Blob | null> {
        if (!text?.trim() || signal?.aborted) return null;

        applyResetIfDue(this.modelUsageData);
        const failedIds = new Set<string>();

        while (!signal?.aborted) {
            const candidates = this.getEligibleCandidates(failedIds);
            const ranked = this.rankCandidates(candidates);

            if (ranked.length === 0) {
                const freeModel = this.selectFreeTextToSpeechModel(failedIds);
                if (!freeModel) break;
                ranked.push(freeModel);
            }

            const selectedModel = ranked[0];

            const loaded = await this.ensureTextToSpeechModelLoaded(selectedModel);
            if (signal?.aborted) return null;

            if (!loaded) {
                failedIds.add(selectedModel.id);
                this.recordError(selectedModel.id);
                console.warn(`[TextToSpeechModelStrategyEngine] Model ${selectedModel.name} could not be loaded, skipping.`);
                continue;
            }

            this.engine.setContext(selectedModel, this.runningTextToSpeechModels[selectedModel.id]?.port);
            this._selectedTextToSpeechModelId = selectedModel.id;
            this.recordRequestTimestamp(selectedModel.id);

            const sessionStart = Date.now();
            const pricing = buildPricing(selectedModel);

            try {
                const blob = await this.engine.synthesize(
                    text,
                    tokenSampler,
                    audioBase64,
                    transcript,
                    language,
                    voicePrompt,
                    signal,
                );
                if (signal?.aborted) return null;

                const sessionDuration = Date.now() - sessionStart;

                if (!blob || blob.size === 0) {
                    this.recordBroken(selectedModel.id);
                    this.recordSessionDuration(selectedModel.id, sessionDuration);
                    this.syncAndScheduleUsageSave();
                    failedIds.add(selectedModel.id);
                    console.warn(`[TextToSpeechModelStrategyEngine] Model ${selectedModel.name} returned empty audio blob, rotating.`);
                    continue;
                }

                const audioDurationSec = estimateAudioDurationSeconds(blob, text);
                const cost = calculateTextToSpeechCost(text, audioDurationSec, pricing, voicePrompt);

                this.recordSuccess(selectedModel.id, cost);
                this.recordLatency(selectedModel.id, sessionDuration);
                this.recordSessionDuration(selectedModel.id, sessionDuration);
                this.syncAndScheduleUsageSave();

                return blob;
            } catch (e) {
                if (signal?.aborted || isAbortError(e)) return null;

                const sessionDuration = Date.now() - sessionStart;
                this.recordSessionDuration(selectedModel.id, sessionDuration);

                if (isConnectionDeadError(e) && !selectedModel.apiKey && selectedModel.backend !== 'Other') {
                    this.clearDeadLocalModelPort(selectedModel.id);
                }

                if (isQuotaError(e)) {
                    failedIds.add(selectedModel.id);
                    this.recordRateLimitHit(selectedModel.id);
                    this.recordQuotaError(selectedModel.id);
                    this.syncAndScheduleUsageSave();
                    console.warn(`[TextToSpeechModelStrategyEngine] Model ${selectedModel.name} hit quota/rate limit, rotating.`);
                    continue;
                }

                this.recordError(selectedModel.id);
                this.syncAndScheduleUsageSave();
                failedIds.add(selectedModel.id);
                console.warn(`[TextToSpeechModelStrategyEngine] Synthesis error with model ${selectedModel.name}, rotating:`, e);
            }
        }

        if (!signal?.aborted) {
            console.warn('[TextToSpeechModelStrategyEngine] All text-to-speech models exhausted. Returning null.');
        }
        return null;
    }

    // ── Usage Metrics Recording ──────────────────────────────────────

    private recordSuccess(modelId: string, cost: number): void {
        this.modelUsageData.totalTextToSpeechModelBudgetSpent += cost;
        if (!this.modelUsageData.textToSpeechModelBudgetSpent) this.modelUsageData.textToSpeechModelBudgetSpent = {};
        this.modelUsageData.textToSpeechModelBudgetSpent[modelId] = (this.modelUsageData.textToSpeechModelBudgetSpent[modelId] ?? 0) + cost;

        if (!this.modelUsageData.textToSpeechModelLastUsedTimestamps) this.modelUsageData.textToSpeechModelLastUsedTimestamps = {};
        this.modelUsageData.textToSpeechModelLastUsedTimestamps[modelId] = Date.now();

        if (!this.modelUsageData.textToSpeechModelUsedCount) this.modelUsageData.textToSpeechModelUsedCount = {};
        this.modelUsageData.textToSpeechModelUsedCount[modelId] = (this.modelUsageData.textToSpeechModelUsedCount[modelId] ?? 0) + 1;

        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordQuotaError(modelId: string): void {
        if (!this.modelUsageData.textToSpeechModelLastQuotaHitTimeStamps) this.modelUsageData.textToSpeechModelLastQuotaHitTimeStamps = {};
        this.modelUsageData.textToSpeechModelLastQuotaHitTimeStamps[modelId] = Date.now();

        if (!this.modelUsageData.textToSpeechModelQuotaHitCount) this.modelUsageData.textToSpeechModelQuotaHitCount = {};
        this.modelUsageData.textToSpeechModelQuotaHitCount[modelId] = (this.modelUsageData.textToSpeechModelQuotaHitCount[modelId] ?? 0) + 1;

        this.modelUsageData.lastUpdatedTimestamp = Date.now();
        this.syncAndScheduleUsageSave();
    }

    private recordError(modelId: string): void {
        if (!this.modelUsageData.textToSpeechModelLastErrorHitTimeStamps) this.modelUsageData.textToSpeechModelLastErrorHitTimeStamps = {};
        this.modelUsageData.textToSpeechModelLastErrorHitTimeStamps[modelId] = Date.now();

        if (!this.modelUsageData.textToSpeechModelErrorHitCount) this.modelUsageData.textToSpeechModelErrorHitCount = {};
        this.modelUsageData.textToSpeechModelErrorHitCount[modelId] = (this.modelUsageData.textToSpeechModelErrorHitCount[modelId] ?? 0) + 1;

        this.modelUsageData.lastUpdatedTimestamp = Date.now();
        this.syncAndScheduleUsageSave();
    }

    private recordBroken(modelId: string): void {
        if (!this.modelUsageData.textToSpeechModelBrokenCount) this.modelUsageData.textToSpeechModelBrokenCount = {};
        this.modelUsageData.textToSpeechModelBrokenCount[modelId] = (this.modelUsageData.textToSpeechModelBrokenCount[modelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordLatency(modelId: string, observedMs: number): void {
        if (!this.modelUsageData.textToSpeechModelAverageLatencyMs) {
            this.modelUsageData.textToSpeechModelAverageLatencyMs = {};
        }
        const alpha = this.modelUsageData.averageLatencyMsExponentialMovingAverageSmoothing ?? 0.3;
        const previous = this.modelUsageData.textToSpeechModelAverageLatencyMs[modelId];
        if (previous === undefined) {
            this.modelUsageData.textToSpeechModelAverageLatencyMs[modelId] = observedMs;
        } else {
            this.modelUsageData.textToSpeechModelAverageLatencyMs[modelId] = (alpha * observedMs) + ((1 - alpha) * previous);
        }
    }

    private recordSessionDuration(modelId: string, durationMs: number): void {
        if (!this.modelUsageData.textToSpeechModelTotalSessionDuration) {
            this.modelUsageData.textToSpeechModelTotalSessionDuration = {};
        }
        this.modelUsageData.textToSpeechModelTotalSessionDuration[modelId] =
            (this.modelUsageData.textToSpeechModelTotalSessionDuration[modelId] ?? 0) + durationMs;
    }

    private clearDeadLocalModelPort(modelId: string): void {
        if (!this.runningTextToSpeechModels[modelId]) return;
        const next = { ...this.runningTextToSpeechModels };
        delete next[modelId];
        this.runningTextToSpeechModels = next;
        this.engine.setRunningModels(next);
        useRuntimeStore.getState().updateRunningTextToSpeechModels(next);
    }

    private isTextToSpeechModelReady(model: TextToSpeechModel): boolean {
        const isCloudOrClient =
            (!!model.apiKey && !!model.backend) ||
            (model.backend === 'Transformers' && !model.apiKey) ||
            model.backend === 'Other';
        if (isCloudOrClient) return true;
        const running = this.runningTextToSpeechModels[model.id];
        return !!(running?.port || (model.parameters as Record<string, unknown>)?._runtimePort);
    }

    private async ensureTextToSpeechModelLoaded(model: TextToSpeechModel): Promise<boolean> {
        if (this.isTextToSpeechModelReady(model)) return true;

        const existingLoad = this.inFlightLoads.get(model.id);
        if (existingLoad) return existingLoad;

        if (!this.loadLocalModel) return false;

        const loadPromise = (async () => {
            try {
                const port = await this.loadLocalModel!(model.id);
                if (port !== null && port !== undefined) {
                    const nextRunning = {
                        ...this.runningTextToSpeechModels,
                        [model.id]: { isRunning: true, isIdle: true, port },
                    };
                    this.runningTextToSpeechModels = nextRunning;
                    this.engine.setRunningModels(nextRunning);
                    useRuntimeStore.getState().updateRunningTextToSpeechModels(nextRunning);
                    return true;
                }
            } catch (e) {
                console.warn(`[TextToSpeechModelStrategyEngine] Failed to auto-load model ${model.name}:`, e);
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

let instance: TextToSpeechModelStrategyEngine | null = null;

export function getTextToSpeechModelStrategyEngine(): TextToSpeechModelStrategyEngine {
    if (!instance) {
        throw new Error('TextToSpeechModelStrategyEngine not initialized. Call initializeTextToSpeechModelStrategyEngine() first.');
    }
    return instance;
}

export function initializeTextToSpeechModelStrategyEngine(
    strategy: TextToSpeechModelStrategy,
    modelUsageData: ModelUsageData,
    runningTextToSpeechModels: Record<string, RunningTextToSpeechModelState>,
    allTextToSpeechModels: TextToSpeechModel[],
    loadLocalModel?: (id: string) => Promise<number | null>,
): TextToSpeechModelStrategyEngine {
    instance = new TextToSpeechModelStrategyEngine(
        strategy,
        modelUsageData,
        runningTextToSpeechModels,
        allTextToSpeechModels,
        loadLocalModel,
    );
    return instance;
}

export function resetTextToSpeechModelStrategyEngine(): void {
    instance = null;
}