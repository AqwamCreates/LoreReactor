// src/frontend_src/services/DecisionModelStrategyEngine.ts

import type { DecisionModelStrategy, ModelUsageData, DecisionModel } from '../types';
import {
    getDecisionModelEngine,
    extractDecisionRequestTextForTokenCount,
    type DecisionRequest,
    type DecisionResponse,
} from './DecisionModelEngine';
import { FactorizationMachine, type SparseVector } from '../libraries/factorizationMachine';
import { FeatureExtractor } from './FeatureExtractor';
import {
    loadRawFactorizationMachine,
    saveRawFactorizationMachine,
} from '../storages/serverStorage';
import { useRuntimeStore } from '../hooks/useRuntimeStore';

// ─── Types ───────────────────────────────────────────────────────────

export interface RunningDecisionModelState {
    isRunning: boolean;
    port?: number;
    status?: string;
    isIdle?: boolean;
}

/** Per-request metadata fed to the FM for feature extraction */
export interface RequestMetadata {
    numberOfImages?: number;
    numberOfMessages?: number;
    numberOfRequestsDuringTheLastHour?: number;
}

/** Outcome of a single decision model request, used for online FM training */
export interface RequestOutcome {
    decisionModelId: string;
    prompt: string;
    metadata: RequestMetadata;
    success: boolean;
    accepted: boolean;
    censored: boolean;
    rateLimited: boolean;
    broken: boolean;
}

// ─── Helpers ────────────────────────────────────────────────────────

function extractPromptFromDecisionRequest(request: DecisionRequest): string {
    return extractDecisionRequestTextForTokenCount(request);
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

function isNetworkError(e: unknown): boolean {
    const message = ((e as Error)?.message || '').toLowerCase();

    return message.includes('failed to fetch') ||
        message.includes('networkerror') ||
        message.includes('err_aborted') ||
        message.includes('econnrefused') ||
        message.includes('enotfound') ||
        message.includes('etimedout') ||
        message.includes('socket hang up') ||
        message.includes('abort') ||
        message.includes('timeout') ||
        message.includes('502') ||
        message.includes('504') ||
        message.includes('service unavailable');
}

function isInputFilterError(e: unknown): boolean {
    const obj = e as Record<string, unknown>;
    const status = obj?.status ?? obj?.statusCode;
    const message = ((e as Error)?.message || '').toLowerCase();

    if (status === 400) return true;
    if (message.includes('api error: 400') || message.includes('decision api error 400')) return true;

    return message.includes('prompt is too long') ||
           message.includes('content policy') ||
           message.includes('safety') ||
           message.includes('filter') ||
           message.includes('blocked') ||
           message.includes('violates') ||
           message.includes('invalid prompt') ||
           message.includes('prompt blocked') ||
           message.includes('input filtered') ||
           message.includes('prompt was filtered') ||
           message.includes('flagged') ||
           message.includes('prohibited');
}

function isResetDue(data: ModelUsageData): boolean {
    if (data.resetDuration <= 0) return false;
    return Date.now() - data.lastResetTimestamp >= data.resetDuration;
}

function applyResetIfDue(data: ModelUsageData): void {
    if (!isResetDue(data)) return;

    data.totalDecisionModelBudgetSpent = 0;
    data.decisionModelLastQuotaHitTimeStamps = {};
    data.decisionModelLastErrorHitTimeStamps = {};
    data.lastResetTimestamp = Date.now();
}

function isFreeDecisionModel(
    model: DecisionModel,
    strategy: DecisionModelStrategy,
): boolean {
    const isLocal = !model.apiKey && model.backend !== 'Other';
    const costTier = strategy.decisionModelCostTiers?.[model.id] ?? 0;
    return isLocal || costTier <= 0;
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
const FM_BLEND_WEIGHT = 0.4;
const FM_MIN_SAMPLES_FOR_CONFIDENCE = 5;

export class DecisionModelStrategyEngine {
    private strategy: DecisionModelStrategy;
    private modelUsageData: ModelUsageData;
    private runningDecisionModels: Record<string, RunningDecisionModelState>;
    private loadLocalModel: ((id: string) => Promise<number | null>) | null;
    private allDecisionModelsById: Map<string, DecisionModel>;
    private engine = getDecisionModelEngine();
    private _selectedDecisionModelId: string | null = null;

    private censorshipFM: FactorizationMachine;
    private acceptanceFM: FactorizationMachine;
    private featureExtractor: FeatureExtractor;
    private factorizationMachineSampleCounter = 0;

    private factorizationMachineLoadPromise: Promise<void> | null = null;
    private saveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    private readonly SAVE_DEBOUNCE_MS = 5000;

    private rateLimitStates: Map<string, RateLimitState> = new Map();

    constructor(
        strategy: DecisionModelStrategy,
        modelUsageData: ModelUsageData,
        runningDecisionModels: Record<string, RunningDecisionModelState>,
        allDecisionModels: DecisionModel[],
        loadLocalModel?: (id: string) => Promise<number | null>,
    ) {
        this.strategy = strategy;
        this.modelUsageData = modelUsageData;
        this.runningDecisionModels = runningDecisionModels;
        this.allDecisionModelsById = new Map(allDecisionModels.map(m => [m.id, m]));
        this.loadLocalModel = loadLocalModel ?? null;

        if (!this.modelUsageData.decisionModelCensorshipHitCount) this.modelUsageData.decisionModelCensorshipHitCount = {};
        if (!this.modelUsageData.decisionModelBrokenCount) this.modelUsageData.decisionModelBrokenCount = {};
        if (!this.modelUsageData.decisionModelRegenerationCount) this.modelUsageData.decisionModelRegenerationCount = {};
        if (!this.modelUsageData.decisionModelBudgetSpent) this.modelUsageData.decisionModelBudgetSpent = {};

        applyResetIfDue(this.modelUsageData);

        const factorizationMachineConfig = {
            numFactors: 8,
            regBias: 0.0001,
            regWeight: 0.001,
            regLatent: 0.001,
            epochs: 1,
            initLatentSigma: 0.01,
            batchSize: 1,
            verbose: false,
            adamLearningRate: 0.001,
            adamBeta1: 0.9,
            adamBeta2: 0.999,
            adamEpsilon: 1e-8,
        } as const;

        this.censorshipFM = new FactorizationMachine({ ...factorizationMachineConfig, task: 'classification' });
        this.acceptanceFM = new FactorizationMachine({ ...factorizationMachineConfig, task: 'classification' });
        this.featureExtractor = new FeatureExtractor();

        this.factorizationMachineLoadPromise = this.loadFactorizationMachinesFromStorage();
        this.registerStrategyRouter();
    }

    private registerStrategyRouter(): void {
        this.engine.setStrategyRouter({
            isActive: () => {
                const active = useRuntimeStore.getState().activeDecisionModelStrategy;
                return Boolean(active && active.decisionModelIds.length > 0);
            },
            getStrategyId: () => {
                return useRuntimeStore.getState().activeDecisionModelStrategy?.id ?? null;
            },
            decide: async (req, meta) => {
                const active = useRuntimeStore.getState().activeDecisionModelStrategy;
                if (active) this.setStrategy(active);
                const res = await this.decide(req, meta ?? {});
                if (!res.modelId || res.stateTruncated) return undefined;
                return res;
            },
        });
    }

    setStrategy(strategy: DecisionModelStrategy): void { this.strategy = strategy; }

    setModelUsageData(modelUsageData: ModelUsageData): void {
        this.modelUsageData = modelUsageData;
        if (!this.modelUsageData.decisionModelCensorshipHitCount) this.modelUsageData.decisionModelCensorshipHitCount = {};
        if (!this.modelUsageData.decisionModelBrokenCount) this.modelUsageData.decisionModelBrokenCount = {};
        if (!this.modelUsageData.decisionModelRegenerationCount) this.modelUsageData.decisionModelRegenerationCount = {};
        if (!this.modelUsageData.decisionModelBudgetSpent) this.modelUsageData.decisionModelBudgetSpent = {};
        applyResetIfDue(this.modelUsageData);
    }

    setRunningDecisionModels(runningDecisionModels: Record<string, RunningDecisionModelState>): void {
        this.runningDecisionModels = runningDecisionModels;
        this.engine.setRunningModels(runningDecisionModels);
    }

    setAllDecisionModels(allDecisionModels: DecisionModel[]): void {
        this.allDecisionModelsById = new Map(allDecisionModels.map(m => [m.id, m]));
    }

    setLoadLocalModel(loadLocalModel: (id: string) => Promise<number | null>): void {
        this.loadLocalModel = loadLocalModel;
    }

    getModelUsageData(): ModelUsageData { return this.modelUsageData; }
    getLastSelectedDecisionModelId(): string | null { return this._selectedDecisionModelId; }

    async ensureFMsLoaded(): Promise<void> {
        if (this.factorizationMachineLoadPromise) {
            await this.factorizationMachineLoadPromise;
            this.factorizationMachineLoadPromise = null;
        }
    }

    private async loadFactorizationMachinesFromStorage(): Promise<void> {
        try {
            const [censorRaw, acceptRaw] = await Promise.all([
                loadRawFactorizationMachine("decision_censorship"),
                loadRawFactorizationMachine("decision_acceptance"),
            ]);
            if (censorRaw) this.censorshipFM = FactorizationMachine.fromJSON(censorRaw);
            if (acceptRaw) this.acceptanceFM = FactorizationMachine.fromJSON(acceptRaw);
        } catch (e) {
            console.warn('[DecisionModelStrategyEngine] Failed to load FM models from server:', e);
        }
    }

    private async saveFactorizationMachinesToStorage(): Promise<void> {
        try {
            await Promise.all([
                saveRawFactorizationMachine("decision_censorship", this.censorshipFM.toJSON()),
                saveRawFactorizationMachine("decision_acceptance", this.acceptanceFM.toJSON()),
            ]);
        } catch (e) {
            console.warn('[DecisionModelStrategyEngine] Failed to persist FM models to server:', e);
        }
    }

    private scheduleSave(): void {
        if (this.saveDebounceTimer !== null) {
            clearTimeout(this.saveDebounceTimer);
        }
        this.saveDebounceTimer = setTimeout(() => {
            this.saveDebounceTimer = null;
            this.saveFactorizationMachinesToStorage().catch(e =>
                console.warn('[DecisionModelStrategyEngine] Debounced save failed:', e)
            );
        }, this.SAVE_DEBOUNCE_MS);
    }

    // ── Rate Limit Logic ─────────────────────────────────────────────

    private getRateLimitState(decisionModelId: string): RateLimitState {
        let state = this.rateLimitStates.get(decisionModelId);
        if (!state) {
            state = { requestTimestamps: [], lastRateLimitTimestamp: 0 };
            this.rateLimitStates.set(decisionModelId, state);
        }
        return state;
    }

    private recordRequestTimestamp(decisionModelId: string): void {
        const state = this.getRateLimitState(decisionModelId);
        const now = Date.now();
        state.requestTimestamps.push(now);
        const cutoff = now - SLIDING_WINDOW_MS;
        while (state.requestTimestamps.length > 0 && state.requestTimestamps[0] < cutoff) {
            state.requestTimestamps.shift();
        }
    }

    private recordRateLimitHit(decisionModelId: string): void {
        const state = this.getRateLimitState(decisionModelId);
        state.lastRateLimitTimestamp = Date.now();
    }

    private isDecisionModelOnCooldown(decisionModelId: string): boolean {
        const state = this.getRateLimitState(decisionModelId);
        if (state.lastRateLimitTimestamp === 0) return false;
        return Date.now() - state.lastRateLimitTimestamp < RATE_LIMIT_COOLDOWN_MS;
    }

    private isDecisionModelThrottled(decisionModelId: string): boolean {
        const state = this.getRateLimitState(decisionModelId);
        const now = Date.now();
        const cutoff = now - SLIDING_WINDOW_MS;
        const recentCount = state.requestTimestamps.filter(t => t >= cutoff).length;
        return recentCount >= MAX_REQUESTS_PER_WINDOW;
    }

    // ── Model Resolution ──────────────────────────────────────────────

    private getSelectedDecisionModels(): DecisionModel[] {
        const models: DecisionModel[] = [];
        for (const id of this.strategy.decisionModelIds) {
            const model = this.allDecisionModelsById.get(id);
            if (model) models.push(model);
        }
        return models;
    }

    private getActiveDecisionModels(currentTokens: number): DecisionModel[] {
        const selectedModels = this.getSelectedDecisionModels();
        return selectedModels.filter(model => {
            const activationThreshold = this.strategy.decisionModelActivationContextSize?.[model.id] ?? 0;
            const deactivationThreshold = this.strategy.decisionModelDeactivationContextSize?.[model.id];

            if (currentTokens < activationThreshold) return false;
            if (deactivationThreshold !== undefined && currentTokens >= deactivationThreshold) return false;

            return true;
        });
    }

    private buildFeaturesForDecisionModel(
        model: DecisionModel,
        prompt: string,
        metadata: RequestMetadata,
    ): SparseVector {
        const baseFeatures = this.featureExtractor.extract(
            model,
            prompt,
            metadata,
            null,
        );
        return this.censorshipFM.buildSparseVector(baseFeatures);
    }

    private predictFMScore(
        model: DecisionModel,
        prompt: string,
        metadata: RequestMetadata,
    ): number {
        const x = this.buildFeaturesForDecisionModel(model, prompt, metadata);
        const pAccept = this.acceptanceFM.predictOne(x);
        const pCensor = this.censorshipFM.predictOne(x);
        return pAccept * (1 - pCensor);
    }

    private factorizationMachineConfidenceFor(decisionModelId: string): number {
        const uses = this.modelUsageData.decisionModelUsedCount?.[decisionModelId] ?? 0;
        return Math.min(1, uses / FM_MIN_SAMPLES_FOR_CONFIDENCE);
    }

    recordOutcome(outcome: RequestOutcome): void {
        const model = this.allDecisionModelsById.get(outcome.decisionModelId);
        if (!model) return;

        const x = this.buildFeaturesForDecisionModel(model, outcome.prompt, outcome.metadata);

        this.censorshipFM.trainOne(x, outcome.censored ? 1 : 0);
        this.acceptanceFM.trainOne(x, outcome.accepted ? 1 : 0);

        this.factorizationMachineSampleCounter++;
        this.scheduleSave();
    }

    async selectDecisionModelForRequest(
        request: DecisionRequest,
        metadata: RequestMetadata = {},
    ): Promise<{ model: DecisionModel; modelId: string } | null> {
        const failedIds = new Set<string>();

        const promptText = extractPromptFromDecisionRequest(request);
        const requiredContextTokens = promptText.length > 0 ? await this.engine.countTokens(promptText) : 0;

        const candidates = this.getEligibleCandidates(requiredContextTokens, failedIds);
        if (candidates.length === 0) {
            const freeModel = this.selectFreeDecisionModel(failedIds, requiredContextTokens);
            if (freeModel) {
                const loaded = await this.ensureDecisionModelLoaded(freeModel);
                if (loaded) {
                    this.engine.setContext(freeModel);
                    this._selectedDecisionModelId = freeModel.id;
                    return { model: freeModel, modelId: freeModel.id };
                }
            }
            return null;
        }

        const best = this.rankCandidates(candidates, requiredContextTokens, promptText, metadata)[0];
        if (!best) return null;

        const loaded = await this.ensureDecisionModelLoaded(best);
        if (!loaded) return null;

        this.engine.setContext(best);
        this._selectedDecisionModelId = best.id;
        return { model: best, modelId: best.id };
    }

    private getEligibleCandidates(currentTokens: number, failedIds: Set<string>): DecisionModel[] {
        const activeModels = this.getActiveDecisionModels(currentTokens);
        const budgetExceeded = this.modelUsageData.totalDecisionModelBudgetSpent >= this.strategy.maximumBudget;

        return activeModels.filter(model => {
            if (failedIds.has(model.id)) return false;
            if (budgetExceeded && !isFreeDecisionModel(model, this.strategy)) return false;

            const contextLength = model.contextLength ?? 0;
            if (contextLength > 0 && currentTokens > contextLength) return false;

            if (this.isDecisionModelOnCooldown(model.id)) return false;
            if (this.isDecisionModelThrottled(model.id)) return false;

            return true;
        });
    }

    getDecisionModelQualityScore(decisionModelId: string): number {
        const used = this.modelUsageData.decisionModelUsedCount?.[decisionModelId] ?? 0;
        const regens = this.modelUsageData.decisionModelRegenerationCount?.[decisionModelId] ?? 0;

        if (used === 0) return 0;

        const effectiveRegens = Math.min(regens, used);
        const acceptanceRate = (used - effectiveRegens) / used;
        const confidence = Math.min(1, used / QUALITY_CONFIDENCE_THRESHOLD);

        return acceptanceRate * confidence;
    }

    getDecisionModelQualityScores(): Record<string, number> {
        const scores: Record<string, number> = {};
        const usedCounts = this.modelUsageData.decisionModelUsedCount || {};

        for (const decisionModelId of Object.keys(usedCounts)) {
            scores[decisionModelId] = this.getDecisionModelQualityScore(decisionModelId);
        }

        return scores;
    }

    recordRegeneration(decisionModelId: string, prompt: string, metadata: RequestMetadata): void {
        if (!this.modelUsageData.decisionModelRegenerationCount) {
            this.modelUsageData.decisionModelRegenerationCount = {};
        }
        this.modelUsageData.decisionModelRegenerationCount[decisionModelId] =
            (this.modelUsageData.decisionModelRegenerationCount[decisionModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();

        const model = this.allDecisionModelsById.get(decisionModelId);
        if (!model) return;

        const x = this.buildFeaturesForDecisionModel(model, prompt, metadata);
        this.acceptanceFM.trainOne(x, 0);
        this.factorizationMachineSampleCounter++;
        this.scheduleSave();
    }

    private rankCandidates(
        candidates: DecisionModel[],
        requiredContextTokens: number,
        prompt: string,
        metadata: RequestMetadata,
    ): DecisionModel[] {
        const sorted = [...candidates];
        sorted.sort((a, b) => {
            const qualityA = this.strategy.decisionModelQualityTiers?.[a.id] ?? 0;
            const qualityB = this.strategy.decisionModelQualityTiers?.[b.id] ?? 0;
            if (qualityA !== qualityB) return qualityB - qualityA;

            const costA = this.strategy.decisionModelCostTiers?.[a.id] ?? 0;
            const costB = this.strategy.decisionModelCostTiers?.[b.id] ?? 0;
            if (costA !== costB) return costA - costB;

            const latencyA = this.strategy.decisionModelLatencyMsPerTokenTiers?.[a.id] ?? 0;
            const latencyB = this.strategy.decisionModelLatencyMsPerTokenTiers?.[b.id] ?? 0;
            if (latencyA !== latencyB) return latencyB - latencyA;

            const ttftA = this.strategy.decisionModelTimeToFirstTokenTiers?.[a.id] ?? 0;
            const ttftB = this.strategy.decisionModelTimeToFirstTokenTiers?.[b.id] ?? 0;
            if (ttftA !== ttftB) return ttftB - ttftA;

            const confA = this.factorizationMachineConfidenceFor(a.id);
            const confB = this.factorizationMachineConfidenceFor(b.id);

            const factorizationMachineScoreA = this.predictFMScore(a, prompt, metadata);
            const factorizationMachineScoreB = this.predictFMScore(b, prompt, metadata);

            const aggA = this.getDecisionModelQualityScore(a.id);
            const aggB = this.getDecisionModelQualityScore(b.id);

            const compA = this.computeCompositeQuality(a, requiredContextTokens);
            const compB = this.computeCompositeQuality(b, requiredContextTokens);

            const w = FM_BLEND_WEIGHT;
            const blendA = (w * confA) * factorizationMachineScoreA + (1 - w * confA) * aggA + 0.1 * compA;
            const blendB = (w * confB) * factorizationMachineScoreB + (1 - w * confB) * aggB + 0.1 * compB;

            if (Math.abs(blendA - blendB) > 0.0001) return blendB - blendA;

            const fitA = this.getContextFitFactor(a, requiredContextTokens);
            const fitB = this.getContextFitFactor(b, requiredContextTokens);
            if (Math.abs(fitA - fitB) > 0.01) return fitB - fitA;

            return Math.random() - 0.5;
        });
        return sorted;
    }

    async decide(
        request: DecisionRequest,
        metadata: RequestMetadata = {},
    ): Promise<DecisionResponse & { modelId: string }> {
        const failedIds = new Set<string>();

        const promptText = extractPromptFromDecisionRequest(request);
        const requiredContextTokens = promptText.length > 0 ? await this.engine.countTokens(promptText) : 0;
        const questionCount = Object.keys(request.questions).length;

        const selectedModels = this.getSelectedDecisionModels();
        const anyFitsContext = selectedModels.some(m => {
            const ctxLen = m.contextLength ?? 0;
            return ctxLen <= 0 || requiredContextTokens <= ctxLen;
        });
        if (!anyFitsContext) {
            return { model: '', protocol: 'systemone', answers: {}, stateTruncated: true, latencyMs: 0, modelId: '' };
        }

        while (!request.signal?.aborted) {
            const candidates = this.getEligibleCandidates(requiredContextTokens, failedIds);
            const ranked = this.rankCandidates(candidates, requiredContextTokens, promptText, metadata);

            if (ranked.length === 0) {
                const freeModel = this.selectFreeDecisionModel(failedIds, requiredContextTokens);
                if (!freeModel) break;
                ranked.push(freeModel);
            }

            const selectedDecisionModel = ranked[0];

            const loaded = await this.ensureDecisionModelLoaded(selectedDecisionModel);
            if (!loaded) {
                failedIds.add(selectedDecisionModel.id);
                this.recordError(selectedDecisionModel.id);
                this.recordOutcome({
                    decisionModelId: selectedDecisionModel.id,
                    prompt: promptText,
                    metadata,
                    success: false, accepted: false,
                    censored: false, rateLimited: false, broken: false,
                });
                console.warn(`Decision model ${selectedDecisionModel.name} could not be loaded, skipping.`);
                continue;
            }

            this.engine.setContext(selectedDecisionModel);
            this._selectedDecisionModelId = selectedDecisionModel.id;

            // Re-verify token count with the selected DecisionModel's own tokenizer before executing
            const modelTokenCount = promptText.length > 0 ? await this.engine.countTokens(promptText) : 0;
            if ((selectedDecisionModel.contextLength ?? 0) > 0 && modelTokenCount > selectedDecisionModel.contextLength) {
                failedIds.add(selectedDecisionModel.id);
                continue;
            }

            this.recordRequestTimestamp(selectedDecisionModel.id);
            const sessionStart = Date.now();

            try {
                const result = await this.engine.decide(request, { bypassStrategy: true });
                const sessionDuration = Date.now() - sessionStart;
                this.recordSessionDuration(selectedDecisionModel.id, sessionDuration);

                const answerValues = Object.values(result?.answers || {});
                if (!result || (questionCount > 0 && answerValues.length === 0)) {
                    this.recordBroken(selectedDecisionModel.id);
                    failedIds.add(selectedDecisionModel.id);
                    this.recordOutcome({
                        decisionModelId: selectedDecisionModel.id,
                        prompt: promptText,
                        metadata,
                        success: false, accepted: false,
                        censored: false, rateLimited: false, broken: true,
                    });
                    console.warn(`Decision model ${selectedDecisionModel.name} returned empty/broken response, rotating.`);
                    continue;
                }

                const totalTokens = Math.max(
                    1,
                    (result.usage?.inputTokens ?? modelTokenCount) + (result.usage?.outputTokens ?? questionCount),
                );
                if (result.latencyMs > 0) {
                    this.recordLatency(selectedDecisionModel.id, result.latencyMs / totalTokens);
                    this.recordTTFT(selectedDecisionModel.id, result.latencyMs);
                }

                const cost = result.usage?.cost ?? 0;
                this.recordSuccess(selectedDecisionModel.id, cost);

                const censored = answerValues.some(a => a.type === 'refusal');
                if (censored) {
                    this.recordCensorship(selectedDecisionModel.id);
                    console.warn(`Decision model ${selectedDecisionModel.name} returned refusal- returning response as-is.`);
                }

                this.recordOutcome({
                    decisionModelId: selectedDecisionModel.id,
                    prompt: promptText,
                    metadata,
                    success: true,
                    accepted: true,
                    censored,
                    rateLimited: false,
                    broken: false,
                });

                return { ...result, modelId: selectedDecisionModel.id };
            } catch (e) {
                if (request.signal?.aborted) throw e;

                const sessionDuration = Date.now() - sessionStart;
                this.recordSessionDuration(selectedDecisionModel.id, sessionDuration);

                if (isNetworkError(e)) {
                    throw e;
                }

                if (isInputFilterError(e)) {
                    failedIds.add(selectedDecisionModel.id);
                    this.recordCensorship(selectedDecisionModel.id);
                    this.recordOutcome({
                        decisionModelId: selectedDecisionModel.id,
                        prompt: promptText,
                        metadata,
                        success: false, accepted: false,
                        censored: true, rateLimited: false, broken: false,
                    });
                    continue;
                }

                if (!isQuotaError(e)) {
                    this.recordError(selectedDecisionModel.id);
                    this.recordOutcome({
                        decisionModelId: selectedDecisionModel.id,
                        prompt: promptText,
                        metadata,
                        success: false, accepted: false,
                        censored: false, rateLimited: false, broken: false,
                    });
                    throw e;
                }

                failedIds.add(selectedDecisionModel.id);
                this.recordRateLimitHit(selectedDecisionModel.id);
                this.recordQuotaError(selectedDecisionModel.id);
                this.recordOutcome({
                    decisionModelId: selectedDecisionModel.id,
                    prompt: promptText,
                    metadata,
                    success: false, accepted: false,
                    censored: false, rateLimited: true, broken: false,
                });
                console.warn(`Decision model ${selectedDecisionModel.name} hit quota/rate limit, rotating.`);
            }
        }

        console.warn('[DecisionModelStrategyEngine] All models exhausted. Returning empty decision response.');
        return { model: '', protocol: 'systemone', answers: {}, stateTruncated: true, latencyMs: 0, modelId: '' };
    }

    private getDecisionModelSpeed(decisionModelId: string): number {
        return this.modelUsageData.decisionModelAverageLatencyMsPerToken?.[decisionModelId] ?? Number.POSITIVE_INFINITY;
    }

    private getDecisionModelTTFT(decisionModelId: string): number {
        return this.modelUsageData.decisionModelAverageTimeToFirstToken?.[decisionModelId] ?? Number.POSITIVE_INFINITY;
    }

    private getDecisionModelSessionScore(decisionModelId: string): number {
        return this.modelUsageData.decisionModelTotalSessionDuration?.[decisionModelId] ?? 0;
    }

    private getContextFitFactor(model: DecisionModel, requiredContextTokens?: number): number {
        if (!requiredContextTokens || requiredContextTokens <= 0) return 1;
        const contextLength = model.contextLength ?? 0;
        if (!contextLength || contextLength <= 0) return 1;
        if (contextLength >= requiredContextTokens) return 1;
        return Math.max(0.05, contextLength / requiredContextTokens);
    }

    private computeCompositeQuality(model: DecisionModel, requiredContextTokens?: number): number {
        const decisionModelId = model.id;
        const speed = this.getDecisionModelSpeed(decisionModelId);
        const ttft = this.getDecisionModelTTFT(decisionModelId);
        const totalDuration = this.getDecisionModelSessionScore(decisionModelId);
        const usedCount = this.modelUsageData.decisionModelUsedCount?.[decisionModelId] ?? 0;
        const quotaHits = this.modelUsageData.decisionModelQuotaHitCount?.[decisionModelId] ?? 0;
        const errorHits = this.modelUsageData.decisionModelErrorHitCount?.[decisionModelId] ?? 0;
        const censorshipHits = this.modelUsageData.decisionModelCensorshipHitCount?.[decisionModelId] ?? 0;
        const brokenHits = this.modelUsageData.decisionModelBrokenCount?.[decisionModelId] ?? 0;

        const speedFactor = Number.isFinite(speed) && speed > 0 ? 1 / speed : 1;
        const ttftFactor = Number.isFinite(ttft) && ttft > 0 ? 1 / ttft : 1;
        const avgSessionSeconds = usedCount > 0 ? Math.max(0.1, (totalDuration / usedCount) / 1000) : 1;

        const totalFailures = quotaHits + errorHits + censorshipHits + brokenHits;
        const reliabilityFactor = usedCount > 0 ? Math.max(0.05, (usedCount - totalFailures) / usedCount) : 1;
        const contextFitFactor = this.getContextFitFactor(model, requiredContextTokens);

        return speedFactor * ttftFactor * avgSessionSeconds * reliabilityFactor * contextFitFactor;
    }

    private selectFreeDecisionModel(failedIds: Set<string>, requiredContextTokens?: number): DecisionModel | null {
        const selectedModels = this.getSelectedDecisionModels();
        const freeModels = selectedModels.filter(m => {
            if (!isFreeDecisionModel(m, this.strategy)) return false;
            if (failedIds.has(m.id)) return false;
            const contextLength = m.contextLength ?? 0;
            if (contextLength > 0 && (requiredContextTokens ?? 0) > contextLength) return false;
            if (this.isDecisionModelOnCooldown(m.id)) return false;
            if (this.isDecisionModelThrottled(m.id)) return false;
            return true;
        });
        if (freeModels.length === 0) return null;

        const ranked = [...freeModels].sort((a, b) => {
            const scoreA = this.computeCompositeQuality(a, requiredContextTokens);
            const scoreB = this.computeCompositeQuality(b, requiredContextTokens);
            if (Math.abs(scoreA - scoreB) > 0.0001) return scoreB - scoreA;
            return Math.random() - 0.5;
        });

        return ranked[0] ?? null;
    }

    private recordSuccess(decisionModelId: string, cost: number): void {
        this.modelUsageData.totalDecisionModelBudgetSpent += cost;
        if (!this.modelUsageData.decisionModelBudgetSpent) this.modelUsageData.decisionModelBudgetSpent = {};
        this.modelUsageData.decisionModelBudgetSpent[decisionModelId] = (this.modelUsageData.decisionModelBudgetSpent[decisionModelId] ?? 0) + cost;
        if (!this.modelUsageData.decisionModelLastUsedTimestamps) this.modelUsageData.decisionModelLastUsedTimestamps = {};
        this.modelUsageData.decisionModelLastUsedTimestamps[decisionModelId] = Date.now();
        if (!this.modelUsageData.decisionModelUsedCount) this.modelUsageData.decisionModelUsedCount = {};
        this.modelUsageData.decisionModelUsedCount[decisionModelId] = (this.modelUsageData.decisionModelUsedCount[decisionModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordQuotaError(decisionModelId: string): void {
        if (!this.modelUsageData.decisionModelLastQuotaHitTimeStamps) this.modelUsageData.decisionModelLastQuotaHitTimeStamps = {};
        this.modelUsageData.decisionModelLastQuotaHitTimeStamps[decisionModelId] = Date.now();
        if (!this.modelUsageData.decisionModelQuotaHitCount) this.modelUsageData.decisionModelQuotaHitCount = {};
        this.modelUsageData.decisionModelQuotaHitCount[decisionModelId] = (this.modelUsageData.decisionModelQuotaHitCount[decisionModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordError(decisionModelId: string): void {
        if (!this.modelUsageData.decisionModelLastErrorHitTimeStamps) this.modelUsageData.decisionModelLastErrorHitTimeStamps = {};
        this.modelUsageData.decisionModelLastErrorHitTimeStamps[decisionModelId] = Date.now();
        if (!this.modelUsageData.decisionModelErrorHitCount) this.modelUsageData.decisionModelErrorHitCount = {};
        this.modelUsageData.decisionModelErrorHitCount[decisionModelId] = (this.modelUsageData.decisionModelErrorHitCount[decisionModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordCensorship(decisionModelId: string): void {
        if (!this.modelUsageData.decisionModelCensorshipHitCount) this.modelUsageData.decisionModelCensorshipHitCount = {};
        this.modelUsageData.decisionModelCensorshipHitCount[decisionModelId] = (this.modelUsageData.decisionModelCensorshipHitCount[decisionModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordBroken(decisionModelId: string): void {
        if (!this.modelUsageData.decisionModelBrokenCount) this.modelUsageData.decisionModelBrokenCount = {};
        this.modelUsageData.decisionModelBrokenCount[decisionModelId] = (this.modelUsageData.decisionModelBrokenCount[decisionModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordLatency(decisionModelId: string, observedMsPerToken: number): void {
        if (!this.modelUsageData.decisionModelAverageLatencyMsPerToken) this.modelUsageData.decisionModelAverageLatencyMsPerToken = {};
        const alpha = this.modelUsageData.averageLatencyMsPerTokenExponentialMovingAverageSmoothing ?? 0.3;
        const previous = this.modelUsageData.decisionModelAverageLatencyMsPerToken[decisionModelId];
        if (previous === undefined) this.modelUsageData.decisionModelAverageLatencyMsPerToken[decisionModelId] = observedMsPerToken;
        else this.modelUsageData.decisionModelAverageLatencyMsPerToken[decisionModelId] = (alpha * observedMsPerToken) + ((1 - alpha) * previous);
    }

    private recordTTFT(decisionModelId: string, observedMs: number): void {
        if (!this.modelUsageData.decisionModelAverageTimeToFirstToken) this.modelUsageData.decisionModelAverageTimeToFirstToken = {};
        const alpha = this.modelUsageData.averageTimeToFirstTokenExponentialMovingAverageSmoothing ?? 0.3;
        const previous = this.modelUsageData.decisionModelAverageTimeToFirstToken[decisionModelId];
        if (previous === undefined) this.modelUsageData.decisionModelAverageTimeToFirstToken[decisionModelId] = observedMs;
        else this.modelUsageData.decisionModelAverageTimeToFirstToken[decisionModelId] = (alpha * observedMs) + ((1 - alpha) * previous);
    }

    private recordSessionDuration(decisionModelId: string, durationMs: number): void {
        if (!this.modelUsageData.decisionModelTotalSessionDuration) this.modelUsageData.decisionModelTotalSessionDuration = {};
        this.modelUsageData.decisionModelTotalSessionDuration[decisionModelId] = (this.modelUsageData.decisionModelTotalSessionDuration[decisionModelId] ?? 0) + durationMs;
    }

    private isDecisionModelReady(model: DecisionModel): boolean {
        const isCloud = (!!model.apiKey && !!model.backend) || model.backend === 'Other';
        if (isCloud) return true;
        const running = this.runningDecisionModels[model.id];
        return !!(running?.isRunning && (running.port || running.status === 'ready'));
    }

    private async ensureDecisionModelLoaded(model: DecisionModel): Promise<boolean> {
        if (this.isDecisionModelReady(model)) return true;
        const isCloud = (!!model.apiKey && !!model.backend) || model.backend === 'Other';
        if (isCloud) return true;
        if (!this.loadLocalModel) return false;
        try {
            const port = await this.loadLocalModel(model.id);
            if (port) {
                this.runningDecisionModels = { ...this.runningDecisionModels, [model.id]: { isRunning: true, port, status: 'ready' } };
                this.engine.setRunningModels(this.runningDecisionModels);
                return true;
            }
        } catch (e) { console.warn(`Failed to auto-load decision model ${model.name}:`, e); }
        return false;
    }

    getCensorshipFeatureImportance(): Map<string, number> {
        return this.censorshipFM.featureImportance();
    }

    getCensorshipFM(): FactorizationMachine { return this.censorshipFM; }
    getAcceptanceFM(): FactorizationMachine { return this.acceptanceFM; }

    async persistFMs(): Promise<void> {
        if (this.saveDebounceTimer !== null) {
            clearTimeout(this.saveDebounceTimer);
            this.saveDebounceTimer = null;
        }
        await this.saveFactorizationMachinesToStorage();
    }
}

let instance: DecisionModelStrategyEngine | null = null;

export function getDecisionModelStrategyEngine(): DecisionModelStrategyEngine {
    if (!instance) throw new Error('DecisionModelStrategyEngine not initialized. Call initializeDecisionModelStrategyEngine() first.');
    return instance;
}

export function initializeDecisionModelStrategyEngine(
    strategy: DecisionModelStrategy,
    modelUsageData: ModelUsageData,
    runningDecisionModels: Record<string, RunningDecisionModelState>,
    allDecisionModels: DecisionModel[],
    loadLocalModel?: (id: string) => Promise<number | null>,
): DecisionModelStrategyEngine {
    instance = new DecisionModelStrategyEngine(strategy, modelUsageData, runningDecisionModels, allDecisionModels, loadLocalModel);
    return instance;
}

export function resetDecisionModelStrategyEngine(): void {
    instance = null;
    getDecisionModelEngine().setStrategyRouter(null);
}