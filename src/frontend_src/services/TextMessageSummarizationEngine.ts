// src/frontend_src/services/TextMessageSummarizationEngine.ts

import type { InteractionData, HistoryMessage, Context, Character, ChatMessage, TokenSampler, PromptBlock, Profile, TextMessage, PromptBuildContext } from '../types';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { getLanguageModelStrategyEngine } from './LanguageModelStrategyEngine';
import { getLanguageModelEngine } from './LanguageModelEngine';
import { v4 as uuidv4 } from 'uuid';
import { detectName } from '../utilities/nameDetection';
import { buildGenericCompletionBody } from '../utilities/genericRequestBuilderLogic';
import { getCoLocatedProtagonists, getCoLocatedParticipants, getCurrentLocationId } from '../utilities/locationLogic';
import {
    getPerspectiveMessageHistory,
    getGlobalMessageHistory,
    normalizeTimelineId,
    findLatestMessageFromInteractionData,
} from '../utilities/timelineLogic';
import { getModelTemplate, getModelThinkTokenPairs } from '../dictionaries/modelTemplates';
import { tokenizeMemoryContent } from '../utilities/memoryLogic';
import { getEnabledTools } from '../utilities/characterLogic';
import { resolveEffectiveStopTokens } from '../utilities/chatSessionLogic';
import { calculateEntropyPruningCutoff } from '../utilities/entropyPruningLogic';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';
import { sanitizeToolSyntax, deriveDelimiters } from '../utilities/promptSyntax';
import { getFilteredTextMessages, getUniversalMessageFilterFlags } from '../utilities/messageFilterLogic';
import { getParticipantTag, getResolvedDisplayName } from '../utilities/participantNaming';
import { createChatHistoryArray } from '../utilities/chatHistoryLogic';
import { resolveInnerText } from '../utilities/promptTemplateLogic';
import { stripLeadingThinking } from '../utilities/thinkingLogic';

const SUMMARIZE_SYSTEM_PROMPT = "You are a concise summarizer for roleplay chat messages. Given a single chat message, produce a brief summary that preserves: character actions, key dialogue points, emotional tone, and plot-relevant details. Output ONLY the summary text with no preamble, no markdown, no quotes.";
const COMPRESS_CHUNK_PROMPT = "You are a narrative compressor for roleplay chat history. Given a chunk of conversation messages, produce a single dense paragraph that preserves: character names, key actions, dialogue substance, emotional beats, and plot progression. Write in past tense, third person. Output ONLY the compressed paragraph with no preamble, no markdown, no quotes.";
const RECURSIVE_MERGE_PROMPT = "You are a narrative merger for roleplay chat history. Given multiple summary paragraphs from consecutive conversation segments, merge them into a single coherent paragraph that preserves the chronological flow, character arcs, and plot progression. Eliminate redundancy. Write in past tense, third person. Output ONLY the merged paragraph with no preamble, no markdown, no quotes.";
const LOCATION_VISIT_MEMORY_PROMPT = "You are a reflective character in a roleplay. Below is a record of events that occurred at a specific location during your visit. Reflect on what happened there from your personal perspective. Express your memory as natural, personal thoughts. Preserve key events, conversations, emotional moments, and outcomes. Write in first person. Output ONLY your reflection with no preamble, no markdown, no quotes.";

function escapeRegex(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isSessionStillActive(expectedSessionId?: string): boolean {
    if (!expectedSessionId) return true;
    return useRuntimeStore.getState().interactionData?.id === expectedSessionId;
}

async function runSummarizationCompletion(
    request: Record<string, unknown>,
    signal?: AbortSignal,
): Promise<string> {
    if (signal?.aborted) return '';
    const state = useRuntimeStore.getState();
    const entitiesState = useRuntimeStore.getState();
    // Background call: reasoning would eat the small output budget and can end up in the summary.
    const requestBody = { ...request, thinking_level: 0 };

    if (state.activeLanguageModelStrategy) {
        const lmse = getLanguageModelStrategyEngine();
        const { text } = await lmse.generateCompletion(requestBody, signal);
        return signal?.aborted ? '' : stripLeadingThinking(text || '');
    }

    if (state.selectedLanguageModel) {
        const engine = getLanguageModelEngine();
        engine.setRunningModels(entitiesState.runningLanguageModels || state.runningLanguageModels);
        engine.setContext(state.selectedLanguageModel);
        const { text } = await engine.generateCompletion(requestBody, signal);
        // A borrowed (peer) model returns the partial text on abort. Don't save that as a summary.
        return signal?.aborted ? '' : stripLeadingThinking(text || '');
    }

    const lmse = getLanguageModelStrategyEngine();
    const { text } = await lmse.generateCompletion(requestBody, signal);
    return signal?.aborted ? '' : stripLeadingThinking(text || '');
}

/**
 * Strips all model thinking blocks (<think>...</think>, [THINK]...[/THINK], <|channel>thought...<channel|>)
 * so summaries, compression, and memories reflect only in-character actions, dialogue, and narrative events.
 */
export function sanitizeThinkingSyntax(text: string): string {
    if (!text) return '';
    const pairs = getModelThinkTokenPairs();
    if (pairs.length === 0) return text;

    const startPattern = pairs.map(p => escapeRegex(p.start)).join('|');
    const endPattern = pairs.map(p => escapeRegex(p.end)).join('|');

    const thinkRegex = new RegExp(`(?:${startPattern})[\\s\\S]*?(?:${endPattern}|$)\\s*`, 'gi');
    return text.replace(thinkRegex, '').trim();
}

function createAutoSummaryContext(name: string, description: string, text: string, insertionDepth = 0, tokenBudget = 512): Context {
    const now = Date.now();
    return {
        id: `auto-summary-${uuidv4()}`,
        name,
        description,
        text,
        limitLinksToSubdirectory: false,
        tokenBudget,
        insertionDepth,
        characterIdBindings: [],
        locationIdBindings: [],
        transportIdBindings: [],
        eventIdBindings: [],
        useBase64Encoding: false,
        isAutoGenerated: true,
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
    } as Context;
}

export async function generateMessageSummary(
    message: HistoryMessage,
    maxTokens = 256,
    tokenSampler?: TokenSampler,
    profile?: Profile,
    signal?: AbortSignal,
): Promise<string | null> {
    if (signal?.aborted || message.messageType !== 'chat') return null;
    const chatMsg = message as ChatMessage;
    let text = chatMsg.text;
    if (!text) return null;

    // Strip thoughts before tools and summarization prompt
    text = sanitizeThinkingSyntax(text);
    text = sanitizeToolSyntax(text, chatMsg.toolExecutionResults, true);
    if (!text) return null;

    const stops = resolveEffectiveStopTokens(profile?.interactionDataSummarizationStopPattern, ['\n\n', '\nMessage from']);
    const prompt = `${SUMMARIZE_SYSTEM_PROMPT}\n\nMessage from ${message.character.name}:\n${text}\n\nSummary:`;

    const requestBody = buildGenericCompletionBody(prompt, maxTokens, tokenSampler, stops);
    const result = await runSummarizationCompletion(requestBody, signal);
    return result || null;
}

/** The complete prompt context that templates such as {{protagonist}} are resolved against. */
function buildMemoryContext({
    interactionData, character, promptBlocks, modelId, localHistory, delimiters, timelineId, knownNames,
    coLocatedProtagonists, coLocatedParticipants, currentLocation, currentLocationId, characterSuppressions,
}: Pick<PromptBuildContext,
    'interactionData' | 'character' | 'modelId' | 'localHistory' | 'delimiters' | 'timelineId' | 'knownNames'
    | 'coLocatedProtagonists' | 'coLocatedParticipants' | 'currentLocation' | 'currentLocationId' | 'characterSuppressions'
> & { promptBlocks: PromptBlock[] }): PromptBuildContext {
    const participants = interactionData.participants;
    const profile = interactionData.profile;
    return {
        interactionData,
        character,
        timelineId,
        knownNames,
        existingCharacterText: '',
        modelId,
        allPromptBlocks: promptBlocks,
        localHistory,
        participants,
        coLocatedProtagonists,
        coLocatedParticipants,
        protagonistIds: new Set(coLocatedProtagonists.map(p => p.id)),
        characterId: character.id,
        characterParticipantId: participants.findIndex(p => p.id === character.id),
        characterParticipantTag: getParticipantTag(character, participants, timelineId),
        characterName: character.name,
        characterHandle: getResolvedDisplayName(
            character,
            { participants, knownNames, characterId: character.id, timelineId, interactionData },
            undefined,
            timelineId,
        ),
        profile,
        tools: getEnabledTools(character, profile),
        participantScopeModes: profile?.participantScopeModes ?? { 'Character Name': 'coLocated', 'System Prompt': 'coLocated', 'Think Prompt': 'coLocated' },
        participantInsertionModes: profile?.participantInsertionModes ?? { 'Character Name': 'dynamic', 'System Prompt': 'dynamic', 'Think Prompt': 'dynamic' },
        participantsKnownNamesLimits: profile?.participantsKnownNamesLimits ?? { 'Character Name': -1, 'System Prompt': -1, 'Think Prompt': -1 },
        minimalVolatileCacheMode: profile?.minimalVolatileCacheMode ?? false,
        currentLocation,
        currentLocationId,
        characterIdArray: [],
        textArray: [],
        locationIdArray: [],
        transportIdArray: [],
        combinationCache: {},
        numberOfMessagesByParticipant: localHistory.filter(
            msg =>
                msg.character.id === character.id &&
                normalizeTimelineId(msg.timelineId) === timelineId &&
                (msg.messageType === 'chat' || msg.messageType === 'whisper' || msg.messageType === 'tool')
        ).length,
        delimiters,
        characterSuppressions,
    };
}

export async function generateCharacterMemory(
    interactionData: InteractionData,
    character: Character,
    promptBlocks: PromptBlock[],
    modelId: string,
    maxTokens = 512,
    timelineId?: number,
    signal?: AbortSignal,
): Promise<string | null> {
    if (signal?.aborted || !isSessionStillActive(interactionData.id)) return null;

    const resolvedTimelineId = normalizeTimelineId(timelineId);

    const localHistory = getPerspectiveMessageHistory(
        interactionData,
        character,
        ['chat', 'whisper', 'tool'],
        undefined,
        resolvedTimelineId,
    );
    if (localHistory.length === 0) return null;

    const participants = interactionData.participants;
    const languageModelTokenSampler = interactionData.profile?.characterLanguageModelTokenSampler || character.languageModelTokenSampler;
    const stopPattern = interactionData.profile?.characterStopPattern;

    const filteredMessages = getFilteredTextMessages(interactionData, character.id, promptBlocks, resolvedTimelineId);
    const knownCharacterNames = detectName(character, filteredMessages);
    const coLocatedProtagonists = getCoLocatedProtagonists(interactionData, character, resolvedTimelineId);
    const coLocatedParticipants = getCoLocatedParticipants(interactionData, character, resolvedTimelineId);

    const activeModel = getLanguageModelEngine().getContext();
    const effectiveChatTemplateKey = activeModel?.chatTemplate;
    const resolvedChatTemplate = effectiveChatTemplateKey ? getModelTemplate(effectiveChatTemplateKey) : undefined;
    const delimiters = deriveDelimiters(resolvedChatTemplate);

    const currentLocationId = getCurrentLocationId(interactionData, character, resolvedTimelineId);
    const currentLocation = currentLocationId && interactionData.locations
        ? interactionData.locations.find(l => l.id === currentLocationId)
        : undefined;
    const latestMsg = findLatestMessageFromInteractionData(interactionData, character, undefined, resolvedTimelineId)?.message;

    const ctx = buildMemoryContext({
        interactionData, character, promptBlocks, modelId, localHistory, delimiters,
        timelineId: resolvedTimelineId,
        knownNames: knownCharacterNames,
        coLocatedProtagonists, coLocatedParticipants, currentLocation, currentLocationId,
        characterSuppressions: latestMsg?.characterSuppressions,
    });

    const { chatHistoryArray } = await createChatHistoryArray(ctx);
    if (signal?.aborted || !isSessionStillActive(interactionData.id)) return null;

    const participantTag = ctx.characterParticipantTag;

    let recentExpression = 'neutral';
    for (let i = localHistory.length - 1; i >= 0; i--) {
        const msg = localHistory[i];
        if (
            msg.character.id === character.id &&
            normalizeTimelineId(msg.timelineId) === resolvedTimelineId &&
            msg.characterExpression
        ) {
            recentExpression = msg.characterExpression;
            break;
        }
    }

    const memoryPromptTemplate = character.memoryPrompts?.[recentExpression] || character.memoryPrompts?.['neutral'];
    const systemDefaultPerspective = `I am ${participantTag}. I am reflecting on what I have experienced. I will express my memory as natural, personal thoughts that others will not hear, read or respond to. I will use this memory in the future. Only I can access this memory. When referring to other participants, I will identify them by their tag (e.g. 'Character 1', 'Character 2') to keep my memory records accurate.`;

    const finalMemoryInstruction = memoryPromptTemplate 
        ? resolveInnerText(memoryPromptTemplate, ctx, delimiters)
        : systemDefaultPerspective;

    const perspectiveInstruction = `${delimiters.blockStart('system')}${finalMemoryInstruction}${delimiters.blockEnd}`;
    const systemPrompt = character.systemPrompt ? `${delimiters.blockStart('system')}System Prompt: ${resolveInnerText(character.systemPrompt, ctx, delimiters)}${delimiters.blockEnd}` : '';
    const thinkPrompt = character.thinkPrompt ? `${delimiters.blockStart('system')}Think Prompt: ${resolveInnerText(character.thinkPrompt, ctx, delimiters)}${delimiters.blockEnd}` : '';

    const prompt = [systemPrompt, thinkPrompt, `${delimiters.blockStart('system')}The Start Of My Memory${delimiters.blockEnd}`, chatHistoryArray.join('\n'), `${delimiters.blockStart('system')}The End Of My Memory${delimiters.blockEnd}`, perspectiveInstruction, delimiters.turnStart(participantTag)].filter(Boolean).join('\n\n');
    const stops = resolveEffectiveStopTokens(stopPattern);

    const requestBody = buildGenericCompletionBody(prompt, maxTokens, languageModelTokenSampler, stops);
    const text = await runSummarizationCompletion(requestBody, signal);
    if (!text || signal?.aborted || !isSessionStillActive(interactionData.id)) return null;

    return tokenizeMemoryContent(text, participants);
}

export async function generateMissingSummaries(
    interactionData: InteractionData,
    character: Character,
    promptBlocks: PromptBlock[],
    windowSize: number,
    modelId: string,
    maxTokens = 256,
    timelineId?: number,
    signal?: AbortSignal,
): Promise<Map<string, string>> {
    const results = new Map<string, string>();
    if (signal?.aborted || !isSessionStillActive(interactionData.id)) return results;

    const history = getPerspectiveMessageHistory(
        interactionData,
        character,
        characterExternalTextMessageTypes,
        undefined,
        timelineId,
    );
    const chatMessages = history.filter((m): m is ChatMessage => m.messageType === 'chat');

    const filterFlags = getUniversalMessageFilterFlags(chatMessages, promptBlocks, interactionData.contexts || [], interactionData.locations || []);
    const cutoff = Math.max(0, history.length - windowSize);
    const toSummarize: ChatMessage[] = [];

    for (let i = 0; i < cutoff; i++) {
        const msg = history[i];
        if (msg.messageType !== 'chat') continue;
        const chatIdx = chatMessages.indexOf(msg as ChatMessage);
        if (chatIdx >= 0 && filterFlags[chatIdx]) continue;
        if ((msg as ChatMessage).modelTextSummaries?.[modelId]) continue;
        if (!(msg as ChatMessage).text) continue;
        toSummarize.push(msg as ChatMessage);
    }

    if (toSummarize.length === 0) return results;

    const profile = interactionData.profile;
    for (const msg of toSummarize) {
        if (signal?.aborted || !isSessionStillActive(interactionData.id)) break;
        const summary = await generateMessageSummary(msg, maxTokens, profile?.interactionDataSummarizationTokenSampler, profile, signal);
        if (summary) results.set(msg.id, summary);
    }
    return results;
}

async function compressChunk(
    messages: HistoryMessage[],
    maxTokens = 512,
    tokenSampler?: TokenSampler,
    profile?: Profile,
    signal?: AbortSignal,
): Promise<string | null> {
    if (signal?.aborted) return null;
    const chatMessages = messages.filter((m): m is ChatMessage => m.messageType === 'chat' && !!(m as ChatMessage).text);
    if (chatMessages.length === 0) return null;

    const formatted = chatMessages
        .map(m => {
            const cleanText = sanitizeToolSyntax(sanitizeThinkingSyntax(m.text), m.toolExecutionResults, true);
            return cleanText ? `${m.character.name}: ${cleanText}` : null;
        })
        .filter(Boolean)
        .join('\n\n');

    if (!formatted) return null;

    const stops = resolveEffectiveStopTokens(profile?.interactionDataSummarizationStopPattern);
    const prompt = `${COMPRESS_CHUNK_PROMPT}\n\nConversation chunk:\n${formatted}\n\nCompressed paragraph:`;

    const requestBody = buildGenericCompletionBody(prompt, maxTokens, tokenSampler, stops);
    const text = await runSummarizationCompletion(requestBody, signal);
    return text || null;
}

export async function generateLocationVisitSummary(
    interactionData: InteractionData,
    character: Character,
    promptBlocks: PromptBlock[],
    modelId: string,
    locationId: string,
    nextLocationId: string | undefined,
    startIdx: number,
    endIdx: number,
    maxTokens = 512,
    timelineId?: number,
    signal?: AbortSignal,
): Promise<string | null> {
    if (signal?.aborted || !isSessionStillActive(interactionData.id)) return null;

    const history = getGlobalMessageHistory(interactionData);
    if (startIdx < 0 || endIdx >= history.length || startIdx > endIdx) return null;

    const resolvedTimelineId = normalizeTimelineId(timelineId);

    const participants = interactionData.participants;
    const participantTag = getParticipantTag(character, participants, resolvedTimelineId);
    const filteredMessages = getFilteredTextMessages(interactionData, character.id, promptBlocks, resolvedTimelineId);
    const knownCharacterNames = detectName(character, filteredMessages);

    const activeModel = getLanguageModelEngine().getContext();
    const delimiters = deriveDelimiters(activeModel?.chatTemplate ? getModelTemplate(activeModel.chatTemplate) : undefined);

    const scopedMessages: string[] = [];
    for (let i = startIdx; i <= endIdx; i++) {
        const msg = history[i];
        if (msg.messageType !== 'chat') continue;
        const chatMsg = msg as ChatMessage;
        if (!chatMsg.text) continue;
        const tag = getParticipantTag(chatMsg.character, participants, chatMsg.timelineId);
        const rawText = chatMsg.modelTextSummaries?.[modelId] || chatMsg.text;
        const cleanText = sanitizeToolSyntax(sanitizeThinkingSyntax(rawText), chatMsg.toolExecutionResults, true);
        if (!cleanText) continue;
        scopedMessages.push(`${delimiters.turnStart(`${tag} (${chatMsg.character.name})`)}${cleanText}${delimiters.turnEnd}`);
    }

    if (scopedMessages.length === 0) return null;

    const locs = interactionData.locations;
    const locationName = locs.find(l => l.id === locationId)?.name || 'an unknown location';
    const nextLocationName = nextLocationId ? locs.find(l => l.id === nextLocationId)?.name : undefined;
    const currentLocationId = getCurrentLocationId(interactionData, character, resolvedTimelineId);
    const ctx = buildMemoryContext({
        interactionData, character, promptBlocks, modelId, delimiters,
        localHistory: getPerspectiveMessageHistory(interactionData, character, ['chat', 'whisper', 'tool'], undefined, resolvedTimelineId),
        timelineId: resolvedTimelineId,
        knownNames: knownCharacterNames,
        coLocatedProtagonists: getCoLocatedProtagonists(interactionData, character, resolvedTimelineId),
        coLocatedParticipants: getCoLocatedParticipants(interactionData, character, resolvedTimelineId),
        currentLocationId,
        currentLocation: locs.find(l => l.id === currentLocationId),
        characterSuppressions: findLatestMessageFromInteractionData(interactionData, character, undefined, resolvedTimelineId)?.message?.characterSuppressions,
    });

    const systemPrompt = character.systemPrompt ? `${delimiters.blockStart('system')}System Prompt: ${resolveInnerText(character.systemPrompt, ctx, delimiters)}${delimiters.blockEnd}` : '';
    const thinkPrompt = character.thinkPrompt ? `${delimiters.blockStart('system')}Think Prompt: ${resolveInnerText(character.thinkPrompt, ctx, delimiters)}${delimiters.blockEnd}` : '';
    const scopedHistoryBlock = `${delimiters.blockStart('system')}Events at ${locationName}:\n${scopedMessages.join('\n')}${delimiters.blockEnd}`;

    let recentExpression = 'neutral';
    for (let i = endIdx; i >= 0; i--) {
        const msg = history[i];
        if (
            msg.character.id === character.id &&
            normalizeTimelineId(msg.timelineId) === resolvedTimelineId &&
            msg.characterExpression
        ) {
            recentExpression = msg.characterExpression;
            break;
        }
    }

    const memoryPromptTemplate = character.memoryPrompts?.[recentExpression] || character.memoryPrompts?.['neutral'];
    const systemDefaultPerspective = nextLocationName 
        ? `I am ${participantTag}. I am reflecting on what happened at ${locationName} before I moved to ${nextLocationName}. ${LOCATION_VISIT_MEMORY_PROMPT} I will never use 'Character #' or 'Character # (Name)' unless I require it.`
        : `I am ${participantTag}. ${LOCATION_VISIT_MEMORY_PROMPT} I will never use 'Character #' or 'Character # (Name)' unless I require it.`;

    const finalMemoryInstruction = memoryPromptTemplate ? resolveInnerText(memoryPromptTemplate, ctx, delimiters) : systemDefaultPerspective;
    const perspectiveInstruction = `${delimiters.blockStart('system')}${finalMemoryInstruction}${delimiters.blockEnd}`;

    const prompt = [systemPrompt, thinkPrompt, scopedHistoryBlock, perspectiveInstruction].filter(Boolean).join('\n\n');
    const stops = resolveEffectiveStopTokens(interactionData.profile?.characterStopPattern);

    const requestBody = buildGenericCompletionBody(prompt, maxTokens, interactionData.profile?.characterLanguageModelTokenSampler || character.languageModelTokenSampler, stops);
    const text = await runSummarizationCompletion(requestBody, signal);
    return text || null;
}

export async function generatePeriodicCompression(
    interactionData: InteractionData,
    character: Character,
    promptBlocks: PromptBlock[],
    interval: number,
    chunkSize: number,
    maxTokens = 512,
    timelineId?: number,
    signal?: AbortSignal,
): Promise<Context[]> {
    if (signal?.aborted || !isSessionStillActive(interactionData.id)) return [];

    const history = getPerspectiveMessageHistory(
        interactionData,
        character,
        characterExternalTextMessageTypes,
        undefined,
        timelineId,
    );
    const existingContexts = interactionData.contexts || [];
    const profile = interactionData.profile;

    const compressedRanges = new Set<string>();
    for (const context of existingContexts) {
        if (context.isAutoGenerated && context.description) {
            const match = context.description.match(/msgs:(\d+)-(\d+)/);
            if (match) compressedRanges.add(`${match[1]}-${match[2]}`);
        }
    }

    const chatMessages = history.filter((m): m is ChatMessage => m.messageType === 'chat');
    const filterFlags = getUniversalMessageFilterFlags(chatMessages, promptBlocks, interactionData.contexts || [], interactionData.locations || []);
    const visibleChatMessages = chatMessages.filter((_, i) => !filterFlags[i]);

    const newContexts: Context[] = [];
    const compressibleEnd = Math.max(0, visibleChatMessages.length - interval);

    for (let startIdx = 0; startIdx < compressibleEnd; startIdx += chunkSize) {
        if (signal?.aborted || !isSessionStillActive(interactionData.id)) break;
        const endIdx = Math.min(startIdx + chunkSize, compressibleEnd);
        const rangeKey = `${startIdx}-${endIdx}`;
        if (compressedRanges.has(rangeKey)) continue;

        const chunk = visibleChatMessages.slice(startIdx, endIdx);
        if (chunk.length === 0) continue;
        const compressed = await compressChunk(chunk, maxTokens, profile?.interactionDataSummarizationTokenSampler, profile, signal);
        if (!compressed) continue;

        newContexts.push(createAutoSummaryContext(`[Auto-Summary] Messages ${startIdx + 1}–${endIdx + 1}`, `msgs:${rangeKey}`, compressed, 0, maxTokens));
    }
    return newContexts;
}

export async function generateRecursiveSummary(
    interactionData: InteractionData,
    character: Character,
    promptBlocks: PromptBlock[],
    chunkSize: number,
    maxDepth: number,
    maxTokens = 1024,
    timelineId?: number,
    signal?: AbortSignal,
): Promise<Context[]> {
    if (signal?.aborted || !isSessionStillActive(interactionData.id)) return [];

    const textMessages = getPerspectiveMessageHistory(
        interactionData,
        character,
        characterExternalTextMessageTypes,
        undefined,
        timelineId,
    ) as TextMessage[];
    const existingContexts = interactionData.contexts || [];
    const profile = interactionData.profile;
    const filterFlags = getUniversalMessageFilterFlags(textMessages, promptBlocks, interactionData.contexts || [], interactionData.locations || []);
    const visibleMessages = textMessages.filter((_, i) => !filterFlags[i]);

    const fullRangeKey = `recursive-global:0-${visibleMessages.length}`;
    if (existingContexts.some(c => c.isAutoGenerated && c.description === fullRangeKey)) return [];

    const newContexts: Context[] = [];
    const layer0Summaries: string[] = [];

    for (let startIdx = 0; startIdx < visibleMessages.length; startIdx += chunkSize) {
        if (signal?.aborted || !isSessionStillActive(interactionData.id)) return [];
        const endIdx = Math.min(startIdx + chunkSize, visibleMessages.length);
        const chunk = visibleMessages.slice(startIdx, endIdx);
        if (chunk.length === 0) continue;
        const compressed = await compressChunk(chunk, maxTokens, profile?.interactionDataSummarizationTokenSampler, profile, signal);
        if (!compressed) continue;
        layer0Summaries.push(compressed);
        newContexts.push(createAutoSummaryContext(`[Recursive L0] Messages ${startIdx + 1}–${endIdx}`, `recursive-l0:${startIdx}-${endIdx}`, compressed, 2, maxTokens));
    }

    if (layer0Summaries.length === 0) return newContexts;

    let currentLayer = layer0Summaries;
    let depth = 0;

    while (depth < maxDepth && currentLayer.length > 1) {
        if (signal?.aborted || !isSessionStillActive(interactionData.id)) return [];
        depth++;
        const nextLayer: string[] = [];
        for (let i = 0; i < currentLayer.length; i += 2) {
            if (signal?.aborted || !isSessionStillActive(interactionData.id)) return [];
            const batch = currentLayer.slice(i, Math.min(i + 2, currentLayer.length));
            const stops = resolveEffectiveStopTokens(profile?.interactionDataSummarizationStopPattern);
            const prompt = `${RECURSIVE_MERGE_PROMPT}\n\nSegments to merge:\n${batch.map((s, idx) => `Segment ${idx + 1}: ${s}`).join('\n\n')}\n\nMerged paragraph:`;
            const req = buildGenericCompletionBody(prompt, maxTokens, profile?.interactionDataSummarizationTokenSampler, stops);
            const merged = await runSummarizationCompletion(req, signal);
            if (merged) {
                nextLayer.push(merged);
                newContexts.push(createAutoSummaryContext(`[Recursive L${depth}] Merged segment ${Math.floor(i / 2) + 1}`, `recursive-l${depth}:segment-${Math.floor(i / 2)}`, merged, 2 + depth, maxTokens));
            }
        }
        currentLayer = nextLayer;
    }

    // A cancel during the last merge leaves a layer incomplete; don't save it as the full summary.
    if (signal?.aborted) return [];

    if (currentLayer.length >= 1) {
        newContexts.push(createAutoSummaryContext("[Recursive Global] Full conversation summary", fullRangeKey, currentLayer[0], 0, maxTokens));
    }
    return newContexts;
}

export async function generateEntropyPruningSummaries(
    interactionData: InteractionData,
    character: Character,
    promptBlocks: PromptBlock[],
    modelId: string,
    maxTokens = 256,
    chunkSize = 3,
    threshold = 0.35,
    maxRawTokens = 2000,
    timelineId?: number,
    signal?: AbortSignal,
): Promise<Map<string, string>> {
    const results = new Map<string, string>();
    if (signal?.aborted || !isSessionStillActive(interactionData.id)) return results;

    const textMessages = getPerspectiveMessageHistory(
        interactionData,
        character,
        characterExternalTextMessageTypes,
        undefined,
        timelineId,
    ) as TextMessage[];
    const filterFlags = getUniversalMessageFilterFlags(textMessages, promptBlocks, interactionData.contexts || [], interactionData.locations || []);
    const visibleMessages = textMessages.filter((_, i) => !filterFlags[i]);

    const msgLocMap = new Map<string, string>();
    for (const [locId, msgs] of Object.entries(interactionData.interactionHistories || {})) {
        for (const msg of msgs) msgLocMap.set(msg.id, locId);
    }

    // Strip thinking content before calculating narrative entropy
    const candidates = visibleMessages.map(m => ({ 
        id: m.id, 
        text: sanitizeThinkingSyntax(m.text), 
        locationId: msgLocMap.get(m.id) 
    }));
    const cutoffIndex = await calculateEntropyPruningCutoff(candidates, chunkSize, threshold, maxRawTokens);

    const profile = interactionData.profile;
    for (let i = 0; i < cutoffIndex; i++) {
        if (signal?.aborted || !isSessionStillActive(interactionData.id)) break;
        const msg = visibleMessages[i];
        if ((msg as ChatMessage).modelTextSummaries?.[modelId] || !msg.text) continue;
        const summary = await generateMessageSummary(msg, maxTokens, profile?.interactionDataSummarizationTokenSampler, profile, signal);
        if (summary) results.set(msg.id, summary);
    }

    return results;
}

export function checkTriggerThreshold(
    interactionData: InteractionData,
    currentNumberOfTokens: number,
    languageModelContextLength: number
) {
    const activeSteps = [...(interactionData.profile?.summarizers || [])];
    return activeSteps.filter(step => {
        const threshold = step.triggerTokenThreshold ?? 0;
        const effective = threshold > 0 ? threshold : Math.floor(languageModelContextLength * 0.7);
        return currentNumberOfTokens >= effective;
    });
}