// src/frontend_src/services/CharacterActor.ts

import type {
    Character, InteractionData, LanguageModelStrategy, ModelUsageData,
    PromptBlock, tool, ChatMessage, LanguageModel, Profile,
    ToolExecutionResult, WhisperMessage, NarrationMessage, ToolMessage, HistoryMessage
} from '../types';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { saveRawModelUsageData } from '../storages/serverStorage';
import { buildTurnRequestBody, addMessageToInteractionData } from '../utilities/interactionDataLogic';
import { detectName } from '../utilities/nameDetection';
import {
    getFilteredTextMessages,
    detectUnsummarizedLocationDepartures,
    prepareTurnPromptSnapshot,
    createInitialTurnWorkingState,
    type PreparedTurnPromptSnapshot,
    type EphemeralVisualAttachment,
} from '../utilities/promptLogic';
import { getLanguageModelStrategyEngine, type RequestMetadata } from './LanguageModelStrategyEngine';
import { calculateRequestCost, type ModelPricing } from '../utilities/costCalculator';
import { getEffectiveTools, initializeClothingWearingStatuses } from '../utilities/characterLogic';
import { sentimentAnalysisEngine } from './SentimentAnalysisEngine';
import { notSafeForWorkEngine } from './NotSafeForWorkEngine';
import { getLanguageModelEngine, type StreamCallbacks } from './LanguageModelEngine';
import { ToolInvocationParser, type ToolInvocation } from './ToolInvocationParser';
import { defaultModelUsageData } from '../dictionaries/defaults';
import { executeTools, formatToolDisplay, type ToolExecutionContext, type ToolResult } from './ToolExecutor';
import { findLatestMessage, createMessage, getMessageById } from '../utilities/messageLogic';
import {
    getCurrentLocationId,
    sliceLocationHistoriesUpToTimestamp,
} from '../utilities/locationLogic';
import { sliceTransportHistoriesUpToTimestamp } from '../utilities/transportLogic';
import { getLatestLockedLocations } from '../utilities/securityLogic';
import { getGlobalMessageHistory, clearTimelineCache } from '../utilities/timelineLogic';
import { toolResultStartString, toolResultEndString } from '../dictionaries/stringList';
import type { StreamingVoiceTracker } from './StreamingVoiceTracker';
import { compileMessageDisplayText, resolveToolUsageDisplay } from '../utilities/textDisplayCompiler';
import {
    applyAllDifferenceCommandsToHistories,
    buildActiveTextFilesPromptLines,
    sliceFileHistoriesUpToTimestamp,
} from '../utilities/fileHistoryLogic';
import { writeFile } from '../utilities/serverTools';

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
                if (msg.modelTextSummaries?.[modelId] || msg.modelInteractionTextSummaries?.[modelId]) {
                    return true;
                }
            }
        }
    }
    return false;
}

function extractPromptTextFromBody(body: Record<string, unknown>): string {
    if (typeof body.prompt === 'string') return body.prompt;
    if (Array.isArray(body.messages)) {
        return body.messages
            .map((m: any) => {
                if (typeof m?.content === 'string') return m.content;
                if (Array.isArray(m?.content)) {
                    return m.content
                        .map((part: any) => (part && typeof part === 'object' && part.type === 'text' ? String(part.text || '') : ''))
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
                displayReplacement: ""
            };
        } else {
            try {
                const results = await executeTools([inv], targetMessage, interactionData, context, displayMode);
                toolResult = results[0] || {
                    toolType: inv.toolType,
                    args: inv.args,
                    text: 'Something went wrong',
                    displayReplacement: ''
                };
            } catch (e) {
                console.error('[CharacterActor] executeTools failed:', e);
                toolResult = {
                    toolType: inv.toolType,
                    args: inv.args,
                    text: 'Something went wrong',
                    displayReplacement: ''
                };
            }
        }

        const resultContent = toolResult.text || 'Something went wrong';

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
            currentRaw = currentRaw.slice(0, matchIdx) + rawReplacement + currentRaw.slice(matchIdx + rawMatch.length);
        } else {
            currentRaw = currentRaw + rawReplacement;
        }
    }

    acc.setRaw(currentRaw);
    callbacks?.onRawText?.(currentRaw);

    const compiled = compileMessageDisplayText(
        currentRaw,
        character,
        acc.collectedExecutionResults,
        timelineId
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
    const isNet = ['Failed to fetch', 'NetworkError', 'ERR_ABORTED', '502', '503', '504'].some(s => message.includes(s));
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

function createTextAccumulationState(initialText: string) {
    const sanitizedText = nukeHallucinatedResults(initialText);

    let rawAcc = sanitizedText;
    let displayAcc = sanitizedText;
    let lastRawLen = sanitizedText.length;
    let pendingInvs: ToolInvocation[] = [];
    const collectedExecutionResults: ToolExecutionResult[] = [];

    return {
        get: () => ({
            raw: rawAcc,
            display: displayAcc,
            setRaw: (v: string) => { rawAcc = v; },
            setDisplay: (v: string) => { displayAcc = v; },
            getLastRawLen: () => lastRawLen,
            setLastRawLen: (v: number) => { lastRawLen = v; },
            pendingInvocations: pendingInvs,
            addPendingInvocation: (inv: ToolInvocation) => { pendingInvs.push(inv); },
            clearPendingInvocations: () => { pendingInvs = []; },
            collectedExecutionResults,
            addExecutionResults: (results: ToolExecutionResult[]) => {
                collectedExecutionResults.push(...results);
            },
        }),
        getRaw: () => rawAcc,
        getDisplay: () => displayAcc,
        getPending: () => pendingInvs,
        clearPending: () => { pendingInvs = []; },
        getCollectedExecutionResults: () => collectedExecutionResults,
    };
}

// ─── Orchestrator ───────────────────────────────────────────────────

export class CharacterActor {
    private engine = getLanguageModelEngine();

    async executeTurn(params: TurnExecutionParams): Promise<{ result: TurnResult } | { error: TurnError }> {
        const {
            data, character, timelineId, signal,
            selectedLanguageModel, runningLanguageModels, activeLanguageModelStrategy,
            strategyOverride, existingCharacterText, prefillText, allPromptBlocks, callbacks,
            isMultiplayerClient, borrowedModel, metadata,
            toolContext,
            resumingMessageId,
        } = params;

        if (isMultiplayerClient) {
            return { error: { message: 'Multiplayer client cannot generate locally', type: 'client_no_generate' } };
        }

        const strat = strategyOverride ?? activeLanguageModelStrategy;
        const pricing: ModelPricing = { cacheHitPerMillion: 0, cacheMissPerMillion: 0, outputPerMillion: 0 };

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
        let latestNotSafeForWorkAction: string | null = null;
        let previousNotSafeForWorkAction: string | null | undefined = undefined;
        let isAnalyzingNotSafeForWorkAction = false;
        let lastAnalyzedNotSafeForWorkActionLen = 0;
        let lastIsCompleted = true;

        const isResuming = Boolean(resumingMessageId || (existingCharacterText && existingCharacterText.length > 0));
        const seedText = existingCharacterText || prefillText || '';

        // ─── CAUSAL SHADOW CONTEXT EXTRACTION ─────────────────────────
        let dataForPrompt = data;
        let shadowCacheId: string | null = null;

        if (resumingMessageId) {
            const globalHistory = getGlobalMessageHistory(data);
            const targetIdx = globalHistory.findIndex(m => m.id === resumingMessageId);

            if (targetIdx !== -1) {
                const targetCutoff = globalHistory[targetIdx].firstCreatedTimestamp;
                const validPastIds = new Set(globalHistory.slice(0, targetIdx).map(m => m.id));

                const truncatedHistories: Record<string, HistoryMessage[]> = {};
                for (const [locId, msgs] of Object.entries(data.interactionHistories || {})) {
                    const filtered = msgs.filter(m => validPastIds.has(m.id));
                    if (filtered.length > 0) {
                        truncatedHistories[locId] = filtered;
                    }
                }

                shadowCacheId = `${data.id}__shadow__${resumingMessageId}__${Date.now()}`;
                dataForPrompt = {
                    ...data,
                    id: shadowCacheId,
                    interactionHistories: truncatedHistories,
                    locationHistories: sliceLocationHistoriesUpToTimestamp(data.locationHistories, targetCutoff, { inclusive: true }),
                    transportHistories: sliceTransportHistoriesUpToTimestamp(data.transportHistories, targetCutoff, { inclusive: true }),
                    fileHistories: sliceFileHistoriesUpToTimestamp(data.fileHistories, targetCutoff, { inclusive: true }),
                    lastUpdatedTimestamp: Date.now(),
                };
            }
        }

        const latestMsg = resumingMessageId
            ? getMessageById(data, resumingMessageId)?.message
            : findLatestMessage(data, character, undefined, timelineId)?.message;

        const effectiveTimelineId = timelineId !== undefined ? timelineId : latestMsg?.timelineId;
        const filteredMessages = getFilteredTextMessages(dataForPrompt, character.id, allPromptBlocks, effectiveTimelineId);
        const knownCharacterNames = detectName(character, filteredMessages);

        const speakerCurrentLocId = getCurrentLocationId(dataForPrompt, character, effectiveTimelineId) || 'global';
        const recentCoLocatedContext = filteredMessages
            .filter(m => (getCurrentLocationId(dataForPrompt, m.character, m.timelineId) || 'global') === speakerCurrentLocId)
            .slice(-2)
            .map(m => m.text)
            .filter(Boolean)
            .join('\n');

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

        const isFreshTurn = !existingCharacterText || existingCharacterText.length === 0;
        let hasResolvedClothing = false;

        // Snapshot cache per modelId so tool-call continuation passes never re-run RAG, web fetch, or random rolls.
        const snapshotCache = new Map<string, PreparedTurnPromptSnapshot>();

        const getOrPrepareSnapshot = async (modelId: string): Promise<PreparedTurnPromptSnapshot> => {
            const cached = snapshotCache.get(modelId);
            if (cached) return cached;

            const snapshot = await prepareTurnPromptSnapshot(
                dataForPrompt,
                character,
                knownCharacterNames,
                allPromptBlocks,
                modelId,
                isToolMessage,
                useEntitiesStore.getState().allRawInteractionDataShells,
                {
                    ...(effectiveTimelineId !== undefined ? { timelineId: effectiveTimelineId } : {}),
                    signal,
                },
            );

            if (!hasResolvedClothing) {
                if (isFreshTurn) {
                    workingState.clothingWearingStatuses = { ...snapshot.characterClothingWearingStatuses };
                }
                hasResolvedClothing = true;
            }

            if (!signal.aborted) {
                snapshotCache.set(modelId, snapshot);
            }
            return snapshot;
        };

        const turnToolContext: ToolExecutionContext = {
            ...toolContext,
            signal,
            declinedToolsInTurn: toolContext.declinedToolsInTurn ?? new Set<string>(),
        };

        const executeToolsAndSyncState = async (pendingInvs: ToolInvocation[]): Promise<ProcessedReplacements | null> => {
            const prevFileHistoriesRef = dataForPrompt.fileHistories;

            const dummyTargetMsg = createMessage(character, {
                text: '',
                clothingWearingStatuses: { ...workingState.clothingWearingStatuses },
                knownCharacterNames,
                characterAppearance: workingState.characterAppearance,
                mindControlPrompts: workingState.mindControlPrompts,
                unconsciousDuration: workingState.unconsciousDuration,
                timelineId: effectiveTimelineId,
                ...(workingState.currentTools ? { currentTools: { ...workingState.currentTools } } : {}),
                ...(workingState.physicalKeyIds !== undefined ? { physicalKeyIds: [...workingState.physicalKeyIds] } : {}),
                ...(workingState.remoteKeyIds !== undefined ? { remoteKeyIds: [...workingState.remoteKeyIds] } : {}),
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

            if (dummyTargetMsg.currentTools) workingState.currentTools = { ...dummyTargetMsg.currentTools };
            if (dummyTargetMsg.activeToolActions) workingState.activeToolActions = { ...dummyTargetMsg.activeToolActions };
            if (dummyTargetMsg.pendingToolActions) workingState.pendingToolActions = [...dummyTargetMsg.pendingToolActions];
            if (dummyTargetMsg.characterClothingWearingStatuses) workingState.clothingWearingStatuses = { ...dummyTargetMsg.characterClothingWearingStatuses };
            if (dummyTargetMsg.physicalKeyIds !== undefined) workingState.physicalKeyIds = [...dummyTargetMsg.physicalKeyIds];
            if (dummyTargetMsg.remoteKeyIds !== undefined) workingState.remoteKeyIds = [...dummyTargetMsg.remoteKeyIds];
            workingState.characterAppearance = dummyTargetMsg.characterAppearance;
            workingState.mindControlPrompts = dummyTargetMsg.mindControlPrompts;
            workingState.unconsciousDuration = dummyTargetMsg.unconsciousDuration;
            workingState.lockedLocations = getLatestLockedLocations(dataForPrompt);
            if (dummyTargetMsg.inventory) workingState.inventory = { ...dummyTargetMsg.inventory };

            if (dummyTargetMsg._ephemeralVisuals && dummyTargetMsg._ephemeralVisuals.length > 0) {
                workingState.ephemeralImages.push(...dummyTargetMsg._ephemeralVisuals);
            }

            if (dataForPrompt.fileHistories !== prevFileHistoriesRef && snapshotCache.size > 0 && !signal.aborted) {
                const updatedBlocks = await buildActiveTextFilesPromptLines(dataForPrompt);
                for (const snap of snapshotCache.values()) {
                    snap.activeTextFilesBlocks = updatedBlocks;
                }
            }

            return toolResult;
        };

        try {
            let currentExistingText = seedText;
            let finalModelUsageData: ModelUsageData | null = null;
            let lastPromptText = '';

            const streamToolParser = new ToolInvocationParser();
            const accState = createTextAccumulationState(currentExistingText);

            const createStreamCallbacks = (
                parser: ToolInvocationParser,
                getAccumulators: () => {
                    raw: string;
                    display: string;
                    setRaw: (v: string) => void;
                    setDisplay: (v: string) => void;
                    getLastRawLen: () => number;
                    setLastRawLen: (v: number) => void;
                    pendingInvocations: ToolInvocation[];
                    addPendingInvocation: (inv: ToolInvocation) => void;
                    clearPendingInvocations: () => void;
                    collectedExecutionResults: ToolExecutionResult[];
                },
                turnAbortCtrl: AbortController,
                baseLength: number
            ): StreamCallbacks => ({
                onToken: async (s) => {
                    if (turnAbortCtrl.signal.aborted) return;

                    latestLatency = s.msPerToken;
                    callbacks?.onLatency(s.msPerToken);

                    // Ensure timeToFirstToken only fires once when the first token arrives
                    if (s.timeToFirstToken > 0 && latestTtft === 0) {
                        latestTtft = s.timeToFirstToken;
                        callbacks?.onTimeToFirstToken(s.timeToFirstToken);
                    }

                    const acc = getAccumulators();
                    const lastLen = acc.getLastRawLen();
                    const delta = s.fullText.slice(lastLen);
                    acc.setLastRawLen(s.fullText.length);

                    if (params.voiceTracker) params.voiceTracker.feed(s.fullText);

                    const parsed = parser.processChunk(delta);
                    let newRaw = acc.raw + delta;

                    if (parsed.toolInvocations.length > 0) {
                        const lastInv = parsed.toolInvocations[parsed.toolInvocations.length - 1];
                        const lastMatchIdx = newRaw.lastIndexOf(lastInv.rawMatch);
                        if (lastMatchIdx !== -1) {
                            const cutEnd = lastMatchIdx + lastInv.rawMatch.length;
                            const hallucinationBeforeTool = newRaw.indexOf(toolResultStartString, baseLength);
                            if (hallucinationBeforeTool !== -1 && hallucinationBeforeTool < lastMatchIdx) {
                                newRaw = newRaw.substring(0, hallucinationBeforeTool);
                                acc.setRaw(newRaw);
                                callbacks?.onRawText?.(newRaw);
                                turnAbortCtrl.abort();
                                return;
                            }
                            newRaw = newRaw.substring(0, cutEnd);
                        }
                        acc.setRaw(newRaw);
                        callbacks?.onRawText?.(newRaw);

                        const compiledOnTool = compileMessageDisplayText(
                            newRaw,
                            character,
                            acc.collectedExecutionResults,
                            effectiveTimelineId
                        );
                        acc.setDisplay(compiledOnTool);
                        callbacks?.onDisplayText(compiledOnTool);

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
                        turnAbortCtrl.abort();
                        return;
                    }

                    acc.setRaw(newRaw);
                    callbacks?.onRawText?.(newRaw);

                    const compiled = compileMessageDisplayText(
                        newRaw,
                        character,
                        acc.collectedExecutionResults,
                        effectiveTimelineId
                    );
                    acc.setDisplay(compiled);
                    callbacks?.onDisplayText(compiled);

                    const enableExpression = data.profile?.enableCharacterExpression ?? false;
                    if (enableExpression && sentimentAnalysisEngine.isReady() && s.fullText.length > 20) {
                        sentimentAnalysisEngine.analyze(s.fullText).then((sentiment) => {
                            if (!signal.aborted && sentiment && sentiment.topEmotion !== previousExpression) {
                                previousExpression = sentiment.topEmotion;
                                latestExpression = sentiment.topEmotion;
                                callbacks?.onExpression(sentiment.topEmotion);
                            }
                        }).catch(() => {});
                    }

                    if (notSafeForWorkEngine.getIsEnabled() && newRaw.length > 12) {
                        const fastAction = notSafeForWorkEngine.analyzeRegexFallback(newRaw);
                        if (fastAction && fastAction !== previousNotSafeForWorkAction && !isAnalyzingNotSafeForWorkAction) {
                            previousNotSafeForWorkAction = fastAction;
                            latestNotSafeForWorkAction = fastAction;
                            callbacks?.onNotSafeForWorkAction?.(fastAction);
                        }

                        const isClauseBoundary =
                            /[.!?,;:\n*")]\s*$/.test(delta) ||
                            (newRaw.length - lastAnalyzedNotSafeForWorkActionLen >= 120);

                        if (
                            !isAnalyzingNotSafeForWorkAction &&
                            isClauseBoundary &&
                            newRaw.length - lastAnalyzedNotSafeForWorkActionLen >= 24
                        ) {
                            isAnalyzingNotSafeForWorkAction = true;
                            lastAnalyzedNotSafeForWorkActionLen = newRaw.length;
                            const snapshotRaw = newRaw;
                            notSafeForWorkEngine
                                .analyze(snapshotRaw, recentCoLocatedContext || undefined, signal)
                                .then((detectedAction) => {
                                    if (!signal.aborted && detectedAction !== previousNotSafeForWorkAction) {
                                        previousNotSafeForWorkAction = detectedAction;
                                        latestNotSafeForWorkAction = detectedAction;
                                        callbacks?.onNotSafeForWorkAction?.(detectedAction);
                                    }
                                })
                                .catch(() => {})
                                .finally(() => {
                                    isAnalyzingNotSafeForWorkAction = false;
                                });
                        }
                    }
                },
            });

            const runSingleStreamPass = async (
                reqBody: Record<string, unknown>,
                isStrategy: boolean
            ): Promise<string> => {
                const turnAbortCtrl = new AbortController();
                const onParentAbort = () => turnAbortCtrl.abort();
                signal.addEventListener('abort', onParentAbort, { once: true });

                const baseLength = accState.getRaw().length;
                const streamCallbacks = createStreamCallbacks(streamToolParser, accState.get, turnAbortCtrl, baseLength);

                try {
                    let resultText = '';
                    if (isStrategy) {
                        const lmse = getLanguageModelStrategyEngine();
                        const streamResult = await lmse.generateStream(
                            reqBody,
                            turnAbortCtrl,
                            streamCallbacks,
                            metadata,
                            currentExistingText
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
                                    const cr = calculateRequestCost(promptTokens, cachedTokens, completionTokens, pricing);
                                    statsDelta.numberOfRequests++;
                                    if (promptTokens > 0 && cachedTokens === 0) statsDelta.numberOfCacheInvalidations++;
                                    statsDelta.totalCost += cr.totalCost;
                                    statsDelta.costWithoutCacheMisses += cr.potentialMaxCost;
                                },
                            },
                            undefined,
                            currentExistingText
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

                const modelId = borrowedModel.id;

                while (true) {
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };

                    accState.get().setLastRawLen(0);
                    const snapshot = await getOrPrepareSnapshot(modelId);
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };

                    const { body } = buildTurnRequestBody(snapshot, workingState, currentExistingText);
                    body.session_id = data.id;
                    await runSingleStreamPass(body, false);
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };

                    const pendingInvs = accState.getPending();
                    if (pendingInvs.length === 0) break;

                    const toolResult = await executeToolsAndSyncState(pendingInvs);
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };
                    if (!toolResult) break;

                    accState.get().addExecutionResults(toolResult.executionResults);
                    applyToolReplacements(accState, toolResult, character, effectiveTimelineId, callbacks);

                    if (params.voiceTracker) {
                        params.voiceTracker.resetPass();
                        params.voiceTracker.seed(accState.getRaw());
                    }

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
                    const newMud: ModelUsageData = { ...defaultModelUsageData, languageModelStrategy: strat };
                    lmse.setModelUsageData(newMud);
                    mud = newMud;
                    saveRawModelUsageData(newMud).catch(e => console.warn('Failed to save initial model usage data:', e));
                }

                while (true) {
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };

                    accState.get().setLastRawLen(0);

                    const initialSelection = await lmse.selectLanguageModelForRequest({ prompt: '' }, metadata);
                    const initialModelId = initialSelection?.modelId || '';

                    const initialSnapshot = await getOrPrepareSnapshot(initialModelId);
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };

                    const initialResult = buildTurnRequestBody(initialSnapshot, workingState, currentExistingText);

                    const promptText = extractPromptTextFromBody(initialResult.body);
                    lastPromptText = promptText;

                    const selection = await lmse.selectLanguageModelForRequest({ prompt: promptText }, metadata);
                    const activeModelId = selection?.modelId || '';

                    const needsRebuild =
                        activeModelId !== initialModelId &&
                        (
                            hasModelSpecificSummaries(dataForPrompt, activeModelId) ||
                            detectUnsummarizedLocationDepartures(dataForPrompt, character, activeModelId, effectiveTimelineId).length > 0
                        );

                    const activeSnapshot = needsRebuild
                        ? await getOrPrepareSnapshot(activeModelId)
                        : initialSnapshot;
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };

                    const { body } = needsRebuild
                        ? buildTurnRequestBody(activeSnapshot, workingState, currentExistingText)
                        : initialResult;

                    body.session_id = data.id;

                    await runSingleStreamPass(body, true);
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };

                    finalModelUsageData = lmse.getModelUsageData();
                    if (!finalModelUsageData) {
                        return { error: { message: 'Failed to get model usage data', type: 'budget' } };
                    }
                    await saveRawModelUsageData(finalModelUsageData);
                    statsDelta.totalCost += (finalModelUsageData.totalLanguageModelBudgetSpent - mud.totalLanguageModelBudgetSpent);

                    const pendingInvs = accState.getPending();
                    if (pendingInvs.length === 0) break;

                    const toolResult = await executeToolsAndSyncState(pendingInvs);
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };
                    if (!toolResult) break;

                    accState.get().addExecutionResults(toolResult.executionResults);
                    applyToolReplacements(accState, toolResult, character, effectiveTimelineId, callbacks);

                    if (params.voiceTracker) {
                        params.voiceTracker.resetPass();
                        params.voiceTracker.seed(accState.getRaw());
                    }

                    streamToolParser.reset();
                    accState.clearPending();
                    currentExistingText = accState.getRaw();
                }

            } else {
                if (!selectedLanguageModel) {
                    return { error: { message: 'No language model selected', type: 'no_model' } };
                }

                const port = selectedLanguageModel.id ? runningLanguageModels[selectedLanguageModel.id]?.port : undefined;
                const ep = port || (selectedLanguageModel.parameters as Record<string, unknown>)?._runtimePort as number | undefined;
                if (!ep && !selectedLanguageModel.apiKey) {
                    return { error: { message: 'Model not ready', type: 'no_model' } };
                }

                this.engine.setRunningModels(runningLanguageModels);
                this.engine.setContext(selectedLanguageModel);

                const modelId = selectedLanguageModel.id || '';

                while (true) {
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };

                    accState.get().setLastRawLen(0);
                    const snapshot = await getOrPrepareSnapshot(modelId);
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };

                    const { body } = buildTurnRequestBody(snapshot, workingState, currentExistingText);
                    body.session_id = data.id;
                    await runSingleStreamPass(body, false);
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };

                    const pendingInvs = accState.getPending();
                    if (pendingInvs.length === 0) break;

                    const toolResult = await executeToolsAndSyncState(pendingInvs);
                    if (signal.aborted) return { error: { message: 'Aborted', type: 'aborted' } };
                    if (!toolResult) break;

                    accState.get().addExecutionResults(toolResult.executionResults);
                    applyToolReplacements(accState, toolResult, character, effectiveTimelineId, callbacks);

                    if (params.voiceTracker) {
                        params.voiceTracker.resetPass();
                        params.voiceTracker.seed(accState.getRaw());
                    }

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

            // ─── FILE HISTORY INTERCEPTION & STATE UPDATE ──────────────────────
            // Intercept Style B Difference command outputs, parse them, and apply modifications cleanly
            const diffApplication = await applyAllDifferenceCommandsToHistories(dataForPrompt, rawText);
            if (diffApplication.modifiedFiles.length > 0) {
                dataForPrompt = diffApplication.updatedData;
                for (const mod of diffApplication.modifiedFiles) {
                    if (mod.path && (mod.path.includes('/') || mod.path.includes('\\') || mod.path.startsWith('.'))) {
                        writeFile(mod.path, mod.content).catch(() => {});
                    }
                }
            }

            if (notSafeForWorkEngine.getIsEnabled() && !signal.aborted) {
                const finalNotSafeForWorkAction = await notSafeForWorkEngine.analyze(
                    rawText,
                    recentCoLocatedContext || undefined,
                    signal,
                );
                if (signal.aborted) {
                    return { error: { message: 'Aborted', type: 'aborted' } };
                }
                latestNotSafeForWorkAction = finalNotSafeForWorkAction;
                if (finalNotSafeForWorkAction !== previousNotSafeForWorkAction) {
                    previousNotSafeForWorkAction = finalNotSafeForWorkAction;
                    callbacks?.onNotSafeForWorkAction?.(finalNotSafeForWorkAction);
                }
            }

            const finalDisplayText = compileMessageDisplayText(
                rawText,
                character,
                accState.get().collectedExecutionResults,
                effectiveTimelineId
            );

            let updatedData: InteractionData;

            if (isResuming) {
                const allExecutionResults = accState.getCollectedExecutionResults();
                const newHistories = { ...data.interactionHistories };
                for (const [locId, msgs] of Object.entries(newHistories)) {
                    const targetIdx = latestMsg
                        ? msgs.findIndex(m => m.id === latestMsg.id)
                        : -1;

                    if (targetIdx !== -1) {
                        newHistories[locId] = [...msgs];
                        const targetMsg = { ...msgs[targetIdx] } as ChatMessage | WhisperMessage | ToolMessage | NarrationMessage;
                        targetMsg.text = rawText;

                        if (allExecutionResults.length > 0 && targetMsg.messageType !== 'narration') {
                            targetMsg.toolExecutionResults = [
                                ...(targetMsg.toolExecutionResults || []),
                                ...allExecutionResults,
                            ];
                        }
                        if (latestExpression) {
                            targetMsg.characterExpression = latestExpression;
                        }
                        if (notSafeForWorkEngine.getIsEnabled()) {
                            if (latestNotSafeForWorkAction) {
                                targetMsg.characterNotSafeForWorkAction = latestNotSafeForWorkAction;
                            } else {
                                delete targetMsg.characterNotSafeForWorkAction;
                            }
                        }
                        if (workingState.pendingToolActions.length > 0) {
                            targetMsg.pendingToolActions = [
                                ...(targetMsg.pendingToolActions || []),
                                ...workingState.pendingToolActions,
                            ];
                        }
                        if (Object.keys(workingState.activeToolActions).length > 0 || targetMsg.activeToolActions !== undefined) {
                            targetMsg.activeToolActions = workingState.activeToolActions;
                        }
                        if (Object.keys(workingState.inventory).length > 0 || targetMsg.inventory !== undefined) {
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
                        if (workingState.mindControlPrompts && Object.keys(workingState.mindControlPrompts).length > 0) {
                            targetMsg.mindControlPrompts = workingState.mindControlPrompts;
                        } else {
                            delete targetMsg.mindControlPrompts;
                        }
                        if (workingState.unconsciousDuration !== undefined) {
                            targetMsg.unconsciousDuration = workingState.unconsciousDuration;
                        } else {
                            delete targetMsg.unconsciousDuration;
                        }
                        targetMsg.characterClothingWearingStatuses = workingState.clothingWearingStatuses;

                        newHistories[locId][targetIdx] = targetMsg;
                        break;
                    }
                }
                updatedData = {
                    ...data,
                    interactionHistories: newHistories,
                    fileHistories: dataForPrompt.fileHistories, // Persist clean indexed file updates
                    locationHistories: dataForPrompt.locationHistories,
                    transportHistories: dataForPrompt.transportHistories,
                    lastUpdatedTimestamp: Date.now(),
                };
            } else {
                const hasPending = workingState.pendingToolActions.length > 0;
                const hasActive = Object.keys(workingState.activeToolActions).length > 0 || latestMsg?.activeToolActions !== undefined;
                const hasInv = Object.keys(workingState.inventory).length > 0 || latestMsg?.inventory !== undefined;
                const allExecutionResults = accState.getCollectedExecutionResults();

                const msg = createMessage(character, {
                    text: rawText,
                    clothingWearingStatuses: workingState.clothingWearingStatuses,
                    knownCharacterNames,
                    characterAppearance: workingState.characterAppearance,
                    mindControlPrompts: workingState.mindControlPrompts,
                    unconsciousDuration: workingState.unconsciousDuration,
                    timelineId: effectiveTimelineId,
                    ...(workingState.currentTools ? { currentTools: { ...workingState.currentTools } } : {}),
                    ...(workingState.physicalKeyIds !== undefined ? { physicalKeyIds: [...workingState.physicalKeyIds] } : {}),
                    ...(workingState.remoteKeyIds !== undefined ? { remoteKeyIds: [...workingState.remoteKeyIds] } : {}),
                    pendingToolActions: hasPending ? workingState.pendingToolActions : undefined,
                    activeToolActions: hasActive ? workingState.activeToolActions : undefined,
                    inventory: hasInv ? workingState.inventory : undefined,
                    toolExecutionResults: allExecutionResults.length > 0 ? allExecutionResults : undefined,
                    characterExpression: latestExpression ?? undefined,
                    characterNotSafeForWorkAction: latestNotSafeForWorkAction ?? undefined,
                    interactionData: dataForPrompt,
                    previousMessage: latestMsg,
                });

                const speakerLocationId = getCurrentLocationId(dataForPrompt, character, effectiveTimelineId) || 'global';
                updatedData = addMessageToInteractionData(
                    {
                        ...data,
                        interactionHistories: shadowCacheId ? data.interactionHistories : dataForPrompt.interactionHistories,
                        fileHistories: dataForPrompt.fileHistories, // Persist clean indexed file updates
                        locationHistories: dataForPrompt.locationHistories,
                        transportHistories: dataForPrompt.transportHistories,
                    },
                    msg,
                    speakerLocationId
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
        }
    }
}