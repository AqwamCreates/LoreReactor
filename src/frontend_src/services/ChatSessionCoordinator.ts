// src/frontend_src/services/ChatSessionCoordinator.ts

import { useChatStore } from '../hooks/useChatStore';
import { useGenerationStore } from '../hooks/useGenerationStore';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { CharacterActor, type TurnExecutionParams } from './CharacterActor';
import { CharacterSoul } from './CharacterSoul';
import { runTurnSequence } from './InteractionOrchestrator';
import { getLanguageModelStrategyEngine } from './LanguageModelStrategyEngine';
import { getLanguageModelEngine } from './LanguageModelEngine';
import { getTextToSpeechModelEngine } from './TextToSpeechModelEngine';
import { getSpeechToTextModelEngine } from './SpeechToTextModelEngine';
import { getImageGenerationModelEngine } from './ImageGenerationModelEngine';
import { getVideoGenerationModelEngine } from './VideoGenerationModelEngine';
import { getDecisionModelEngine, type DecisionImageInput } from './DecisionModelEngine';
import {
    processPendingToolActions,
    processTimeTravelPendingActions,
    completeFutureTimeTravelArrival,
    executeTool,
    type ToolExecutionContext,
} from './ToolExecutor';
import { parseSlashCommand } from './ToolInvocationParser';
import { StreamingVoiceTracker } from './StreamingVoiceTracker';
import { sentimentEngine } from './SentimentAnalysisEngine';
import { speculativeMarkovEngine } from './SpeculativeMarkovEngine';
import { runSummarization } from './SummarizationEngine';
import { frontCameraEngine } from './FrontCameraEngine';
import { visualPerceptionEngine, type VisualShutterType } from './VisualPerceptionEngine';
import { audioPerceptionEngine } from './AudioPerceptionEngine';
import { sceneEngine, hasAnySceneGenerationCapability } from './SceneEngine';
import { detectContext, composeFallbackSentence } from '../ambientNarration/composer';
import { createMessage, findLatestMessage, getMessageById, getCharacterTimelineInstances } from '../utilities/messageLogic';
import { addMessageToInteractionData, updatePartialMessageInInteractionData } from '../utilities/interactionDataLogic';
import { getCurrentLocationId, getCurrentLocation, getCoLocatedParticipants, findReachableLocationByRegularExpression } from '../utilities/locationLogic';
import {
    getGlobalMessageHistory,
    getLocalMessageHistory,
    getCharacterTimelineKey,
    parseCharacterTimelineKey,
    normalizeTimelineId,
    getMaxCharacterTimelineId,
} from '../utilities/timelineLogic';
import { detectName } from '../utilities/nameDetection';
import { buildPrompt, getParticipantTag, getUniversalMessageFilterFlags, parseAttachmentDataUrl, sanitizeThinkingSyntax, sanitizeToolSyntax } from '../utilities/promptLogic';
import { evaluateAutoResumeSignals, injectStopSignals, broadcastToolStateChanges, hasTextContent, NO_ARG_TOOLS, HOST_ONLY_TOOLS, finalizeMessageById, calculateLatencyFactor } from '../utilities/chatSessionLogic';
import { computeModulatedStaminaRegenationAmounts, computeChatStaminaConsumptionCost, computeMovementCost, weightedSample, getLiveChatStaminaRatio, countParagraphs } from '../utilities/dynamicCharacterLogic';
import {
    generateChatStaminaForInteractionData,
    generateActionStaminaForInteractionData,
    consumeChatStaminaForMessage,
    getEffectiveUseFrontCameraImage,
    getEffectiveVisualSensitivity,
    getEffectiveAudioSensitivity,
    getEffectiveChatImpatienceSensitivity,
    getEffectiveInitiativeWeight,
    getEffectiveMaximumChatStamina,
    getEffectiveChatStaminaRegenerationRate,
} from '../utilities/characterLogic';
import { saveRawInteractionData } from '../storages/serverStorage';
import { learnFromUserMessage, findProtagonistReferenceMessage } from './ActionFormatEngine';
import { defaultInputStrategy } from '../dictionaries/defaults';
import {
    toolCallStartString,
    toolCallEndString,
    toolResultStartString,
    toolResultEndString,
    timelineIdSeparator,
} from '../dictionaries/stringList';
import { findActiveThinkEndToken } from '../dictionaries/modelTemplates';
import type {
    Character, InteractionData, PromptBlock, Profile, LanguageModel,
    ChatMessage, WhisperMessage, ToolMessage, HistoryMessage, NarrationMessage, TextMessage, InteractionMessage, promptBlockType, tool
} from '../types';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';

export interface CoordinatorDependencies {
    isMultiplayerClient: boolean;
    joinProtagonist: Character | null;
    requestBorrowedModel?: () => Promise<LanguageModel | null>;
    requestPeerInference?: (peerAccountId: string, modelName: string, promptOrMessages: any, onToken: (token: string) => void, signal?: AbortSignal) => Promise<void>;
    addToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
    onMessageBroadcast?: (message: HistoryMessage) => void;
    onStateBroadcast?: (state: Partial<InteractionData>) => void;
}

const DEFAULT_REAL_TIME_INTERVAL_MS = 100;

function resolveRealTimeIntervalMs(intervalMs?: number): number {
    if (typeof intervalMs !== 'number' || !Number.isFinite(intervalMs) || intervalMs < 0) {
        return DEFAULT_REAL_TIME_INTERVAL_MS;
    }
    return intervalMs;
}

const AMBIENT_SYSTEM_PROMPT = "You are an ambient narration engine for a roleplay chat. Your ONLY job is to write a single short sentence (1-2 sentences max) describing the environment, atmosphere, or sensory details of the current moment. You must NOT write dialogue, character actions, thoughts, or advance the plot. You describe only the physical space, sounds, light, temperature, weather, and mood of the setting. Write in third person, present tense. Output ONLY the narration text with no preamble, no quotes, no markdown.";

const CHECK_UP_DECISION_EXCLUDED_BLOCKS: ReadonlySet<promptBlockType | string> = new Set([
    'Chat History',
    'Text Injection',
    'Tool Instructions',
    'Tool Message Instructions',
    'Paragraph Count Instructions',
    'Anti-Repetition Nudge',
    'Dialogue Prompt',
    'Starter Prompt',
    'Meta Think Instructions',
]);

const ACTIVE_ENGAGEMENT_SHUTTERS: ReadonlySet<VisualShutterType> = new Set([
    'eye_contact',
    'wrist_stretch',
    'looming_freeze',
    'head_nod',
    'head_shake',
    'lean_in',
    'open_palm',
    'closed_fist',
    'pointing_up',
    'thumbs_up',
    'thumbs_down',
    'peace_sign',
    'ok_sign',
    'love_you',
    'hand_wave',
    'finger_movement',
]);

const SHUTTER_SENSORY_POINTS: Record<VisualShutterType, number> = {
    eye_contact: 3.0,
    wrist_stretch: 2.5,
    looming_freeze: 2.5,
    head_nod: 2.5,
    head_shake: 2.5,
    lean_in: 2.8,
    dozing_off: 2.0,
    gaze_away: 1.8,
    open_palm: 2.8,
    closed_fist: 2.5,
    pointing_up: 2.8,
    thumbs_up: 3.0,
    thumbs_down: 3.0,
    peace_sign: 3.0,
    ok_sign: 2.8,
    love_you: 3.0,
    hand_wave: 3.2,
    finger_movement: 2.2,
};

const CHECK_UP_DECISION_TIMEOUT_MS = 5000;

function formatCharacterNameWithAliases(char: Character, timelineId?: number): string {
    const aliases = (char.aliases || []).map(a => a.trim()).filter(Boolean);
    const base = aliases.length === 0 ? char.name : `${char.name} (also known as: ${aliases.join(', ')})`;
    const norm = normalizeTimelineId(timelineId);
    return norm !== undefined ? `${base} (${timelineIdSeparator}${norm})` : base;
}

function extractBuiltMessagesText(messages: { content?: unknown }[]): string {
    return messages
        .map(m => {
            if (typeof m.content === 'string') return m.content;
            if (Array.isArray(m.content)) {
                return m.content
                    .map((part: any) => (part && typeof part === 'object' && part.type === 'text' ? String(part.text || '') : ''))
                    .filter(Boolean)
                    .join('\n');
            }
            return '';
        })
        .filter(Boolean)
        .join('\n')
        .trim();
}

function inferImageMimeType(base64Data: string): string {
    if (base64Data.startsWith('/9j/')) return 'image/jpeg';
    if (base64Data.startsWith('iVBOR')) return 'image/png';
    if (base64Data.startsWith('UklGR')) return 'image/webp';
    if (base64Data.startsWith('R0lGOD')) return 'image/gif';
    return 'image/jpeg';
}

function toDecisionImageInput(dataOrUrl: string, mimeType?: string): DecisionImageInput | null {
    if (!dataOrUrl) return null;
    if (dataOrUrl.startsWith('data:') || dataOrUrl.startsWith('http://') || dataOrUrl.startsWith('https://')) {
        return { dataUrl: dataOrUrl, ...(mimeType ? { mimeType } : {}) };
    }
    const inferredMime = mimeType || inferImageMimeType(dataOrUrl);
    return {
        dataUrl: `data:${inferredMime};base64,${dataOrUrl}`,
        mimeType: inferredMime,
    };
}

function encodeFileToDataUrl(file: File): Promise<string> {
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = () => {
            const dataUrl = reader.result as string;
            const commaIdx = dataUrl.indexOf(',');
            if (commaIdx !== -1 && file.name) {
                const header = dataUrl.slice(0, commaIdx);
                const base64Part = dataUrl.slice(commaIdx);
                if (!header.includes(';name=')) {
                    const encodedName = encodeURIComponent(file.name);
                    const base64Idx = header.indexOf(';base64');
                    const newHeader = base64Idx !== -1
                        ? `${header.slice(0, base64Idx)};name=${encodedName}${header.slice(base64Idx)}`
                        : `${header};name=${encodedName}`;
                    resolve(`${newHeader}${base64Part}`);
                    return;
                }
            }
            resolve(dataUrl);
        };
        reader.onerror = reject;
    });
}

class ChatSessionCoordinator {
    private isGenerating = false;
    private isRealTimeTurn = false;
    private currentLockEpoch = 0;
    private abortController: AbortController | null = null;
    private voiceTracker: StreamingVoiceTracker | null = null;
    private wasStopped = false;
    private isSkippingThinking = false;
    private pendingSkipText: string | null = null;
    private activeMessageId: string | null = null;
    private lastFaceMotionCheckAt = 0;
    private lastAudioEventCheckAt = 0;
    private lastVisualShutterCheckAt = 0;
    private deps!: CoordinatorDependencies;

    // Sensory accumulation, leaky trigger score thresholds, and check-up timing per (characterId, timelineId)
    private currentInteractionDataId: string | null = null;
    private sensoryScores: Record<string, number> = {};
    private lastSensoryUpdateAt: Record<string, number> = {};
    private triggerScoreThresholds: Record<string, number> = {};
    private unreciprocatedCheckUps: Record<string, number> = {};
    private lastResponseEndAt: Record<string, number> = {};
    private lastCheckUpDelayMs: Record<string, number> = {};
    private nextAllowedAutonomousCheckUpAt: Record<string, number> = {};
    private lastRealTimeSequenceEndAt = 0;

    private characterActor = new CharacterActor();
    private characterSoul = new CharacterSoul();

    public setDependencies(deps: CoordinatorDependencies) {
        this.deps = deps;
    }

    public setupPeerInference() {
        const engineInstance = getLanguageModelEngine();
        if (typeof (engineInstance as any).setPeerInferenceHandler === 'function') {
            if (this.deps.requestPeerInference) {
                (engineInstance as any).setPeerInferenceHandler(async (modelId: string, prompt: any, onToken: (token: string) => void, signal?: AbortSignal) => {
                    if (modelId.startsWith('borrowed-')) {
                        const parts = modelId.split('-');
                        const ownerAccountId = parts.at(1);
                        if (ownerAccountId && this.deps.requestPeerInference) {
                            await this.deps.requestPeerInference(ownerAccountId, modelId, prompt, onToken, signal);
                            return true;
                        }
                    }
                    return false;
                });
            } else {
                (engineInstance as any).setPeerInferenceHandler(undefined);
            }
        }
    }

    private isSessionActive(expectedSessionId?: string | null): boolean {
        if (!expectedSessionId) return true;
        return useChatStore.getState().interactionData?.id === expectedSessionId;
    }

    private abortAuxiliaryModelEngines(): void {
        getTextToSpeechModelEngine().abortAllInFlight();
        getDecisionModelEngine().abortAllInFlight();
        getImageGenerationModelEngine().abortAllInFlight();
        getVideoGenerationModelEngine().abortAllInFlight();
    }

    private acquireLock(isRealTime = false): boolean {
        if (this.isGenerating) return false;
        this.currentLockEpoch++;
        this.isGenerating = true;
        this.isRealTimeTurn = isRealTime;
        this.wasStopped = false;
        this.isSkippingThinking = false;
        this.pendingSkipText = null;
        useGenerationStore.setState({ streamingText: '', streamingCharacter: null, streamingMessageId: null });
        return true;
    }

    /**
     * Synchronously preempts any active or real-time turn, stops autonomous timers,
     * aborts in-flight TTS / Decision / Image / Video requests, discards any buffered or
     * transcribing hands-free STT audio, and resets camera/perception baselines before switching,
     * creating, deleting, branching, or cloning a chat session.
     */
    public prepareForSessionSwitch(): void {
        this.stopAutonomousMode();
        this.stopGeneration(true);
        this.clearSessionPerceptionState();
        this.abortAuxiliaryModelEngines();
        getSpeechToTextModelEngine().discardPendingUtterance();
        frontCameraEngine.clearBufferedFrames();
        visualPerceptionEngine.resetBaseline();
        audioPerceptionEngine.resetAccumulatedAudio();
    }

    /**
     * If a background real-time perception or autonomous turn is holding the lock when
     * the user manually acts, abort it and bump the epoch so stale callbacks cannot interfere.
     */
    private preemptRealTimeLockIfNeeded(): void {
        if (!this.isGenerating || !this.isRealTimeTurn) return;

        this.wasStopped = true;
        this.characterSoul.abortCurrentTurn();

        if (this.abortController) {
            this.abortController.abort();
            this.abortController = null;
        }
        if (this.voiceTracker) {
            this.voiceTracker.stopImmediate();
            this.voiceTracker = null;
        }
        this.abortAuxiliaryModelEngines();

        const state = useChatStore.getState();
        const genState = useGenerationStore.getState();
        const currentLoading = { ...(genState.loadingLocations || {}) };

        if (this.activeMessageId && state.interactionData) {
            for (const [locId, msgs] of Object.entries(state.interactionData.interactionHistories || {})) {
                if (msgs.some(m => m.id === this.activeMessageId)) {
                    delete currentLoading[locId];
                    break;
                }
            }
            const targetInfo = getMessageById(state.interactionData, this.activeMessageId);
            const targetMsg = targetInfo?.message;
            const existingMsgText = (targetMsg && hasTextContent(targetMsg)) ? targetMsg.textContent : '';
            const hasAttachedMedia = Boolean(
                targetMsg &&
                ((targetMsg as ChatMessage).files?.length || (targetMsg as ChatMessage).frontCameraImage)
            );
            const textToKeep = genState.streamingText || existingMsgText;

            if (!textToKeep.trim() && !hasAttachedMedia) {
                const cleaned = this.removeMessageById(state.interactionData, this.activeMessageId);
                useChatStore.setState({ interactionData: cleaned });
            } else if (textToKeep) {
                const updated = finalizeMessageById(state.interactionData, this.activeMessageId, true, textToKeep);
                useChatStore.setState({ interactionData: updated });
            }
        }

        useGenerationStore.setState({
            loadingLocations: Object.keys(currentLoading).length > 0 ? currentLoading : {},
            isLoading: false,
        });

        this.currentLockEpoch++;
        this.releaseLock();
    }

    private releaseLock(): void {
        this.isGenerating = false;
        this.isRealTimeTurn = false;
        this.activeMessageId = null;
        this.isSkippingThinking = false;
        this.pendingSkipText = null;
        useGenerationStore.setState({ streamingText: '', streamingCharacter: null, streamingMessageId: null });
        if (this.abortController) {
            this.abortController = null;
        }
    }

    private releaseLockIfCurrent(epoch: number): void {
        if (this.currentLockEpoch === epoch) {
            this.releaseLock();
        }
    }

    private removeMessageById(data: InteractionData, messageId: string): InteractionData {
        const cleanedHistories: Record<string, HistoryMessage[]> = {};
        let removed = false;
        for (const [locId, msgs] of Object.entries(data.interactionHistories || {})) {
            const filtered = msgs.filter(m => m.id !== messageId);
            if (filtered.length !== msgs.length) removed = true;
            cleanedHistories[locId] = filtered;
        }
        if (!removed) return data;
        const numberOfMessages = Object.values(cleanedHistories).reduce((sum, msgs) => sum + msgs.length, 0);
        return {
            ...data,
            interactionHistories: cleanedHistories,
            numberOfMessages,
        };
    }

    private buildToolContext(signal?: AbortSignal): ToolExecutionContext {
        return {
            captureFrontCameraImage: () => frontCameraEngine.captureImage(),
            addToast: this.deps.addToast,
            signal: signal ?? this.abortController?.signal,
        };
    }

    private getActivePromptBlocks(data: InteractionData): PromptBlock[] {
        const strategy = data.profile?.inputStrategy ?? defaultInputStrategy;
        return useEntitiesStore.getState().allPromptBlocks.filter(pb => strategy.includes(pb.id));
    }

    /**
     * Resolves the local human protagonist tied to this machine's camera/microphone.
     */
    private getLocalProtagonist(data: InteractionData): Character | null {
        const state = useChatStore.getState();
        const local = this.deps.isMultiplayerClient
            ? (this.deps.joinProtagonist || state.localProtagonist)
            : state.localProtagonist;
        if (local) {
            const baseId = parseCharacterTimelineKey(local.id).characterId;
            return data.participants.find(p => p.id === baseId) || local;
        }
        const fallbackId = data.protagonistIds?.at(0);
        if (!fallbackId) return null;
        const baseFallbackId = parseCharacterTimelineKey(fallbackId).characterId;
        return data.participants.find(p => p.id === baseFallbackId) || null;
    }

    /**
     * Attaches or flushes a live front camera frame into `data` for multimodal VLM turns.
     */
    private async attachLiveFrontCameraSnapshot(
        data: InteractionData,
        protagonist: Character | null,
        contextLabel: string,
    ): Promise<InteractionData> {
        if (!protagonist || !getEffectiveUseFrontCameraImage(protagonist, data.profile)) {
            return { ...data };
        }

        try {
            if (frontCameraEngine.isFrameStreamingActive()) {
                frontCameraEngine.getTurnFrames(1, 0);
                return { ...data };
            }

            const freshImageBase64 = await frontCameraEngine.captureImage();
            if (freshImageBase64 && this.isSessionActive(data.id)) {
                const protagTimelineId = getMaxCharacterTimelineId(data, protagonist.id);
                const latestMsgInfo = findLatestMessage(data, protagonist, Array.of('chat', 'whisper', 'tool'), protagTimelineId);
                if (
                    latestMsgInfo &&
                    (latestMsgInfo.message.messageType === 'chat' ||
                        latestMsgInfo.message.messageType === 'whisper' ||
                        latestMsgInfo.message.messageType === 'tool')
                ) {
                    const locMessages = data.interactionHistories[latestMsgInfo.locationId];
                    if (locMessages) {
                        const msgIdx = locMessages.findIndex(m => m.id === latestMsgInfo.message.id);
                        if (msgIdx !== -1) {
                            const updatedLocMessages = [...locMessages];
                            updatedLocMessages[msgIdx] = {
                                ...latestMsgInfo.message,
                                frontCameraImage: freshImageBase64,
                            } as ChatMessage | WhisperMessage | ToolMessage;
                            return {
                                ...data,
                                interactionHistories: {
                                    ...data.interactionHistories,
                                    [latestMsgInfo.locationId]: updatedLocMessages,
                                },
                            };
                        }
                    }
                }
            }
        } catch (e) {
            console.warn(`${contextLabel} front camera capture failed:`, e);
        }

        return { ...data };
    }

    /**
     * Synchronizes session state. If the active interaction data changes,
     * all sensory scores, thresholds, and check-up state are wiped back to baseline.
     */
    private syncSession(dataId: string): void {
        if (this.currentInteractionDataId !== dataId) {
            this.currentInteractionDataId = dataId;
            this.clearSessionPerceptionState();
        }
    }

    private clearSessionPerceptionState(): void {
        this.sensoryScores = {};
        this.lastSensoryUpdateAt = {};
        this.triggerScoreThresholds = {};
        this.unreciprocatedCheckUps = {};
        this.lastResponseEndAt = {};
        this.lastCheckUpDelayMs = {};
        this.nextAllowedAutonomousCheckUpAt = {};
        this.lastRealTimeSequenceEndAt = 0;
    }

    /**
     * Computes the effective Trigger Score Threshold at `now`.
     * Leaks excess threshold down toward baseline 1.0 as time approaches the check-up target time,
     * so sensory triggers become progressively easier closer to the check-up window and reach
     * baseline once the check-up target time has elapsed.
     */
    private getEffectiveThreshold(charKey: string, now: number): number {
        const stored = this.triggerScoreThresholds[charKey] ?? 1.0;
        if (stored <= 1.0) return 1.0;

        const lastEndAt = this.lastResponseEndAt[charKey];
        const delayMs = this.lastCheckUpDelayMs[charKey] || 0;
        if (lastEndAt === undefined || delayMs <= 0) {
            return stored;
        }

        const elapsedMs = Math.max(0, now - lastEndAt);
        const remainingRatio = Math.max(0, 1 - (elapsedMs / delayMs));
        return 1.0 + (stored - 1.0) * remainingRatio;
    }

    /**
     * Applies passive time-based leakage to accumulated sensory points so faint sensor
     * noise fades over quiet gaps instead of drip-triggering across minutes.
     */
    private getDecayedSensoryScore(charKey: string, now: number, profile?: Profile): number {
        const score = this.sensoryScores[charKey] || 0;
        if (score <= 0) return 0;

        const lastAt = this.lastSensoryUpdateAt[charKey];
        if (!lastAt || now <= lastAt) return score;

        const elapsedSec = (now - lastAt) / 1000;
        const threshold = this.getEffectiveThreshold(charKey, now);
        const baseIntervalSec = Math.max(0.001, resolveRealTimeIntervalMs(profile?.realTimeInteractionIntervalMs) / 1000);
        const tauSec = Math.max(5, baseIntervalSec * 5, threshold * 2);

        const decayed = score * Math.exp(-elapsedSec / tauSec);
        return decayed < 0.001 ? 0 : decayed;
    }

    /**
     * Evaluates the Decision Model softmax probabilities for checking up vs. waiting/giving space
     * using the profile-ordered environment state + multimodal images + last N co-located messages + character prompt.
     */
    private async computeCheckUpProbabilities(
        character: Character,
        data: InteractionData,
        signal?: AbortSignal,
        timelineId?: number,
    ): Promise<{ checkUpProb: number; waitProb: number } | undefined> {
        const dmEngine = getDecisionModelEngine();
        if (!dmEngine.isReady() || signal?.aborted || !this.isSessionActive(data.id)) return undefined;

        const hasLocations = Boolean(data.locations && data.locations.length > 0);
        const charLocId = hasLocations ? getCurrentLocationId(data, character, timelineId) : undefined;
        const coLocatedOthers = hasLocations && charLocId !== undefined
            ? getCoLocatedParticipants(data, character, timelineId)
            : data.participants.filter(p => p.id !== character.id);

        // N = total co-located participants (including this character)
        const N = coLocatedOthers.length + 1;

        const participantById = new Map<string, Character>();
        for (const p of data.participants) {
            participantById.set(p.id, p);
        }

        const localMessages = getLocalMessageHistory(
            data,
            character,
            characterExternalTextMessageTypes,
            undefined,
            timelineId,
        ) as TextMessage[];

        const lastNMessages = localMessages.slice(-N);
        const recentMessagesText = lastNMessages
            .map(m => {
                const clean = sanitizeToolSyntax(
                    sanitizeThinkingSyntax(m.textContent),
                    (m as ChatMessage).toolExecutionResults,
                    true
                ).trim();
                const fullChar = participantById.get(m.character.id) || m.character;
                return `[${formatCharacterNameWithAliases(fullChar, m.timelineId)}]: ${clean}`;
            })
            .join('\n');

        let envStateText = '';
        const seenImagePayloads = new Set<string>();
        const images: DecisionImageInput[] = [];

        try {
            const latestMsg = findLatestMessage(data, character, undefined, timelineId)?.message;
            const knownNames = latestMsg?.knownCharacterNames ?? {};
            const modelId = dmEngine.getSelectedModelId() || 'decision';

            const built = await buildPrompt(
                data,
                character,
                knownNames,
                '',
                this.getActivePromptBlocks(data),
                modelId,
                false,
                useEntitiesStore.getState().allRawInteractionDataShells,
                { excludedBlockTypes: CHECK_UP_DECISION_EXCLUDED_BLOCKS, timelineId, signal },
            );

            if (signal?.aborted || !this.isSessionActive(data.id)) return undefined;

            envStateText = extractBuiltMessagesText(built.messages);
            for (const payload of built.imagePayloads) {
                if (!payload.data || seenImagePayloads.has(payload.data)) continue;
                seenImagePayloads.add(payload.data);
                const input = toDecisionImageInput(payload.data);
                if (input) images.push(input);
            }
        } catch (e) {
            if (signal?.aborted) return undefined;
            console.warn('[ChatSessionCoordinator] Failed to build prompt context for check-up decision:', e);
        }

        if (signal?.aborted || !this.isSessionActive(data.id)) return undefined;

        for (const m of lastNMessages) {
            const files = (m as ChatMessage).files;
            if (!files || files.length === 0) continue;
            files.forEach((rawFile, idx) => {
                const parsed = parseAttachmentDataUrl(rawFile, `attachment_${idx + 1}`);
                if (!parsed || !parsed.isImage || !parsed.base64Data) return;
                if (seenImagePayloads.has(parsed.base64Data)) return;
                seenImagePayloads.add(parsed.base64Data);
                const input = toDecisionImageInput(rawFile, parsed.mimeType);
                if (input) images.push(input);
            });
        }

        const stateText = [
            envStateText,
            recentMessagesText ? `Recent Messages:\n${recentMessagesText}` : '',
        ].filter(Boolean).join('\n\n');

        if (!stateText) return undefined;

        const protagonistIdSet = new Set(data.protagonistIds || []);
        const participantMappingLines: string[] = [];
        for (const other of coLocatedOthers) {
            if (!protagonistIdSet.has(other.id)) continue;
            const fullProtagonist = participantById.get(other.id) || other;
            const protagMaxTimeline = getMaxCharacterTimelineId(data, fullProtagonist.id);
            const tag = getParticipantTag(fullProtagonist, data.participants, protagMaxTimeline);
            participantMappingLines.push(`${tag}: ${formatCharacterNameWithAliases(fullProtagonist, protagMaxTimeline)} (Protagonist)`);
        }

        const charIdentity = formatCharacterNameWithAliases(character, timelineId);
        const charTag = getParticipantTag(character, data.participants, timelineId);
        const hasSystemPromptInEnv = envStateText.includes(`${charTag} Prompt:`);
        const hasThinkPromptInEnv = Boolean(character.thinkPrompt && envStateText.includes(character.thinkPrompt));

        const characterPromptParts = [
            participantMappingLines.length > 0 ? participantMappingLines.join('\n') : '',
            `Character (${charTag}): ${charIdentity}`,
            !hasSystemPromptInEnv && character.systemPrompt ? `Character Prompt: ${character.systemPrompt}` : '',
            !hasThinkPromptInEnv && character.thinkPrompt ? `Character Thoughts: ${character.thinkPrompt}` : '',
        ].filter(Boolean);

        const instructions = `${characterPromptParts.join('\n')}\n\nBased on ${charIdentity}'s character prompt, environment, images, time, and the recent messages, is ${character.name} expecting an immediate response and eager to check up soon if the other person stays quiet, or should ${character.name} wait and give space?`;

        const timeoutCtrl = new AbortController();
        const onAbort = () => timeoutCtrl.abort();
        signal?.addEventListener('abort', onAbort, { once: true });
        const timeoutId = setTimeout(() => timeoutCtrl.abort(), CHECK_UP_DECISION_TIMEOUT_MS);

        try {
            const probabilities = await dmEngine.askChoiceProbabilities(
                stateText,
                instructions,
                {
                    check_up: `${charIdentity} expects an immediate response or wants to follow up soon`,
                    wait: `${charIdentity} waits patiently and gives space before checking up`,
                },
                {
                    ...(images.length > 0 ? { images } : {}),
                    signal: timeoutCtrl.signal,
                    metadata: {
                        numberOfMessages: lastNMessages.length,
                        numberOfImages: images.length,
                    },
                },
            );

            if (probabilities && this.isSessionActive(data.id)) {
                const checkUpProb = probabilities.check_up;
                const waitProb = probabilities.wait;
                if (
                    typeof checkUpProb === 'number' &&
                    typeof waitProb === 'number' &&
                    checkUpProb > 0 &&
                    waitProb > 0
                ) {
                    return { checkUpProb, waitProb };
                }
            }
        } catch (e) {
            if (!signal?.aborted && !timeoutCtrl.signal.aborted) {
                console.warn('[ChatSessionCoordinator] Decision model check-up pacing evaluation failed:', e);
            }
        } finally {
            clearTimeout(timeoutId);
            signal?.removeEventListener('abort', onAbort);
        }

        return undefined;
    }

    /**
     * Generates up to M speculative Markov continuations in parallel and uses the Decision Model
     * (with N co-located messages of context) to pick the best continuation or reject all of them
     * so the LLM continues generating. When no Decision Model is active, falls back to single-path Markov.
     */
    public async evaluateSpeculativeMarkovDraft(
        character: Character,
        data: InteractionData,
        currentText: string,
        outputCost: number,
        cacheMissCost: number,
        temperature: number,
        minimumTokensThreshold: number,
        signal?: AbortSignal,
        timelineId?: number,
    ): Promise<string | null> {
        if (signal?.aborted || !this.isSessionActive(data.id)) return null;

        const dmEngine = getDecisionModelEngine();
        const isDmReady = dmEngine.isReady();

        // Reserve 1 choice slot for explicit rejection ("reject") when Decision Model is active
        const maxChoices = isDmReady ? Math.max(2, dmEngine.getMaxChoiceOptions()) : 1;
        const maxCandidateCount = isDmReady ? Math.max(1, maxChoices - 1) : 1;

        const rawCandidates = await speculativeMarkovEngine.predictMultiple(
            currentText,
            outputCost,
            cacheMissCost,
            temperature,
            character.id,
            data.id,
            maxCandidateCount,
        );

        const viableCandidates = rawCandidates.filter(c => {
            const estimatedTokens = c.trim().split(/\s+/).filter(Boolean).length;
            return estimatedTokens >= minimumTokensThreshold;
        });

        if (viableCandidates.length === 0 || signal?.aborted || !this.isSessionActive(data.id)) return null;

        // If no Decision Model is enabled/ready, use the primary speculative prediction directly
        if (!isDmReady) {
            return viableCandidates.at(0) ?? null;
        }

        const hasLocations = Boolean(data.locations && data.locations.length > 0);
        const charLocId = hasLocations ? getCurrentLocationId(data, character, timelineId) : undefined;
        const coLocatedOthers = hasLocations && charLocId !== undefined
            ? getCoLocatedParticipants(data, character, timelineId)
            : data.participants.filter(p => p.id !== character.id);

        // N = total co-located participants (including this character)
        const N = coLocatedOthers.length + 1;

        const participantById = new Map<string, Character>();
        for (const p of data.participants) {
            participantById.set(p.id, p);
        }

        const localMessages = getLocalMessageHistory(
            data,
            character,
            characterExternalTextMessageTypes,
            undefined,
            timelineId,
        ) as TextMessage[];

        const lastNMessages = localMessages.slice(-N);
        const recentMessagesText = lastNMessages
            .map(m => {
                const clean = sanitizeToolSyntax(
                    sanitizeThinkingSyntax(m.textContent),
                    (m as ChatMessage).toolExecutionResults,
                    true
                ).trim();
                const fullChar = participantById.get(m.character.id) || m.character;
                return `[${formatCharacterNameWithAliases(fullChar, m.timelineId)}]: ${clean}`;
            })
            .join('\n');

        let envStateText = '';
        const seenImagePayloads = new Set<string>();
        const images: DecisionImageInput[] = [];

        try {
            const latestMsg = findLatestMessage(data, character, undefined, timelineId)?.message;
            const knownNames = latestMsg?.knownCharacterNames ?? {};
            const modelId = dmEngine.getSelectedModelId() || 'decision';

            const built = await buildPrompt(
                data,
                character,
                knownNames,
                '',
                this.getActivePromptBlocks(data),
                modelId,
                false,
                useEntitiesStore.getState().allRawInteractionDataShells,
                { excludedBlockTypes: CHECK_UP_DECISION_EXCLUDED_BLOCKS, timelineId, signal },
            );

            if (signal?.aborted || !this.isSessionActive(data.id)) return null;

            envStateText = extractBuiltMessagesText(built.messages);
            for (const payload of built.imagePayloads) {
                if (!payload.data || seenImagePayloads.has(payload.data)) continue;
                seenImagePayloads.add(payload.data);
                const input = toDecisionImageInput(payload.data);
                if (input) images.push(input);
            }
        } catch (e) {
            if (signal?.aborted) return null;
            console.warn('[ChatSessionCoordinator] Failed to build prompt context for speculative Markov decision:', e);
        }

        if (signal?.aborted || !this.isSessionActive(data.id)) return null;

        for (const m of lastNMessages) {
            const files = (m as ChatMessage).files;
            if (!files || files.length === 0) continue;
            files.forEach((rawFile, idx) => {
                const parsed = parseAttachmentDataUrl(rawFile, `attachment_${idx + 1}`);
                if (!parsed || !parsed.isImage || !parsed.base64Data) return;
                if (seenImagePayloads.has(parsed.base64Data)) return;
                seenImagePayloads.add(parsed.base64Data);
                const input = toDecisionImageInput(rawFile, parsed.mimeType);
                if (input) images.push(input);
            });
        }

        const candidatePrefix = 'candidate_';
        const candidateBlockLines = viableCandidates.map(
            (cand, idx) => `[${candidatePrefix}${idx}]: ${currentText}${cand}`
        );

        const stateText = [
            envStateText,
            recentMessagesText ? `Recent Messages:\n${recentMessagesText}` : '',
            `Current Partial Reply by ${character.name}:\n${currentText}`,
            `Speculative Continuation Candidates:\n${candidateBlockLines.join('\n\n')}`,
        ].filter(Boolean).join('\n\n');

        const protagonistIdSet = new Set(data.protagonistIds || []);
        const participantMappingLines: string[] = [];
        for (const other of coLocatedOthers) {
            if (!protagonistIdSet.has(other.id)) continue;
            const fullProtagonist = participantById.get(other.id) || other;
            const protagMaxTimeline = getMaxCharacterTimelineId(data, fullProtagonist.id);
            const tag = getParticipantTag(fullProtagonist, data.participants, protagMaxTimeline);
            participantMappingLines.push(`${tag}: ${formatCharacterNameWithAliases(fullProtagonist, protagMaxTimeline)} (Protagonist)`);
        }

        const charIdentity = formatCharacterNameWithAliases(character, timelineId);
        const charTag = getParticipantTag(character, data.participants, timelineId);
        const hasSystemPromptInEnv = envStateText.includes(`${charTag} Prompt:`);
        const hasThinkPromptInEnv = Boolean(character.thinkPrompt && envStateText.includes(character.thinkPrompt));

        const characterPromptParts = [
            participantMappingLines.length > 0 ? participantMappingLines.join('\n') : '',
            `Character (${charTag}): ${charIdentity}`,
            !hasSystemPromptInEnv && character.systemPrompt ? `Character Prompt: ${character.systemPrompt}` : '',
            !hasThinkPromptInEnv && character.thinkPrompt ? `Character Thoughts: ${character.thinkPrompt}` : '',
        ].filter(Boolean);

        const instructions = `${characterPromptParts.join('\n')}\n\nEvaluate the speculative continuation candidates for ${charIdentity}'s current reply given the recent messages, character prompt, and environment. Select the candidate that naturally, coherently, and accurately continues ${character.name}'s response in-character, or select "reject" if none of the candidates fit well so the language model can generate the continuation instead.`;

        const criteria: Record<string, string> = {};
        viableCandidates.forEach((cand, idx) => {
            const key = `${candidatePrefix}${idx}`;
            criteria[key] = `Accept speculative continuation #${idx + 1}: "${cand.slice(0, 140)}"`;
        });
        criteria.reject = `Reject all speculative Markov candidates and let the language model generate the response`;

        const timeoutCtrl = new AbortController();
        const onAbort = () => timeoutCtrl.abort();
        signal?.addEventListener('abort', onAbort, { once: true });
        const timeoutId = setTimeout(() => timeoutCtrl.abort(), CHECK_UP_DECISION_TIMEOUT_MS);

        try {
            const ans = await dmEngine.askChoice(
                stateText,
                instructions,
                criteria,
                {
                    ...(images.length > 0 ? { images } : {}),
                    signal: timeoutCtrl.signal,
                    metadata: {
                        numberOfMessages: lastNMessages.length,
                        numberOfImages: images.length,
                    },
                },
            );

            if (!this.isSessionActive(data.id)) return null;

            if (!ans || ans.choice === 'reject') {
                if (ans?.choice === 'reject') {
                    speculativeMarkovEngine.penalizeRejectedCandidates(
                        currentText,
                        viableCandidates,
                        character.id,
                        data.id,
                    );
                }
                return null;
            }

            if (ans.choice.startsWith(candidatePrefix)) {
                const chosenIdx = Number.parseInt(ans.choice.slice(candidatePrefix.length), 10);
                if (!Number.isNaN(chosenIdx) && viableCandidates[chosenIdx]) {
                    return viableCandidates[chosenIdx];
                }
            }
        } catch (e) {
            if (!signal?.aborted && !timeoutCtrl.signal.aborted) {
                console.warn('[ChatSessionCoordinator] Decision model speculative Markov evaluation failed:', e);
            }
        } finally {
            clearTimeout(timeoutId);
            signal?.removeEventListener('abort', onAbort);
        }

        return null;
    }

    /**
     * Updates both the new real-time Trigger Score Threshold and autonomous check-up spacing
     * based on the check-up parts of the response that just finished.
     */
    private async recordCheckUpState(
        character: Character,
        data: InteractionData,
        responseText: string,
        turnStartedAt: number,
        turnEndedAt: number,
        signal?: AbortSignal,
        timelineId?: number,
    ): Promise<void> {
        if (!this.isSessionActive(data.id)) return;
        this.syncSession(data.id);

        const charKey = getCharacterTimelineKey(character.id, timelineId);
        const profile = data.profile;
        const k = (this.unreciprocatedCheckUps[charKey] || 0) + 1;
        this.unreciprocatedCheckUps[charKey] = k;

        const baseFloorMs = Math.max(1, resolveRealTimeIntervalMs(profile?.realTimeInteractionIntervalMs));
        const turnDurationMs = Math.max(0, turnEndedAt - turnStartedAt);

        const paragraphs = countParagraphs(responseText);
        const chatCost = computeChatStaminaConsumptionCost(character, data, paragraphs, timelineId);
        const maxChat = getEffectiveMaximumChatStamina(character, profile);
        const baseChatRate = getEffectiveChatStaminaRegenerationRate(character, profile);
        const currentLocation = getCurrentLocation(data, character, timelineId);
        const chatMultiplier = currentLocation?.chatStaminaRegenerationRateMultiplier ?? 1;
        const effectiveChatRate = baseChatRate * chatMultiplier;

        const staminaRecoveryMs = (maxChat > 0 && maxChat !== Number.POSITIVE_INFINITY && effectiveChatRate > 0)
            ? (chatCost / effectiveChatRate) * 1000
            : 0;

        const currentResponseAnchorMs = Math.max(baseFloorMs, turnDurationMs, staminaRecoveryMs);
        const responseTimingRatio = currentResponseAnchorMs / baseFloorMs;
        const responseWeight = Math.log1p(responseTimingRatio);

        // Read un-leaked threshold excess and delay carryover BEFORE overwriting timestamps
        const carriedExcess = Math.max(0, this.getEffectiveThreshold(charKey, turnStartedAt) - 1.0);

        const prevEndAt = this.lastResponseEndAt[charKey];
        const prevDelayMs = this.lastCheckUpDelayMs[charKey] || 0;
        let carriedDelayMs = 0;
        if (prevEndAt !== undefined && prevDelayMs > 0) {
            const elapsedSincePrevEndMs = Math.max(0, turnStartedAt - prevEndAt);
            const extraQuietMs = Math.max(0, elapsedSincePrevEndMs - prevDelayMs);
            carriedDelayMs = prevDelayMs / (1 + (extraQuietMs / prevDelayMs));
        }

        const initiative = Math.max(0.1, getEffectiveInitiativeWeight(character, profile));
        const baseImpatience = Math.max(0, getEffectiveChatImpatienceSensitivity(character, profile));
        const dmPacing = await this.computeCheckUpProbabilities(character, data, signal, timelineId);
        if (signal?.aborted || !this.isSessionActive(data.id)) return;

        const dmImpatienceMultiplier = dmPacing ? (dmPacing.checkUpProb / dmPacing.waitProb) : 1;
        const impatience = baseImpatience * dmImpatienceMultiplier;

        // Neutral 1.0 at impatience = 1; unbounded safe for [0, Infinity)
        const impatienceScale = (1 + Math.log1p(1)) / (1 + Math.log1p(impatience));

        // 1. Reset accumulated sensory points and compute new leaky Trigger Score Threshold
        const newThresholdExcess = ((carriedExcess + responseWeight * k) / initiative) * impatienceScale;
        this.triggerScoreThresholds[charKey] = 1.0 + newThresholdExcess;
        this.sensoryScores[charKey] = 0;
        this.lastSensoryUpdateAt[charKey] = turnEndedAt;

        // 2. Update check-up target window (used both for threshold leak timescale and CharacterSoul)
        const humanJitter = 0.85 + Math.random() * 0.3;
        const nextDelayMs = ((carriedDelayMs + currentResponseAnchorMs * (1 + k)) / initiative) * impatienceScale * humanJitter;

        this.lastResponseEndAt[charKey] = turnEndedAt;
        this.lastCheckUpDelayMs[charKey] = nextDelayMs;
        this.nextAllowedAutonomousCheckUpAt[charKey] = turnEndedAt + nextDelayMs;
    }

    /**
     * Returns keys of AI character instances currently co-located with any protagonist whose
     * autonomous check-up delay has not yet elapsed. Off-screen AIs remain unblocked so they can roam.
     */
    private getCheckUpBlockedIds(data: InteractionData): Set<string> {
        this.syncSession(data.id);
        const now = Date.now();
        const blocked = new Set<string>();
        const hasLocations = Boolean(data.locations && data.locations.length > 0);
        const allInstances = getCharacterTimelineInstances(data);

        const protagonistLocIds = new Set<string>();
        if (hasLocations) {
            for (const inst of allInstances) {
                if (!inst.isProtagonistInstance) continue;
                const locId = getCurrentLocationId(data, inst.character, inst.timelineId);
                if (locId !== undefined) protagonistLocIds.add(locId);
            }
        }

        for (const inst of allInstances) {
            if (inst.isProtagonistInstance) continue;
            const instKey = getCharacterTimelineKey(inst.character.id, inst.timelineId);

            if (hasLocations && protagonistLocIds.size > 0) {
                const charLocId = getCurrentLocationId(data, inst.character, inst.timelineId);
                if (charLocId === undefined || !protagonistLocIds.has(charLocId)) {
                    continue;
                }
            }

            const allowedAt = this.nextAllowedAutonomousCheckUpAt[instKey] ?? this.nextAllowedAutonomousCheckUpAt[inst.character.id] ?? 0;
            if (now < allowedAt) {
                blocked.add(instKey);
            }
        }

        return blocked;
    }

    /**
     * Returns milliseconds until the earliest co-located AI autonomous check-up window opens (0 if none blocked).
     */
    private getSoonestCheckUpDelayMs(data: InteractionData): number {
        const now = Date.now();
        const blocked = this.getCheckUpBlockedIds(data);
        if (blocked.size === 0) return 0;

        let soonest = Number.POSITIVE_INFINITY;
        for (const charKey of blocked) {
            const remaining = Math.max(0, (this.nextAllowedAutonomousCheckUpAt[charKey] || 0) - now);
            if (remaining < soonest) {
                soonest = remaining;
            }
        }
        return soonest === Number.POSITIVE_INFINITY ? 0 : soonest;
    }

    /**
     * Resets check-up escalation and thresholds for AI characters co-located with `protagonist`.
     * When `clearCooldown` is false (camera/visual engagement), keeps `lastRealTimeSequenceEndAt` intact.
     */
    private resetCoLocatedCheckUpState(
        protagonist: Character,
        data: InteractionData,
        clearCooldown: boolean,
    ): void {
        this.syncSession(data.id);

        const hasLocations = Boolean(data.locations && data.locations.length > 0);
        if (!hasLocations) {
            const prevRealTimeEnd = this.lastRealTimeSequenceEndAt;
            this.clearSessionPerceptionState();
            if (!clearCooldown) {
                this.lastRealTimeSequenceEndAt = prevRealTimeEnd;
            }
            return;
        }

        const now = Date.now();
        const protagTimeline = getMaxCharacterTimelineId(data, protagonist.id);
        const protagLocId = getCurrentLocationId(data, protagonist, protagTimeline);
        const allInstances = getCharacterTimelineInstances(data);

        for (const inst of allInstances) {
            if (inst.isProtagonistInstance) continue;
            const instLocId = getCurrentLocationId(data, inst.character, inst.timelineId);
            if (protagLocId !== undefined && instLocId === protagLocId) {
                const instKey = getCharacterTimelineKey(inst.character.id, inst.timelineId);
                this.sensoryScores[instKey] = 0;
                this.lastSensoryUpdateAt[instKey] = now;
                this.triggerScoreThresholds[instKey] = 1.0;
                this.unreciprocatedCheckUps[instKey] = 0;
                this.lastCheckUpDelayMs[instKey] = 0;
                this.nextAllowedAutonomousCheckUpAt[instKey] = 0;
                delete this.lastResponseEndAt[instKey];
            }
        }

        if (clearCooldown) {
            this.lastRealTimeSequenceEndAt = 0;
        }
    }

    /**
     * Location-scoped reset: resets sensory score, trigger threshold, and check-up state
     * ONLY for AI characters co-located with the protagonist who sent the message.
     */
    public onProtagonistMessageSent(protagonist: Character, data: InteractionData): void {
        this.resetCoLocatedCheckUpState(protagonist, data, true);
    }

    /**
     * Accumulates visual and auditory sensory points toward the character's leaky triggerScoreThreshold.
     * Once score >= effectiveThreshold, resets accumulated sensory points to 0 and triggers a turn
     * (which will then generate the new triggerScoreThreshold from the turn's check-up parts).
     */
    private evaluateSensoryEvent(
        character: Character,
        sensoryPoints: number,
        currentData: InteractionData,
        timelineId?: number,
    ): boolean {
        this.syncSession(currentData.id);
        const now = Date.now();
        const charKey = getCharacterTimelineKey(character.id, timelineId);

        // 1. Leak prior points over elapsed quiet time, then add new sensory points
        const decayedScore = this.getDecayedSensoryScore(charKey, now, currentData.profile);
        const updatedScore = decayedScore + Math.max(0, sensoryPoints);
        this.sensoryScores[charKey] = updatedScore;
        this.lastSensoryUpdateAt[charKey] = now;

        // 2. Leaky threshold drops smoothly toward 1.0 as elapsed time nears check-up target time
        const threshold = this.getEffectiveThreshold(charKey, now);

        // 3. Threshold crossed -> Reset accumulated score to 0 and trigger turn
        if (updatedScore >= threshold) {
            this.sensoryScores[charKey] = 0;
            return true;
        }

        // 4. Below threshold -> Impatience-based sampling gently erodes remaining threshold excess
        if (threshold > 1.0) {
            const k = this.unreciprocatedCheckUps[charKey] || 0;
            const impatience = Math.max(0, getEffectiveChatImpatienceSensitivity(character, currentData.profile));
            if (impatience > 0) {
                const dynamicImpatience = (k + updatedScore) * impatience;
                const erodeProbability = dynamicImpatience / (1 + dynamicImpatience);
                if (Math.random() < erodeProbability) {
                    const storedExcess = Math.max(0, (this.triggerScoreThresholds[charKey] ?? 1.0) - 1.0);
                    const nextStored = 1.0 + storedExcess * 0.5;
                    this.triggerScoreThresholds[charKey] = nextStored < 1.05 ? 1.0 : nextStored;
                }
            }
        }

        return false;
    }

    /**
     * Weighted random sampling across co-located AI candidates based on their sensory sensitivity
     * scaled by their live chatStaminaRatio, gated only by a short post-sequence anti-bleed guard
     * so strong cues can still overcome an elevated triggerScoreThreshold anytime.
     */
    private sampleRealTimeObserver(
        currentData: InteractionData,
        modality: 'visual' | 'audio'
    ): { character: Character; timelineId: number | undefined; sensitivity: number } | null {
        this.syncSession(currentData.id);
        const now = Date.now();
        const baseFloorMs = resolveRealTimeIntervalMs(currentData.profile?.realTimeInteractionIntervalMs);
        if (now - this.lastRealTimeSequenceEndAt < baseFloorMs) {
            return null;
        }

        const hasLocations = Boolean(currentData.locations && currentData.locations.length > 0);
        const localProtagonist = this.getLocalProtagonist(currentData);
        const protagMaxTimeline = localProtagonist
            ? getMaxCharacterTimelineId(currentData, localProtagonist.id)
            : undefined;
        const protagLocId = (hasLocations && localProtagonist)
            ? getCurrentLocationId(currentData, localProtagonist, protagMaxTimeline)
            : undefined;

        const allInstances = getCharacterTimelineInstances(currentData);
        const aiCandidates = allInstances.filter(inst => {
            if (inst.isProtagonistInstance) return false;
            if (hasLocations && protagLocId !== undefined) {
                return getCurrentLocationId(currentData, inst.character, inst.timelineId) === protagLocId;
            }
            return true;
        });

        const pool: { item: { character: Character; timelineId: number | undefined; sensitivity: number }; weight: number }[] = [];

        for (const inst of aiCandidates) {
            const chatStaminaRatio = getLiveChatStaminaRatio(inst.character, currentData, inst.timelineId);
            if (chatStaminaRatio <= 0) continue;

            const baseSensitivity = modality === 'visual'
                ? getEffectiveVisualSensitivity(inst.character, currentData.profile)
                : getEffectiveAudioSensitivity(inst.character, currentData.profile);

            const sensitivity = baseSensitivity * chatStaminaRatio;

            if (sensitivity > 0) {
                pool.push({
                    item: { character: inst.character, timelineId: inst.timelineId, sensitivity },
                    weight: sensitivity,
                });
            }
        }

        return weightedSample(pool);
    }

    /**
     * Processes both standard pending tool actions and time-travel pending actions
     * (`past_time_travel` branch-and-rewind + `future_time_travel` multi-turn fast-forward).
     */
    private async applyAllPendingToolActions(
        data: InteractionData,
        signal?: AbortSignal,
        expectedEpoch?: number,
    ): Promise<{ updatedData: InteractionData; branchedToNewSession: boolean }> {
        const expectedSessionId = data.id;
        const isSuperseded = () =>
            Boolean(signal?.aborted) ||
            this.wasStopped ||
            (expectedEpoch !== undefined && this.currentLockEpoch !== expectedEpoch) ||
            !this.isSessionActive(expectedSessionId);

        if (isSuperseded()) {
            return { updatedData: data, branchedToNewSession: false };
        }

        // 1. Standard non-time-travel pending tool actions
        const preToolData = data;
        let currentData = processPendingToolActions(data, { onToast: this.deps?.addToast });
        broadcastToolStateChanges(preToolData, currentData, this.deps?.onStateBroadcast);

        // 2. Time-travel pending actions (past_time_travel / future_time_travel)
        const timeTravelOutcome = await processTimeTravelPendingActions(currentData, {
            onToast: this.deps?.addToast,
        });
        currentData = timeTravelOutcome.interactionData;

        if (
            timeTravelOutcome.branchedToNewSession &&
            !signal?.aborted &&
            !this.wasStopped &&
            (expectedEpoch === undefined || this.currentLockEpoch === expectedEpoch)
        ) {
            useChatStore.setState({ interactionData: currentData });
            saveRawInteractionData(currentData).catch(console.warn);
            this.deps?.onStateBroadcast?.({});
        }

        // 3. If future_time_travel was invoked, run `turns` sequences while the traveler is absent (`isPresent: false`),
        //    then converge them back into the future!
        if (timeTravelOutcome.futureTimeTravelRequests.length > 0 && !isSuperseded()) {
            useChatStore.setState({ interactionData: currentData });
            saveRawInteractionData(currentData).catch(console.warn);

            for (const req of timeTravelOutcome.futureTimeTravelRequests) {
                for (let step = 0; step < req.turns; step++) {
                    if (isSuperseded()) break;
                    currentData = await this.runSequence(currentData, undefined, {
                        skipAmbientNarration: true,
                        lockEpoch: expectedEpoch,
                    });
                }
                if (isSuperseded()) break;

                currentData = completeFutureTimeTravelArrival(currentData, req, {
                    onToast: this.deps?.addToast,
                });

                if (!isSuperseded()) {
                    useChatStore.setState({ interactionData: currentData });
                    saveRawInteractionData(currentData).catch(console.warn);
                    this.deps?.onStateBroadcast?.({});
                }
            }
        }

        return {
            updatedData: currentData,
            branchedToNewSession: timeTravelOutcome.branchedToNewSession,
        };
    }

    public resetAutonomousPacing(): void {
        const state = useChatStore.getState();
        if (state.interactionData?.profile?.autonomousMode && !this.deps?.isMultiplayerClient) {
            this.stopAutonomousMode();
            this.startAutonomousMode();
        }
    }

    public startAutonomousMode(): void {
        if (this.deps?.isMultiplayerClient) {
            this.stopAutonomousMode();
            return;
        }

        let activeAutonomousLockEpoch: number | null = null;
        let activeAutonomousSessionId: string | null = null;

        const executor = async (d: InteractionData, c: Character, signal: AbortSignal, timelineId?: number) => {
            if (
                signal.aborted ||
                activeAutonomousLockEpoch === null ||
                this.currentLockEpoch !== activeAutonomousLockEpoch ||
                !this.isSessionActive(d.id)
            ) {
                return null;
            }

            const expectedEpoch = activeAutonomousLockEpoch;
            const expectedSessionId = d.id;
            useGenerationStore.setState({ streamingCharacter: c, streamingText: '', streamingMessageId: null });

            let turnData = d;
            const protagonist = this.getLocalProtagonist(turnData);
            if (protagonist && getEffectiveUseFrontCameraImage(protagonist, turnData.profile) && !frontCameraEngine.isFrameStreamingActive()) {
                try {
                    const freshImageBase64 = await frontCameraEngine.captureImage();
                    if (signal.aborted || this.currentLockEpoch !== expectedEpoch || !this.isSessionActive(expectedSessionId)) {
                        return null;
                    }
                    if (freshImageBase64) {
                        const protagTimelineId = getMaxCharacterTimelineId(turnData, protagonist.id);
                        const latestMsgInfo = findLatestMessage(turnData, protagonist, Array.of('chat', 'whisper', 'tool'), protagTimelineId);
                        if (
                            latestMsgInfo &&
                            (latestMsgInfo.message.messageType === 'chat' ||
                                latestMsgInfo.message.messageType === 'whisper' ||
                                latestMsgInfo.message.messageType === 'tool')
                        ) {
                            const locMessages = turnData.interactionHistories[latestMsgInfo.locationId];
                            if (locMessages) {
                                const msgIdx = locMessages.findIndex(m => m.id === latestMsgInfo.message.id);
                                if (msgIdx !== -1) {
                                    const updatedLocMessages = [...locMessages];
                                    updatedLocMessages[msgIdx] = {
                                        ...latestMsgInfo.message,
                                        frontCameraImage: freshImageBase64,
                                    } as ChatMessage | WhisperMessage | ToolMessage;
                                    turnData = {
                                        ...turnData,
                                        interactionHistories: {
                                            ...turnData.interactionHistories,
                                            [latestMsgInfo.locationId]: updatedLocMessages,
                                        },
                                    };
                                }
                            }
                        }
                    }
                } catch (e) {
                    console.warn('Autonomous front camera capture failed:', e);
                }
            }

            if (signal.aborted || this.currentLockEpoch !== expectedEpoch || !this.isSessionActive(expectedSessionId)) {
                return null;
            }

            let updatedData = await this.runSingleTurn(turnData, c, undefined, '', signal, expectedEpoch, timelineId);
            if (signal.aborted || this.currentLockEpoch !== expectedEpoch || this.wasStopped || !this.isSessionActive(expectedSessionId)) {
                return null;
            }

            const applied = await this.applyAllPendingToolActions(updatedData, signal, expectedEpoch);
            updatedData = applied.updatedData;

            visualPerceptionEngine.resetAccumulatedMotion();
            audioPerceptionEngine.resetAccumulatedAudio();

            return { interactionData: updatedData, isCompleted: true };
        };

        const checkCanAct = (): boolean => {
            if (this.isGenerating) return false;
            const state = useChatStore.getState();
            const hasActiveModel = Boolean(state.selectedLanguageModel || state.activeLanguageModelStrategy);
            return hasActiveModel && Boolean(state.interactionData?.profile?.autonomousMode);
        };

        const getData = (): InteractionData | null => useChatStore.getState().interactionData;

        const setData = (data: InteractionData): void => {
            if (
                activeAutonomousLockEpoch === null ||
                this.currentLockEpoch !== activeAutonomousLockEpoch ||
                (activeAutonomousSessionId && data.id !== activeAutonomousSessionId) ||
                !this.isSessionActive(data.id)
            ) {
                return;
            }
            useChatStore.setState({ interactionData: data });
            saveRawInteractionData(data).catch(console.warn);
            this.deps?.onStateBroadcast?.({});
        };

        const onSpeakerChange = (char: Character | null): void => {
            if (activeAutonomousLockEpoch === null || this.currentLockEpoch !== activeAutonomousLockEpoch) return;
            useGenerationStore.setState({ streamingCharacter: char, streamingText: '', streamingMessageId: null });
        };

        this.characterSoul.start(
            executor,
            checkCanAct,
            getData,
            setData,
            onSpeakerChange,
            () => {
                if (!this.acquireLock(true)) return false;
                activeAutonomousLockEpoch = this.currentLockEpoch;
                activeAutonomousSessionId = useChatStore.getState().interactionData?.id ?? null;
                return true;
            },
            () => {
                if (activeAutonomousLockEpoch !== null) {
                    const epochToRelease = activeAutonomousLockEpoch;
                    activeAutonomousLockEpoch = null;
                    activeAutonomousSessionId = null;
                    this.releaseLockIfCurrent(epochToRelease);
                }
            },
            (data: InteractionData) => this.getCheckUpBlockedIds(data),
            (data: InteractionData) => this.getSoonestCheckUpDelayMs(data),
            (data: InteractionData) => this.getActivePromptBlocks(data),
            () => useEntitiesStore.getState().allRawInteractionDataShells,
        );
    }

    public stopAutonomousMode(): void {
        this.characterSoul.stop();
    }

    private async runSingleTurn(
        currentData: InteractionData,
        character: Character,
        resumingMessageId?: string,
        existingText: string = '',
        externalSignal?: AbortSignal,
        expectedEpoch?: number,
        timelineId?: number,
    ): Promise<InteractionData> {
        let activeData = currentData;
        const expectedSessionId = currentData.id;
        const ownerEpoch = expectedEpoch ?? this.currentLockEpoch;
        const isSuperseded = () =>
            this.currentLockEpoch !== ownerEpoch ||
            this.wasStopped ||
            Boolean(externalSignal?.aborted) ||
            !this.isSessionActive(expectedSessionId);

        if (isSuperseded()) return activeData;

        const turnStartedAt = Date.now();
        let turnProducedResponse = false;

        const profile = activeData.profile;
        const promptBlocks = this.getActivePromptBlocks(activeData);
        let currentExistingText = existingText;
        let autoResumeCount = 0;
        const narratorBehaviour = profile?.textGenerationBehaviourOnNarration ?? 'wait';

        const charLocationId = getCurrentLocationId(activeData, character, timelineId) || 'global';
        const protagonist = this.getLocalProtagonist(activeData);
        const protagonistTimelineId = protagonist ? getMaxCharacterTimelineId(activeData, protagonist.id) : undefined;
        const protagonistLocationId = protagonist ? (getCurrentLocationId(activeData, protagonist, protagonistTimelineId) || 'global') : 'global';
        const isBackground = charLocationId !== protagonistLocationId;

        const createdPlaceholderId = !resumingMessageId ? (() => {
            const aiMessage = createMessage(character, {
                textContent: currentExistingText,
                timelineId,
                interactionData: activeData,
            }) as ChatMessage;
            activeData = addMessageToInteractionData(activeData, aiMessage, charLocationId);
            resumingMessageId = aiMessage.id;
            this.activeMessageId = aiMessage.id;
            const currentLoading = useGenerationStore.getState().loadingLocations || {};
            useGenerationStore.setState({
                loadingLocations: { ...currentLoading, [charLocationId]: true },
                isLoading: isBackground ? useGenerationStore.getState().isLoading : true,
                streamingCharacter: character,
                streamingText: currentExistingText,
                streamingMessageId: this.activeMessageId
            });
            if (this.isSessionActive(expectedSessionId)) {
                useChatStore.setState({ interactionData: activeData });
                saveRawInteractionData(activeData).catch(console.warn);
            }
            return aiMessage.id;
        })() : null;

        if (!createdPlaceholderId) {
            this.activeMessageId = resumingMessageId ?? null;
            const currentLoading = useGenerationStore.getState().loadingLocations || {};
            useGenerationStore.setState({
                loadingLocations: { ...currentLoading, [charLocationId]: true },
                isLoading: isBackground ? useGenerationStore.getState().isLoading : true,
                streamingCharacter: character,
                streamingText: currentExistingText,
                streamingMessageId: this.activeMessageId
            });
        }

        let activeExternalAbortCleanup: (() => void) | null = null;
        let isSpeculatingMarkov = false;
        let pendingSpeculativeText: string | null = null;
        let lastTokenTimestamp = 0;
        let lastShadowSampleText = '';
        let lastSpeculatedTriggerText = '';
        const shadowMarkovSamples: { prefix: string; predictions: string[] }[] = [];

        try {
            if (profile?.enableCharacterExpression) {
                sentimentEngine.initialize().catch(() => {});
            } else {
                sentimentEngine.unload();
            }

            let borrowedModel: LanguageModel | null = null;
            if (this.deps.requestBorrowedModel) {
                try {
                    borrowedModel = await this.deps.requestBorrowedModel();
                } catch (e) {
                    console.warn('Failed to borrow model from peer:', e);
                }
            }
            if (isSuperseded()) return activeData;

            const charHistory = getLocalMessageHistory(
                activeData,
                character,
                characterExternalTextMessageTypes,
                undefined,
                timelineId,
            ) as TextMessage[];
            speculativeMarkovEngine.syncMessages(
                charHistory.map(m => ({ textContent: m.textContent, lastUpdatedTimestamp: m.lastUpdatedTimestamp })),
                character.id, activeData.id
            );

            if (this.voiceTracker && narratorBehaviour !== 'continue') {
                this.voiceTracker.stopImmediate();
                this.voiceTracker = null;
            }
            const isVoiceEnabledInProfile = profile?.narrateTexts ? Object.values(profile.narrateTexts).some(v => v === true) : false;
            const shouldDeferTtsForScene = sceneEngine.getIsEnabled() && hasAnySceneGenerationCapability();

            if (isVoiceEnabledInProfile && !shouldDeferTtsForScene) {
                this.voiceTracker = new StreamingVoiceTracker(character, useEntitiesStore.getState().allCharacters);
                if (currentExistingText) this.voiceTracker.seed(currentExistingText);
                await this.voiceTracker.start().catch(() => {});
            } else {
                this.voiceTracker = null;
            }

            while (true) {
                if (isSuperseded()) break;

                activeExternalAbortCleanup?.();
                activeExternalAbortCleanup = null;

                const turnAbortCtrl = new AbortController();
                this.abortController = turnAbortCtrl;

                if (externalSignal) {
                    const onExternalAbort = () => turnAbortCtrl.abort();
                    if (externalSignal.aborted) {
                        turnAbortCtrl.abort();
                    } else {
                        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
                        activeExternalAbortCleanup = () => externalSignal.removeEventListener('abort', onExternalAbort);
                    }
                }

                if (isSuperseded() || turnAbortCtrl.signal.aborted) break;

                useGenerationStore.setState({
                    streamingCharacter: character,
                    streamingText: currentExistingText,
                    streamingMessageId: this.activeMessageId
                });

                const currentState = useChatStore.getState();

                const callbacks = {
                    onDisplayText: (text: string) => {
                        if (isSuperseded() || turnAbortCtrl.signal.aborted) return;
                        const currentStoreData = useChatStore.getState().interactionData;
                        if (!currentStoreData || currentStoreData.id !== expectedSessionId) return;

                        useGenerationStore.setState({ streamingText: text });
                        const updated = updatePartialMessageInInteractionData(
                            currentStoreData,
                            character,
                            text,
                            undefined,
                            resumingMessageId!,
                            timelineId,
                        );
                        activeData = updated;
                        useChatStore.setState({ interactionData: updated });

                        const now = Date.now();
                        const timeSinceLastToken = lastTokenTimestamp > 0 ? (now - lastTokenTimestamp) : 25;
                        lastTokenTimestamp = now;

                        const isBoundary = text.endsWith(' ') || text.endsWith('\n') || /[.!?]$/.test(text);
                        if (!isBoundary || this.isSkippingThinking) return;

                        const model = currentState.selectedLanguageModel;
                        const usageData = currentState.modelUsageData;
                        const outputCost = model?.outputCostPerOneMillionOfTokens || 3;
                        const cacheMissCost = model?.inputCacheMissCostPerOneMillionOfTokens || 0.3;

                        const profileTemp = Number(profile?.characterLanguageModelTokenSampler?.parameters?.temperature);
                        const charTemp = Number(character.languageModelTokenSampler?.parameters?.temperature);
                        let temperature = 1.0;
                        if (!Number.isNaN(profileTemp)) temperature = profileTemp;
                        else if (!Number.isNaN(charTemp)) temperature = charTemp;
                        temperature = Math.max(0.1, temperature);

                        // 1. Shadow Contrastive Sampling at natural clause/sentence boundaries
                        const isClauseOrSentenceBoundary = /[.!?,;:\n]\s*$/.test(text);
                        if (isClauseOrSentenceBoundary && text !== lastShadowSampleText) {
                            lastShadowSampleText = text;
                            const shadowPred = speculativeMarkovEngine.predict(
                                text,
                                outputCost,
                                cacheMissCost,
                                0,
                                character.id,
                                activeData.id,
                            );
                            if (shadowPred) {
                                shadowMarkovSamples.push({ prefix: text, predictions: Array.of(shadowPred) });
                            }
                        }

                        // 2. Active Speculative Markov Execution (with parallel Decision Model verification when enabled)
                        if (
                            profile?.enableSpeculativeMarkov &&
                            !isSpeculatingMarkov &&
                            text !== lastSpeculatedTriggerText
                        ) {
                            const costRatio = cacheMissCost / outputCost;
                            if (costRatio < 1) {
                                const modelId = model?.id || '';
                                const TTFT_ms = usageData?.languageModelAverageTimeToFirstToken?.[modelId] ?? 500;
                                const msPerToken = usageData?.languageModelAverageLatencyMsPerToken?.[modelId] ?? 25;

                                const latencyFactor = calculateLatencyFactor(timeSinceLastToken, TTFT_ms, msPerToken);
                                const TTFT_seconds = TTFT_ms / 1000;
                                const TPS = 1000 / msPerToken;
                                const baseThreshold = (TTFT_seconds * TPS) / (1 - costRatio);
                                const minimumTokensThreshold = Math.ceil(baseThreshold * latencyFactor);

                                isSpeculatingMarkov = true;
                                lastSpeculatedTriggerText = text;
                                const snapshotText = text;

                                void this.evaluateSpeculativeMarkovDraft(
                                    character,
                                    updated,
                                    snapshotText,
                                    outputCost,
                                    cacheMissCost,
                                    temperature,
                                    minimumTokensThreshold,
                                    turnAbortCtrl.signal,
                                    timelineId,
                                ).then((acceptedPrediction) => {
                                    if (
                                        !acceptedPrediction ||
                                        isSuperseded() ||
                                        turnAbortCtrl.signal.aborted
                                    ) {
                                        return;
                                    }

                                    const latestStream = useGenerationStore.getState().streamingText || snapshotText;
                                    const speculativeFullText = snapshotText + acceptedPrediction;

                                    // Case A: Stream hasn't moved OR the tokens streamed while awaiting the Decision Model
                                    // match the prefix of our accepted speculative continuation!
                                    if (
                                        latestStream === snapshotText ||
                                        (speculativeFullText.startsWith(latestStream) && speculativeFullText.length > latestStream.length)
                                    ) {
                                        pendingSpeculativeText = speculativeFullText;
                                        lastSpeculatedTriggerText = speculativeFullText;
                                        turnAbortCtrl.abort();
                                        return;
                                    }

                                    // Case B: Stream advanced slightly while the Decision Model was evaluating over HTTP/IPC
                                    if (latestStream.startsWith(snapshotText) && latestStream.length > snapshotText.length) {
                                        const streamDelta = latestStream.slice(snapshotText.length);

                                        // Always train contrastively on the tokens the LLM emitted in the meantime
                                        speculativeMarkovEngine.applyContrastiveUpdate(
                                            snapshotText,
                                            streamDelta,
                                            acceptedPrediction,
                                            character.id,
                                            activeData.id,
                                        );

                                        // Check if the remaining unstreamed tokens of the accepted draft still beat
                                        // the break-even minimumTokensThreshold
                                        const acceptedTokens = acceptedPrediction.trim().split(/\s+/).filter(Boolean).length;
                                        const deltaTokens = streamDelta.trim().split(/\s+/).filter(Boolean).length;
                                        if (acceptedTokens - deltaTokens >= minimumTokensThreshold) {
                                            pendingSpeculativeText = speculativeFullText;
                                            lastSpeculatedTriggerText = speculativeFullText;
                                            turnAbortCtrl.abort();
                                        }
                                    }
                                }).finally(() => {
                                    isSpeculatingMarkov = false;
                                });
                            }
                        }
                    },
                    onLatency: (ms: number) => {
                        if (!isSuperseded()) useGenerationStore.getState().setStats({ latency: ms });
                    },
                    onTimeToFirstToken: (ms: number) => {
                        if (!isSuperseded()) useGenerationStore.getState().setStats({ timeToFirstToken: ms });
                    },
                    onExpression: (expr: string) => {
                        if (!isSuperseded()) useGenerationStore.setState({ currentCharacterExpression: expr });
                    },
                };

                const params: TurnExecutionParams = {
                    data: activeData,
                    character,
                    timelineId,
                    signal: turnAbortCtrl.signal,
                    selectedLanguageModel: currentState.selectedLanguageModel,
                    runningLanguageModels: currentState.runningLanguageModels,
                    activeLanguageModelStrategy: currentState.activeLanguageModelStrategy,
                    allPromptBlocks: promptBlocks,
                    existingCharacterText: currentExistingText,
                    callbacks,
                    isMultiplayerClient: this.deps.isMultiplayerClient,
                    borrowedModel,
                    toolContext: this.buildToolContext(turnAbortCtrl.signal),
                    voiceTracker: this.voiceTracker ?? undefined,
                    resumingMessageId: resumingMessageId,
                };

                const outcome = await this.characterActor.executeTurn(params);

                if (isSuperseded()) {
                    const currentStoreData = useChatStore.getState().interactionData;
                    if (currentStoreData && currentStoreData.id === expectedSessionId) {
                        activeData = currentStoreData;
                    }
                    break;
                }

                if (this.isSkippingThinking && this.pendingSkipText) {
                    this.isSkippingThinking = false;
                    currentExistingText = this.pendingSkipText;
                    this.pendingSkipText = null;
                    if (this.voiceTracker) {
                        this.voiceTracker.feed(currentExistingText);
                    }
                    useGenerationStore.setState({ streamingText: currentExistingText });
                    const currentStoreData = useChatStore.getState().interactionData;
                    if (currentStoreData && currentStoreData.id === expectedSessionId) {
                        activeData = updatePartialMessageInInteractionData(
                            currentStoreData,
                            character,
                            currentExistingText,
                            undefined,
                            resumingMessageId!,
                            timelineId,
                        );
                        useChatStore.setState({ interactionData: activeData });
                    }
                    continue;
                }

                if (pendingSpeculativeText) {
                    currentExistingText = pendingSpeculativeText;
                    pendingSpeculativeText = null;
                    if (this.voiceTracker) {
                        this.voiceTracker.feed(currentExistingText);
                    }
                    useGenerationStore.setState({ streamingText: currentExistingText });
                    const currentStoreData = useChatStore.getState().interactionData;
                    if (currentStoreData && currentStoreData.id === expectedSessionId) {
                        activeData = updatePartialMessageInInteractionData(
                            currentStoreData,
                            character,
                            currentExistingText,
                            undefined,
                            resumingMessageId!,
                            timelineId,
                        );
                        useChatStore.setState({ interactionData: activeData });
                    }
                    continue;
                }

                if ('error' in outcome) {
                    if (outcome.error.type !== 'aborted') {
                        this.deps.addToast(`Inference Error: ${outcome.error.message}`, 'error');
                    }
                    const currentStoreData = useChatStore.getState().interactionData;
                    if (currentStoreData && currentStoreData.id === expectedSessionId) {
                        activeData = currentStoreData;
                    }
                    break;
                }

                const { result } = outcome;
                if (result.modelUsageData) useChatStore.setState({ modelUsageData: result.modelUsageData });

                // Apply online contrastive updates comparing internal shadow Markov predictions (negative)
                // against the LLM's completed output (positive)
                if (shadowMarkovSamples.length > 0) {
                    const finalReferenceText = result.displayText || result.rawText;
                    if (finalReferenceText) {
                        for (const sample of shadowMarkovSamples) {
                            if (
                                finalReferenceText.startsWith(sample.prefix) &&
                                finalReferenceText.length > sample.prefix.length
                            ) {
                                const actualContinuation = finalReferenceText.slice(sample.prefix.length);
                                speculativeMarkovEngine.applyContrastiveUpdate(
                                    sample.prefix,
                                    actualContinuation,
                                    sample.predictions,
                                    character.id,
                                    activeData.id,
                                );
                            }
                        }
                    }
                    shadowMarkovSamples.length = 0;
                }

                activeData = result.updatedData;
                if (activeData && this.isSessionActive(expectedSessionId)) {
                    useChatStore.setState({ interactionData: activeData });
                    saveRawInteractionData(activeData).catch(console.warn);
                    this.deps.onStateBroadcast?.({});
                    const targetBroadcastMsg = resumingMessageId
                        ? getMessageById(activeData, resumingMessageId)?.message
                        : findLatestMessage(activeData, character, undefined, timelineId)?.message;
                    if (targetBroadcastMsg) this.deps.onMessageBroadcast?.(targetBroadcastMsg);
                }

                const evaluation = evaluateAutoResumeSignals(profile, result.rawText, autoResumeCount);
                if (evaluation.shouldResume && !isSuperseded() && !result.isCompleted) {
                    autoResumeCount++;
                    activeData = injectStopSignals(activeData, evaluation.patternsToInject);
                    currentExistingText = result.rawText;
                    continue;
                }

                if (this.currentLockEpoch === ownerEpoch && this.isSessionActive(expectedSessionId)) {
                    this.activeMessageId = null;
                    if (!useGenerationStore.getState().streamingText && (result.displayText || result.rawText)) {
                        useGenerationStore.setState({
                            streamingText: result.displayText || result.rawText,
                            streamingMessageId: resumingMessageId,
                        });
                    }
                }

                if (this.voiceTracker && !isSuperseded()) {
                    if (narratorBehaviour === 'wait') {
                        await this.voiceTracker.waitForPlaybackCompletion().catch(() => {});
                    } else {
                        void this.voiceTracker.flushAndStop().catch(() => {});
                    }
                }

                currentExistingText = result.rawText;
                if (currentExistingText) {
                    turnProducedResponse = true;
                }
                break;
            }

            if (this.currentLockEpoch === ownerEpoch) {
                this.activeMessageId = null;
            }

            // Remove empty placeholder message if the turn aborted, errored, or yielded no content (only if still owner and same session)
            if (!turnProducedResponse && createdPlaceholderId && this.currentLockEpoch === ownerEpoch && this.isSessionActive(expectedSessionId)) {
                const latestMsg = getMessageById(activeData, createdPlaceholderId)?.message;
                const hasText = Boolean(latestMsg && hasTextContent(latestMsg) && latestMsg.textContent.trim().length > 0);
                const hasFiles = Boolean(latestMsg && (latestMsg as ChatMessage).files?.length);
                if (!hasText && !hasFiles) {
                    activeData = this.removeMessageById(activeData, createdPlaceholderId);
                    useChatStore.setState({ interactionData: activeData });
                    saveRawInteractionData(activeData).catch(console.warn);
                }
            }

            const history = getGlobalMessageHistory(activeData);
            const isAtTip = !resumingMessageId || (history.length > 0 && history.at(-1)?.id === resumingMessageId);
            if (!isSuperseded() && isAtTip && turnProducedResponse) {
                await runSummarization({
                    data: activeData,
                    character,
                    promptBlocks,
                    signal: this.abortController?.signal,
                    setInteractionData: (d: InteractionData) => {
                        if (isSuperseded()) return;
                        activeData = d;
                        useChatStore.setState({ interactionData: d });
                    },
                    addToast: this.deps.addToast
                } as any);
            }

            if (!isSuperseded() && turnProducedResponse) {
                await this.recordCheckUpState(
                    character,
                    activeData,
                    currentExistingText,
                    turnStartedAt,
                    Date.now(),
                    this.abortController?.signal,
                    timelineId,
                );
            }
        } finally {
            activeExternalAbortCleanup?.();
            if (this.currentLockEpoch === ownerEpoch) {
                this.activeMessageId = null;
                const currentLoading = { ...(useGenerationStore.getState().loadingLocations || {}) };
                delete currentLoading[charLocationId];
                useGenerationStore.setState({
                    loadingLocations: currentLoading,
                    isLoading: isBackground ? useGenerationStore.getState().isLoading : false,
                    streamingText: '',
                    streamingCharacter: null,
                    streamingMessageId: null
                });
            }
        }

        return activeData;
    }

    private async runSequence(
        startData: InteractionData,
        excludeFromSequence?: Set<string>,
        options?: { skipAmbientNarration?: boolean; lockEpoch?: number },
    ): Promise<InteractionData> {
        let currentData = startData;
        const expectedSessionId = startData.id;
        const expectedEpoch = options?.lockEpoch ?? this.currentLockEpoch;
        const isSuperseded = () =>
            this.currentLockEpoch !== expectedEpoch ||
            this.wasStopped ||
            !this.isSessionActive(expectedSessionId);

        if (isSuperseded()) return currentData;

        const preTurnCount = getGlobalMessageHistory(currentData).length;
        const seqAbortCtrl = new AbortController();
        this.abortController = seqAbortCtrl;

        const executor = async (d: InteractionData, c: Character, signal?: AbortSignal, timelineId?: number) => {
            if (isSuperseded() || signal?.aborted) return null;
            useGenerationStore.setState({ streamingCharacter: c, streamingText: '', streamingMessageId: null });
            currentData = await this.runSingleTurn(d, c, undefined, '', signal ?? seqAbortCtrl.signal, expectedEpoch, timelineId);
            if (this.currentLockEpoch === expectedEpoch) {
                this.abortController = seqAbortCtrl;
            }
            if (isSuperseded() || signal?.aborted) return null;

            const applied = await this.applyAllPendingToolActions(
                currentData,
                signal ?? seqAbortCtrl.signal,
                expectedEpoch,
            );
            currentData = applied.updatedData;

            return { interactionData: currentData, isCompleted: true };
        };

        const result = await runTurnSequence(
            currentData,
            executor,
            seqAbortCtrl,
            (c) => {
                if (!isSuperseded()) {
                    useGenerationStore.setState({ streamingCharacter: c, streamingText: '', streamingMessageId: null });
                }
            },
            (d) => {
                if (!isSuperseded() && d.id === expectedSessionId) {
                    currentData = d;
                    useChatStore.setState({ interactionData: d });
                }
            },
            {
                excludeFromSequence,
                allPromptBlocks: this.getActivePromptBlocks(currentData),
                allRawInteractionDataShells: useEntitiesStore.getState().allRawInteractionDataShells,
            }
        );

        if (isSuperseded() || seqAbortCtrl.signal.aborted) {
            return currentData;
        }

        if (result && this.isSessionActive(result.interactionData.id)) {
            currentData = result.interactionData;
            useChatStore.setState({ interactionData: currentData });
            saveRawInteractionData(currentData).catch(console.warn);
        }

        const postTurnCount = getGlobalMessageHistory(currentData).length;
        if (postTurnCount > preTurnCount) {
            visualPerceptionEngine.resetAccumulatedMotion();
            audioPerceptionEngine.resetAccumulatedAudio();
        }

        if (!options?.skipAmbientNarration && postTurnCount <= preTurnCount && currentData.profile?.enableAmbientNarration && !isSuperseded()) {
            const ambientData = await this.generateAmbientNarration(currentData, seqAbortCtrl.signal, expectedEpoch);
            if (ambientData && !isSuperseded() && this.isSessionActive(ambientData.id)) {
                currentData = ambientData;
                useChatStore.setState({ interactionData: currentData });
                saveRawInteractionData(currentData).catch(console.warn);
                const firstParticipant = currentData.participants.at(0);
                const latestMsg = firstParticipant ? findLatestMessage(currentData, firstParticipant)?.message : undefined;
                if (latestMsg) this.deps.onMessageBroadcast?.(latestMsg);
            }
        }

        if (!isSuperseded() && sceneEngine.getIsEnabled() && hasAnySceneGenerationCapability()) {
            try {
                const sceneRes = await sceneEngine.generateSceneForLatestTurn(
                    currentData,
                    useEntitiesStore.getState().allCharacters,
                    seqAbortCtrl.signal,
                    {
                        playTtsOnImageRoute: true,
                        onToast: this.deps.addToast,
                    },
                );
                if (sceneRes && !isSuperseded() && this.isSessionActive(sceneRes.updatedInteractionData.id)) {
                    currentData = sceneRes.updatedInteractionData;
                    useChatStore.setState({ interactionData: currentData });
                    saveRawInteractionData(currentData).catch(console.warn);
                    this.deps.onStateBroadcast?.({ scenes: currentData.scenes });
                }
            } catch (e) {
                if (!isSuperseded()) {
                    console.warn('[ChatSessionCoordinator] Post-turn scene generation failed:', e);
                }
            }
        }

        if (!isSuperseded()) {
            this.lastRealTimeSequenceEndAt = Date.now();
        }

        return currentData;
    }

    private async generateAmbientNarration(
        data: InteractionData,
        signal: AbortSignal,
        expectedEpoch?: number,
    ): Promise<InteractionData | null> {
        const expectedSessionId = data.id;
        const isSuperseded = () =>
            signal.aborted ||
            this.wasStopped ||
            (expectedEpoch !== undefined && this.currentLockEpoch !== expectedEpoch) ||
            !this.isSessionActive(expectedSessionId);

        if (isSuperseded()) return null;

        const protagonist = this.getLocalProtagonist(data);
        const protagonistTimelineId = protagonist ? getMaxCharacterTimelineId(data, protagonist.id) : undefined;
        const coLocatedCount = protagonist ? getCoLocatedParticipants(data, protagonist, protagonistTimelineId).length : 0;
        const allRelevantMessages = getGlobalMessageHistory(data, Array.of('chat', 'narration')) as HistoryMessage[];
        const filterFlags = getUniversalMessageFilterFlags(allRelevantMessages as TextMessage[], this.getActivePromptBlocks(data), data.contexts || [], data.locations || []);
        const visibleMessages = allRelevantMessages.filter((_, i) => !filterFlags[i]);
        const recentChatMessages = visibleMessages.filter(m => m.messageType === 'chat').slice(-(coLocatedCount + 1)) as ChatMessage[];
        const recentText = recentChatMessages.map(m => m.textContent).join('\n');
        const { tags, dominantMood } = detectContext(recentText);
        const recentAmbient = visibleMessages.filter(m => m.messageType === 'narration').slice(-5).map(m => m.textContent);

        const tagList = [...tags].slice(0, 10).join(', ');
        const userPrompt = `Recent conversation context:\n${recentText}\n\nDetected environmental cues: ${tagList || 'none'}\nDominant mood: ${dominantMood}\n\nWrite one ambient narration sentence for this moment. Do NOT repeat any of these previous narrations: ${recentAmbient.join(' | ')}`;

        let selected = '';
        try {
            const requestBody = { prompt: `${AMBIENT_SYSTEM_PROMPT}\n\n${userPrompt}`, n_predict: 128, temperature: 1, stop: Array.of('\n\n', '\nUser:', '\nCharacter') };
            const state = useChatStore.getState();
            if (state.activeLanguageModelStrategy) {
                const lmse = getLanguageModelStrategyEngine();
                const res = await lmse.generateCompletion(requestBody, signal);
                selected = res.text;
            } else if (state.selectedLanguageModel) {
                const engine = getLanguageModelEngine();
                engine.setRunningModels(state.runningLanguageModels);
                engine.setContext(state.selectedLanguageModel);
                const res = await engine.generateCompletion(requestBody, signal);
                selected = res.text;
            }
        } catch (e) {
            console.warn('LLM ambient narration failed:', e);
        }

        if (isSuperseded()) return null;

        if (!selected) selected = composeFallbackSentence(tags, dominantMood, recentAmbient);
        const cleaned = selected.replace(/^["']|["']$/g, '');
        const sentences = cleaned.match(/[^.!?]+[.!?]+/g);
        const finalText = sentences ? sentences.slice(0, 2).join(' ') : cleaned;

        const currentLocId = protagonist ? getCurrentLocationId(data, protagonist, protagonistTimelineId) : 'global';
        const narrationMessage: NarrationMessage = {
            id: `nar-${Date.now()}-${Math.random().toString(36).substring(2, 11)}`,
            messageType: 'narration',
            textContent: '',
            character: null as unknown as Character,
            firstCreatedTimestamp: Date.now(),
            lastUpdatedTimestamp: Date.now(),
            characterClothingWearingStatuses: {},
            currentTools: {} as Record<tool, boolean>,
        };

        let updatedData = addMessageToInteractionData(data, narrationMessage, currentLocId || 'global');
        if (!isSuperseded()) {
            useChatStore.setState({ interactionData: updatedData });
        }

        const ambientLocId = currentLocId || 'global';
        const currentLoading = useGenerationStore.getState().loadingLocations || {};
        useGenerationStore.setState({
            loadingLocations: { ...currentLoading, [ambientLocId]: true },
            streamingText: '',
            streamingCharacter: null,
            streamingMessageId: narrationMessage.id
        });

        try {
            for (let i = 0; i < finalText.length; i++) {
                if (isSuperseded()) break;
                const p = finalText.substring(0, i + 1);
                useGenerationStore.setState({ streamingText: p });
                updatedData = updatePartialMessageInInteractionData(updatedData, null as any, p, undefined, narrationMessage.id);
                if (!isSuperseded()) {
                    useChatStore.setState({ interactionData: updatedData });
                }
                await new Promise(r => setTimeout(r, 20));
            }
        } finally {
            if (expectedEpoch === undefined || this.currentLockEpoch === expectedEpoch) {
                const endLoading = { ...(useGenerationStore.getState().loadingLocations || {}) };
                delete endLoading[ambientLocId];
                useGenerationStore.setState({
                    loadingLocations: endLoading,
                    streamingText: '',
                    streamingCharacter: null,
                    streamingMessageId: null
                });
            }
        }

        return isSuperseded() ? null : updatedData;
    }

    public async sendMessage(text: string, files?: File[], frontCameraImageBase64?: string) {
        const state = useChatStore.getState();
        const currentData = state.interactionData;
        const protagonist = this.deps.isMultiplayerClient ? (this.deps.joinProtagonist || state.localProtagonist) : state.localProtagonist;
        if (!currentData || !protagonist || (!text && !files?.length)) return;

        const slashInvocation = parseSlashCommand(text);
        if (slashInvocation && !files?.length) {
            if (this.deps.isMultiplayerClient && HOST_ONLY_TOOLS.includes(slashInvocation.toolType)) {
                this.deps.addToast(`/${slashInvocation.toolType} requires administrator privileges.`, 'error');
                return;
            }
            if (!slashInvocation.args && !NO_ARG_TOOLS.includes(slashInvocation.toolType)) {
                this.deps.addToast(`/${slashInvocation.toolType} requires arguments.`, 'error');
                return;
            }
            if (!slashInvocation.args) {
                slashInvocation.args = '{}';
            }
        }

        // Preempt any background real-time/autonomous turn so manual user input is never dropped
        this.preemptRealTimeLockIfNeeded();

        // Re-read fresh store state after any preemption cleanup
        const freshData = useChatStore.getState().interactionData || currentData;
        const expectedSessionId = freshData.id;

        // Reset sensory scores, trigger thresholds, and check-up state ONLY for AI co-located with this sending protagonist
        this.onProtagonistMessageSent(protagonist, freshData);

        if (slashInvocation && !files?.length) {
            if (!this.acquireLock(false)) { this.deps.addToast('Already processing...', 'info'); return; }
            const lockEpoch = this.currentLockEpoch;
            const slashAbortCtrl = new AbortController();
            this.abortController = slashAbortCtrl;
            try {
                const protagTimelineId = getMaxCharacterTimelineId(freshData, protagonist.id);
                const slashMessage = createMessage(protagonist, {
                    textContent: '',
                    frontCameraImage: frontCameraImageBase64,
                    timelineId: protagTimelineId,
                    interactionData: freshData,
                }) as ChatMessage;
                const toolResult = await executeTool(
                    slashInvocation,
                    slashMessage,
                    freshData,
                    this.buildToolContext(slashAbortCtrl.signal),
                    freshData.profile?.toolUsageDisplayMode,
                );
                if (this.currentLockEpoch !== lockEpoch || this.wasStopped || !this.isSessionActive(expectedSessionId)) return;

                const canonicalInvocation = `${toolCallStartString}${slashInvocation.toolType}(${slashInvocation.args || ''})${toolCallEndString}`;
                slashMessage.toolExecutionResults = Array.of({ rawMatch: canonicalInvocation, toolType: slashInvocation.toolType, args: slashInvocation.args, textContent: toolResult.textContent, displayReplacement: toolResult.displayReplacement });
                slashMessage.textContent = `${canonicalInvocation}${toolResultStartString}result: ${toolResult.textContent}${toolResultEndString} `;

                const currentLocId = getCurrentLocationId(freshData, protagonist, protagTimelineId) || 'global';
                const newHistories = { ...freshData.interactionHistories };
                newHistories[currentLocId] = [...(newHistories[currentLocId] || []), slashMessage];
                let updatedData = { ...freshData, interactionHistories: newHistories, lastUpdatedTimestamp: Date.now() };

                const applied = await this.applyAllPendingToolActions(updatedData, slashAbortCtrl.signal, lockEpoch);
                updatedData = applied.updatedData;

                if (!this.isSessionActive(expectedSessionId) && !applied.branchedToNewSession) return;

                useChatStore.setState({ interactionData: updatedData });
                this.deps.onMessageBroadcast?.(slashMessage);
                if (this.deps.isMultiplayerClient) return;
                await this.runSequence(updatedData, undefined, { lockEpoch });
            } catch (e) {
                this.deps.addToast(`Command failed: ${(e as Error).message}`, 'error');
            } finally {
                const isStillOwner = this.currentLockEpoch === lockEpoch;
                this.releaseLockIfCurrent(lockEpoch);
                if (isStillOwner) this.resetAutonomousPacing();
            }
            return;
        }

        if (!this.acquireLock(false)) { this.deps.addToast('Already generating...', 'info'); return; }
        const lockEpoch = this.currentLockEpoch;
        try {
            let updatedData = { ...freshData };
            const protagTimelineId = getMaxCharacterTimelineId(updatedData, protagonist.id);
            const { chatRegen, actionRegen } = computeModulatedStaminaRegenationAmounts(protagonist, updatedData, protagTimelineId);
            if (chatRegen > 0) generateChatStaminaForInteractionData(updatedData, chatRegen, protagonist, protagTimelineId);
            if (actionRegen > 0) generateActionStaminaForInteractionData(updatedData, actionRegen, protagonist, protagTimelineId);

            const encodedFiles = files?.length ? await Promise.all(files.map(encodeFileToDataUrl)) : undefined;
            if (this.currentLockEpoch !== lockEpoch || this.wasStopped || !this.isSessionActive(expectedSessionId)) return;

            const textMessages = getLocalMessageHistory(
                updatedData,
                protagonist,
                characterExternalTextMessageTypes,
                undefined,
                protagTimelineId,
            ) as TextMessage[];
            const knownNames = detectName(protagonist, textMessages, text);

            const chatMessage = createMessage(protagonist, {
                textContent: text,
                files: encodedFiles,
                frontCameraImage: frontCameraImageBase64,
                knownCharacterNames: knownNames,
                timelineId: protagTimelineId,
                interactionData: updatedData,
            }) as ChatMessage;

            const paragraphs = (text.match(/\n\n/g) || []).length + 1;
            const chatCost = computeChatStaminaConsumptionCost(protagonist, updatedData, paragraphs, protagTimelineId);
            if (chatCost > 0) consumeChatStaminaForMessage(chatMessage, chatCost);

            const currentLocId = getCurrentLocationId(updatedData, protagonist, protagTimelineId) || 'global';
            const newHistories = { ...updatedData.interactionHistories };
            newHistories[currentLocId] = [...(newHistories[currentLocId] || []), chatMessage];
            updatedData = { ...updatedData, interactionHistories: newHistories, lastUpdatedTimestamp: Date.now() };
            this.deps.onMessageBroadcast?.(chatMessage);

            // Find the protagonist's most recent multi-format reference message to determine `prevWrap`
            const { wrap: prevWrap } = findProtagonistReferenceMessage(textMessages, Array.of(protagonist.id));
            learnFromUserMessage(text, Object.keys(useEntitiesStore.getState().allActions || {}), prevWrap);

            if (updatedData.locations && updatedData.locations.length > 0) {
                const regexLoc = findReachableLocationByRegularExpression(updatedData, text, protagonist, protagTimelineId);
                if (regexLoc && regexLoc.id !== currentLocId) {
                    let currentActionStamina = chatMessage.remainingActionStamina;
                    const movementCost = computeMovementCost(currentLocId, regexLoc.id, updatedData.locations);
                    if (movementCost > 0 && currentActionStamina !== undefined) currentActionStamina = Math.max(0, currentActionStamina - movementCost);
                    const arrivalInteraction = createMessage(protagonist, {
                        remainingActionStamina: currentActionStamina,
                        timelineId: chatMessage.timelineId,
                        parentMessageId: chatMessage.id,
                        timestamp: chatMessage.firstCreatedTimestamp + 1,
                        previousMessage: chatMessage,
                        interactionData: updatedData,
                    }) as InteractionMessage;
                    this.deps.onMessageBroadcast?.(arrivalInteraction);
                    const finalHistories = { ...updatedData.interactionHistories };
                    finalHistories[regexLoc.id] = [...(finalHistories[regexLoc.id] || []), arrivalInteraction];
                    updatedData = { ...updatedData, interactionHistories: finalHistories, lastUpdatedTimestamp: Date.now() };
                }
            }

            if (!this.isSessionActive(expectedSessionId)) return;
            useChatStore.setState({ interactionData: updatedData });
            saveRawInteractionData(updatedData).catch(console.warn);
            if (this.deps.isMultiplayerClient) return;
            await this.runSequence(updatedData, undefined, { lockEpoch });
        } catch (e) {
            console.error('Send Error:', e);
        } finally {
            const isStillOwner = this.currentLockEpoch === lockEpoch;
            this.releaseLockIfCurrent(lockEpoch);
            if (isStillOwner) this.resetAutonomousPacing();
        }
    }

    public async sendDirectedAction(
        actionText: string,
        targetChar: Character,
        protagonistOverride: Character,
        files?: File[],
        targetTimelineIdOverride?: number,
    ) {
        const state = useChatStore.getState();
        const currentData = state.interactionData;
        if (!currentData) return;

        this.preemptRealTimeLockIfNeeded();
        const freshData = useChatStore.getState().interactionData || currentData;
        const expectedSessionId = freshData.id;

        if (!this.acquireLock(false)) { this.deps.addToast('Already generating...', 'info'); return; }
        const lockEpoch = this.currentLockEpoch;
        const protagonist = this.deps.isMultiplayerClient ? (this.deps.joinProtagonist || protagonistOverride) : protagonistOverride;

        // Reset sensory scores, trigger thresholds, and check-up state for AI co-located with the acting protagonist
        this.onProtagonistMessageSent(protagonist, freshData);

        try {
            let frontCameraImageBase64: string | undefined;
            if (getEffectiveUseFrontCameraImage(protagonist, freshData.profile)) {
                try {
                    const img = (frontCameraEngine.isFrameStreamingActive()
                        ? frontCameraEngine.getLatestFrame()?.dataUrl
                        : undefined) ?? (await frontCameraEngine.captureImage());
                    if (img) frontCameraImageBase64 = img;
                } catch (e) {
                    console.warn('Directed action front camera capture failed:', e);
                }
                if (this.currentLockEpoch !== lockEpoch || this.wasStopped || !this.isSessionActive(expectedSessionId)) return;
            }

            const encodedFiles = files?.length ? await Promise.all(files.map(encodeFileToDataUrl)) : undefined;
            if (this.currentLockEpoch !== lockEpoch || this.wasStopped || !this.isSessionActive(expectedSessionId)) return;

            const protagTimelineId = getMaxCharacterTimelineId(freshData, protagonist.id);
            const textMessages = getLocalMessageHistory(
                freshData,
                protagonist,
                characterExternalTextMessageTypes,
                undefined,
                protagTimelineId,
            ) as TextMessage[];
            const chatMessage = createMessage(protagonist, {
                textContent: actionText,
                files: encodedFiles,
                frontCameraImage: frontCameraImageBase64,
                knownCharacterNames: detectName(protagonist, textMessages),
                timelineId: protagTimelineId,
                interactionData: freshData,
            }) as ChatMessage;
            const currentLocId = getCurrentLocationId(freshData, protagonist, protagTimelineId) || 'global';
            const newHistories = { ...freshData.interactionHistories };
            newHistories[currentLocId] = [...(newHistories[currentLocId] || []), chatMessage];
            let updatedData = { ...freshData, interactionHistories: newHistories, lastUpdatedTimestamp: Date.now() };
            if (!this.isSessionActive(expectedSessionId)) return;
            useChatStore.setState({ interactionData: updatedData });
            this.deps.onMessageBroadcast?.(chatMessage);
            saveRawInteractionData(updatedData).catch(console.warn);
            if (this.deps.isMultiplayerClient) return;

            const parsedTarget = parseCharacterTimelineKey(targetChar.id);
            const resolvedTargetChar =
                updatedData.participants.find(p => p.id === parsedTarget.characterId) ||
                targetChar;
            const targetTimelineId = targetTimelineIdOverride !== undefined
                ? normalizeTimelineId(targetTimelineIdOverride)
                : (parsedTarget.explicitBaseTimeline
                    ? undefined
                    : (parsedTarget.timelineId ?? getMaxCharacterTimelineId(updatedData, resolvedTargetChar.id)));

            updatedData = await this.runSingleTurn(updatedData, resolvedTargetChar, undefined, '', undefined, lockEpoch, targetTimelineId);
            if (this.currentLockEpoch !== lockEpoch || this.wasStopped || !this.isSessionActive(expectedSessionId)) return;

            await this.runSequence(
                updatedData,
                new Set(Array.of(getCharacterTimelineKey(resolvedTargetChar.id, targetTimelineId))),
                { lockEpoch },
            );
        } finally {
            const isStillOwner = this.currentLockEpoch === lockEpoch;
            this.releaseLockIfCurrent(lockEpoch);
            if (isStillOwner) this.resetAutonomousPacing();
        }
    }

    public async resumeGeneration(messageId: string) {
        if (this.deps.isMultiplayerClient) { this.deps.addToast('Generation is handled by the host.', 'info'); return; }
        const state = useChatStore.getState();
        const currentData = state.interactionData;
        if (!currentData) return;

        const initialHistory = getGlobalMessageHistory(currentData);
        const initialTargetIdx = initialHistory.findIndex(m => m.id === messageId);
        if (initialTargetIdx === -1) { this.deps.addToast('Message not found.', 'error'); return; }
        const initialMsg = initialHistory[initialTargetIdx];
        if (!hasTextContent(initialMsg)) { this.deps.addToast('Message not found.', 'error'); return; }

        this.preemptRealTimeLockIfNeeded();
        const freshData = useChatStore.getState().interactionData || currentData;
        const history = getGlobalMessageHistory(freshData);
        const targetIdx = history.findIndex(m => m.id === messageId);
        if (targetIdx === -1) { this.deps.addToast('Message not found.', 'error'); return; }
        const msg = history[targetIdx];
        if (!hasTextContent(msg)) { this.deps.addToast('Message not found.', 'error'); return; }

        if (!this.acquireLock(false)) { this.deps.addToast('Already generating...', 'info'); return; }
        const lockEpoch = this.currentLockEpoch;
        this.activeMessageId = messageId;

        try {
            const allCharacters = useEntitiesStore.getState().allCharacters;
            const char = freshData.participants.find(p => p.id === msg.character.id) || msg.character || allCharacters.find(c => c.id === msg.character.id);
            await this.runSingleTurn(freshData, char, messageId, msg.textContent, undefined, lockEpoch, msg.timelineId);
        } catch (e) {
            console.error('Resume failed:', e);
            this.deps.addToast(`Resume error: ${(e as Error).message}`, 'error');
        } finally {
            const isStillOwner = this.currentLockEpoch === lockEpoch;
            if (isStillOwner) {
                this.activeMessageId = null;
            }
            this.releaseLockIfCurrent(lockEpoch);
            if (isStillOwner) this.resetAutonomousPacing();
        }
    }

    public async regenerateFromMessage(messageId: string, protagonistIds: string[]) {
        if (this.deps.isMultiplayerClient) { this.deps.addToast('Generation handled by host.', 'info'); return; }
        const state = useChatStore.getState();
        const currentData = state.interactionData;
        if (!currentData) return;

        this.preemptRealTimeLockIfNeeded();
        const freshData = useChatStore.getState().interactionData || currentData;
        const expectedSessionId = freshData.id;

        if (!this.acquireLock(false)) { this.deps.addToast('Already generating...', 'info'); return; }
        const lockEpoch = this.currentLockEpoch;

        try {
            this.syncSession(freshData.id);
            this.clearSessionPerceptionState();

            const allCharacters = useEntitiesStore.getState().allCharacters;
            const protagonistIdSet = new Set(
                [
                    ...(protagonistIds || []),
                    ...(freshData.protagonistIds || []),
                ].map(id => parseCharacterTimelineKey(id).characterId)
            );
            const history = getGlobalMessageHistory(freshData);
            const targetIdx = history.findIndex(m => m.id === messageId);
            if (targetIdx === -1) { this.deps.addToast('Message not found.', 'error'); return; }

            const targetMsg = history[targetIdx];
            const maxCharTimeline = getMaxCharacterTimelineId(freshData, targetMsg.character.id);
            const targetTimelineId = normalizeTimelineId(targetMsg.timelineId);
            const isProtagonist = protagonistIdSet.has(targetMsg.character.id) && targetTimelineId === maxCharTimeline;

            let freshFrontCameraImage: string | undefined;
            const localProtagonist = this.getLocalProtagonist(freshData);
            const isLocalUsersMessage = !localProtagonist || targetMsg.character.id === localProtagonist.id;

            if (
                isProtagonist &&
                isLocalUsersMessage &&
                (targetMsg.messageType === 'chat' || targetMsg.messageType === 'whisper' || targetMsg.messageType === 'tool')
            ) {
                const protagonistChar =
                    (localProtagonist?.id === targetMsg.character.id ? localProtagonist : undefined) ||
                    freshData.participants.find(p => p.id === targetMsg.character.id) ||
                    allCharacters.find(c => c.id === targetMsg.character.id) ||
                    targetMsg.character;

                if (getEffectiveUseFrontCameraImage(protagonistChar, freshData.profile)) {
                    try {
                        const img = (frontCameraEngine.isFrameStreamingActive()
                            ? frontCameraEngine.getLatestFrame()?.dataUrl
                            : undefined) ?? (await frontCameraEngine.captureImage());
                        if (img) freshFrontCameraImage = img;
                    } catch (e) {
                        console.warn('Regenerate front camera capture failed:', e);
                    }
                    if (this.currentLockEpoch !== lockEpoch || this.wasStopped || !this.isSessionActive(expectedSessionId)) return;
                }
            }

            const trimIdx = isProtagonist ? targetIdx + 1 : targetIdx;
            const keptHistories: Record<string, HistoryMessage[]> = {};
            for (const [locId, msgs] of Object.entries(freshData.interactionHistories || {})) {
                keptHistories[locId] = msgs
                    .filter(m => {
                        const globalIdx = history.findIndex(hm => hm.id === m.id);
                        return globalIdx !== -1 && globalIdx < trimIdx;
                    })
                    .map(m => {
                        if (
                            freshFrontCameraImage &&
                            m.id === targetMsg.id &&
                            (m.messageType === 'chat' || m.messageType === 'whisper' || m.messageType === 'tool')
                        ) {
                            if (m.messageType === 'tool') {
                                return {
                                    ...m,
                                    frontCameraImage: freshFrontCameraImage,
                                    lastUpdatedTimestamp: Date.now(),
                                };
                            }
                            return {
                                ...m,
                                frontCameraImage: freshFrontCameraImage,
                                kvCacheTextContentPaths: {},
                                kvCacheTextContentSummaryPaths: {},
                                kvCacheInteractionTextContentSummaries: {},
                                lastUpdatedTimestamp: Date.now(),
                            };
                        }
                        return m;
                    });
            }

            const numberOfMessages = Object.values(keptHistories).reduce((sum, msgs) => sum + msgs.length, 0);
            let updatedData: InteractionData = {
                ...freshData,
                interactionHistories: keptHistories,
                numberOfMessages,
                lastUpdatedTimestamp: Date.now(),
            };

            if (!this.isSessionActive(expectedSessionId)) return;
            useChatStore.setState({ interactionData: updatedData });
            saveRawInteractionData(updatedData).catch(console.warn);

            if (isProtagonist) {
                await this.runSequence(updatedData, undefined, { lockEpoch });
            } else {
                const char = freshData.participants.find(p => p.id === targetMsg.character.id) || targetMsg.character || allCharacters.find(c => c.id === targetMsg.character.id);
                let lastProtagonistIdx = -1;
                for (let i = targetIdx - 1; i >= 0; i--) {
                    const m = history[i];
                    const mMaxT = getMaxCharacterTimelineId(freshData, m.character.id);
                    if (protagonistIdSet.has(m.character.id) && normalizeTimelineId(m.timelineId) === mMaxT) {
                        lastProtagonistIdx = i;
                        break;
                    }
                }
                const excludedFromSequence = new Set<string>();
                excludedFromSequence.add(getCharacterTimelineKey(char.id, targetMsg.timelineId));
                const startIdx = lastProtagonistIdx !== -1 ? lastProtagonistIdx + 1 : 0;
                for (let i = startIdx; i < targetIdx; i++) {
                    const msg = history[i];
                    if (msg.character?.id) {
                        const mMaxT = getMaxCharacterTimelineId(freshData, msg.character.id);
                        const isMsgProtag = protagonistIdSet.has(msg.character.id) && normalizeTimelineId(msg.timelineId) === mMaxT;
                        if (!isMsgProtag) {
                            excludedFromSequence.add(getCharacterTimelineKey(msg.character.id, msg.timelineId));
                        }
                    }
                }
                updatedData = await this.runSingleTurn(updatedData, char, undefined, '', undefined, lockEpoch, targetMsg.timelineId);
                if (this.currentLockEpoch !== lockEpoch || this.wasStopped || !this.isSessionActive(expectedSessionId)) return;
                await this.runSequence(updatedData, excludedFromSequence, { lockEpoch });
            }
        } finally {
            const isStillOwner = this.currentLockEpoch === lockEpoch;
            this.releaseLockIfCurrent(lockEpoch);
            if (isStillOwner) this.resetAutonomousPacing();
        }
    }

    public stopGeneration(skipAutonomousRestart = false) {
        this.wasStopped = true;
        this.isSkippingThinking = false;
        this.pendingSkipText = null;
        this.characterSoul.abortCurrentTurn();
        if (this.abortController) {
            this.abortController.abort();
            this.abortController = null;
        }
        if (this.voiceTracker) {
            this.voiceTracker.stopImmediate();
            this.voiceTracker = null;
        }
        this.abortAuxiliaryModelEngines();

        const state = useChatStore.getState();
        const genState = useGenerationStore.getState();

        if (this.activeMessageId && state.interactionData) {
            const targetInfo = getMessageById(state.interactionData, this.activeMessageId);
            const targetMsg = targetInfo?.message;
            if (targetMsg) {
                const existingMsgText = hasTextContent(targetMsg) ? targetMsg.textContent : '';
                const hasAttachedMedia = Boolean(
                    (targetMsg as ChatMessage).files?.length || (targetMsg as ChatMessage).frontCameraImage
                );
                const textToKeep = genState.streamingText || existingMsgText;

                if (textToKeep) {
                    const updated = finalizeMessageById(state.interactionData, this.activeMessageId, true, textToKeep);
                    useChatStore.setState({ interactionData: updated });
                    saveRawInteractionData(updated).catch(console.warn);
                } else if (!hasAttachedMedia) {
                    const updated = this.removeMessageById(state.interactionData, this.activeMessageId);
                    useChatStore.setState({ interactionData: updated });
                    saveRawInteractionData(updated).catch(console.warn);
                }
            }
        }

        const currentLoading = { ...(genState.loadingLocations || {}) };
        if (this.activeMessageId && state.interactionData) {
            for (const [locId, msgs] of Object.entries(state.interactionData.interactionHistories || {})) {
                if (msgs.some(m => m.id === this.activeMessageId)) {
                    delete currentLoading[locId];
                    break;
                }
            }
        }

        useGenerationStore.setState({
            loadingLocations: Object.keys(currentLoading).length > 0 ? currentLoading : {},
            isLoading: false,
            streamingText: '',
            streamingCharacter: null,
            streamingMessageId: null
        });

        this.currentLockEpoch++;
        this.activeMessageId = null;
        this.releaseLock();

        if (!skipAutonomousRestart) {
            this.resetAutonomousPacing();
        }
    }

    public skipThinking() {
        if (!this.isGenerating || !this.abortController || this.isSkippingThinking) return;
        const genState = useGenerationStore.getState();
        const chatState = useChatStore.getState();
        const text = genState.streamingText;
        if (!text) return;

        const matchingEndToken = findActiveThinkEndToken(text, chatState.selectedLanguageModel);
        if (!matchingEndToken) return;

        this.isSkippingThinking = true;
        this.pendingSkipText = `${text}\n${matchingEndToken}\n\n`;
        this.abortController.abort();
    }

    public triggerHostResponse() {
        if (this.deps.isMultiplayerClient) return;
        this.preemptRealTimeLockIfNeeded();
        if (this.isGenerating) return;
        const state = useChatStore.getState();
        const currentData = state.interactionData;
        if (currentData) {
            // Find which protagonist sent the latest message and reset their co-located AI
            const protagonistIds = new Set(currentData.protagonistIds || []);
            const history = getGlobalMessageHistory(currentData);
            for (let i = history.length - 1; i >= 0; i--) {
                const sender = history[i].character;
                if (sender && protagonistIds.has(sender.id)) {
                    this.onProtagonistMessageSent(sender, currentData);
                    break;
                }
            }
            if (!this.acquireLock(false)) return;
            const lockEpoch = this.currentLockEpoch;
            this.runSequence(currentData, undefined, { lockEpoch })
                .finally(() => {
                    const isStillOwner = this.currentLockEpoch === lockEpoch;
                    this.releaseLockIfCurrent(lockEpoch);
                    if (isStillOwner) this.resetAutonomousPacing();
                });
        }
    }

    public handleFacePresenceChange(isDetected: boolean): void {
        if (!this.deps || this.deps.isMultiplayerClient) return;
        if (this.isGenerating) return;
        const state = useChatStore.getState();
        const currentData = state.interactionData;
        if (!currentData || !currentData.profile?.realTimeMode) return;
        const hasActiveModel = Boolean(state.selectedLanguageModel || state.activeLanguageModelStrategy);
        if (!hasActiveModel) return;

        const sampled = this.sampleRealTimeObserver(currentData, 'visual');
        if (!sampled) return;

        const sensoryPoints = (isDetected ? 2.5 : 2.0) * sampled.sensitivity;
        const triggered = this.evaluateSensoryEvent(sampled.character, sensoryPoints, currentData, sampled.timelineId);
        if (!triggered) return;

        const expectedSessionId = currentData.id;
        if (!this.acquireLock(true)) return;
        const lockEpoch = this.currentLockEpoch;
        const protagonist = this.getLocalProtagonist(currentData);

        if (isDetected && protagonist) {
            this.resetCoLocatedCheckUpState(protagonist, currentData, false);
        }

        (async () => {
            const turnData = await this.attachLiveFrontCameraSnapshot(
                currentData,
                protagonist,
                isDetected ? 'Real-time presence' : 'Real-time departure',
            );
            if (this.currentLockEpoch !== lockEpoch || this.wasStopped || !this.isSessionActive(expectedSessionId)) {
                return currentData;
            }
            return this.runSequence(turnData, undefined, { skipAmbientNarration: true, lockEpoch });
        })()
            .catch((e) => console.warn(`Real-time ${isDetected ? 'presence' : 'departure'} turn sequence failed:`, e))
            .finally(() => {
                const isStillOwner = this.currentLockEpoch === lockEpoch;
                if (isStillOwner) {
                    visualPerceptionEngine.resetAccumulatedMotion();
                    audioPerceptionEngine.resetAccumulatedAudio();
                }
                this.releaseLockIfCurrent(lockEpoch);
                if (isStillOwner && this.isSessionActive(expectedSessionId)) {
                    this.resetAutonomousPacing();
                }
            });
    }

    public handleFaceMotion(accumulatedMotion: number): void {
        if (!this.deps || this.deps.isMultiplayerClient) return;
        if (this.isGenerating) return;
        const state = useChatStore.getState();
        const currentData = state.interactionData;
        if (!currentData || !currentData.profile?.realTimeMode) return;
        const hasActiveModel = Boolean(state.selectedLanguageModel || state.activeLanguageModelStrategy);
        if (!hasActiveModel) return;

        const now = Date.now();
        const minCooldown = resolveRealTimeIntervalMs(currentData.profile.realTimeInteractionIntervalMs);
        if (now - this.lastFaceMotionCheckAt < minCooldown) return;
        this.lastFaceMotionCheckAt = now;

        const sampled = this.sampleRealTimeObserver(currentData, 'visual');
        if (!sampled) return;

        const gaze = visualPerceptionEngine.getGazeState();
        const isFreshGaze = gaze.updatedAt > 0 && (now - gaze.updatedAt <= 5000);
        let gazeMotionMultiplier = 1.0;
        if (isFreshGaze) {
            if (gaze.mode === 'eye_contact') gazeMotionMultiplier = 1.5;
            else if (gaze.mode === 'looking_down') gazeMotionMultiplier = 0.35;
            else if (gaze.mode === 'looking_away') gazeMotionMultiplier = 0.65;
        }

        const sensoryPoints = 0.35 * accumulatedMotion * gazeMotionMultiplier * sampled.sensitivity;
        const triggered = this.evaluateSensoryEvent(sampled.character, sensoryPoints, currentData, sampled.timelineId);
        if (!triggered) return;

        const expectedSessionId = currentData.id;
        if (!this.acquireLock(true)) return;
        const lockEpoch = this.currentLockEpoch;
        const protagonist = this.getLocalProtagonist(currentData);

        (async () => {
            const turnData = await this.attachLiveFrontCameraSnapshot(currentData, protagonist, 'Real-time visual motion');
            if (this.currentLockEpoch !== lockEpoch || this.wasStopped || !this.isSessionActive(expectedSessionId)) {
                return currentData;
            }
            return this.runSequence(turnData, undefined, { skipAmbientNarration: true, lockEpoch });
        })()
            .catch((e) => console.warn('Real-time visual motion turn sequence failed:', e))
            .finally(() => {
                const isStillOwner = this.currentLockEpoch === lockEpoch;
                if (isStillOwner) {
                    visualPerceptionEngine.resetAccumulatedMotion();
                    audioPerceptionEngine.resetAccumulatedAudio();
                }
                this.releaseLockIfCurrent(lockEpoch);
                if (isStillOwner && this.isSessionActive(expectedSessionId)) {
                    this.resetAutonomousPacing();
                }
            });
    }

    public handleVisualShutter(shutterType: VisualShutterType): void {
        if (!this.deps || this.deps.isMultiplayerClient) return;
        if (this.isGenerating) return;
        const state = useChatStore.getState();
        const currentData = state.interactionData;
        if (!currentData || !currentData.profile?.realTimeMode) return;
        const hasActiveModel = Boolean(state.selectedLanguageModel || state.activeLanguageModelStrategy);
        if (!hasActiveModel) return;

        const now = Date.now();
        const minCooldown = resolveRealTimeIntervalMs(currentData.profile.realTimeInteractionIntervalMs);
        if (now - this.lastVisualShutterCheckAt < minCooldown) return;
        this.lastVisualShutterCheckAt = now;

        const sampled = this.sampleRealTimeObserver(currentData, 'visual');
        if (!sampled) return;

        const basePoints = SHUTTER_SENSORY_POINTS[shutterType] ?? 2.5;
        const sensoryPoints = basePoints * sampled.sensitivity;
        const triggered = this.evaluateSensoryEvent(sampled.character, sensoryPoints, currentData, sampled.timelineId);
        if (!triggered) return;

        const expectedSessionId = currentData.id;
        if (!this.acquireLock(true)) return;
        const lockEpoch = this.currentLockEpoch;
        const protagonist = this.getLocalProtagonist(currentData);

        // Active engagement shutters reset unreciprocated check-up escalation; passive sleep/away shutters do not
        if (protagonist && ACTIVE_ENGAGEMENT_SHUTTERS.has(shutterType)) {
            this.resetCoLocatedCheckUpState(protagonist, currentData, false);
        }

        (async () => {
            const turnData = await this.attachLiveFrontCameraSnapshot(
                currentData,
                protagonist,
                `Real-time visual shutter (${shutterType})`,
            );
            if (this.currentLockEpoch !== lockEpoch || this.wasStopped || !this.isSessionActive(expectedSessionId)) {
                return currentData;
            }
            return this.runSequence(turnData, undefined, { skipAmbientNarration: true, lockEpoch });
        })()
            .catch((e) => console.warn(`Real-time visual shutter (${shutterType}) turn sequence failed:`, e))
            .finally(() => {
                const isStillOwner = this.currentLockEpoch === lockEpoch;
                if (isStillOwner) {
                    visualPerceptionEngine.resetAccumulatedMotion();
                    audioPerceptionEngine.resetAccumulatedAudio();
                }
                this.releaseLockIfCurrent(lockEpoch);
                if (isStillOwner && this.isSessionActive(expectedSessionId)) {
                    this.resetAutonomousPacing();
                }
            });
    }

    public handleAudioSpike(detectedEvent: string, eventConfidence = 1.0): void {
        if (!this.deps || this.deps.isMultiplayerClient) return;
        if (this.isGenerating) return;
        const state = useChatStore.getState();
        const currentData = state.interactionData;
        if (!currentData || !currentData.profile?.realTimeMode) return;
        const hasActiveModel = Boolean(state.selectedLanguageModel || state.activeLanguageModelStrategy);
        if (!hasActiveModel) return;

        const now = Date.now();
        const minCooldown = resolveRealTimeIntervalMs(currentData.profile.realTimeInteractionIntervalMs);
        if (now - this.lastAudioEventCheckAt < minCooldown) return;
        this.lastAudioEventCheckAt = now;

        const sampled = this.sampleRealTimeObserver(currentData, 'audio');
        if (!sampled) return;

        const gaze = visualPerceptionEngine.getGazeState();
        const isFreshGaze = gaze.updatedAt > 0 && (now - gaze.updatedAt <= 5000);
        const isPassiveSleepCue = detectedEvent === 'snore';

        let gazeAudioMultiplier = 1.0;
        if (isFreshGaze && !isPassiveSleepCue) {
            if (gaze.mode === 'eye_contact') gazeAudioMultiplier = 1.5;
            else if (gaze.mode === 'looking_down') gazeAudioMultiplier = 0.5;
            else if (gaze.mode === 'looking_away') gazeAudioMultiplier = 0.7;
        }

        const sensoryPoints = 0.45 * eventConfidence * gazeAudioMultiplier * sampled.sensitivity;
        const triggered = this.evaluateSensoryEvent(sampled.character, sensoryPoints, currentData, sampled.timelineId);
        if (!triggered) return;

        const expectedSessionId = currentData.id;
        if (!this.acquireLock(true)) return;
        const lockEpoch = this.currentLockEpoch;
        const protagonist = this.getLocalProtagonist(currentData);

        (async () => {
            const turnData = await this.attachLiveFrontCameraSnapshot(
                currentData,
                protagonist,
                `Real-time acoustic (${detectedEvent})`,
            );
            if (this.currentLockEpoch !== lockEpoch || this.wasStopped || !this.isSessionActive(expectedSessionId)) {
                return currentData;
            }
            return this.runSequence(turnData, undefined, { skipAmbientNarration: true, lockEpoch });
        })()
            .catch((e) => console.warn(`Real-time audio event (${detectedEvent}) turn sequence failed:\n`, e))
            .finally(() => {
                const isStillOwner = this.currentLockEpoch === lockEpoch;
                if (isStillOwner) {
                    visualPerceptionEngine.resetAccumulatedMotion();
                    audioPerceptionEngine.resetAccumulatedAudio();
                }
                this.releaseLockIfCurrent(lockEpoch);
                if (isStillOwner && this.isSessionActive(expectedSessionId)) {
                    this.resetAutonomousPacing();
                }
            });
    }
}

export const chatSessionCoordinator = new ChatSessionCoordinator();