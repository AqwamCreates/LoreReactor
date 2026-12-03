// src/frontend_src/services/SceneEngine.ts

import { v4 as uuidv4 } from 'uuid';
import type {
    Character,
    ChatMessage,
    HistoryMessage,
    ImageGenerationModel,
    ImageGenerationModelStrategy,
    InteractionData,
    ModelUsageData,
    NarrationMessage,
    Scene,
    TextMessage,
    VideoGenerationModel,
    VideoGenerationModelStrategy,
} from '../types';
import { useChatStore } from '../hooks/useChatStore';
import { useGenerationStore } from '../hooks/useGenerationStore';
import { getLanguageModelEngine } from './LanguageModelEngine';
import { getLanguageModelStrategyEngine } from './LanguageModelStrategyEngine';
import { getImageGenerationModelEngine, type ImageRequest } from './ImageGenerationModelEngine';
import { getImageGenerationModelStrategyEngine } from './ImageGenerationModelStrategyEngine';
import { getVideoGenerationModelEngine, type VideoRequest } from './VideoGenerationModelEngine';
import { getVideoGenerationModelStrategyEngine } from './VideoGenerationModelStrategyEngine';
import { getDecisionModelEngine } from './DecisionModelEngine';
import { StreamingVoiceTracker } from './StreamingVoiceTracker';
import { sanitizeThinkingSyntax, sanitizeToolSyntax } from '../utilities/promptLogic';
import {
    detectFormatSegments,
    splitSegmentsPerSentence,
    filterMeaningfulFormatSegments,
} from '../utilities/textDisplayReformatter';
import {
    getStemmedContentWords,
    DIALOGUE_STEMS,
    FAST_PACING_STEMS,
    SLOW_PACING_STEMS,
    AUDIO_ACTION_STEMS,
} from '../utilities/stemmerHelper';
import { getCurrentLocation } from '../utilities/locationLogic';
import { uploadSceneFile, urlToFile, saveRawModelUsageData } from '../storages/serverStorage';

// ─── Public Turn Cluster Types ───────────────────────────────────────

export interface TurnCluster {
    startMessageId: string;
    endMessageId: string;
    messages: (TextMessage | NarrationMessage)[];
    rawHistorySlice: HistoryMessage[];
}

export interface SceneGenerationResult {
    scene: Scene;
    endMessageId: string;
    updatedInteractionData: InteractionData;
}

// ─── Constants ───────────────────────────────────────────────────────

const DEFAULT_SCENE_SUMMARY_SYSTEM_PROMPT =
    'You are an anime visual scene director. Convert the provided conversation turn into a vivid, exterior-only visual and auditory scene script/prompt suitable for an anime image or video generator. ' +
    'CRITICAL RULES:\n' +
    '1. Describe ONLY what is externally observable from an outside camera perspective (character appearances, visible expressions, physical actions, body language, clothing, lighting, camera work, environment, and spoken dialogue).\n' +
    '2. NEVER include internal thoughts, hidden feelings, secret motives, meta-commentary, or unobservable lore.\n' +
    '3. Cover all characters and messages in chronological order without arbitrarily truncating multi-character exchanges or multi-sentence dialogues. Output ONLY the scene description with no preamble or markdown.';

const PARALLEL_CLAUSE_REGEX =
    /\b(?:while|whilst|as\s+(?:he|she|they|it|i|we|you|[a-z]+)\b|at\s+the\s+same\s+time|simultaneously|meanwhile|in\s+unison|together\s+with)\b/i;

// ─── Shared Message & File Utilities ─────────────────────────────────

function cleanObservableMessageText(msg: TextMessage | NarrationMessage): string {
    if (msg.messageType === 'narration') {
        return (msg.textContent || '').trim();
    }
    return sanitizeToolSyntax(
        sanitizeThinkingSyntax(msg.textContent || ''),
        (msg as ChatMessage).toolExecutionResults,
        true,
    ).trim();
}

function buildObservableTurnData(turn: TurnCluster, participants: Character[] = []) {
    const participantById = new Map(participants.map(p => [p.id, p]));
    const lines: string[] = [];
    const appearances = new Set<string>();

    for (const msg of turn.messages) {
        const cleanText = cleanObservableMessageText(msg);
        if (!cleanText) continue;

        if (msg.messageType === 'narration') {
            lines.push(`[Narration]: ${cleanText}`);
            continue;
        }

        const speaker = participantById.get(msg.character.id) || msg.character;
        const expr = msg.characterExpression ? ` (expression: ${msg.characterExpression})` : '';
        lines.push(`[${speaker.name}${expr}]: ${cleanText}`);

        if (speaker.appearancePrompt) {
            appearances.add(`${speaker.name} appearance: ${speaker.appearancePrompt}`);
        }
    }

    return {
        lines,
        transcript: lines.join('\n'),
        appearanceBlock: Array.from(appearances).join('\n'),
    };
}

function base64ToFile(base64OrDataUrl: string, filename: string, defaultMime: string): File {
    let base64 = base64OrDataUrl;
    let mime = defaultMime;
    if (base64OrDataUrl.startsWith('data:')) {
        const commaIdx = base64OrDataUrl.indexOf(',');
        if (commaIdx !== -1) {
            mime = base64OrDataUrl.slice(5, commaIdx).split(';')[0] || defaultMime;
            base64 = base64OrDataUrl.slice(commaIdx + 1);
        }
    }
    const byteString = atob(base64);
    const bytes = new Uint8Array(byteString.length);
    for (let i = 0; i < byteString.length; i++) {
        bytes[i] = byteString.charCodeAt(i);
    }
    return new File([bytes], filename, { type: mime });
}

async function persistMediaToSceneFile(
    rawMediaUrlOrBase64: string,
    extension: 'png' | 'mp4',
    defaultMime: string,
): Promise<string> {
    const targetName = `${uuidv4()}.${extension}`;
    const isRemoteHttp = rawMediaUrlOrBase64.startsWith('http://') || rawMediaUrlOrBase64.startsWith('https://');
    const fileObj = isRemoteHttp
        ? await urlToFile(rawMediaUrlOrBase64, targetName)
        : base64ToFile(rawMediaUrlOrBase64, targetName, defaultMime);

    return fileObj ? await uploadSceneFile(fileObj) : rawMediaUrlOrBase64;
}

function syncStrategyUsageData(updatedMud: ModelUsageData | null): void {
    if (!updatedMud) return;
    useChatStore.setState({ modelUsageData: updatedMud });
    saveRawModelUsageData(updatedMud).catch(() => {});
}

// ─── Helpers: Turn Clustering ────────────────────────────────────────

export function groupMessagesIntoTurns(
    displayMessages: (TextMessage | NarrationMessage)[],
    protagonistIds: string[],
    allHistoryMessages?: HistoryMessage[],
): TurnCluster[] {
    if (!displayMessages?.length) return [];

    const protagonistSet = new Set(protagonistIds || []);
    const clusters: TurnCluster[] = [];
    let currentMessages: (TextMessage | NarrationMessage)[] = [];

    const pushCluster = (msgs: (TextMessage | NarrationMessage)[]) => {
        const startId = msgs[0].id;
        const endId = msgs[msgs.length - 1].id;
        const startIdx = allHistoryMessages?.findIndex(m => m.id === startId) ?? -1;
        const endIdx = allHistoryMessages?.findIndex(m => m.id === endId) ?? -1;
        const rawHistorySlice =
            allHistoryMessages && startIdx !== -1 && endIdx !== -1 && endIdx >= startIdx
                ? allHistoryMessages.slice(startIdx, endIdx + 1)
                : (msgs as HistoryMessage[]);

        clusters.push({ startMessageId: startId, endMessageId: endId, messages: msgs, rawHistorySlice });
    };

    for (const msg of displayMessages) {
        const isProtagonistMsg =
            msg.messageType !== 'narration' &&
            Boolean(msg.character?.id && protagonistSet.has(msg.character.id));

        if (isProtagonistMsg && currentMessages.length > 0) {
            pushCluster(currentMessages);
            currentMessages = [msg];
        } else {
            currentMessages.push(msg);
        }
    }

    if (currentMessages.length > 0) {
        pushCluster(currentMessages);
    }

    return clusters;
}

export function findSceneForTurn(
    scenes: Record<string, Scene> | undefined,
    turn: TurnCluster,
): Scene | null {
    if (!scenes) return null;
    return (
        scenes[turn.endMessageId] ??
        Object.values(scenes).find(s => s.startMessageId === turn.startMessageId) ??
        null
    );
}

// ─── Helpers: Active Capabilities & Cost Metrics ─────────────────────

export function hasActiveImageCapability(): boolean {
    const s = useChatStore.getState();
    return Boolean(
        s.selectedImageGenerationModel ||
        s.activeImageGenerationModelStrategy?.imageGenerationModelIds.length,
    );
}

export function hasActiveVideoCapability(): boolean {
    const s = useChatStore.getState();
    return Boolean(
        s.selectedVideoGenerationModel ||
        s.activeVideoGenerationModelStrategy?.videoGenerationModelIds.length,
    );
}

export function hasAnySceneGenerationCapability(): boolean {
    return hasActiveImageCapability() || hasActiveVideoCapability();
}

function computeImageCostMetrics(
    model: ImageGenerationModel | null,
    strategy: ImageGenerationModelStrategy | null,
    usageData: ModelUsageData | null,
    megapixels: number,
) {
    const estimatedCost =
        (model?.costPerImage ?? 0) +
        (model?.costPerMegapixel ?? 0) * megapixels +
        (model?.costPerOperation ?? 0);

    return {
        modelName: model?.name || 'Image Model',
        costTier: (model && strategy?.imageGenerationModelCostTiers?.[model.id]) ?? 0,
        estimatedCost,
        totalBudgetSpent: usageData?.totalImageGenerationModelBudgetSpent ?? 0,
        maximumBudget: strategy?.maximumBudget ?? 0,
    };
}

function computeVideoCostMetrics(
    model: VideoGenerationModel | null,
    strategy: VideoGenerationModelStrategy | null,
    usageData: ModelUsageData | null,
    megapixels: number,
    minDurationSec: number,
    maxDurationSec: number,
) {
    const costPerSecondRate =
        (model?.costPerSecond ?? 0) + (model?.costPerMegapixelSecond ?? 0) * megapixels;

    return {
        modelName: model?.name || 'Video Model',
        costTier: (model && strategy?.videoGenerationModelCostTiers?.[model.id]) ?? 0,
        costPerSecondRate,
        minVideoCost: costPerSecondRate * Math.ceil(minDurationSec),
        maxVideoCost: costPerSecondRate * Math.ceil(maxDurationSec),
        totalBudgetSpent: usageData?.totalVideoGenerationModelBudgetSpent ?? 0,
        maximumBudget: strategy?.maximumBudget ?? 0,
    };
}

// ─── Helpers: Stem-Based State Change & Pacing Analysis ──────────────

function analyzeSegmentStems(segmentText: string) {
    const stems = getStemmedContentWords(segmentText);
    let fastCount = 0;
    let slowCount = 0;
    let audioCount = 0;

    for (const s of stems) {
        if (FAST_PACING_STEMS.has(s)) {
            fastCount++;
        } else if (SLOW_PACING_STEMS.has(s)) {
            slowCount++;
        } else if (AUDIO_ACTION_STEMS.has(s) || DIALOGUE_STEMS.has(s)) {
            audioCount++;
        }
    }

    return {
        hasStateChange: fastCount + slowCount + audioCount > 0,
        fastCount,
        slowCount,
        audioCount,
        isParallel: PARALLEL_CLAUSE_REGEX.test(segmentText),
    };
}

export function evaluateTurnTextStateChangesAndPacing(turn: TurnCluster): {
    maxSequentialStateChangesPerEntity: number;
    shouldUseVideo: boolean;
    durationFactor: number;
} {
    const sequentialChangesByEntity: Record<string, number> = {};
    let totalFastWeight = 0;
    let totalSlowWeight = 0;
    let totalAudioWeight = 0;

    for (const msg of turn.messages) {
        const cleanText = cleanObservableMessageText(msg);
        if (!cleanText) continue;

        const entityKey =
            msg.messageType === 'narration'
                ? '__narrator_environment__'
                : (msg.character?.id || '__unknown_entity__');

        // Reuses splitSegmentsPerSentence + detectFormatSegments + filterMeaningfulFormatSegments from textDisplayReformatter.ts
        const sentenceSegments = filterMeaningfulFormatSegments(
            splitSegmentsPerSentence(cleanText, detectFormatSegments(cleanText)),
        );

        let entityActiveInCurrentStep = false;

        for (const seg of sentenceSegments) {
            const inner = seg.innerText.trim();
            const analysis = analyzeSegmentStems(inner);
            if (!analysis.hasStateChange) continue;

            totalFastWeight += analysis.fastCount;
            totalSlowWeight += analysis.slowCount;
            totalAudioWeight += analysis.audioCount;

            if (analysis.isParallel && entityActiveInCurrentStep) {
                continue;
            }

            sequentialChangesByEntity[entityKey] = (sequentialChangesByEntity[entityKey] || 0) + 1;
            entityActiveInCurrentStep = true;
        }
    }

    const counts = Object.values(sequentialChangesByEntity);
    const maxSequentialStateChangesPerEntity = counts.length > 0 ? Math.max(...counts) : 0;
    const totalModifiers = totalFastWeight + totalSlowWeight + totalAudioWeight;

    const durationFactor =
        totalModifiers > 0
            ? (totalSlowWeight * 1.0 + totalAudioWeight * 0.5) / totalModifiers
            : 0.5;

    return {
        maxSequentialStateChangesPerEntity,
        shouldUseVideo: maxSequentialStateChangesPerEntity > 1,
        durationFactor,
    };
}

// ─── Main Scene Engine ───────────────────────────────────────────────

class SceneEngine {
    private isGeneratingScene = false;
    private sceneStatusText = '';
    private listeners = new Set<() => void>();

    public subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    public getIsGeneratingScene(): boolean {
        return this.isGeneratingScene;
    }

    public getSceneStatusText(): string {
        return this.sceneStatusText;
    }

    private setStatus(isGenerating: boolean, statusText = ''): void {
        this.isGeneratingScene = isGenerating;
        this.sceneStatusText = statusText;
        for (const l of this.listeners) l();
    }

    private async predictDurationFactorWithDecisionModel(
        stateContext: string,
        minSec: number,
        maxSec: number,
        fallbackFactor: number,
        signal?: AbortSignal,
    ): Promise<number> {
        const dmEngine = getDecisionModelEngine();
        if (!dmEngine.isReady() || signal?.aborted) return fallbackFactor;

        try {
            const ans = await dmEngine.askNoul(
                stateContext,
                `Determine the normalized video length (0.0 to 1.0) for this conversation turn (where 0 = shortest duration ${minSec}s and 1 = longest duration ${maxSec}s).`,
                {
                    trueDescription: `Longest video duration (${maxSec}s) for slow-paced or multi-step turn`,
                    falseDescription: `Shortest video duration (${minSec}s) for fast or brief turn`,
                    signal,
                },
            );
            if (ans && Number.isFinite(ans.noul)) {
                return ans.noul;
            }
        } catch (e) {
            console.warn('[SceneEngine] Decision model duration query failed, using stem pacing:', e);
        }
        return fallbackFactor;
    }

    public async synthesizeObservableScenePrompt(
        turn: TurnCluster,
        data: InteractionData,
        signal?: AbortSignal,
    ): Promise<string> {
        const profile = data.profile;
        const { lines, transcript, appearanceBlock } = buildObservableTurnData(
            turn,
            data.participants || [],
        );
        if (!transcript) return '';

        const firstSpeaker = turn.messages[0]?.character || data.participants?.[0];
        const currentLoc = firstSpeaker ? getCurrentLocation(data, firstSpeaker) : undefined;
        const locationDesc = currentLoc
            ? `Setting (${currentLoc.name}): ${currentLoc.text || currentLoc.description || currentLoc.name}`
            : '';

        const customInstructions = profile?.sceneInstructions?.trim();
        const systemPrompt = customInstructions
            ? `${DEFAULT_SCENE_SUMMARY_SYSTEM_PROMPT}\nAdditional Instructions: ${customInstructions}`
            : DEFAULT_SCENE_SUMMARY_SYSTEM_PROMPT;

        const userPrompt = [
            locationDesc,
            appearanceBlock,
            `Observable Conversation Turn (${lines.length} message${lines.length !== 1 ? 's' : ''}):\n${transcript}`,
            'Write the complete exterior-only visual and auditory scene description covering the entire turn in sequence:',
        ]
            .filter(Boolean)
            .join('\n\n');

        const dynamicMaxTokens = Math.min(2048, Math.max(512, Math.ceil(transcript.length / 3) + lines.length * 128));

        let synthesized = '';
        try {
            const state = useChatStore.getState();
            const requestBody = {
                prompt: `${systemPrompt}\n\n${userPrompt}`,
                n_predict: dynamicMaxTokens,
                temperature: 0.4,
                stop: ['\n\n\n', '<think>'],
            };

            if (state.activeLanguageModelStrategy) {
                const res = await getLanguageModelStrategyEngine().generateCompletion(requestBody, signal);
                synthesized = res.text;
            } else if (state.selectedLanguageModel) {
                const lmEngine = getLanguageModelEngine();
                lmEngine.setRunningModels(state.runningLanguageModels);
                lmEngine.setContext(state.selectedLanguageModel);
                const res = await lmEngine.generateCompletion(requestBody);
                synthesized = res.text;
            }
        } catch (e) {
            console.warn('[SceneEngine] LLM scene synthesis fallback triggered:', e);
        }

        const cleanedSummary = sanitizeThinkingSyntax(synthesized || '').trim() || transcript;
        const positivePrefix = profile?.scenePositivePrompt?.trim();

        return positivePrefix ? `${positivePrefix}, ${cleanedSummary}` : cleanedSummary;
    }

    public async decideSceneRoute(
        turn: TurnCluster,
        sceneText: string,
        data: InteractionData,
        signal?: AbortSignal,
    ): Promise<{ modality: 'image' | 'video'; durationSeconds: number }> {
        const profile = data.profile;
        const minSec = (profile?.sceneMinimumDurationMs ?? 1000) / 1000;
        const maxSec = (profile?.sceneMaximumDurationMs ?? 30000) / 1000;
        const width = profile?.sceneWidth ?? 1280;
        const height = profile?.sceneHeight ?? 720;
        const megapixels = (width * height) / 1_000_000;

        const hasImage = hasActiveImageCapability();
        const hasVideo = hasActiveVideoCapability();
        const dmEngine = getDecisionModelEngine();
        const isDmReady = dmEngine.isReady();

        const { transcript } = buildObservableTurnData(turn, data.participants || []);
        const textAnalysis = evaluateTurnTextStateChangesAndPacing(turn);

        // 1. Image Only Active
        if (hasImage && !hasVideo) {
            return { modality: 'image', durationSeconds: Math.ceil(minSec) };
        }

        // 2. Video Only Active
        if (hasVideo && !hasImage) {
            const u = await this.predictDurationFactorWithDecisionModel(
                `Observable Scene:\n${sceneText}\n\nConversation Turn Messages:\n${transcript}`,
                minSec,
                maxSec,
                textAnalysis.durationFactor,
                signal,
            );
            return {
                modality: 'video',
                durationSeconds: Math.ceil(minSec + u * (maxSec - minSec)),
            };
        }

        // 3. Both Active + Decision Model Ready
        if (hasImage && hasVideo && isDmReady && !signal?.aborted) {
            const state = useChatStore.getState();

            const candidateImageModel =
                state.selectedImageGenerationModel ??
                (state.activeImageGenerationModelStrategy
                    ? (await getImageGenerationModelStrategyEngine()
                          .selectImageGenerationModelForRequest({ positivePrompt: sceneText, width, height })
                          .catch(() => null))?.model ?? null
                    : null);

            const candidateVideoModel =
                state.selectedVideoGenerationModel ??
                (state.activeVideoGenerationModelStrategy
                    ? (await getVideoGenerationModelStrategyEngine()
                          .selectVideoGenerationModelForRequest({ positivePrompt: sceneText, width, height })
                          .catch(() => null))?.model ?? null
                    : null);

            const imgCosts = computeImageCostMetrics(
                candidateImageModel,
                state.activeImageGenerationModelStrategy,
                state.modelUsageData,
                megapixels,
            );
            const vidCosts = computeVideoCostMetrics(
                candidateVideoModel,
                state.activeVideoGenerationModelStrategy,
                state.modelUsageData,
                megapixels,
                minSec,
                maxSec,
            );

            const u = await this.predictDurationFactorWithDecisionModel(
                [
                    `Observable Scene Summary:\n${sceneText}`,
                    `Conversation Turn Messages:\n${transcript}`,
                    `Video Duration Range: minimum = ${minSec}s (0.0), maximum = ${maxSec}s (1.0)`,
                    `Video Cost Range: minCost = $${vidCosts.minVideoCost.toFixed(4)}, maxCost = $${vidCosts.maxVideoCost.toFixed(4)}, costTier = ${vidCosts.costTier}`,
                ].join('\n\n'),
                minSec,
                maxSec,
                textAnalysis.durationFactor,
                signal,
            );

            const durationSeconds = Math.ceil(minSec + u * (maxSec - minSec));
            const projectedVideoCost = vidCosts.costPerSecondRate * durationSeconds;

            try {
                const choiceAns = await dmEngine.askChoice(
                    [
                        `Observable Scene Summary:\n${sceneText}`,
                        `Conversation Turn Messages:\n${transcript}`,
                        `Image Metrics: model = ${imgCosts.modelName}, costTier = ${imgCosts.costTier}, totalCost = $${imgCosts.estimatedCost.toFixed(4)}, budget = $${imgCosts.totalBudgetSpent.toFixed(4)}/$${imgCosts.maximumBudget.toFixed(2)}`,
                        `Video Metrics: model = ${vidCosts.modelName}, costTier = ${vidCosts.costTier}, duration = ${durationSeconds}s, totalCost = $${projectedVideoCost.toFixed(4)} (min $${vidCosts.minVideoCost.toFixed(4)}, max $${vidCosts.maxVideoCost.toFixed(4)}), budget = $${vidCosts.totalBudgetSpent.toFixed(4)}/$${vidCosts.maximumBudget.toFixed(2)}`,
                    ].join('\n\n'),
                    'Based on the conversation turn messages, cost tiers, and total generation costs (including minimum, maximum, and duration-adjusted video cost), should this turn use an image or a video?',
                    {
                        image: `Static scene image (cost tier ${imgCosts.costTier}, total cost $${imgCosts.estimatedCost.toFixed(4)})`,
                        video: `${durationSeconds}s animated video scene (cost tier ${vidCosts.costTier}, total cost $${projectedVideoCost.toFixed(4)}, range $${vidCosts.minVideoCost.toFixed(4)}-$${vidCosts.maxVideoCost.toFixed(4)})`,
                    },
                    { signal },
                );

                if (choiceAns?.choice === 'video' || choiceAns?.choice === 'image') {
                    return { modality: choiceAns.choice, durationSeconds };
                }
            } catch (e) {
                console.warn('[SceneEngine] Decision model modality choice failed, falling back to stem heuristic:', e);
            }
        }

        // 4. Both Active + Decision Model NOT Used (Stem State-Change & Pacing Heuristic)
        return {
            modality: textAnalysis.shouldUseVideo ? 'video' : 'image',
            durationSeconds: Math.ceil(minSec + textAnalysis.durationFactor * (maxSec - minSec)),
        };
    }

    private async executeVideoGeneration(
        req: VideoRequest,
        messageCount: number,
        signal?: AbortSignal,
    ): Promise<string | undefined> {
        const state = useChatStore.getState();
        const callbacks = { onProgress: (status: string) => this.setStatus(true, status) };

        if (state.activeVideoGenerationModelStrategy) {
            const stratEngine = getVideoGenerationModelStrategyEngine();
            stratEngine.setStrategy(state.activeVideoGenerationModelStrategy);
            stratEngine.setRunningVideoGenerationModels(state.runningVideoGenerationModels);
            const res = await stratEngine.generate(req, signal, callbacks, { numberOfMessages: messageCount });
            syncStrategyUsageData(stratEngine.getModelUsageData());
            return res.videoUrl;
        }

        if (state.selectedVideoGenerationModel) {
            const engine = getVideoGenerationModelEngine();
            engine.setRunningModels(state.runningVideoGenerationModels);
            engine.setContext(state.selectedVideoGenerationModel);
            const res = await engine.generate(req, signal, callbacks);
            return res.videoUrl;
        }

        return undefined;
    }

    private async executeImageGeneration(
        req: ImageRequest,
        messageCount: number,
        signal?: AbortSignal,
    ): Promise<string | undefined> {
        const state = useChatStore.getState();
        const callbacks = { onProgress: (status: string) => this.setStatus(true, status) };

        if (state.activeImageGenerationModelStrategy) {
            const stratEngine = getImageGenerationModelStrategyEngine();
            stratEngine.setStrategy(state.activeImageGenerationModelStrategy);
            stratEngine.setRunningImageGenerationModels(state.runningImageGenerationModels);
            const res = await stratEngine.generate(req, signal, callbacks, { numberOfMessages: messageCount });
            syncStrategyUsageData(stratEngine.getModelUsageData());
            return res.images?.[0];
        }

        if (state.selectedImageGenerationModel) {
            const engine = getImageGenerationModelEngine();
            engine.setRunningModels(state.runningImageGenerationModels);
            engine.setContext(state.selectedImageGenerationModel);
            const res = await engine.generate(req, signal, callbacks);
            return res.images?.[0];
        }

        return undefined;
    }

    public async generateSceneForLatestTurn(
        data: InteractionData,
        allCharacters: Character[],
        signal?: AbortSignal,
        options?: { playTtsOnImageRoute?: boolean; onToast?: (msg: string, type?: 'success' | 'error' | 'info') => void },
    ): Promise<SceneGenerationResult | null> {
        if (!hasAnySceneGenerationCapability() || signal?.aborted) return null;

        const allMessages = Object.values(data.interactionHistories || {})
            .flat()
            .sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);

        const displayMessages = allMessages.filter(
            (m): m is TextMessage | NarrationMessage =>
                m.messageType === 'chat' || m.messageType === 'whisper' || m.messageType === 'narration',
        );

        const turns = groupMessagesIntoTurns(displayMessages, data.protagonistIds || [], allMessages);
        return turns.length > 0
            ? this.generateSceneForTurn(turns[turns.length - 1], data, allCharacters, signal, options)
            : null;
    }

    public async generateSceneForTurn(
        turn: TurnCluster,
        data: InteractionData,
        allCharacters: Character[],
        signal?: AbortSignal,
        options?: { playTtsOnImageRoute?: boolean; onToast?: (msg: string, type?: 'success' | 'error' | 'info') => void },
    ): Promise<SceneGenerationResult | null> {
        if (!hasAnySceneGenerationCapability() || signal?.aborted) return null;

        this.setStatus(true, 'Synthesizing observable scene...');

        try {
            const sceneText = await this.synthesizeObservableScenePrompt(turn, data, signal);
            if (!sceneText || signal?.aborted) return null;

            this.setStatus(true, 'Evaluating scene modality & duration...');
            const { modality, durationSeconds } = await this.decideSceneRoute(turn, sceneText, data, signal);
            if (signal?.aborted) return null;

            const profile = data.profile;
            const width = profile?.sceneWidth ?? 1280;
            const height = profile?.sceneHeight ?? 720;
            const negativePrompt = profile?.sceneNegativePrompt?.trim() || undefined;

            let savedFileName = '';

            if (modality === 'video') {
                this.setStatus(true, `Generating ${durationSeconds}s anime video scene...`);
                const videoUrl = await this.executeVideoGeneration(
                    { positivePrompt: sceneText, negativePrompt, width, height, duration: durationSeconds, generateAudio: true },
                    turn.messages.length,
                    signal,
                );
                if (!videoUrl || signal?.aborted) {
                    options?.onToast?.('Video scene generation failed or returned no video.', 'error');
                    return null;
                }
                savedFileName = await persistMediaToSceneFile(videoUrl, 'mp4', 'video/mp4');
            } else {
                this.setStatus(true, 'Generating anime scene illustration...');
                const base64Img = await this.executeImageGeneration(
                    { positivePrompt: sceneText, negativePrompt, width, height, outputFormat: 'png' },
                    turn.messages.length,
                    signal,
                );
                if (!base64Img || signal?.aborted) {
                    options?.onToast?.('Image scene generation failed or returned no image.', 'error');
                    return null;
                }
                savedFileName = await persistMediaToSceneFile(base64Img, 'png', 'image/png');
            }

            if (!savedFileName || signal?.aborted) return null;

            const newScene: Scene = {
                text: sceneText,
                startMessageId: turn.startMessageId,
                file: savedFileName,
                type: modality,
            };

            const latestStoreData = useChatStore.getState().interactionData || data;
            const updatedInteractionData: InteractionData = {
                ...latestStoreData,
                scenes: {
                    ...(latestStoreData.scenes || {}),
                    [turn.endMessageId]: newScene,
                },
                lastUpdatedTimestamp: Date.now(),
            };

            if (modality === 'image' && options?.playTtsOnImageRoute && !signal?.aborted) {
                await this.playTurnDialoguesTts(turn, updatedInteractionData, allCharacters, signal);
            }

            return {
                scene: newScene,
                endMessageId: turn.endMessageId,
                updatedInteractionData,
            };
        } finally {
            this.setStatus(false, '');
        }
    }

    public async playTurnDialoguesTts(
        turn: TurnCluster,
        data: InteractionData,
        allCharacters: Character[],
        signal?: AbortSignal,
    ): Promise<void> {
        const isVoiceEnabled = data.profile?.narrateTexts
            ? Object.values(data.profile.narrateTexts).some(Boolean)
            : false;
        if (!isVoiceEnabled) return;

        const protagonistSet = new Set(data.protagonistIds || []);
        const participantById = new Map((data.participants || []).map(p => [p.id, p]));

        for (const msg of turn.messages) {
            if (signal?.aborted || msg.messageType === 'narration' || protagonistSet.has(msg.character.id)) {
                continue;
            }

            const cleanText = cleanObservableMessageText(msg);
            if (!cleanText) continue;

            const speaker = participantById.get(msg.character.id) || msg.character;
            const tracker = new StreamingVoiceTracker(speaker, allCharacters);
            const onAbort = () => tracker.stopImmediate();
            signal?.addEventListener('abort', onAbort, { once: true });

            try {
                useGenerationStore.setState({ isNarrating: true });
                await tracker.start();
                tracker.feed(cleanText);
                await tracker.waitForPlaybackCompletion();
            } catch (e) {
                console.warn('[SceneEngine] Turn TTS playback failed:', e);
            } finally {
                signal?.removeEventListener('abort', onAbort);
                useGenerationStore.setState({ isNarrating: false });
            }
        }
    }
}

export const sceneEngine = new SceneEngine();