// src/frontend_src/services/ChatSessionCoordinator.ts

import {
    useRuntimeStore,
    registerRuntimeServiceHooks,
} from '../hooks/useRuntimeStore';
import { useGenerationStore } from '../hooks/useGenerationStore';
import { CharacterActor, type TurnExecutionParams } from './CharacterActor';
import { CharacterMind, findCompanions, isCheckUpSchedulingEnabled } from './CharacterMind';
import { CharacterSoul } from './CharacterSoul';
import { runTurnSequence } from './InteractionOrchestrator';
import { getLanguageModelStrategyEngine } from './LanguageModelStrategyEngine';
import { getLanguageModelEngine } from './LanguageModelEngine';
import { getTextToSpeechModelEngine } from './TextToSpeechModelEngine';
import { getSpeechToTextModelEngine } from './SpeechToTextModelEngine';
import { getImageGenerationModelEngine } from './ImageGenerationModelEngine';
import { getVideoGenerationModelEngine } from './VideoGenerationModelEngine';
import {
    getDecisionModelEngine,
    type DecisionImageInput,
    type DecisionQuestion,
} from './DecisionModelEngine';
import {
    getApplicationProgrammingInterfaceEngine,
    type ApplicationProgrammingInterfaceRequest,
    type ApplicationProgrammingInterfaceResult,
} from './ApplicationProgrammingInterfaceEngine';
import {
    processPendingToolActions,
    processTimeTravelPendingActions,
    completeFutureTimeTravelArrival,
    landStrandedTravellers,
    executeTool,
    type ToolExecutionContext,
} from './ToolExecutor';
import { parseSlashCommand } from './ToolInvocationParser';
import { StreamingVoiceTracker } from './StreamingVoiceTracker';
import { sentimentAnalysisEngine } from './SentimentAnalysisEngine';
import { notSafeForWorkEngine } from './NotSafeForWorkEngine';
import { speculativeMarkovEngine } from './SpeculativeMarkovEngine';
import { runSummarization } from './SummarizationEngine';
import { frontCameraEngine } from './FrontCameraEngine';
import { visualPerceptionEngine } from './VisualPerceptionEngine';
import { audioPerceptionEngine } from './AudioPerceptionEngine';
import { screenPerceptionEngine } from './ScreenPerceptionEngine';
import { sceneEngine, hasAnySceneGenerationCapability } from './SceneEngine';
import { detectContext, composeFallbackSentence } from '../ambientNarration/composer';
import { createMessage } from '../utilities/messageLogic';
import {
    addMessageToInteractionData,
    updatePartialMessageInInteractionData,
    resolveApplicationProgrammingInterfaceMessageInInteractionData,
    registerMessageNsfwAnalyzer,
} from '../utilities/interactionDataLogic';
import {
    getCurrentLocationId,
    getCurrentLocation,
    getCoLocatedParticipants,
} from '../utilities/locationLogic';
import {
    getGlobalMessageHistory,
    getLocalMessageHistory,
    getCharacterTimelineKey,
    parseCharacterTimelineKey,
    normalizeTimelineId,
    getMaxCharacterTimelineId,
    resolveTimelineId,
    getMessageByIdFromInteractionData,
    findLatestMessageFromInteractionData,
    getCharacterTimelineInstances,
    type CharacterTimelineInstance,
} from '../utilities/timelineLogic';
import { detectName } from '../utilities/nameDetection';
import { buildDecisionMultimodalContext } from '../utilities/promptLogic';
import {
    evaluateAutoResumeSignals,
    injectStopSignals,
    broadcastToolStateChanges,
    hasText,
    NO_ARG_TOOLS,
    HOST_ONLY_TOOLS,
    finalizeMessageById,
    calculateLatencyFactor,
} from '../utilities/chatSessionLogic';
import {
    computeModulatedStaminaRegenerationAmounts,
    computeChatStaminaConsumptionCost,
    computeMovementCost,
    getLiveChatStaminaRatio,
    countParagraphs,
    STEVENS_SOUND_PRESSURE_EXPONENT,
    HELDNER_VOICELESS_STOP_SILENCE_MS,
    JEFFERSON_CONVERSATIONAL_LAPSE_MS,
    computeRealismEventSensoryPoints,
    stepOrnsteinUhlenbeckSensoryScore,
    computeBargeInInterruptProbability,
    computePostDeliveryCheckUpDelayMs,
    computeSilentReadingDurationMs,
} from '../utilities/characterRealismLogic';
import {
    generateChatStaminaForInteractionData,
    generateActionStaminaForInteractionData,
    consumeChatStaminaForMessage,
    getEffectiveUseFrontCameraImage,
    getEffectiveCharacterStatistic,
    getEffectiveCharacterStatistics,
} from '../utilities/characterLogic';
import {
    saveRawInteractionData,
    saveRawModelUsageData,
    loadRawInteractionData,
} from '../storages/serverStorage';
import {
    registerFilesInHistories,
    sliceFileHistoriesUpToTimestamp,
} from '../utilities/fileHistoryLogic';
import { learnFromUserMessage, findProtagonistReferenceMessage } from './ActionFormatEngine';
import { defaultInputStrategy } from '../dictionaries/defaults';
import {
    toolCallStartString,
    toolCallEndString,
    toolResultStartString,
    toolResultEndString,
    timelineIdSeparator,
    segmentMarkerStartString,
    segmentMarkerEndString,
    interruptStartString,
    interruptEndString,
} from '../dictionaries/stringList';
import { findActiveThinkEndToken } from '../dictionaries/modelTemplates';
import {
    type PersistedJobCampaignData,
    deriveInstantScoutParams,
    extractRadiusKmFromQueryText,
    loadPersistedJobCampaign,
    readEquippedResumeText,
    resolveJobApiSourceMetadata,
    resolveScoutLocationFromEngine,
    savePersistedJobCampaignToHistories,
} from '../utilities/jobBrowserLogic';
import type {
    ApplicationProgrammingInterface,
    ApplicationProgrammingInterfaceKeyContainer,
    ApplicationProgrammingInterfaceMessage,
    ApplicationProgrammingInterfaceOrganization,
    Character,
    InteractionData,
    PromptBlock,
    LanguageModel,
    Voice,
    textType,
    ChatMessage,
    WhisperMessage,
    ToolMessage,
    HistoryMessage,
    NarrationMessage,
    TextMessage,
    InteractionMessage,
    promptBlockType,
    tool,
    ToolPermissions,
    ScreenShutterType,
    VisualShutterType,
    JobApiSource,
    JobItem,
    JobScheduleType,
    JobSearchProvider,
    JobSeniorityLevel,
    JobTenureType,
    WorkArrangement,
} from '../types';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';
import { sanitizeToolSyntax, sanitizeThinkingSyntax } from '../utilities/promptSyntax';
import { getParticipantTag } from '../utilities/participantNaming';
import { weightedSample } from '../utilities/randomSampling';
import { getUniversalMessageFilterFlags } from '../utilities/messageFilterLogic';
import { findReachableLocationByRegularExpression } from '../utilities/securityLogic';
import {
    normalizeRadiusKm,
    resolveSearchCountryIso,
    getJobFingerprint,
    formatScoutedJobsApiResultSummary,
} from '../utilities/jobParsingLogic';

const ALL_SCOUTABLE_JOB_SOURCES: readonly JobApiSource[] = [
    'JSearch',
    'Google Jobs',
    'LinkedIn Jobs',
    'Indeed Jobs',
    'Glassdoor Jobs',
];

function resolveActiveApiKeyContainer(): ApplicationProgrammingInterfaceKeyContainer | null {
    const chatState = useRuntimeStore.getState();
    if (chatState.selectedApplicationProgrammingInterfaceKeyContainer) {
        return chatState.selectedApplicationProgrammingInterfaceKeyContainer;
    }
    if (!chatState.selectedApplicationProgrammingInterfaceKeyContainerId) {
        return null;
    }
    return (
        chatState.assets.apiKeyContainers.find(
            (c) => c.id === chatState.selectedApplicationProgrammingInterfaceKeyContainerId,
        ) ?? null
    );
}

export interface CoordinatorDependencies {
    isMultiplayerClient: boolean;
    joinProtagonist: Character | null;
    requestBorrowedModel?: () => Promise<LanguageModel | null>;
    requestPeerInference?: (
        peerAccountId: string,
        modelName: string,
        promptOrMessages: Record<string, unknown>,
        onToken: (token: string) => void,
        signal?: AbortSignal,
    ) => Promise<void>;
    addToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
    onMessageBroadcast?: (message: HistoryMessage) => void;
    onStateBroadcast?: (state: Partial<InteractionData>) => void;
    getToolPermissions?: () => ToolPermissions;
    requestToolPermission?: (character: Character, toolType: tool, args: string) => Promise<boolean>;
    cancelPendingToolPermission?: () => void;
}

interface DeferredCheckUpRecord {
    sessionId: string;
    character: Character;
    timelineId: number | undefined;
    messageId: string | undefined;
    responseText: string;
    turnStartedAt: number;
    isResumingExistingMessage?: boolean;
}

interface SingleTurnExecutionResult {
    data: InteractionData;
    producedResponse: boolean;
    wasVoiced: boolean;
    deferredSceneCheckUp: DeferredCheckUpRecord | null;
}

type RecordCheckUpStateParams = {
    character: Character;
    data: InteractionData;
    responseText: string;
    turnStartedAt: number;
    turnEndedAt: number;
    wasVoiced: boolean;
    additionalMediaDurationMs: number;
    staminaConsumed?: boolean;
    isResumingExistingMessage?: boolean;
    signal?: AbortSignal;
    timelineId?: number;
};

function resolveRealTimeIntervalMs(intervalMs?: number): number {
    if (typeof intervalMs !== 'number' || !Number.isFinite(intervalMs) || intervalMs <= 0) {
        return JEFFERSON_CONVERSATIONAL_LAPSE_MS;
    }
    return intervalMs;
}

const AMBIENT_SYSTEM_PROMPT =
    'You are an ambient narration engine for a roleplay chat. Your ONLY job is to write a single short sentence (1-2 sentences max) describing the environment, atmosphere, or sensory details of the current moment. You must NOT write dialogue, character actions, thoughts, or advance the plot. You describe only the physical space, sounds, light, temperature, weather, and mood of the setting. Write in third person, present tense. Output ONLY the narration text with no preamble, no quotes, no markdown.';

const CHECK_UP_DECISION_EXCLUDED_BLOCKS: ReadonlySet<promptBlockType | string> = new Set([
    'Chat History',
    'Chat History With Timestamps',
    'Text Injection',
    'Tool Instructions',
    'Tool Message Instructions',
    'View-Specific Instructions',
    'Paragraph Count Instructions',
    'Pattern Removal',
    'Repetition Removal',
    'Anti-Repetition Nudge',
    'Dialogue Prompt',
    'Starter Prompt',
    'Meta Think Instructions',
    'Think Instructions',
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

const SCREEN_SHUTTER_SENSORY_POINTS: Record<ScreenShutterType, number> = {
    screen_scene_change: 2.6,
    screen_activity_settle: 2.2,
};

const CHECK_UP_DECISION_TIMEOUT_MS = 5000;
// How long an unsent draft holds the timers after its last keystroke.
const DRAFT_HOLD_MS = 15000;

// Leads the block that holds the unsaid rest of an interrupted sentence.
const INTERRUPT_INDICATOR = `${segmentMarkerStartString}Interrupted${segmentMarkerEndString}`;
// What StreamingVoiceTracker appends to a cut-off reply: a dash, then any quote or emphasis it closed.
const CUT_OFF_SUFFIX_REGEX = /—"?\*?$/;
// Up to the first sentence end or line break, otherwise everything that is left.
const SENTENCE_REMAINDER_REGEX =
    /^[\s\S]*?(?:(?:(?<![.…])\.(?![.…])|[!?]+)["'”’)\]*_]*(?=\s|$)|[。！？]+["'”’)\]」』】*_]*|(?:…|\.{2,})["'”’)\]*_]*(?=\s+["“‘*([]?\p{Lu}|\s*$)|(?=\r?\n)|$)/u;

/** The interrupt block to store after the spoken text, or '' if the sentence had nothing left to say. */
function buildInterruptBlock(fullRawText: string, spokenText: string): string {
    const spoken = spokenText.replace(CUT_OFF_SUFFIX_REGEX, '');
    if (spoken === spokenText || !fullRawText.startsWith(spoken)) return '';

    const remainder = fullRawText.slice(spoken.length).match(SENTENCE_REMAINDER_REGEX)?.[0] ?? '';
    if (!/[\p{L}\p{N}]/u.test(remainder)) return '';

    const cutOffText = remainder.replace(/^[\s.,;:!?]+/, '').trimEnd();
    return `${interruptStartString}${INTERRUPT_INDICATOR} ${cutOffText}${interruptEndString}`;
}

function replaceMessageText(data: InteractionData, messageId: string, text: string): InteractionData {
    const updatedAt = Date.now();
    const newHistories = { ...data.interactionHistories };
    for (const [locId, msgs] of Object.entries(newHistories)) {
        const idx = msgs.findIndex((m) => m.id === messageId && hasText(m));
        if (idx === -1) continue;
        newHistories[locId] = [...msgs];
        newHistories[locId][idx] = {
            ...(msgs[idx] as TextMessage),
            text,
            lastUpdatedTimestamp: updatedAt,
        };
        break;
    }
    return { ...data, interactionHistories: newHistories, lastUpdatedTimestamp: updatedAt };
}

function formatCharacterNameWithAliases(char: Character, timelineId?: number): string {
    const aliases = (char.aliases || []).map((a) => a.trim()).filter(Boolean);
    const base =
        aliases.length === 0 ? char.name : `${char.name} (also known as: ${aliases.join(', ')})`;
    const norm = normalizeTimelineId(timelineId);
    return norm !== undefined ? `${base} (${timelineIdSeparator}${norm})` : base;
}

class ChatSessionCoordinator {
    private isGenerating = false;
    private isRealTimeTurn = false;
    private currentLockEpoch = 0;
    private abortController: AbortController | null = null;
    private activeCheckUpControllers = new Set<AbortController>();
    private replyTimingController: AbortController | null = null;
    private draftHoldUntil = 0;
    private voiceTracker: StreamingVoiceTracker | null = null;
    private backgroundVoiceTracker: StreamingVoiceTracker | null = null;
    private backgroundVoiceMeta: DeferredCheckUpRecord | null = null;
    private pendingInterruptedCheckUp:
        | (DeferredCheckUpRecord & {
              wasVoiced: boolean;
              staminaConsumed: boolean;
          })
        | null = null;
    private wasStopped = false;
    private isSkippingThinking = false;
    private pendingSkipText: string | null = null;
    private activeMessageId: string | null = null;
    private activeTurnStartedAt = 0;
    private perceptualFloorReadyAt = 0;
    private activeSceneMediaUntil = 0;
    private sceneMediaTimer: ReturnType<typeof setTimeout> | null = null;
    private lastFaceMotionCheckAt = 0;
    private lastAudioEventCheckAt = 0;
    private lastVisualShutterCheckAt = 0;
    private lastScreenDeltaCheckAt = 0;
    private lastScreenShutterCheckAt = 0;
    private deps!: CoordinatorDependencies;

    // Active turn interruption state (Bayesian competing weights + Decision Model posterior)
    private activeSpeaker: Character | null = null;
    private activeSpeakerTimelineId: number | undefined = undefined;
    private activeTurnYieldDmProb = 0.5;
    private activeTurnHoldDmProb = 0.5;
    private isEvaluatingInterruptibility = false;
    private lastEvaluatedInterruptMessageId: string | null = null;

    // Pre-emptive pre-text streaming suspension state
    private isStreamingSuspended = false;
    private suspendedTextBuffer: string | null = null;
    private onSuspensionRelease: ((text: string) => void) | null = null;

    // Sensory accumulation and leaky trigger score thresholds per (characterId, timelineId)
    private currentInteractionDataId: string | null = null;
    private sensoryScores: Record<string, number> = {};
    private lastSensoryUpdateAt: Record<string, number> = {};
    private triggerScoreThresholds: Record<string, number> = {};
    private lastResponseEndAt: Record<string, number> = {};
    private lastRealTimeSequenceEndAt = 0;

    private characterActor = new CharacterActor();
    private characterMind = new CharacterMind();
    private characterSoul = new CharacterSoul();

    /** Departures whose jump is being played right now. */
    private travellingDepartureIds = new Set<string>();

    public setDependencies(deps: CoordinatorDependencies) {
        this.deps = deps;

        getSpeechToTextModelEngine().setBargeInCallbacks({
            onCandidateSpeechChange: (isCandidateActive) => {
                this.setStreamingSuspensionActive(isCandidateActive);
            },
            onConfirmedSpeechStart: () => this.handleConfirmedSpeechStart(),
            onSpeechRecordingStart: () => {
                this.clearSceneMediaTimer();
                this.syncPerceptionSuppression(true);
                if (this.isGenerating || this.backgroundVoiceTracker) {
                    this.handleVoiceInterruption();
                }
            },
            onBargeInUtteranceSettled: (sentMessage) => {
                this.handleBargeInUtteranceSettled(sentMessage);
            },
            onDuckChange: (ducked, duckGainRatio) => {
                this.voiceTracker?.setDucking(ducked, duckGainRatio);
                this.backgroundVoiceTracker?.setDucking(ducked, duckGainRatio);
            },
            onHazardRoll: (params) => this.evaluateVoiceInterruptionHazard(params),
        });
    }

    public setupPeerInference() {
        const engineInstance = getLanguageModelEngine();
        if (typeof engineInstance.setPeerInferenceHandler === 'function') {
            if (this.deps.requestPeerInference) {
                engineInstance.setPeerInferenceHandler(
                    async (
                        modelId: string,
                        prompt: Record<string, unknown>,
                        onToken: (token: string) => void,
                        signal?: AbortSignal,
                    ) => {
                        if (modelId.startsWith('borrowed-')) {
                            const parts = modelId.split('-');
                            const ownerAccountId = parts.at(1);
                            if (ownerAccountId && this.deps.requestPeerInference) {
                                await this.deps.requestPeerInference(
                                    ownerAccountId,
                                    modelId,
                                    prompt,
                                    onToken,
                                    signal,
                                );
                                return true;
                            }
                        }
                        return false;
                    },
                );
            } else {
                engineInstance.setPeerInferenceHandler(undefined);
            }
        }
    }

    private isSessionActive(expectedSessionId?: string | null): boolean {
        if (!expectedSessionId) return true;
        return useRuntimeStore.getState().interactionData?.id === expectedSessionId;
    }

    private isUserSpeechBusy(): boolean {
        const stt = getSpeechToTextModelEngine();
        return stt.getIsRecording() || stt.getIsTranscribing();
    }

    private cancelPendingCheckUpEvaluations(): void {
        if (this.activeCheckUpControllers.size === 0) return;
        for (const ctrl of this.activeCheckUpControllers) {
            ctrl.abort();
        }
        this.activeCheckUpControllers.clear();
    }

    private dispatchBackgroundCheckUpState(params: Omit<RecordCheckUpStateParams, 'signal'>): void {
        if (!params.data.profile?.proactiveMode) {
            this.syncSession(params.data.id);
            const charKey = getCharacterTimelineKey(params.character.id, params.timelineId);
            this.lastResponseEndAt[charKey] = params.turnEndedAt;
            return;
        }

        const ctrl = new AbortController();
        this.activeCheckUpControllers.add(ctrl);
        const sessionId = params.data.id;

        void this.recordCheckUpState({
            ...params,
            signal: ctrl.signal,
        })
            .catch((e) => {
                if (!ctrl.signal.aborted) {
                    console.warn(
                        '[ChatSessionCoordinator] Background proactive check-up evaluation failed:',
                        e,
                    );
                }
            })
            .finally(() => {
                this.activeCheckUpControllers.delete(ctrl);
                if (
                    !ctrl.signal.aborted &&
                    this.isSessionActive(sessionId) &&
                    !this.isPerceptualOutputActive()
                ) {
                    this.resetProactivePacing();
                }
            });
    }

    private clearSceneMediaTimer(): void {
        this.activeSceneMediaUntil = 0;
        if (this.sceneMediaTimer !== null) {
            clearTimeout(this.sceneMediaTimer);
            this.sceneMediaTimer = null;
        }
    }

    private scheduleSceneMediaCompletion(durationMs: number, expectedSessionId: string): void {
        this.clearSceneMediaTimer();
        if (!(durationMs > 0)) return;
        const now = Date.now();
        this.activeSceneMediaUntil = now + durationMs;
        this.syncPerceptionSuppression(true);
        this.sceneMediaTimer = setTimeout(() => {
            this.sceneMediaTimer = null;
            this.activeSceneMediaUntil = 0;
            this.syncPerceptionSuppression();
            if (this.isSessionActive(expectedSessionId) && !this.isPerceptualOutputActive()) {
                this.resetBackgroundPacing();
            }
        }, durationMs);
    }

    /**
     * True whenever ANY AI output, scene video playback, or user speech capture is perceptually in flight:
     * - LLM turn generation (`this.isGenerating`)
     * - User speech recording or transcription (`this.isUserSpeechBusy()`)
     * - Foreground, `'continue'` background, or Scene-deferred WebAudio TTS playback (`isNarrating`)
     * - Active image/video scene synthesis (`sceneEngine.getIsGeneratingScene()`)
     * - Active generated scene video playback (`now < this.activeSceneMediaUntil`)
     */
    private isPerceptualOutputActive(now = Date.now()): boolean {
        return (
            this.isGenerating ||
            this.isUserSpeechBusy() ||
            Boolean(this.backgroundVoiceTracker) ||
            useGenerationStore.getState().isNarrating ||
            sceneEngine.getIsGeneratingScene() ||
            now < this.activeSceneMediaUntil
        );
    }

    private isPerceptionTriggerBlocked(now = Date.now()): boolean {
        return this.isPerceptualOutputActive(now) || now < this.perceptualFloorReadyAt;
    }

    syncPerceptionSuppression(forceSuppressed?: boolean): void {
        const suppressed = forceSuppressed ?? this.isPerceptualOutputActive();
        visualPerceptionEngine.setTriggerSuppressed(suppressed);
        audioPerceptionEngine.setTriggerSuppressed(suppressed);
        screenPerceptionEngine.setTriggerSuppressed(suppressed);
    }

    /**
     * Synchronizes perceptual floor hold-off and clean baseline re-seeding across
     * VisualPerceptionEngine, AudioPerceptionEngine, ScreenPerceptionEngine, and coordinator cooldowns.
     */
    private anchorPerceptualFloorState(
        holdOffMs: number,
        options?: { forceReset?: boolean; hadAudioOutput?: boolean },
    ): void {
        if (options?.forceReset) {
            this.perceptualFloorReadyAt = 0;
            this.lastFaceMotionCheckAt = 0;
            this.lastAudioEventCheckAt = 0;
            this.lastVisualShutterCheckAt = 0;
            this.lastScreenDeltaCheckAt = 0;
            this.lastScreenShutterCheckAt = 0;
            visualPerceptionEngine.anchorPerceptualFloor(0);
            audioPerceptionEngine.anchorPerceptualFloor(0);
            screenPerceptionEngine.anchorPerceptualFloor(0);
            return;
        }

        const now = Date.now();
        const extra = Number.isFinite(holdOffMs) && holdOffMs > 0 ? holdOffMs : 0;
        const audioExtra = options?.hadAudioOutput
            ? extra > HELDNER_VOICELESS_STOP_SILENCE_MS
                ? extra
                : HELDNER_VOICELESS_STOP_SILENCE_MS
            : extra;
        const effectiveExtra = audioExtra > extra ? audioExtra : extra;

        const readyAt = now + effectiveExtra;
        if (readyAt > this.perceptualFloorReadyAt) {
            this.perceptualFloorReadyAt = readyAt;
        }

        visualPerceptionEngine.anchorPerceptualFloor(extra);
        audioPerceptionEngine.anchorPerceptualFloor(audioExtra);
        screenPerceptionEngine.anchorPerceptualFloor(extra);
    }

    private abortAuxiliaryModelEngines(): void {
        getApplicationProgrammingInterfaceEngine().abortAllInFlight();
        getTextToSpeechModelEngine().abortAllInFlight();
        getDecisionModelEngine().abortAllInFlight();
        getImageGenerationModelEngine().abortAllInFlight();
        getVideoGenerationModelEngine().abortAllInFlight();
    }

    private stampMessageCompletionTimestamp(
        data: InteractionData,
        messageId: string | undefined,
        completedAt: number,
    ): InteractionData {
        if (!messageId) return data;
        let mutated = false;
        const newHistories: Record<string, HistoryMessage[]> = {};

        for (const [locId, msgs] of Object.entries(data.interactionHistories || {})) {
            const idx = msgs.findIndex((m) => m.id === messageId);
            if (idx !== -1) {
                const updatedMsgs = [...msgs];
                updatedMsgs[idx] = {
                    ...updatedMsgs[idx],
                    lastUpdatedTimestamp: completedAt,
                };
                newHistories[locId] = updatedMsgs;
                mutated = true;
            } else {
                newHistories[locId] = msgs;
            }
        }

        if (!mutated) return data;
        return {
            ...data,
            interactionHistories: newHistories,
            lastUpdatedTimestamp: completedAt,
        };
    }

    /**
     * Controls the suspension of the on-screen text stream during candidate voice detections.
     */
    private setStreamingSuspensionActive(active: boolean): void {
        if (this.isStreamingSuspended === active) return;
        this.isStreamingSuspended = active;

        if (!active) {
            const buffered = this.suspendedTextBuffer;
            this.suspendedTextBuffer = null;
            if (buffered && this.onSuspensionRelease) {
                this.onSuspensionRelease(buffered);
            }
        } else {
            this.suspendedTextBuffer = null;
        }
    }

    private captureInterruptedTurnContext(
        stateData: InteractionData | null,
        truncatedTextOverride: string | undefined,
        wasVoiced: boolean,
    ): void {
        if (!stateData || !stateData.profile?.proactiveMode) {
            this.pendingInterruptedCheckUp = null;
            return;
        }

        if (this.activeSpeaker) {
            const genState = useGenerationStore.getState();
            const targetMsg = this.activeMessageId
                ? getMessageByIdFromInteractionData(stateData, this.activeMessageId)?.message
                : undefined;
            const existingText = targetMsg && hasText(targetMsg) ? targetMsg.text : '';
            const finalSpokenText =
                truncatedTextOverride !== undefined
                    ? truncatedTextOverride
                    : genState.streamingText || existingText;

            this.pendingInterruptedCheckUp = {
                sessionId: stateData.id,
                character: this.activeSpeaker,
                timelineId: this.activeSpeakerTimelineId,
                messageId: this.activeMessageId ?? undefined,
                responseText: finalSpokenText,
                turnStartedAt: this.activeTurnStartedAt || Date.now(),
                wasVoiced,
                staminaConsumed: false,
            };
        } else if (this.backgroundVoiceMeta && this.backgroundVoiceMeta.sessionId === stateData.id) {
            this.pendingInterruptedCheckUp = {
                ...this.backgroundVoiceMeta,
                wasVoiced: true,
                staminaConsumed: true,
            };
        }
    }

    /**
     * Invoked by SpeechToTextModelEngine the exact moment a barge-in utterance finishes transcribing
     * or is discarded. If `sentMessage === false` (e.g. throat-clear, sigh, empty transcription),
     * anchors the perceptual floor and schedules the interrupted AI character's proactive check-up.
     */
    private handleBargeInUtteranceSettled(sentMessage: boolean): void {
        const interrupted = this.pendingInterruptedCheckUp;
        this.pendingInterruptedCheckUp = null;

        if (sentMessage) return;

        this.anchorPerceptualFloorState(HELDNER_VOICELESS_STOP_SILENCE_MS, {
            hadAudioOutput: Boolean(interrupted?.wasVoiced),
        });
        this.syncPerceptionSuppression();

        const latestData = useRuntimeStore.getState().interactionData;
        if (!interrupted || !latestData || latestData.id !== interrupted.sessionId) {
            if (!this.isPerceptualOutputActive()) {
                this.resetBackgroundPacing();
            }
            return;
        }

        const settledAt = Date.now();
        const stampedData = this.stampMessageCompletionTimestamp(
            latestData,
            interrupted.messageId,
            settledAt,
        );
        if (stampedData !== latestData) {
            useRuntimeStore.setState({ interactionData: stampedData });
            saveRawInteractionData(stampedData).catch(console.warn);
        }

        this.dispatchBackgroundCheckUpState({
            character: interrupted.character,
            data: stampedData,
            responseText: interrupted.responseText,
            turnStartedAt: interrupted.turnStartedAt,
            turnEndedAt: settledAt,
            wasVoiced: interrupted.wasVoiced,
            additionalMediaDurationMs: 0,
            staminaConsumed: interrupted.staminaConsumed,
            isResumingExistingMessage: interrupted.isResumingExistingMessage,
            timelineId: interrupted.timelineId,
        });

        if (this.isSessionActive(interrupted.sessionId) && !this.isPerceptualOutputActive()) {
            this.resetAutonomousPacing();
        }
    }

    /**
     * Called as soon as 4 coincident frames (~128ms) confirm real user speech during an AI turn.
     */
    private handleConfirmedSpeechStart(): boolean {
        if (!this.isGenerating && !this.backgroundVoiceTracker) return false;

        const state = useRuntimeStore.getState();
        const data = state.interactionData;
        if (!data) return false;

        const behaviour = data.profile?.textGenerationBehaviourOnNarration ?? 'wait';
        if (behaviour === 'continue') return false;

        const activeTracker = this.voiceTracker ?? this.backgroundVoiceTracker;
        if (!activeTracker) {
            return false;
        }

        const playbackProgress = activeTracker.getPlaybackProgress();
        const hasAudioStartedPlaying = Boolean(
            playbackProgress &&
                (playbackProgress.completedSequenceCount > 0 || playbackProgress.progressRatio > 0),
        );

        if (!hasAudioStartedPlaying) {
            this.setStreamingSuspensionActive(false);
            this.syncPerceptionSuppression(true);
            this.captureInterruptedTurnContext(data, '', false);
            this.stopGeneration(true, '');
            return true;
        }

        return false;
    }

    private getActiveTurnBaseInterruptProbability(data: InteractionData): number {
        const speaker = this.activeSpeaker ?? this.backgroundVoiceMeta?.character ?? null;
        if (!speaker) return 0;

        const speakerTimelineId = this.activeSpeaker
            ? this.activeSpeakerTimelineId
            : this.backgroundVoiceMeta?.timelineId;

        const profile = data.profile;
        const hasScreenshotPerception = Boolean(profile?.enableScreenPerception);
        const now = Date.now();
        const gaze = visualPerceptionEngine.getGazeState();
        const isFreshGaze =
            Boolean(profile?.enableVisualPerception) &&
            gaze.updatedAt > 0 &&
            now - gaze.updatedAt <= 5000;

        return computeBargeInInterruptProbability({
            speaker,
            data,
            timelineId: speakerTimelineId,
            gazeMode: gaze.mode,
            isFreshGaze,
            hasScreenshotPerception,
            yieldDmProb: this.activeTurnYieldDmProb,
            holdDmProb: this.activeTurnHoldDmProb,
        });
    }

    private async evaluateTurnInterruptibilityWithDecisionModel(
        character: Character,
        data: InteractionData,
        currentReplyText: string,
        signal?: AbortSignal,
        timelineId?: number,
    ): Promise<void> {
        const dmEngine = getDecisionModelEngine();
        if (!dmEngine.isReady() || signal?.aborted || !this.isSessionActive(data.id)) return;

        const hasLocations = Boolean(data.locations && data.locations.length > 0);
        const charLocId = hasLocations
            ? getCurrentLocationId(data, character, timelineId)
            : undefined;
        const coLocatedOthers =
            hasLocations && charLocId !== undefined
                ? getCoLocatedParticipants(data, character, timelineId)
                : data.participants.filter((p) => p.id !== character.id);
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
            .map((m) => {
                const clean = sanitizeToolSyntax(
                    sanitizeThinkingSyntax(m.text),
                    (m as ChatMessage).toolExecutionResults,
                    true,
                ).trim();
                const fullChar = participantById.get(m.character.id) || m.character;
                return `[${formatCharacterNameWithAliases(fullChar, m.timelineId)}]: ${clean}`;
            })
            .join('\n');

        const { envStateText, images } = await buildDecisionMultimodalContext({
            data,
            character,
            timelineId,
            modelId: dmEngine.getSelectedModelId() || 'decision',
            allPromptBlocks: this.getActivePromptBlocks(data),
            allRawInteractionDataShells: useRuntimeStore.getState().interactionShells,
            excludedBlockTypes: CHECK_UP_DECISION_EXCLUDED_BLOCKS,
            signal,
            includeActiveWorkspaceImages: false,
        });
        if (signal?.aborted || !this.isSessionActive(data.id)) return;

        const cleanCurrentReply = sanitizeToolSyntax(
            sanitizeThinkingSyntax(currentReplyText),
            undefined,
            true,
        ).trim();

        const stateText = [
            envStateText,
            recentMessagesText ? `Recent Messages:\n${recentMessagesText}` : '',
            cleanCurrentReply
                ? `Current Ongoing Speech by ${character.name}:\n${cleanCurrentReply}`
                : '',
        ]
            .filter(Boolean)
            .join('\n\n');

        if (!stateText) return;

        const charIdentity = formatCharacterNameWithAliases(character, timelineId);
        const charTag = getParticipantTag(character, data.participants, timelineId);
        const hasSystemPromptInEnv = envStateText.includes(`${charTag} Prompt:`);
        const hasThinkPromptInEnv = Boolean(
            character.thinkPrompt && envStateText.includes(character.thinkPrompt),
        );

        const characterPromptParts = [
            `Character (${charTag}): ${charIdentity}`,
            !hasSystemPromptInEnv && character.systemPrompt
                ? `Character Prompt: ${character.systemPrompt}`
                : '',
            !hasThinkPromptInEnv && character.thinkPrompt
                ? `Character Thoughts: ${character.thinkPrompt}`
                : '',
        ].filter(Boolean);

        const instructions = `${characterPromptParts.join('\n')}\n\nBased on ${charIdentity}'s character prompt, emotional state, environment, recent messages, and what ${character.name} is currently saying, if the listener starts speaking right now to interrupt, will ${character.name} stop talking and yield the floor to listen, or hold the floor and continue speaking through the interruption?`;

        const timeoutCtrl = new AbortController();
        const onAbort = () => timeoutCtrl.abort();
        signal?.addEventListener('abort', onAbort, { once: true });
        const timeoutId = setTimeout(() => timeoutCtrl.abort(), CHECK_UP_DECISION_TIMEOUT_MS);

        try {
            const probabilities = await dmEngine.askChoiceProbabilities(
                stateText,
                instructions,
                {
                    yield_floor: `${charIdentity} stops speaking and yields the floor to listen to the interruption`,
                    hold_floor: `${charIdentity} holds the floor and continues speaking without yielding`,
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

            if (probabilities && !signal?.aborted && this.isSessionActive(data.id)) {
                const yieldProb = probabilities.yield_floor;
                const holdProb = probabilities.hold_floor;
                if (
                    typeof yieldProb === 'number' &&
                    typeof holdProb === 'number' &&
                    yieldProb + holdProb > 0
                ) {
                    this.activeTurnYieldDmProb = yieldProb;
                    this.activeTurnHoldDmProb = holdProb;
                }
            }
        } catch (error) {
            // Keep baseline neutral 0.5 / 0.5 on timeout or abort
            console.debug('[ChatSessionCoordinator] Interruptibility check failed, keeping the neutral baseline:', error);
        } finally {
            clearTimeout(timeoutId);
            signal?.removeEventListener('abort', onAbort);
        }
    }

    public async evaluateVoiceLineSelection(
        character: Character,
        data: InteractionData | null,
        sentence: string,
        segmentTextType: textType = 'normal',
        currentReplyText = '',
        signal?: AbortSignal,
        ...timelineArg: [timelineId?: number]
    ): Promise<Voice | undefined> {
        const voices = (character.voices ?? []).filter((v) => Boolean(v?.id?.trim()));
        if (voices.length === 0) return undefined;
        if (voices.length === 1) return voices[0];

        const activeExpression = (
            useGenerationStore.getState().currentCharacterExpression || ''
        )
            .trim()
            .toLowerCase();

        const pickFallbackVoice = (): Voice => {
            if (activeExpression) {
                const exprMatch = voices.find(
                    (v) => v.expression?.toLowerCase() === activeExpression,
                );
                if (exprMatch) return exprMatch;
            }
            const neutralMatch = voices.find((v) => v.expression?.toLowerCase() === 'neutral');
            return neutralMatch ?? voices[0];
        };

        const dmEngine = getDecisionModelEngine();
        if (!dmEngine.isReady() || signal?.aborted || (data && !this.isSessionActive(data.id))) {
            return pickFallbackVoice();
        }

        let envStateText = '';
        let recentMessagesText = '';
        let lastNMessagesCount = 0;
        let images: DecisionImageInput[] = [];
        const participantMappingLines: string[] = [];

        // Leaving the timeline out means the newest self; `undefined` is the original.
        const timelineId = data
            ? resolveTimelineId(data, character.id, timelineArg)
            : timelineArg[0];

        if (data) {
            const hasLocations = Boolean(data.locations && data.locations.length > 0);
            const charLocId = hasLocations
                ? getCurrentLocationId(data, character, timelineId)
                : undefined;
            const coLocatedOthers =
                hasLocations && charLocId !== undefined
                    ? getCoLocatedParticipants(data, character, timelineId)
                    : data.participants.filter((p) => p.id !== character.id);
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
            lastNMessagesCount = lastNMessages.length;

            recentMessagesText = lastNMessages
                .map((m) => {
                    const clean = sanitizeToolSyntax(
                        sanitizeThinkingSyntax(m.text),
                        (m as ChatMessage).toolExecutionResults,
                        true,
                    ).trim();
                    const fullChar = participantById.get(m.character.id) || m.character;
                    return `[${formatCharacterNameWithAliases(fullChar, m.timelineId)}]: ${clean}`;
                })
                .join('\n');

            const multimodalCtx = await buildDecisionMultimodalContext({
                data,
                character,
                timelineId,
                modelId: dmEngine.getSelectedModelId() || 'decision',
                allPromptBlocks: this.getActivePromptBlocks(data),
                allRawInteractionDataShells: useRuntimeStore.getState().interactionShells,
                excludedBlockTypes: CHECK_UP_DECISION_EXCLUDED_BLOCKS,
                signal,
                includeActiveWorkspaceImages: true,
            });
            if (signal?.aborted || !this.isSessionActive(data.id)) return pickFallbackVoice();

            envStateText = multimodalCtx.envStateText;
            images = multimodalCtx.images;

            const protagonistIdSet = new Set(data.protagonistIds || []);
            for (const other of coLocatedOthers) {
                if (!protagonistIdSet.has(other.id)) continue;
                const fullProtagonist = participantById.get(other.id) || other;
                const protagMaxTimeline = getMaxCharacterTimelineId(data, fullProtagonist.id);
                const tag = getParticipantTag(fullProtagonist, data.participants, protagMaxTimeline);
                participantMappingLines.push(
                    `${tag}: ${formatCharacterNameWithAliases(fullProtagonist, protagMaxTimeline)} (Protagonist)`,
                );
            }
        }

        if (signal?.aborted || (data && !this.isSessionActive(data.id))) {
            return pickFallbackVoice();
        }

        const cleanCurrentReply = sanitizeToolSyntax(
            sanitizeThinkingSyntax(
                currentReplyText || useGenerationStore.getState().streamingText || '',
            ),
            undefined,
            true,
        ).trim();

        const stateText = [
            envStateText,
            recentMessagesText ? `Recent Messages:\n${recentMessagesText}` : '',
            cleanCurrentReply ? `Current Reply by ${character.name}:\n${cleanCurrentReply}` : '',
            activeExpression ? `Current Detected Emotion/Expression: ${activeExpression}` : '',
            `Target Sentence to Synthesize (${segmentTextType}): "${sentence}"`,
        ]
            .filter(Boolean)
            .join('\n\n');

        const charIdentity = formatCharacterNameWithAliases(character, timelineId);
        const charTag = data
            ? getParticipantTag(character, data.participants, timelineId)
            : 'Character';
        const hasSystemPromptInEnv = envStateText.includes(`${charTag} Prompt:`);
        const hasThinkPromptInEnv = Boolean(
            character.thinkPrompt && envStateText.includes(character.thinkPrompt),
        );

        const characterPromptParts = [
            participantMappingLines.length > 0 ? participantMappingLines.join('\n') : '',
            `Character (${charTag}): ${charIdentity}`,
            !hasSystemPromptInEnv && character.systemPrompt
                ? `Character Prompt: ${character.systemPrompt}`
                : '',
            !hasThinkPromptInEnv && character.thinkPrompt
                ? `Character Thoughts: ${character.thinkPrompt}`
                : '',
            character.voicePrompt ? `Character Voice Prompt: ${character.voicePrompt}` : '',
        ].filter(Boolean);

        const instructions = `${characterPromptParts.join('\n')}\n\nBased on ${charIdentity}'s character prompt, emotional expression, recent messages, and the Target Sentence to Synthesize, select the most fitting voice reference clip for zero-shot voice cloning.`;

        const formatVoiceOption = (v: Voice, idx: number): string => {
            const details: string[] = [];
            if (v.expression) details.push(`Expression: ${v.expression}`);
            if (v.language) details.push(`Language: ${v.language}`);
            if (v.text?.trim()) details.push(`Reference Transcript: "${v.text.trim()}"`);
            if (details.length === 0) details.push(`Voice Clip #${idx + 1} (${v.id})`);
            return details.join(' | ');
        };

        const maxChoices = Math.max(2, dmEngine.getMaxChoiceOptions(8));

        const runChoiceBatch = async (batch: Voice[]): Promise<Voice | undefined> => {
            if (batch.length === 0) return undefined;
            if (batch.length === 1) return batch[0];

            const criteria: Record<string, string> = {};
            batch.forEach((v, idx) => {
                criteria[v.id] = formatVoiceOption(v, idx);
            });

            const timeoutCtrl = new AbortController();
            const onAbort = () => timeoutCtrl.abort();
            signal?.addEventListener('abort', onAbort, { once: true });
            const timeoutId = setTimeout(() => timeoutCtrl.abort(), CHECK_UP_DECISION_TIMEOUT_MS);

            try {
                const ans = await dmEngine.askChoice(stateText, instructions, criteria, {
                    ...(images.length > 0 ? { images } : {}),
                    signal: timeoutCtrl.signal,
                    metadata: {
                        numberOfMessages: lastNMessagesCount,
                        numberOfImages: images.length,
                    },
                });
                if (ans?.choice) {
                    const matched = batch.find((v) => v.id === ans.choice);
                    if (matched) return matched;
                }
            } catch (error) {
                // Fall through to deterministic fallback on timeout or abort
                console.debug('[ChatSessionCoordinator] Decision model choice failed, using the deterministic fallback:', error);
            } finally {
                clearTimeout(timeoutId);
                signal?.removeEventListener('abort', onAbort);
            }
            return undefined;
        };

        if (voices.length <= maxChoices) {
            const chosen = await runChoiceBatch(voices);
            if (chosen) return chosen;
        } else {
            let currentRound = [...voices];
            while (currentRound.length > maxChoices && !signal?.aborted) {
                const chunks: Voice[][] = [];
                for (let i = 0; i < currentRound.length; i += maxChoices) {
                    chunks.push(currentRound.slice(i, i + maxChoices));
                }
                const winners = await Promise.all(chunks.map((chunk) => runChoiceBatch(chunk)));
                const validWinners = winners.filter((w): w is Voice => w !== undefined);
                if (validWinners.length === 0) break;
                currentRound = validWinners;
            }
            if (currentRound.length > 0 && !signal?.aborted) {
                const finalWinner = await runChoiceBatch(currentRound);
                if (finalWinner) return finalWinner;
            }
        }

        return pickFallbackVoice();
    }

    private evaluateVoiceInterruptionHazard(params: {
        frameRms: number;
        activationRmsThreshold: number;
        vadProb: number;
        frameDurationMs: number;
        referenceWindowMs: number;
    }): boolean {
        const activeTracker = this.voiceTracker ?? this.backgroundVoiceTracker;
        if (!activeTracker) return false;

        const state = useRuntimeStore.getState();
        const data = state.interactionData;
        if (!data) return false;

        const behaviour = data.profile?.textGenerationBehaviourOnNarration ?? 'wait';
        if (behaviour === 'continue') return false;

        const baseProb = this.getActiveTurnBaseInterruptProbability(data);
        if (baseProb <= 0) return false;
        if (baseProb >= 1) {
            this.handleVoiceInterruption();
            return true;
        }

        const pressureRatio =
            params.activationRmsThreshold > 0
                ? Math.max(1, params.frameRms / params.activationRmsThreshold)
                : 1;
        const perceivedLoudness = Math.pow(pressureRatio, STEVENS_SOUND_PRESSURE_EXPONENT);

        const playbackProgress = activeTracker.getPlaybackProgress();
        const completedSentences = playbackProgress?.completedSequenceCount ?? 0;
        const sentenceProgress = playbackProgress?.progressRatio ?? 0;
        const trpFactor = (1 + completedSentences) * (1 + sentenceProgress);

        const timeRatio =
            params.referenceWindowMs > 0
                ? params.frameDurationMs / params.referenceWindowMs
                : params.frameDurationMs / 1000;
        const vadConfidence = Math.max(0, Math.min(1, params.vadProb));

        const hazardExponent = timeRatio * perceivedLoudness * vadConfidence * trpFactor;
        const frameHazardProb = 1 - Math.pow(1 - baseProb, hazardExponent);

        if (Math.random() < frameHazardProb) {
            this.handleVoiceInterruption();
            return true;
        }
        return false;
    }

    public handleVoiceInterruption(): void {
        if (!this.isGenerating && !this.backgroundVoiceTracker) return;

        const state = useRuntimeStore.getState();
        const genState = useGenerationStore.getState();
        let truncatedSpokenText: string | undefined = '';
        let interruptBlock = '';
        let hadSpokenAudio = false;

        const activeTracker = this.voiceTracker ?? this.backgroundVoiceTracker;
        if (!activeTracker) {
            return;
        }

        const targetMessageId = this.activeMessageId ?? this.backgroundVoiceMeta?.messageId ?? null;

        if (state.interactionData) {
            const playbackProgress = activeTracker.getPlaybackProgress();
            const hasAudioStartedPlaying = Boolean(
                playbackProgress &&
                    (playbackProgress.completedSequenceCount > 0 ||
                        playbackProgress.progressRatio > 0),
            );
            hadSpokenAudio = hasAudioStartedPlaying;

            if (hasAudioStartedPlaying) {
                const targetMsg = targetMessageId
                    ? getMessageByIdFromInteractionData(state.interactionData, targetMessageId)?.message
                    : undefined;
                const fullRawText =
                    genState.streamingText ||
                    (targetMsg && hasText(targetMsg) ? targetMsg.text : '');
                if (fullRawText) {
                    const spokenPrefix = activeTracker.getSpokenTextAtInterruption(fullRawText);
                    if (spokenPrefix) {
                        truncatedSpokenText = spokenPrefix;
                        interruptBlock = buildInterruptBlock(fullRawText, spokenPrefix);
                    }
                }
            }
        }

        this.setStreamingSuspensionActive(false);
        this.clearSceneMediaTimer();
        this.syncPerceptionSuppression(true);
        this.captureInterruptedTurnContext(
            state.interactionData,
            truncatedSpokenText,
            hadSpokenAudio,
        );

        if (!this.isGenerating && this.backgroundVoiceTracker && state.interactionData) {
            const bgMeta = this.backgroundVoiceMeta;
            this.backgroundVoiceMeta = null;
            this.backgroundVoiceTracker.stopImmediate();
            this.backgroundVoiceTracker = null;

            if (bgMeta?.messageId && truncatedSpokenText) {
                // finalizeMessageById keeps the longer text, which would undo the cut.
                const updated = interruptBlock
                    ? replaceMessageText(
                          state.interactionData,
                          bgMeta.messageId,
                          truncatedSpokenText + interruptBlock,
                      )
                    : finalizeMessageById(
                          state.interactionData,
                          bgMeta.messageId,
                          true,
                          truncatedSpokenText,
                      );
                useRuntimeStore.setState({ interactionData: updated });
                saveRawInteractionData(updated).catch(console.warn);
            }

            this.syncPerceptionSuppression();
            return;
        }

        this.stopGeneration(true, truncatedSpokenText, interruptBlock);
    }

    /**
     * Enter's version of a voice barge-in: cuts off the character being voiced, then settles the
     * interrupted turn. `willSendMessage` says whether the user's own message follows.
     * Returns false when there is nobody to cut off.
     */
    public interruptSpeech(willSendMessage: boolean): boolean {
        if (!this.voiceTracker && !this.backgroundVoiceTracker) return false;
        if (!this.isGenerating && !this.backgroundVoiceTracker) return false;
        const behaviour = useRuntimeStore.getState().interactionData?.profile?.textGenerationBehaviourOnNarration;
        if (behaviour === 'continue') return false;

        this.handleVoiceInterruption();
        this.handleBargeInUtteranceSettled(willSendMessage);
        return true;
    }

    /**
     * Acquires the turn generation lock.
     * When isRealTime is true (proactive, autonomous, or perception tick), refuses to acquire the lock
     * while any perceptual output is active.
     */
    private acquireLock(isRealTime = false): boolean {
        if (this.isGenerating) return false;
        if (isRealTime && this.isPerceptualOutputActive()) return false;

        this.currentLockEpoch++;
        this.isGenerating = true;
        this.isRealTimeTurn = isRealTime;
        this.wasStopped = false;
        this.isSkippingThinking = false;
        this.pendingSkipText = null;
        this.abortController = new AbortController();
        this.syncPerceptionSuppression(true);

        useGenerationStore.setState({
            isTurnActive: !isRealTime,
            streamingText: '',
            streamingCharacter: null,
            streamingMessageId: null,
            currentCharacterNotSafeForWorkAction: null,
        });
        return true;
    }

    public prepareForSessionSwitch(): void {
        this.cancelPendingCheckUpEvaluations();
        this.cancelReplyTiming();
        this.draftHoldUntil = 0;
        this.clearSceneMediaTimer();
        this.perceptualFloorReadyAt = 0;
        this.pendingInterruptedCheckUp = null;
        this.backgroundVoiceMeta = null;
        this.deps?.cancelPendingToolPermission?.();
        this.stopProactiveMode(true);
        this.stopAutonomousMode();
        this.stopGeneration(true);
        this.clearSessionPerceptionState();
        this.abortAuxiliaryModelEngines();
        getSpeechToTextModelEngine().discardPendingUtterance();
        frontCameraEngine.clearBufferedFrames();
        screenPerceptionEngine.clearBufferedFrames();
        visualPerceptionEngine.resetBaseline();
        audioPerceptionEngine.resetAccumulatedAudio();
        this.syncPerceptionSuppression(false);
    }

    private preemptRealTimeLockIfNeeded(): void {
        if (!this.isGenerating || !this.isRealTimeTurn) return;

        this.wasStopped = true;
        this.cancelPendingCheckUpEvaluations();
        this.clearSceneMediaTimer();
        this.backgroundVoiceMeta = null;
        this.deps?.cancelPendingToolPermission?.();
        this.characterMind.abortCurrentTurn();
        this.characterSoul.abortCurrentTurn();

        if (this.abortController) {
            this.abortController.abort();
            this.abortController = null;
        }

        if (this.voiceTracker) {
            this.voiceTracker.stopImmediate();
            this.voiceTracker = null;
        }

        if (this.backgroundVoiceTracker) {
            this.backgroundVoiceTracker.stopImmediate();
            this.backgroundVoiceTracker = null;
        }

        this.abortAuxiliaryModelEngines();

        const state = useRuntimeStore.getState();
        const genState = useGenerationStore.getState();

        const currentLoading = { ...(genState.loadingLocations || {}) };
        if (this.activeMessageId && state.interactionData) {
            for (const [locId, msgs] of Object.entries(
                state.interactionData.interactionHistories || {},
            )) {
                if (msgs.some((m) => m.id === this.activeMessageId)) {
                    delete currentLoading[locId];
                    break;
                }
            }

            const targetInfo = getMessageByIdFromInteractionData(
                state.interactionData,
                this.activeMessageId,
            );
            const targetMsg = targetInfo?.message;
            const existingMsgText = targetMsg && hasText(targetMsg) ? targetMsg.text : '';
            const hasAttachedMedia = Boolean(
                targetMsg && (targetMsg as ChatMessage).frontCameraImage,
            );
            const textToKeep = genState.streamingText || existingMsgText;

            if (!textToKeep.trim() && !hasAttachedMedia) {
                const cleaned = this.removeMessageById(state.interactionData, this.activeMessageId);
                useRuntimeStore.setState({ interactionData: cleaned });
            } else if (textToKeep) {
                const updated = finalizeMessageById(
                    state.interactionData,
                    this.activeMessageId,
                    true,
                    textToKeep,
                );
                useRuntimeStore.setState({ interactionData: updated });
            }
        }

        useGenerationStore.setState({
            loadingLocations: Object.keys(currentLoading).length > 0 ? currentLoading : {},
            isTurnActive: false,
            isLoading: false,
            isNarrating: false,
            currentCharacterNotSafeForWorkAction: null,
        });

        this.currentLockEpoch++;
        this.releaseLock();
    }

    private releaseLock(): void {
        this.deps?.cancelPendingToolPermission?.();
        this.isGenerating = false;
        this.isRealTimeTurn = false;
        this.activeMessageId = null;
        this.activeTurnStartedAt = 0;
        this.activeSpeaker = null;
        this.activeSpeakerTimelineId = undefined;
        this.activeTurnYieldDmProb = 0.5;
        this.activeTurnHoldDmProb = 0.5;
        this.isEvaluatingInterruptibility = false;
        this.lastEvaluatedInterruptMessageId = null;
        this.isStreamingSuspended = false;
        this.suspendedTextBuffer = null;
        this.onSuspensionRelease = null;
        this.isSkippingThinking = false;
        this.pendingSkipText = null;
        if (this.abortController) {
            this.abortController.abort();
            this.abortController = null;
        }
        useGenerationStore.setState({
            isTurnActive: false,
            streamingText: '',
            streamingCharacter: null,
            streamingMessageId: null,
            currentCharacterNotSafeForWorkAction: null,
        });
        this.syncPerceptionSuppression();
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
            const filtered = msgs.filter((m) => m.id !== messageId);
            if (filtered.length !== msgs.length) removed = true;
            cleanedHistories[locId] = filtered;
        }
        if (!removed) return data;
        const numberOfMessages = Object.values(cleanedHistories).reduce(
            (sum, msgs) => sum + msgs.length,
            0,
        );
        return {
            ...data,
            interactionHistories: cleanedHistories,
            numberOfMessages,
        };
    }

    private buildToolContext(signal?: AbortSignal, userInitiated = false): ToolExecutionContext {
        return {
            captureFrontCameraImage: () => frontCameraEngine.captureImage(),
            addToast: this.deps.addToast,
            signal: signal ?? this.abortController?.signal,
            getToolPermissions: this.deps.getToolPermissions,
            requestToolPermission: this.deps.requestToolPermission
                ? (character: Character, toolType: tool, args: string) => {
                      if (this.deps.isMultiplayerClient) {
                          return Promise.resolve(false);
                      }
                      return this.deps.requestToolPermission!(character, toolType, args);
                  }
                : undefined,
            userInitiated,
        };
    }

    private getActivePromptBlocks(data: InteractionData): PromptBlock[] {
        const strategy = data.profile?.inputStrategy ?? defaultInputStrategy;
        return useRuntimeStore
            .getState()
            .assets.promptBlocks.filter((pb) => strategy.includes(pb.id));
    }

    private getLocalProtagonist(data: InteractionData): Character | null {
        const state = useRuntimeStore.getState();
        const local = this.deps.isMultiplayerClient
            ? this.deps.joinProtagonist || state.localProtagonist
            : state.localProtagonist;
        if (local) {
            const baseId = parseCharacterTimelineKey(local.id).characterId;
            const inSession = data.participants.find((p) => p.id === baseId);
            if (inSession) return inSession;
            if (!data.participants.length) return local;
        }
        const fallbackId = data.protagonistIds?.at(0);
        if (!fallbackId) return null;
        const baseFallbackId = parseCharacterTimelineKey(fallbackId).characterId;
        return data.participants.find((p) => p.id === baseFallbackId) || null;
    }

    private async captureProtagonistFrontCameraIfEnabled(
        protagonist: Character,
        data: InteractionData,
        contextLabel: string,
    ): Promise<string | undefined> {
        if (!getEffectiveUseFrontCameraImage(protagonist, data.profile)) {
            return undefined;
        }
        try {
            const img =
                (frontCameraEngine.isFrameStreamingActive()
                    ? frontCameraEngine.getLatestFrame()?.dataUrl
                    : undefined) ?? (await frontCameraEngine.captureImage());
            return img || undefined;
        } catch (e) {
            console.warn(`${contextLabel} front camera capture failed:`, e);
            return undefined;
        }
    }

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
                const latestMsgInfo = findLatestMessageFromInteractionData(
                    data,
                    protagonist,
                    Array.of('chat', 'whisper', 'tool'),
                    protagTimelineId,
                );
                if (
                    latestMsgInfo &&
                    (latestMsgInfo.message.messageType === 'chat' ||
                        latestMsgInfo.message.messageType === 'whisper' ||
                        latestMsgInfo.message.messageType === 'tool')
                ) {
                    const locMessages = data.interactionHistories[latestMsgInfo.locationId];
                    if (locMessages) {
                        const msgIdx = locMessages.findIndex(
                            (m) => m.id === latestMsgInfo.message.id,
                        );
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

    private syncSession(dataId: string): void {
        if (this.currentInteractionDataId !== dataId) {
            this.cancelPendingCheckUpEvaluations();
            this.currentInteractionDataId = dataId;
            this.clearSessionPerceptionState();
        }
        this.characterMind.syncSession(dataId);
    }

    private clearSessionPerceptionState(keepReplies = false): void {
        this.sensoryScores = {};
        this.lastSensoryUpdateAt = {};
        this.triggerScoreThresholds = {};
        this.lastResponseEndAt = {};
        this.lastRealTimeSequenceEndAt = 0;
        this.perceptualFloorReadyAt = 0;
        this.characterMind.clearAll(keepReplies);
    }

    private getEffectiveThreshold(charKey: string, now: number): number {
        const stored = this.triggerScoreThresholds[charKey] ?? 1.0;
        if (stored <= 1.0) return 1.0;

        const lastEndAt = this.lastResponseEndAt[charKey];
        const delayMs =
            this.characterMind.getRecord(this.currentInteractionDataId || '', charKey)
                ?.lastSampledDelayMs || 0;

        if (lastEndAt === undefined || delayMs <= 0) {
            return stored;
        }

        const elapsedMs = now > lastEndAt ? now - lastEndAt : 0;
        const remainingRatio = elapsedMs >= delayMs ? 0 : 1 - elapsedMs / delayMs;

        return 1.0 + (stored - 1.0) * remainingRatio;
    }

    private async computeCheckUpProbabilities(
        character: Character,
        data: InteractionData,
        signal?: AbortSignal,
        timelineId?: number,
    ): Promise<{ checkUpProb: number; waitProb: number } | undefined> {
        const dmEngine = getDecisionModelEngine();
        if (!dmEngine.isReady() || signal?.aborted || !this.isSessionActive(data.id))
            return undefined;

        const hasLocations = Boolean(data.locations && data.locations.length > 0);
        const charLocId = hasLocations
            ? getCurrentLocationId(data, character, timelineId)
            : undefined;
        const coLocatedOthers =
            hasLocations && charLocId !== undefined
                ? getCoLocatedParticipants(data, character, timelineId)
                : data.participants.filter((p) => p.id !== character.id);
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
            .map((m) => {
                const clean = sanitizeToolSyntax(
                    sanitizeThinkingSyntax(m.text),
                    (m as ChatMessage).toolExecutionResults,
                    true,
                ).trim();
                const fullChar = participantById.get(m.character.id) || m.character;
                return `[${formatCharacterNameWithAliases(fullChar, m.timelineId)}]: ${clean}`;
            })
            .join('\n');

        const { envStateText, images } = await buildDecisionMultimodalContext({
            data,
            character,
            timelineId,
            modelId: dmEngine.getSelectedModelId() || 'decision',
            allPromptBlocks: this.getActivePromptBlocks(data),
            allRawInteractionDataShells: useRuntimeStore.getState().interactionShells,
            excludedBlockTypes: CHECK_UP_DECISION_EXCLUDED_BLOCKS,
            signal,
            includeActiveWorkspaceImages: true,
        });
        if (signal?.aborted || !this.isSessionActive(data.id)) return undefined;

        const stateText = [
            envStateText,
            recentMessagesText ? `Recent Messages:\n${recentMessagesText}` : '',
        ]
            .filter(Boolean)
            .join('\n\n');

        if (!stateText) return undefined;

        const protagonistIdSet = new Set(data.protagonistIds || []);
        const participantMappingLines: string[] = [];
        for (const other of coLocatedOthers) {
            if (!protagonistIdSet.has(other.id)) continue;
            const fullProtagonist = participantById.get(other.id) || other;
            const protagMaxTimeline = getMaxCharacterTimelineId(data, fullProtagonist.id);
            const tag = getParticipantTag(fullProtagonist, data.participants, protagMaxTimeline);
            participantMappingLines.push(
                `${tag}: ${formatCharacterNameWithAliases(fullProtagonist, protagMaxTimeline)} (Protagonist)`,
            );
        }

        const charIdentity = formatCharacterNameWithAliases(character, timelineId);
        const charTag = getParticipantTag(character, data.participants, timelineId);
        const hasSystemPromptInEnv = envStateText.includes(`${charTag} Prompt:`);
        const hasThinkPromptInEnv = Boolean(
            character.thinkPrompt && envStateText.includes(character.thinkPrompt),
        );

        const characterPromptParts = [
            participantMappingLines.length > 0 ? participantMappingLines.join('\n') : '',
            `Character (${charTag}): ${charIdentity}`,
            !hasSystemPromptInEnv && character.systemPrompt
                ? `Character Prompt: ${character.systemPrompt}`
                : '',
            !hasThinkPromptInEnv && character.thinkPrompt
                ? `Character Thoughts: ${character.thinkPrompt}`
                : '',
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
                console.warn(
                    '[ChatSessionCoordinator] Decision model check-up pacing evaluation failed:',
                    e,
                );
            }
        } finally {
            clearTimeout(timeoutId);
            signal?.removeEventListener('abort', onAbort);
        }

        return undefined;
    }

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

        const viableCandidates = rawCandidates.filter((c) => {
            const estimatedTokens = c.trim().split(/\s+/).filter(Boolean).length;
            return estimatedTokens >= minimumTokensThreshold;
        });

        if (viableCandidates.length === 0 || signal?.aborted || !this.isSessionActive(data.id))
            return null;

        if (!isDmReady) {
            return viableCandidates.at(0) ?? null;
        }

        const hasLocations = Boolean(data.locations && data.locations.length > 0);
        const charLocId = hasLocations
            ? getCurrentLocationId(data, character, timelineId)
            : undefined;
        const coLocatedOthers =
            hasLocations && charLocId !== undefined
                ? getCoLocatedParticipants(data, character, timelineId)
                : data.participants.filter((p) => p.id !== character.id);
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
            .map((m) => {
                const clean = sanitizeToolSyntax(
                    sanitizeThinkingSyntax(m.text),
                    (m as ChatMessage).toolExecutionResults,
                    true,
                ).trim();
                const fullChar = participantById.get(m.character.id) || m.character;
                return `[${formatCharacterNameWithAliases(fullChar, m.timelineId)}]: ${clean}`;
            })
            .join('\n');

        const { envStateText, images } = await buildDecisionMultimodalContext({
            data,
            character,
            timelineId,
            modelId: dmEngine.getSelectedModelId() || 'decision',
            allPromptBlocks: this.getActivePromptBlocks(data),
            allRawInteractionDataShells: useRuntimeStore.getState().interactionShells,
            excludedBlockTypes: CHECK_UP_DECISION_EXCLUDED_BLOCKS,
            signal,
            includeActiveWorkspaceImages: true,
        });
        if (signal?.aborted || !this.isSessionActive(data.id)) return null;

        const candidatePrefix = 'candidate_';
        const candidateBlockLines = viableCandidates.map(
            (cand, idx) => `[${candidatePrefix}${idx}]: ${currentText}${cand}`,
        );

        const stateText = [
            envStateText,
            recentMessagesText ? `Recent Messages:\n${recentMessagesText}` : '',
            `Current Partial Reply by ${character.name}:\n${currentText}`,
            `Speculative Continuation Candidates:\n${candidateBlockLines.join('\n\n')}`,
        ]
            .filter(Boolean)
            .join('\n\n');

        const protagonistIdSet = new Set(data.protagonistIds || []);
        const participantMappingLines: string[] = [];
        for (const other of coLocatedOthers) {
            if (!protagonistIdSet.has(other.id)) continue;
            const fullProtagonist = participantById.get(other.id) || other;
            const protagMaxTimeline = getMaxCharacterTimelineId(data, fullProtagonist.id);
            const tag = getParticipantTag(fullProtagonist, data.participants, protagMaxTimeline);
            participantMappingLines.push(
                `${tag}: ${formatCharacterNameWithAliases(fullProtagonist, protagMaxTimeline)} (Protagonist)`,
            );
        }

        const charIdentity = formatCharacterNameWithAliases(character, timelineId);
        const charTag = getParticipantTag(character, data.participants, timelineId);
        const hasSystemPromptInEnv = envStateText.includes(`${charTag} Prompt:`);
        const hasThinkPromptInEnv = Boolean(
            character.thinkPrompt && envStateText.includes(character.thinkPrompt),
        );

        const characterPromptParts = [
            participantMappingLines.length > 0 ? participantMappingLines.join('\n') : '',
            `Character (${charTag}): ${charIdentity}`,
            !hasSystemPromptInEnv && character.systemPrompt
                ? `Character Prompt: ${character.systemPrompt}`
                : '',
            !hasThinkPromptInEnv && character.thinkPrompt
                ? `Character Thoughts: ${character.thinkPrompt}`
                : '',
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
            const ans = await dmEngine.askChoice(stateText, instructions, criteria, {
                ...(images.length > 0 ? { images } : {}),
                signal: timeoutCtrl.signal,
                metadata: {
                    numberOfMessages: lastNMessages.length,
                    numberOfImages: images.length,
                },
            });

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
                console.warn(
                    '[ChatSessionCoordinator] Decision model speculative Markov evaluation failed:',
                    e,
                );
            }
        } finally {
            clearTimeout(timeoutId);
            signal?.removeEventListener('abort', onAbort);
        }

        return null;
    }

    /**
     * Evaluates and records post-delivery proactive check-up timing strictly AFTER perceptual output
     * completes (voice finished playing, voice interruption settled, scene finished, or full text finished).
     */
    private async recordCheckUpState(params: RecordCheckUpStateParams): Promise<void> {
        const {
            character,
            data,
            responseText,
            turnStartedAt,
            turnEndedAt,
            wasVoiced,
            additionalMediaDurationMs,
            staminaConsumed = false,
            isResumingExistingMessage = false,
            signal,
            timelineId,
        } = params;

        if (!this.isSessionActive(data.id) || signal?.aborted) return;
        this.syncSession(data.id);

        const charKey = getCharacterTimelineKey(character.id, timelineId);
        const profile = data.profile;
        const effectiveStats = getEffectiveCharacterStatistics(character, profile);

        const record = this.characterMind.getRecord(data.id, charKey);
        // A timer still waiting to answer the user is not an earlier turn of this character's.
        const prevRec = record?.awaitingReply ? undefined : record;
        const prevEndAt = prevRec?.lastTurnEndedAt ?? this.lastResponseEndAt[charKey];
        const prevDelayMs = prevRec?.lastSampledDelayMs || 0;

        this.lastResponseEndAt[charKey] = turnEndedAt;

        if (!profile?.proactiveMode) {
            return;
        }

        const k = prevRec
            ? isResumingExistingMessage
                ? prevRec.unreciprocatedCount
                : prevRec.unreciprocatedCount + 1
            : 0;

        const observableText = sanitizeToolSyntax(
            sanitizeThinkingSyntax(responseText),
            undefined,
            true,
        ).trim();

        const turnDurationMs = turnEndedAt > turnStartedAt ? turnEndedAt - turnStartedAt : 0;

        const paragraphs = countParagraphs(observableText || responseText);
        const chatCost = computeChatStaminaConsumptionCost(
            character,
            data,
            paragraphs,
            timelineId,
        );
        const maxChat = effectiveStats.maximumChatStamina;
        const baseChatRate = effectiveStats.chatStaminaRegenerationRate;
        const currentLocation = getCurrentLocation(data, character, timelineId);
        const chatMultiplier = currentLocation?.chatStaminaRegenerationRateMultiplier ?? 1;
        const effectiveChatRate = baseChatRate * chatMultiplier;

        let staminaRecoveryMs = 0;
        if (maxChat > 0 && Number.isFinite(maxChat) && effectiveChatRate > 0) {
            const latestCharMsg = findLatestMessageFromInteractionData(
                data,
                character,
                undefined,
                timelineId,
            )?.message;
            const rawSavedChat = latestCharMsg?.remainingChatStamina;
            const savedChat =
                rawSavedChat !== undefined && Number.isFinite(rawSavedChat)
                    ? rawSavedChat
                    : maxChat;
            const postTurnChatStamina = staminaConsumed
                ? Math.max(0, savedChat)
                : Math.max(0, savedChat - chatCost);
            const minSpeakStamina = Math.min(1, maxChat);
            const staminaDeficit =
                postTurnChatStamina < minSpeakStamina ? minSpeakStamina - postTurnChatStamina : 0;
            staminaRecoveryMs = staminaDeficit > 0 ? (staminaDeficit / effectiveChatRate) * 1000 : 0;
        }

        let carriedDelayMs = 0;
        if (prevRec && prevEndAt !== undefined && prevDelayMs > 0) {
            const elapsedSincePrevEndMs = turnStartedAt > prevEndAt ? turnStartedAt - prevEndAt : 0;
            const extraQuietMs =
                elapsedSincePrevEndMs > prevDelayMs ? elapsedSincePrevEndMs - prevDelayMs : 0;
            carriedDelayMs = prevDelayMs / (1 + extraQuietMs / prevDelayMs);
        }

        const carriedExcess = (() => {
            const eff = this.getEffectiveThreshold(charKey, turnStartedAt);
            return eff > 1.0 ? eff - 1.0 : 0;
        })();

        const dmPacing = await this.computeCheckUpProbabilities(character, data, signal, timelineId);
        if (
            signal?.aborted ||
            !this.isSessionActive(data.id) ||
            !useRuntimeStore.getState().interactionData?.profile?.proactiveMode
        ) {
            return;
        }

        const rawInit = effectiveStats.initiativeWeight;
        const initiative = rawInit > 0 ? rawInit : 0.1;

        const rawImp = effectiveStats.chatImpatienceSensitivity;
        const baseImpatience = rawImp > 0 ? rawImp : 0;
        const dmOdds = dmPacing ? dmPacing.checkUpProb / dmPacing.waitProb : 1.0;
        const impatienceDrive =
            ((1 + Math.log1p(baseImpatience)) / (1 + Math.log1p(1))) * Math.sqrt(dmOdds);

        const perceptualDurationMs = wasVoiced
            ? turnDurationMs + (additionalMediaDurationMs > 0 ? additionalMediaDurationMs : 0)
            : computeSilentReadingDurationMs(observableText) +
              (additionalMediaDurationMs > 0 ? additionalMediaDurationMs : 0);

        const responseWeight = Math.log1p(
            Math.hypot(perceptualDurationMs, staminaRecoveryMs) /
                JEFFERSON_CONVERSATIONAL_LAPSE_MS,
        );

        const newThresholdExcess =
            (carriedExcess + responseWeight * (k + 1)) / (initiative * impatienceDrive);

        const sampledDelayMs = computePostDeliveryCheckUpDelayMs({
            character,
            data,
            observableText,
            wasVoiced,
            additionalMediaDurationMs,
            unreciprocatedCount: k,
            staminaRecoveryMs,
            carriedDelayMs,
            dmCheckUpProb: dmPacing?.checkUpProb,
            dmWaitProb: dmPacing?.waitProb,
            timelineId,
        });

        const anchorNow = Date.now();
        const postDeliveryElapsedMs = anchorNow > turnEndedAt ? anchorNow - turnEndedAt : 0;
        const remainingDelayMs =
            sampledDelayMs > postDeliveryElapsedMs ? sampledDelayMs - postDeliveryElapsedMs : 0;
        const dueAt = anchorNow + remainingDelayMs;

        const sensoryClockStart =
            this.perceptualFloorReadyAt > anchorNow ? this.perceptualFloorReadyAt : anchorNow;

        this.triggerScoreThresholds[charKey] = 1.0 + newThresholdExcess;
        this.sensoryScores[charKey] = 0;
        this.lastSensoryUpdateAt[charKey] = sensoryClockStart;
        this.lastResponseEndAt[charKey] = turnEndedAt;
        this.lastRealTimeSequenceEndAt =
            dueAt > this.lastRealTimeSequenceEndAt
                ? sensoryClockStart
                : this.lastRealTimeSequenceEndAt;

        this.characterMind.scheduleCheckUp({
            sessionId: data.id,
            character,
            timelineId,
            dueAt,
            turnEndedAt,
            sampledDelayMs,
            unreciprocatedCount: k,
        });
    }

    private resetCoLocatedCheckUpState(
        protagonist: Character,
        data: InteractionData,
        clearCooldown: boolean,
    ): void {
        this.cancelPendingCheckUpEvaluations();
        this.syncSession(data.id);
        this.pendingInterruptedCheckUp = null;

        const hasLocations = Boolean(data.locations && data.locations.length > 0);
        if (!hasLocations) {
            const prevRealTimeEnd = this.lastRealTimeSequenceEndAt;
            const prevFloorReadyAt = this.perceptualFloorReadyAt;
            this.clearSessionPerceptionState(!clearCooldown);
            if (!clearCooldown) {
                this.lastRealTimeSequenceEndAt = prevRealTimeEnd;
                this.perceptualFloorReadyAt = prevFloorReadyAt;
            }
            return;
        }

        const now = Date.now();
        const protagTimeline = getMaxCharacterTimelineId(data, protagonist.id);
        const protagLocId = getCurrentLocationId(data, protagonist, protagTimeline);
        const allInstances = getCharacterTimelineInstances(data);
        const clearedKeys: string[] = [];

        for (const inst of allInstances) {
            if (inst.isProtagonistInstance) continue;
            const instLocId = getCurrentLocationId(data, inst.character, inst.timelineId);
            if (protagLocId !== undefined && instLocId === protagLocId) {
                const instKey = getCharacterTimelineKey(inst.character.id, inst.timelineId);
                this.sensoryScores[instKey] = 0;
                this.lastSensoryUpdateAt[instKey] = now;
                this.triggerScoreThresholds[instKey] = 1.0;
                delete this.lastResponseEndAt[instKey];
                // A sensor event does not take back a reply the user is still owed.
                if (!clearCooldown && this.characterMind.getRecord(data.id, instKey)?.awaitingReply)
                    continue;
                clearedKeys.push(instKey);
            }
        }

        if (clearedKeys.length > 0) {
            this.characterMind.clearForCharacterKeys(clearedKeys);
        }

        if (clearCooldown) {
            this.lastRealTimeSequenceEndAt = 0;
        }
    }

    public onProtagonistMessageSent(protagonist: Character, data: InteractionData): void {
        this.clearSceneMediaTimer();
        this.cancelReplyTiming();
        this.draftHoldUntil = 0;
        this.anchorPerceptualFloorState(0, { forceReset: true });
        this.characterMind.clearAll();
        this.resetCoLocatedCheckUpState(protagonist, data, true);
    }

    /** Called as the user types, so that no timer speaks over a half-written message. */
    public noteDraftEdit(hasDraft: boolean): void {
        this.draftHoldUntil = hasDraft ? Date.now() + DRAFT_HOLD_MS : 0;
    }

    private cancelReplyTiming(): void {
        this.replyTimingController?.abort();
        this.replyTimingController = null;
    }

    private isTimedResponseActive(data: InteractionData): boolean {
        const state = useRuntimeStore.getState();
        return Boolean(
            data.profile?.enableTimedResponse &&
                !this.deps.isMultiplayerClient &&
                (state.selectedLanguageModel || state.activeLanguageModelStrategy) &&
                getDecisionModelEngine().isReady(),
        );
    }

    /**
     * Characters answer the user's message: at once, or with Timed Response each on their own
     * timer. Anyone elsewhere in the world still takes their turn at once.
     */
    private async answerProtagonist(data: InteractionData, lockEpoch: number): Promise<void> {
        const sentAt = Date.now();
        const companions = this.isTimedResponseActive(data) ? findCompanions(data) : [];
        if (companions.length === 0) {
            await this.runSequence(data, undefined, { lockEpoch });
            return;
        }

        const companionKeys = new Set(
            companions.map((c) => getCharacterTimelineKey(c.character.id, c.timelineId)),
        );
        const hasOthers = getCharacterTimelineInstances(data).some(
            (c) =>
                !c.isProtagonistInstance &&
                !companionKeys.has(getCharacterTimelineKey(c.character.id, c.timelineId)),
        );
        const latestData = hasOthers
            ? await this.runSequence(data, companionKeys, {
                  lockEpoch,
                  skipAmbientNarration: true,
              })
            : data;

        if (this.currentLockEpoch !== lockEpoch || this.wasStopped || !this.isSessionActive(data.id))
            return;
        void this.scheduleReplies(latestData, companions, sentAt);
    }

    private async scheduleReplies(
        data: InteractionData,
        companions: CharacterTimelineInstance[],
        sentAt: number,
    ): Promise<void> {
        this.cancelReplyTiming();
        const ctrl = new AbortController();
        this.replyTimingController = ctrl;

        const odds = await this.computeReplyTimingOdds(data, companions, ctrl.signal);
        const freshData = useRuntimeStore.getState().interactionData;
        if (ctrl.signal.aborted || !freshData || freshData.id !== data.id) return;

        const protagonistIds = new Set(data.protagonistIds || []);
        const sentText = getGlobalMessageHistory(data)
            .filter((m) => protagonistIds.has(m.character?.id ?? '') && hasText(m))
            .at(-1) as TextMessage | undefined;
        const observableText = sentText
            ? sanitizeToolSyntax(sanitizeThinkingSyntax(sentText.text), undefined, true).trim()
            : '';
        // A video chat is a live call: the message was heard as it was said, not read afterwards.
        const heard = useRuntimeStore.getState().viewMode === 'video chat';
        const now = Date.now();

        for (const [index, { character, timelineId }] of companions.entries()) {
            const lastOwn = findLatestMessageFromInteractionData(
                freshData,
                character,
                undefined,
                timelineId,
            )?.message;
            // It spoke while the timing was being decided, so nothing is owed any more.
            if (lastOwn && lastOwn.firstCreatedTimestamp > sentAt) continue;

            const delayMs = computePostDeliveryCheckUpDelayMs({
                character,
                data: freshData,
                observableText,
                wasVoiced: heard,
                additionalMediaDurationMs: 0,
                unreciprocatedCount: 0,
                staminaRecoveryMs: 0,
                carriedDelayMs: 0,
                dmCheckUpProb: odds[index]?.now,
                dmWaitProb: odds[index]?.later,
                timelineId,
                isIncomingMessage: true,
            });

            this.characterMind.scheduleCheckUp({
                sessionId: freshData.id,
                character,
                timelineId,
                dueAt: Math.max(now, sentAt + delayMs),
                turnEndedAt: sentAt,
                sampledDelayMs: delayMs,
                unreciprocatedCount: 0,
                awaitingReply: true,
            });
        }
        this.resetProactivePacing();
    }

    /** One decision model call: does each character answer now, or take a while first? */
    private async computeReplyTimingOdds(
        data: InteractionData,
        companions: CharacterTimelineInstance[],
        signal: AbortSignal,
    ): Promise<({ now: number; later: number } | undefined)[]> {
        const dmEngine = getDecisionModelEngine();
        const anchor = companions[0];
        const participantById = new Map(data.participants.map((p) => [p.id, p]));
        const identityOf = (character: Character, timelineId?: number) =>
            formatCharacterNameWithAliases(
                participantById.get(character.id) || character,
                timelineId,
            );

        const timeoutCtrl = new AbortController();
        const onAbort = () => timeoutCtrl.abort();
        signal.addEventListener('abort', onAbort, { once: true });
        const timeoutId = setTimeout(() => timeoutCtrl.abort(), CHECK_UP_DECISION_TIMEOUT_MS);

        try {
            const recent = (
                getLocalMessageHistory(
                    data,
                    anchor.character,
                    characterExternalTextMessageTypes,
                    undefined,
                    anchor.timelineId,
                ) as TextMessage[]
            ).slice(-(companions.length + 1));
            const recentText = recent
                .map((m) => {
                    const clean = sanitizeToolSyntax(
                        sanitizeThinkingSyntax(m.text),
                        (m as ChatMessage).toolExecutionResults,
                        true,
                    ).trim();
                    return `[${identityOf(m.character, m.timelineId)}]: ${clean}`;
                })
                .join('\n');

            const { envStateText, images } = await buildDecisionMultimodalContext({
                data,
                character: anchor.character,
                timelineId: anchor.timelineId,
                modelId: dmEngine.getSelectedModelId() || 'decision',
                allPromptBlocks: this.getActivePromptBlocks(data),
                allRawInteractionDataShells: useRuntimeStore.getState().interactionShells,
                excludedBlockTypes: CHECK_UP_DECISION_EXCLUDED_BLOCKS,
                signal: timeoutCtrl.signal,
                includeActiveWorkspaceImages: true,
            });

            const questions: Record<string, DecisionQuestion> = {};
            companions.forEach(({ character, timelineId }, index) => {
                const identity = identityOf(character, timelineId);
                const prompt = (participantById.get(character.id) || character).systemPrompt;
                questions[`reply${index}`] = {
                    type: 'choice',
                    instructions: [
                        prompt ? `Character Prompt: ${prompt}` : '',
                        `The last message has only just arrived. Would ${identity} answer it right away, or take a while before answering?`,
                    ]
                        .filter(Boolean)
                        .join('\n\n'),
                    criteria: {
                        now: `${identity} answers right away`,
                        later: `${identity} takes a while before answering`,
                    },
                };
            });

            const response = await dmEngine.decide(
                {
                    state: [envStateText, recentText ? `Recent Messages:\n${recentText}` : '']
                        .filter(Boolean)
                        .join('\n\n'),
                    ...(images.length > 0 ? { images } : {}),
                    signal: timeoutCtrl.signal,
                    questions,
                },
                { metadata: { numberOfMessages: recent.length, numberOfImages: images.length } },
            );

            return companions.map((_, index) => {
                const answer = response?.answers[`reply${index}`];
                if (answer?.type !== 'choice') return undefined;
                const { now, later } = answer.probabilities;
                return now > 0 && later > 0 ? { now, later } : undefined;
            });
        } catch (e) {
            if (!signal.aborted) {
                console.warn('[ChatSessionCoordinator] Reply timing evaluation failed:', e);
            }
            return [];
        } finally {
            clearTimeout(timeoutId);
            signal.removeEventListener('abort', onAbort);
        }
    }

    /** With Proactive Mode on, silence from everyone must not leave nobody due to speak again. */
    private scheduleCheckUpsAfterSilence(data: InteractionData): void {
        if (!data.profile?.proactiveMode || this.deps.isMultiplayerClient) return;

        const now = Date.now();
        for (const { character, timelineId } of findCompanions(data)) {
            const charKey = getCharacterTimelineKey(character.id, timelineId);
            if (this.characterMind.getRecord(data.id, charKey)?.dueAt) continue;

            // The same spacing the scheduler uses after a check-up that drew no answer.
            const delayMs = computePostDeliveryCheckUpDelayMs({
                character,
                data,
                observableText: '',
                wasVoiced: true,
                additionalMediaDurationMs: 0,
                unreciprocatedCount: 1,
                staminaRecoveryMs: 0,
                carriedDelayMs: 0,
                timelineId,
            });

            this.characterMind.scheduleCheckUp({
                sessionId: data.id,
                character,
                timelineId,
                dueAt: now + delayMs,
                turnEndedAt: now,
                sampledDelayMs: delayMs,
                unreciprocatedCount: 0,
                awaitingReply: true,
            });
        }
    }

    private evaluateSensoryEvent(
        character: Character,
        sensoryPoints: number,
        currentData: InteractionData,
        timelineId?: number,
    ): boolean {
        this.syncSession(currentData.id);
        const now = Date.now();
        const charKey = getCharacterTimelineKey(character.id, timelineId);

        const prevScore = this.sensoryScores[charKey] || 0;
        const lastAt = this.lastSensoryUpdateAt[charKey];
        const elapsedSec = lastAt && now > lastAt ? (now - lastAt) / 1000 : 0;

        const baseThreshold = this.getEffectiveThreshold(charKey, now);

        const baseIntervalSec =
            resolveRealTimeIntervalMs(currentData.profile?.realTimeInteractionIntervalMs) / 1000;
        const tauSec = Math.hypot(baseIntervalSec * 5, baseThreshold * 2);

        const lastEndAt = this.lastResponseEndAt[charKey];
        const timeSinceLastTurnSec =
            lastEndAt !== undefined && now > lastEndAt
                ? (now - lastEndAt) / 1000
                : Number.POSITIVE_INFINITY;

        const { nextScore, effectiveThresholdWithHawkes } = stepOrnsteinUhlenbeckSensoryScore({
            prevScore,
            elapsedSec,
            tauSec,
            driftPoints: sensoryPoints,
            effectiveThreshold: baseThreshold,
            timeSinceLastTurnSec,
        });

        this.sensoryScores[charKey] = nextScore;
        this.lastSensoryUpdateAt[charKey] = now;

        if (nextScore >= effectiveThresholdWithHawkes) {
            this.sensoryScores[charKey] = 0;
            return true;
        }

        if (baseThreshold > 1.0) {
            const rec = this.characterMind.getRecord(currentData.id, charKey);
            const k = rec ? rec.unreciprocatedCount + 1 : 0;
            const rawImp = getEffectiveCharacterStatistic(
                character,
                'chatImpatienceSensitivity',
                currentData.profile,
            );
            const impatience = rawImp > 0 ? rawImp : 0;
            if (impatience > 0) {
                const dynamicImpatience = (k + nextScore) * impatience;
                const erodeProbability = dynamicImpatience / (1 + dynamicImpatience);
                if (Math.random() < erodeProbability) {
                    const stored = this.triggerScoreThresholds[charKey] ?? 1.0;
                    const storedExcess = stored > 1.0 ? stored - 1.0 : 0;
                    this.triggerScoreThresholds[charKey] = 1.0 + storedExcess * 0.5;
                }
            }
        }

        return false;
    }

    private sampleRealTimeObserver(
        currentData: InteractionData,
        modality: 'visual' | 'audio',
    ): { character: Character; timelineId: number | undefined; sensitivity: number } | null {
        const now = Date.now();
        if (this.isPerceptionTriggerBlocked(now)) return null;

        this.syncSession(currentData.id);

        const baseFloorMs = resolveRealTimeIntervalMs(
            currentData.profile?.realTimeInteractionIntervalMs,
        );
        if (now - this.lastRealTimeSequenceEndAt < baseFloorMs) {
            return null;
        }

        const hasLocations = Boolean(currentData.locations && currentData.locations.length > 0);
        const localProtagonist = this.getLocalProtagonist(currentData);
        const protagMaxTimeline = localProtagonist
            ? getMaxCharacterTimelineId(currentData, localProtagonist.id)
            : undefined;
        const protagLocId =
            hasLocations && localProtagonist
                ? getCurrentLocationId(currentData, localProtagonist, protagMaxTimeline)
                : undefined;

        const allInstances = getCharacterTimelineInstances(currentData);
        const aiCandidates = allInstances.filter((inst) => {
            if (inst.isProtagonistInstance) return false;
            const latest = findLatestMessageFromInteractionData(
                currentData,
                inst.character,
                undefined,
                inst.timelineId,
            )?.message;
            if (latest?.unconsciousDuration !== undefined && latest.unconsciousDuration > 0)
                return false;
            if (hasLocations && protagLocId !== undefined) {
                return (
                    getCurrentLocationId(currentData, inst.character, inst.timelineId) ===
                    protagLocId
                );
            }
            return true;
        });

        const pool: {
            item: { character: Character; timelineId: number | undefined; sensitivity: number };
            weight: number;
        }[] = [];

        for (const inst of aiCandidates) {
            const chatStaminaRatio = getLiveChatStaminaRatio(
                inst.character,
                currentData,
                inst.timelineId,
            );
            if (chatStaminaRatio <= 0) continue;

            const baseSensitivity = getEffectiveCharacterStatistic(
                inst.character,
                modality === 'visual' ? 'visualSensitivity' : 'audioSensitivity',
                currentData.profile,
            );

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

    private async runPostSequenceSceneAndCheckUps(
        currentData: InteractionData,
        deferredCheckUps: DeferredCheckUpRecord[],
        signal: AbortSignal,
        expectedEpoch?: number,
    ): Promise<InteractionData> {
        let workingData = currentData;
        const expectedSessionId = currentData.id;

        const isSuperseded = () =>
            signal.aborted ||
            this.wasStopped ||
            (expectedEpoch !== undefined && this.currentLockEpoch !== expectedEpoch) ||
            !this.isSessionActive(expectedSessionId);

        if (isSuperseded()) return workingData;

        let scenePlayedTts = false;
        let sceneVideoDurationMs = 0;

        if (sceneEngine.getIsEnabled() && hasAnySceneGenerationCapability()) {
            try {
                const sceneRes = await sceneEngine.generateSceneForLatestTurn(
                    workingData,
                    useRuntimeStore.getState().assets.characters,
                    signal,
                    {
                        playTtsOnImageRoute: true,
                        voiceLineSelector: (targetChar, sentence, segType, sig) =>
                            this.evaluateVoiceLineSelection(
                                targetChar,
                                workingData,
                                sentence,
                                segType,
                                '',
                                sig,
                            ),
                        onVoiceTrackerChange: (tracker, speaker, messageId, timelineId) => {
                            if (isSuperseded()) return;
                            this.voiceTracker = tracker;
                            this.activeSpeaker = tracker ? speaker : null;
                            this.activeSpeakerTimelineId = tracker ? timelineId : undefined;
                            this.activeMessageId = tracker ? messageId : null;
                            this.syncPerceptionSuppression(Boolean(tracker) || this.isGenerating);
                        },
                        onToast: this.deps.addToast,
                    },
                );

                if (
                    sceneRes &&
                    !isSuperseded() &&
                    this.isSessionActive(sceneRes.updatedInteractionData.id)
                ) {
                    workingData = sceneRes.updatedInteractionData;
                    scenePlayedTts = sceneRes.playedTts;
                    sceneVideoDurationMs =
                        sceneRes.scene.type === 'video' ? sceneRes.durationSeconds * 1000 : 0;
                    useRuntimeStore.setState({ interactionData: workingData });
                    saveRawInteractionData(workingData).catch(console.warn);
                    this.deps.onStateBroadcast?.({ scenes: workingData.scenes });
                }
            } catch (e) {
                if (!isSuperseded()) {
                    console.warn('[ChatSessionCoordinator] Post-turn scene generation failed:', e);
                }
            } finally {
                if (expectedEpoch === undefined || this.currentLockEpoch === expectedEpoch) {
                    this.voiceTracker = null;
                    this.activeSpeaker = null;
                    this.activeSpeakerTimelineId = undefined;
                    this.activeMessageId = null;
                }
            }
        }

        if (!isSuperseded()) {
            if (sceneVideoDurationMs > 0) {
                this.scheduleSceneMediaCompletion(sceneVideoDurationMs, expectedSessionId);
                this.anchorPerceptualFloorState(
                    sceneVideoDurationMs + HELDNER_VOICELESS_STOP_SILENCE_MS,
                    { hadAudioOutput: true },
                );
            } else if (scenePlayedTts) {
                this.anchorPerceptualFloorState(HELDNER_VOICELESS_STOP_SILENCE_MS, {
                    hadAudioOutput: true,
                });
            } else if (deferredCheckUps.length > 0) {
                const totalSilentReadingMs = deferredCheckUps.reduce((sum, item) => {
                    const clean = sanitizeToolSyntax(
                        sanitizeThinkingSyntax(item.responseText),
                        undefined,
                        true,
                    ).trim();
                    return sum + computeSilentReadingDurationMs(clean);
                }, 0);
                this.anchorPerceptualFloorState(totalSilentReadingMs, {
                    hadAudioOutput: false,
                });
            }
        }

        if (!isSuperseded() && deferredCheckUps.length > 0) {
            const deliveredAt = Date.now();
            for (const item of deferredCheckUps) {
                workingData = this.stampMessageCompletionTimestamp(
                    workingData,
                    item.messageId,
                    deliveredAt,
                );
            }

            useRuntimeStore.setState({ interactionData: workingData });
            saveRawInteractionData(workingData).catch(console.warn);

            for (const item of deferredCheckUps) {
                if (isSuperseded()) break;
                this.dispatchBackgroundCheckUpState({
                    character: item.character,
                    data: workingData,
                    responseText: item.responseText,
                    turnStartedAt: item.turnStartedAt,
                    turnEndedAt: deliveredAt,
                    wasVoiced: scenePlayedTts || sceneVideoDurationMs > 0,
                    additionalMediaDurationMs: sceneVideoDurationMs,
                    staminaConsumed: !item.isResumingExistingMessage,
                    isResumingExistingMessage: item.isResumingExistingMessage,
                    timelineId: item.timelineId,
                });
            }
        }

        return workingData;
    }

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

        const preToolData = data;
        let currentData = processPendingToolActions(data, { onToast: this.deps?.addToast });
        broadcastToolStateChanges(preToolData, currentData, this.deps?.onStateBroadcast);

        const timeTravelOutcome = await processTimeTravelPendingActions(currentData, {
            onToast: this.deps?.addToast,
        });
        currentData = timeTravelOutcome.interactionData;
        for (const request of timeTravelOutcome.futureTimeTravelRequests) {
            this.travellingDepartureIds.add(request.departureMessageId);
        }

        if (
            timeTravelOutcome.branchedToNewSession &&
            !signal?.aborted &&
            !this.wasStopped &&
            (expectedEpoch === undefined || this.currentLockEpoch === expectedEpoch)
        ) {
            useRuntimeStore.setState({ interactionData: currentData });
            saveRawInteractionData(currentData).catch(console.warn);
            this.deps?.onStateBroadcast?.({});
        }

        const futureRequests = timeTravelOutcome.futureTimeTravelRequests;
        if (futureRequests.length > 0) {
            // The departures are already in the history, so every jump has to land. If the turns
            // in between are cut short (Stop, a model error), the traveller simply arrives early.
            const sessionId = currentData.id;
            const publish = async () => {
                if (this.isSessionActive(sessionId)) {
                    useRuntimeStore.setState({ interactionData: currentData });
                } else if (!(await loadRawInteractionData(sessionId))) {
                    return; // the chat was deleted during the jump, so don't bring it back
                }
                saveRawInteractionData(currentData).catch(console.warn);
            };

            let landed = 0;
            const landNext = async (interrupted: boolean) => {
                const request = futureRequests[landed++];
                // Stop may have trimmed the reply being written, so land on what is on screen.
                const onScreen = useRuntimeStore.getState().interactionData;
                if (interrupted && onScreen?.id === sessionId) currentData = onScreen;
                currentData = completeFutureTimeTravelArrival(currentData, request, {
                    onToast: this.deps?.addToast,
                });
                await publish();
                this.deps?.onStateBroadcast?.({});
            };

            try {
                await publish();
                for (const request of futureRequests) {
                    for (let step = 0; step < request.turns && !isSuperseded(); step++) {
                        currentData = await this.runSequence(currentData, undefined, {
                            skipAmbientNarration: true,
                            lockEpoch: expectedEpoch,
                        });
                    }
                    await landNext(isSuperseded());
                }
            } finally {
                // An error skips the loop, so land whoever is still travelling.
                while (landed < futureRequests.length) await landNext(true);
                for (const request of futureRequests) this.travellingDepartureIds.delete(request.departureMessageId);
            }
        }

        return {
            updatedData: currentData,
            branchedToNewSession: timeTravelOutcome.branchedToNewSession,
        };
    }

    /** Finishes any jump that was cut off, for example by closing the app. Run when a chat is opened. */
    public landStrandedTravellers(): void {
        const data = useRuntimeStore.getState().interactionData;
        // A multiplayer guest leaves this to the host.
        if (!data?.pendingFutureArrivals?.length || this.deps?.isMultiplayerClient) return;

        const landed = landStrandedTravellers(data, id => this.travellingDepartureIds.has(id), {
            onToast: this.deps?.addToast,
        });
        if (landed === data) return;

        useRuntimeStore.setState({ interactionData: landed });
        saveRawInteractionData(landed).catch(console.warn);
        this.deps?.onStateBroadcast?.({});
    }

    private createBackgroundTurnExecutor(
        getActiveLockEpoch: () => number | null,
        contextLabel: string,
    ) {
        return async (
            d: InteractionData,
            c: Character,
            signal: AbortSignal,
            timelineId?: number,
        ) => {
            const expectedEpoch = getActiveLockEpoch();
            if (
                signal.aborted ||
                expectedEpoch === null ||
                this.currentLockEpoch !== expectedEpoch ||
                !this.isSessionActive(d.id)
            ) {
                return null;
            }
            const expectedSessionId = d.id;

            useGenerationStore.setState({
                streamingCharacter: c,
                streamingText: '',
                streamingMessageId: null,
                currentCharacterNotSafeForWorkAction: null,
            });

            let turnData = d;
            const protagonist = this.getLocalProtagonist(turnData);
            if (
                protagonist &&
                getEffectiveUseFrontCameraImage(protagonist, turnData.profile) &&
                !frontCameraEngine.isFrameStreamingActive()
            ) {
                try {
                    const freshImageBase64 = await frontCameraEngine.captureImage();
                    if (
                        signal.aborted ||
                        this.currentLockEpoch !== expectedEpoch ||
                        !this.isSessionActive(expectedSessionId)
                    ) {
                        return null;
                    }
                    if (freshImageBase64) {
                        const protagTimelineId = getMaxCharacterTimelineId(
                            turnData,
                            protagonist.id,
                        );
                        const latestMsgInfo = findLatestMessageFromInteractionData(
                            turnData,
                            protagonist,
                            Array.of('chat', 'whisper', 'tool'),
                            protagTimelineId,
                        );
                        if (
                            latestMsgInfo &&
                            (latestMsgInfo.message.messageType === 'chat' ||
                                latestMsgInfo.message.messageType === 'whisper' ||
                                latestMsgInfo.message.messageType === 'tool')
                        ) {
                            const locMessages =
                                turnData.interactionHistories[latestMsgInfo.locationId];
                            if (locMessages) {
                                const msgIdx = locMessages.findIndex(
                                    (m) => m.id === latestMsgInfo.message.id,
                                );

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
                    console.warn(`${contextLabel} front camera capture failed:`, e);
                }
            }

            if (
                signal.aborted ||
                this.currentLockEpoch !== expectedEpoch ||
                !this.isSessionActive(expectedSessionId)
            ) {
                return null;
            }

            const turnRes = await this.runSingleTurn(
                turnData,
                c,
                undefined,
                '',
                signal,
                expectedEpoch,
                timelineId,
            );
            let updatedData = turnRes.data;
            if (
                signal.aborted ||
                this.currentLockEpoch !== expectedEpoch ||
                this.wasStopped ||
                !this.isSessionActive(expectedSessionId)
            ) {
                return null;
            }

            const applied = await this.applyAllPendingToolActions(
                updatedData,
                signal,
                expectedEpoch,
            );
            updatedData = applied.updatedData;

            if (
                !signal.aborted &&
                this.currentLockEpoch === expectedEpoch &&
                !this.wasStopped &&
                turnRes.producedResponse &&
                (turnRes.deferredSceneCheckUp !== null ||
                    (sceneEngine.getIsEnabled() && hasAnySceneGenerationCapability()))
            ) {
                updatedData = await this.runPostSequenceSceneAndCheckUps(
                    updatedData,
                    turnRes.deferredSceneCheckUp ? [turnRes.deferredSceneCheckUp] : [],
                    signal,
                    expectedEpoch,
                );
            }

            visualPerceptionEngine.resetAccumulatedMotion();
            audioPerceptionEngine.resetAccumulatedAudio();
            screenPerceptionEngine.resetAccumulatedScreen();

            const endNow = Date.now();
            this.lastRealTimeSequenceEndAt =
                this.perceptualFloorReadyAt > endNow ? this.perceptualFloorReadyAt : endNow;

            return {
                interactionData: updatedData,
                isCompleted: true,
                wasVoiced: turnRes.wasVoiced,
            };
        };
    }

    private resetBackgroundPacing(): void {
        this.resetProactivePacing();
        this.resetAutonomousPacing();
    }

    public resetProactivePacing(): void {
        const state = useRuntimeStore.getState();
        if (
            isCheckUpSchedulingEnabled(state.interactionData?.profile) &&
            !this.deps?.isMultiplayerClient
        ) {
            if (this.characterMind.getIsRunning()) {
                this.characterMind.rearm();
            } else {
                this.startProactiveMode();
            }
        }
    }

    public startProactiveMode(): void {
        if (this.deps?.isMultiplayerClient) {
            this.stopProactiveMode(true);
            return;
        }
        let activeProactiveLockEpoch: number | null = null;
        let activeProactiveSessionId: string | null = null;
        const executor = this.createBackgroundTurnExecutor(
            () => activeProactiveLockEpoch,
            'Proactive',
        );

        const checkCanAct = (): boolean => {
            if (this.isPerceptualOutputActive()) return false;
            const state = useRuntimeStore.getState();
            const hasActiveModel = Boolean(
                state.selectedLanguageModel || state.activeLanguageModelStrategy,
            );
            return hasActiveModel && isCheckUpSchedulingEnabled(state.interactionData?.profile);
        };

        const getData = (): InteractionData | null => useRuntimeStore.getState().interactionData;

        const setData = (data: InteractionData): void => {
            if (
                activeProactiveLockEpoch === null ||
                this.currentLockEpoch !== activeProactiveLockEpoch ||
                (activeProactiveSessionId && data.id !== activeProactiveSessionId) ||
                !this.isSessionActive(data.id)
            ) {
                return;
            }
            useRuntimeStore.setState({ interactionData: data });
            saveRawInteractionData(data).catch(console.warn);
            this.deps?.onStateBroadcast?.({});
        };

        const onSpeakerChange = (char: Character | null): void => {
            if (
                activeProactiveLockEpoch === null ||
                this.currentLockEpoch !== activeProactiveLockEpoch
            )
                return;
            useGenerationStore.setState({
                streamingCharacter: char,
                streamingText: '',
                streamingMessageId: null,
                currentCharacterNotSafeForWorkAction: null,
            });
        };

        this.characterMind.start(
            executor,
            checkCanAct,
            getData,
            setData,
            onSpeakerChange,
            () => {
                if (!this.acquireLock(true)) return false;
                activeProactiveLockEpoch = this.currentLockEpoch;
                activeProactiveSessionId = useRuntimeStore.getState().interactionData?.id ?? null;
                return true;
            },
            () => {
                if (activeProactiveLockEpoch !== null) {
                    const epochToRelease = activeProactiveLockEpoch;
                    activeProactiveLockEpoch = null;
                    activeProactiveSessionId = null;
                    this.releaseLockIfCurrent(epochToRelease);
                }
            },
            () => {
                const now = Date.now();
                // A draft is looked at again every second, as it may be sent or cleared.
                return Math.max(
                    0,
                    this.activeSceneMediaUntil - now,
                    Math.min(this.draftHoldUntil - now, 1000),
                );
            },
            (data: InteractionData) => this.getActivePromptBlocks(data),
            () => useRuntimeStore.getState().interactionShells,
        );
    }

    public stopProactiveMode(clearRecords = false): void {
        this.characterMind.stop(clearRecords);
    }

    public resetAutonomousPacing(): void {
        const state = useRuntimeStore.getState();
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
        const executor = this.createBackgroundTurnExecutor(
            () => activeAutonomousLockEpoch,
            'Autonomous',
        );

        const checkCanAct = (): boolean => {
            if (this.isPerceptualOutputActive()) return false;
            const state = useRuntimeStore.getState();
            const hasActiveModel = Boolean(
                state.selectedLanguageModel || state.activeLanguageModelStrategy,
            );
            return hasActiveModel && Boolean(state.interactionData?.profile?.autonomousMode);
        };

        const getData = (): InteractionData | null => useRuntimeStore.getState().interactionData;

        const setData = (data: InteractionData): void => {
            if (
                activeAutonomousLockEpoch === null ||
                this.currentLockEpoch !== activeAutonomousLockEpoch ||
                (activeAutonomousSessionId && data.id !== activeAutonomousSessionId) ||
                !this.isSessionActive(data.id)
            ) {
                return;
            }
            useRuntimeStore.setState({ interactionData: data });
            saveRawInteractionData(data).catch(console.warn);
            this.deps?.onStateBroadcast?.({});
        };

        const onSpeakerChange = (char: Character | null): void => {
            if (
                activeAutonomousLockEpoch === null ||
                this.currentLockEpoch !== activeAutonomousLockEpoch
            )
                return;
            useGenerationStore.setState({
                streamingCharacter: char,
                streamingText: '',
                streamingMessageId: null,
                currentCharacterNotSafeForWorkAction: null,
            });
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
                activeAutonomousSessionId = useRuntimeStore.getState().interactionData?.id ?? null;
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
            (data: InteractionData) => this.getActivePromptBlocks(data),
            () => useRuntimeStore.getState().interactionShells,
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
    ): Promise<SingleTurnExecutionResult> {
        let activeData = currentData;
        const expectedSessionId = currentData.id;
        const ownerEpoch = expectedEpoch ?? this.currentLockEpoch;
        const wasCallerResumingExistingMessage = Boolean(resumingMessageId);

        const isSuperseded = () =>
            this.currentLockEpoch !== ownerEpoch ||
            this.wasStopped ||
            Boolean(externalSignal?.aborted) ||
            !this.isSessionActive(expectedSessionId);

        if (isSuperseded()) {
            return {
                data: activeData,
                producedResponse: false,
                wasVoiced: false,
                deferredSceneCheckUp: null,
            };
        }

        activeData = await this.resolvePendingApiMessages(activeData, externalSignal, ownerEpoch);
        if (isSuperseded()) {
            return {
                data: activeData,
                producedResponse: false,
                wasVoiced: false,
                deferredSceneCheckUp: null,
            };
        }

        this.activeSpeaker = character;
        this.activeSpeakerTimelineId = timelineId;
        this.activeTurnYieldDmProb = 0.5;
        this.activeTurnHoldDmProb = 0.5;
        this.isEvaluatingInterruptibility = false;
        this.lastEvaluatedInterruptMessageId = null;

        const turnStartedAt = Date.now();
        this.activeTurnStartedAt = turnStartedAt;
        let turnProducedResponse = false;
        let turnWasVoiced = false;
        let deferredSceneCheckUp: DeferredCheckUpRecord | null = null;

        const profile = activeData.profile;
        const promptBlocks = this.getActivePromptBlocks(activeData);
        let currentExistingText = existingText;
        let autoResumeCount = 0;

        const narratorBehaviour = profile?.textGenerationBehaviourOnNarration ?? 'wait';

        const charLocationId = getCurrentLocationId(activeData, character, timelineId) || 'global';
        const protagonist = this.getLocalProtagonist(activeData);
        const protagonistTimelineId = protagonist
            ? getMaxCharacterTimelineId(activeData, protagonist.id)
            : undefined;
        const protagonistLocationId = protagonist
            ? getCurrentLocationId(activeData, protagonist, protagonistTimelineId) || 'global'
            : 'global';
        const isBackground = charLocationId !== protagonistLocationId;

        const createdPlaceholderId = !resumingMessageId
            ? (() => {
                  const aiMessage = createMessage(character, {
                      text: currentExistingText,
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
                      streamingMessageId: this.activeMessageId,
                      currentCharacterNotSafeForWorkAction: null,
                  });

                  if (this.isSessionActive(expectedSessionId)) {
                      useRuntimeStore.setState({ interactionData: activeData });
                      saveRawInteractionData(activeData).catch(console.warn);
                  }
                  return aiMessage.id;
              })()
            : null;

        if (!createdPlaceholderId) {
            this.activeMessageId = resumingMessageId ?? null;
            const existingNotSafeForWorkAction = resumingMessageId
                ? (getMessageByIdFromInteractionData(activeData, resumingMessageId)?.message
                      .characterNotSafeForWorkAction ?? null)
                : null;
            const currentLoading = useGenerationStore.getState().loadingLocations || {};
            useGenerationStore.setState({
                loadingLocations: { ...currentLoading, [charLocationId]: true },
                isLoading: isBackground ? useGenerationStore.getState().isLoading : true,
                streamingCharacter: character,
                streamingText: currentExistingText,
                streamingMessageId: this.activeMessageId,
                currentCharacterNotSafeForWorkAction: existingNotSafeForWorkAction,
            });
        }

        let activeExternalAbortCleanup: (() => void) | null = null;
        let isSpeculatingMarkov = false;
        let pendingSpeculativeText: string | null = null;
        let lastTokenTimestamp = 0;
        let lastShadowSampleText = '';
        let lastSpeculatedTriggerText = '';
        const shadowMarkovSamples: { prefix: string; predictions: string[] }[] = [];
        let handedOffVoiceTrackerToContinue = false;
        let shouldDeferTtsForScene = false;

        try {
            if (profile?.enableCharacterExpression) {
                sentimentAnalysisEngine.initialize().catch((error) => console.debug('[ChatSessionCoordinator] Could not initialize sentiment analysis:', error));
            } else {
                sentimentAnalysisEngine.unload();
            }

            let borrowedModel: LanguageModel | null = null;
            if (this.deps.requestBorrowedModel) {
                try {
                    borrowedModel = await this.deps.requestBorrowedModel();
                } catch (e) {
                    console.warn('Failed to borrow model from peer:', e);
                }
            }

            if (isSuperseded()) {
                return {
                    data: activeData,
                    producedResponse: false,
                    wasVoiced: false,
                    deferredSceneCheckUp: null,
                };
            }

            const charHistory = getLocalMessageHistory(
                activeData,
                character,
                characterExternalTextMessageTypes,
                undefined,
                timelineId,
            ) as TextMessage[];
            speculativeMarkovEngine.syncMessages(
                charHistory.map((m) => ({
                    text: m.text,
                    lastUpdatedTimestamp: m.lastUpdatedTimestamp,
                })),
                character.id,
                activeData.id,
            );

            if (narratorBehaviour !== 'continue' && this.backgroundVoiceTracker) {
                this.backgroundVoiceMeta = null;
                this.backgroundVoiceTracker.stopImmediate();
                this.backgroundVoiceTracker = null;
            }

            if (this.voiceTracker) {
                this.voiceTracker.stopImmediate();
                this.voiceTracker = null;
            }

            const isVoiceEnabledInProfile = profile?.narrateTexts
                ? Object.values(profile.narrateTexts).some((v) => v === true)
                : false;

            shouldDeferTtsForScene =
                sceneEngine.getIsEnabled() && hasAnySceneGenerationCapability();

            if (isVoiceEnabledInProfile && !shouldDeferTtsForScene) {
                const tracker = new StreamingVoiceTracker(
                    character,
                    useRuntimeStore.getState().assets.characters,
                    (targetChar, sentence, segType, sig) =>
                        this.evaluateVoiceLineSelection(
                            targetChar,
                            activeData,
                            sentence,
                            segType,
                            useGenerationStore.getState().streamingText || currentExistingText,
                            sig,
                            ...(targetChar.id === character.id ? ([timelineId] as const) : []),
                        ),
                );
                if (currentExistingText) tracker.feed(currentExistingText);
                const voiceStarted = await tracker.start().catch((error) => { console.warn('[ChatSessionCoordinator] Failed to start the voice tracker:', error); return false; });
                if (voiceStarted && !isSuperseded()) {
                    this.voiceTracker = tracker;
                    turnWasVoiced = true;
                } else {
                    tracker.stopImmediate();
                    this.voiceTracker = null;
                }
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
                        activeExternalAbortCleanup = () =>
                            externalSignal.removeEventListener('abort', onExternalAbort);
                    }
                }

                if (isSuperseded() || turnAbortCtrl.signal.aborted) break;

                useGenerationStore.setState({
                    streamingCharacter: character,
                    streamingText: currentExistingText,
                    streamingMessageId: this.activeMessageId,
                });

                const currentState = useRuntimeStore.getState();

                const callbacks = {
                    onDisplayText: (text: string) => {
                        if (isSuperseded() || turnAbortCtrl.signal.aborted) return;

                        const currentStoreData = useRuntimeStore.getState().interactionData;
                        if (!currentStoreData || currentStoreData.id !== expectedSessionId) return;

                        const commitDisplayUpdate = (displayText: string) => {
                            const latestStoreData = useRuntimeStore.getState().interactionData;
                            if (!latestStoreData || latestStoreData.id !== expectedSessionId)
                                return null;
                            useGenerationStore.setState({ streamingText: displayText });
                            const updated = updatePartialMessageInInteractionData(
                                latestStoreData,
                                character,
                                displayText,
                                undefined,
                                resumingMessageId!,
                                timelineId,
                            );
                            activeData = updated;
                            useRuntimeStore.setState({ interactionData: updated });
                            return updated;
                        };

                        if (this.isStreamingSuspended) {
                            this.suspendedTextBuffer = text;
                            this.onSuspensionRelease = (releasedText: string) => {
                                if (!isSuperseded() && !turnAbortCtrl.signal.aborted) {
                                    commitDisplayUpdate(releasedText);
                                }
                            };
                            return;
                        }

                        const updated = commitDisplayUpdate(text);
                        if (!updated) return;

                        if (
                            this.voiceTracker &&
                            !this.isEvaluatingInterruptibility &&
                            this.lastEvaluatedInterruptMessageId !== resumingMessageId &&
                            /[.!?,;:\n]/.test(text)
                        ) {
                            this.isEvaluatingInterruptibility = true;
                            this.lastEvaluatedInterruptMessageId = resumingMessageId ?? null;
                            void this.evaluateTurnInterruptibilityWithDecisionModel(
                                character,
                                updated,
                                text,
                                turnAbortCtrl.signal,
                                timelineId,
                            ).finally(() => {
                                this.isEvaluatingInterruptibility = false;
                            });
                        }

                        const now = Date.now();
                        const timeSinceLastToken =
                            lastTokenTimestamp > 0 ? now - lastTokenTimestamp : 25;
                        lastTokenTimestamp = now;

                        const isBoundary =
                            text.endsWith(' ') || text.endsWith('\n') || /[.!?]$/.test(text);
                        if (!isBoundary || this.isSkippingThinking) return;

                        const latestState = useRuntimeStore.getState();
                        const model =
                            borrowedModel ??
                            latestState.selectedLanguageModel ??
                            getLanguageModelEngine().getContext();
                        const usageData = latestState.modelUsageData;
                        const outputCost = model?.outputCostPerOneMillionOfTokens || 3;
                        const cacheMissCost = model?.inputCacheMissCostPerOneMillionOfTokens || 0.3;

                        const profileTemp = Number(
                            profile?.characterLanguageModelTokenSampler?.parameters?.temperature,
                        );
                        const charTemp = Number(
                            character.languageModelTokenSampler?.parameters?.temperature,
                        );
                        let temperature = 1.0;
                        if (!Number.isNaN(profileTemp)) temperature = profileTemp;
                        else if (!Number.isNaN(charTemp)) temperature = charTemp;
                        temperature = Math.max(0.1, temperature);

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
                                shadowMarkovSamples.push({
                                    prefix: text,
                                    predictions: Array.of(shadowPred),
                                });
                            }
                        }

                        if (
                            profile?.enableSpeculativeMarkov &&
                            !isSpeculatingMarkov &&
                            text !== lastSpeculatedTriggerText
                        ) {
                            const costRatio = cacheMissCost / outputCost;
                            if (costRatio < 1) {
                                const modelId = model?.id || '';
                                const TTFT_ms =
                                    usageData?.languageModelAverageTimeToFirstToken?.[modelId] ??
                                    500;
                                const msPerToken =
                                    usageData?.languageModelAverageLatencyMsPerToken?.[modelId] ??
                                    25;
                                const latencyFactor = calculateLatencyFactor(
                                    timeSinceLastToken,
                                    TTFT_ms,
                                    msPerToken,
                                );

                                const TTFT_seconds = TTFT_ms / 1000;
                                const TPS = 1000 / msPerToken;
                                const baseThreshold = (TTFT_seconds * TPS) / (1 - costRatio);
                                const minimumTokensThreshold = Math.ceil(
                                    baseThreshold * latencyFactor,
                                );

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
                                )
                                    .then((acceptedPrediction) => {
                                        if (
                                            !acceptedPrediction ||
                                            isSuperseded() ||
                                            turnAbortCtrl.signal.aborted
                                        ) {
                                            return;
                                        }

                                        const latestStream =
                                            useGenerationStore.getState().streamingText ||
                                            snapshotText;
                                        const speculativeFullText =
                                            snapshotText + acceptedPrediction;

                                        if (
                                            latestStream === snapshotText ||
                                            (speculativeFullText.startsWith(latestStream) &&
                                                speculativeFullText.length > latestStream.length)
                                        ) {
                                            pendingSpeculativeText = speculativeFullText;
                                            lastSpeculatedTriggerText = speculativeFullText;
                                            turnAbortCtrl.abort();
                                            return;
                                        }

                                        if (
                                            latestStream.startsWith(snapshotText) &&
                                            latestStream.length > snapshotText.length
                                        ) {
                                            const streamDelta = latestStream.slice(
                                                snapshotText.length,
                                            );
                                            speculativeMarkovEngine.applyContrastiveUpdate(
                                                snapshotText,
                                                streamDelta,
                                                acceptedPrediction,
                                                character.id,
                                                activeData.id,
                                            );
                                            const acceptedTokens = acceptedPrediction
                                                .trim()
                                                .split(/\s+/)
                                                .filter(Boolean).length;
                                            const deltaTokens = streamDelta
                                                .trim()
                                                .split(/\s+/)
                                                .filter(Boolean).length;
                                            if (
                                                acceptedTokens - deltaTokens >=
                                                minimumTokensThreshold
                                            ) {
                                                pendingSpeculativeText = speculativeFullText;
                                                lastSpeculatedTriggerText = speculativeFullText;
                                                turnAbortCtrl.abort();
                                            }
                                        }
                                    })
                                    .finally(() => {
                                        isSpeculatingMarkov = false;
                                    });
                            }
                        }
                    },
                    onLatency: (ms: number) => {
                        if (!isSuperseded())
                            useGenerationStore.getState().setStats({ latency: ms });
                    },
                    onTimeToFirstToken: (ms: number) => {
                        if (!isSuperseded())
                            useGenerationStore.getState().setStats({ timeToFirstToken: ms });
                    },
                    onExpression: (expr: string) => {
                        if (!isSuperseded())
                            useGenerationStore.setState({ currentCharacterExpression: expr });
                    },
                    onNotSafeForWorkAction: (notSafeForWorkAct: string | null) => {
                        if (isSuperseded()) return;
                        useGenerationStore.setState({
                            currentCharacterNotSafeForWorkAction: notSafeForWorkAct,
                        });
                        const latestStoreData = useRuntimeStore.getState().interactionData;
                        if (
                            latestStoreData &&
                            latestStoreData.id === expectedSessionId &&
                            resumingMessageId
                        ) {
                            const currentText =
                                useGenerationStore.getState().streamingText || currentExistingText;
                            const updated = updatePartialMessageInInteractionData(
                                latestStoreData,
                                character,
                                currentText,
                                undefined,
                                resumingMessageId,
                                timelineId,
                                notSafeForWorkAct,
                            );
                            activeData = updated;
                            useRuntimeStore.setState({ interactionData: updated });
                        }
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
                    textBeforeTurn: existingText,
                };

                const outcome = await this.characterActor.executeTurn(params);

                if (isSuperseded()) {
                    const currentStoreData = useRuntimeStore.getState().interactionData;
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
                    const currentStoreData = useRuntimeStore.getState().interactionData;
                    if (currentStoreData && currentStoreData.id === expectedSessionId) {
                        activeData = updatePartialMessageInInteractionData(
                            currentStoreData,
                            character,
                            currentExistingText,
                            undefined,
                            resumingMessageId,
                            timelineId,
                        );
                        useRuntimeStore.setState({ interactionData: activeData });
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
                    const currentStoreData = useRuntimeStore.getState().interactionData;
                    if (currentStoreData && currentStoreData.id === expectedSessionId) {
                        activeData = updatePartialMessageInInteractionData(
                            currentStoreData,
                            character,
                            currentExistingText,
                            undefined,
                            resumingMessageId!,
                            timelineId,
                        );
                        useRuntimeStore.setState({ interactionData: activeData });
                    }
                    continue;
                }

                if ('error' in outcome) {
                    if (outcome.error.type !== 'aborted') {
                        this.deps.addToast(`Inference Error: ${outcome.error.message}`, 'error');
                    }
                    const currentStoreData = useRuntimeStore.getState().interactionData;
                    if (currentStoreData && currentStoreData.id === expectedSessionId) {
                        activeData = currentStoreData;
                    }
                    break;
                }

                const { result } = outcome;
                if (result.modelUsageData)
                    useRuntimeStore.setState({ modelUsageData: result.modelUsageData });

                // A name tag the decision model chose to keep was hidden while streaming.
                if (result.showFinalText) {
                    useGenerationStore.setState({ streamingText: result.displayText });
                }

                if (shadowMarkovSamples.length > 0) {
                    const finalReferenceText = result.displayText || result.rawText;
                    if (finalReferenceText) {
                        for (const sample of shadowMarkovSamples) {
                            if (
                                finalReferenceText.startsWith(sample.prefix) &&
                                finalReferenceText.length > sample.prefix.length
                            ) {
                                const actualContinuation = finalReferenceText.slice(
                                    sample.prefix.length,
                                );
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
                    useRuntimeStore.setState({ interactionData: activeData });
                    saveRawInteractionData(activeData).catch(console.warn);
                    this.deps.onStateBroadcast?.({});

                    const targetBroadcastMsg = resumingMessageId
                        ? getMessageByIdFromInteractionData(activeData, resumingMessageId)?.message
                        : findLatestMessageFromInteractionData(
                              activeData,
                              character,
                              undefined,
                              timelineId,
                          )?.message;
                    if (targetBroadcastMsg) this.deps.onMessageBroadcast?.(targetBroadcastMsg);
                }

                const evaluation = evaluateAutoResumeSignals(
                    profile,
                    result.rawText,
                    autoResumeCount,
                );
                if (evaluation.shouldResume && !isSuperseded() && !result.isCompleted) {
                    autoResumeCount++;
                    activeData = injectStopSignals(activeData, evaluation.patternsToInject);
                    currentExistingText = result.rawText;
                    continue;
                }

                if (
                    this.voiceTracker &&
                    !this.isEvaluatingInterruptibility &&
                    this.lastEvaluatedInterruptMessageId !== resumingMessageId &&
                    result.rawText
                ) {
                    this.isEvaluatingInterruptibility = true;
                    this.lastEvaluatedInterruptMessageId = resumingMessageId ?? null;
                    void this.evaluateTurnInterruptibilityWithDecisionModel(
                        character,
                        activeData,
                        result.rawText,
                        turnAbortCtrl.signal,
                        timelineId,
                    ).finally(() => {
                        this.isEvaluatingInterruptibility = false;
                    });
                }

                if (this.currentLockEpoch === ownerEpoch && this.isSessionActive(expectedSessionId)) {
                    if (
                        !useGenerationStore.getState().streamingText &&
                        (result.displayText || result.rawText)
                    ) {
                        useGenerationStore.setState({
                            streamingText: result.displayText || result.rawText,
                            streamingMessageId: resumingMessageId,
                        });
                    }
                }

                if (this.voiceTracker && !isSuperseded()) {
                    if (narratorBehaviour === 'wait' || narratorBehaviour === 'interrupt') {
                        // An interrupt clears this.voiceTracker while we wait, and the next turn may fill it.
                        const playing = this.voiceTracker;
                        await playing.waitForPlaybackCompletion().catch((error) => console.debug('[ChatSessionCoordinator] Waiting for voice playback failed:', error));
                        playing.stopImmediate();
                        if (this.voiceTracker === playing) this.voiceTracker = null;
                    } else {
                        if (
                            this.backgroundVoiceTracker &&
                            this.backgroundVoiceTracker !== this.voiceTracker
                        ) {
                            this.backgroundVoiceMeta = null;
                            this.backgroundVoiceTracker.stopImmediate();
                        }
                        const trackerToFlush = this.voiceTracker;
                        const bgRecord: DeferredCheckUpRecord = {
                            sessionId: expectedSessionId,
                            character,
                            timelineId,
                            messageId: resumingMessageId,
                            responseText: result.rawText,
                            turnStartedAt,
                            isResumingExistingMessage: wasCallerResumingExistingMessage,
                        };
                        this.backgroundVoiceTracker = trackerToFlush;
                        this.backgroundVoiceMeta = bgRecord;
                        this.voiceTracker = null;
                        handedOffVoiceTrackerToContinue = true;
                        this.syncPerceptionSuppression(true);

                        void trackerToFlush
                            .flushAndStop()
                            .catch(() => {
                                trackerToFlush.stopImmediate();
                            })
                            .finally(() => {
                                const wasStillActiveBg =
                                    this.backgroundVoiceTracker === trackerToFlush;
                                const completedMeta = wasStillActiveBg
                                    ? this.backgroundVoiceMeta
                                    : null;
                                if (wasStillActiveBg) {
                                    this.backgroundVoiceTracker = null;
                                    this.backgroundVoiceMeta = null;
                                }

                                if (
                                    completedMeta &&
                                    this.isSessionActive(completedMeta.sessionId) &&
                                    !this.isUserSpeechBusy()
                                ) {
                                    const bgEndedAt = Date.now();
                                    this.anchorPerceptualFloorState(
                                        HELDNER_VOICELESS_STOP_SILENCE_MS,
                                        { hadAudioOutput: true },
                                    );
                                    this.syncPerceptionSuppression();

                                    const latestStoreData =
                                        useRuntimeStore.getState().interactionData;
                                    if (
                                        latestStoreData &&
                                        latestStoreData.id === completedMeta.sessionId
                                    ) {
                                        const stamped = this.stampMessageCompletionTimestamp(
                                            latestStoreData,
                                            completedMeta.messageId,
                                            bgEndedAt,
                                        );
                                        if (stamped !== latestStoreData) {
                                            useRuntimeStore.setState({ interactionData: stamped });
                                            saveRawInteractionData(stamped).catch(console.warn);
                                        }

                                        this.dispatchBackgroundCheckUpState({
                                            character: completedMeta.character,
                                            data: stamped,
                                            responseText: completedMeta.responseText,
                                            turnStartedAt: completedMeta.turnStartedAt,
                                            turnEndedAt: bgEndedAt,
                                            wasVoiced: true,
                                            additionalMediaDurationMs: 0,
                                            staminaConsumed:
                                                !completedMeta.isResumingExistingMessage,
                                            isResumingExistingMessage:
                                                completedMeta.isResumingExistingMessage,
                                            timelineId: completedMeta.timelineId,
                                        });

                                        if (
                                            this.isSessionActive(completedMeta.sessionId) &&
                                            !this.isPerceptualOutputActive()
                                        ) {
                                            this.resetAutonomousPacing();
                                        }
                                    }
                                } else {
                                    this.syncPerceptionSuppression();
                                }
                            });
                    }
                }

                if (isSuperseded()) {
                    const currentStoreData = useRuntimeStore.getState().interactionData;
                    if (currentStoreData && currentStoreData.id === expectedSessionId) {
                        activeData = currentStoreData;
                    }
                    break;
                }

                if (this.currentLockEpoch === ownerEpoch) {
                    this.activeMessageId = null;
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
            const deliveredAt = Date.now();

            if (
                !turnProducedResponse &&
                createdPlaceholderId &&
                this.currentLockEpoch === ownerEpoch &&
                this.isSessionActive(expectedSessionId)
            ) {
                const latestMsg = getMessageByIdFromInteractionData(
                    activeData,
                    createdPlaceholderId,
                )?.message;
                const hasTextContent = Boolean(
                    latestMsg && hasText(latestMsg) && latestMsg.text.trim().length > 0,
                );
                if (!hasTextContent) {
                    activeData = this.removeMessageById(activeData, createdPlaceholderId);
                    useRuntimeStore.setState({ interactionData: activeData });
                    saveRawInteractionData(activeData).catch(console.warn);
                }
            }

            const history = getGlobalMessageHistory(activeData);
            const isAtTip =
                !resumingMessageId ||
                (history.length > 0 && history.at(-1)?.id === resumingMessageId);
            if (!isSuperseded() && isAtTip && turnProducedResponse) {
                // The paragraph limit, skip-thinking and speculation also abort the turn's
                // controller. A real cancel would have been caught above, so start a fresh one.
                if (this.abortController?.signal.aborted) {
                    const summaryAbortCtrl = new AbortController();
                    this.abortController = summaryAbortCtrl;
                    const onExternalAbort = () => summaryAbortCtrl.abort();
                    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
                    activeExternalAbortCleanup?.();
                    activeExternalAbortCleanup = () =>
                        externalSignal?.removeEventListener('abort', onExternalAbort);
                }
                await runSummarization({
                    data: activeData,
                    character,
                    promptBlocks,
                    signal: this.abortController?.signal,
                    setInteractionData: (d: InteractionData) => {
                        if (isSuperseded()) return;
                        activeData = d;
                        useRuntimeStore.setState({ interactionData: d });
                    },
                    addToast: this.deps.addToast,
                });
            }

            if (!isSuperseded() && turnProducedResponse) {
                if (shouldDeferTtsForScene) {
                    deferredSceneCheckUp = {
                        sessionId: expectedSessionId,
                        character,
                        timelineId,
                        messageId: resumingMessageId,
                        responseText: currentExistingText,
                        turnStartedAt,
                        isResumingExistingMessage: wasCallerResumingExistingMessage,
                    };
                } else if (!handedOffVoiceTrackerToContinue) {
                    const cleanObservable = sanitizeToolSyntax(
                        sanitizeThinkingSyntax(currentExistingText),
                        undefined,
                        true,
                    ).trim();

                    const rawHoldOffMs = turnWasVoiced
                        ? HELDNER_VOICELESS_STOP_SILENCE_MS
                        : computeSilentReadingDurationMs(cleanObservable);
                    const elapsedPostDeliveryMs = Math.max(0, Date.now() - deliveredAt);
                    const remainingHoldOffMs = Math.max(0, rawHoldOffMs - elapsedPostDeliveryMs);

                    this.anchorPerceptualFloorState(remainingHoldOffMs, {
                        hadAudioOutput: turnWasVoiced,
                    });

                    activeData = this.stampMessageCompletionTimestamp(
                        activeData,
                        resumingMessageId,
                        deliveredAt,
                    );
                    if (this.isSessionActive(expectedSessionId)) {
                        useRuntimeStore.setState({ interactionData: activeData });
                        saveRawInteractionData(activeData).catch(console.warn);
                    }

                    this.dispatchBackgroundCheckUpState({
                        character,
                        data: activeData,
                        responseText: currentExistingText,
                        turnStartedAt,
                        turnEndedAt: deliveredAt,
                        wasVoiced: turnWasVoiced,
                        additionalMediaDurationMs: 0,
                        staminaConsumed: false,
                        isResumingExistingMessage: wasCallerResumingExistingMessage,
                        timelineId,
                    });
                }
            }
        } finally {
            activeExternalAbortCleanup?.();
            if (!handedOffVoiceTrackerToContinue && this.voiceTracker && this.currentLockEpoch === ownerEpoch) {
                this.voiceTracker.stopImmediate();
                this.voiceTracker = null;
            }
            if (this.currentLockEpoch === ownerEpoch) {
                this.activeMessageId = null;
                const currentLoading = { ...(useGenerationStore.getState().loadingLocations || {}) };
                delete currentLoading[charLocationId];

                useGenerationStore.setState({
                    loadingLocations: currentLoading,
                    isLoading: isBackground ? useGenerationStore.getState().isLoading : false,
                    streamingText: '',
                    streamingCharacter: null,
                    streamingMessageId: null,
                    currentCharacterNotSafeForWorkAction: null,
                });
            }
        }

        return {
            data: activeData,
            producedResponse: turnProducedResponse,
            wasVoiced: turnWasVoiced,
            deferredSceneCheckUp,
        };
    }

    private async runSequence(
        startData: InteractionData,
        excludeFromSequence?: Set<string>,
        options?: {
            skipAmbientNarration?: boolean;
            lockEpoch?: number;
            precedingDeliveredTurn?: { observableText: string; wasVoiced: boolean };
            initialDeferredCheckUps?: DeferredCheckUpRecord[];
        },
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

        const deferredSceneCheckUps: DeferredCheckUpRecord[] = [
            ...(options?.initialDeferredCheckUps ?? []),
        ];

        let didAnyoneTakeTurn = false;
        const executor = async (
            d: InteractionData,
            c: Character,
            signal?: AbortSignal,
            timelineId?: number,
        ) => {
            if (isSuperseded() || signal?.aborted) return null;
            didAnyoneTakeTurn = true;
            useGenerationStore.setState({
                streamingCharacter: c,
                streamingText: '',
                streamingMessageId: null,
                currentCharacterNotSafeForWorkAction: null,
            });
            const turnRes = await this.runSingleTurn(
                d,
                c,
                undefined,
                '',
                signal ?? seqAbortCtrl.signal,
                expectedEpoch,
                timelineId,
            );
            currentData = turnRes.data;
            if (turnRes.producedResponse) {
                this.characterMind.settleReply(getCharacterTimelineKey(c.id, timelineId));
            }
            if (turnRes.deferredSceneCheckUp) {
                deferredSceneCheckUps.push(turnRes.deferredSceneCheckUp);
            }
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

            return {
                interactionData: currentData,
                isCompleted: true,
                wasVoiced: turnRes.wasVoiced,
            };
        };

        const result = await runTurnSequence(
            currentData,
            executor,
            seqAbortCtrl,
            (c) => {
                if (!isSuperseded()) {
                    useGenerationStore.setState({
                        streamingCharacter: c,
                        streamingText: '',
                        streamingMessageId: null,
                        currentCharacterNotSafeForWorkAction: null,
                    });
                }
            },
            (d) => {
                if (!isSuperseded() && d.id === expectedSessionId) {
                    currentData = d;
                    useRuntimeStore.setState({ interactionData: d });
                }
            },
            {
                excludeFromSequence,
                allPromptBlocks: this.getActivePromptBlocks(currentData),
                allRawInteractionDataShells: useRuntimeStore.getState().interactionShells,
                precedingDeliveredTurn: options?.precedingDeliveredTurn,
            },
        );

        if (isSuperseded() || seqAbortCtrl.signal.aborted) {
            return currentData;
        }

        if (result && this.isSessionActive(result.interactionData.id)) {
            currentData = result.interactionData;
            useRuntimeStore.setState({ interactionData: currentData });
            saveRawInteractionData(currentData).catch(console.warn);
        }

        const postTurnCount = getGlobalMessageHistory(currentData).length;
        if (postTurnCount > preTurnCount) {
            visualPerceptionEngine.resetAccumulatedMotion();
            audioPerceptionEngine.resetAccumulatedAudio();
            screenPerceptionEngine.resetAccumulatedScreen();
        }

        if (
            !options?.skipAmbientNarration &&
            postTurnCount <= preTurnCount &&
            currentData.profile?.enableAmbientNarration &&
            !isSuperseded()
        ) {
            const ambientData = await this.generateAmbientNarration(
                currentData,
                seqAbortCtrl.signal,
                expectedEpoch,
            );
            if (ambientData && !isSuperseded() && this.isSessionActive(ambientData.id)) {
                currentData = ambientData;
                useRuntimeStore.setState({ interactionData: currentData });
                saveRawInteractionData(currentData).catch(console.warn);
                const latestNarration = getGlobalMessageHistory(
                    currentData,
                    Array.of('narration'),
                ).at(-1);
                if (latestNarration) this.deps.onMessageBroadcast?.(latestNarration);
            }
        }

        if (
            !isSuperseded() &&
            (deferredSceneCheckUps.length > 0 ||
                (sceneEngine.getIsEnabled() && hasAnySceneGenerationCapability()))
        ) {
            currentData = await this.runPostSequenceSceneAndCheckUps(
                currentData,
                deferredSceneCheckUps,
                seqAbortCtrl.signal,
                expectedEpoch,
            );
        }

        if (!isSuperseded()) {
            // An excluded character has had its turn already, or answers on a timer.
            if (!didAnyoneTakeTurn && !excludeFromSequence?.size) {
                this.scheduleCheckUpsAfterSilence(currentData);
            }
            const endNow = Date.now();
            this.lastRealTimeSequenceEndAt =
                this.perceptualFloorReadyAt > endNow ? this.perceptualFloorReadyAt : endNow;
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
        const protagonistTimelineId = protagonist
            ? getMaxCharacterTimelineId(data, protagonist.id)
            : undefined;
        const coLocatedCount = protagonist
            ? getCoLocatedParticipants(data, protagonist, protagonistTimelineId).length
            : 0;

        const allRelevantMessages = getGlobalMessageHistory(
            data,
            Array.of('chat', 'narration'),
        ) as HistoryMessage[];
        const filterFlags = getUniversalMessageFilterFlags(
            allRelevantMessages as TextMessage[],
            this.getActivePromptBlocks(data),
            data.contexts || [],
            data.locations || [],
        );
        const visibleMessages = allRelevantMessages.filter((_, i) => !filterFlags[i]);
        const recentChatMessages = visibleMessages
            .filter((m) => m.messageType === 'chat')
            .slice(-(coLocatedCount + 1)) as ChatMessage[];
        const recentText = recentChatMessages.map((m) => m.text).join('\n');

        const { tags, dominantMood } = detectContext(recentText);
        const recentAmbient = visibleMessages
            .filter((m) => m.messageType === 'narration')
            .slice(-5)
            .map((m) => m.text);

        const tagList = [...tags].slice(0, 10).join(', ');
        const userPrompt = `Recent conversation context:\n${recentText}\n\nDetected environmental cues: ${tagList || 'none'}\nDominant mood: ${dominantMood}\n\nWrite one ambient narration sentence for this moment. Do NOT repeat any of these previous narrations: ${recentAmbient.join(' | ')}`;

        let selected = '';
        try {
            const requestBody = {
                prompt: `${AMBIENT_SYSTEM_PROMPT}\n\n${userPrompt}`,
                n_predict: 128,
                temperature: 1,
                thinking_level: 0,
                stop: Array.of('\n\n', '\nUser:', '\nCharacter'),
            };
            const state = useRuntimeStore.getState();
            if (state.activeLanguageModelStrategy) {
                const lmse = getLanguageModelStrategyEngine();
                const res = await lmse.generateCompletion(requestBody, signal);
                selected = res.text;
                const updatedUsage = lmse.getModelUsageData();
                if (updatedUsage) {
                    useRuntimeStore.setState({ modelUsageData: updatedUsage });
                    saveRawModelUsageData(updatedUsage).catch(console.warn);
                }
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

        const currentLocId = protagonist
            ? getCurrentLocationId(data, protagonist, protagonistTimelineId)
            : 'global';
        const narrationMessage: NarrationMessage = {
            id: `nar-${Date.now()}-${Math.random().toString(36).substring(2, 11)}`,
            messageType: 'narration',
            text: '',
            character: null as unknown as Character,
            firstCreatedTimestamp: Date.now(),
            lastUpdatedTimestamp: Date.now(),
            currentTools: {},
        };

        let updatedData = addMessageToInteractionData(
            data,
            narrationMessage,
            currentLocId || 'global',
        );
        if (!isSuperseded()) {
            useRuntimeStore.setState({ interactionData: updatedData });
        }

        const ambientLocId = currentLocId || 'global';
        const protagonistLocId = protagonist
            ? getCurrentLocationId(data, protagonist, protagonistTimelineId) || 'global'
            : 'global';
        const isBackgroundAmbient = ambientLocId !== protagonistLocId;
        const currentLoading = useGenerationStore.getState().loadingLocations || {};

        useGenerationStore.setState({
            loadingLocations: { ...currentLoading, [ambientLocId]: true },
            isLoading: isBackgroundAmbient ? useGenerationStore.getState().isLoading : true,
            streamingText: '',
            streamingCharacter: null,
            streamingMessageId: narrationMessage.id,
        });

        try {
            for (let i = 0; i < finalText.length; i++) {
                if (isSuperseded()) break;
                const p = finalText.substring(0, i + 1);
                useGenerationStore.setState({ streamingText: p });
                const locMsgs = updatedData.interactionHistories[ambientLocId];
                if (locMsgs) {
                    const msgIdx = locMsgs.findIndex((m) => m.id === narrationMessage.id);
                    if (msgIdx !== -1) {
                        const updatedLocMsgs = [...locMsgs];
                        updatedLocMsgs[msgIdx] = {
                            ...(updatedLocMsgs[msgIdx] as NarrationMessage),
                            text: p,
                            lastUpdatedTimestamp: Date.now(),
                        };
                        updatedData = {
                            ...updatedData,
                            interactionHistories: {
                                ...updatedData.interactionHistories,
                                [ambientLocId]: updatedLocMsgs,
                            },
                            lastUpdatedTimestamp: Date.now(),
                        };
                    }
                }
                if (!isSuperseded()) {
                    useRuntimeStore.setState({ interactionData: updatedData });
                }
                await new Promise((r) => setTimeout(r, 20));
            }
            if (!isSuperseded() && finalText.trim()) {
                this.anchorPerceptualFloorState(computeSilentReadingDurationMs(finalText), {
                    hadAudioOutput: false,
                });
            }
        } finally {
            if (expectedEpoch === undefined || this.currentLockEpoch === expectedEpoch) {
                const endLoading = { ...(useGenerationStore.getState().loadingLocations || {}) };
                delete endLoading[ambientLocId];
                useGenerationStore.setState({
                    loadingLocations: endLoading,
                    isLoading: isBackgroundAmbient
                        ? useGenerationStore.getState().isLoading
                        : false,
                    streamingText: '',
                    streamingCharacter: null,
                    streamingMessageId: null,
                });
            }
        }
        return isSuperseded() ? null : updatedData;
    }

    public async sendMessage(text: string, files?: File[]) {
        const state = useRuntimeStore.getState();
        const currentData = state.interactionData;
        if (!currentData || (!text && !files?.length)) return;
        const initialProtagonist = this.getLocalProtagonist(currentData);
        if (!initialProtagonist) return;

        const slashInvocation = parseSlashCommand(text);
        if (slashInvocation && !files?.length) {
            if (
                this.deps.isMultiplayerClient &&
                HOST_ONLY_TOOLS.includes(slashInvocation.toolType)
            ) {
                this.deps.addToast(
                    `/${slashInvocation.toolType} requires administrator privileges.`,
                    'error',
                );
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

        this.preemptRealTimeLockIfNeeded();
        const freshData = useRuntimeStore.getState().interactionData || currentData;
        const protagonist = this.getLocalProtagonist(freshData) || initialProtagonist;
        const expectedSessionId = freshData.id;

        const protagCheckTimeline = getMaxCharacterTimelineId(freshData, protagonist.id);
        const protagCheckLatest = findLatestMessageFromInteractionData(
            freshData,
            protagonist,
            undefined,
            protagCheckTimeline,
        )?.message;
        if (
            protagCheckLatest?.unconsciousDuration !== undefined &&
            protagCheckLatest.unconsciousDuration > 0
        ) {
            this.deps.addToast(
                `You are unconscious (${protagCheckLatest.unconsciousDuration} turn(s) remaining).`,
                'info',
            );
            if (!this.deps.isMultiplayerClient) {
                if (!this.acquireLock(false)) return;
                const lockEpoch = this.currentLockEpoch;
                try {
                    await this.runSequence(freshData, undefined, { lockEpoch });
                } finally {
                    const isStillOwner = this.currentLockEpoch === lockEpoch;
                    this.releaseLockIfCurrent(lockEpoch);
                    if (isStillOwner && !this.isPerceptualOutputActive())
                        this.resetBackgroundPacing();
                }
            }
            return;
        }

        if (!this.acquireLock(false)) {
            this.deps.addToast('Already generating...', 'info');
            return;
        }
        const lockEpoch = this.currentLockEpoch;
        const turnSignal = this.abortController!.signal;

        this.onProtagonistMessageSent(protagonist, freshData);

        if (slashInvocation && !files?.length) {
            try {
                const frontCameraImageBase64 = await this.captureProtagonistFrontCameraIfEnabled(
                    protagonist,
                    freshData,
                    'Slash command',
                );

                if (
                    this.currentLockEpoch !== lockEpoch ||
                    this.wasStopped ||
                    turnSignal.aborted ||
                    !this.isSessionActive(expectedSessionId)
                )
                    return;

                const protagTimelineId = getMaxCharacterTimelineId(freshData, protagonist.id);
                const slashMessage = createMessage(protagonist, {
                    text: '',
                    frontCameraImage: frontCameraImageBase64,
                    timelineId: protagTimelineId,
                    interactionData: freshData,
                }) as ChatMessage;

                const toolResult = await executeTool(
                    slashInvocation,
                    slashMessage,
                    freshData,
                    this.buildToolContext(turnSignal, true),
                    freshData.profile?.nonProtagonistToolUsageDisplayMode,
                );

                if (
                    this.currentLockEpoch !== lockEpoch ||
                    this.wasStopped ||
                    turnSignal.aborted ||
                    !this.isSessionActive(expectedSessionId)
                )
                    return;

                const canonicalInvocation = `${toolCallStartString}${slashInvocation.toolType}(${slashInvocation.args || ''})${toolCallEndString}`;
                slashMessage.toolExecutionResults = Array.of({
                    rawMatch: canonicalInvocation,
                    toolType: slashInvocation.toolType,
                    args: slashInvocation.args,
                    text: toolResult.text,
                    displayReplacement: toolResult.displayReplacement,
                });
                slashMessage.text = `${canonicalInvocation}${toolResultStartString}result: ${toolResult.text}${toolResultEndString} `;

                const currentLocId =
                    getCurrentLocationId(freshData, protagonist, protagTimelineId) || 'global';
                const newHistories = { ...freshData.interactionHistories };
                newHistories[currentLocId] = [...(newHistories[currentLocId] || []), slashMessage];
                let updatedData = {
                    ...freshData,
                    interactionHistories: newHistories,
                    lastUpdatedTimestamp: Date.now(),
                };

                const applied = await this.applyAllPendingToolActions(
                    updatedData,
                    turnSignal,
                    lockEpoch,
                );
                updatedData = applied.updatedData;

                if (!this.isSessionActive(expectedSessionId) && !applied.branchedToNewSession)
                    return;

                useRuntimeStore.setState({ interactionData: updatedData });
                saveRawInteractionData(updatedData).catch(console.warn);
                this.deps.onMessageBroadcast?.(slashMessage);

                if (this.deps.isMultiplayerClient) return;
                await this.answerProtagonist(updatedData, lockEpoch);
            } catch (e) {
                if (!turnSignal.aborted && !this.wasStopped) {
                    this.deps.addToast(`Command failed: ${(e as Error).message}`, 'error');
                }
            } finally {
                const isStillOwner = this.currentLockEpoch === lockEpoch;
                this.releaseLockIfCurrent(lockEpoch);
                if (isStillOwner && !this.isPerceptualOutputActive())
                    this.resetBackgroundPacing();
            }
            return;
        }

        try {
            const frontCameraImageBase64 = await this.captureProtagonistFrontCameraIfEnabled(
                protagonist,
                freshData,
                'Send message',
            );

            if (
                this.currentLockEpoch !== lockEpoch ||
                this.wasStopped ||
                turnSignal.aborted ||
                !this.isSessionActive(expectedSessionId)
            )
                return;

            let updatedData = { ...freshData };
            const protagTimelineId = getMaxCharacterTimelineId(updatedData, protagonist.id);

            const { chatRegen, actionRegen } = computeModulatedStaminaRegenerationAmounts(
                protagonist,
                updatedData,
                protagTimelineId,
            );
            if (chatRegen > 0)
                generateChatStaminaForInteractionData(
                    updatedData,
                    chatRegen,
                    protagonist,
                    protagTimelineId,
                );
            if (actionRegen > 0)
                generateActionStaminaForInteractionData(
                    updatedData,
                    actionRegen,
                    protagonist,
                    protagTimelineId,
                );

            updatedData = await registerFilesInHistories(updatedData, files);

            if (
                this.currentLockEpoch !== lockEpoch ||
                this.wasStopped ||
                turnSignal.aborted ||
                !this.isSessionActive(expectedSessionId)
            )
                return;

            const textMessages = getLocalMessageHistory(
                updatedData,
                protagonist,
                characterExternalTextMessageTypes,
                undefined,
                protagTimelineId,
            ) as TextMessage[];
            const knownNames = detectName(protagonist, textMessages, text);
            const currentLocId =
                getCurrentLocationId(updatedData, protagonist, protagTimelineId) || 'global';

            let protagNotSafeForWorkAction: string | undefined = undefined;
            if (notSafeForWorkEngine.getIsEnabled() && text.trim()) {
                const recentCoLocatedText = textMessages
                    .filter(
                        (m) =>
                            (getCurrentLocationId(updatedData, m.character, m.timelineId) ||
                                'global') === currentLocId,
                    )
                    .slice(-2)
                    .map((m) => m.text)
                    .filter(Boolean)
                    .join('\n');
                const detected = await notSafeForWorkEngine.analyze(
                    text,
                    recentCoLocatedText || undefined,
                    turnSignal,
                );
                if (
                    this.currentLockEpoch !== lockEpoch ||
                    this.wasStopped ||
                    turnSignal.aborted ||
                    !this.isSessionActive(expectedSessionId)
                )
                    return;
                protagNotSafeForWorkAction = detected ?? undefined;
            }

            const chatMessage = createMessage(protagonist, {
                text: text,
                frontCameraImage: frontCameraImageBase64,
                knownCharacterNames: knownNames,
                characterNotSafeForWorkAction: protagNotSafeForWorkAction,
                timelineId: protagTimelineId,
                interactionData: updatedData,
            }) as ChatMessage;

            const paragraphs = (text.match(/\n\n/g) || []).length + 1;
            const chatCost = computeChatStaminaConsumptionCost(
                protagonist,
                updatedData,
                paragraphs,
                protagTimelineId,
            );
            if (chatCost > 0) consumeChatStaminaForMessage(chatMessage, chatCost);

            const newHistories = { ...updatedData.interactionHistories };
            newHistories[currentLocId] = [...(newHistories[currentLocId] || []), chatMessage];
            updatedData = {
                ...updatedData,
                interactionHistories: newHistories,
                lastUpdatedTimestamp: Date.now(),
            };

            this.deps.onMessageBroadcast?.(chatMessage);
            const { wrap: prevWrap } = findProtagonistReferenceMessage(
                textMessages,
                Array.of(protagonist.id),
            );
            learnFromUserMessage(
                text,
                Object.keys(useRuntimeStore.getState().actions || {}),
                prevWrap,
            );

            if (updatedData.locations && updatedData.locations.length > 0) {
                const regexLoc = findReachableLocationByRegularExpression(
                    updatedData,
                    text,
                    protagonist,
                    protagTimelineId,
                );
                if (regexLoc && regexLoc.id !== currentLocId) {
                    let currentActionStamina = chatMessage.remainingActionStamina;
                    const movementCost = computeMovementCost(
                        currentLocId,
                        regexLoc.id,
                        updatedData.locations,
                    );
                    if (movementCost > 0 && currentActionStamina !== undefined)
                        currentActionStamina = Math.max(0, currentActionStamina - movementCost);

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
                    finalHistories[regexLoc.id] = [
                        ...(finalHistories[regexLoc.id] || []),
                        arrivalInteraction,
                    ];
                    updatedData = {
                        ...updatedData,
                        interactionHistories: finalHistories,
                        lastUpdatedTimestamp: Date.now(),
                    };
                }
            }

            if (
                this.currentLockEpoch !== lockEpoch ||
                this.wasStopped ||
                turnSignal.aborted ||
                !this.isSessionActive(expectedSessionId)
            )
                return;

            useRuntimeStore.setState({ interactionData: updatedData });
            saveRawInteractionData(updatedData).catch(console.warn);

            if (this.deps.isMultiplayerClient) return;
            await this.answerProtagonist(updatedData, lockEpoch);
        } catch (e) {
            console.error('Send Error:', e);
        } finally {
            const isStillOwner = this.currentLockEpoch === lockEpoch;
            this.releaseLockIfCurrent(lockEpoch);
            if (isStillOwner && !this.isPerceptualOutputActive()) this.resetBackgroundPacing();
        }
    }

    public async sendDirectedAction(
        actionText: string,
        targetChar: Character,
        protagonistOverride: Character,
        files?: File[],
        targetTimelineIdOverride?: number,
    ) {
        const state = useRuntimeStore.getState();
        const currentData = state.interactionData;
        if (!currentData) return;

        this.preemptRealTimeLockIfNeeded();
        let freshData = useRuntimeStore.getState().interactionData || currentData;
        const expectedSessionId = freshData.id;

        const protagonist = this.deps.isMultiplayerClient
            ? this.deps.joinProtagonist ||
              protagonistOverride ||
              this.getLocalProtagonist(freshData)
            : protagonistOverride || this.getLocalProtagonist(freshData);
        if (!protagonist) return;

        const protagCheckTimeline = getMaxCharacterTimelineId(freshData, protagonist.id);
        const protagCheckLatest = findLatestMessageFromInteractionData(
            freshData,
            protagonist,
            undefined,
            protagCheckTimeline,
        )?.message;
        if (
            protagCheckLatest?.unconsciousDuration !== undefined &&
            protagCheckLatest.unconsciousDuration > 0
        ) {
            this.deps.addToast(
                `You are unconscious (${protagCheckLatest.unconsciousDuration} turn(s) remaining).`,
                'info',
            );
            if (!this.deps.isMultiplayerClient) {
                if (!this.acquireLock(false)) return;
                const lockEpoch = this.currentLockEpoch;
                try {
                    await this.runSequence(freshData, undefined, { lockEpoch });
                } finally {
                    const isStillOwner = this.currentLockEpoch === lockEpoch;
                    this.releaseLockIfCurrent(lockEpoch);
                    if (isStillOwner && !this.isPerceptualOutputActive())
                        this.resetBackgroundPacing();
                }
            }
            return;
        }

        if (!this.acquireLock(false)) {
            this.deps.addToast('Already generating...', 'info');
            return;
        }
        const lockEpoch = this.currentLockEpoch;

        this.onProtagonistMessageSent(protagonist, freshData);

        try {
            const turnSignal = this.abortController!.signal;

            const frontCameraImageBase64 = await this.captureProtagonistFrontCameraIfEnabled(
                protagonist,
                freshData,
                'Directed action',
            );

            if (
                this.currentLockEpoch !== lockEpoch ||
                this.wasStopped ||
                turnSignal.aborted ||
                !this.isSessionActive(expectedSessionId)
            )
                return;

            freshData = await registerFilesInHistories(freshData, files);

            if (
                this.currentLockEpoch !== lockEpoch ||
                this.wasStopped ||
                turnSignal.aborted ||
                !this.isSessionActive(expectedSessionId)
            )
                return;

            const protagTimelineId = getMaxCharacterTimelineId(freshData, protagonist.id);
            const textMessages = getLocalMessageHistory(
                freshData,
                protagonist,
                characterExternalTextMessageTypes,
                undefined,
                protagTimelineId,
            ) as TextMessage[];
            const currentLocId =
                getCurrentLocationId(freshData, protagonist, protagTimelineId) || 'global';

            let protagNotSafeForWorkAction: string | undefined = undefined;
            if (notSafeForWorkEngine.getIsEnabled() && actionText.trim()) {
                const recentCoLocatedText = textMessages
                    .filter(
                        (m) =>
                            (getCurrentLocationId(freshData, m.character, m.timelineId) ||
                                'global') === currentLocId,
                    )
                    .slice(-2)
                    .map((m) => m.text)
                    .filter(Boolean)
                    .join('\n');
                const detected = await notSafeForWorkEngine.analyze(
                    actionText,
                    recentCoLocatedText || undefined,
                    turnSignal,
                );
                if (
                    this.currentLockEpoch !== lockEpoch ||
                    this.wasStopped ||
                    turnSignal.aborted ||
                    !this.isSessionActive(expectedSessionId)
                )
                    return;
                protagNotSafeForWorkAction = detected ?? undefined;
            }

            const chatMessage = createMessage(protagonist, {
                text: actionText,
                frontCameraImage: frontCameraImageBase64,
                knownCharacterNames: detectName(protagonist, textMessages),
                characterNotSafeForWorkAction: protagNotSafeForWorkAction,
                timelineId: protagTimelineId,
                interactionData: freshData,
            }) as ChatMessage;

            const newHistories = { ...freshData.interactionHistories };
            newHistories[currentLocId] = [...(newHistories[currentLocId] || []), chatMessage];
            let updatedData = {
                ...freshData,
                interactionHistories: newHistories,
                lastUpdatedTimestamp: Date.now(),
            };

            if (!this.isSessionActive(expectedSessionId)) return;

            useRuntimeStore.setState({ interactionData: updatedData });
            this.deps.onMessageBroadcast?.(chatMessage);
            saveRawInteractionData(updatedData).catch(console.warn);

            if (this.deps.isMultiplayerClient) return;

            const parsedTarget = parseCharacterTimelineKey(targetChar.id);
            const resolvedTargetChar =
                updatedData.participants.find((p) => p.id === parsedTarget.characterId) ||
                targetChar;
            const targetTimelineId =
                targetTimelineIdOverride !== undefined
                    ? normalizeTimelineId(targetTimelineIdOverride)
                    : parsedTarget.explicitBaseTimeline
                      ? undefined
                      : (parsedTarget.timelineId ??
                        getMaxCharacterTimelineId(updatedData, resolvedTargetChar.id));

            const firstTurnRes = await this.runSingleTurn(
                updatedData,
                resolvedTargetChar,
                undefined,
                '',
                undefined,
                lockEpoch,
                targetTimelineId,
            );
            updatedData = firstTurnRes.data;
            if (
                this.currentLockEpoch !== lockEpoch ||
                this.wasStopped ||
                !this.isSessionActive(expectedSessionId)
            )
                return;

            const latestTargetMsg = findLatestMessageFromInteractionData(
                updatedData,
                resolvedTargetChar,
                undefined,
                targetTimelineId,
            )?.message;
            const cleanTargetReply =
                latestTargetMsg && hasText(latestTargetMsg)
                    ? sanitizeToolSyntax(
                          sanitizeThinkingSyntax(latestTargetMsg.text),
                          (latestTargetMsg as ChatMessage).toolExecutionResults,
                          true,
                      ).trim()
                    : '';

            await this.runSequence(
                updatedData,
                new Set(
                    Array.of(getCharacterTimelineKey(resolvedTargetChar.id, targetTimelineId)),
                ),
                {
                    lockEpoch,
                    precedingDeliveredTurn: firstTurnRes.producedResponse
                        ? { observableText: cleanTargetReply, wasVoiced: firstTurnRes.wasVoiced }
                        : undefined,
                    initialDeferredCheckUps: firstTurnRes.deferredSceneCheckUp
                        ? [firstTurnRes.deferredSceneCheckUp]
                        : undefined,
                },
            );
        } finally {
            const isStillOwner = this.currentLockEpoch === lockEpoch;
            this.releaseLockIfCurrent(lockEpoch);
            if (isStillOwner && !this.isPerceptualOutputActive()) this.resetBackgroundPacing();
        }
    }

    public async resumeGeneration(messageId: string) {
        if (this.deps.isMultiplayerClient) {
            this.deps.addToast('Generation is handled by the host.', 'info');
            return;
        }
        const state = useRuntimeStore.getState();
        const currentData = state.interactionData;
        if (!currentData) return;

        const initialHistory = getGlobalMessageHistory(currentData);
        const initialTargetIdx = initialHistory.findIndex((m) => m.id === messageId);
        if (initialTargetIdx === -1) {
            this.deps.addToast('Message not found.', 'error');
            return;
        }
        const initialMsg = initialHistory[initialTargetIdx];
        if (!hasText(initialMsg)) {
            this.deps.addToast('Message not found.', 'error');
            return;
        }

        this.preemptRealTimeLockIfNeeded();
        const freshData = useRuntimeStore.getState().interactionData || currentData;
        const history = getGlobalMessageHistory(freshData);
        const targetIdx = history.findIndex((m) => m.id === messageId);
        if (targetIdx === -1) {
            this.deps.addToast('Message not found.', 'error');
            return;
        }
        const msg = history[targetIdx];
        if (!hasText(msg)) {
            this.deps.addToast('Message not found.', 'error');
            return;
        }

        if (!this.acquireLock(false)) {
            this.deps.addToast('Already generating...', 'info');
            return;
        }
        const lockEpoch = this.currentLockEpoch;
        this.activeMessageId = messageId;

        try {
            const allCharacters = useRuntimeStore.getState().assets.characters;
            const char =
                freshData.participants.find((p) => p.id === msg.character.id) ||
                msg.character ||
                allCharacters.find((c) => c.id === msg.character.id);
            const resumeRes = await this.runSingleTurn(
                freshData,
                char,
                messageId,
                msg.text,
                undefined,
                lockEpoch,
                msg.timelineId,
            );
            if (
                resumeRes.producedResponse &&
                (resumeRes.deferredSceneCheckUp !== null ||
                    (sceneEngine.getIsEnabled() && hasAnySceneGenerationCapability())) &&
                this.currentLockEpoch === lockEpoch &&
                !this.wasStopped &&
                this.isSessionActive(freshData.id) &&
                this.abortController
            ) {
                await this.runPostSequenceSceneAndCheckUps(
                    resumeRes.data,
                    resumeRes.deferredSceneCheckUp ? [resumeRes.deferredSceneCheckUp] : [],
                    this.abortController.signal,
                    lockEpoch,
                );
            }
        } catch (e) {
            console.error('Resume failed:', e);
            this.deps.addToast(`Resume error: ${(e as Error).message}`, 'error');
        } finally {
            const isStillOwner = this.currentLockEpoch === lockEpoch;
            if (isStillOwner) {
                this.activeMessageId = null;
            }
            this.releaseLockIfCurrent(lockEpoch);
            if (isStillOwner && !this.isPerceptualOutputActive()) this.resetBackgroundPacing();
        }
    }

    public async regenerateFromMessage(messageId: string, protagonistIds: string[]) {
        if (this.deps.isMultiplayerClient) {
            this.deps.addToast('Generation handled by host.', 'info');
            return;
        }
        const state = useRuntimeStore.getState();
        const currentData = state.interactionData;
        if (!currentData) return;

        this.preemptRealTimeLockIfNeeded();
        const freshData = useRuntimeStore.getState().interactionData || currentData;
        const expectedSessionId = freshData.id;

        if (!this.acquireLock(false)) {
            this.deps.addToast('Already generating...', 'info');
            return;
        }
        const lockEpoch = this.currentLockEpoch;

        try {
            const turnSignal = this.abortController!.signal;

            this.cancelPendingCheckUpEvaluations();
            this.clearSceneMediaTimer();
            this.anchorPerceptualFloorState(0, { forceReset: true });
            this.syncSession(freshData.id);
            this.clearSessionPerceptionState();

            const allCharacters = useRuntimeStore.getState().assets.characters;
            const protagonistIdSet = new Set(
                [...(protagonistIds || []), ...(freshData.protagonistIds || [])].map(
                    (id) => parseCharacterTimelineKey(id).characterId,
                ),
            );
            const history = getGlobalMessageHistory(freshData);
            const targetIdx = history.findIndex((m) => m.id === messageId);
            if (targetIdx === -1) {
                this.deps.addToast('Message not found.', 'error');
                return;
            }

            const targetMsg = history[targetIdx];
            const maxCharTimeline = getMaxCharacterTimelineId(freshData, targetMsg.character.id);
            const targetTimelineId = normalizeTimelineId(targetMsg.timelineId);
            const isProtagonist =
                protagonistIdSet.has(targetMsg.character.id) &&
                targetTimelineId === maxCharTimeline;

            let freshFrontCameraImage: string | undefined;
            const localProtagonist = this.getLocalProtagonist(freshData);
            const isLocalUsersMessage =
                !localProtagonist || targetMsg.character.id === localProtagonist.id;

            if (
                isProtagonist &&
                isLocalUsersMessage &&
                (targetMsg.messageType === 'chat' ||
                    targetMsg.messageType === 'whisper' ||
                    targetMsg.messageType === 'tool')
            ) {
                const protagonistChar =
                    (localProtagonist?.id === targetMsg.character.id
                        ? localProtagonist
                        : undefined) ||
                    freshData.participants.find((p) => p.id === targetMsg.character.id) ||
                    allCharacters.find((c) => c.id === targetMsg.character.id) ||
                    targetMsg.character;

                freshFrontCameraImage = await this.captureProtagonistFrontCameraIfEnabled(
                    protagonistChar,
                    freshData,
                    'Regenerate',
                );

                if (
                    this.currentLockEpoch !== lockEpoch ||
                    this.wasStopped ||
                    turnSignal.aborted ||
                    !this.isSessionActive(expectedSessionId)
                )
                    return;
            }

            const trimIdx = isProtagonist ? targetIdx + 1 : targetIdx;
            const cutoffTimestamp = isProtagonist
                ? targetMsg.firstCreatedTimestamp
                : targetIdx > 0
                  ? history[targetIdx - 1].firstCreatedTimestamp
                  : targetMsg.firstCreatedTimestamp - 1;

            const keptHistories: Record<string, HistoryMessage[]> = {};
            for (const [locId, msgs] of Object.entries(freshData.interactionHistories || {})) {
                keptHistories[locId] = msgs
                    .filter((m) => {
                        const globalIdx = history.findIndex((hm) => hm.id === m.id);
                        return globalIdx !== -1 && globalIdx < trimIdx;
                    })
                    .map((m) => {
                        if (
                            freshFrontCameraImage &&
                            m.id === targetMsg.id &&
                            (m.messageType === 'chat' ||
                                m.messageType === 'whisper' ||
                                m.messageType === 'tool')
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
                                kvCacheTextPaths: {},
                                kvCacheTextSummaryPaths: {},
                                kvCacheInteractionTextSummaries: {},
                                lastUpdatedTimestamp: Date.now(),
                            };
                        }
                        return m;
                    });
            }

            const keptFileHistories = sliceFileHistoriesUpToTimestamp(
                freshData.fileHistories,
                isProtagonist ? cutoffTimestamp : targetMsg.firstCreatedTimestamp,
                { inclusive: isProtagonist },
            );

            const numberOfMessages = Object.values(keptHistories).reduce(
                (sum, msgs) => sum + msgs.length,
                0,
            );
            let updatedData: InteractionData = {
                ...freshData,
                interactionHistories: keptHistories,
                fileHistories: keptFileHistories,
                numberOfMessages,
                lastUpdatedTimestamp: Date.now(),
            };

            if (!this.isSessionActive(expectedSessionId)) return;

            useRuntimeStore.setState({ interactionData: updatedData });
            saveRawInteractionData(updatedData).catch(console.warn);

            if (isProtagonist) {
                await this.runSequence(updatedData, undefined, { lockEpoch });
            } else {
                const char =
                    freshData.participants.find((p) => p.id === targetMsg.character.id) ||
                    targetMsg.character ||
                    allCharacters.find((c) => c.id === targetMsg.character.id);
                let lastProtagonistIdx = -1;
                for (let i = targetIdx - 1; i >= 0; i--) {
                    const m = history[i];
                    const mMaxT = getMaxCharacterTimelineId(freshData, m.character.id);
                    if (
                        protagonistIdSet.has(m.character.id) &&
                        normalizeTimelineId(m.timelineId) === mMaxT
                    ) {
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
                        const isMsgProtag =
                            protagonistIdSet.has(msg.character.id) &&
                            normalizeTimelineId(msg.timelineId) === mMaxT;
                        if (!isMsgProtag) {
                            excludedFromSequence.add(
                                getCharacterTimelineKey(msg.character.id, msg.timelineId),
                            );
                        }
                    }
                }

                const firstRegenRes = await this.runSingleTurn(
                    updatedData,
                    char,
                    undefined,
                    '',
                    undefined,
                    lockEpoch,
                    targetMsg.timelineId,
                );
                updatedData = firstRegenRes.data;
                if (
                    this.currentLockEpoch !== lockEpoch ||
                    this.wasStopped ||
                    !this.isSessionActive(expectedSessionId)
                )
                    return;

                const latestRegenMsg = findLatestMessageFromInteractionData(
                    updatedData,
                    char,
                    undefined,
                    targetMsg.timelineId,
                )?.message;
                const cleanRegenReply =
                    latestRegenMsg && hasText(latestRegenMsg)
                        ? sanitizeToolSyntax(
                              sanitizeThinkingSyntax(latestRegenMsg.text),
                              latestTargetTextSafeFallback(latestRegenMsg),
                              true,
                          ).trim()
                        : '';

                await this.runSequence(updatedData, excludedFromSequence, {
                    lockEpoch,
                    precedingDeliveredTurn: firstRegenRes.producedResponse
                        ? { observableText: cleanRegenReply, wasVoiced: firstRegenRes.wasVoiced }
                        : undefined,
                    initialDeferredCheckUps: firstRegenRes.deferredSceneCheckUp
                        ? [firstRegenRes.deferredSceneCheckUp]
                        : undefined,
                });
            }
        } finally {
            const isStillOwner = this.currentLockEpoch === lockEpoch;
            this.releaseLockIfCurrent(lockEpoch);
            if (isStillOwner && !this.isPerceptualOutputActive()) this.resetBackgroundPacing();
        }
    }

    public stopGeneration(
        skipAutonomousRestart = false,
        truncatedTextOverride?: string,
        interruptBlock = '',
    ) {
        const stoppedSpeaker = this.activeSpeaker ?? this.backgroundVoiceMeta?.character ?? null;
        const stoppedTimelineId = this.activeSpeaker
            ? this.activeSpeakerTimelineId
            : this.backgroundVoiceMeta?.timelineId;
        const stoppedStartedAt =
            this.activeTurnStartedAt || this.backgroundVoiceMeta?.turnStartedAt || Date.now();
        const wasStoppedBackgroundVoice =
            !this.activeSpeaker && Boolean(this.backgroundVoiceMeta);
        const hadActiveVoice = Boolean(this.voiceTracker || this.backgroundVoiceTracker);

        this.wasStopped = true;
        this.isSkippingThinking = false;
        this.pendingSkipText = null;
        this.cancelPendingCheckUpEvaluations();
        this.cancelReplyTiming();
        this.clearSceneMediaTimer();
        this.backgroundVoiceMeta = null;
        this.deps?.cancelPendingToolPermission?.();

        this.characterMind.abortCurrentTurn();
        this.characterMind.dropPendingReplies();
        this.characterSoul.abortCurrentTurn();

        if (this.abortController) {
            this.abortController.abort();
            this.abortController = null;
        }
        if (this.voiceTracker) {
            this.voiceTracker.stopImmediate();
            this.voiceTracker = null;
        }
        if (this.backgroundVoiceTracker) {
            this.backgroundVoiceTracker.stopImmediate();
            this.backgroundVoiceTracker = null;
        }

        this.abortAuxiliaryModelEngines();

        const state = useRuntimeStore.getState();
        const genState = useGenerationStore.getState();
        const stoppedAt = Date.now();
        let keptStoppedText = '';
        let latestUpdatedData: InteractionData | null = state.interactionData;

        if (this.activeMessageId && state.interactionData) {
            const targetInfo = getMessageByIdFromInteractionData(
                state.interactionData,
                this.activeMessageId,
            );
            const targetMsg = targetInfo?.message;

            if (targetMsg) {
                const existingMsgText = hasText(targetMsg) ? targetMsg.text : '';
                const hasAttachedMedia = Boolean(
                    (targetMsg as ChatMessage).frontCameraImage,
                );
                const textToKeep =
                    truncatedTextOverride !== undefined
                        ? truncatedTextOverride
                        : genState.streamingText || existingMsgText;
                keptStoppedText = textToKeep;

                if (textToKeep) {
                    const stoppedNotSafeForWorkAction = notSafeForWorkEngine.getIsEnabled()
                        ? (genState.currentCharacterNotSafeForWorkAction ??
                          notSafeForWorkEngine.analyzeRegexFallback(textToKeep))
                        : undefined;

                    const newHistories = { ...state.interactionData.interactionHistories };
                    for (const [locId, msgs] of Object.entries(newHistories)) {
                        const idx = msgs.findIndex(
                            (m) => m.id === this.activeMessageId && hasText(m),
                        );
                        if (idx !== -1) {
                            newHistories[locId] = [...msgs];
                            const updatedStoppedMsg: TextMessage = {
                                ...(msgs[idx] as TextMessage),
                                text: textToKeep + interruptBlock,
                                lastUpdatedTimestamp: stoppedAt,
                            };
                            if (stoppedNotSafeForWorkAction !== undefined) {
                                if (stoppedNotSafeForWorkAction) {
                                    updatedStoppedMsg.characterNotSafeForWorkAction =
                                        stoppedNotSafeForWorkAction;
                                } else {
                                    delete updatedStoppedMsg.characterNotSafeForWorkAction;
                                }
                            }
                            newHistories[locId][idx] = updatedStoppedMsg;
                            break;
                        }
                    }
                    const updated: InteractionData = {
                        ...state.interactionData,
                        interactionHistories: newHistories,
                        lastUpdatedTimestamp: stoppedAt,
                    };
                    latestUpdatedData = updated;
                    useRuntimeStore.setState({ interactionData: updated });
                    saveRawInteractionData(updated).catch(console.warn);
                } else if (!hasAttachedMedia) {
                    const updated = this.removeMessageById(
                        state.interactionData,
                        this.activeMessageId,
                    );
                    latestUpdatedData = updated;
                    useRuntimeStore.setState({ interactionData: updated });
                    saveRawInteractionData(updated).catch(console.warn);
                }
            }
        }

        const currentLoading = { ...(genState.loadingLocations || {}) };
        if (this.activeMessageId && state.interactionData) {
            for (const [locId, msgs] of Object.entries(
                state.interactionData.interactionHistories || {},
            )) {
                if (msgs.some((m) => m.id === this.activeMessageId)) {
                    delete currentLoading[locId];
                    break;
                }
            }
        }

        useGenerationStore.setState({
            loadingLocations: Object.keys(currentLoading).length > 0 ? currentLoading : {},
            isTurnActive: false,
            isLoading: false,
            isNarrating: false,
            streamingText: '',
            streamingCharacter: null,
            streamingMessageId: null,
            currentCharacterNotSafeForWorkAction: null,
        });

        this.currentLockEpoch++;
        this.activeMessageId = null;
        this.releaseLock();

        if (!skipAutonomousRestart) {
            this.pendingInterruptedCheckUp = null;
            this.anchorPerceptualFloorState(
                hadActiveVoice ? HELDNER_VOICELESS_STOP_SILENCE_MS : 0,
                {
                    forceReset: !hadActiveVoice,
                    hadAudioOutput: hadActiveVoice,
                },
            );
            this.syncPerceptionSuppression();

            if (stoppedSpeaker && latestUpdatedData) {
                const sessionIdAtStop = latestUpdatedData.id;
                this.dispatchBackgroundCheckUpState({
                    character: stoppedSpeaker,
                    data: latestUpdatedData,
                    responseText: keptStoppedText,
                    turnStartedAt: stoppedStartedAt,
                    turnEndedAt: stoppedAt,
                    wasVoiced: hadActiveVoice,
                    additionalMediaDurationMs: 0,
                    staminaConsumed: wasStoppedBackgroundVoice,
                    timelineId: stoppedTimelineId,
                });
                if (this.isSessionActive(sessionIdAtStop) && !this.isPerceptualOutputActive()) {
                    this.resetAutonomousPacing();
                }
            } else {
                this.resetBackgroundPacing();
            }
        }
    }

    public skipThinking() {
        if (!this.isGenerating || !this.abortController || this.isSkippingThinking) return;

        const genState = useGenerationStore.getState();
        const chatState = useRuntimeStore.getState();
        const text = genState.streamingText;
        if (!text) return;

        const activeModel =
            chatState.selectedLanguageModel ?? getLanguageModelEngine().getContext();
        const matchingEndToken = findActiveThinkEndToken(text, activeModel);
        if (!matchingEndToken) return;

        this.isSkippingThinking = true;
        this.pendingSkipText = `${text}\n${matchingEndToken}\n\n`;
        this.abortController.abort();
    }

    public triggerHostResponse() {
        if (this.deps.isMultiplayerClient) return;
        this.preemptRealTimeLockIfNeeded();
        if (this.isPerceptualOutputActive()) return;
        const state = useRuntimeStore.getState();
        const currentData = state.interactionData;
        if (currentData) {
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
            this.answerProtagonist(currentData, lockEpoch).finally(() => {
                const isStillOwner = this.currentLockEpoch === lockEpoch;
                this.releaseLockIfCurrent(lockEpoch);
                if (isStillOwner && !this.isPerceptualOutputActive())
                    this.resetBackgroundPacing();
            });
        }
    }

    public handleFacePresenceChange(isDetected: boolean): void {
        if (!this.deps || this.deps.isMultiplayerClient) return;
        const now = Date.now();
        if (this.isPerceptionTriggerBlocked(now)) return;

        const state = useRuntimeStore.getState();
        const currentData = state.interactionData;

        if (
            !currentData ||
            !currentData.profile?.realTimeMode ||
            !currentData.profile?.enableVisualPerception
        ) {
            return;
        }

        const hasActiveModel = Boolean(
            state.selectedLanguageModel || state.activeLanguageModelStrategy,
        );
        if (!hasActiveModel) return;

        const sampled = this.sampleRealTimeObserver(currentData, 'visual');
        if (!sampled) return;

        const gaze = visualPerceptionEngine.getGazeState();
        const isFreshGaze = gaze.updatedAt > 0 && now - gaze.updatedAt <= 5000;
        const hasScreenshotPerception = Boolean(currentData.profile.enableScreenPerception);
        const hasAudioPerception = Boolean(currentData.profile.enableAudioPerception);

        const sensoryPoints = computeRealismEventSensoryPoints({
            modality: 'face_presence',
            basePoints: isDetected ? 2.5 : 2.0,
            observerSensitivity: sampled.sensitivity,
            gazeMode: gaze.mode,
            isFreshGaze,
            hasScreenshotPerception,
            accumulatedScreenMotion: hasScreenshotPerception
                ? screenPerceptionEngine.getAccumulatedScreenMotion()
                : 0,
            accumulatedAudio: hasAudioPerception
                ? audioPerceptionEngine.getAccumulatedAudio()
                : 0,
            webcamSnapshot: visualPerceptionEngine.getSocialRealismSnapshot(),
        });

        const triggered = this.evaluateSensoryEvent(
            sampled.character,
            sensoryPoints,
            currentData,
            sampled.timelineId,
        );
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
            if (
                this.currentLockEpoch !== lockEpoch ||
                this.wasStopped ||
                !this.isSessionActive(expectedSessionId)
            ) {
                return currentData;
            }
            return this.runSequence(turnData, undefined, {
                skipAmbientNarration: true,
                lockEpoch,
            });
        })()
            .catch((e) =>
                console.warn(
                    `Real-time ${isDetected ? 'presence' : 'departure'} turn sequence failed:`,
                    e,
                ),
            )
            .finally(() => {
                const isStillOwner = this.currentLockEpoch === lockEpoch;
                if (isStillOwner) {
                    visualPerceptionEngine.resetAccumulatedMotion();
                    audioPerceptionEngine.resetAccumulatedAudio();
                    screenPerceptionEngine.resetAccumulatedScreen();
                }
                this.releaseLockIfCurrent(lockEpoch);
                if (
                    isStillOwner &&
                    this.isSessionActive(expectedSessionId) &&
                    !this.isPerceptualOutputActive()
                ) {
                    this.resetBackgroundPacing();
                }
            });
    }

    public handleFaceMotion(accumulatedMotion: number): void {
        if (!this.deps || this.deps.isMultiplayerClient) return;
        const now = Date.now();
        if (this.isPerceptionTriggerBlocked(now)) return;

        const state = useRuntimeStore.getState();
        const currentData = state.interactionData;

        if (
            !currentData ||
            !currentData.profile?.realTimeMode ||
            !currentData.profile?.enableVisualPerception
        ) {
            return;
        }

        const hasActiveModel = Boolean(
            state.selectedLanguageModel || state.activeLanguageModelStrategy,
        );
        if (!hasActiveModel) return;

        const minCooldown = resolveRealTimeIntervalMs(
            currentData.profile.realTimeInteractionIntervalMs,
        );
        if (now - this.lastFaceMotionCheckAt < minCooldown) return;
        this.lastFaceMotionCheckAt = now;

        const sampled = this.sampleRealTimeObserver(currentData, 'visual');
        if (!sampled) return;

        const gaze = visualPerceptionEngine.getGazeState();
        const isFreshGaze = gaze.updatedAt > 0 && now - gaze.updatedAt <= 5000;
        let gazeMotionMultiplier = 1.0;
        if (isFreshGaze) {
            if (gaze.mode === 'eye_contact') gazeMotionMultiplier = 1.5;
            else if (gaze.mode === 'looking_down') gazeMotionMultiplier = 0.35;
            else if (gaze.mode === 'looking_away') gazeMotionMultiplier = 0.65;
        }

        const hasScreenshotPerception = Boolean(currentData.profile.enableScreenPerception);
        const hasAudioPerception = Boolean(currentData.profile.enableAudioPerception);

        const sensoryPoints = computeRealismEventSensoryPoints({
            modality: 'face_motion',
            basePoints: 0.35 * accumulatedMotion * gazeMotionMultiplier,
            observerSensitivity: sampled.sensitivity,
            gazeMode: gaze.mode,
            isFreshGaze,
            hasScreenshotPerception,
            accumulatedScreenMotion: hasScreenshotPerception
                ? screenPerceptionEngine.getAccumulatedScreenMotion()
                : 0,
            accumulatedAudio: hasAudioPerception
                ? audioPerceptionEngine.getAccumulatedAudio()
                : 0,
            webcamSnapshot: visualPerceptionEngine.getSocialRealismSnapshot(),
        });

        const triggered = this.evaluateSensoryEvent(
            sampled.character,
            sensoryPoints,
            currentData,
            sampled.timelineId,
        );
        if (!triggered) return;

        const expectedSessionId = currentData.id;
        if (!this.acquireLock(true)) return;
        const lockEpoch = this.currentLockEpoch;

        const protagonist = this.getLocalProtagonist(currentData);

        (async () => {
            const turnData = await this.attachLiveFrontCameraSnapshot(
                currentData,
                protagonist,
                'Real-time visual motion',
            );
            if (
                this.currentLockEpoch !== lockEpoch ||
                this.wasStopped ||
                !this.isSessionActive(expectedSessionId)
            ) {
                return currentData;
            }
            return this.runSequence(turnData, undefined, {
                skipAmbientNarration: true,
                lockEpoch,
            });
        })()
            .catch((e) => console.warn('Real-time visual motion turn sequence failed:', e))
            .finally(() => {
                const isStillOwner = this.currentLockEpoch === lockEpoch;
                if (isStillOwner) {
                    visualPerceptionEngine.resetAccumulatedMotion();
                    audioPerceptionEngine.resetAccumulatedAudio();
                    screenPerceptionEngine.resetAccumulatedScreen();
                }
                this.releaseLockIfCurrent(lockEpoch);
                if (
                    isStillOwner &&
                    this.isSessionActive(expectedSessionId) &&
                    !this.isPerceptualOutputActive()
                ) {
                    this.resetBackgroundPacing();
                }
            });
    }

    public handleVisualShutter(shutterType: VisualShutterType): void {
        if (!this.deps || this.deps.isMultiplayerClient) return;
        const now = Date.now();
        if (this.isPerceptionTriggerBlocked(now)) return;

        const state = useRuntimeStore.getState();
        const currentData = state.interactionData;

        if (
            !currentData ||
            !currentData.profile?.realTimeMode ||
            !currentData.profile?.enableVisualPerception
        ) {
            return;
        }

        const hasActiveModel = Boolean(
            state.selectedLanguageModel || state.activeLanguageModelStrategy,
        );
        if (!hasActiveModel) return;

        const minCooldown = resolveRealTimeIntervalMs(
            currentData.profile.realTimeInteractionIntervalMs,
        );
        if (now - this.lastVisualShutterCheckAt < minCooldown) return;
        this.lastVisualShutterCheckAt = now;

        const sampled = this.sampleRealTimeObserver(currentData, 'visual');
        if (!sampled) return;

        const gaze = visualPerceptionEngine.getGazeState();
        const isFreshGaze = gaze.updatedAt > 0 && now - gaze.updatedAt <= 5000;
        const hasScreenshotPerception = Boolean(currentData.profile.enableScreenPerception);
        const hasAudioPerception = Boolean(currentData.profile.enableAudioPerception);
        const basePoints = SHUTTER_SENSORY_POINTS[shutterType] ?? 2.5;

        const sensoryPoints = computeRealismEventSensoryPoints({
            modality: 'visual_shutter',
            basePoints,
            observerSensitivity: sampled.sensitivity,
            gazeMode: gaze.mode,
            isFreshGaze,
            hasScreenshotPerception,
            accumulatedScreenMotion: hasScreenshotPerception
                ? screenPerceptionEngine.getAccumulatedScreenMotion()
                : 0,
            accumulatedAudio: hasAudioPerception
                ? audioPerceptionEngine.getAccumulatedAudio()
                : 0,
            shutterType,
            webcamSnapshot: visualPerceptionEngine.getSocialRealismSnapshot(),
        });

        const triggered = this.evaluateSensoryEvent(
            sampled.character,
            sensoryPoints,
            currentData,
            sampled.timelineId,
        );
        if (!triggered) return;

        const expectedSessionId = currentData.id;
        if (!this.acquireLock(true)) return;
        const lockEpoch = this.currentLockEpoch;

        const protagonist = this.getLocalProtagonist(currentData);
        if (protagonist && ACTIVE_ENGAGEMENT_SHUTTERS.has(shutterType)) {
            this.resetCoLocatedCheckUpState(protagonist, currentData, false);
        }

        (async () => {
            const turnData = await this.attachLiveFrontCameraSnapshot(
                currentData,
                protagonist,
                `Real-time visual shutter (${shutterType})`,
            );
            if (
                this.currentLockEpoch !== lockEpoch ||
                this.wasStopped ||
                !this.isSessionActive(expectedSessionId)
            ) {
                return currentData;
            }
            return this.runSequence(turnData, undefined, {
                skipAmbientNarration: true,
                lockEpoch,
            });
        })()
            .catch((e) =>
                console.warn(
                    `Real-time visual shutter (${shutterType}) turn sequence failed:`,
                    e,
                ),
            )
            .finally(() => {
                const isStillOwner = this.currentLockEpoch === lockEpoch;
                if (isStillOwner) {
                    visualPerceptionEngine.resetAccumulatedMotion();
                    audioPerceptionEngine.resetAccumulatedAudio();
                    screenPerceptionEngine.resetAccumulatedScreen();
                }
                this.releaseLockIfCurrent(lockEpoch);
                if (
                    isStillOwner &&
                    this.isSessionActive(expectedSessionId) &&
                    !this.isPerceptualOutputActive()
                ) {
                    this.resetBackgroundPacing();
                }
            });
    }

    public handleAudioSpike(detectedEvent: string, eventConfidence = 1.0): void {
        if (!this.deps || this.deps.isMultiplayerClient) return;
        const now = Date.now();
        if (this.isPerceptionTriggerBlocked(now)) return;

        const state = useRuntimeStore.getState();
        const currentData = state.interactionData;

        if (
            !currentData ||
            !currentData.profile?.realTimeMode ||
            !currentData.profile?.enableAudioPerception
        ) {
            return;
        }

        const hasActiveModel = Boolean(
            state.selectedLanguageModel || state.activeLanguageModelStrategy,
        );
        if (!hasActiveModel) return;

        const minCooldown = resolveRealTimeIntervalMs(
            currentData.profile.realTimeInteractionIntervalMs,
        );
        if (now - this.lastAudioEventCheckAt < minCooldown) return;
        this.lastAudioEventCheckAt = now;

        const sampled = this.sampleRealTimeObserver(currentData, 'audio');
        if (!sampled) return;

        const hasVisualPerception = Boolean(currentData.profile.enableVisualPerception);
        const hasScreenshotPerception = Boolean(currentData.profile.enableScreenPerception);
        const gaze = visualPerceptionEngine.getGazeState();
        const isFreshGaze =
            hasVisualPerception && gaze.updatedAt > 0 && now - gaze.updatedAt <= 5000;
        const isPassiveSleepCue = detectedEvent === 'snore';

        let gazeAudioMultiplier = 1.0;
        if (isFreshGaze && !isPassiveSleepCue) {
            if (gaze.mode === 'eye_contact') gazeAudioMultiplier = 1.5;
            else if (gaze.mode === 'looking_down')
                gazeAudioMultiplier = hasScreenshotPerception ? 1.0 : 0.5;
            else if (gaze.mode === 'looking_away') gazeAudioMultiplier = 0.7;
        }

        const sensoryPoints = computeRealismEventSensoryPoints({
            modality: 'audio_spike',
            basePoints: 0.45 * eventConfidence * gazeAudioMultiplier,
            observerSensitivity: sampled.sensitivity,
            gazeMode: gaze.mode,
            isFreshGaze,
            hasScreenshotPerception,
            accumulatedScreenMotion: hasScreenshotPerception
                ? screenPerceptionEngine.getAccumulatedScreenMotion()
                : 0,
            accumulatedAudio: audioPerceptionEngine.getAccumulatedAudio(),
            detectedAudioEvent: detectedEvent,
            webcamSnapshot: hasVisualPerception
                ? visualPerceptionEngine.getSocialRealismSnapshot()
                : undefined,
        });

        const triggered = this.evaluateSensoryEvent(
            sampled.character,
            sensoryPoints,
            currentData,
            sampled.timelineId,
        );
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
            if (
                this.currentLockEpoch !== lockEpoch ||
                this.wasStopped ||
                !this.isSessionActive(expectedSessionId)
            ) {
                return currentData;
            }
            return this.runSequence(turnData, undefined, {
                skipAmbientNarration: true,
                lockEpoch,
            });
        })()
            .catch((e) =>
                console.warn(`Real-time audio event (${detectedEvent}) turn sequence failed:\n`, e),
            )
            .finally(() => {
                const isStillOwner = this.currentLockEpoch === lockEpoch;
                if (isStillOwner) {
                    visualPerceptionEngine.resetAccumulatedMotion();
                    audioPerceptionEngine.resetAccumulatedAudio();
                    screenPerceptionEngine.resetAccumulatedScreen();
                }
                this.releaseLockIfCurrent(lockEpoch);
                if (
                    isStillOwner &&
                    this.isSessionActive(expectedSessionId) &&
                    !this.isPerceptualOutputActive()
                ) {
                    this.resetBackgroundPacing();
                }
            });
    }

    public handleScreenDelta(
        accumulatedScreenMotion: number,
        _rawDelta = 0,
        activeTileRatio = 0,
        isSaccadicPanning?: boolean,
    ): void {
        if (!this.deps || this.deps.isMultiplayerClient) return;
        const now = Date.now();
        if (this.isPerceptionTriggerBlocked(now)) return;

        const state = useRuntimeStore.getState();
        const currentData = state.interactionData;

        if (
            !currentData ||
            !currentData.profile?.realTimeMode ||
            !currentData.profile?.enableScreenPerception
        ) {
            return;
        }

        const hasActiveModel = Boolean(
            state.selectedLanguageModel || state.activeLanguageModelStrategy,
        );
        if (!hasActiveModel) return;

        const minCooldown = resolveRealTimeIntervalMs(
            currentData.profile.realTimeInteractionIntervalMs,
        );
        if (now - this.lastScreenDeltaCheckAt < minCooldown) return;
        this.lastScreenDeltaCheckAt = now;

        const sampled = this.sampleRealTimeObserver(currentData, 'visual');
        if (!sampled) return;

        const hasVisualPerception = Boolean(currentData.profile.enableVisualPerception);
        const hasAudioPerception = Boolean(currentData.profile.enableAudioPerception);
        const gaze = visualPerceptionEngine.getGazeState();
        const isFreshGaze =
            hasVisualPerception && gaze.updatedAt > 0 && now - gaze.updatedAt <= 5000;

        const coverageBoost = activeTileRatio >= 0.25 ? 1.25 : 1.0;

        const sensoryPoints = computeRealismEventSensoryPoints({
            modality: 'screen_delta',
            basePoints: 0.35 * accumulatedScreenMotion * coverageBoost,
            observerSensitivity: sampled.sensitivity,
            gazeMode: gaze.mode,
            isFreshGaze,
            hasScreenshotPerception: true,
            accumulatedScreenMotion,
            accumulatedAudio: hasAudioPerception
                ? audioPerceptionEngine.getAccumulatedAudio()
                : 0,
            isSaccadicPanning: isSaccadicPanning ?? screenPerceptionEngine.getIsSaccadicPanning(),
            webcamSnapshot: hasVisualPerception
                ? visualPerceptionEngine.getSocialRealismSnapshot()
                : undefined,
        });

        const triggered = this.evaluateSensoryEvent(
            sampled.character,
            sensoryPoints,
            currentData,
            sampled.timelineId,
        );
        if (!triggered) return;

        const expectedSessionId = currentData.id;
        if (!this.acquireLock(true)) return;
        const lockEpoch = this.currentLockEpoch;

        const protagonist = this.getLocalProtagonist(currentData);

        (async () => {
            const turnData = await this.attachLiveFrontCameraSnapshot(
                currentData,
                protagonist,
                'Real-time screen delta',
            );
            if (
                this.currentLockEpoch !== lockEpoch ||
                this.wasStopped ||
                !this.isSessionActive(expectedSessionId)
            ) {
                return currentData;
            }
            return this.runSequence(turnData, undefined, {
                skipAmbientNarration: true,
                lockEpoch,
            });
        })()
            .catch((e) => console.warn('Real-time screen delta turn sequence failed:', e))
            .finally(() => {
                const isStillOwner = this.currentLockEpoch === lockEpoch;
                if (isStillOwner) {
                    visualPerceptionEngine.resetAccumulatedMotion();
                    audioPerceptionEngine.resetAccumulatedAudio();
                    screenPerceptionEngine.resetAccumulatedScreen();
                }
                this.releaseLockIfCurrent(lockEpoch);
                if (
                    isStillOwner &&
                    this.isSessionActive(expectedSessionId) &&
                    !this.isPerceptualOutputActive()
                ) {
                    this.resetBackgroundPacing();
                }
            });
    }

    public handleScreenShutter(shutterType: ScreenShutterType, delta = 1.0): void {
        if (!this.deps || this.deps.isMultiplayerClient) return;
        const now = Date.now();
        if (this.isPerceptionTriggerBlocked(now)) return;

        const state = useRuntimeStore.getState();
        const currentData = state.interactionData;

        if (
            !currentData ||
            !currentData.profile?.realTimeMode ||
            !currentData.profile?.enableScreenPerception
        ) {
            return;
        }

        const hasActiveModel = Boolean(
            state.selectedLanguageModel || state.activeLanguageModelStrategy,
        );
        if (!hasActiveModel) return;

        const minCooldown = resolveRealTimeIntervalMs(
            currentData.profile.realTimeInteractionIntervalMs,
        );
        if (now - this.lastScreenShutterCheckAt < minCooldown) return;
        this.lastScreenShutterCheckAt = now;

        const sampled = this.sampleRealTimeObserver(currentData, 'visual');
        if (!sampled) return;

        const hasVisualPerception = Boolean(currentData.profile.enableVisualPerception);
        const hasAudioPerception = Boolean(currentData.profile.enableAudioPerception);
        const gaze = visualPerceptionEngine.getGazeState();
        const isFreshGaze =
            hasVisualPerception && gaze.updatedAt > 0 && now - gaze.updatedAt <= 5000;
        const basePoints = SCREEN_SHUTTER_SENSORY_POINTS[shutterType] ?? 2.2;
        const deltaScale = 0.8 + (0.7 * (delta > 0 ? delta : 0)) / (1 + (delta > 0 ? delta : 0));

        const sensoryPoints = computeRealismEventSensoryPoints({
            modality: 'screen_shutter',
            basePoints: basePoints * deltaScale,
            observerSensitivity: sampled.sensitivity,
            gazeMode: gaze.mode,
            isFreshGaze,
            hasScreenshotPerception: true,
            accumulatedScreenMotion: screenPerceptionEngine.getAccumulatedScreenMotion(),
            accumulatedAudio: hasAudioPerception
                ? audioPerceptionEngine.getAccumulatedAudio()
                : 0,
            shutterType,
            webcamSnapshot: hasVisualPerception
                ? visualPerceptionEngine.getSocialRealismSnapshot()
                : undefined,
        });

        const triggered = this.evaluateSensoryEvent(
            sampled.character,
            sensoryPoints,
            currentData,
            sampled.timelineId,
        );
        if (!triggered) return;

        const expectedSessionId = currentData.id;
        if (!this.acquireLock(true)) return;
        const lockEpoch = this.currentLockEpoch;

        const protagonist = this.getLocalProtagonist(currentData);
        if (protagonist) {
            this.resetCoLocatedCheckUpState(protagonist, currentData, false);
        }

        (async () => {
            const turnData = await this.attachLiveFrontCameraSnapshot(
                currentData,
                protagonist,
                `Real-time screen shutter (${shutterType})`,
            );
            if (
                this.currentLockEpoch !== lockEpoch ||
                this.wasStopped ||
                !this.isSessionActive(expectedSessionId)
            ) {
                return currentData;
            }
            return this.runSequence(turnData, undefined, {
                skipAmbientNarration: true,
                lockEpoch,
            });
        })()
            .catch((e) =>
                console.warn(
                    `Real-time screen shutter (${shutterType}) turn sequence failed:`,
                    e,
                ),
            )
            .finally(() => {
                const isStillOwner = this.currentLockEpoch === lockEpoch;
                if (isStillOwner) {
                    visualPerceptionEngine.resetAccumulatedMotion();
                    audioPerceptionEngine.resetAccumulatedAudio();
                    screenPerceptionEngine.resetAccumulatedScreen();
                }
                this.releaseLockIfCurrent(lockEpoch);
                if (
                    isStillOwner &&
                    this.isSessionActive(expectedSessionId) &&
                    !this.isPerceptualOutputActive()
                ) {
                    this.resetBackgroundPacing();
                }
            });
    }

    public async resolvePendingApiMessages(
        data: InteractionData,
        signal?: AbortSignal,
        expectedEpoch?: number,
    ): Promise<InteractionData> {
        const expectedSessionId = data.id;
        const isSuperseded = () =>
            Boolean(signal?.aborted) ||
            this.wasStopped ||
            (expectedEpoch !== undefined && this.currentLockEpoch !== expectedEpoch) ||
            !this.isSessionActive(expectedSessionId);

        if (isSuperseded() || this.deps?.isMultiplayerClient) return data;

        const pendingMessages = getGlobalMessageHistory(data).filter(
            (m): m is ApplicationProgrammingInterfaceMessage =>
                m.messageType === 'applicationProgrammingInterface' && m.text === undefined,
        );
        if (pendingMessages.length === 0) return data;

        const apiEngine = getApplicationProgrammingInterfaceEngine();
        apiEngine.setContext(resolveActiveApiKeyContainer());

        let workingData = data;
        let mutated = false;

        for (const pendingMsg of pendingMessages) {
            if (isSuperseded()) break;
            try {
                const res = await apiEngine.resolveMessage(pendingMsg, signal);
                if (isSuperseded()) break;

                const resolvedText = res.success
                    ? res.text
                    : `[API Error: ${res.error || 'Request failed'}]`;

                const { updatedData, updatedMessage } =
                    resolveApplicationProgrammingInterfaceMessageInInteractionData(
                        workingData,
                        pendingMsg.id,
                        resolvedText,
                        res.sanitizedQuery || pendingMsg.query,
                    );

                if (updatedMessage) {
                    workingData = updatedData;
                    mutated = true;
                    this.deps?.onMessageBroadcast?.(updatedMessage);
                }
            } catch (err) {
                if (signal?.aborted || (err as Error)?.name === 'AbortError') break;
                console.warn('[ChatSessionCoordinator] Failed to resolve pending API message:', err);
            }
        }

        if (mutated && !isSuperseded() && this.isSessionActive(expectedSessionId)) {
            useRuntimeStore.setState({ interactionData: workingData });
            saveRawInteractionData(workingData).catch(console.warn);
        }

        return workingData;
    }

    public async executeApplicationProgrammingInterface<TData = unknown, TParams = unknown>(options: {
        request: ApplicationProgrammingInterfaceRequest<TParams>;
        character?: Character;
        timelineId?: number;
        locationId?: string;
        recordMessage?: boolean;
        triggerResponse?: boolean;
        signal?: AbortSignal;
    }): Promise<{
        result: ApplicationProgrammingInterfaceResult<TData>;
        updatedData: InteractionData | null;
        apiMessage?: ApplicationProgrammingInterfaceMessage;
    }> {
        const apiEngine = getApplicationProgrammingInterfaceEngine();
        apiEngine.setContext(resolveActiveApiKeyContainer());

        const result = await apiEngine.execute<TData, TParams>({
            ...options.request,
            signal: options.signal,
        });

        const state = useRuntimeStore.getState();
        const currentData = state.interactionData;

        if (!currentData || options.recordMessage === false || !result.success) {
            return { result, updatedData: currentData };
        }

        const expectedSessionId = currentData.id;
        const actor =
            options.character ||
            this.getLocalProtagonist(currentData) ||
            currentData.participants[0];

        if (!actor || !this.isSessionActive(expectedSessionId)) {
            return { result, updatedData: currentData };
        }

        const actorTimelineId =
            options.timelineId !== undefined
                ? normalizeTimelineId(options.timelineId)
                : getMaxCharacterTimelineId(currentData, actor.id);

        const locId =
            options.locationId ||
            getCurrentLocationId(currentData, actor, actorTimelineId) ||
            'global';

        const apiMessage = createMessage(actor, {
            messageType: 'applicationProgrammingInterface',
            applicationProgrammingInterfaceOrganization: result.organization,
            applicationProgrammingInterface: result.api,
            query: result.sanitizedQuery,
            text: result.text,
            timelineId: actorTimelineId,
            interactionData: currentData,
        }) as ApplicationProgrammingInterfaceMessage;

        let updatedData = addMessageToInteractionData(currentData, apiMessage, locId);
        useRuntimeStore.setState({ interactionData: updatedData });
        await saveRawInteractionData(updatedData).catch(console.warn);
        this.deps?.onMessageBroadcast?.(apiMessage);

        if (options.triggerResponse && !this.deps?.isMultiplayerClient) {
            this.preemptRealTimeLockIfNeeded();
            if (this.acquireLock(false)) {
                const lockEpoch = this.currentLockEpoch;
                try {
                    updatedData = await this.runSequence(updatedData, undefined, { lockEpoch });
                } finally {
                    const isStillOwner = this.currentLockEpoch === lockEpoch;
                    this.releaseLockIfCurrent(lockEpoch);
                    if (isStillOwner && !this.isPerceptualOutputActive())
                        this.resetBackgroundPacing();
                }
            }
        }

        return { result, updatedData, apiMessage };
    }

    public async dispatchApiBriefingAndPrompt(params: {
        spokenPromptText: string;
        apiBriefingText?: string;
        apiQuery?: string;
        organization?: ApplicationProgrammingInterfaceOrganization;
        api?: ApplicationProgrammingInterface;
        targetCharacter?: Character | null;
        targetTimelineId?: number;
        protagonistOverride?: Character | null;
    }): Promise<void> {
        const currentData = useRuntimeStore.getState().interactionData;
        if (!currentData) return;
        const expectedSessionId = currentData.id;

        const protag =
            params.protagonistOverride ||
            this.getLocalProtagonist(currentData) ||
            currentData.participants[0];
        if (!protag) {
            this.deps?.addToast('Add a protagonist character first.', 'error');
            return;
        }

        if (params.apiBriefingText && params.apiBriefingText.trim()) {
            const protagTimelineId = getMaxCharacterTimelineId(currentData, protag.id);
            const locId = getCurrentLocationId(currentData, protag, protagTimelineId) || 'global';

            const apiMsg = createMessage(protag, {
                messageType: 'applicationProgrammingInterface',
                applicationProgrammingInterfaceOrganization:
                    params.organization ?? 'OpenWeb Ninja',
                applicationProgrammingInterface: params.api ?? 'JSearch',
                query: params.apiQuery || '',
                text: params.apiBriefingText.trim(),
                timelineId: protagTimelineId,
                interactionData: currentData,
            }) as ApplicationProgrammingInterfaceMessage;

            const updatedWithApi = addMessageToInteractionData(currentData, apiMsg, locId);
            if (!this.isSessionActive(expectedSessionId)) return;

            useRuntimeStore.setState({ interactionData: updatedWithApi });
            await saveRawInteractionData(updatedWithApi).catch(console.warn);
            this.deps?.onMessageBroadcast?.(apiMsg);
        }

        if (!this.isSessionActive(expectedSessionId)) return;

        if (params.targetCharacter) {
            await this.sendDirectedAction(
                params.spokenPromptText,
                params.targetCharacter,
                protag,
                undefined,
                params.targetTimelineId,
            );
        } else {
            await this.sendMessage(params.spokenPromptText);
        }
    }

    public async scoutJobsForSession(options?: {
        filterQuery?: string;
        isAdvancedSearch?: boolean;
        explicitQuery?: string;
        explicitLocation?: string;
        explicitCountryCode?: string;
        radiusKm?: number | null;
        workArrangementFilter?: 'all' | WorkArrangement;
        tenureFilter?: 'all' | JobTenureType;
        scheduleFilter?: 'all' | JobScheduleType;
        seniorityFilter?: 'all' | JobSeniorityLevel;
        experienceYearsFilter?: number | null;
        experienceMonthsFilter?: number | null;
        bypassCache?: boolean;
        resumeTextOverride?: string;
        provider?: JobSearchProvider;
        protagonistOverride?: Character | null;
        recruiterCharacter?: Character | null;
        recruiterTimelineId?: number;
        signal?: AbortSignal;
    }): Promise<{
        campaign: PersistedJobCampaignData | null;
        fetchedJobs: JobItem[];
        newJobs: JobItem[];
        usedProviders: JobApiSource[];
        warnings: string[];
        derivedQuery: string;
        derivedLocation: string;
        derivedRadiusKm: number | null;
    } | null> {
        const originData = useRuntimeStore.getState().interactionData;
        if (!originData) return null;
        const originSessionId = originData.id;

        const apiEngine = getApplicationProgrammingInterfaceEngine();
        apiEngine.setContext(resolveActiveApiKeyContainer());

        const latestCampaignPre = await loadPersistedJobCampaign(originData);
        if (options?.signal?.aborted || !this.isSessionActive(originSessionId)) return null;

        const protag =
            options?.protagonistOverride ||
            this.getLocalProtagonist(originData) ||
            originData.participants[0] ||
            null;

        let searchQuery: string;
        let searchLocation: string;
        let searchCountryCode: string;
        let searchRadiusKm: number | null;
        let searchProvider: JobSearchProvider;
        let workArrangementFilter: 'all' | WorkArrangement;
        let tenureFilter: 'all' | JobTenureType;
        let scheduleFilter: 'all' | JobScheduleType;
        let seniorityFilter: 'all' | JobSeniorityLevel;
        let experienceYearsFilter: number | null;
        let experienceMonthsFilter: number | null;
        let bypassCache = Boolean(options?.bypassCache);

        if (options?.isAdvancedSearch) {
            const rawExplicitQuery = options.explicitQuery ?? '';
            const { radiusKm: inlineRadiusKm, cleanedQuery } =
                extractRadiusKmFromQueryText(rawExplicitQuery);

            searchQuery = cleanedQuery || rawExplicitQuery.trim();
            searchRadiusKm = normalizeRadiusKm(options.radiusKm) ?? inlineRadiusKm;
            searchProvider = options.provider ?? 'auto';
            workArrangementFilter = options.workArrangementFilter ?? 'all';
            tenureFilter = options.tenureFilter ?? 'all';
            scheduleFilter = options.scheduleFilter ?? 'all';
            seniorityFilter = options.seniorityFilter ?? 'all';
            experienceYearsFilter = options.experienceYearsFilter ?? null;
            experienceMonthsFilter = options.experienceMonthsFilter ?? null;
            bypassCache = options.bypassCache ?? true;

            let loc = (options.explicitLocation ?? '').trim();
            let country = (options.explicitCountryCode ?? '').trim().toLowerCase();

            if (!loc && !country) {
                const engineGeo = await resolveScoutLocationFromEngine(options.signal);
                if (options.signal?.aborted || !this.isSessionActive(originSessionId)) return null;
                loc = engineGeo.location;
                country = engineGeo.countryCode;
            } else if (loc && !country) {
                country = resolveSearchCountryIso(loc, '') || '';
            }

            searchLocation = loc;
            searchCountryCode = country;
        } else {
            const freshResumeText =
                options?.resumeTextOverride !== undefined
                    ? options.resumeTextOverride
                    : await readEquippedResumeText(
                          originData,
                          latestCampaignPre.activeResumeFileIndex,
                      );
            if (options?.signal?.aborted || !this.isSessionActive(originSessionId)) return null;

            const derived = await deriveInstantScoutParams({
                filterQuery: options?.filterQuery ?? '',
                resumeText: freshResumeText,
                interactionData: originData,
                protagonistCharacter: protag,
                recruiterCharacter: options?.recruiterCharacter ?? null,
                recruiterTimelineId: options?.recruiterTimelineId,
                campaign: latestCampaignPre,
                signal: options?.signal,
            });
            if (options?.signal?.aborted || !this.isSessionActive(originSessionId)) return null;

            searchQuery = derived.query;
            searchLocation = derived.location;
            searchCountryCode = derived.countryCode;
            searchRadiusKm =
                options?.radiusKm !== undefined
                    ? normalizeRadiusKm(options.radiusKm)
                    : derived.radiusKm;
            searchProvider = options?.provider ?? latestCampaignPre.lastSearchProvider ?? 'auto';
            workArrangementFilter = derived.workArrangementFilter;
            tenureFilter = derived.tenureFilter;
            scheduleFilter = derived.scheduleFilter;
            seniorityFilter = derived.seniorityFilter;
            experienceYearsFilter = latestCampaignPre.experienceYearsFilter ?? null;
            experienceMonthsFilter = latestCampaignPre.experienceMonthsFilter ?? null;
        }

        const {
            jobs: fetchedJobs,
            usedProviders,
            warnings,
            providerQueries,
        } = await apiEngine.searchJobs({
            query: searchQuery,
            location: searchLocation,
            countryCode: searchCountryCode,
            radiusKm: searchRadiusKm,
            workArrangementFilter,
            tenureFilter,
            scheduleFilter,
            seniorityFilter,
            experienceYearsFilter,
            experienceMonthsFilter,
            provider: searchProvider,
            signal: options?.signal,
            bypassCache,
        });

        if (options?.signal?.aborted || !this.isSessionActive(originSessionId)) return null;

        const latestData = useRuntimeStore.getState().interactionData;
        if (!latestData || latestData.id !== originSessionId) return null;

        const latestCampaign = await loadPersistedJobCampaign(latestData);
        const existingIds = new Set(latestCampaign.jobs.map((j) => j.id));
        const existingFingerprints = new Set(
            latestCampaign.jobs.map((j) => getJobFingerprint(j)),
        );
        const dedupedNew: JobItem[] = [];

        for (const job of fetchedJobs) {
            const fp = getJobFingerprint(job);
            if (existingIds.has(job.id) || existingFingerprints.has(fp)) continue;
            existingIds.add(job.id);
            existingFingerprints.add(fp);
            dedupedNew.push(job);
        }

        const fallbackQueryStr = new URLSearchParams({
            query: searchQuery,
            ...(searchLocation ? { location: searchLocation } : {}),
            ...(searchCountryCode ? { country: searchCountryCode } : {}),
            ...(searchRadiusKm !== null ? { radius_km: String(searchRadiusKm) } : {}),
        }).toString();

        let workingData: InteractionData = latestData;
        const createdApiMessages: ApplicationProgrammingInterfaceMessage[] = [];

        if (dedupedNew.length > 0 && protag) {
            const protagTimelineId = getMaxCharacterTimelineId(workingData, protag.id);
            const locId = getCurrentLocationId(workingData, protag, protagTimelineId) || 'global';
            let seqTimestamp = Date.now();

            for (const source of ALL_SCOUTABLE_JOB_SOURCES) {
                const sourceNewJobs = dedupedNew.filter((j) => j.source === source);
                if (sourceNewJobs.length === 0) continue;

                const { organization, api } = resolveJobApiSourceMetadata(source);
                const apiMsg = createMessage(protag, {
                    messageType: 'applicationProgrammingInterface',
                    applicationProgrammingInterfaceOrganization: organization,
                    applicationProgrammingInterface: api,
                    query: providerQueries[source] || fallbackQueryStr,
                    text: formatScoutedJobsApiResultSummary(source, sourceNewJobs, searchRadiusKm),
                    timelineId: protagTimelineId,
                    timestamp: seqTimestamp++,
                    interactionData: workingData,
                }) as ApplicationProgrammingInterfaceMessage;

                workingData = addMessageToInteractionData(workingData, apiMsg, locId);
                createdApiMessages.push(apiMsg);
            }
        }

        const nextCampaign: PersistedJobCampaignData = {
            ...latestCampaign,
            campaignTitle: searchQuery.trim() || latestCampaign.campaignTitle,
            lastSearchQuery: searchQuery,
            lastSearchLocation: searchLocation,
            lastSearchCountry: searchCountryCode,
            lastSearchRadiusKm: searchRadiusKm,
            lastSearchProvider: searchProvider,
            workArrangementFilter,
            tenureFilter,
            scheduleFilter,
            seniorityFilter,
            experienceYearsFilter,
            experienceMonthsFilter,
            jobs:
                dedupedNew.length > 0
                    ? [...dedupedNew, ...latestCampaign.jobs]
                    : latestCampaign.jobs,
            updatedAt: Date.now(),
        };

        const persistedData = savePersistedJobCampaignToHistories(workingData, nextCampaign);
        if (!this.isSessionActive(originSessionId)) return null;

        useRuntimeStore.setState({ interactionData: persistedData });
        await saveRawInteractionData(persistedData).catch(console.warn);

        for (const msg of createdApiMessages) {
            this.deps?.onMessageBroadcast?.(msg);
        }
        if (dedupedNew.length > 0) {
            this.deps?.onStateBroadcast?.({ fileHistories: persistedData.fileHistories });
        }

        return {
            campaign: nextCampaign,
            fetchedJobs,
            newJobs: dedupedNew,
            usedProviders,
            warnings,
            derivedQuery: searchQuery,
            derivedLocation: searchLocation,
            derivedRadiusKm: searchRadiusKm,
        };
    }
}

function latestTargetTextSafeFallback(msg: HistoryMessage) {
    return (msg as ChatMessage).toolExecutionResults;
}

export const chatSessionCoordinator = new ChatSessionCoordinator();

function primeMarkovEngineForInteraction(chat: InteractionData | null): void {
    if (!chat?.id) return;
    const allMessages = Object.values(chat.interactionHistories || {}).flat();
    if (allMessages.length > 0) {
        const trainingMessages = allMessages
            .filter(
                (m): m is TextMessage =>
                    (m.messageType === 'chat' || m.messageType === 'whisper') &&
                    Boolean(m.character?.id) &&
                    Boolean((m as TextMessage).text),
            )
            .map((m) => ({
                text: (m as TextMessage).text,
                lastUpdatedTimestamp: m.lastUpdatedTimestamp || m.firstCreatedTimestamp || 0,
                characterId: m.character.id,
            }));
        speculativeMarkovEngine.fullTrain(trainingMessages, chat.id);
    } else {
        speculativeMarkovEngine.clearSession(chat.id);
    }
}

registerRuntimeServiceHooks({
    onBeforeSessionSwitch: () => {
        chatSessionCoordinator.prepareForSessionSwitch();
    },
    onRunningLanguageModelsChange: (models) => {
        getLanguageModelEngine().setRunningModels(models);
    },
    onPrimeMarkovSession: (chat) => {
        primeMarkovEngineForInteraction(chat);
    },
    onClearMarkovSession: (sessionId) => {
        speculativeMarkovEngine.clearSession(sessionId);
    },
});

registerMessageNsfwAnalyzer(async (text, getRecentContextText) => {
    if (!notSafeForWorkEngine.getIsEnabled()) return undefined;
    return notSafeForWorkEngine.analyze(text, getRecentContextText());
});