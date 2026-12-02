// src/frontend_src/services/ImageGenerationModelStrategyEngine.ts
import type { ImageGenerationModelStrategy, ModelUsageData, ImageGenerationModel } from '../types';
import {
    getImageGenerationModelEngine,
    type ImageRequest,
    type ImageResult,
    type ImageCallbacks,
} from './ImageGenerationModelEngine';
import { FactorizationMachine, type SparseVector } from '../libraries/factorizationMachine';
import { FeatureExtractor } from './FeatureExtractor';
import { getDecisionModelEngine } from './DecisionModelEngine';
import {
    loadRawFactorizationMachine,
    saveRawFactorizationMachine,
} from '../storages/serverStorage';

// ─── Types ───────────────────────────────────────────────────────────

export interface RunningImageGenerationModelState {
    isRunning: boolean;
    port?: number;
}

/** Per-request metadata fed to the FM for feature extraction */
export interface RequestMetadata {
    numberOfImages?: number;
    numberOfMessages?: number;
    numberOfRequestsDuringTheLastHour?: number;
}

/** Outcome of a single image generation model request, used for online FM training */
export interface RequestOutcome {
    imageGenerationModelId: string;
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

    data.totalImageGenerationModelBudgetSpent = 0;
    data.imageGenerationModelLastQuotaHitTimeStamps = {};
    data.imageGenerationModelLastErrorHitTimeStamps = {};
    data.lastResetTimestamp = Date.now();
}

function isFreeImageGenerationModel(
    model: ImageGenerationModel,
    strategy: ImageGenerationModelStrategy,
): boolean {
    const isLocal = !model.apiKey;
    const costTier = strategy.imageGenerationModelCostTiers?.[model.id] ?? 0;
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

export class ImageGenerationModelStrategyEngine {
    private strategy: ImageGenerationModelStrategy;
    private modelUsageData: ModelUsageData;
    private runningImageGenerationModels: Record<string, RunningImageGenerationModelState>;
    private loadLocalModel: ((id: string) => Promise<number | null>) | null;
    private allImageGenerationModelsById: Map<string, ImageGenerationModel>;
    private engine = getImageGenerationModelEngine();
    private _selectedImageGenerationModelId: string | null = null;

    private censorshipFM: FactorizationMachine;
    private acceptanceFM: FactorizationMachine;
    private featureExtractor: FeatureExtractor;
    private factorizationMachineSampleCounter = 0;

    private factorizationMachineLoadPromise: Promise<void> | null = null;
    private saveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    private readonly SAVE_DEBOUNCE_MS = 5000;

    private rateLimitStates: Map<string, RateLimitState> = new Map();

    constructor(
        strategy: ImageGenerationModelStrategy,
        modelUsageData: ModelUsageData,
        runningImageGenerationModels: Record<string, RunningImageGenerationModelState>,
        allImageGenerationModels: ImageGenerationModel[],
        loadLocalModel?: (id: string) => Promise<number | null>,
    ) {
        this.strategy = strategy;
        this.modelUsageData = modelUsageData;
        this.runningImageGenerationModels = runningImageGenerationModels;
        this.allImageGenerationModelsById = new Map(allImageGenerationModels.map(m => [m.id, m]));
        this.loadLocalModel = loadLocalModel ?? null;

        if (!this.modelUsageData.imageGenerationModelCensorshipHitCount) this.modelUsageData.imageGenerationModelCensorshipHitCount = {};
        if (!this.modelUsageData.imageGenerationModelBrokenCount) this.modelUsageData.imageGenerationModelBrokenCount = {};
        if (!this.modelUsageData.imageGenerationModelRegenerationCount) this.modelUsageData.imageGenerationModelRegenerationCount = {};
        if (!this.modelUsageData.imageGenerationModelBudgetSpent) this.modelUsageData.imageGenerationModelBudgetSpent = {};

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

    setStrategy(strategy: ImageGenerationModelStrategy): void { this.strategy = strategy; }

    setModelUsageData(modelUsageData: ModelUsageData): void {
        this.modelUsageData = modelUsageData;
        if (!this.modelUsageData.imageGenerationModelCensorshipHitCount) this.modelUsageData.imageGenerationModelCensorshipHitCount = {};
        if (!this.modelUsageData.imageGenerationModelBrokenCount) this.modelUsageData.imageGenerationModelBrokenCount = {};
        if (!this.modelUsageData.imageGenerationModelRegenerationCount) this.modelUsageData.imageGenerationModelRegenerationCount = {};
        if (!this.modelUsageData.imageGenerationModelBudgetSpent) this.modelUsageData.imageGenerationModelBudgetSpent = {};
        applyResetIfDue(this.modelUsageData);
    }

    setRunningImageGenerationModels(runningImageGenerationModels: Record<string, RunningImageGenerationModelState>): void {
        this.runningImageGenerationModels = runningImageGenerationModels;
        this.engine.setRunningModels(runningImageGenerationModels);
    }

    setAllImageGenerationModels(allImageGenerationModels: ImageGenerationModel[]): void {
        this.allImageGenerationModelsById = new Map(allImageGenerationModels.map(m => [m.id, m]));
    }

    setLoadLocalModel(loadLocalModel: (id: string) => Promise<number | null>): void {
        this.loadLocalModel = loadLocalModel;
    }

    getModelUsageData(): ModelUsageData { return this.modelUsageData; }
    getLastSelectedImageGenerationModelId(): string | null { return this._selectedImageGenerationModelId; }

    async ensureFMsLoaded(): Promise<void> {
        if (this.factorizationMachineLoadPromise) {
            await this.factorizationMachineLoadPromise;
            this.factorizationMachineLoadPromise = null;
        }
    }

    private async loadFactorizationMachinesFromStorage(): Promise<void> {
        try {
            const [censorRaw, acceptRaw] = await Promise.all([
                loadRawFactorizationMachine("image_censorship"),
                loadRawFactorizationMachine("image_acceptance"),
            ]);
            if (censorRaw) this.censorshipFM = FactorizationMachine.fromJSON(censorRaw);
            if (acceptRaw) this.acceptanceFM = FactorizationMachine.fromJSON(acceptRaw);
        } catch (e) {
            console.warn('[ImageGenerationModelStrategyEngine] Failed to load FM models from server:', e);
        }
    }

    private async saveFactorizationMachinesToStorage(): Promise<void> {
        try {
            await Promise.all([
                saveRawFactorizationMachine("image_censorship", this.censorshipFM.toJSON()),
                saveRawFactorizationMachine("image_acceptance", this.acceptanceFM.toJSON()),
            ]);
        } catch (e) {
            console.warn('[ImageGenerationModelStrategyEngine] Failed to persist FM models to server:', e);
        }
    }

    private scheduleSave(): void {
        if (this.saveDebounceTimer !== null) {
            clearTimeout(this.saveDebounceTimer);
        }
        this.saveDebounceTimer = setTimeout(() => {
            this.saveDebounceTimer = null;
            this.saveFactorizationMachinesToStorage().catch(e =>
                console.warn('[ImageGenerationModelStrategyEngine] Debounced save failed:', e)
            );
        }, this.SAVE_DEBOUNCE_MS);
    }

    // ── Rate Limit Logic ─────────────────────────────────────────────

    private getRateLimitState(imageGenerationModelId: string): RateLimitState {
        let state = this.rateLimitStates.get(imageGenerationModelId);
        if (!state) {
            state = { requestTimestamps: [], lastRateLimitTimestamp: 0 };
            this.rateLimitStates.set(imageGenerationModelId, state);
        }
        return state;
    }

    private recordRequestTimestamp(imageGenerationModelId: string): void {
        const state = this.getRateLimitState(imageGenerationModelId);
        const now = Date.now();
        state.requestTimestamps.push(now);
        const cutoff = now - SLIDING_WINDOW_MS;
        while (state.requestTimestamps.length > 0 && state.requestTimestamps[0] < cutoff) {
            state.requestTimestamps.shift();
        }
    }

    private recordRateLimitHit(imageGenerationModelId: string): void {
        const state = this.getRateLimitState(imageGenerationModelId);
        state.lastRateLimitTimestamp = Date.now();
    }

    private isImageGenerationModelOnCooldown(imageGenerationModelId: string): boolean {
        const state = this.getRateLimitState(imageGenerationModelId);
        if (state.lastRateLimitTimestamp === 0) return false;
        return Date.now() - state.lastRateLimitTimestamp < RATE_LIMIT_COOLDOWN_MS;
    }

    private isImageGenerationModelThrottled(imageGenerationModelId: string): boolean {
        const state = this.getRateLimitState(imageGenerationModelId);
        const now = Date.now();
        const cutoff = now - SLIDING_WINDOW_MS;
        const recentCount = state.requestTimestamps.filter(t => t >= cutoff).length;
        return recentCount >= MAX_REQUESTS_PER_WINDOW;
    }

    // ── Model Resolution ──────────────────────────────────────────────

    private getSelectedImageGenerationModels(): ImageGenerationModel[] {
        const models: ImageGenerationModel[] = [];
        for (const id of this.strategy.imageGenerationModelIds) {
            const model = this.allImageGenerationModelsById.get(id);
            if (model) models.push(model);
        }
        return models;
    }

    private buildFeaturesForImageGenerationModel(
        model: ImageGenerationModel,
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
        model: ImageGenerationModel,
        prompt: string,
        metadata: RequestMetadata,
        precomputedDecisionFeatures?: Record<string, number> | null,
    ): number {
        const x = this.buildFeaturesForImageGenerationModel(model, prompt, metadata, precomputedDecisionFeatures);
        const pAccept = this.acceptanceFM.predictOne(x);
        const pCensor = this.censorshipFM.predictOne(x);
        return pAccept * (1 - pCensor);
    }

    private factorizationMachineConfidenceFor(imageGenerationModelId: string): number {
        const uses = this.modelUsageData.imageGenerationModelUsedCount?.[imageGenerationModelId] ?? 0;
        return Math.min(1, uses / FM_MIN_SAMPLES_FOR_CONFIDENCE);
    }

    recordOutcome(outcome: RequestOutcome): void {
        const model = this.allImageGenerationModelsById.get(outcome.imageGenerationModelId);
        if (!model) return;

        const x = this.buildFeaturesForImageGenerationModel(model, outcome.prompt, outcome.metadata);

        this.censorshipFM.trainOne(x, outcome.censored ? 1 : 0);
        this.acceptanceFM.trainOne(x, outcome.accepted ? 1 : 0);

        this.factorizationMachineSampleCounter++;
        this.scheduleSave();
    }

    async selectImageGenerationModelForRequest(
        request: ImageRequest,
        metadata: RequestMetadata = {},
    ): Promise<{ model: ImageGenerationModel; modelId: string } | null> {
        const failedIds = new Set<string>();
        const promptText = request.positivePrompt || '';

        const candidates = this.getEligibleCandidates(failedIds);
        if (candidates.length === 0) {
            const freeModel = this.selectFreeImageGenerationModel(failedIds);
            if (freeModel) {
                const loaded = await this.ensureImageGenerationModelLoaded(freeModel);
                if (loaded) {
                    this.engine.setContext(freeModel);
                    this._selectedImageGenerationModelId = freeModel.id;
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

        const loaded = await this.ensureImageGenerationModelLoaded(best);
        if (!loaded) return null;

        this.engine.setContext(best);
        this._selectedImageGenerationModelId = best.id;
        return { model: best, modelId: best.id };
    }

    private getEligibleCandidates(failedIds: Set<string>): ImageGenerationModel[] {
        const selectedModels = this.getSelectedImageGenerationModels();
        const budgetExceeded = this.modelUsageData.totalImageGenerationModelBudgetSpent >= this.strategy.maximumBudget;

        return selectedModels.filter(model => {
            if (failedIds.has(model.id)) return false;
            if (budgetExceeded && !isFreeImageGenerationModel(model, this.strategy)) return false;

            if (this.isImageGenerationModelOnCooldown(model.id)) return false;
            if (this.isImageGenerationModelThrottled(model.id)) return false;

            return true;
        });
    }

    getImageGenerationModelQualityScore(imageGenerationModelId: string): number {
        const used = this.modelUsageData.imageGenerationModelUsedCount?.[imageGenerationModelId] ?? 0;
        const regens = this.modelUsageData.imageGenerationModelRegenerationCount?.[imageGenerationModelId] ?? 0;

        if (used === 0) return 0;

        const effectiveRegens = Math.min(regens, used);
        const acceptanceRate = (used - effectiveRegens) / used;
        const confidence = Math.min(1, used / QUALITY_CONFIDENCE_THRESHOLD);

        return acceptanceRate * confidence;
    }

    getImageGenerationModelQualityScores(): Record<string, number> {
        const scores: Record<string, number> = {};
        const usedCounts = this.modelUsageData.imageGenerationModelUsedCount || {};

        for (const imageGenerationModelId of Object.keys(usedCounts)) {
            scores[imageGenerationModelId] = this.getImageGenerationModelQualityScore(imageGenerationModelId);
        }

        return scores;
    }

    recordRegeneration(imageGenerationModelId: string, prompt: string, metadata: RequestMetadata): void {
        if (!this.modelUsageData.imageGenerationModelRegenerationCount) {
            this.modelUsageData.imageGenerationModelRegenerationCount = {};
        }
        this.modelUsageData.imageGenerationModelRegenerationCount[imageGenerationModelId] =
            (this.modelUsageData.imageGenerationModelRegenerationCount[imageGenerationModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();

        const model = this.allImageGenerationModelsById.get(imageGenerationModelId);
        if (!model) return;

        const cachedDm = this.featureExtractor.getCachedDecisionContentFeatures(prompt);
        if (cachedDm === null && prompt && getDecisionModelEngine().isReady()) {
            void this.featureExtractor.extractDecisionContentFeatures(prompt).then((dmFeatures) => {
                const x = this.buildFeaturesForImageGenerationModel(model, prompt, metadata, dmFeatures);
                this.acceptanceFM.trainOne(x, 0);
                this.factorizationMachineSampleCounter++;
                this.scheduleSave();
            });
            return;
        }

        const x = this.buildFeaturesForImageGenerationModel(model, prompt, metadata, cachedDm);
        this.acceptanceFM.trainOne(x, 0);
        this.factorizationMachineSampleCounter++;
        this.scheduleSave();
    }

    private rankCandidates(
        candidates: ImageGenerationModel[],
        prompt: string,
        metadata: RequestMetadata,
        precomputedDecisionFeatures?: Record<string, number> | null,
    ): ImageGenerationModel[] {
        const sorted = [...candidates];
        sorted.sort((a, b) => {
            const qualityA = this.strategy.imageGenerationModelQualityTiers?.[a.id] ?? 0;
            const qualityB = this.strategy.imageGenerationModelQualityTiers?.[b.id] ?? 0;
            if (qualityA !== qualityB) return qualityB - qualityA;

            const costA = this.strategy.imageGenerationModelCostTiers?.[a.id] ?? 0;
            const costB = this.strategy.imageGenerationModelCostTiers?.[b.id] ?? 0;
            if (costA !== costB) return costA - costB;

            const latencyA = this.strategy.imageGenerationModelLatencyMsTiers?.[a.id] ?? 0;
            const latencyB = this.strategy.imageGenerationModelLatencyMsTiers?.[b.id] ?? 0;
            if (latencyA !== latencyB) return latencyB - latencyA;

            const confA = this.factorizationMachineConfidenceFor(a.id);
            const confB = this.factorizationMachineConfidenceFor(b.id);

            const factorizationMachineScoreA = this.predictFMScore(a, prompt, metadata, precomputedDecisionFeatures);
            const factorizationMachineScoreB = this.predictFMScore(b, prompt, metadata, precomputedDecisionFeatures);

            const aggA = this.getImageGenerationModelQualityScore(a.id);
            const aggB = this.getImageGenerationModelQualityScore(b.id);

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
        request: ImageRequest,
        abortSignal?: AbortSignal,
        callbacks?: ImageCallbacks,
        metadata: RequestMetadata = {},
    ): Promise<ImageResult & { modelId: string }> {
        const failedIds = new Set<string>();

        const promptText = request.positivePrompt || '';
        const decisionFeatures = promptText.length > 0
            ? await this.featureExtractor.extractDecisionContentFeatures(promptText, abortSignal)
            : null;

        while (!abortSignal?.aborted) {
            const candidates = this.getEligibleCandidates(failedIds);
            const ranked = this.rankCandidates(candidates, promptText, metadata, decisionFeatures);

            if (ranked.length === 0) {
                const freeModel = this.selectFreeImageGenerationModel(failedIds);
                if (!freeModel) break;
                ranked.push(freeModel);
            }

            const selectedImageGenerationModel = ranked[0];

            const loaded = await this.ensureImageGenerationModelLoaded(selectedImageGenerationModel);
            if (!loaded) {
                failedIds.add(selectedImageGenerationModel.id);
                this.recordError(selectedImageGenerationModel.id);
                this.recordOutcome({
                    imageGenerationModelId: selectedImageGenerationModel.id,
                    prompt: promptText,
                    metadata,
                    success: false, accepted: false,
                    censored: false, rateLimited: false, broken: false,
                });
                console.warn(`Image model ${selectedImageGenerationModel.name} could not be loaded, skipping.`);
                continue;
            }

            this.engine.setContext(selectedImageGenerationModel);
            this._selectedImageGenerationModelId = selectedImageGenerationModel.id;
            this.recordRequestTimestamp(selectedImageGenerationModel.id);
            const sessionStart = Date.now();

            try {
                const result = await this.engine.generate(request, abortSignal, callbacks);
                const sessionDuration = Date.now() - sessionStart;
                this.recordSessionDuration(selectedImageGenerationModel.id, sessionDuration);

                if (!result.success) {
                    if (abortSignal?.aborted) {
                        return { ...result, modelId: selectedImageGenerationModel.id };
                    }

                    const errText = result.error || '';
                    if (isInputFilterError(errText)) {
                        failedIds.add(selectedImageGenerationModel.id);
                        this.recordCensorship(selectedImageGenerationModel.id);
                        this.recordOutcome({
                            imageGenerationModelId: selectedImageGenerationModel.id,
                            prompt: promptText,
                            metadata,
                            success: false, accepted: false,
                            censored: true, rateLimited: false, broken: false,
                        });
                        console.warn(`Image model ${selectedImageGenerationModel.name} hit content filter, rotating.`);
                        continue;
                    }

                    if (isQuotaError(errText)) {
                        failedIds.add(selectedImageGenerationModel.id);
                        this.recordRateLimitHit(selectedImageGenerationModel.id);
                        this.recordQuotaError(selectedImageGenerationModel.id);
                        this.recordOutcome({
                            imageGenerationModelId: selectedImageGenerationModel.id,
                            prompt: promptText,
                            metadata,
                            success: false, accepted: false,
                            censored: false, rateLimited: true, broken: false,
                        });
                        console.warn(`Image model ${selectedImageGenerationModel.name} hit quota/rate limit, rotating.`);
                        continue;
                    }

                    failedIds.add(selectedImageGenerationModel.id);
                    this.recordError(selectedImageGenerationModel.id);
                    this.recordOutcome({
                        imageGenerationModelId: selectedImageGenerationModel.id,
                        prompt: promptText,
                        metadata,
                        success: false, accepted: false,
                        censored: false, rateLimited: false, broken: false,
                    });
                    console.warn(`Image model ${selectedImageGenerationModel.name} failed (${errText}), rotating.`);
                    continue;
                }

                const hasOutput = Boolean((result.images && result.images.length > 0) || result.videoUrl);
                if (!hasOutput) {
                    this.recordBroken(selectedImageGenerationModel.id);
                    failedIds.add(selectedImageGenerationModel.id);
                    this.recordOutcome({
                        imageGenerationModelId: selectedImageGenerationModel.id,
                        prompt: promptText,
                        metadata,
                        success: false, accepted: false,
                        censored: false, rateLimited: false, broken: true,
                    });
                    console.warn(`Image model ${selectedImageGenerationModel.name} returned empty output, rotating.`);
                    continue;
                }

                this.recordLatency(selectedImageGenerationModel.id, sessionDuration);
                const cost = result.usage?.cost ?? 0;
                this.recordSuccess(selectedImageGenerationModel.id, cost);

                this.recordOutcome({
                    imageGenerationModelId: selectedImageGenerationModel.id,
                    prompt: promptText,
                    metadata,
                    success: true,
                    accepted: true,
                    censored: false,
                    rateLimited: false,
                    broken: false,
                });

                return { ...result, modelId: selectedImageGenerationModel.id };
            } catch (e) {
                if (abortSignal?.aborted) throw e;

                const sessionDuration = Date.now() - sessionStart;
                this.recordSessionDuration(selectedImageGenerationModel.id, sessionDuration);

                if (isNetworkError(e)) {
                    throw e;
                }

                if (isInputFilterError(e)) {
                    failedIds.add(selectedImageGenerationModel.id);
                    this.recordCensorship(selectedImageGenerationModel.id);
                    this.recordOutcome({
                        imageGenerationModelId: selectedImageGenerationModel.id,
                        prompt: promptText,
                        metadata,
                        success: false, accepted: false,
                        censored: true, rateLimited: false, broken: false,
                    });
                    continue;
                }

                if (!isQuotaError(e)) {
                    this.recordError(selectedImageGenerationModel.id);
                    this.recordOutcome({
                        imageGenerationModelId: selectedImageGenerationModel.id,
                        prompt: promptText,
                        metadata,
                        success: false, accepted: false,
                        censored: false, rateLimited: false, broken: false,
                    });
                    throw e;
                }

                failedIds.add(selectedImageGenerationModel.id);
                this.recordRateLimitHit(selectedImageGenerationModel.id);
                this.recordQuotaError(selectedImageGenerationModel.id);
                this.recordOutcome({
                    imageGenerationModelId: selectedImageGenerationModel.id,
                    prompt: promptText,
                    metadata,
                    success: false, accepted: false,
                    censored: false, rateLimited: true, broken: false,
                });
                console.warn(`Image model ${selectedImageGenerationModel.name} hit quota/rate limit, rotating.`);
            }
        }

        console.warn('[ImageGenerationModelStrategyEngine] All models exhausted. Returning empty result.');
        return { success: false, error: 'All image generation models exhausted', modelId: '' };
    }

    private getImageGenerationModelSpeed(imageGenerationModelId: string): number {
        return this.modelUsageData.imageGenerationModelAverageLatencyMs?.[imageGenerationModelId] ?? Number.POSITIVE_INFINITY;
    }

    private getImageGenerationModelSessionScore(imageGenerationModelId: string): number {
        return this.modelUsageData.imageGenerationModelTotalSessionDuration?.[imageGenerationModelId] ?? 0;
    }

    private computeCompositeQuality(model: ImageGenerationModel): number {
        const imageGenerationModelId = model.id;
        const speed = this.getImageGenerationModelSpeed(imageGenerationModelId);
        const totalDuration = this.getImageGenerationModelSessionScore(imageGenerationModelId);
        const usedCount = this.modelUsageData.imageGenerationModelUsedCount?.[imageGenerationModelId] ?? 0;
        const quotaHits = this.modelUsageData.imageGenerationModelQuotaHitCount?.[imageGenerationModelId] ?? 0;
        const errorHits = this.modelUsageData.imageGenerationModelErrorHitCount?.[imageGenerationModelId] ?? 0;
        const censorshipHits = this.modelUsageData.imageGenerationModelCensorshipHitCount?.[imageGenerationModelId] ?? 0;
        const brokenHits = this.modelUsageData.imageGenerationModelBrokenCount?.[imageGenerationModelId] ?? 0;

        const speedFactor = Number.isFinite(speed) && speed > 0 ? 1 / speed : 1;
        const avgSessionSeconds = usedCount > 0 ? Math.max(0.1, (totalDuration / usedCount) / 1000) : 1;

        const totalFailures = quotaHits + errorHits + censorshipHits + brokenHits;
        const reliabilityFactor = usedCount > 0 ? Math.max(0.05, (usedCount - totalFailures) / usedCount) : 1;

        return speedFactor * avgSessionSeconds * reliabilityFactor;
    }

    private selectFreeImageGenerationModel(failedIds: Set<string>): ImageGenerationModel | null {
        const selectedModels = this.getSelectedImageGenerationModels();
        const freeModels = selectedModels.filter(m => {
            if (!isFreeImageGenerationModel(m, this.strategy)) return false;
            if (failedIds.has(m.id)) return false;
            if (this.isImageGenerationModelOnCooldown(m.id)) return false;
            if (this.isImageGenerationModelThrottled(m.id)) return false;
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

    private recordSuccess(imageGenerationModelId: string, cost: number): void {
        this.modelUsageData.totalImageGenerationModelBudgetSpent += cost;
        if (!this.modelUsageData.imageGenerationModelBudgetSpent) this.modelUsageData.imageGenerationModelBudgetSpent = {};
        this.modelUsageData.imageGenerationModelBudgetSpent[imageGenerationModelId] = (this.modelUsageData.imageGenerationModelBudgetSpent[imageGenerationModelId] ?? 0) + cost;
        if (!this.modelUsageData.imageGenerationModelLastUsedTimestamps) this.modelUsageData.imageGenerationModelLastUsedTimestamps = {};
        this.modelUsageData.imageGenerationModelLastUsedTimestamps[imageGenerationModelId] = Date.now();
        if (!this.modelUsageData.imageGenerationModelUsedCount) this.modelUsageData.imageGenerationModelUsedCount = {};
        this.modelUsageData.imageGenerationModelUsedCount[imageGenerationModelId] = (this.modelUsageData.imageGenerationModelUsedCount[imageGenerationModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordQuotaError(imageGenerationModelId: string): void {
        if (!this.modelUsageData.imageGenerationModelLastQuotaHitTimeStamps) this.modelUsageData.imageGenerationModelLastQuotaHitTimeStamps = {};
        this.modelUsageData.imageGenerationModelLastQuotaHitTimeStamps[imageGenerationModelId] = Date.now();
        if (!this.modelUsageData.imageGenerationModelQuotaHitCount) this.modelUsageData.imageGenerationModelQuotaHitCount = {};
        this.modelUsageData.imageGenerationModelQuotaHitCount[imageGenerationModelId] = (this.modelUsageData.imageGenerationModelQuotaHitCount[imageGenerationModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordError(imageGenerationModelId: string): void {
        if (!this.modelUsageData.imageGenerationModelLastErrorHitTimeStamps) this.modelUsageData.imageGenerationModelLastErrorHitTimeStamps = {};
        this.modelUsageData.imageGenerationModelLastErrorHitTimeStamps[imageGenerationModelId] = Date.now();
        if (!this.modelUsageData.imageGenerationModelErrorHitCount) this.modelUsageData.imageGenerationModelErrorHitCount = {};
        this.modelUsageData.imageGenerationModelErrorHitCount[imageGenerationModelId] = (this.modelUsageData.imageGenerationModelErrorHitCount[imageGenerationModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordCensorship(imageGenerationModelId: string): void {
        if (!this.modelUsageData.imageGenerationModelCensorshipHitCount) this.modelUsageData.imageGenerationModelCensorshipHitCount = {};
        this.modelUsageData.imageGenerationModelCensorshipHitCount[imageGenerationModelId] = (this.modelUsageData.imageGenerationModelCensorshipHitCount[imageGenerationModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordBroken(imageGenerationModelId: string): void {
        if (!this.modelUsageData.imageGenerationModelBrokenCount) this.modelUsageData.imageGenerationModelBrokenCount = {};
        this.modelUsageData.imageGenerationModelBrokenCount[imageGenerationModelId] = (this.modelUsageData.imageGenerationModelBrokenCount[imageGenerationModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordLatency(imageGenerationModelId: string, observedLatencyMs: number): void {
        if (!this.modelUsageData.imageGenerationModelAverageLatencyMs) this.modelUsageData.imageGenerationModelAverageLatencyMs = {};
        const alpha = this.modelUsageData.averageLatencyMsExponentialMovingAverageSmoothing ?? 0.3;
        const previous = this.modelUsageData.imageGenerationModelAverageLatencyMs[imageGenerationModelId];
        if (previous === undefined) this.modelUsageData.imageGenerationModelAverageLatencyMs[imageGenerationModelId] = observedLatencyMs;
        else this.modelUsageData.imageGenerationModelAverageLatencyMs[imageGenerationModelId] = (alpha * observedLatencyMs) + ((1 - alpha) * previous);
    }

    private recordSessionDuration(imageGenerationModelId: string, durationMs: number): void {
        if (!this.modelUsageData.imageGenerationModelTotalSessionDuration) this.modelUsageData.imageGenerationModelTotalSessionDuration = {};
        this.modelUsageData.imageGenerationModelTotalSessionDuration[imageGenerationModelId] = (this.modelUsageData.imageGenerationModelTotalSessionDuration[imageGenerationModelId] ?? 0) + durationMs;
    }

    private isImageGenerationModelReady(model: ImageGenerationModel): boolean {
        const isCloud = !!model.apiKey && !!model.backend;
        if (isCloud) return true;
        const running = this.runningImageGenerationModels[model.id];
        return !!(running?.port || (model.parameters as Record<string, unknown>)?._runtimePort);
    }

    private async ensureImageGenerationModelLoaded(model: ImageGenerationModel): Promise<boolean> {
        if (this.isImageGenerationModelReady(model)) return true;
        const isCloud = !!model.apiKey && !!model.backend;
        if (isCloud) return true;
        if (!this.loadLocalModel) return false;
        try {
            const port = await this.loadLocalModel(model.id);
            if (port) {
                this.runningImageGenerationModels = { ...this.runningImageGenerationModels, [model.id]: { isRunning: true, port } };
                this.engine.setRunningModels(this.runningImageGenerationModels);
                return true;
            }
        } catch (e) { console.warn(`Failed to auto-load image model ${model.name}:`, e); }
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

let instance: ImageGenerationModelStrategyEngine | null = null;

export function getImageGenerationModelStrategyEngine(): ImageGenerationModelStrategyEngine {
    if (!instance) throw new Error('ImageGenerationModelStrategyEngine not initialized. Call initializeImageGenerationModelStrategyEngine() first.');
    return instance;
}

export function initializeImageGenerationModelStrategyEngine(
    strategy: ImageGenerationModelStrategy,
    modelUsageData: ModelUsageData,
    runningImageGenerationModels: Record<string, RunningImageGenerationModelState>,
    allImageGenerationModels: ImageGenerationModel[],
    loadLocalModel?: (id: string) => Promise<number | null>,
): ImageGenerationModelStrategyEngine {
    instance = new ImageGenerationModelStrategyEngine(strategy, modelUsageData, runningImageGenerationModels, allImageGenerationModels, loadLocalModel);
    return instance;
}

export function resetImageGenerationModelStrategyEngine(): void { instance = null; }