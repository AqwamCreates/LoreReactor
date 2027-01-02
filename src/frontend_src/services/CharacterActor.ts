// src/frontend_src/services/CharacterActor.ts

import type {
    Character,
    InteractionData,
    LanguageModelStrategy,
    ModelUsageData,
    PromptBlock,
    tool,
    ChatMessage,
    LanguageModel,
    Profile,
    ToolExecutionResult,
    WhisperMessage,
    NarrationMessage,
    ToolMessage,
    HistoryMessage,
} from '../types';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { useGenerationStore } from '../hooks/useGenerationStore';
import { saveRawModelUsageData } from '../storages/serverStorage';
import { addMessageToInteractionData } from '../utilities/interactionDataLogic';
import { detectName } from '../utilities/nameDetection';
import {
    detectUnsummarizedLocationDepartures,
    prepareTurnPromptSnapshot,
    createInitialTurnWorkingState,
    type PreparedTurnPromptSnapshot,
    type EphemeralVisualAttachment,
} from '../utilities/promptLogic';
import {
    getLanguageModelStrategyEngine,
    type RequestMetadata,
} from './LanguageModelStrategyEngine';
import { calculateRequestCost, type ModelPricing } from '../utilities/costCalculator';
import { getEffectiveTools, initializeClothingWearingStatuses, isToolEnabled } from '../utilities/characterLogic';
import { browserPromptBlock, readsPictures, runBrowserCommand } from './browserAgent';
import { getActiveFiles } from '../utilities/fileHistoryLogic';
import { sentimentAnalysisEngine } from './SentimentAnalysisEngine';
import { notSafeForWorkEngine } from './NotSafeForWorkEngine';
import { getLanguageModelEngine, type StreamCallbacks } from './LanguageModelEngine';
import { getSpeechToTextModelEngine } from './SpeechToTextModelEngine';
import { ToolInvocationParser, type ToolInvocation } from './ToolInvocationParser';
import { defaultModelUsageData } from '../dictionaries/defaults';
import { openAiCompatibleLocalBackends } from '../dictionaries/languageModelInformation';
import {
    executeTools,
    formatToolDisplay,
    type ToolExecutionContext,
    type ToolResult,
} from './ToolExecutor';
import { createMessage } from '../utilities/messageLogic';
import {
    getCurrentLocationId,
    sliceLocationHistoriesUpToTimestamp,
} from '../utilities/locationLogic';
import { sliceTransportHistoriesUpToTimestamp } from '../utilities/transportLogic';
import { getLatestLockedLocations } from '../utilities/securityLogic';
import {
    getGlobalMessageHistory,
    getMaxCharacterTimelineId,
    parseCharacterTimelineKey,
    clearTimelineCache,
    getMessageByIdFromInteractionData,
    findLatestMessageFromInteractionData,
} from '../utilities/timelineLogic';
import { toolResultStartString, toolResultEndString } from '../dictionaries/stringList';
import type { StreamingVoiceTracker } from './StreamingVoiceTracker';
import { compileMessageDisplayText, resolveToolUsageDisplay } from '../utilities/textDisplayCompiler';
import {
    applyAllDifferenceCommandsToHistories,
    buildActiveTextFilesPromptLines,
    sliceFileHistoriesUpToTimestamp,
} from '../utilities/fileHistoryLogic';
import { writeFile } from '../utilities/serverTools';
import { getFilteredTextMessages } from '../utilities/messageFilterLogic';
import { sanitizeThinkingSyntax } from '../utilities/promptSyntax';
import { buildTurnRequestBody } from '../utilities/turnRequestLogic';
import {
    findLeadingNameTag,
    getNameTagLabels,
    hideLeadingNameTag,
    isLeakedNameTag,
} from '../utilities/nameTagLogic';

/** Upper bound on model → tool → model rounds in one turn. */
const MAX_TOOL_ROUNDS = 25;

// ─── Result Types ───────────────────────────────────────────────────

export interface TurnStats {
    numberOfRequests: number;
    numberOfCacheInvalidations: number;
    totalCost: number;
    costWithoutCacheMisses: number;
}

export interface TurnResult {
    updatedData: InteractionData;
    modelUsageData: ModelUsageData | null;
    statsDelta: TurnStats;
    latencyMsPerToken: number;
    timeToFirstTokenMs: number;
    expression: string | null;
    notSafeForWorkAction: string | null;
    rawText: string;
    displayText: string;
    /** True when text was held back while streaming and `displayText` still has to be shown. */
    showFinalText?: boolean;
    isCompleted: boolean;
    promptText?: string;
}

export interface TurnError {
    message: string;
    type: 'network' | 'inference' | 'budget' | 'no_model' | 'aborted' | 'client_no_generate';
}

export interface TurnStreamCallbacks {
    onDisplayText: (text: string) => void;
    onRawText?: (rawText: string) => void;
    onLatency: (msPerToken: number) => void;
    onTimeToFirstToken: (ms: number) => void;
    onExpression: (expression: string) => void;
    onNotSafeForWorkAction?: (notSafeForWorkAction: string | null) => void;
}

export interface TurnExecutionParams {
    data: InteractionData;
    character: Character;
    timelineId?: number;
    signal: AbortSignal;
    selectedLanguageModel: LanguageModel | null;
    runningLanguageModels: Record<string, { isRunning: boolean; port?: number }>;
    activeLanguageModelStrategy: LanguageModelStrategy | null;
    strategyOverride?: LanguageModelStrategy | null;
    existingCharacterText?: string;
    prefillText?: string;
    allPromptBlocks: PromptBlock[];
    callbacks?: TurnStreamCallbacks;
    isMultiplayerClient?: boolean;
    borrowedModel?: LanguageModel | null;
    metadata?: RequestMetadata;
    toolContext: ToolExecutionContext;
    voiceTracker?: StreamingVoiceTracker;
    resumingMessageId?: string;
    /** What the message held before this turn. A reply that began empty is checked for a name tag. */
    textBeforeTurn?: string;
}

export interface ProcessedReplacements {
    rawReplacements: { rawMatch: string; resultText: string }[];
    displayReplacements: { rawMatch: string; displayText: string }[];
    executionResults: ToolExecutionResult[];
}

type ToolCarrierMessage = ChatMessage & {
    _ephemeralVisuals?: EphemeralVisualAttachment[];
};

// ─── Helpers ────────────────────────────────────────────────────────

function hasModelSpecificSummaries(data: InteractionData, modelId: string): boolean {
    if (!modelId) return false;
    for (const msgs of Object.values(data.interactionHistories || {})) {
        for (const msg of msgs) {
            if (msg.messageType === 'chat' || msg.messageType === 'whisper') {
                if (
                    msg.modelTextSummaries?.[modelId] ||
                    msg.modelInteractionTextSummaries?.[modelId]
                ) {
                    return true;
                }
            }
        }
    }
    return false;
}

function mergeShadowHistoryMap<T extends { id: string }>(
    originalMap: Record<string, T[]>,
    initialShadowMap: Record<string, T[]>,
    currentShadowMap: Record<string, T[]>,
): Record<string, T[]> {
    if (currentShadowMap === initialShadowMap) {
        return originalMap;
    }

    const merged: Record<string, T[]> = { ...originalMap };
    const allKeys = new Set([
        ...Object.keys(originalMap || {}),
        ...Object.keys(currentShadowMap || {}),
    ]);

    for (const key of allKeys) {
        const origList = originalMap?.[key] || [];
        const initList = initialShadowMap?.[key] || [];
        const currList = currentShadowMap?.[key] || [];
        const initIds = new Set(initList.map((item) => item.id));
        const currIds = new Set(currList.map((item) => item.id));
        const downstreamTail = origList.filter(
            (item) => !initIds.has(item.id) && !currIds.has(item.id),
        );
        merged[key] = [...currList, ...downstreamTail];
    }

    return merged;
}

function extractPromptTextFromBody(body: Record<string, unknown>): string {
    if (typeof body.prompt === 'string') return body.prompt;
    if (Array.isArray(body.messages)) {
        return body.messages
            .map((m: { content?: unknown } | null) => {
                if (typeof m?.content === 'string') return m.content;
                if (Array.isArray(m?.content)) {
                    return m.content
                        .map((part: { type?: string; text?: unknown } | null) =>
                            part && typeof part === 'object' && part.type === 'text'
                                ? String(part.text || '')
                                : '',
                        )
                        .filter(Boolean)
                        .join('\n');
                }
                return '';
            })
            .filter(Boolean)
            .join('\n');
    }
    return '';
}

function resolveModelPricing(model: LanguageModel | null | undefined): ModelPricing {
    const cacheMiss = model?.inputCacheMissCostPerOneMillionOfTokens ?? 0;
    const cacheHit = model?.inputCacheHitCostPerOneMillionOfTokens ?? cacheMiss;
    const output = model?.outputCostPerOneMillionOfTokens ?? 0;
    return {
        cacheHitPerMillion: cacheHit,
        cacheMissPerMillion: cacheMiss,
        outputPerMillion: output,
    };
}

// ─── Dual-Text Tool Processing ──────────────────────────────────────

async function processToolInvocations(
    invocations: ToolInvocation[],
    character: Character,
    profile: Profile | undefined,
    targetMessage: ToolCarrierMessage,
    interactionData: InteractionData,
    context: ToolExecutionContext,
): Promise<ProcessedReplacements | null> {
    if (!invocations || invocations.length === 0) return null;

    const effectiveTools = getEffectiveTools(character, profile);
    const { displayMode } = resolveToolUsageDisplay(character, targetMessage.timelineId);

    const rawReplacements: { rawMatch: string; resultText: string }[] = [];
    const displayReplacements: { rawMatch: string; displayText: string }[] = [];
    const executionResults: ToolExecutionResult[] = [];

    for (const inv of invocations) {
        if (context.signal?.aborted) break;

        const isEnabled = targetMessage.currentTools
            ? Boolean(targetMessage.currentTools[inv.toolType])
            : (effectiveTools[inv.toolType as tool] ?? false);

        let toolResult: ToolResult;
        if (!isEnabled) {
            toolResult = {
                toolType: inv.toolType,
                args: inv.args,
                text: 'Tool is currently disabled',
                displayReplacement: '',
            };
        } else {
            try {
                const results = await executeTools(
                    [inv],
                    targetMessage,
                    interactionData,
                    context,
                    displayMode,
                );
                toolResult = results[0] || {
                    toolType: inv.toolType,
                    args: inv.args,
                    text: 'Something went wrong',
                    displayReplacement: '',
                };
            } catch (e) {
                console.error('[CharacterActor] executeTools failed:', e);
                toolResult = {
                    toolType: inv.toolType,
                    args: inv.args,
                    text: 'Something went wrong',
                    displayReplacement: '',
                };
            }
        }

        // Quiet actions have no text. Failures always do, so don't tell the model this one failed.
        const resultContent = toolResult.text || 'Done.';

        rawReplacements.push({
            rawMatch: inv.rawMatch,
            resultText: resultContent,
        });

        displayReplacements.push({
            rawMatch: inv.rawMatch,
            displayText: formatToolDisplay(toolResult, inv.rawMatch, displayMode),
        });

        executionResults.push({
            rawMatch: inv.rawMatch,
            toolType: toolResult.toolType,
            args: toolResult.args,
            text: resultContent,
            displayReplacement: toolResult.displayReplacement,
        });
    }

    if (rawReplacements.length === 0) return null;

    return { rawReplacements, displayReplacements, executionResults };
}

function applyToolReplacements(
    accState: ReturnType<typeof createTextAccumulationState>,
    replacements: ProcessedReplacements,
    character: Character,
    timelineId?: number,
    callbacks?: TurnStreamCallbacks,
): void {
    const acc = accState.get();
    let currentRaw = acc.raw;

    for (let i = 0; i < replacements.rawReplacements.length; i++) {
        const { rawMatch, resultText } = replacements.rawReplacements[i];
        const rawReplacement = `${rawMatch}${toolResultStartString}result: ${resultText}${toolResultEndString} `;

        let matchIdx = -1;
        let searchStart = 0;
        while (searchStart < currentRaw.length) {
            const idx = currentRaw.indexOf(rawMatch, searchStart);
            if (idx === -1) break;
            const afterIdx = idx + rawMatch.length;
            if (!currentRaw.startsWith(toolResultStartString, afterIdx)) {
                matchIdx = idx;
                break;
            }
            searchStart = afterIdx;
        }

        if (matchIdx !== -1) {
            currentRaw =
                currentRaw.slice(0, matchIdx) +
                rawReplacement +
                currentRaw.slice(matchIdx + rawMatch.length);
        } else {
            currentRaw = currentRaw + rawReplacement;
        }
    }

    acc.setRaw(currentRaw);
    callbacks?.onRawText?.(currentRaw);

    const compiled = compileMessageDisplayText(
        currentRaw,
        character,
        acc.allExecutionResultsForDisplay(),
        timelineId,
    );
    acc.setDisplay(compiled);
    callbacks?.onDisplayText(compiled);
}

function classifyError(error: unknown, signal: AbortSignal): TurnError {
    if (signal.aborted) {
        return { message: 'Aborted', type: 'aborted' };
    }
    if (!error) {
        return { message: 'Unknown error (null)', type: 'inference' };
    }
    const e = error as Error;
    const message = e.message || String(error);
    if (e.name === 'AbortError') {
        return { message: 'Aborted', type: 'aborted' };
    }
    const isNet = ['Failed to fetch', 'NetworkError', 'ERR_ABORTED', '502', '503', '504'].some(
        (s) => message.includes(s),
    );
    if (isNet) {
        return { message: 'Backend Connection Failed', type: 'network' };
    }
    return { message, type: 'inference' };
}

// ─── UNCLOSED HALLUCINATION NUKER ───────────────────────────────────

function nukeHallucinatedResults(text: string): string {
    let clean = text;
    const lastOpen = clean.lastIndexOf(toolResultStartString);
    const lastClose = clean.lastIndexOf(toolResultEndString);
    if (lastOpen !== -1 && lastOpen > lastClose) {
        clean = clean.substring(0, lastOpen);
    }
    return clean;
}

function createTextAccumulationState(
    initialText: string,
    priorExecutionResults: ToolExecutionResult[] = [],
) {
    const sanitizedText = nukeHallucinatedResults(initialText);

    let rawAcc = sanitizedText;
    let displayAcc = sanitizedText;
    let lastRawLen = 0;
    let pendingInvs: ToolInvocation[] = [];
    const collectedExecutionResults: ToolExecutionResult[] = [];

    const getAllExecutionResultsForDisplay = (): ToolExecutionResult[] =>
        priorExecutionResults.length > 0
            ? [...priorExecutionResults, ...collectedExecutionResults]
            : collectedExecutionResults;

    return {
        get: () => ({
            raw: rawAcc,
            display: displayAcc,
            setRaw: (v: string) => {
                rawAcc = v;
            },
            setDisplay: (v: string) => {
                displayAcc = v;
            },
            getLastRawLen: () => lastRawLen,
            setLastRawLen: (v: number) => {
                lastRawLen = v;
            },
            pendingInvocations: pendingInvs,
            addPendingInvocation: (inv: ToolInvocation) => {
                pendingInvs.push(inv);
            },
            clearPendingInvocations: () => {
                pendingInvs = [];
            },
            collectedExecutionResults,
            allExecutionResultsForDisplay: getAllExecutionResultsForDisplay,
            addExecutionResults: (results: ToolExecutionResult[]) => {
                collectedExecutionResults.push(...results);
            },
        }),
        getRaw: () => rawAcc,
        getDisplay: () => displayAcc,
        getPending: () => pendingInvs,
        clearPending: () => {
            pendingInvs = [];
        },
        getCollectedExecutionResults: () => collectedExecutionResults,
        getAllExecutionResultsForDisplay,
    };
}

// ─── Orchestrator ───────────────────────────────────────────────────

export class CharacterActor {
    private engine = getLanguageModelEngine();

    async executeTurn(
        params: TurnExecutionParams,
    ): Promise<{ result: TurnResult } | { error: TurnError }> {
        const {
            data,
            character,
            timelineId,
            signal,
            selectedLanguageModel,
            runningLanguageModels,
            activeLanguageModelStrategy,
            strategyOverride,
            existingCharacterText,
            prefillText,
            allPromptBlocks,
            callbacks,
            isMultiplayerClient,
            borrowedModel,
            metadata,
            toolContext,
            resumingMessageId,
        } = params;

        if (isMultiplayerClient) {
            return {
                error: {
                    message: 'Multiplayer client cannot generate locally',
                    type: 'client_no_generate',
                },
            };
        }

        const strat = strategyOverride ?? activeLanguageModelStrategy;
        let pricing: ModelPricing = resolveModelPricing(borrowedModel ?? selectedLanguageModel);

        const statsDelta: TurnStats = {
            numberOfRequests: 0,
            numberOfCacheInvalidations: 0,
            totalCost: 0,
            costWithoutCacheMisses: 0,
        };
        let latestLatency = 0;
        let latestTtft = 0;
        let latestExpression: string | null = null;
        let previousExpression: string | null = null;
        let isAnalyzingExpression = false;
        let lastAnalyzedExpressionText = '';
        let latestNotSafeForWorkAction: string | null = null;
        let previousNotSafeForWorkAction: string | null | undefined = undefined;
        let isAnalyzingNotSafeForWorkAction = false;
        let lastAnalyzedNotSafeForWorkActionLen = 0;
        let lastIsCompleted = true;

        const seedText = existingCharacterText || prefillText || '';

        // ─── CAUSAL SHADOW CONTEXT EXTRACTION ─────────────────────────
        let dataForPrompt = data;
        let shadowCacheId: string | null = null;

        if (resumingMessageId) {
            const globalHistory = getGlobalMessageHistory(data);
            const targetIdx = globalHistory.findIndex((m) => m.id === resumingMessageId);

            if (targetIdx !== -1) {
                const targetCutoff = globalHistory[targetIdx].firstCreatedTimestamp;
                const validPastIds = new Set(globalHistory.slice(0, targetIdx).map((m) => m.id));

                const truncatedHistories: Record<string, HistoryMessage[]> = {};
                for (const [locId, msgs] of Object.entries(data.interactionHistories || {})) {
                    const filtered = msgs.filter((m) => validPastIds.has(m.id));
                    if (filtered.length > 0) {
                        truncatedHistories[locId] = filtered;
                    }
                }

                shadowCacheId = `${data.id}__shadow__${resumingMessageId}__${Date.now()}`;
                dataForPrompt = {
                    ...data,
                    id: shadowCacheId,
                    interactionHistories: truncatedHistories,
                    locationHistories: sliceLocationHistoriesUpToTimestamp(
                        data.locationHistories,
                        targetCutoff,
                        { inclusive: true },
                    ),
                    transportHistories: sliceTransportHistoriesUpToTimestamp(
                        data.transportHistories,
                        targetCutoff,
                        { inclusive: true },
                    ),
                    fileHistories: sliceFileHistoriesUpToTimestamp(
                        data.fileHistories,
                        targetCutoff,
                        { inclusive: true },
                    ),
                    lastUpdatedTimestamp: Date.now(),
                };
            }
        }

        const initialPromptFileHistories = dataForPrompt.fileHistories;
        const initialPromptLocationHistories = dataForPrompt.locationHistories;
        const initialPromptTransportHistories = dataForPrompt.transportHistories;

        const latestMsg = resumingMessageId
            ? getMessageByIdFromInteractionData(data, resumingMessageId)?.message
            : findLatestMessageFromInteractionData(data, character, undefined, timelineId)?.message;

        const isUpdatingExistingMessage = Boolean(
            resumingMessageId && latestMsg && latestMsg.id === resumingMessageId,
        );

        const effectiveTimelineId = timelineId !== undefined ? timelineId : latestMsg?.timelineId;

        // Text that existed before this turn is the user's to keep, so only a new reply is checked.
        const startedEmpty = !sanitizeThinkingSyntax(params.textBeforeTurn ?? seedText).trim();
        const nameTagLabels = startedEmpty
            ? getNameTagLabels(character, data.participants, effectiveTimelineId)
            : [];
        const withoutNameTag = (text: string) => hideLeadingNameTag(text, nameTagLabels);
        const showText = (text: string) => callbacks?.onDisplayText(withoutNameTag(text));
        const speakText = (text: string) => params.voiceTracker?.feed(withoutNameTag(text));
        const filteredMessages = getFilteredTextMessages(
            dataForPrompt,
            character.id,
            allPromptBlocks,
            effectiveTimelineId,
        );
        const knownCharacterNames = detectName(character, filteredMessages);

        const speakerCurrentLocId =
            getCurrentLocationId(dataForPrompt, character, effectiveTimelineId) || 'global';
        const recentCoLocatedContext = filteredMessages
            .filter(
                (m) =>
                    (getCurrentLocationId(dataForPrompt, m.character, m.timelineId) ||
                        'global') === speakerCurrentLocId,
            )
            .slice(-2)
            .map((m) => m.text)
            .filter(Boolean)
            .join('\n');

        // Determine if speaker is co-located with the local protagonist for full-duplex voice barge-in gating
        const storeLocalProtag = useRuntimeStore.getState().localProtagonist;
        const rawProtagId = storeLocalProtag?.id ?? data.protagonistIds?.[0];
        const baseProtagId = rawProtagId
            ? parseCharacterTimelineKey(rawProtagId).characterId
            : undefined;
        const localProtagChar = baseProtagId
            ? (data.participants.find((p) => p.id === baseProtagId) ?? storeLocalProtag)
            : null;
        const hasLocations = Boolean(data.locations && data.locations.length > 0);
        const protagLocId =
            hasLocations && localProtagChar
                ? getCurrentLocationId(
                      data,
                      localProtagChar,
                      getMaxCharacterTimelineId(data, localProtagChar.id),
                  ) || 'global'
                : speakerCurrentLocId;
        const isCoLocatedWithProtagonist = !hasLocations || speakerCurrentLocId === protagLocId;

        const narratorBehaviour = data.profile?.textGenerationBehaviourOnNarration ?? 'wait';
        const bargeInArmedByTurn =
            Boolean(params.voiceTracker) &&
            isCoLocatedWithProtagonist &&
            narratorBehaviour !== 'continue';
        if (bargeInArmedByTurn) {
            getSpeechToTextModelEngine().setBargeInMode(true);
        }

        const isToolMessage = latestMsg?.messageType === 'tool';

        const workingState = createInitialTurnWorkingState(
            dataForPrompt,
            character,
            latestMsg?.characterClothingWearingStatuses
                ? { ...latestMsg.characterClothingWearingStatuses }
                : initializeClothingWearingStatuses(character),
            effectiveTimelineId,
            latestMsg,
        );
        const initialPendingToolActionCount = workingState.pendingToolActions.length;

        const isFreshTurn = !existingCharacterText || existingCharacterText.length === 0;
        let hasResolvedClothing = false;

        // Snapshot cache per modelId so tool-call continuation passes never re-run RAG, web fetch, or random rolls.
        const snapshotCache = new Map<string, PreparedTurnPromptSnapshot>();

        const getOrPrepareSnapshot = async (
            modelId: string,
        ): Promise<PreparedTurnPromptSnapshot> => {
            const cached = snapshotCache.get(modelId);
            if (cached) return cached;

            const snapshot = await prepareTurnPromptSnapshot(
                dataForPrompt,
                character,
                knownCharacterNames,
                allPromptBlocks,
                modelId,
                isToolMessage,
                useRuntimeStore.getState().interactionShells,
                {
                    timelineId: effectiveTimelineId,
                    signal,
                },
            );

            if (!hasResolvedClothing) {
                if (isFreshTurn) {
                    workingState.clothingWearingStatuses = {
                        ...snapshot.characterClothingWearingStatuses,
                    };
                }
                hasResolvedClothing = true;
            }

            // The engine already holds the model this snapshot is being prepared for.
            snapshot.browserPictured = readsPictures(this.engine.getContext());
            if (browserTurn.page) snapshot.browserPageBlock = browserPageBlock(browserTurn.page, snapshot.browserPictured);
            if (!signal.aborted) {
                snapshotCache.set(modelId, snapshot);
            }
            return snapshot;
        };

        const turnToolContext: ToolExecutionContext = {
            ...toolContext,
            signal,
            declinedToolsInTurn: toolContext.declinedToolsInTurn ?? new Set<string>(),
            browserTurn: {},
        };
        const browserTurn = turnToolContext.browserTurn!;
        let toolRounds = 0;

        const browserPageBlock = (page: string, pictured: boolean) =>
            browserPromptBlock(page, getActiveFiles(dataForPrompt).map(file => file.path), pictured);
        const hasBrowser = workingState.currentTools
            ? Boolean(workingState.currentTools.browser)
            : isToolEnabled(character, 'browser', data.profile);

        /** Puts the newest page in front of the character, replacing the previous one. */
        const showBrowserPage = () => {
            if (!browserTurn.page) return;
            for (const snap of snapshotCache.values()) {
                snap.browserPageBlock = browserPageBlock(browserTurn.page, Boolean(snap.browserPictured));
            }
            if (browserTurn.image) {
                workingState.ephemeralImages = [
                    ...workingState.ephemeralImages.filter(visual => visual.source !== 'browser'),
                    { source: 'browser', label: 'Browser page', dataUrl: browserTurn.image },
                ];
            }
        };

        // In the Web Browser view, the character sees the page without having to ask for it.
        if (hasBrowser && useRuntimeStore.getState().viewMode === 'web browser') {
            const current = await runBrowserCommand({ action: 'read', value: '', text: '' });
            if (current.success && current.page) {
                browserTurn.page = current.page;
                browserTurn.image = current.image;
                showBrowserPage();
            }
        }

        const executeToolsAndSyncState = async (
            pendingInvs: ToolInvocation[],
        ): Promise<ProcessedReplacements | null> => {
            // A model that keeps calling tools would otherwise never end its turn.
            // Playing in the browser takes many small steps, so those rounds are not counted.
            if (pendingInvs.some(invocation => invocation.toolType !== 'browser') && ++toolRounds > MAX_TOOL_ROUNDS) return null;
            const prevFileHistoriesRef = dataForPrompt.fileHistories;

            const dummyTargetMsg = createMessage(character, {
                text: '',
                clothingWearingStatuses: { ...workingState.clothingWearingStatuses },
                knownCharacterNames,
                characterAppearance: workingState.characterAppearance,
                mindControlPrompts: workingState.mindControlPrompts,
                unconsciousDuration: workingState.unconsciousDuration,
                timelineId: effectiveTimelineId,
                ...(workingState.currentTools
                    ? { currentTools: { ...workingState.currentTools } }
                    : {}),
                ...(workingState.physicalKeyIds !== undefined
                    ? { physicalKeyIds: [...workingState.physicalKeyIds] }
                    : {}),
                ...(workingState.remoteKeyIds !== undefined
                    ? { remoteKeyIds: [...workingState.remoteKeyIds] }
                    : {}),
                activeToolActions: { ...workingState.activeToolActions },
                pendingToolActions: [...workingState.pendingToolActions],
                inventory: { ...workingState.inventory },
                interactionData: dataForPrompt,
                previousMessage: latestMsg,
            }) as ToolCarrierMessage;

            dummyTargetMsg._ephemeralVisuals = [];

            const toolResult = await processToolInvocations(
                pendingInvs,
                character,
                data.profile,
                dummyTargetMsg,
                dataForPrompt,
                turnToolContext,
            );
            if (!toolResult) return null;

            if (dummyTargetMsg.currentTools) {
                workingState.currentTools = { ...dummyTargetMsg.currentTools };
            }
            if (dummyTargetMsg.activeToolActions) {
                workingState.activeToolActions = { ...dummyTargetMsg.activeToolActions };
            }
            if (dummyTargetMsg.pendingToolActions) {
                workingState.pendingToolActions = [...dummyTargetMsg.pendingToolActions];
            }
            if (dummyTargetMsg.characterClothingWearingStatuses) {
                workingState.clothingWearingStatuses = {
                    ...dummyTargetMsg.characterClothingWearingStatuses,
                };
            }
            if (dummyTargetMsg.physicalKeyIds !== undefined) {
                workingState.physicalKeyIds = [...dummyTargetMsg.physicalKeyIds];
            }
            if (dummyTargetMsg.remoteKeyIds !== undefined) {
                workingState.remoteKeyIds = [...dummyTargetMsg.remoteKeyIds];
            }
            workingState.characterAppearance = dummyTargetMsg.characterAppearance;
            workingState.mindControlPrompts = dummyTargetMsg.mindControlPrompts;
            workingState.unconsciousDuration = dummyTargetMsg.unconsciousDuration;
            workingState.lockedLocations = getLatestLockedLocations(dataForPrompt);
            if (dummyTargetMsg.inventory) {
                workingState.inventory = { ...dummyTargetMsg.inventory };
            }

            if (dummyTargetMsg._ephemeralVisuals && dummyTargetMsg._ephemeralVisuals.length > 0) {
                workingState.ephemeralImages.push(...dummyTargetMsg._ephemeralVisuals);
            }

            if (pendingInvs.some(invocation => invocation.toolType === 'browser')) showBrowserPage();

            if (
                dataForPrompt.fileHistories !== prevFileHistoriesRef &&
                snapshotCache.size > 0 &&
                !signal.aborted
            ) {
                const updatedBlocks = await buildActiveTextFilesPromptLines(dataForPrompt);
                for (const snap of snapshotCache.values()) {
                    snap.activeTextFilesBlocks = updatedBlocks;
                }
            }

            return toolResult;
        };

        try {
            const priorExecutionResults =
                isUpdatingExistingMessage &&
                latestMsg &&
                latestMsg.messageType !== 'narration' &&
                Array.isArray((latestMsg as ChatMessage).toolExecutionResults)
                    ? [...(latestMsg as ChatMessage).toolExecutionResults!]
                    : [];

            const streamToolParser = new ToolInvocationParser();
            const accState = createTextAccumulationState(seedText, priorExecutionResults);
            let currentExistingText = accState.getRaw();
            let finalModelUsageData: ModelUsageData | null = null;
            let lastPromptText = '';

            const createStreamCallbacks = (
                parser: ToolInvocationParser,
                getAccumulators: ReturnType<typeof createTextAccumulationState>['get'],
                turnAbortCtrl: AbortController,
                baseLength: number,
            ): StreamCallbacks => ({
                onToken: (s) => {
                    if (turnAbortCtrl.signal.aborted) return;

                    latestLatency = s.msPerToken;
                    callbacks?.onLatency(s.msPerToken);

                    if (s.timeToFirstToken > 0 && latestTtft === 0) {
                        latestTtft = s.timeToFirstToken;
                        callbacks?.onTimeToFirstToken(s.timeToFirstToken);
                    }

                    const acc = getAccumulators();
                    const lastLen = acc.getLastRawLen();
                    const delta = s.fullText.slice(lastLen);
                    acc.setLastRawLen(s.fullText.length);

                    const parsed = parser.processChunk(delta);
                    let newRaw = acc.raw + delta;

                    if (parsed.toolInvocations.length > 0) {
                        const lastInv = parsed.toolInvocations[parsed.toolInvocations.length - 1];
                        const lastMatchIdx = newRaw.lastIndexOf(lastInv.rawMatch);

                        if (lastMatchIdx !== -1) {
                            const cutEnd = lastMatchIdx + lastInv.rawMatch.length;
                            const hallucinationBeforeTool = newRaw.indexOf(
                                toolResultStartString,
                                baseLength,
                            );
                            if (
                                hallucinationBeforeTool !== -1 &&
                                hallucinationBeforeTool < lastMatchIdx
                            ) {
                                newRaw = newRaw.substring(0, hallucinationBeforeTool);
                                acc.setRaw(newRaw);
                                callbacks?.onRawText?.(newRaw);
                                speakText(newRaw);
                                turnAbortCtrl.abort();
                                return;
                            }
                            newRaw = newRaw.substring(0, cutEnd);
                        }
                        acc.setRaw(newRaw);
                        callbacks?.onRawText?.(newRaw);
                        speakText(newRaw);

                        const compiledOnTool = compileMessageDisplayText(
                            newRaw,
                            character,
                            acc.allExecutionResultsForDisplay(),
                            effectiveTimelineId,
                        );
                        acc.setDisplay(compiledOnTool);
                        showText(compiledOnTool);

                        for (const inv of parsed.toolInvocations) {
                            acc.addPendingInvocation(inv);
                        }
                        turnAbortCtrl.abort();
                        return;
                    }

                    const hallucinationIdx = newRaw.indexOf(toolResultStartString, baseLength);
                    if (hallucinationIdx !== -1) {
                        newRaw = newRaw.substring(0, hallucinationIdx);
                        acc.setRaw(newRaw);
                        callbacks?.onRawText?.(newRaw);
                        speakText(newRaw);
                        turnAbortCtrl.abort();
                        return;
                    }

                    acc.setRaw(newRaw);
                    callbacks?.onRawText?.(newRaw);
                    speakText(newRaw);

                    const compiled = compileMessageDisplayText(
                        newRaw,
                        character,
                        acc.allExecutionResultsForDisplay(),
                        effectiveTimelineId,
                    );
                    acc.setDisplay(compiled);
                    showText(compiled);

                    const observableStreamText = sanitizeThinkingSyntax(compiled).trim();

                    const enableExpression = data.profile?.enableCharacterExpression ?? false;
                    if (
                        enableExpression &&
                        sentimentAnalysisEngine.isReady() &&
                        !isAnalyzingExpression &&
                        observableStreamText.length >= 16 &&
                        observableStreamText !== lastAnalyzedExpressionText &&
                        (/[.!?,;:\n*")]\s*$/.test(delta) ||
                            observableStreamText.length - lastAnalyzedExpressionText.length >= 64)
                    ) {
                        isAnalyzingExpression = true;
                        lastAnalyzedExpressionText = observableStreamText;
                        sentimentAnalysisEngine
                            .analyze(observableStreamText)
                            .then((sentiment) => {
                                if (
                                    !signal.aborted &&
                                    sentiment &&
                                    sentiment.topEmotion !== previousExpression
                                ) {
                                    previousExpression = sentiment.topEmotion;
                                    latestExpression = sentiment.topEmotion;
                                    callbacks?.onExpression(sentiment.topEmotion);
                                }
                            })
                            .catch((error) => console.debug('[CharacterActor] Sentiment analysis failed:', error))
                            .finally(() => {
                                isAnalyzingExpression = false;
                            });
                    }

                    if (notSafeForWorkEngine.getIsEnabled() && observableStreamText.length > 12) {
                        const fastAction =
                            notSafeForWorkEngine.analyzeRegexFallback(observableStreamText);
                        if (
                            fastAction &&
                            fastAction !== previousNotSafeForWorkAction &&
                            !isAnalyzingNotSafeForWorkAction
                        ) {
                            previousNotSafeForWorkAction = fastAction;
                            latestNotSafeForWorkAction = fastAction;
                            callbacks?.onNotSafeForWorkAction?.(fastAction);
                        }

                        const isClauseBoundary =
                            /[.!?,;:\n*")]\s*$/.test(delta) ||
                            observableStreamText.length - lastAnalyzedNotSafeForWorkActionLen >=
                                120;

                        if (
                            !isAnalyzingNotSafeForWorkAction &&
                            isClauseBoundary &&
                            observableStreamText.length - lastAnalyzedNotSafeForWorkActionLen >= 24
                        ) {
                            isAnalyzingNotSafeForWorkAction = true;
                            lastAnalyzedNotSafeForWorkActionLen = observableStreamText.length;
                            const snapshotObservable = observableStreamText;

                            notSafeForWorkEngine
                                .analyze(
                                    snapshotObservable,
                                    recentCoLocatedContext || undefined,
                                    signal,
                                )
                                .then((detectedAction) => {
                                    if (
                                        !signal.aborted &&
                                        detectedAction !== previousNotSafeForWorkAction
                                    ) {
                                        previousNotSafeForWorkAction = detectedAction;
                                        latestNotSafeForWorkAction = detectedAction;
                                        callbacks?.onNotSafeForWorkAction?.(detectedAction);
                                    }
                                })
                                .catch((error) => console.debug('[CharacterActor] Not-safe-for-work action analysis failed:', error))
                                .finally(() => {
                                    isAnalyzingNotSafeForWorkAction = false;
                                });
                        }
                    }
                },
            });

            const runSingleStreamPass = async (
                reqBody: Record<string, unknown>,
                isStrategy: boolean,
            ): Promise<string> => {
                const turnAbortCtrl = new AbortController();
                const onParentAbort = () => turnAbortCtrl.abort();
                signal.addEventListener('abort', onParentAbort, { once: true });

                const baseLength = accState.getRaw().length;
                const streamCallbacks = createStreamCallbacks(
                    streamToolParser,
                    accState.get,
                    turnAbortCtrl,
                    baseLength,
                );

                try {
                    let resultText = '';
                    if (isStrategy) {
                        const lmse = getLanguageModelStrategyEngine();
                        const streamResult = await lmse.generateStream(
                            reqBody,
                            turnAbortCtrl,
                            streamCallbacks,
                            metadata,
                            currentExistingText,
                        );
                        resultText = streamResult.text;
                        lastIsCompleted = streamResult.isCompleted;

                        statsDelta.numberOfRequests++;
                        const cachedTokens = streamResult.cachedTokens ?? 0;
                        if (cachedTokens === 0) statsDelta.numberOfCacheInvalidations++;
                    } else {
                        const streamResult = await this.engine.generateStream(
                            reqBody,
                            turnAbortCtrl,
                            {
                                ...streamCallbacks,
                                onFinish: (rs) => {
                                    const promptTokens = rs.promptTokens || 0;
                                    const cachedTokens = rs.cachedTokens ?? 0;
                                    const completionTokens = rs.completionTokens || 0;
                                    const cr = calculateRequestCost(
                                        promptTokens,
                                        cachedTokens,
                                        completionTokens,
                                        pricing,
                                    );

                                    statsDelta.numberOfRequests++;
                                    if (promptTokens > 0 && cachedTokens === 0) {
                                        statsDelta.numberOfCacheInvalidations++;
                                    }
                                    statsDelta.totalCost += cr.totalCost;
                                    statsDelta.costWithoutCacheMisses += cr.potentialMaxCost;
                                },
                            },
                            undefined,
                            currentExistingText,
                        );
                        resultText = streamResult.text;
                        lastIsCompleted = streamResult.isCompleted;
                    }
                    return resultText;
                } finally {
                    signal.removeEventListener('abort', onParentAbort);
                }
            };

            if (borrowedModel) {
                this.engine.setRunningModels(runningLanguageModels);
                this.engine.setContext(borrowedModel);
                pricing = resolveModelPricing(borrowedModel);

                const modelId = borrowedModel.id;

                while (true) {
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };

                    accState.get().setLastRawLen(0);
                    const snapshot = await getOrPrepareSnapshot(modelId);
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };

                    const { body } = buildTurnRequestBody(
                        snapshot,
                        workingState,
                        currentExistingText,
                    );
                    body.session_id = data.id;
                    lastPromptText = extractPromptTextFromBody(body);

                    await runSingleStreamPass(body, false);
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };

                    const pendingInvs = accState.getPending();
                    if (pendingInvs.length === 0) break;

                    const toolResult = await executeToolsAndSyncState(pendingInvs);
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };
                    if (!toolResult) break;

                    accState.get().addExecutionResults(toolResult.executionResults);
                    applyToolReplacements(
                        accState,
                        toolResult,
                        character,
                        effectiveTimelineId,
                        callbacks && { ...callbacks, onDisplayText: showText },
                    );

                    // Feed post-tool accumulated raw text without aborting pre-tool TTS sentences
                    speakText(accState.getRaw());

                    streamToolParser.reset();
                    accState.clearPending();
                    currentExistingText = accState.getRaw();
                }
            } else if (strat) {
                const lmse = getLanguageModelStrategyEngine();
                lmse.setStrategy(strat);
                lmse.setRunningLanguageModels(runningLanguageModels);

                let mud: ModelUsageData | null = lmse.getModelUsageData();
                if (!mud) {
                    const now = Date.now();
                    const storeMud = useRuntimeStore.getState().modelUsageData;
                    const newMud: ModelUsageData = storeMud
                        ? { ...storeMud, languageModelStrategy: strat, lastUpdatedTimestamp: now }
                        : {
                              ...defaultModelUsageData,
                              languageModelStrategy: strat,
                              lastResetTimestamp: now,
                              firstCreatedTimestamp: now,
                              lastUpdatedTimestamp: now,
                          };
                    lmse.setModelUsageData(newMud);
                    mud = newMud;
                    useRuntimeStore.setState({ modelUsageData: newMud });
                    saveRawModelUsageData(newMud).catch((e) =>
                        console.warn('Failed to save initial model usage data:', e),
                    );
                }

                while (true) {
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };

                    accState.get().setLastRawLen(0);

                    const initialSelection = await lmse.selectLanguageModelForRequest(
                        { prompt: '' },
                        metadata,
                    );
                    const initialModelId = initialSelection?.modelId || '';

                    const initialSnapshot = await getOrPrepareSnapshot(initialModelId);
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };

                    const initialResult = buildTurnRequestBody(
                        initialSnapshot,
                        workingState,
                        currentExistingText,
                    );

                    const promptText = extractPromptTextFromBody(initialResult.body);
                    lastPromptText = promptText;

                    const selection = await lmse.selectLanguageModelForRequest(
                        { prompt: promptText },
                        metadata,
                    );
                    const activeModelId = selection?.modelId || '';

                    const needsRebuild =
                        activeModelId !== initialModelId &&
                        (hasModelSpecificSummaries(dataForPrompt, activeModelId) ||
                            detectUnsummarizedLocationDepartures(
                                dataForPrompt,
                                character,
                                activeModelId,
                                effectiveTimelineId,
                            ).length > 0);

                    const activeSnapshot = needsRebuild
                        ? await getOrPrepareSnapshot(activeModelId)
                        : initialSnapshot;
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };

                    const { body } = needsRebuild
                        ? buildTurnRequestBody(activeSnapshot, workingState, currentExistingText)
                        : initialResult;

                    body.session_id = data.id;
                    const prevBudgetSpent =
                        lmse.getModelUsageData()?.totalLanguageModelBudgetSpent ?? 0;

                    await runSingleStreamPass(body, true);
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };

                    finalModelUsageData = lmse.getModelUsageData();
                    if (!finalModelUsageData) {
                        return {
                            error: { message: 'Failed to get model usage data', type: 'budget' },
                        };
                    }
                    useRuntimeStore.setState({ modelUsageData: finalModelUsageData });
                    await saveRawModelUsageData(finalModelUsageData);
                    statsDelta.totalCost += Math.max(
                        0,
                        finalModelUsageData.totalLanguageModelBudgetSpent - prevBudgetSpent,
                    );

                    const pendingInvs = accState.getPending();
                    if (pendingInvs.length === 0) break;

                    const toolResult = await executeToolsAndSyncState(pendingInvs);
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };
                    if (!toolResult) break;

                    accState.get().addExecutionResults(toolResult.executionResults);
                    applyToolReplacements(
                        accState,
                        toolResult,
                        character,
                        effectiveTimelineId,
                        callbacks && { ...callbacks, onDisplayText: showText },
                    );

                    speakText(accState.getRaw());

                    streamToolParser.reset();
                    accState.clearPending();
                    currentExistingText = accState.getRaw();
                }
            } else {
                if (!selectedLanguageModel) {
                    return { error: { message: 'No language model selected', type: 'no_model' } };
                }

                const port = selectedLanguageModel.id
                    ? runningLanguageModels[selectedLanguageModel.id]?.port
                    : undefined;
                const ep =
                    port ||
                    ((selectedLanguageModel.parameters as Record<string, unknown> | undefined)
                        ?._runtimePort as number | undefined);
                const canRunWithoutManagedPort =
                    Boolean(selectedLanguageModel.apiKey) ||
                    (selectedLanguageModel.backend === 'Other' &&
                        Boolean(selectedLanguageModel.model)) ||
                    Boolean(
                        selectedLanguageModel.backend &&
                            openAiCompatibleLocalBackends.has(selectedLanguageModel.backend),
                    );
                if (!ep && !canRunWithoutManagedPort) {
                    return { error: { message: 'Model not ready', type: 'no_model' } };
                }

                this.engine.setRunningModels(runningLanguageModels);
                this.engine.setContext(selectedLanguageModel);
                pricing = resolveModelPricing(selectedLanguageModel);

                const modelId = selectedLanguageModel.id || '';

                while (true) {
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };

                    accState.get().setLastRawLen(0);
                    const snapshot = await getOrPrepareSnapshot(modelId);
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };

                    const { body } = buildTurnRequestBody(
                        snapshot,
                        workingState,
                        currentExistingText,
                    );
                    body.session_id = data.id;
                    lastPromptText = extractPromptTextFromBody(body);

                    await runSingleStreamPass(body, false);
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };

                    const pendingInvs = accState.getPending();
                    if (pendingInvs.length === 0) break;

                    const toolResult = await executeToolsAndSyncState(pendingInvs);
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };
                    if (!toolResult) break;

                    accState.get().addExecutionResults(toolResult.executionResults);
                    applyToolReplacements(
                        accState,
                        toolResult,
                        character,
                        effectiveTimelineId,
                        callbacks && { ...callbacks, onDisplayText: showText },
                    );

                    speakText(accState.getRaw());

                    streamToolParser.reset();
                    accState.clearPending();
                    currentExistingText = accState.getRaw();
                }
            }

            if (signal.aborted) {
                return { error: { message: 'Aborted', type: 'aborted' } };
            }

            let rawText = accState.getRaw();
            if (!rawText) {
                return { error: { message: 'Empty response from model', type: 'inference' } };
            }

            const nameTag = findLeadingNameTag(rawText, nameTagLabels);
            if (nameTag) {
                const leaked = await isLeakedNameTag({
                    tag: nameTag.tag,
                    reply: rawText,
                    character,
                    interactionData: dataForPrompt,
                    timelineId: effectiveTimelineId,
                    signal,
                });
                if (signal.aborted) {
                    return { error: { message: 'Aborted', type: 'aborted' } };
                }
                if (leaked) rawText = nameTag.cleaned;
            } else if (withoutNameTag(rawText) !== rawText) {
                // The whole reply looked like the start of a tag, so voice it now.
                params.voiceTracker?.feed(rawText);
            }

            // ─── FILE HISTORY INTERCEPTION & STATE UPDATE ──────────────────────
            const diffApplication = await applyAllDifferenceCommandsToHistories(
                dataForPrompt,
                rawText,
            );
            if (diffApplication.modifiedFiles.length > 0) {
                dataForPrompt = diffApplication.updatedData;
                for (const mod of diffApplication.modifiedFiles) {
                    if (
                        mod.path &&
                        (mod.path.includes('/') ||
                            mod.path.includes('\\') ||
                            mod.path.startsWith('.'))
                    ) {
                        writeFile(mod.path, mod.content).catch((error) => console.warn(`[CharacterActor] Failed to write file ${mod.path}:`, error));
                    }
                }
            }

            const finalDisplayText = compileMessageDisplayText(
                rawText,
                character,
                accState.getAllExecutionResultsForDisplay(),
                effectiveTimelineId,
            );
            const cleanFinalObservableText = sanitizeThinkingSyntax(finalDisplayText).trim();

            const enableExpression = data.profile?.enableCharacterExpression ?? false;
            if (
                enableExpression &&
                sentimentAnalysisEngine.isReady() &&
                !signal.aborted &&
                cleanFinalObservableText.length > 0 &&
                cleanFinalObservableText !== lastAnalyzedExpressionText
            ) {
                try {
                    const finalSentiment = await sentimentAnalysisEngine.analyze(
                        cleanFinalObservableText,
                    );
                    if (
                        !signal.aborted &&
                        finalSentiment &&
                        finalSentiment.topEmotion !== previousExpression
                    ) {
                        previousExpression = finalSentiment.topEmotion;
                        latestExpression = finalSentiment.topEmotion;
                        callbacks?.onExpression(finalSentiment.topEmotion);
                    }
                } catch (error) {
                    // ignore sentiment analysis error
                    console.debug('[CharacterActor] Sentiment analysis failed:', error);
                }
            }

            if (notSafeForWorkEngine.getIsEnabled() && !signal.aborted) {
                const finalNotSafeForWorkAction =
                    cleanFinalObservableText.length > 0
                        ? await notSafeForWorkEngine.analyze(
                              cleanFinalObservableText,
                              recentCoLocatedContext || undefined,
                              signal,
                          )
                        : null;
                if (signal.aborted) {
                    return { error: { message: 'Aborted', type: 'aborted' } };
                }
                latestNotSafeForWorkAction = finalNotSafeForWorkAction;
                if (finalNotSafeForWorkAction !== previousNotSafeForWorkAction) {
                    previousNotSafeForWorkAction = finalNotSafeForWorkAction;
                    callbacks?.onNotSafeForWorkAction?.(finalNotSafeForWorkAction);
                }
            }

            const resolvedFileHistories = shadowCacheId
                ? mergeShadowHistoryMap(
                      data.fileHistories,
                      initialPromptFileHistories,
                      dataForPrompt.fileHistories,
                  )
                : dataForPrompt.fileHistories;

            const resolvedLocationHistories = shadowCacheId
                ? mergeShadowHistoryMap(
                      data.locationHistories,
                      initialPromptLocationHistories,
                      dataForPrompt.locationHistories,
                  )
                : dataForPrompt.locationHistories;

            const resolvedTransportHistories = shadowCacheId
                ? mergeShadowHistoryMap(
                      data.transportHistories,
                      initialPromptTransportHistories,
                      dataForPrompt.transportHistories,
                  )
                : dataForPrompt.transportHistories;

            let updatedData: InteractionData;
            const newlyAddedPendingToolActions = workingState.pendingToolActions.slice(
                initialPendingToolActionCount,
            );

            if (isUpdatingExistingMessage && latestMsg) {
                const newExecutionResults = accState.getCollectedExecutionResults();
                const newHistories = { ...data.interactionHistories };
                for (const [locId, msgs] of Object.entries(newHistories)) {
                    const targetIdx = msgs.findIndex((m) => m.id === latestMsg.id);

                    if (targetIdx !== -1) {
                        newHistories[locId] = [...msgs];
                        const targetMsg = { ...msgs[targetIdx] } as
                            | ChatMessage
                            | WhisperMessage
                            | ToolMessage
                            | NarrationMessage;
                        targetMsg.text = rawText;

                        if (targetMsg.messageType !== 'narration') {
                            targetMsg.knownCharacterNames = knownCharacterNames;
                        }
                        if (newExecutionResults.length > 0 && targetMsg.messageType !== 'narration') {
                            targetMsg.toolExecutionResults = [
                                ...(targetMsg.toolExecutionResults || []),
                                ...newExecutionResults,
                            ];
                        }
                        if (latestExpression) {
                            targetMsg.characterExpression = latestExpression;
                        }
                        if (notSafeForWorkEngine.getIsEnabled()) {
                            if (latestNotSafeForWorkAction) {
                                targetMsg.characterNotSafeForWorkAction =
                                    latestNotSafeForWorkAction;
                            } else {
                                delete targetMsg.characterNotSafeForWorkAction;
                            }
                        }
                        if (newlyAddedPendingToolActions.length > 0) {
                            targetMsg.pendingToolActions = [
                                ...(targetMsg.pendingToolActions || []),
                                ...newlyAddedPendingToolActions,
                            ];
                        }
                        if (
                            Object.keys(workingState.activeToolActions).length > 0 ||
                            targetMsg.activeToolActions !== undefined
                        ) {
                            targetMsg.activeToolActions = workingState.activeToolActions;
                        }
                        if (
                            Object.keys(workingState.inventory).length > 0 ||
                            targetMsg.inventory !== undefined
                        ) {
                            targetMsg.inventory = workingState.inventory;
                        }
                        if (workingState.currentTools) {
                            targetMsg.currentTools = { ...workingState.currentTools };
                        }
                        if (workingState.physicalKeyIds !== undefined) {
                            targetMsg.physicalKeyIds = [...workingState.physicalKeyIds];
                        }
                        if (workingState.remoteKeyIds !== undefined) {
                            targetMsg.remoteKeyIds = [...workingState.remoteKeyIds];
                        }
                        if (workingState.characterAppearance) {
                            targetMsg.characterAppearance = workingState.characterAppearance;
                        } else {
                            delete targetMsg.characterAppearance;
                        }
                        if (
                            workingState.mindControlPrompts &&
                            Object.keys(workingState.mindControlPrompts).length > 0
                        ) {
                            targetMsg.mindControlPrompts = workingState.mindControlPrompts;
                        } else {
                            delete targetMsg.mindControlPrompts;
                        }
                        if (workingState.unconsciousDuration !== undefined) {
                            targetMsg.unconsciousDuration = workingState.unconsciousDuration;
                        } else {
                            delete targetMsg.unconsciousDuration;
                        }
                        targetMsg.characterClothingWearingStatuses =
                            workingState.clothingWearingStatuses;

                        newHistories[locId][targetIdx] = targetMsg;
                        break;
                    }
                }
                updatedData = {
                    ...data,
                    interactionHistories: newHistories,
                    fileHistories: resolvedFileHistories,
                    locationHistories: resolvedLocationHistories,
                    transportHistories: resolvedTransportHistories,
                    lastUpdatedTimestamp: Date.now(),
                };
            } else {
                const hasPending = workingState.pendingToolActions.length > 0;
                const hasActive =
                    Object.keys(workingState.activeToolActions).length > 0 ||
                    latestMsg?.activeToolActions !== undefined;
                const hasInv =
                    Object.keys(workingState.inventory).length > 0 ||
                    latestMsg?.inventory !== undefined;
                const allExecutionResults = accState.getCollectedExecutionResults();

                const msg = createMessage(character, {
                    text: rawText,
                    clothingWearingStatuses: workingState.clothingWearingStatuses,
                    knownCharacterNames,
                    characterAppearance: workingState.characterAppearance,
                    mindControlPrompts: workingState.mindControlPrompts,
                    unconsciousDuration: workingState.unconsciousDuration,
                    timelineId: effectiveTimelineId,
                    ...(workingState.currentTools
                        ? { currentTools: { ...workingState.currentTools } }
                        : {}),
                    ...(workingState.physicalKeyIds !== undefined
                        ? { physicalKeyIds: [...workingState.physicalKeyIds] }
                        : {}),
                    ...(workingState.remoteKeyIds !== undefined
                        ? { remoteKeyIds: [...workingState.remoteKeyIds] }
                        : {}),
                    pendingToolActions: hasPending ? workingState.pendingToolActions : undefined,
                    activeToolActions: hasActive ? workingState.activeToolActions : undefined,
                    inventory: hasInv ? workingState.inventory : undefined,
                    toolExecutionResults:
                        allExecutionResults.length > 0 ? allExecutionResults : undefined,
                    characterExpression: latestExpression ?? undefined,
                    characterNotSafeForWorkAction: latestNotSafeForWorkAction ?? undefined,
                    interactionData: dataForPrompt,
                    previousMessage: latestMsg,
                });

                const speakerLocationId =
                    getCurrentLocationId(dataForPrompt, character, effectiveTimelineId) || 'global';
                updatedData = addMessageToInteractionData(
                    {
                        ...data,
                        interactionHistories: shadowCacheId
                            ? data.interactionHistories
                            : dataForPrompt.interactionHistories,
                        fileHistories: resolvedFileHistories,
                        locationHistories: resolvedLocationHistories,
                        transportHistories: resolvedTransportHistories,
                    },
                    msg,
                    speakerLocationId,
                );
            }

            return {
                result: {
                    updatedData,
                    modelUsageData: finalModelUsageData,
                    statsDelta,
                    latencyMsPerToken: latestLatency,
                    timeToFirstTokenMs: latestTtft,
                    expression: latestExpression,
                    notSafeForWorkAction: latestNotSafeForWorkAction,
                    rawText: rawText,
                    displayText: finalDisplayText,
                    showFinalText: withoutNameTag(finalDisplayText) !== finalDisplayText,
                    isCompleted: lastIsCompleted,
                    promptText: lastPromptText,
                },
            };
        } catch (error) {
            console.error('CharacterActor turn execution failed:', error);
            return { error: classifyError(error, signal) };
        } finally {
            if (shadowCacheId) {
                clearTimelineCache(shadowCacheId);
            }
            if (bargeInArmedByTurn) {
                if (
                    params.voiceTracker &&
                    !signal.aborted &&
                    useGenerationStore.getState().isNarrating
                ) {
                    const unsub = useGenerationStore.subscribe((genState) => {
                        if (!genState.isNarrating) {
                            unsub();
                            if (!useGenerationStore.getState().isTurnActive) {
                                getSpeechToTextModelEngine().setBargeInMode(false);
                            }
                        }
                    });
                } else {
                    getSpeechToTextModelEngine().setBargeInMode(false);
                }
            }
        }
    }
}