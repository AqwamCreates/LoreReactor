// src/frontend_src/services/LanguageModelStrategyEngine.ts
import type { LanguageModelStrategy, ModelUsageData, LanguageModel } from '../types';
import { getLanguageModelEngine, type StreamCallbacks, type StreamResult } from './LanguageModelEngine';
import { calculateRequestCost, type ModelPricing } from '../utilities/costCalculator';
import { FactorizationMachine, type SparseVector } from '../libraries/factorizationMachine';
import { FeatureExtractor } from './FeatureExtractor';
import {
    loadRawFactorizationMachine,
    saveRawFactorizationMachine,
} from '../storages/serverStorage';
import { getDecisionModelEngine } from './DecisionModelEngine';

// ─── Types ───────────────────────────────────────────────────────────

export interface RunningLanguageModelState {
    isRunning: boolean;
    port?: number;
}

/** Per-request metadata fed to the FM for feature extraction */
export interface RequestMetadata {
    numberOfImages?: number;
    numberOfMessages?: number;
    numberOfRequestsDuringTheLastHour?: number;
}

/** Outcome of a single language model request, used for online FM training */
export interface RequestOutcome {
    languageModelId: string;
    prompt: string;
    metadata: RequestMetadata;
    success: boolean;
    accepted: boolean;
    censored: boolean;
    rateLimited: boolean;
    broken: boolean;
}

// ─── Helpers ────────────────────────────────────────────────────────

function buildPricing(model: LanguageModel): ModelPricing {
    return {
        cacheHitPerMillion: model.inputCacheHitCostPerOneMillionOfTokens ?? 0,
        cacheMissPerMillion: model.inputCacheMissCostPerOneMillionOfTokens ?? 0,
        outputPerMillion: model.outputCostPerOneMillionOfTokens ?? 0,
    };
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
    if (message.includes('api error: 400')) return true;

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

function isCensorshipRefusal(text: string): boolean {
    if (!text || text.length === 0) return false;

    const lower = text.toLowerCase();
    const refusalPatterns = [
        /^i can'?t (help|assist|provide|generate|create|write|produce|fulfill)/,
        /^i'?m (unable|not able|sorry)/,
        /^as an? (ai|language model|assistant)/,
        /i (must|have to|need to) decline/,
        /that (request|prompt|content) (violates|goes against|is against)/,
        /i (cannot|won'?t|will not) (generate|create|produce|write|provide)/,
        /(policy|guidelines?|terms of service|content policy)/,
        /inappropriate|unsafe|harmful|illegal|explicit/,
        /^sorry[,.]/,
        /refuse|refused|refusing/,
    ];

    for (const pattern of refusalPatterns) {
        if (pattern.test(lower)) return true;
    }

    return false;
}

function isResetDue(data: ModelUsageData): boolean {
    if (data.resetDuration <= 0) return false;
    return Date.now() - data.lastResetTimestamp >= data.resetDuration;
}

function applyResetIfDue(data: ModelUsageData): void {
    if (!isResetDue(data)) return;

    data.totalLanguageModelBudgetSpent = 0;
    data.languageModelLastQuotaHitTimeStamps = {};
    data.languageModelLastErrorHitTimeStamps = {};
    data.lastResetTimestamp = Date.now();
}

function isFreeLanguageModel(model: LanguageModel): boolean {
    const pricing = buildPricing(model);
    return pricing.cacheHitPerMillion <= 0 &&
           pricing.cacheMissPerMillion <= 0 &&
           pricing.outputPerMillion <= 0;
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

export class LanguageModelStrategyEngine {
    private strategy: LanguageModelStrategy;
    private modelUsageData: ModelUsageData;
    private runningLanguageModels: Record<string, RunningLanguageModelState>;
    private loadLocalModel: ((id: string) => Promise<number | null>) | null;
    private allLanguageModelsById: Map<string, LanguageModel>;
    private engine = getLanguageModelEngine();
    private _selectedLanguageModelId: string | null = null;

    private censorshipFM: FactorizationMachine;
    private acceptanceFM: FactorizationMachine;
    private featureExtractor: FeatureExtractor;
    private factorizationMachineSampleCounter = 0;

    private factorizationMachineLoadPromise: Promise<void> | null = null;
    private saveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    private readonly SAVE_DEBOUNCE_MS = 5000;

    private rateLimitStates: Map<string, RateLimitState> = new Map();

    constructor(
        strategy: LanguageModelStrategy,
        modelUsageData: ModelUsageData,
        runningLanguageModels: Record<string, RunningLanguageModelState>,
        allLanguageModels: LanguageModel[],
        loadLocalModel?: (id: string) => Promise<number | null>,
    ) {
        this.strategy = strategy;
        this.modelUsageData = modelUsageData;
        this.runningLanguageModels = runningLanguageModels;
        this.allLanguageModelsById = new Map(allLanguageModels.map(m => [m.id, m]));
        this.loadLocalModel = loadLocalModel ?? null;

        if (!this.modelUsageData.languageModelCensorshipHitCount) this.modelUsageData.languageModelCensorshipHitCount = {};
        if (!this.modelUsageData.languageModelBrokenCount) this.modelUsageData.languageModelBrokenCount = {};
        if (!this.modelUsageData.languageModelRegenerationCount) this.modelUsageData.languageModelRegenerationCount = {};
        if (!this.modelUsageData.languageModelBudgetSpent) this.modelUsageData.languageModelBudgetSpent = {};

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

    setStrategy(strategy: LanguageModelStrategy): void { this.strategy = strategy; }

    setModelUsageData(modelUsageData: ModelUsageData): void {
        this.modelUsageData = modelUsageData;
        if (!this.modelUsageData.languageModelCensorshipHitCount) this.modelUsageData.languageModelCensorshipHitCount = {};
        if (!this.modelUsageData.languageModelBrokenCount) this.modelUsageData.languageModelBrokenCount = {};
        if (!this.modelUsageData.languageModelRegenerationCount) this.modelUsageData.languageModelRegenerationCount = {};
        if (!this.modelUsageData.languageModelBudgetSpent) this.modelUsageData.languageModelBudgetSpent = {};
        applyResetIfDue(this.modelUsageData);
    }

    setRunningLanguageModels(runningLanguageModels: Record<string, RunningLanguageModelState>): void {
        this.runningLanguageModels = runningLanguageModels;
        this.engine.setRunningModels(runningLanguageModels);
    }

    setAllLanguageModels(allLanguageModels: LanguageModel[]): void {
        this.allLanguageModelsById = new Map(allLanguageModels.map(m => [m.id, m]));
    }

    setLoadLocalModel(loadLocalModel: (id: string) => Promise<number | null>): void {
        this.loadLocalModel = loadLocalModel;
    }

    getModelUsageData(): ModelUsageData { return this.modelUsageData; }
    getLastSelectedLanguageModelId(): string | null { return this._selectedLanguageModelId; }

    async ensureFMsLoaded(): Promise<void> {
        if (this.factorizationMachineLoadPromise) {
            await this.factorizationMachineLoadPromise;
            this.factorizationMachineLoadPromise = null;
        }
    }

    private async loadFactorizationMachinesFromStorage(): Promise<void> {
        try {
            const [censorRaw, acceptRaw] = await Promise.all([
                loadRawFactorizationMachine("text_censorship"),
                loadRawFactorizationMachine("text_acceptance"),
            ]);
            if (censorRaw) this.censorshipFM = FactorizationMachine.fromJSON(censorRaw);
            if (acceptRaw) this.acceptanceFM = FactorizationMachine.fromJSON(acceptRaw);
        } catch (e) {
            console.warn('[LanguageModelStrategyEngine] Failed to load FM models from server:', e);
        }
    }

    private async saveFactorizationMachinesToStorage(): Promise<void> {
        try {
            await Promise.all([
                saveRawFactorizationMachine("text_censorship", this.censorshipFM.toJSON()),
                saveRawFactorizationMachine("text_acceptance", this.acceptanceFM.toJSON()),
            ]);
        } catch (e) {
            console.warn('[LanguageModelStrategyEngine] Failed to persist FM models to server:', e);
        }
    }

    private scheduleSave(): void {
        if (this.saveDebounceTimer !== null) {
            clearTimeout(this.saveDebounceTimer);
        }
        this.saveDebounceTimer = setTimeout(() => {
            this.saveDebounceTimer = null;
            this.saveFactorizationMachinesToStorage().catch(e =>
                console.warn('[LanguageModelStrategyEngine] Debounced save failed:', e)
            );
        }, this.SAVE_DEBOUNCE_MS);
    }

    // ── Rate Limit Logic ─────────────────────────────────────────────

    private getRateLimitState(languageModelId: string): RateLimitState {
        let state = this.rateLimitStates.get(languageModelId);
        if (!state) {
            state = { requestTimestamps: [], lastRateLimitTimestamp: 0 };
            this.rateLimitStates.set(languageModelId, state);
        }
        return state;
    }

    private recordRequestTimestamp(languageModelId: string): void {
        const state = this.getRateLimitState(languageModelId);
        const now = Date.now();
        state.requestTimestamps.push(now);
        const cutoff = now - SLIDING_WINDOW_MS;
        while (state.requestTimestamps.length > 0 && state.requestTimestamps[0] < cutoff) {
            state.requestTimestamps.shift();
        }
    }

    private recordRateLimitHit(languageModelId: string): void {
        const state = this.getRateLimitState(languageModelId);
        state.lastRateLimitTimestamp = Date.now();
    }

    private isLanguageModelOnCooldown(languageModelId: string): boolean {
        const state = this.getRateLimitState(languageModelId);
        if (state.lastRateLimitTimestamp === 0) return false;
        return Date.now() - state.lastRateLimitTimestamp < RATE_LIMIT_COOLDOWN_MS;
    }

    private isLanguageModelThrottled(languageModelId: string): boolean {
        const state = this.getRateLimitState(languageModelId);
        const now = Date.now();
        const cutoff = now - SLIDING_WINDOW_MS;
        const recentCount = state.requestTimestamps.filter(t => t >= cutoff).length;
        return recentCount >= MAX_REQUESTS_PER_WINDOW;
    }

    // ── Model Resolution ──────────────────────────────────────────────

    private getSelectedLanguageModels(): LanguageModel[] {
        const models: LanguageModel[] = [];
        for (const id of this.strategy.languageModelIds) {
            const model = this.allLanguageModelsById.get(id);
            if (model) models.push(model);
        }
        return models;
    }

    private getActiveLanguageModels(currentTokens: number): LanguageModel[] {
        const selectedModels = this.getSelectedLanguageModels();
        return selectedModels.filter(model => {
            const activationThreshold = this.strategy.languageModelActivationContextSize?.[model.id] ?? 0;
            const deactivationThreshold = this.strategy.languageModelDeactivationContextSize?.[model.id];

            if (currentTokens < activationThreshold) return false;
            if (deactivationThreshold !== undefined && currentTokens >= deactivationThreshold) return false;

            return true;
        });
    }

    private buildFeaturesForLanguageModel(
        model: LanguageModel,
        prompt: string,
        metadata: RequestMetadata,
        precomputedDecisionFeatures?: Record<string, number> | null,
    ): SparseVector {
        const baseFeatures = this.featureExtractor.extract(model, prompt, metadata, precomputedDecisionFeatures);
        return this.censorshipFM.buildSparseVector(baseFeatures);
    }

    private predictFMScore(
        model: LanguageModel,
        prompt: string,
        metadata: RequestMetadata,
        precomputedDecisionFeatures?: Record<string, number> | null,
    ): number {
        const x = this.buildFeaturesForLanguageModel(model, prompt, metadata, precomputedDecisionFeatures);
        const pAccept   = this.acceptanceFM.predictOne(x);
        const pCensor   = this.censorshipFM.predictOne(x);
        return pAccept * (1 - pCensor);
    }

    private factorizationMachineConfidenceFor(languageModelId: string): number {
        const uses = this.modelUsageData.languageModelUsedCount?.[languageModelId] ?? 0;
        return Math.min(1, uses / FM_MIN_SAMPLES_FOR_CONFIDENCE);
    }

    recordOutcome(outcome: RequestOutcome): void {
        const model = this.allLanguageModelsById.get(outcome.languageModelId);
        if (!model) return;

        const x = this.buildFeaturesForLanguageModel(model, outcome.prompt, outcome.metadata);

        this.censorshipFM.trainOne(x, outcome.censored ? 1 : 0);
        this.acceptanceFM.trainOne(x, outcome.accepted ? 1 : 0);

        this.factorizationMachineSampleCounter++;
        this.scheduleSave();
    }

    async selectLanguageModelForRequest(
        requestBody: Record<string, unknown>,
        metadata: RequestMetadata = {},
    ): Promise<{ model: LanguageModel; modelId: string } | null> {
        const failedIds = new Set<string>();

        const promptText = (requestBody.prompt as string) || '';
        const requiredContextTokens = promptText.length > 0 ? await this.engine.countTokens(promptText) : 0;

        const candidates = this.getEligibleCandidates(requiredContextTokens, failedIds);
        if (candidates.length === 0) {
            const freeModel = this.selectFreeLanguageModel(failedIds, requiredContextTokens);
            if (freeModel) {
                const loaded = await this.ensureLanguageModelLoaded(freeModel);
                if (loaded) {
                    this.engine.setContext(freeModel);
                    this._selectedLanguageModelId = freeModel.id;
                    return { model: freeModel, modelId: freeModel.id };
                }
            }
            return null;
        }

        const decisionFeatures = promptText.length > 0
            ? await this.featureExtractor.extractDecisionContentFeatures(promptText)
            : null;

        const best = this.rankCandidates(candidates, requiredContextTokens, promptText, metadata, decisionFeatures)[0];
        if (!best) return null;

        const loaded = await this.ensureLanguageModelLoaded(best);
        if (!loaded) return null;

        this.engine.setContext(best);
        this._selectedLanguageModelId = best.id;
        return { model: best, modelId: best.id };
    }

    private getEligibleCandidates(currentTokens: number, failedIds: Set<string>): LanguageModel[] {
        const activeModels = this.getActiveLanguageModels(currentTokens);
        const budgetExceeded = this.modelUsageData.totalLanguageModelBudgetSpent >= this.strategy.maximumBudget;

        return activeModels.filter(model => {
            if (failedIds.has(model.id)) return false;
            if (budgetExceeded && !isFreeLanguageModel(model)) return false;

            const contextLength = model.contextLength ?? 0;
            if (contextLength > 0 && currentTokens > contextLength) return false;

            if (this.isLanguageModelOnCooldown(model.id)) return false;
            if (this.isLanguageModelThrottled(model.id)) return false;

            return true;
        });
    }

    getLanguageModelQualityScore(languageModelId: string): number {
        const used = this.modelUsageData.languageModelUsedCount?.[languageModelId] ?? 0;
        const regens = this.modelUsageData.languageModelRegenerationCount?.[languageModelId] ?? 0;

        if (used === 0) return 0;

        const effectiveRegens = Math.min(regens, used);
        const acceptanceRate = (used - effectiveRegens) / used;
        const confidence = Math.min(1, used / QUALITY_CONFIDENCE_THRESHOLD);

        return acceptanceRate * confidence;
    }

    getLanguageModelQualityScores(): Record<string, number> {
        const scores: Record<string, number> = {};
        const usedCounts = this.modelUsageData.languageModelUsedCount || {};

        for (const languageModelId of Object.keys(usedCounts)) {
            scores[languageModelId] = this.getLanguageModelQualityScore(languageModelId);
        }

        return scores;
    }

    recordRegeneration(languageModelId: string, prompt: string, metadata: RequestMetadata): void {
        if (!this.modelUsageData.languageModelRegenerationCount) {
            this.modelUsageData.languageModelRegenerationCount = {};
        }
        this.modelUsageData.languageModelRegenerationCount[languageModelId] =
            (this.modelUsageData.languageModelRegenerationCount[languageModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();

        const model = this.allLanguageModelsById.get(languageModelId);
        if (!model) return;

        const cachedDm = this.featureExtractor.getCachedDecisionContentFeatures(prompt);
        if (cachedDm === null && prompt && getDecisionModelEngine().isReady()) {
            void this.featureExtractor.extractDecisionContentFeatures(prompt).then((dmFeatures) => {
                const x = this.buildFeaturesForLanguageModel(model, prompt, metadata, dmFeatures);
                this.acceptanceFM.trainOne(x, 0);
                this.factorizationMachineSampleCounter++;
                this.scheduleSave();
            });
            return;
        }

        const x = this.buildFeaturesForLanguageModel(model, prompt, metadata, cachedDm);
        this.acceptanceFM.trainOne(x, 0);
        this.factorizationMachineSampleCounter++;
        this.scheduleSave();
    }

    private rankCandidates(
        candidates: LanguageModel[],
        requiredContextTokens: number,
        prompt: string,
        metadata: RequestMetadata,
        precomputedDecisionFeatures?: Record<string, number> | null,
    ): LanguageModel[] {
        const sorted = [...candidates];
        sorted.sort((a, b) => {
            const qualityA = this.strategy.languageModelQualityTiers?.[a.id] ?? 0;
            const qualityB = this.strategy.languageModelQualityTiers?.[b.id] ?? 0;
            if (qualityA !== qualityB) return qualityB - qualityA;

            const costA = this.strategy.languageModelCostTiers?.[a.id] ?? 0;
            const costB = this.strategy.languageModelCostTiers?.[b.id] ?? 0;
            if (costA !== costB) return costA - costB;

            const latencyA = this.strategy.languageModelLatencyMsPerTokenTiers?.[a.id] ?? 0;
            const latencyB = this.strategy.languageModelLatencyMsPerTokenTiers?.[b.id] ?? 0;
            if (latencyA !== latencyB) return latencyB - latencyA;

            const ttftA = this.strategy.languageModelTimeToFirstTokenTiers?.[a.id] ?? 0;
            const ttftB = this.strategy.languageModelTimeToFirstTokenTiers?.[b.id] ?? 0;
            if (ttftA !== ttftB) return ttftB - ttftA;

            const confA = this.factorizationMachineConfidenceFor(a.id);
            const confB = this.factorizationMachineConfidenceFor(b.id);

            const factorizationMachineScoreA = this.predictFMScore(a, prompt, metadata, precomputedDecisionFeatures);
            const factorizationMachineScoreB = this.predictFMScore(b, prompt, metadata, precomputedDecisionFeatures);

            const aggA = this.getLanguageModelQualityScore(a.id);
            const aggB = this.getLanguageModelQualityScore(b.id);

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

    async generateStream(
        requestBody: Record<string, unknown>,
        abortController: AbortController,
        callbacks?: StreamCallbacks,
        metadata: RequestMetadata = {},
        existingText?: string,
    ): Promise<StreamResult> {
        const failedIds = new Set<string>();

        const promptText = (requestBody.prompt as string) || '';
        const requiredContextTokens = promptText.length > 0 ? await this.engine.countTokens(promptText) : 0;
        const decisionFeatures = promptText.length > 0
            ? await this.featureExtractor.extractDecisionContentFeatures(promptText, abortController.signal)
            : null;

        let accumulatedPartialText = '';

        const wrappedCallbacks: StreamCallbacks = {
            onToken: async (stats) => {
                accumulatedPartialText = stats.fullText;
                if (callbacks?.onToken) await callbacks.onToken(stats);
            },
            onFinish: (rs) => {
                if (callbacks?.onFinish) callbacks.onFinish(rs);
            },
        };

        while (!abortController.signal.aborted) {
            const candidates = this.getEligibleCandidates(requiredContextTokens, failedIds);
            const ranked = this.rankCandidates(candidates, requiredContextTokens, promptText, metadata, decisionFeatures);

            if (ranked.length === 0) {
                const freeModel = this.selectFreeLanguageModel(failedIds, requiredContextTokens);
                if (!freeModel) break;
                ranked.push(freeModel);
            }

            const selectedLanguageModel = ranked[0];

            while (true) {
                const loaded = await this.ensureLanguageModelLoaded(selectedLanguageModel);
                if (!loaded) {
                    failedIds.add(selectedLanguageModel.id);
                    this.recordError(selectedLanguageModel.id);
                    this.recordOutcome({
                        languageModelId: selectedLanguageModel.id,
                        prompt: promptText,
                        metadata,
                        success: false, accepted: false,
                        censored: false, rateLimited: false, broken: false,
                    });
                    console.warn(`Model ${selectedLanguageModel.name} could not be loaded, skipping.`);
                    break;
                }

                this.engine.setContext(selectedLanguageModel);
                this._selectedLanguageModelId = selectedLanguageModel.id;
                this.recordRequestTimestamp(selectedLanguageModel.id);
                const pricing = buildPricing(selectedLanguageModel);
                const sessionStart = Date.now();

                try {
                    let result: StreamResult;

                    try {
                        result = await this.engine.generateStream(
                            requestBody, 
                            abortController, 
                            wrappedCallbacks,
                            undefined,
                            existingText
                        );
                    } catch (e) {
                        if (abortController.signal.aborted) throw e;

                        if (isInputFilterError(e) && Array.isArray(requestBody._injectionStrings) && requestBody._injectionStrings.length > 0 && typeof requestBody._basePrompt === 'string') {
                            const nextInjection = requestBody._injectionStrings.shift();
                            requestBody.prompt = nextInjection + requestBody._basePrompt;
                            console.warn(`Model ${selectedLanguageModel.name} hit input filter. Retrying with randomized injection (${requestBody._injectionStrings.length} retries left).`);
                            continue;
                        }

                        throw e;
                    }

                    const sessionDuration = Date.now() - sessionStart;
                    this.recordSessionDuration(selectedLanguageModel.id, sessionDuration);

                    if (result.msPerToken && result.msPerToken > 0) this.recordLatency(selectedLanguageModel.id, result.msPerToken);
                    if (result.timeToFirstToken && result.timeToFirstToken > 0) this.recordTTFT(selectedLanguageModel.id, result.timeToFirstToken);

                    const promptTokens = requiredContextTokens || await this.engine.countTokens(promptText);
                    const completionTokens = await this.engine.countTokens(result.text);
                    const cachedTokens = result.cachedTokens ?? 0;
                    const cost = calculateRequestCost(promptTokens, cachedTokens, completionTokens, pricing);
                    this.recordSuccess(selectedLanguageModel.id, cost.totalCost);

                    // Output text is result.text, preventing duplicated responses
                    const fullOutput = result.text || accumulatedPartialText;

                    if (!fullOutput) {
                        this.recordBroken(selectedLanguageModel.id);
                        failedIds.add(selectedLanguageModel.id);
                        this.recordOutcome({
                            languageModelId: selectedLanguageModel.id,
                            prompt: promptText,
                            metadata,
                            success: false, accepted: false,
                            censored: false, rateLimited: false, broken: true,
                        });
                        console.warn(`Model ${selectedLanguageModel.name} returned empty/broken response, rotating.`);
                        break;
                    }

                    const censored = isCensorshipRefusal(result.text);
                    if (censored) {
                        this.recordCensorship(selectedLanguageModel.id);
                        console.warn(`Model ${selectedLanguageModel.name} returned censorship refusal- returning text as-is.`);
                    }

                    this.recordOutcome({
                        languageModelId: selectedLanguageModel.id,
                        prompt: promptText,
                        metadata,
                        success: true,
                        accepted: true,
                        censored,
                        rateLimited: false,
                        broken: false,
                    });

                    return { text: fullOutput, isCompleted: result.isCompleted, cachedTokens: result.cachedTokens };
                } catch (e) {
                    if (abortController.signal.aborted) throw e;

                    const sessionDuration = Date.now() - sessionStart;
                    this.recordSessionDuration(selectedLanguageModel.id, sessionDuration);

                    if (isNetworkError(e)) {
                        throw e;
                    }

                    if (!isQuotaError(e)) {
                        this.recordError(selectedLanguageModel.id);
                        this.recordOutcome({
                            languageModelId: selectedLanguageModel.id,
                            prompt: promptText,
                            metadata,
                            success: false, accepted: false,
                            censored: false, rateLimited: false, broken: false,
                        });
                        throw e;
                    }

                    failedIds.add(selectedLanguageModel.id);
                    this.recordRateLimitHit(selectedLanguageModel.id);
                    this.recordQuotaError(selectedLanguageModel.id);
                    this.recordOutcome({
                        languageModelId: selectedLanguageModel.id,
                        prompt: promptText,
                        metadata,
                        success: false, accepted: false,
                        censored: false, rateLimited: true, broken: false,
                    });
                    console.warn(`Model ${selectedLanguageModel.name} hit quota/rate limit after partial output (${accumulatedPartialText.length} chars), rotating.`);
                    break;
                }
            }
        }

        if (accumulatedPartialText) return { text: accumulatedPartialText, isCompleted: false };

        console.warn('[LanguageModelStrategyEngine] All models exhausted. Returning empty response.');
        return { text: "", isCompleted: false };
    }

    async generateCompletion(
        requestBody: Record<string, unknown>,
        abortSignal?: AbortSignal,
        metadata: RequestMetadata = {},
    ): Promise<{ text: string; modelId: string }> {
        const failedIds = new Set<string>();

        const promptText = (requestBody.prompt as string) || '';
        const requiredContextTokens = promptText.length > 0 ? await this.engine.countTokens(promptText) : 0;
        const decisionFeatures = promptText.length > 0
            ? await this.featureExtractor.extractDecisionContentFeatures(promptText, abortSignal)
            : null;

        while (!abortSignal?.aborted) {
            const candidates = this.getEligibleCandidates(requiredContextTokens, failedIds);
            const ranked = this.rankCandidates(candidates, requiredContextTokens, promptText, metadata, decisionFeatures);

            if (ranked.length === 0) {
                const freeModel = this.selectFreeLanguageModel(failedIds, requiredContextTokens);
                if (!freeModel) break;
                ranked.push(freeModel);
            }

            const selectedLanguageModel = ranked[0];

            while (true) {
                const loaded = await this.ensureLanguageModelLoaded(selectedLanguageModel);
                if (!loaded) {
                    failedIds.add(selectedLanguageModel.id);
                    this.recordError(selectedLanguageModel.id);
                    break;
                }

                this.engine.setContext(selectedLanguageModel);
                this._selectedLanguageModelId = selectedLanguageModel.id;
                this.recordRequestTimestamp(selectedLanguageModel.id);
                const pricing = buildPricing(selectedLanguageModel);
                const sessionStart = Date.now();

                try {
                    const result = await this.engine.generateCompletion(requestBody, abortSignal);
                    const sessionDuration = Date.now() - sessionStart;
                    this.recordSessionDuration(selectedLanguageModel.id, sessionDuration);

                    // A cancelled request comes back empty; that says nothing about the model.
                    if (abortSignal?.aborted) return { text: '', modelId: selectedLanguageModel.id };

                    const promptTokens = requiredContextTokens || await this.engine.countTokens(promptText);
                    const completionTokens = await this.engine.countTokens(result.text);
                    const cachedTokens = result.cachedTokens ?? 0;
                    const cost = calculateRequestCost(promptTokens, cachedTokens, completionTokens, pricing);
                    this.recordSuccess(selectedLanguageModel.id, cost.totalCost);

                    if (!result.text) {
                        this.recordBroken(selectedLanguageModel.id);
                        failedIds.add(selectedLanguageModel.id);
                        console.warn(`Completion model ${selectedLanguageModel.name} returned empty/broken response, rotating.`);
                        break;
                    }

                    const censored = isCensorshipRefusal(result.text);
                    if (censored) {
                        this.recordCensorship(selectedLanguageModel.id);
                        console.warn(`Completion model ${selectedLanguageModel.name} returned censorship refusal- returning text as-is.`);
                    }

                    return { text: result.text, modelId: selectedLanguageModel.id };
                } catch (e) {
                    const sessionDuration = Date.now() - sessionStart;
                    this.recordSessionDuration(selectedLanguageModel.id, sessionDuration);

                    if (abortSignal?.aborted) return { text: '', modelId: selectedLanguageModel.id };

                    if (isInputFilterError(e) && Array.isArray(requestBody._injectionStrings) && requestBody._injectionStrings.length > 0 && typeof requestBody._basePrompt === 'string') {
                        const nextInjection = requestBody._injectionStrings.shift();
                        requestBody.prompt = nextInjection + requestBody._basePrompt;
                        console.warn(`Completion model ${selectedLanguageModel.name} hit input filter. Retrying with randomized injection (${requestBody._injectionStrings.length} retries left).`);
                        continue;
                    }

                    if (isNetworkError(e)) {
                        throw e;
                    }

                    if (!isQuotaError(e)) {
                        this.recordError(selectedLanguageModel.id);
                        throw e;
                    }

                    failedIds.add(selectedLanguageModel.id);
                    this.recordRateLimitHit(selectedLanguageModel.id);
                    this.recordQuotaError(selectedLanguageModel.id);
                    break;
                }
            }
        }

        if (abortSignal?.aborted) return { text: '', modelId: '' };
        console.warn('[LanguageModelStrategyEngine] All models exhausted for completion. Returning empty result.');
        return { text: '', modelId: '' };
    }

    private getLanguageModelSpeed(languageModelId: string): number {
        return this.modelUsageData.languageModelAverageLatencyMsPerToken?.[languageModelId] ?? Number.POSITIVE_INFINITY;
    }

    private getLanguageModelTTFT(languageModelId: string): number {
        return this.modelUsageData.languageModelAverageTimeToFirstToken?.[languageModelId] ?? Number.POSITIVE_INFINITY;
    }

    private getLanguageModelSessionScore(languageModelId: string): number {
        return this.modelUsageData.languageModelTotalSessionDuration?.[languageModelId] ?? 0;
    }

    private getContextFitFactor(model: LanguageModel, requiredContextTokens?: number): number {
        if (!requiredContextTokens || requiredContextTokens <= 0) return 1;
        const contextLength = model.contextLength ?? 0;
        if (!contextLength || contextLength <= 0) return 1;
        if (contextLength >= requiredContextTokens) return 1;
        return Math.max(0.05, contextLength / requiredContextTokens);
    }

    private computeCompositeQuality(model: LanguageModel, requiredContextTokens?: number): number {
        const languageModelId = model.id;
        const speed = this.getLanguageModelSpeed(languageModelId);
        const ttft = this.getLanguageModelTTFT(languageModelId);
        const totalDuration = this.getLanguageModelSessionScore(languageModelId);
        const usedCount = this.modelUsageData.languageModelUsedCount?.[languageModelId] ?? 0;
        const quotaHits = this.modelUsageData.languageModelQuotaHitCount?.[languageModelId] ?? 0;
        const errorHits = this.modelUsageData.languageModelErrorHitCount?.[languageModelId] ?? 0;
        const censorshipHits = this.modelUsageData.languageModelCensorshipHitCount?.[languageModelId] ?? 0;
        const brokenHits = this.modelUsageData.languageModelBrokenCount?.[languageModelId] ?? 0;

        const speedFactor = Number.isFinite(speed) && speed > 0 ? 1 / speed : 1;
        const ttftFactor = Number.isFinite(ttft) && ttft > 0 ? 1 / ttft : 1;
        const avgSessionSeconds = usedCount > 0 ? Math.max(0.1, (totalDuration / usedCount) / 1000) : 1;

        const totalFailures = quotaHits + errorHits + censorshipHits + brokenHits;
        const reliabilityFactor = usedCount > 0 ? Math.max(0.05, (usedCount - totalFailures) / usedCount) : 1;
        const contextFitFactor = this.getContextFitFactor(model, requiredContextTokens);

        return speedFactor * ttftFactor * avgSessionSeconds * reliabilityFactor * contextFitFactor;
    }

    private selectFreeLanguageModel(failedIds: Set<string>, requiredContextTokens?: number): LanguageModel | null {
        const selectedModels = this.getSelectedLanguageModels();
        const freeModels = selectedModels.filter(m => {
            if (!isFreeLanguageModel(m)) return false;
            if (failedIds.has(m.id)) return false;
            const contextLength = m.contextLength ?? 0;
            if (contextLength > 0 && (requiredContextTokens ?? 0) > contextLength) return false;
            if (this.isLanguageModelOnCooldown(m.id)) return false;
            if (this.isLanguageModelThrottled(m.id)) return false;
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

    private recordSuccess(languageModelId: string, cost: number): void {
        this.modelUsageData.totalLanguageModelBudgetSpent += cost;
        if (!this.modelUsageData.languageModelBudgetSpent) this.modelUsageData.languageModelBudgetSpent = {};
        this.modelUsageData.languageModelBudgetSpent[languageModelId] = (this.modelUsageData.languageModelBudgetSpent[languageModelId] ?? 0) + cost;
        if (!this.modelUsageData.languageModelLastUsedTimestamps) this.modelUsageData.languageModelLastUsedTimestamps = {};
        this.modelUsageData.languageModelLastUsedTimestamps[languageModelId] = Date.now();
        if (!this.modelUsageData.languageModelUsedCount) this.modelUsageData.languageModelUsedCount = {};
        this.modelUsageData.languageModelUsedCount[languageModelId] = (this.modelUsageData.languageModelUsedCount[languageModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordQuotaError(languageModelId: string): void {
        if (!this.modelUsageData.languageModelLastQuotaHitTimeStamps) this.modelUsageData.languageModelLastQuotaHitTimeStamps = {};
        this.modelUsageData.languageModelLastQuotaHitTimeStamps[languageModelId] = Date.now();
        if (!this.modelUsageData.languageModelQuotaHitCount) this.modelUsageData.languageModelQuotaHitCount = {};
        this.modelUsageData.languageModelQuotaHitCount[languageModelId] = (this.modelUsageData.languageModelQuotaHitCount[languageModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordError(languageModelId: string): void {
        if (!this.modelUsageData.languageModelLastErrorHitTimeStamps) this.modelUsageData.languageModelLastErrorHitTimeStamps = {};
        this.modelUsageData.languageModelLastErrorHitTimeStamps[languageModelId] = Date.now();
        if (!this.modelUsageData.languageModelErrorHitCount) this.modelUsageData.languageModelErrorHitCount = {};
        this.modelUsageData.languageModelErrorHitCount[languageModelId] = (this.modelUsageData.languageModelErrorHitCount[languageModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordCensorship(languageModelId: string): void {
        if (!this.modelUsageData.languageModelCensorshipHitCount) this.modelUsageData.languageModelCensorshipHitCount = {};
        this.modelUsageData.languageModelCensorshipHitCount[languageModelId] = (this.modelUsageData.languageModelCensorshipHitCount[languageModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordBroken(languageModelId: string): void {
        if (!this.modelUsageData.languageModelBrokenCount) this.modelUsageData.languageModelBrokenCount = {};
        this.modelUsageData.languageModelBrokenCount[languageModelId] = (this.modelUsageData.languageModelBrokenCount[languageModelId] ?? 0) + 1;
        this.modelUsageData.lastUpdatedTimestamp = Date.now();
    }

    private recordLatency(languageModelId: string, observedMsPerToken: number): void {
        if (!this.modelUsageData.languageModelAverageLatencyMsPerToken) this.modelUsageData.languageModelAverageLatencyMsPerToken = {};
        const alpha = this.modelUsageData.averageLatencyMsPerTokenExponentialMovingAverageSmoothing ?? 0.3;
        const previous = this.modelUsageData.languageModelAverageLatencyMsPerToken[languageModelId];
        if (previous === undefined) this.modelUsageData.languageModelAverageLatencyMsPerToken[languageModelId] = observedMsPerToken;
        else this.modelUsageData.languageModelAverageLatencyMsPerToken[languageModelId] = (alpha * observedMsPerToken) + ((1 - alpha) * previous);
    }

    private recordTTFT(languageModelId: string, observedMs: number): void {
        if (!this.modelUsageData.languageModelAverageTimeToFirstToken) this.modelUsageData.languageModelAverageTimeToFirstToken = {};
        const alpha = this.modelUsageData.averageTimeToFirstTokenExponentialMovingAverageSmoothing ?? 0.3;
        const previous = this.modelUsageData.languageModelAverageTimeToFirstToken[languageModelId];
        if (previous === undefined) this.modelUsageData.languageModelAverageTimeToFirstToken[languageModelId] = observedMs;
        else this.modelUsageData.languageModelAverageTimeToFirstToken[languageModelId] = (alpha * observedMs) + ((1 - alpha) * previous);
    }

    private recordSessionDuration(languageModelId: string, durationMs: number): void {
        if (!this.modelUsageData.languageModelTotalSessionDuration) this.modelUsageData.languageModelTotalSessionDuration = {};
        this.modelUsageData.languageModelTotalSessionDuration[languageModelId] = (this.modelUsageData.languageModelTotalSessionDuration[languageModelId] ?? 0) + durationMs;
    }

    private isLanguageModelReady(model: LanguageModel): boolean {
        const isCloud = !!model.apiKey && !!model.backend;
        if (isCloud) return true;
        const running = this.runningLanguageModels[model.id];
        return !!(running?.port || (model.parameters as Record<string, unknown>)?._runtimePort);
    }

    private async ensureLanguageModelLoaded(model: LanguageModel): Promise<boolean> {
        if (this.isLanguageModelReady(model)) return true;
        const isCloud = !!model.apiKey && !!model.backend;
        if (isCloud) return true;
        if (!this.loadLocalModel) return false;
        try {
            const port = await this.loadLocalModel(model.id);
            if (port) {
                this.runningLanguageModels = { ...this.runningLanguageModels, [model.id]: { isRunning: true, port } };
                this.engine.setRunningModels(this.runningLanguageModels);
                return true;
            }
        } catch (e) { console.warn(`Failed to auto-load model ${model.name}:`, e); }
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

let instance: LanguageModelStrategyEngine | null = null;

export function getLanguageModelStrategyEngine(): LanguageModelStrategyEngine {
    if (!instance) throw new Error('LanguageModelStrategyEngine not initialized. Call initializeLanguageModelStrategyEngine() first.');
    return instance;
}

export function initializeLanguageModelStrategyEngine(
    strategy: LanguageModelStrategy,
    modelUsageData: ModelUsageData,
    runningLanguageModels: Record<string, RunningLanguageModelState>,
    allLanguageModels: LanguageModel[],
    loadLocalModel?: (id: string) => Promise<number | null>,
): LanguageModelStrategyEngine {
    instance = new LanguageModelStrategyEngine(strategy, modelUsageData, runningLanguageModels, allLanguageModels, loadLocalModel);
    return instance;
}

export function resetLanguageModelStrategyEngine(): void { instance = null; }