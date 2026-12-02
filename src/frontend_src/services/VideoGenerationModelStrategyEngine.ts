// src/frontend_src/services/VideoGenerationModelStrategyEngine.ts
import type { VideoGenerationModelStrategy, ModelUsageData, VideoGenerationModel } from '../types';
import {
    getVideoGenerationModelEngine,
    type VideoRequest,
    type VideoResult,
    type VideoCallbacks,
} from './VideoGenerationModelEngine';
import { FactorizationMachine, type SparseVector } from '../libraries/factorizationMachine';
import { FeatureExtractor } from './FeatureExtractor';
import { getDecisionModelEngine } from './DecisionModelEngine';
import {
    loadRawFactorizationMachine,
    saveRawFactorizationMachine,
} from '../storages/serverStorage';

// ─── Types ───────────────────────────────────────────────────────────

export interface RunningVideoGenerationModelState {
    isRunning: boolean;
    port?: number;
}

/** Per-request metadata fed to the FM for feature extraction */
export interface RequestMetadata {
    numberOfImages?: number;
    numberOfMessages?: number;
    numberOfRequestsDuringTheLastHour?: number;
}

/** Outcome of a single video generation model request, used for online FM training */
export interface RequestOutcome {
    videoGenerationModelId: string;
    prompt: string;
    metadata: RequestMetadata;
    success: boolean;
    accepted: boolean;
    censored: boolean;
    rateLimited: boolean;
    broken: boolean;
}

// ─── Helpers ────────────────────────────────────────────────────────

function isQuotaError(e: unknown): boolean {
    const obj = e as Record<string, unknown>;
    const status = obj?.status ?? obj?.statusCode;
    const message = (typeof e === 'string' ? e : ((e as Error)?.message || '')).toLowerCase();

    return status === 429 || status === 403 || status === 503 ||
        message.includes('rate limit') || message.includes('usage limit') ||
        message.includes('quota') || message.includes('credit') ||
        message.includes('exceeded') || message.includes('insufficient') ||
        message.includes('billing') || message.includes('allowance') ||
        message.includes('subscribe') || message.includes('too many requests') ||
        message.includes('429') || message.includes('api error');
}

function isNetworkError(e: unknown): boolean {
    const message = (typeof e === 'string' ? e : ((e as Error)?.message || '')).toLowerCase();

    return message.includes('failed to fetch') ||
        message.includes('networkerror') ||
        message.includes('err_aborted') ||
        message.includes('econnrefused') ||
        message.includes('enotfound') ||
        message.includes('etimedout') ||
        message.includes('socket hang up') ||
        message.includes('abort') ||
        message.includes('cancelled') ||
        message.includes('timeout') ||
        message.includes('502') ||
        message.includes('504') ||
        message.includes('service unavailable');
}

function isInputFilterError(e: unknown): boolean {
    const obj = e as Record<string, unknown>;
    const status = obj?.status ?? obj?.statusCode;
    const message = (typeof e === 'string' ? e : ((e as Error)?.message || '')).toLowerCase();

    if (status === 400) return true;
    if (message.includes('api error: 400') || message.includes('http 400')) return true;

    return message.includes('prompt is too long') ||
           message.includes('content policy') ||
           message.includes('safety') ||
           message.includes('nsfw') ||
           message.includes('moderation') ||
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

    data.totalVideoGenerationModelBudgetSpent = 0;
    data.videoGenerationModelLastQuotaHitTimeStamps = {};
    data.videoGenerationModelLastErrorHitTimeStamps = {};
    data.lastResetTimestamp = Date.now();
}

function isFreeVideoGenerationModel(
    model: VideoGenerationModel,
    strategy: VideoGenerationModelStrategy,
): boolean {
    const isLocal = !model.apiKey;
    const costTier = strategy.videoGenerationModelCostTiers?.[model.id] ?? 0;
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

export class VideoGenerationModelStrategyEngine {
    private strategy: VideoGenerationModelStrategy;
    private modelUsageData: ModelUsageData;
    private runningVideoGenerationModels: Record<string, RunningVideoGenerationModelState>;
    private loadLocalModel: ((id: string) => Promise<number | null>) | null;
    private allVideoGenerationModelsById: Map<string, VideoGenerationModel>;
    private engine = getVideoGenerationModelEngine();
    private _selectedVideoGenerationModelId: string | null = null;

    private censorshipFM: FactorizationMachine;
    private acceptanceFM: FactorizationMachine;
    private featureExtractor: FeatureExtractor;
    private factorizationMachineSampleCounter = 0;

    private factorizationMachineLoadPromise: Promise<void> | null = null;
    private saveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    private readonly SAVE_DEBOUNCE_MS = 5000;

    private rateLimitStates: Map<string, RateLimitState> = new Map();

    constructor(
        strategy: VideoGenerationModelStrategy,
        modelUsageData: ModelUsageData,
        runningVideoGenerationModels: Record<string, RunningVideoGenerationModelState>,
        allVideoGenerationModels: VideoGenerationModel[],
        loadLocalModel?: (id: string) => Promise<number | null>,
    ) {
        this.strategy = strategy;
        this.modelUsageData = modelUsageData;
        this.runningVideoGenerationModels = runningVideoGenerationModels;
        this.allVideoGenerationModelsById = new Map(allVideoGenerationModels.map(m => [m.id, m]));
        this.loadLocalModel = loadLocalModel ?? null;

        if (!this.modelUsageData.videoGenerationModelCensorshipHitCount) this.modelUsageData.videoGenerationModelCensorshipHitCount = {};
        if (!this.modelUsageData.videoGenerationModelBrokenCount) this.modelUsageData.videoGenerationModelBrokenCount = {};
        if (!this.modelUsageData.videoGenerationModelRegenerationCount) this.modelUsageData.videoGenerationModelRegenerationCount = {};
        if (!this.modelUsageData.videoGenerationModelBudgetSpent) this.modelUsageData.videoGenerationModelBudgetSpent = {};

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
    }

    setStrategy(strategy: VideoGenerationModelStrategy): void { this.strategy = strategy; }

    setModelUsageData(modelUsageData: ModelUsageData): void {
        this.modelUsageData = modelUsageData;
        if (!this.modelUsageData.videoGenerationModelCensorshipHitCount) this.modelUsageData.videoGenerationModelCensorshipHitCount = {};
        if (!this.modelUsageData.videoGenerationModelBrokenCount) this.modelUsageData.videoGenerationModelBrokenCount = {};
        if (!this.modelUsageData.videoGenerationModelRegenerationCount) this.modelUsageData.videoGenerationModelRegenerationCount = {};
        if (!this.modelUsageData.videoGenerationModelBudgetSpent) this.modelUsageData.videoGenerationModelBudgetSpent = {};
        applyResetIfDue(this.modelUsageData);
    }

    setRunningVideoGenerationModels(runningVideoGenerationModels: Record<string, RunningVideoGenerationModelState>): void {
        this.runningVideoGenerationModels = runningVideoGenerationModels;
        this.engine.setRunningModels(runningVideoGenerationModels);
    }

    setAllVideoGenerationModels(allVideoGenerationModels: VideoGenerationModel[]): void {
        this.allVideoGenerationModelsById = new Map(allVideoGenerationModels.map(m => [m.id, m]));
    }

    setLoadLocalModel(loadLocalModel: (id: string) => Promise<number | null>): void {
        this.loadLocalModel = loadLocalModel;
    }

    getModelUsageData(): ModelUsageData { return this.modelUsageData; }
    getLastSelectedVideoGenerationModelId(): string | null { return this._selectedVideoGenerationModelId; }

    async ensureFMsLoaded(): Promise<void> {
        if (this.factorizationMachineLoadPromise) {
            await this.factorizationMachineLoadPromise;
            this.factorizationMachineLoadPromise = null;
        }
    }

    private async loadFactorizationMachinesFromStorage(): Promise<void> {
        try {
            const [censorRaw, acceptRaw] = await Promise.all([
                loadRawFactorizationMachine("video_censorship"),
                loadRawFactorizationMachine("video_acceptance"),
            ]);
            if (censorRaw) this.censorshipFM = FactorizationMachine.fromJSON(censorRaw);
            if (acceptRaw) this.acceptanceFM = FactorizationMachine.fromJSON(acceptRaw);
        } catch (e) {
            console.warn('[VideoGenerationModelStrategyEngine] Failed to load FM models from server:', e);
        }
    }

    private async saveFactorizationMachinesToStorage(): Promise<void> {
        try {
            await Promise.all([
                saveRawFactorizationMachine("video_censorship", this.censorshipFM.toJSON()),
                saveRawFactorizationMachine("video_acceptance", this.acceptanceFM.toJSON()),
            ]);
        } catch (e) {
            console.warn('[VideoGenerationModelStrategyEngine] Failed to persist FM models to server:', e);
        }
    }

    private scheduleSave(): void {
        if (this.saveDebounceTimer !== null) {
            clearTimeout(this.saveDebounceTimer);
        }
        this.saveDebounceTimer = setTimeout(() => {
            this.saveDebounceTimer = null;
            this.saveFactorizationMachinesToStorage().catch(e =>
                console.warn('[VideoGenerationModelStrategyEngine] Debounced save failed:', e)
            );
        }, this.SAVE_DEBOUNCE_MS);
    }

    // ── Rate Limit Logic ─────────────────────────────────────────────

    private getRateLimitState(videoGenerationModelId: string): RateLimitState {
        let state = this.rateLimitStates.get(videoGenerationModelId);
        if (!state) {
            state = { requestTimestamps: [], lastRateLimitTimestamp: 0 };
            this.rateLimitStates.set(videoGenerationModelId, state);
        }
        return state;
    }

    private recordRequestTimestamp(videoGenerationModelId: string): void {
        const state = this.getRateLimitState(videoGenerationModelId);
        const now = Date.now();
        state.requestTimestamps.push(now);
        const cutoff = now - SLIDING_WINDOW_MS;
        while (state.requestTimestamps.length > 0 && state.requestTimestamps[0] < cutoff) {
            state.requestTimestamps.shift();
        }
    }

    private recordRateLimitHit(videoGenerationModelId: string): void {
        const state = this.getRateLimitState(videoGenerationModelId);
        state.lastRateLimitTimestamp = Date.now();
    }

    private isVideoGenerationModelOnCooldown(videoGenerationModelId: string): boolean {
        const state = this.getRateLimitState(videoGenerationModelId);
        if (state.lastRateLimitTimestamp === 0) return false;
        return Date.now() - state.lastRateLimitTimestamp < RATE_LIMIT_COOLDOWN_MS;
    }

    private isVideoGenerationModelThrottled(videoGenerationModelId: string): boolean {
        const state = this.getRateLimitState(videoGenerationModelId);
        const now = Date.now();
        const cutoff = now - SLIDING_WINDOW_MS;
        const recentCount = state.requestTimestamps.filter(t => t >= cutoff).length;
        return recentCount >= MAX_REQUESTS_PER_WINDOW;
    }

    // ── Model Resolution ──────────────────────────────────────────────

    private getSelectedVideoGenerationModels(): VideoGenerationModel[] {
        const models: VideoGenerationModel[] = [];
        for (const id of this.strategy.videoGenerationModelIds) {
            const model = this.allVideoGenerationModelsById.get(id);
            if (model) models.push(model);
        }
        return models;
    }

    private buildFeaturesForVideoGenerationModel(
        model: VideoGenerationModel,
        prompt: string,
        metadata: RequestMetadata,
        precomputedDecisionFeatures?: Record<string, number> | null,
    ): SparseVector {
        const baseFeatures = this.featureExtractor.extract(
            { ...model, contextLength: 0 } as any,
            prompt,
            metadata,
            precomputedDecisionFeatures,
        );
        return this.censorshipFM.buildSparseVector(baseFeatures);
    }

    private predictFMScore(
        model: VideoGenerationModel,
        prompt: string,
        metadata: RequestMetadata,
        precomputedDecisionFeatures?: Record<string, number> | null,
    ): number {
        const x = this.buildFeaturesForVideoGenerationModel(model, prompt, metadata, precomputedDecisionFeatures);
        const pAccept = this.acceptanceFM.predictOne(x);
        const pCensor = this.censorshipFM.predictOne(x);
        return pAccept * (1 - pCensor);
    }

    private factorizationMachineConfidenceFor(videoGenerationModelId: string): number {
        const uses = this.modelUsageData.videoGenerationModelUsedCount?.[videoGenerationModelId] ?? 0;
        return Math.min(1, uses / FM_MIN_SAMPLES_FOR_CONFIDENCE);
    }

    recordOutcome(outcome: RequestOutcome): void {
        const model = this.allVideoGenerationModelsById.get(outcome.videoGenerationModelId);
        if (!model) return;

        const x = this.buildFeaturesForVideoGenerationModel(model, outcome.prompt, outcome.metadata);

        this.censorshipFM.trainOne(x, outcome.censored ? 1 : 0);
        this.acceptanceFM.trainOne(x, outcome.accepted ? 1 : 0);

        this.factorizationMachineSampleCounter++;
        this.scheduleSave();
    }

    async selectVideoGenerationModelForRequest(
        request: VideoRequest,
        metadata: RequestMetadata = {},
    ): Promise<{ model: VideoGenerationModel; modelId: string } | null> {
        const failedIds = new Set<string>();
        const promptText = request.positivePrompt || '';

        const candidates = this.getEligibleCandidates(failedIds);
        if (candidates.length === 0) {
            const freeModel = this.selectFreeVideoGenerationModel(failedIds);
            if (freeModel) {
                const loaded = await this.ensureVideoGenerationModelLoaded(freeModel);
                if (loaded) {
                    this.engine.setContext(freeModel);
                    this._selectedVideoGenerationModelId = freeModel.id;
                    return { model: freeModel, modelId: freeModel.id };
                }
            }
            return null;
        }

        const decisionFeatures = promptText.length > 0
            ? await this.featureExtractor.extractDecisionContentFeatures(promptText)
            : null;

        const best = this.rankCandidates(candidates, promptText, metadata, decisionFeatures)[0];
        if (!best) return null;

        const loaded = await this.ensureVideoGenerationModelLoaded(best);
        if (!loaded) return null;

        this.engine.setContext(best);
        this._selectedVideoGenerationModelId = best.id;
        return { model: best, modelId: best.id };
    }

    private getEligibleCandidates(failedIds: Set<string>): VideoGenerationModel[] {
        const selectedModels = this.getSelectedVideoGenerationModels();
        const budgetExceeded = this.modelUsageData.totalVideoGenerationModelBudgetSpent >= this.strategy.maximumBudget;

        return selectedModels.filter(model => {
            if (failedIds.has(model.id)) return false;
            if (budgetExceeded && !isFreeVideoGenerationModel(model, this.strategy)) return false;

            if (this.isVideoGenerationModelOnCooldown(model.id)) return false;
            if (this.isVideoGenerationModelThrottled(model.id)) return false;

            return true;
        });
    }

    getVideoGenerationModelQualityScore(videoGenerationModelId: string): number {
        const used = this.modelUsageData.videoGenerationModelUsedCount?.[videoGenerationModelId] ?? 0;
        const regens = this.modelUsageData.videoGenerationModelRegenerationCount?.[videoGenerationModelId] ?? 0;

        if (used === 0) return 0;

        const effectiveRegens = Math.min(regens, used);
        const acceptanceRate = (used - effectiveRegens) / used;
        const confidence = Math.min(1, used / QUALITY_CONFIDENCE_THRESHOLD);

        return acceptanceRate * confidence;
    }

    getVideoGenerationModelQualityScores(): Record<string, number> {
        const scores: Record<string, number> = {};
        const usedCounts = this.modelUsageData.videoGenerationModelUsedCount || {};

        for (const videoGenerationModelId of Object.keys(usedCounts)) {
            scores[videoGenerationModelId] = this.getVideoGenerationModelQualityScore(videoGenerationModelId);
        }

        return scores;
    }

    recordRegeneration(videoGenerationModelId: string, prompt: string, metadata: RequestMetadata): void {
        if (!this.modelUsageData.videoGenerationModelRegenerationCount) {
            this.modelUsageData.videoGenerationModelRegenerationCount = {};
        }
        this.modelUsageData.videoGenerationModelRegenerationCount[videoGenerationModelId] =
            (this.modelUsageData.videoGenerationModelRegenerationCount[videoGenerationModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();

        const model = this.allVideoGenerationModelsById.get(videoGenerationModelId);
        if (!model) return;

        const cachedDm = this.featureExtractor.getCachedDecisionContentFeatures(prompt);
        if (cachedDm === null && prompt && getDecisionModelEngine().isReady()) {
            void this.featureExtractor.extractDecisionContentFeatures(prompt).then((dmFeatures) => {
                const x = this.buildFeaturesForVideoGenerationModel(model, prompt, metadata, dmFeatures);
                this.acceptanceFM.trainOne(x, 0);
                this.factorizationMachineSampleCounter++;
                this.scheduleSave();
            });
            return;
        }

        const x = this.buildFeaturesForVideoGenerationModel(model, prompt, metadata, cachedDm);
        this.acceptanceFM.trainOne(x, 0);
        this.factorizationMachineSampleCounter++;
        this.scheduleSave();
    }

    private rankCandidates(
        candidates: VideoGenerationModel[],
        prompt: string,
        metadata: RequestMetadata,
        precomputedDecisionFeatures?: Record<string, number> | null,
    ): VideoGenerationModel[] {
        const sorted = [...candidates];
        sorted.sort((a, b) => {
            const qualityA = this.strategy.videoGenerationModelQualityTiers?.[a.id] ?? 0;
            const qualityB = this.strategy.videoGenerationModelQualityTiers?.[b.id] ?? 0;
            if (qualityA !== qualityB) return qualityB - qualityA;

            const costA = this.strategy.videoGenerationModelCostTiers?.[a.id] ?? 0;
            const costB = this.strategy.videoGenerationModelCostTiers?.[b.id] ?? 0;
            if (costA !== costB) return costA - costB;

            const latencyA = this.strategy.videoGenerationModelLatencyMsTiers?.[a.id] ?? 0;
            const latencyB = this.strategy.videoGenerationModelLatencyMsTiers?.[b.id] ?? 0;
            if (latencyA !== latencyB) return latencyB - latencyA;

            const confA = this.factorizationMachineConfidenceFor(a.id);
            const confB = this.factorizationMachineConfidenceFor(b.id);

            const factorizationMachineScoreA = this.predictFMScore(a, prompt, metadata, precomputedDecisionFeatures);
            const factorizationMachineScoreB = this.predictFMScore(b, prompt, metadata, precomputedDecisionFeatures);

            const aggA = this.getVideoGenerationModelQualityScore(a.id);
            const aggB = this.getVideoGenerationModelQualityScore(b.id);

            const compA = this.computeCompositeQuality(a);
            const compB = this.computeCompositeQuality(b);

            const w = FM_BLEND_WEIGHT;
            const blendA = (w * confA) * factorizationMachineScoreA + (1 - w * confA) * aggA + 0.1 * compA;
            const blendB = (w * confB) * factorizationMachineScoreB + (1 - w * confB) * aggB + 0.1 * compB;

            if (Math.abs(blendA - blendB) > 0.0001) return blendB - blendA;

            return Math.random() - 0.5;
        });
        return sorted;
    }

    async generate(
        request: VideoRequest,
        abortSignal?: AbortSignal,
        callbacks?: VideoCallbacks,
        metadata: RequestMetadata = {},
    ): Promise<VideoResult & { modelId: string }> {
        const failedIds = new Set<string>();

        const promptText = request.positivePrompt || '';
        const decisionFeatures = promptText.length > 0
            ? await this.featureExtractor.extractDecisionContentFeatures(promptText, abortSignal)
            : null;

        while (!abortSignal?.aborted) {
            const candidates = this.getEligibleCandidates(failedIds);
            const ranked = this.rankCandidates(candidates, promptText, metadata, decisionFeatures);

            if (ranked.length === 0) {
                const freeModel = this.selectFreeVideoGenerationModel(failedIds);
                if (!freeModel) break;
                ranked.push(freeModel);
            }

            const selectedVideoGenerationModel = ranked[0];

            const loaded = await this.ensureVideoGenerationModelLoaded(selectedVideoGenerationModel);
            if (!loaded) {
                failedIds.add(selectedVideoGenerationModel.id);
                this.recordError(selectedVideoGenerationModel.id);
                this.recordOutcome({
                    videoGenerationModelId: selectedVideoGenerationModel.id,
                    prompt: promptText,
                    metadata,
                    success: false, accepted: false,
                    censored: false, rateLimited: false, broken: false,
                });
                console.warn(`Video model ${selectedVideoGenerationModel.name} could not be loaded, skipping.`);
                continue;
            }

            this.engine.setContext(selectedVideoGenerationModel);
            this._selectedVideoGenerationModelId = selectedVideoGenerationModel.id;
            this.recordRequestTimestamp(selectedVideoGenerationModel.id);
            const sessionStart = Date.now();

            try {
                const result = await this.engine.generate(request, abortSignal, callbacks);
                const sessionDuration = Date.now() - sessionStart;
                this.recordSessionDuration(selectedVideoGenerationModel.id, sessionDuration);

                if (!result.success) {
                    if (abortSignal?.aborted) {
                        return { ...result, modelId: selectedVideoGenerationModel.id };
                    }

                    const errText = result.error || '';
                    if (isInputFilterError(errText)) {
                        failedIds.add(selectedVideoGenerationModel.id);
                        this.recordCensorship(selectedVideoGenerationModel.id);
                        this.recordOutcome({
                            videoGenerationModelId: selectedVideoGenerationModel.id,
                            prompt: promptText,
                            metadata,
                            success: false, accepted: false,
                            censored: true, rateLimited: false, broken: false,
                        });
                        console.warn(`Video model ${selectedVideoGenerationModel.name} hit content filter, rotating.`);
                        continue;
                    }

                    if (isQuotaError(errText)) {
                        failedIds.add(selectedVideoGenerationModel.id);
                        this.recordRateLimitHit(selectedVideoGenerationModel.id);
                        this.recordQuotaError(selectedVideoGenerationModel.id);
                        this.recordOutcome({
                            videoGenerationModelId: selectedVideoGenerationModel.id,
                            prompt: promptText,
                            metadata,
                            success: false, accepted: false,
                            censored: false, rateLimited: true, broken: false,
                        });
                        console.warn(`Video model ${selectedVideoGenerationModel.name} hit quota/rate limit, rotating.`);
                        continue;
                    }

                    failedIds.add(selectedVideoGenerationModel.id);
                    this.recordError(selectedVideoGenerationModel.id);
                    this.recordOutcome({
                        videoGenerationModelId: selectedVideoGenerationModel.id,
                        prompt: promptText,
                        metadata,
                        success: false, accepted: false,
                        censored: false, rateLimited: false, broken: false,
                    });
                    console.warn(`Video model ${selectedVideoGenerationModel.name} failed (${errText}), rotating.`);
                    continue;
                }

                if (!result.videoUrl) {
                    this.recordBroken(selectedVideoGenerationModel.id);
                    failedIds.add(selectedVideoGenerationModel.id);
                    this.recordOutcome({
                        videoGenerationModelId: selectedVideoGenerationModel.id,
                        prompt: promptText,
                        metadata,
                        success: false, accepted: false,
                        censored: false, rateLimited: false, broken: true,
                    });
                    console.warn(`Video model ${selectedVideoGenerationModel.name} returned empty videoUrl, rotating.`);
                    continue;
                }

                this.recordLatency(selectedVideoGenerationModel.id, sessionDuration);
                const cost = result.usage?.cost ?? 0;
                this.recordSuccess(selectedVideoGenerationModel.id, cost);

                this.recordOutcome({
                    videoGenerationModelId: selectedVideoGenerationModel.id,
                    prompt: promptText,
                    metadata,
                    success: true,
                    accepted: true,
                    censored: false,
                    rateLimited: false,
                    broken: false,
                });

                return { ...result, modelId: selectedVideoGenerationModel.id };
            } catch (e) {
                if (abortSignal?.aborted) throw e;

                const sessionDuration = Date.now() - sessionStart;
                this.recordSessionDuration(selectedVideoGenerationModel.id, sessionDuration);

                if (isNetworkError(e)) {
                    throw e;
                }

                if (isInputFilterError(e)) {
                    failedIds.add(selectedVideoGenerationModel.id);
                    this.recordCensorship(selectedVideoGenerationModel.id);
                    this.recordOutcome({
                        videoGenerationModelId: selectedVideoGenerationModel.id,
                        prompt: promptText,
                        metadata,
                        success: false, accepted: false,
                        censored: true, rateLimited: false, broken: false,
                    });
                    continue;
                }

                if (!isQuotaError(e)) {
                    this.recordError(selectedVideoGenerationModel.id);
                    this.recordOutcome({
                        videoGenerationModelId: selectedVideoGenerationModel.id,
                        prompt: promptText,
                        metadata,
                        success: false, accepted: false,
                        censored: false, rateLimited: false, broken: false,
                    });
                    throw e;
                }

                failedIds.add(selectedVideoGenerationModel.id);
                this.recordRateLimitHit(selectedVideoGenerationModel.id);
                this.recordQuotaError(selectedVideoGenerationModel.id);
                this.recordOutcome({
                    videoGenerationModelId: selectedVideoGenerationModel.id,
                    prompt: promptText,
                    metadata,
                    success: false, accepted: false,
                    censored: false, rateLimited: true, broken: false,
                });
                console.warn(`Video model ${selectedVideoGenerationModel.name} hit quota/rate limit, rotating.`);
            }
        }

        console.warn('[VideoGenerationModelStrategyEngine] All models exhausted. Returning empty result.');
        return { success: false, error: 'All video generation models exhausted', modelId: '' };
    }

    private getVideoGenerationModelSpeed(videoGenerationModelId: string): number {
        return this.modelUsageData.videoGenerationModelAverageLatencyMs?.[videoGenerationModelId] ?? Number.POSITIVE_INFINITY;
    }

    private getVideoGenerationModelSessionScore(videoGenerationModelId: string): number {
        return this.modelUsageData.videoGenerationModelTotalSessionDuration?.[videoGenerationModelId] ?? 0;
    }

    private computeCompositeQuality(model: VideoGenerationModel): number {
        const videoGenerationModelId = model.id;
        const speed = this.getVideoGenerationModelSpeed(videoGenerationModelId);
        const totalDuration = this.getVideoGenerationModelSessionScore(videoGenerationModelId);
        const usedCount = this.modelUsageData.videoGenerationModelUsedCount?.[videoGenerationModelId] ?? 0;
        const quotaHits = this.modelUsageData.videoGenerationModelQuotaHitCount?.[videoGenerationModelId] ?? 0;
        const errorHits = this.modelUsageData.videoGenerationModelErrorHitCount?.[videoGenerationModelId] ?? 0;
        const censorshipHits = this.modelUsageData.videoGenerationModelCensorshipHitCount?.[videoGenerationModelId] ?? 0;
        const brokenHits = this.modelUsageData.videoGenerationModelBrokenCount?.[videoGenerationModelId] ?? 0;

        const speedFactor = Number.isFinite(speed) && speed > 0 ? 1 / speed : 1;
        const avgSessionSeconds = usedCount > 0 ? Math.max(0.1, (totalDuration / usedCount) / 1000) : 1;

        const totalFailures = quotaHits + errorHits + censorshipHits + brokenHits;
        const reliabilityFactor = usedCount > 0 ? Math.max(0.05, (usedCount - totalFailures) / usedCount) : 1;

        return speedFactor * avgSessionSeconds * reliabilityFactor;
    }

    private selectFreeVideoGenerationModel(failedIds: Set<string>): VideoGenerationModel | null {
        const selectedModels = this.getSelectedVideoGenerationModels();
        const freeModels = selectedModels.filter(m => {
            if (!isFreeVideoGenerationModel(m, this.strategy)) return false;
            if (failedIds.has(m.id)) return false;
            if (this.isVideoGenerationModelOnCooldown(m.id)) return false;
            if (this.isVideoGenerationModelThrottled(m.id)) return false;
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

    private recordSuccess(videoGenerationModelId: string, cost: number): void {
        this.modelUsageData.totalVideoGenerationModelBudgetSpent += cost;
        if (!this.modelUsageData.videoGenerationModelBudgetSpent) this.modelUsageData.videoGenerationModelBudgetSpent = {};
        this.modelUsageData.videoGenerationModelBudgetSpent[videoGenerationModelId] = (this.modelUsageData.videoGenerationModelBudgetSpent[videoGenerationModelId] ?? 0) + cost;
        if (!this.modelUsageData.videoGenerationModelLastUsedTimestamps) this.modelUsageData.videoGenerationModelLastUsedTimestamps = {};
        this.modelUsageData.videoGenerationModelLastUsedTimestamps[videoGenerationModelId] = Date.now();
        if (!this.modelUsageData.videoGenerationModelUsedCount) this.modelUsageData.videoGenerationModelUsedCount = {};
        this.modelUsageData.videoGenerationModelUsedCount[videoGenerationModelId] = (this.modelUsageData.videoGenerationModelUsedCount[videoGenerationModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordQuotaError(videoGenerationModelId: string): void {
        if (!this.modelUsageData.videoGenerationModelLastQuotaHitTimeStamps) this.modelUsageData.videoGenerationModelLastQuotaHitTimeStamps = {};
        this.modelUsageData.videoGenerationModelLastQuotaHitTimeStamps[videoGenerationModelId] = Date.now();
        if (!this.modelUsageData.videoGenerationModelQuotaHitCount) this.modelUsageData.videoGenerationModelQuotaHitCount = {};
        this.modelUsageData.videoGenerationModelQuotaHitCount[videoGenerationModelId] = (this.modelUsageData.videoGenerationModelQuotaHitCount[videoGenerationModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordError(videoGenerationModelId: string): void {
        if (!this.modelUsageData.videoGenerationModelLastErrorHitTimeStamps) this.modelUsageData.videoGenerationModelLastErrorHitTimeStamps = {};
        this.modelUsageData.videoGenerationModelLastErrorHitTimeStamps[videoGenerationModelId] = Date.now();
        if (!this.modelUsageData.videoGenerationModelErrorHitCount) this.modelUsageData.videoGenerationModelErrorHitCount = {};
        this.modelUsageData.videoGenerationModelErrorHitCount[videoGenerationModelId] = (this.modelUsageData.videoGenerationModelErrorHitCount[videoGenerationModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordCensorship(videoGenerationModelId: string): void {
        if (!this.modelUsageData.videoGenerationModelCensorshipHitCount) this.modelUsageData.videoGenerationModelCensorshipHitCount = {};
        this.modelUsageData.videoGenerationModelCensorshipHitCount[videoGenerationModelId] = (this.modelUsageData.videoGenerationModelCensorshipHitCount[videoGenerationModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordBroken(videoGenerationModelId: string): void {
        if (!this.modelUsageData.videoGenerationModelBrokenCount) this.modelUsageData.videoGenerationModelBrokenCount = {};
        this.modelUsageData.videoGenerationModelBrokenCount[videoGenerationModelId] = (this.modelUsageData.videoGenerationModelBrokenCount[videoGenerationModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordLatency(videoGenerationModelId: string, observedLatencyMs: number): void {
        if (!this.modelUsageData.videoGenerationModelAverageLatencyMs) this.modelUsageData.videoGenerationModelAverageLatencyMs = {};
        const alpha = this.modelUsageData.averageLatencyMsExponentialMovingAverageSmoothing ?? 0.3;
        const previous = this.modelUsageData.videoGenerationModelAverageLatencyMs[videoGenerationModelId];
        if (previous === undefined) this.modelUsageData.videoGenerationModelAverageLatencyMs[videoGenerationModelId] = observedLatencyMs;
        else this.modelUsageData.videoGenerationModelAverageLatencyMs[videoGenerationModelId] = (alpha * observedLatencyMs) + ((1 - alpha) * previous);
    }

    private recordSessionDuration(videoGenerationModelId: string, durationMs: number): void {
        if (!this.modelUsageData.videoGenerationModelTotalSessionDuration) this.modelUsageData.videoGenerationModelTotalSessionDuration = {};
        this.modelUsageData.videoGenerationModelTotalSessionDuration[videoGenerationModelId] = (this.modelUsageData.videoGenerationModelTotalSessionDuration[videoGenerationModelId] ?? 0) + durationMs;
    }

    private isVideoGenerationModelReady(model: VideoGenerationModel): boolean {
        const isCloud = !!model.apiKey && !!model.backend;
        if (isCloud) return true;
        const running = this.runningVideoGenerationModels[model.id];
        return !!running?.port;
    }

    private async ensureVideoGenerationModelLoaded(model: VideoGenerationModel): Promise<boolean> {
        if (this.isVideoGenerationModelReady(model)) return true;
        const isCloud = !!model.apiKey && !!model.backend;
        if (isCloud) return true;
        if (!this.loadLocalModel) return false;
        try {
            const port = await this.loadLocalModel(model.id);
            if (port) {
                this.runningVideoGenerationModels = { ...this.runningVideoGenerationModels, [model.id]: { isRunning: true, port } };
                this.engine.setRunningModels(this.runningVideoGenerationModels);
                return true;
            }
        } catch (e) { console.warn(`Failed to auto-load video model ${model.name}:`, e); }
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

let instance: VideoGenerationModelStrategyEngine | null = null;

export function getVideoGenerationModelStrategyEngine(): VideoGenerationModelStrategyEngine {
    if (!instance) throw new Error('VideoGenerationModelStrategyEngine not initialized. Call initializeVideoGenerationModelStrategyEngine() first.');
    return instance;
}

export function initializeVideoGenerationModelStrategyEngine(
    strategy: VideoGenerationModelStrategy,
    modelUsageData: ModelUsageData,
    runningVideoGenerationModels: Record<string, RunningVideoGenerationModelState>,
    allVideoGenerationModels: VideoGenerationModel[],
    loadLocalModel?: (id: string) => Promise<number | null>,
): VideoGenerationModelStrategyEngine {
    instance = new VideoGenerationModelStrategyEngine(strategy, modelUsageData, runningVideoGenerationModels, allVideoGenerationModels, loadLocalModel);
    return instance;
}

export function resetVideoGenerationModelStrategyEngine(): void { instance = null; }