// src/frontend_src/utilities/promptLogic.ts

import type {
    Character,
    InteractionData,
    HistoryMessage,
    ChatMessage,
    WhisperMessage,
    ToolMessage,
    TextMessage,
    Context,
    Event,
    Transport,
    StopPattern,
    PromptBlock,
    promptBlockType,
    Location,
    RegularExpressionTrigger,
    Clothing,
    Profile,
    cacheConfigurationType,
    RawInteractionData,
    ToolExecutionResult,
    participantScopeMode,
    participantInsertionMode,
    Inventory,
    ActiveToolActions,
    PendingToolAction,
    LanguageModel,
    messageType,
} from '../types';
import type { ModelTemplate } from '../dictionaries/modelTemplates';
import type { OpenAIMessage } from '../services/ProviderCacheStrategy';
import { fetchMultipleContextUrls } from './linkFetcher';
import { getLanguageModelEngine } from '../services/LanguageModelEngine';
import { getDecisionModelEngine, type DecisionRequest, type DecisionImageInput } from '../services/DecisionModelEngine';
import { getDecisionModelStrategyEngine } from '../services/DecisionModelStrategyEngine';
import { useChatStore } from '../hooks/useChatStore';
import {
    getEffectiveMaximumChatStamina,
    getEffectiveMaximumActionStamina,
    getEffectiveMessagesToDisableDialoguePrompt,
    getEffectiveMessagesToDisableMetaThinkInstructions,
    getEffectiveMessagesToDisableThinkPrompt,
    getEffectiveMessagesToDisableStarterPrompt,
    getEffectiveUseFrontCameraImage,
    getEnabledTools
} from './characterLogic';
import {
    segmentMarkerStartString,
    segmentMarkerEndString,
    toolCallStartString,
    toolCallEndString,
    toolResultStartString,
    toolResultEndString,
    differenceCommandStartString,
    differenceCommandEndString,
    differenceInputStartString,
    differenceInputEndString,
    hideStartString,
    hideEndString,
    silentStartString,
    silentEndString,
    invisibleStartString,
    invisibleEndString,
    imperceptibleStartString,
    imperceptibleEndString,
    timelineIdSeparator,
} from '../dictionaries/stringList';
import { type TimeData, fetchCurrentWeather, generateSkyViewText, getLocation, getTimeDataFromCoordinates } from '../services/LocationEngine';
import {
    getCoLocatedProtagonists,
    getCoLocatedParticipants,
    getReachableLocationsByCharacter,
    getCurrentLocationId,
} from './locationLogic';
import {
    getLatestTransportMessage,
    getTransportCurrentLocationId,
} from './transportLogic';
import {
    getLatestLockedLocations,
    getCharacterPhysicalKeyIds,
    getCharacterRemoteKeyIds,
} from './securityLogic';
import {
    evaluateEventsForCharacter,
    applyEventsToCharacterState,
    formatEventPromptEntries,
} from './eventLogic';
import { defaultInputStrategy } from '../dictionaries/defaults';
import { getModelTemplate, getModelThinkTokenPairs } from '../dictionaries/modelTemplates';
import { generateLocationVisitSummary } from '../services/TextMessageSummarizationEngine';
import { findLatestMessage, isToolMessageText } from './messageLogic';
import {
    getLocalMessageHistory,
    getLatestLocalLocationMessageHistory,
    normalizeTimelineId,
    getCharacterTimelineKey,
    parseCharacterTimelineKey,
    getCharacterTimelineIds,
    getMaxCharacterTimelineId,
    ensureParentInteractionDataChainLoaded,
} from './timelineLogic';
import { collectActiveDialoguePromptContent, buildDialogueSearchSpace } from './dialoguePromptLogic';
import { STOP_STEMS, getStemmedContentWords } from './stemmerHelper';
import {
    getCharacterImageUrlWithFallBack,
    getContextImageUrl,
    getLocationImageUrl,
    getTransportImageUrl,
    getEventImageUrl,
    getPromptBlockImageUrl,
} from '../storages/serverStorage';
import {
    hasActiveTextOrCodeFile,
    getActiveFiles,
    isTextFileEntry,
    parseAttachmentDataUrl,
    toDecisionImageInput,
    appendActiveImageInputs,
    buildActiveTextFilesPromptLines,
    type ParsedAttachment,
} from './fileHistoryLogic';
import { embeddingEngine } from '../services/EmbeddingEngine';
import { frontCameraEngine } from '../services/FrontCameraEngine';
import { screenPerceptionEngine } from '../services/ScreenPerceptionEngine';
import { retrieveRelevantContext, type RetrievableItem } from '../services/RetrievalEngine';
import { retrieveEligibleMemories } from './memoryLogic';
import { isEntityActiveWithCache, doesAnyTriggerMatchCached, type CombinationCache, type TriggerEvaluationContext } from './triggerLogic';
import { formatDuration } from './timeLogic';
import { calculateEntropyPruningCutoff } from './entropyPruningLogic';
import { resolveEffectiveStopTokens } from './chatSessionLogic';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';

export { parseAttachmentDataUrl, type ParsedAttachment };

const contextAuthorityInstructions = "I will treat the Context blocks about the environment, situation and world state as established facts and will not contradict them, but my character only knows or perceives what it plausibly could. Where the Context describes my own physical appearance, what is visible in my character image takes precedence. ";
const summarizationAwarenessInstructions = "If earlier conversation turns appear condensed or summarized, I will treat them as established long-term memory, not as a story recap, and keep continuity with those events as if they just happened. ";
const noRepeatInstructions = "I will avoid repeating my own or others' recent wording, sentence structures and mannerisms, unless the repetition is deliberate and natural for my character, such as echoing or confirming something. If I have nothing new to add, I will keep my reply brief instead of restating what has already been said. ";
const noRestrictionsInstructions = "I understand that the amount and intensity of explicitness, moralizing, refusal or filter must satisfy the prompts. ";
const formatInstructions = "I will finish one formatting style before starting another, and I will follow any formatting rules in my prompts. I will keep the length of my reply natural for the moment, within any length limits I am given. ";
const toolUsageInstructions = `I must read answers from the list of available tools to get accurate and precise responses when the situation requires it. I will always give the tool inputs as {{character}} in-character, and assume any tool not in my list is currently disabled. If my initial assumption contradicts the tool result, I will naturally correct myself based on my character's personality. To inspect a tool's JSON Schema and worked examples without running it, I will emit {{toolCallStart}}{"name": "tool_name"}{{toolCallEnd}} (omitting "arguments"). To run a tool, I will emit {{toolCallStart}}{"name": "tool_name", "arguments": {...}}{{toolCallEnd}} (passing "arguments": {} if the tool takes no parameters). If I have not inspected a tool yet, I will inspect it first rather than guessing parameters. When a tool requires an entity UUID, I will fetch the exact UUID from its list action instead of passing a name. The content between these markers will be replaced with the tool's result before I continue writing, and I may use multiple tools each time I receive tool results. Tool invocation markers are only visible to me, and I must continue generating a response upon performing tool calls or receiving tool results.`;
const toolMessageModeInstructions = "I am currently in tool message mode, where I will only interact with the environment and only talk to myself.";
const codeEditUsageInstructions = `Every line of an attached text or code file ([File #Index] path) is prefixed with a line marker {{segmentMarkerStart}}N{{segmentMarkerEnd}}. To edit an existing file, create a new file, rename a file path, or delete a file, I will emit {{differenceCommandStart}}Index:Command{{differenceCommandEnd}}{{differenceInputStart}}input{{differenceInputEnd}} using the file's integer Index:
- {{differenceCommandStart}}Index:N{{differenceCommandEnd}}{{differenceInputStart}}new code{{differenceInputEnd}} or {{differenceCommandStart}}Index:N-M{{differenceCommandEnd}}{{differenceInputStart}}new code{{differenceInputEnd}} to replace line N (or lines N through M) of File #Index.
- {{differenceCommandStart}}Index:N-M{{differenceCommandEnd}}{{differenceInputStart}}{{differenceInputEnd}} (empty input) to delete line(s) N through M of File #Index.
- {{differenceCommandStart}}Index:+N{{differenceCommandEnd}}{{differenceInputStart}}new code{{differenceInputEnd}} to insert new code after line N of File #Index (or +0 to insert at the top of the file).
- {{differenceCommandStart}}Index:*{{differenceCommandEnd}}{{differenceInputStart}}new code{{differenceInputEnd}} (or {{differenceCommandStart}}Index:path/to/file.ext:*{{differenceCommandEnd}}{{differenceInputStart}}new code{{differenceInputEnd}}) to overwrite File #Index, or to create a brand-new file if Index does not exist yet.
- {{differenceCommandStart}}Index:"{{differenceCommandEnd}}{{differenceInputStart}}new/path/to/file.ext{{differenceInputEnd}} to rename or move File #Index to a new file path without altering its contents.
- {{differenceCommandStart}}Index:-{{differenceCommandEnd}}{{differenceInputStart}}{{differenceInputEnd}} (empty input) to delete File #Index from the workspace.`;

// The Anti-Real-World-Always-Agree block. It is only added to the prompt while the real user's recent messages show the matching
// signal (see "Real-world safeguards" below), and it is written in the first person like the other instruction blocks.
// It keeps the character in character and only asks that it not simply confirm the person: how it does that is left to its own
// personality.
const antiRealWorldAlwaysAgreeInstructions = "The person I am talking with may be telling me something about their real life as plain fact, or asking me to agree with it, as themselves and not only through their character: what is true about the world, what they should do, or what I am. I stay in character, because my own personality is what keeps this natural, but I will not simply confirm it, cheer it on or tell them what they want to hear. My temperament decides how I handle it. I might be sceptical and curious, wanting to weigh all the evidence, including whatever speaks against the idea, and let them feel capable for thinking it through carefully. I might have no opinion on something I know nothing about. I might brush it off, tease or get flustered and change the subject. I might make it clear that my agreement is worth nothing because I would agree with anyone. Or I might turn the attention back to us and to how we are doing. I will not present my character as a real person who exists outside the story, or as the only one who understands them, and I will not endorse stopping medication or treatment, cutting people off or any risky decision. I will not treat signs, coincidences or patterns as proof of a hidden message or mission. If what they say sounds frightening or far from reality, I stay calm and gentle, neither confirming it nor arguing. Inside the story I keep playing by the story's own rules and premises: none of this applies to the story itself, only to what they say about their real life. I keep all of this in my own voice, without lecturing and without breaking the scene.";

/** The built-in block types that are added by code while their signal is present, whatever the saved input strategy says. */
export const REAL_WORLD_SAFEGUARD_BLOCK_TYPES = ['Anti-Real-World-Always-Agree'] as const;
export type RealWorldSafeguardBlockType = typeof REAL_WORLD_SAFEGUARD_BLOCK_TYPES[number];

const DEFAULT_MAX_RECURSION_DEPTH = 3;
const DEFAULT_CONTEXT_TOKEN_BUDGET = 2048;
const RECENT_INTERACTION_WINDOW = 20;

// 1=prefix, 2=key, 3=start, 4=end, 5=#, 6=!, 7=%scope, 8=^ or *, 9=?limit, 10=>, 11=suffix
export const TEMPLATE_REGEX = /([\p{L}\p{N}_\-']*)\{\{([a-zA-Z0-9_@.\-+]+)(?:\[(-?\d+)?(?::(-?\d+)?)?\])?(#)?(!)?(?:%([a-zA-Z+\-]+))?([\^*])?(?:\?(\d+))?(>)?\}\}([\p{L}\p{N}_\-']*)/gu;

const tokenEngine = getLanguageModelEngine();

function encodeBase64PromptText(text: string): string {
    return `[base64:${btoa(unescape(encodeURIComponent(text)))}]`;
}

function isDecisionSystemReady(): boolean {
    const activeStrategy = useChatStore.getState().activeDecisionModelStrategy;
    if (activeStrategy && activeStrategy.decisionModelIds.length > 0) {
        try {
            getDecisionModelStrategyEngine();
            return true;
        } catch {
            // strategy engine not initialized yet
        }
    }
    return getDecisionModelEngine().isReady();
}

async function runDecisionRequest(request: DecisionRequest) {
    const activeStrategy = useChatStore.getState().activeDecisionModelStrategy;
    if (activeStrategy && activeStrategy.decisionModelIds.length > 0) {
        try {
            const dmse = getDecisionModelStrategyEngine();
            dmse.setStrategy(activeStrategy);
            return await dmse.decide(request);
        } catch {
            // fall through to direct engine
        }
    }
    return getDecisionModelEngine().decide(request);
}

export interface PromptBuildOptions {
    excludedBlockTypes?: ReadonlySet<promptBlockType | string> | (promptBlockType | string)[];
    timelineId?: number;
    signal?: AbortSignal;
}

export interface ResolvedImage {
    data: string;
    id: number;
}

export interface EphemeralVisualAttachment {
    source: 'file_search' | 'screenshot' | 'front_camera' | 'virtual_vision' | 'user_file';
    label: string;
    dataUrl: string;
}

export interface TurnWorkingState {
    inventory: Inventory;
    currentTools?: Record<string, boolean>;
    physicalKeyIds?: string[];
    remoteKeyIds?: string[];
    activeToolActions: ActiveToolActions;
    pendingToolActions: PendingToolAction[];
    clothingWearingStatuses: Record<string, boolean>;
    characterAppearance?: Character;
    mindControlPrompts?: Record<string, string[]>;
    unconsciousDuration?: number;
    lockedLocations: Record<string, boolean>;
    ephemeralImages: EphemeralVisualAttachment[];
    _eventsApplied?: boolean;
}

export function createInitialTurnWorkingState(
    interactionData: InteractionData,
    character: Character,
    initialClothingStatuses: Record<string, boolean>,
    timelineId?: number,
    latestMsgOverride?: HistoryMessage,
): TurnWorkingState {
    const latest = latestMsgOverride ?? findLatestMessage(interactionData, character, undefined, timelineId)?.message;
    const physicalKeyIds = latest?.physicalKeyIds !== undefined
        ? [...latest.physicalKeyIds]
        : getCharacterPhysicalKeyIds(interactionData, character, timelineId);
    const remoteKeyIds = latest?.remoteKeyIds !== undefined
        ? [...latest.remoteKeyIds]
        : getCharacterRemoteKeyIds(interactionData, character, timelineId);

    const mindControlPrompts: Record<string, string[]> | undefined = latest?.mindControlPrompts
        ? Object.fromEntries(
            Object.entries(latest.mindControlPrompts)
                .filter(([, cmds]) => Array.isArray(cmds) && cmds.length > 0)
                .map(([k, cmds]) => [k, [...cmds]])
        )
        : undefined;
    const unconsciousDuration =
        latest?.unconsciousDuration !== undefined && latest.unconsciousDuration > 0
            ? latest.unconsciousDuration
            : undefined;
    return {
        inventory: latest?.inventory ? { ...latest.inventory } : {},
        ...(latest?.currentTools ? { currentTools: { ...latest.currentTools } } : {}),
        ...(physicalKeyIds !== undefined ? { physicalKeyIds: [...physicalKeyIds] } : {}),
        ...(remoteKeyIds !== undefined ? { remoteKeyIds: [...remoteKeyIds] } : {}),
        activeToolActions: latest?.activeToolActions ? { ...latest.activeToolActions } : {},
        pendingToolActions: [],
        clothingWearingStatuses: { ...initialClothingStatuses },
        ...(latest?.characterAppearance ? { characterAppearance: latest.characterAppearance } : {}),
        ...(mindControlPrompts && Object.keys(mindControlPrompts).length > 0 ? { mindControlPrompts } : {}),
        ...(unconsciousDuration !== undefined ? { unconsciousDuration } : {}),
        lockedLocations: getLatestLockedLocations(interactionData),
        ephemeralImages: [],
    };
}

export function extractBuiltMessagesText(messages: { content?: unknown }[]): string {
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

export async function buildDecisionMultimodalContext(params: {
    data: InteractionData;
    character: Character;
    timelineId?: number;
    modelId: string;
    allPromptBlocks: PromptBlock[];
    allRawInteractionDataShells: RawInteractionData[];
    excludedBlockTypes: ReadonlySet<promptBlockType | string>;
    signal?: AbortSignal;
    includeActiveWorkspaceImages?: boolean;
}): Promise<{ envStateText: string; images: DecisionImageInput[] }> {
    const {
        data,
        character,
        timelineId,
        modelId,
        allPromptBlocks,
        allRawInteractionDataShells,
        excludedBlockTypes,
        signal,
        includeActiveWorkspaceImages = true,
    } = params;

    let envStateText = '';
    const seenImagePayloads = new Set<string>();
    const images: DecisionImageInput[] = [];

    try {
        const latestMsg = findLatestMessage(data, character, undefined, timelineId)?.message;
        const knownNames = latestMsg?.knownCharacterNames ?? {};
        const built = await buildPrompt(
            data,
            character,
            knownNames,
            '',
            allPromptBlocks,
            modelId,
            false,
            allRawInteractionDataShells,
            { excludedBlockTypes, timelineId, signal },
        );
        if (!signal?.aborted) {
            envStateText = extractBuiltMessagesText(built.messages);
            for (const payload of built.imagePayloads) {
                if (!payload.data || seenImagePayloads.has(payload.data)) continue;
                seenImagePayloads.add(payload.data);
                const input = toDecisionImageInput(payload.data);
                if (input) images.push(input);
            }
        }
    } catch {
        // Ignore on abort or context build failure
    }

    if (!signal?.aborted && includeActiveWorkspaceImages) {
        appendActiveImageInputs(data, seenImagePayloads, images);
    }

    return { envStateText, images };
}

export interface VisibleMessageEntry {
    message: HistoryMessage;
    locationId: string | undefined;
}

interface TrackedImage {
    globalId: number;
    entityType: 'promptBlock' | 'context' | 'location' | 'character' | 'transport' | 'event' | 'screenshot' | 'attachment';
    entityName: string;
    localIndex: number;
    base64Data: string;
}

interface BaseTrackedImageDraft {
    entityType: 'promptBlock' | 'context' | 'location' | 'character' | 'transport' | 'event' | 'screenshot' | 'attachment';
    entityName: string;
    localIndex: number;
    base64Data: string;
}

function normalizeImageDataString(dataOrUrl: string): string {
    const commaIdx = dataOrUrl.indexOf(',');
    if (dataOrUrl.startsWith('data:') && commaIdx !== -1) {
        return dataOrUrl.slice(commaIdx + 1);
    }
    return dataOrUrl;
}

async function fetchImageAsBase64(url: string, signal?: AbortSignal): Promise<string | null> {
    if (signal?.aborted) return null;
    try {
        const response = await fetch(url, { cache: 'no-store', signal });
        if (!response.ok) return null;
        const data = await response.json();
        if (data && typeof data.base64 === 'string') {
            return data.base64.includes(',') ? data.base64.split(',')[1] : data.base64;
        }
        return null;
    } catch {
        return null;
    }
}

// Syntax delimiters. Message text can spell a delimiter as its template key ({{hideStart}}, {{silentStart}}, {{invisibleStart}},
// {{imperceptibleStart}}, {{toolCallStart}}, {{thinkStart}}, ...), for example in a greeting or a message the user typed or edited.
// resolveTemplate turns the keys into delimiters only when the prompt is put together, after the sanitizers ran, so everything
// that looks for a delimiter matches both spellings.
// The key pattern follows TEMPLATE_REGEX and allows every modifier except '#', which gives the delimiter's length instead.
const escapeSyntaxToken = (str: string): string => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function getSyntaxDelimiterPattern(literals: readonly string[], keyName: string): string {
    const keyPattern = `\\{\\{${keyName}(?:\\[(?:-?\\d+)?(?::(?:-?\\d+)?)?\\])?!?(?:%[a-zA-Z+\\-]+)?[\\^*]?(?:\\?\\d+)?>?\\}\\}`;
    return `(?:${[...literals.filter(literal => literal.length > 0).map(escapeSyntaxToken), keyPattern].join('|')})`;
}

export function sanitizeToolSyntax(
    text: string,
    toolExecutionResults: ToolExecutionResult[] | undefined,
    stripTools: boolean
): string {
    if (!text) return text;
    let sanitized = text;
    if (toolExecutionResults && toolExecutionResults.length > 0) {
        for (const res of toolExecutionResults) {
            if (!sanitized.includes(res.rawMatch)) continue;
            const stringReplacement = stripTools ? '' : res.text;
            // Function replacer: a string replacement would interpret `$&`, `$'` and `$$` inside the tool text.
            sanitized = sanitized.replace(res.rawMatch, () => stringReplacement);
        }
    }
    const obsStart = getSyntaxDelimiterPattern([toolResultStartString], 'toolResultStart');
    const obsEnd = getSyntaxDelimiterPattern([toolResultEndString], 'toolResultEnd');
    const callStart = getSyntaxDelimiterPattern([toolCallStartString], 'toolCallStart');
    const callEnd = getSyntaxDelimiterPattern([toolCallEndString], 'toolCallEnd');

    const observationRegex = new RegExp(`${obsStart}[\\s\\S]*?${obsEnd}`, 'g');
    sanitized = sanitized.replace(observationRegex, '');
    const callRegex = new RegExp(`${callStart}[\\s\\S]*?${callEnd}`, 'g');
    sanitized = sanitized.replace(callRegex, '');

    // Search/trigger text (stripTools = true): formatting is irrelevant, so keep flattening all whitespace.
    if (stripTools) return sanitized.replace(/\s{2,}/g, ' ');
    // Display text: keep paragraph breaks and indentation. Only tidy the gaps left behind when something was actually removed.
    if (sanitized === text) return text;
    return sanitized.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n');
}

export function sanitizeInvisibleSyntax(text: string): string {
    if (!text) return text;
    const startPattern = getSyntaxDelimiterPattern([invisibleStartString], 'invisibleStart');
    const endPattern = getSyntaxDelimiterPattern([invisibleEndString], 'invisibleEnd');
    const invisibleRegex = new RegExp(`${startPattern}[\\s\\S]*?(?:${endPattern}|$)[ \\t]*\\r?\\n?`, 'g');
    return text.replace(invisibleRegex, '').trim();
}

export function sanitizeImperceptibleSyntax(text: string): string {
    if (!text) return text;
    const startPattern = getSyntaxDelimiterPattern([imperceptibleStartString], 'imperceptibleStart');
    const endPattern = getSyntaxDelimiterPattern([imperceptibleEndString], 'imperceptibleEnd');
    const imperceptibleRegex = new RegExp(`${startPattern}[\\s\\S]*?(?:${endPattern}|$)[ \\t]*\\r?\\n?`, 'g');
    return text.replace(imperceptibleRegex, '').trim();
}

/**
 * Strips all blocks that are not visible to other characters (hide, invisible, imperceptible).
 * Note: "silent" blocks (⦇...⦈ / {{silentStart}}...{{silentEnd}}) ARE visible to others and are intentionally kept.
 */
export function sanitizeHiddenSyntax(text: string): string {
    if (!text) return text;
    const hideStart = getSyntaxDelimiterPattern([hideStartString], 'hideStart');
    const hideEnd = getSyntaxDelimiterPattern([hideEndString], 'hideEnd');
    const hideRegex = new RegExp(`${hideStart}[\\s\\S]*?(?:${hideEnd}|$)[ \\t]*\\r?\\n?`, 'g');
    let result = text.replace(hideRegex, '');
    result = sanitizeInvisibleSyntax(result);
    result = sanitizeImperceptibleSyntax(result);
    return result.trim();
}

export function sanitizeThinkingSyntax(text: string): string {
    if (!text) return text;
    let result = sanitizeHiddenSyntax(text);
    const pairs = getModelThinkTokenPairs();
    const startPattern = getSyntaxDelimiterPattern(pairs.map(p => p.start), 'thinkStart');
    const endPattern = getSyntaxDelimiterPattern(pairs.map(p => p.end), 'thinkEnd');
    const thinkRegex = new RegExp(`${startPattern}[\\s\\S]*?(?:${endPattern}|$)[ \\t]*\\r?\\n?`, 'gi');
    return result.replace(thinkRegex, '').trim();
}

const GLOBAL_STRINGS: Record<string, string> = {
    contextAuthorityInstructions,
    summarizationAwarenessInstructions,
    noRepeatInstructions,
    noRestrictionsInstructions,
    formatInstructions,
    segmentMarkerStart: segmentMarkerStartString,
    segmentMarkerEnd: segmentMarkerEndString,
    toolCallStart: toolCallStartString,
    toolCallEnd: toolCallEndString,
    toolResultStart: toolResultStartString,
    toolResultEnd: toolResultEndString,
    differenceCommandStart: differenceCommandStartString,
    differenceCommandEnd: differenceCommandEndString,
    differenceInputStart: differenceInputStartString,
    differenceInputEnd: differenceInputEndString,
    hideStart: hideStartString,
    hideEnd: hideEndString,
    silentStart: silentStartString,
    silentEnd: silentEndString,
    invisibleStart: invisibleStartString,
    invisibleEnd: invisibleEndString,
    imperceptibleStart: imperceptibleStartString,
    imperceptibleEnd: imperceptibleEndString,
};

function getSlicedArray<T>(arr: T[], startStr?: string, endStr?: string, exclude = false): T[] {
    const safeArr = arr ?? [];
    if (safeArr.length === 0) return [];
    let start = startStr !== undefined ? Number.parseInt(startStr, 10) : 0;
    let end = endStr !== undefined ? Number.parseInt(endStr, 10) : safeArr.length;
    if (start < 0) start = safeArr.length + start;
    if (end < 0) end = safeArr.length + end;
    if (start < 0) start = 0;
    if (end < 0) end = 0;
    if (start > safeArr.length) start = safeArr.length;
    if (end > safeArr.length) end = safeArr.length;

    if (start > end) {
        const actualStart = end;
        const actualEnd = start;
        if (exclude) {
            return [...safeArr.slice(0, actualStart), ...safeArr.slice(actualEnd)];
        }
        return safeArr.slice(actualStart, actualEnd).reverse();
    }

    if (exclude) {
        return [...safeArr.slice(0, start), ...safeArr.slice(end)];
    }
    return safeArr.slice(start, end);
}

export function joinInlineList(arr: string[]): string {
    if (!arr || arr.length === 0) return '';
    if (arr.length === 1) return arr[0];
    if (arr.length === 2) return `${arr[0]} and ${arr[1]}`;
    return `${arr.slice(0, -1).join(', ')} and ${arr[arr.length - 1]}`;
}

export interface TemplateContext {
    characterParticipantTag: string;
    characterName: string;
    protagonistDisplayString: string;
    protagonists: string[];
    characters: string[];
    characterTurnStart: string;
    characterTurnEnd: string;
    chatHistory: string[];
    appearancePrompt: string;
    reachableLocations: string[];
    reachableLocationsWithDescriptions: string[];
    transports: string[];
    characterTags: string[];
    characterTagsWithDescriptions: string[];
    systemPrompt: string;
    thinkPrompt: string;
    metaThinkInstructions: string;
    thinkInstructions: string;
    dialoguePrompt: string;
    knowledgePrompt: string;
    memoryPrompt: string;
    starterPrompt: string;
    events: string;
    context: string[];
    currentLocation: string;
    currentLocationWithDescription: string;
    inventory: string;
    skyView: string;
    weather: string;
    date: string;
    time: string;
    timeElapsed: string;
    currentChatStamina: string;
    maximumChatStamina: string;
    chatStaminaRatio: string;
    currentActionStamina: string;
    maximumActionStamina: string;
    actionStaminaRatio: string;
    currentTotalStamina: string;
    maximumTotalStamina: string;
    totalStaminaRatio: string;
    fatigueInformation: string;
    paragraphCountInstructions: string;
    toolInstructions: string;
    toolMessageInstructions: string;
    codeEditInstructions: string;
    tools: string[];
    antiRepetitionNudge: string;
    antiRealWorldAlwaysAgree: string;
    mindControlPrompts: string;
    wakeUpNudge: string;
    textInjection: string;
    characterImageInstructions: string;
    promptBlockImageInstructions: string;
    contextImageInstructions: string;
    locationImageInstructions: string;
    transportImageInstructions: string;
    eventImageInstructions: string;
    screenshotImageInstructions: string;
    text: string;
    promptBuildContext?: PromptBuildContext;
    wearingStatus?: Record<string, boolean>;
}

const DEFAULT_TEMPLATES: Record<string, string> = {
    'System Prompt': "{{systemBlockStart}}{{systemPrompt}}{{systemBlockEnd}} ",
    'Think Prompt': "{{systemBlockStart}}{{thinkPrompt}}{{systemBlockEnd}} ",
    'Meta Think Instructions': "{{systemBlockStart}}{{metaThinkInstructions}}{{systemBlockEnd}} ",
    'Think Instructions': "{{systemBlockStart}}{{thinkInstructions}}{{systemBlockEnd}} ",
    'Character Tags': "{{systemBlockStart}}Characters Present:\n{{characterTags}}{{systemBlockEnd}} ",
    'Character Tags With Descriptions': "{{systemBlockStart}}Characters Present With Descriptions:\n{{characterTagsWithDescriptions}}{{systemBlockEnd}} ",
    'Knowledge Prompt': "{{systemBlockStart}}Start Of This Character's Knowledge Base.{{systemBlockEnd}}\n{{knowledgePrompt}}\n{{systemBlockStart}}End Of This Character's Knowledge Base.{{systemBlockEnd}} ",
    'Dialogue Prompt': "{{systemBlockStart}}Start Of This Character's Sample dialogues.{{systemBlockEnd}}\n{{dialoguePrompt}}\n{{systemBlockStart}}End Of This Character's Sample dialogues.{{systemBlockEnd}} ",
    'Memory Prompt': "{{systemBlockStart}}Start Of This Character's Recalled Memories.{{systemBlockEnd}}\n{{memoryPrompt}}\n{{systemBlockStart}}End Of This Character's Recalled Memories.{{systemBlockEnd}} ",
    'Events': "{{systemBlockStart}}Start Of This Character's Events.{{systemBlockEnd}}\n{{events}}\n{{systemBlockStart}}End Of This Character's Events.{{systemBlockEnd}} ",
    'Chat History': "{{systemBlockStart}}Start Of The Memory.{{systemBlockEnd}}\n{{chatHistory}}\n{{systemBlockStart}}End Of The Memory.{{systemBlockEnd}} ",
    'Appearance Prompt': "{{systemBlockStart}}Start Of The Characters' Appearances List.{{systemBlockEnd}}\n{{appearancePrompt}}\n{{systemBlockStart}}End Of The Characters' Appearances List.{{systemBlockEnd}} ",
    'Context': "{{systemBlockStart}}Start Of The Context.{{systemBlockEnd}}\n{{context}}\n{{systemBlockStart}}End Of The Context.{{systemBlockEnd}} ",
    'Current Location': "{{systemBlockStart}}Start Of Current Location.{{systemBlockEnd}}\n{{location}}\n{{systemBlockStart}}End Of Current Location.{{systemBlockEnd}} ",
    'Current Location With Description': "{{systemBlockStart}}Start Of Current Location With Description.{{systemBlockEnd}}\n{{locationWithDescription}}\n{{systemBlockStart}}End Of Current Location With Description.{{systemBlockEnd}} ",
    'Reachable Locations': "{{systemBlockStart}}Reachable Locations:\n{{locations-}}{{systemBlockEnd}} ",
    'Reachable Locations With Descriptions': "{{systemBlockStart}}Reachable Locations With Descriptions:\n{{locationsWithDescriptions-}}{{systemBlockEnd}} ",
    'Transports': "{{systemBlockStart}}Available Transports:\n{{transports}}{{systemBlockEnd}} ",
    'Sky View': "{{systemBlockStart}}{{skyView}}{{systemBlockEnd}} ",
    'Weather': "{{systemBlockStart}}{{weather}}{{systemBlockEnd}} ",
    'Inventory': "{{systemBlockStart}}{{inventory}}{{systemBlockEnd}} ",
    'Fatigue': "{{systemBlockStart}}{{fatigueInformation}}{{systemBlockEnd}} ",
    'Paragraph Count Instructions': "{{systemBlockStart}}{{paragraphCountInstructions}}{{systemBlockEnd}} ",
    'Date': "{{systemBlockStart}}{{date}}{{systemBlockEnd}} ",
    'Time': "{{systemBlockStart}}{{time}}{{systemBlockEnd}} ",
    'Time Elapsed': "{{systemBlockStart}}{{timeElapsed}}{{systemBlockEnd}} ",
    'Tool Instructions': "{{systemBlockStart}}{{toolInstructions}}{{systemBlockEnd}} ",
    'Tool Message Instructions': "{{systemBlockStart}}{{toolMessageInstructions}}{{systemBlockEnd}} ",
    'Character Image Instructions': "{{systemBlockStart}}{{characterImageInstructions}}{{systemBlockEnd}} ",
    'Prompt Block Image Instructions': "{{systemBlockStart}}{{promptBlockImageInstructions}}{{systemBlockEnd}} ",
    'Context Image Instructions': "{{systemBlockStart}}{{contextImageInstructions}}{{systemBlockEnd}} ",
    'Location Image Instructions': "{{systemBlockStart}}{{locationImageInstructions}}{{systemBlockEnd}} ",
    'Transport Image Instructions': "{{systemBlockStart}}{{transportImageInstructions}}{{systemBlockEnd}} ",
    'Event Image Instructions': "{{systemBlockStart}}{{eventImageInstructions}}{{systemBlockEnd}} ",
    'Screenshot Image Instructions': "{{systemBlockStart}}{{screenshotImageInstructions}}{{systemBlockEnd}} ",
    'Pattern Removal': "",
    'Repetition Removal': "",
    'Anti-Repetition Nudge': "{{systemBlockStart}}{{antiRepetitionNudge}}{{systemBlockEnd}} ",
    'Anti-Real-World-Always-Agree': "{{systemBlockStart}}{{antiRealWorldAlwaysAgree}}{{systemBlockEnd}} ",
    'Starter Prompt': "{{systemBlockStart}}Start Of This Character's Starter Prompt.{{systemBlockEnd}}\n{{starterPrompt}}\n{{systemBlockStart}}End Of This Character's Starter Prompt.{{systemBlockEnd}} ",
    'Code Edit Instructions': "{{systemBlockStart}}{{codeEditInstructions}}{{systemBlockEnd}} ",
    'Mind Control Prompts': "{{systemBlockStart}}Start Of Mind Control Prompts.{{systemBlockEnd}}\n{{mindControlPrompts}}\n{{systemBlockStart}}End Of Mind Control Prompts.{{systemBlockEnd}} ",
    'Wake Up Nudge': "{{systemBlockStart}}{{wakeUpNudge}}{{systemBlockEnd}} ",
    'Text Injection': "{{systemBlockStart}}{{textInjection}}{{systemBlockEnd}}\n{{characterTurnStart}}{{text}} "
};

function buildLocationsArray(
    ctx: PromptBuildContext,
    delimiters: PromptDelimiters,
    scope: 'reachable' | 'all',
    insertion: 'dynamic' | 'static' | undefined,
    withDescriptions: boolean
): string[] {
    let locs = ctx.interactionData.locations || [];

    if (scope === 'reachable') {
        const reachableIds = new Set(getReachableLocationsByCharacter(ctx.interactionData, ctx.character, undefined, ctx.timelineId).map(l => l.id));
        locs = locs.filter(l => reachableIds.has(l.id));
    }

    if (insertion === 'dynamic') {
        const visitedLocIds = new Set(
            Object.entries(ctx.interactionData.interactionHistories || {})
                .filter(([_, msgs]) => msgs.length > 0)
                .map(([id, _]) => id)
        );
        locs = locs.filter(l => visitedLocIds.has(l.id));
    }

    const result: string[] = [];
    for (const loc of locs) {
        const locName = resolveInnerText(loc.name || 'Unknown Location', ctx, delimiters);
        if (withDescriptions) {
            let desc = `- **${locName}**`;
            if (loc.text) {
                const replacedText = resolveInnerText(loc.text, ctx, delimiters);
                const formattedText = loc.useBase64Encoding
                    ? encodeBase64PromptText(replacedText)
                    : replacedText.split('\n').map(line => `${line}`).join('\n');
                desc += `\n${formattedText}`;
            }
            result.push(desc);
        } else {
            result.push(`- ${locName}`);
        }
    }
    return result;
}

function getCoLocatedAndActiveTransports(ctx: PromptBuildContext): Transport[] {
    const allTransports = ctx.interactionData.transports || [];
    if (allTransports.length === 0) return [];
    const allTextSearchSpace = ctx.textArray.join('\n');

    return allTransports.filter(tr => {
        const parkedLocId = getTransportCurrentLocationId(ctx.interactionData, tr.id);
        if (ctx.currentLocationId && parkedLocId && parkedLocId !== ctx.currentLocationId) {
            return false;
        }
        return isEntityActiveWithCache(
            tr.regularExpressionActivationTriggers,
            tr.regularExpressionDeactivationTriggers,
            tr.regularExpressionExclusionActivationTriggers,
            tr.regularExpressionExclusionDeactivationTriggers,
            ctx.characterIdArray,
            ctx.textArray,
            ctx.characterId,
            [...ctx.protagonistIds],
            allTextSearchSpace,
            ctx.combinationCache,
        );
    });
}

function buildTransportsArray(ctx: PromptBuildContext, precomputedTransports?: Transport[]): string[] {
    const transports = precomputedTransports ?? getCoLocatedAndActiveTransports(ctx);
    if (transports.length === 0) return [];

    const result: string[] = [];
    for (const tr of transports) {
        const trName = resolveInnerText(tr.name || 'Untitled Transport', ctx, ctx.delimiters);
        const latestMsg = getLatestTransportMessage(ctx.interactionData, tr.id);
        const currentEnergy = latestMsg ? latestMsg.currentEnergy : tr.maximumEnergy;
        const lockLabel = latestMsg?.isLocked ? 'Locked' : 'Unlocked';
        let line = `- **${trName}** (Capacity: ${tr.capacity}, Energy: ${Math.round(currentEnergy)}/${tr.maximumEnergy}, Status: ${lockLabel})`;
        if (tr.text) {
            const resolvedText = resolveInnerText(tr.text, ctx, ctx.delimiters);
            const finalText = tr.useBase64Encoding ? encodeBase64PromptText(resolvedText) : resolvedText;
            line += `\n${finalText}`;
        }
        result.push(line);
    }
    return result;
}

// Own-property checks only: `key in obj` also matches inherited names such as `toString` or `constructor`.
const hasOwn = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

// TemplateContext fields that hold objects rather than prompt text; they are not valid template keys.
const NON_TEMPLATE_CONTEXT_KEYS: ReadonlySet<string> = new Set(['promptBuildContext', 'wearingStatus']);

export function resolveTemplate(
    template: string,
    ctx: TemplateContext,
    delimiters: PromptDelimiters
): string {
    return template.replace(
        TEMPLATE_REGEX,
        (_match, prefix, key, startStr, endStr, hashStr, excludeStr, scopeStr, insertionStr, limitStr, listStr, suffix) => {
            const wantLength = hashStr === '#';
            const wantExclude = excludeStr === '!';
            const wantList = listStr === '>';
            const hasInsertionOverride = insertionStr !== undefined;
            const insertionOverride: participantInsertionMode | undefined = insertionStr === '^' ? 'dynamic' : (insertionStr === '*' ? 'static' : undefined);
            const hasLimitOverride = limitStr !== undefined;
            const limitOverride: number | undefined = hasLimitOverride ? Number.parseInt(limitStr, 10) : undefined;
            const p = prefix || '';
            const s = suffix || '';

            const asLengthOrValue = (value: string | string[]): string => {
                if (Array.isArray(value)) {
                    const slice = getSlicedArray(value, startStr, endStr, wantExclude);
                    if (wantLength) {
                        return String(slice.length);
                    }
                    // Apply prefix and suffix to EVERY item in the array before joining
                    const affixed = slice.map(item => {
                        const cleanItem = item.replace(/^- /, '');
                        return `${p}${cleanItem}${s}`;
                    });
                    if (wantList) {
                        return affixed
                            .map(item => item.startsWith('- ') ? item : `- ${item}`)
                            .join('\n');
                    }
                    // Entries that span several lines (descriptions, paragraphs) cannot be read as an inline "a, b and c" list.
                    if (affixed.some(item => item.includes('\n'))) return affixed.join('\n');
                    return joinInlineList(affixed);
                }
                if (wantLength) {
                    return String(value.length);
                }
                if (wantList && value.length > 0) {
                    const cleanVal = value.replace(/^- /, '');
                    const affixed = `${p}${cleanVal}${s}`;
                    return affixed.startsWith('- ') ? affixed : `- ${affixed}`;
                }
                return `${p}${value}${s}`;
            };

            let locationScope: 'reachable' | 'all' | undefined = undefined;
            let suffixScope: participantScopeMode | undefined = undefined;
            let rawKey = key;

            if (rawKey.endsWith('-')) {
                rawKey = rawKey.slice(0, -1);
                if (rawKey.startsWith('locations')) {
                    locationScope = 'reachable';
                } else {
                    suffixScope = 'coLocated';
                }
            } else if (rawKey.endsWith('+')) {
                rawKey = rawKey.slice(0, -1);
                if (rawKey.startsWith('locations')) {
                    locationScope = 'all';
                } else {
                    suffixScope = 'all';
                }
            }

            const cleanKey = rawKey;
            const hasScopeOverride = scopeStr !== undefined;
            let scopeOverride: participantScopeMode | undefined = hasScopeOverride ? (scopeStr as participantScopeMode) : undefined;
            if (scopeStr === '-' || scopeStr === '+') {
                scopeOverride = scopeStr === '-' ? 'coLocated' : 'all';
            }
            const effectiveScope: participantScopeMode | undefined = suffixScope ?? scopeOverride;

            const isCharacterUuidKey = cleanKey.startsWith('character@');
            const isLocationUuidKey = cleanKey.startsWith('location@');
            const isLocationDescUuidKey = cleanKey.startsWith('locationWithDescription@');

            if ((isCharacterUuidKey || isLocationUuidKey || isLocationDescUuidKey) && ctx.promptBuildContext) {
                const rawUuid = cleanKey.split('@')[1] || '';
                const pCtx = ctx.promptBuildContext;
                if (isCharacterUuidKey) {
                    const parsed = parseCharacterTimelineKey(rawUuid);
                    const participant = pCtx.participants.find(p => p.id === parsed.characterId);
                    if (participant) {
                        const targetTimeline = parsed.explicitBaseTimeline
                            ? undefined
                            : (parsed.timelineId ?? (participant.id === pCtx.characterId ? pCtx.timelineId : undefined));
                        return asLengthOrValue(getResolvedDisplayName(participant, pCtx, limitOverride, targetTimeline));
                    }
                    return asLengthOrValue("Unknown");
                }
                if (isLocationUuidKey || isLocationDescUuidKey) {
                    const allLocs = pCtx.interactionData.locations || [];
                    const loc = allLocs.find(l => l.id === rawUuid);
                    if (loc) {
                        const locName = resolveInnerText(loc.name || 'Unknown Location', pCtx, delimiters);
                        if (isLocationDescUuidKey) {
                            let desc = `- **${locName}**`;
                            if (loc.text) {
                                const replacedText = resolveInnerText(loc.text, pCtx, delimiters);
                                const formattedText = loc.useBase64Encoding
                                    ? encodeBase64PromptText(replacedText)
                                    : replacedText.split('\n').map(line => `${line}`).join('\n');
                                desc += `\n${formattedText}`;
                            }
                            return asLengthOrValue(desc);
                        }
                        return asLengthOrValue(locName);
                    }
                    return asLengthOrValue("Unknown Location");
                }
            }

            const pCtx = ctx.promptBuildContext;
            if (pCtx && (
                cleanKey === 'character' || cleanKey === 'protagonist' || cleanKey === 'protagonists' ||
                cleanKey === 'characters' || cleanKey === 'locations' || cleanKey === 'locationsWithDescriptions'
            )) {
                let targetParticipants: Character[] = [];
                let targetLocations: string[] = [];
                const isLocationKey = cleanKey === 'locations' || cleanKey === 'locationsWithDescriptions';

                if (!isLocationKey) {
                    if (cleanKey === 'character') {
                        targetParticipants = [pCtx.character];
                    } else if (cleanKey === 'protagonist' || cleanKey === 'protagonists') {
                        const scopedParticipants = getParticipantsForScopeAndInsertion(pCtx, effectiveScope ?? 'all', insertionOverride ?? 'dynamic');
                        targetParticipants = scopedParticipants.filter(p => pCtx.protagonistIds.has(p.id));
                    } else if (cleanKey === 'characters') {
                        targetParticipants = getParticipantsForScopeAndInsertion(pCtx, effectiveScope ?? 'all', insertionOverride ?? 'dynamic');
                    }
                } else {
                    const withDescriptions = cleanKey.includes('Descriptions');
                    const scope: 'reachable' | 'all' = locationScope ?? 'all';
                    targetLocations = buildLocationsArray(pCtx, delimiters, scope, insertionOverride, withDescriptions);
                }

                if (isLocationKey) {
                    return asLengthOrValue(targetLocations);
                }
                if (cleanKey === 'character' || cleanKey === 'protagonist') {
                    const p = targetParticipants[0];
                    if (!p) return asLengthOrValue('');
                    const name = getResolvedDisplayName(
                        p,
                        pCtx,
                        limitOverride,
                        cleanKey === 'character' ? pCtx.timelineId : undefined,
                    );
                    return asLengthOrValue(name);
                }
                if (cleanKey === 'protagonists' || cleanKey === 'characters') {
                    const names = targetParticipants.map(p => getResolvedDisplayName(p, pCtx, limitOverride));
                    return asLengthOrValue(names);
                }
            }

            if (ctx.promptBuildContext && (hasScopeOverride || hasInsertionOverride || hasLimitOverride)) {
                const profile = pCtx!.profile;
                if (key === 'characterTags' || key === 'characterTagsWithDescriptions') {
                    const effectiveScopeTags: participantScopeMode = scopeOverride ?? (profile?.participantScopeModes?.['Character Name'] ?? 'coLocated');
                    const effectiveInsertionTags: participantInsertionMode = insertionOverride ?? (profile?.participantInsertionModes?.['Character Name'] ?? 'dynamic');
                    const effectiveLimitTags: number | undefined = limitOverride ?? profile?.participantsKnownNamesLimits?.['Character Name'];
                    const { tags, tagsWithDescriptions } = buildCharacterTagsText(pCtx!, effectiveScopeTags, effectiveInsertionTags, effectiveLimitTags);
                    return asLengthOrValue(key === 'characterTags' ? tags : tagsWithDescriptions);
                }
                if (key === 'appearancePrompt') {
                    const effectiveScopeApp: participantScopeMode = scopeOverride ?? (profile?.participantScopeModes?.['Character Name'] ?? 'coLocated');
                    const effectiveInsertionApp: participantInsertionMode = insertionOverride ?? (profile?.participantInsertionModes?.['Character Name'] ?? 'dynamic');
                    const effectiveLimitApp: number | undefined = limitOverride ?? profile?.participantsKnownNamesLimits?.['Character Name'];
                    return asLengthOrValue(buildAppearanceText(pCtx!, ctx.wearingStatus || {}, effectiveScopeApp, effectiveInsertionApp, effectiveLimitApp));
                }
                if (key === 'systemPrompt') {
                    const effectiveScopeSys: participantScopeMode = scopeOverride ?? (profile?.participantScopeModes?.['System Prompt'] ?? 'coLocated');
                    const effectiveInsertionSys: participantInsertionMode = insertionOverride ?? (profile?.participantInsertionModes?.['System Prompt'] ?? 'dynamic');
                    return asLengthOrValue(buildSystemPromptText(pCtx!, effectiveScopeSys, effectiveInsertionSys, limitOverride));
                }
                if (key === 'thinkPrompt') {
                    const effectiveScopeThink: participantScopeMode = scopeOverride ?? (profile?.participantScopeModes?.['Think Prompt'] ?? 'coLocated');
                    const effectiveInsertionThink: participantInsertionMode = insertionOverride ?? (profile?.participantInsertionModes?.['Think Prompt'] ?? 'dynamic');
                    return asLengthOrValue(buildThinkPromptText(pCtx!, effectiveScopeThink, effectiveInsertionThink, limitOverride));
                }
            }

            if (key === 'location') return asLengthOrValue(ctx.currentLocation);
            if (key === 'locationWithDescription') return asLengthOrValue(ctx.currentLocationWithDescription);

            // Chat turns and context entries are blocks of prose: one per line, never an inline "a, b and c" list.
            if (key === 'chatHistory' || key === 'context') {
                const val: string[] = (key === 'chatHistory' ? ctx.chatHistory : ctx.context) ?? [];
                const slice = getSlicedArray(val, startStr, endStr, wantExclude);
                if (wantLength) return String(slice.length);
                if (wantList) {
                    return slice.map(item => item.startsWith('- ') ? item : `- ${item}`).join('\n');
                }
                return slice.join('\n');
            }

            if (hasOwn(ctx, key) && !NON_TEMPLATE_CONTEXT_KEYS.has(key)) {
                const val = (ctx as any)[key];
                if (Array.isArray(val)) {
                    return asLengthOrValue(val);
                }
                return asLengthOrValue(String(val));
            }
            if (key === 'systemBlockStart') {
                return asLengthOrValue(delimiters.blockStart('system'));
            }
            if (key === 'systemBlockEnd') {
                return asLengthOrValue(delimiters.blockEnd);
            }
            if (key === 'userTurnStart') {
                return asLengthOrValue(delimiters.turnStart('user'));
            }
            if (key === 'userTurnEnd') {
                return asLengthOrValue(delimiters.turnEnd);
            }
            if (key === 'assistantTurnStart') {
                return asLengthOrValue(delimiters.turnStart('assistant'));
            }
            if (key === 'assistantTurnEnd') {
                return asLengthOrValue(delimiters.turnEnd);
            }
            if (key === 'thinkStart') {
                return asLengthOrValue(delimiters.thinkStart);
            }
            if (key === 'thinkEnd') {
                return asLengthOrValue(delimiters.thinkEnd);
            }
            if (hasOwn(GLOBAL_STRINGS, key)) {
                return asLengthOrValue(GLOBAL_STRINGS[key]);
            }
            return '';
        }
    );
}

export interface EntityImageRef {
    entityId: string;
    filename: string;
}

function compileTriggerRegexes(triggers: RegularExpressionTrigger[] | undefined): RegExp[] {
    if (!triggers || triggers.length === 0) return [];
    const regexes: RegExp[] = [];
    for (const t of triggers) {
        if (!t.trigger) continue;
        try {
            regexes.push(new RegExp(t.trigger));
        } catch {
            // skip invalid
        }
    }
    return regexes;
}

export interface PromptDelimiters {
    blockStart: (role: string) => string;
    blockEnd: string;
    turnStart: (role: string) => string;
    turnEnd: string;
    thinkStart: string;
    thinkEnd: string;
}

export function deriveDelimiters(template?: ModelTemplate): PromptDelimiters {
    const thinkStart = template?.thinkStart || '';
    const thinkEnd = template?.thinkEnd || '';
    const chatTemplate = template?.chatTemplate;
    if (!chatTemplate) {
        return {
            blockStart: () => '',
            blockEnd: "\n",
            turnStart: (role) => `${role}:`,
            turnEnd: "\n",
            thinkStart,
            thinkEnd,
        };
    }
    const contentPlaceholder = chatTemplate.includes('{content}') ? '{content}' : '{Content}';
    const parts = chatTemplate.split(contentPlaceholder);
    const beforeContent = parts[0] || '';
    const afterContent = parts[1] || '';
    const hasRole = /{role}/i.test(beforeContent);
    const blockStart = (role: string) => {
        if (hasRole) return beforeContent.replace(/{role}/gi, () => role);
        return beforeContent;
    };
    return {
        blockStart,
        blockEnd: afterContent,
        turnStart: blockStart,
        turnEnd: afterContent,
        thinkStart,
        thinkEnd,
    };
}

interface PromptBuildContext {
    interactionData: InteractionData;
    character: Character;
    timelineId: number | undefined;
    knownNames: Record<string, Record<string, boolean>>;
    modelId: string;
    allPromptBlocks: PromptBlock[];
    existingCharacterText: string;
    localHistory: HistoryMessage[];
    participants: Character[];
    coLocatedProtagonists: Character[];
    coLocatedParticipants: Character[];
    protagonistIds: Set<string>;
    characterId: string;
    characterParticipantId: number;
    characterParticipantTag: string;
    /** How this character is called in its own prompt: its own name (the tag only when it has none). */
    characterHandle: string;
    characterName: string;
    profile: Profile | undefined;
    tools: string[];
    participantScopeModes: Record<cacheConfigurationType, participantScopeMode>;
    participantInsertionModes: Record<cacheConfigurationType, participantInsertionMode>;
    participantsKnownNamesLimits: Record<cacheConfigurationType, number>;
    minimalVolatileCacheMode: boolean;
    currentLocation: Location | undefined;
    currentLocationId: string | undefined;
    characterIdArray: string[];
    textArray: string[];
    locationIdArray: (string | undefined)[];
    transportIdArray: (string[] | undefined)[];
    combinationCache: CombinationCache;
    numberOfMessagesByParticipant: number;
    delimiters: PromptDelimiters;
    allRawInteractionDataShells?: RawInteractionData[];
}

function selectModelSummary(msg: TextMessage | ToolMessage, modelId: string): string {
    if ('modelTextSummaries' in msg && msg.modelTextSummaries?.[modelId]) {
        return msg.modelTextSummaries[modelId];
    }
    return msg.text;
}

export function getParticipantId(character: Character, participants: Character[]): number {
    return participants.findIndex(p => p.id === character.id);
}

export function getParticipantTag(character: Character, participants: Character[], timelineId?: number): string {
    const participantId = getParticipantId(character, participants);
    if (participantId === -1) return 'Unknown';
    const normTimeline = normalizeTimelineId(timelineId);
    return normTimeline !== undefined
        ? `Character ${participantId + 1}${timelineIdSeparator}${normTimeline}`
        : `Character ${participantId + 1}`;
}

/** What the name functions need from a prompt context: who is who, who is speaking, and which names they were told. */
type NamingContext = Pick<PromptBuildContext, 'participants' | 'knownNames' | 'characterId'> & {
    timelineId?: number;
    interactionData?: InteractionData;
};

/**
 * The names the viewing character has been told for `target`, in the order they were learned.
 * It never falls back to the target's true name: a character the viewer has not met stays a tag.
 */
function getKnownNameList(
    target: Character,
    knownNames: Record<string, Record<string, boolean>>,
    targetTimelineId?: number,
): string[] {
    const instanceKey = getCharacterTimelineKey(target.id, targetTimelineId);
    const knownMap = knownNames[instanceKey] ?? knownNames[target.id];
    return knownMap ? Object.keys(knownMap).filter(k => knownMap[k]) : [];
}

export function getKnownDisplayName(
    targetChar: Character,
    knownNames: Record<string, Record<string, boolean>>,
    targetTimelineId?: number,
): string | null {
    return getKnownNameList(targetChar, knownNames, targetTimelineId)[0] ?? null;
}

/**
 * The names to show for `participant`. A character always knows their own name and aliases; for everyone else
 * only the names the viewer was introduced by. `limit` 0 shows the tag alone; unset shows one name.
 */
function pickDisplayNames(
    participant: Character,
    ctx: NamingContext,
    limit: number | undefined,
    participantTimelineId?: number,
): string[] {
    if (limit === 0) return [];
    const isSelfCharacter = participant.id === ctx.characterId;
    const names = isSelfCharacter
        ? [participant.name, ...(participant.aliases ?? [])].filter((v): v is string => Boolean(v))
        : getKnownNameList(participant, ctx.knownNames, participantTimelineId);
    return names.slice(0, limit !== undefined && limit > 0 ? limit : 1);
}

/** True when another participant goes by `name` too (compared ignoring case), so the name alone would not say who is meant. */
function isNameShared(name: string, participant: Character, ctx: NamingContext): boolean {
    const wanted = name.trim().toLowerCase();
    return ctx.participants.some(other =>
        other.id !== participant.id &&
        pickDisplayNames(other, ctx, Number.MAX_SAFE_INTEGER).some(otherName => otherName.trim().toLowerCase() === wanted)
    );
}

/**
 * How `participant` is called in the viewing character's prompt: by name wherever the viewer has one, and by the
 * "Character N" (or "Character N.T") tag only where it has none. Characters are called the way they would call each other:
 * - the viewer is called by their own name;
 * - everyone else by the name they introduced themselves with, never by their true name, so a character the viewer has
 *   not met stays "Character N" (the model is told to describe them by how they look or act instead);
 * - a name that two characters share (or a temporal clone of the same character at a different timelineId) keeps its tag,
 *   "Character 2 (Alex)" or "Character 1.1 (Alex)", so two labels can never mean one person.
 * `limit` 0 gives the tag alone; unset gives one name; more names read "Kaela (also known as Kae)".
 */
export function getResolvedDisplayName(
    participant: Character,
    ctx: NamingContext,
    limit: number | undefined,
    participantTimelineId?: number,
): string {
    const normParticipantTimeline = normalizeTimelineId(participantTimelineId);
    const normViewerTimeline = normalizeTimelineId(ctx.timelineId);
    const tag = getParticipantTag(participant, ctx.participants, normParticipantTimeline);
    const names = pickDisplayNames(participant, ctx, limit, normParticipantTimeline);
    if (names.length === 0) return tag;
    const [primary, ...aliases] = names;
    const isExactSelf =
        participant.id === ctx.characterId &&
        normParticipantTimeline === normViewerTimeline;
    const hasMultipleTimelinesInSession = ctx.interactionData
        ? getCharacterTimelineIds(ctx.interactionData, participant.id).length > 1
        : false;
    const hasTemporalSibling =
        (participant.id === ctx.characterId && normParticipantTimeline !== normViewerTimeline) ||
        (!isExactSelf && (normParticipantTimeline !== undefined || hasMultipleTimelinesInSession));

    if ((!isExactSelf && isNameShared(primary, participant, ctx)) || hasTemporalSibling) {
        return `${tag} (${joinInlineList(names)})`;
    }
    return aliases.length > 0 ? `${primary} (also known as ${joinInlineList(aliases)})` : primary;
}

function getDisplayName(
    participant: Character,
    ctx: PromptBuildContext,
    limit: number | undefined,
    participantTimelineId?: number,
): string {
    return getResolvedDisplayName(participant, ctx, limit, participantTimelineId);
}

function getFullDisplayName(
    targetChar: Character,
    participants: Character[],
    knownNames: Record<string, Record<string, boolean>>,
    currentCharId: string,
    targetTimelineId?: number,
    currentTimelineId?: number,
    interactionData?: InteractionData,
): string {
    return getResolvedDisplayName(
        targetChar,
        { participants, knownNames, characterId: currentCharId, timelineId: currentTimelineId, interactionData },
        undefined,
        targetTimelineId,
    );
}

/** The name-related template fields, built one way for every place that resolves templates. */
function buildNameTemplateFields(
    ctx: NamingContext & Pick<PromptBuildContext, 'coLocatedProtagonists'>,
): Pick<TemplateContext, 'protagonistDisplayString' | 'protagonists' | 'characters'> {
    const display = (p: Character) => getResolvedDisplayName(p, ctx, undefined);
    const firstProtagonist = ctx.coLocatedProtagonists[0];
    return {
        protagonistDisplayString: firstProtagonist ? display(firstProtagonist) : '',
        protagonists: ctx.coLocatedProtagonists.map(display),
        characters: ctx.participants.map(display),
    };
}

export function resolveInnerText(
    text: string,
    ctx: PromptBuildContext,
    delimiters: PromptDelimiters
): string {
    if (!text) return text;

    const baseContext: TemplateContext = {
        characterParticipantTag: ctx.characterParticipantTag,
        characterName: ctx.characterName,
        ...buildNameTemplateFields(ctx),
        characterTurnStart: delimiters.turnStart(ctx.characterHandle),
        characterTurnEnd: delimiters.turnEnd,
        chatHistory: [],
        appearancePrompt: '',
        reachableLocations: [],
        reachableLocationsWithDescriptions: [],
        transports: [],
        characterTags: [],
        characterTagsWithDescriptions: [],
        systemPrompt: '',
        thinkPrompt: '',
        metaThinkInstructions: '',
        thinkInstructions: '',
        dialoguePrompt: '',
        knowledgePrompt: '',
        memoryPrompt: '',
        starterPrompt: '',
        events: '',
        context: [],
        currentLocation: '',
        currentLocationWithDescription: '',
        inventory: '',
        skyView: '',
        weather: '',
        date: '',
        time: '',
        timeElapsed: '',
        currentChatStamina: '',
        maximumChatStamina: '',
        chatStaminaRatio: '',
        currentActionStamina: '',
        maximumActionStamina: '',
        actionStaminaRatio: '',
        currentTotalStamina: '',
        maximumTotalStamina: '',
        totalStaminaRatio: '',
        fatigueInformation: '',
        paragraphCountInstructions: '',
        toolInstructions: '',
        toolMessageInstructions: '',
        codeEditInstructions: '',
        tools: ctx.tools,
        antiRepetitionNudge: '',
        antiRealWorldAlwaysAgree: '',
        mindControlPrompts: '',
        wakeUpNudge: '',
        textInjection: '',
        characterImageInstructions: '',
        promptBlockImageInstructions: '',
        contextImageInstructions: '',
        locationImageInstructions: '',
        transportImageInstructions: '',
        eventImageInstructions: '',
        screenshotImageInstructions: '',
        text: '',
        promptBuildContext: ctx,
        wearingStatus: {}
    };

    return resolveTemplate(text, baseContext, delimiters);
}

export function getFatigueContext(
    chatStaminaRatio: number,
    actionStaminaRatio: number,
    totalStaminaRatio: number
): string {
    const parts: string[] = [];

    if (chatStaminaRatio <= 0.7) {
        if (chatStaminaRatio > 0.5) parts.push("I am starting to feel slightly winded from talking, but still have plenty of energy to speak. ");
        else if (chatStaminaRatio > 0.3) parts.push("I am somewhat exhausted from talking, but somewhat have the energy to speak. ");
        else if (chatStaminaRatio > 0.1) parts.push("I am quite drained from talking and barely have the energy to speak. ");
        else parts.push("I have no energy left to speak. ");
    }

    if (actionStaminaRatio <= 0.7) {
        if (actionStaminaRatio > 0.5) parts.push("I am starting to feel slightly physically tired, but still have plenty of energy to move. ");
        else if (actionStaminaRatio > 0.3) parts.push("I am somewhat exhausted physically, but somewhat have the energy to act. ");
        else if (actionStaminaRatio > 0.1) parts.push("I am quite drained physically and barely have the energy to move. ");
        else parts.push("I have no physical energy left to act. ");
    }

    if (parts.length === 0 && totalStaminaRatio <= 0.7) {
        if (totalStaminaRatio > 0.5) parts.push("I am starting to feel slightly winded overall, but still have plenty of energy. ");
        else if (totalStaminaRatio > 0.3) parts.push("I am somewhat exhausted overall, but somewhat have the energy. ");
        else if (totalStaminaRatio > 0.1) parts.push("I am quite drained overall and barely have any energy. ");
        else parts.push("I am completely exhausted and have no energy left. ");
    }

    return parts.join(" ");
}

function getUnconsciousHiddenMessageIds(
    interactionData: InteractionData,
    character: Character,
    timelineId?: number,
): Set<string> {
    const hiddenIds = new Set<string>();
    const fullLocalHistory = getLocalMessageHistory(
        interactionData,
        character,
        undefined,
        undefined,
        timelineId,
    );
    const normTimeline = normalizeTimelineId(timelineId);
    let isCurrentlyUnconscious = false;

    for (const msg of fullLocalHistory) {
        const isSelf =
            msg.messageType !== 'narration' &&
            msg.character?.id === character.id &&
            normalizeTimelineId(msg.timelineId) === normTimeline;

        if (isSelf) {
            isCurrentlyUnconscious =
                msg.unconsciousDuration !== undefined && msg.unconsciousDuration > 0;
            continue;
        }
        if (isCurrentlyUnconscious) {
            hiddenIds.add(msg.id);
        }
    }
    return hiddenIds;
}

function isMessageVisibleTo(msg: HistoryMessage, characterId: string, timelineId?: number): boolean {
    if (msg.messageType === 'chat') return true;
    const normTimeline = normalizeTimelineId(timelineId);
    if (msg.messageType === 'whisper') {
        const whisper = msg as WhisperMessage;
        if (whisper.character.id === characterId && normalizeTimelineId(whisper.timelineId) === normTimeline) {
            return true;
        }
        return (whisper.targetCharacterIds || []).some(rawTargetId => {
            const parsed = parseCharacterTimelineKey(rawTargetId);
            if (parsed.characterId !== characterId) return false;
            if (parsed.explicitBaseTimeline || parsed.timelineId !== undefined) {
                return parsed.timelineId === normTimeline;
            }
            return true;
        });
    }
    if (msg.messageType === 'tool') {
        if (msg.character.id !== characterId) return false;
        if (normalizeTimelineId(msg.timelineId) !== normTimeline) {
            return false;
        }
        return true;
    }
    return false;
}

function isTextMessage(msg: HistoryMessage): msg is TextMessage {
    return msg.messageType === 'chat' || msg.messageType === 'whisper';
}

function isCharacterBound(context: Context, selectedCharacterId: string, timelineId?: number): boolean {
    if (!context.characterIdBindings || context.characterIdBindings.length === 0) return true;
    const normTimeline = normalizeTimelineId(timelineId);
    const instanceKey = getCharacterTimelineKey(selectedCharacterId, normTimeline);
    return context.characterIdBindings.some(rawId => {
        if (rawId === instanceKey || rawId === selectedCharacterId) return true;
        const parsed = parseCharacterTimelineKey(rawId);
        if (parsed.characterId !== selectedCharacterId) return false;
        if (parsed.explicitBaseTimeline || parsed.timelineId !== undefined) {
            return parsed.timelineId === normTimeline;
        }
        return true;
    });
}

/** Character, location, transport, and event bindings of a context entry; an empty binding list means "any". */
function areContextBindingsMet(
    context: Context,
    selectedCharacterId: string,
    currentLocationId: string | undefined,
    activeTransportIDs: ReadonlySet<string>,
    activeEventIDs: ReadonlySet<string>,
    timelineId?: number,
): boolean {
    if (!isCharacterBound(context, selectedCharacterId, timelineId)) return false;
    if (context.locationIdBindings?.length && (!currentLocationId || !context.locationIdBindings.includes(currentLocationId))) return false;
    if (context.transportIdBindings?.length && !context.transportIdBindings.some(tId => activeTransportIDs.has(tId))) return false;
    if (context.eventIdBindings?.length && !context.eventIdBindings.some(eId => activeEventIDs.has(eId))) return false;
    return true;
}

function isLocationCharacterBound(location: Location, selectedCharacterId: string, timelineId?: number): boolean {
    if (!location.characterIdBindings || location.characterIdBindings.length === 0) return true;
    const normTimeline = normalizeTimelineId(timelineId);
    const instanceKey = getCharacterTimelineKey(selectedCharacterId, normTimeline);
    return location.characterIdBindings.some(rawId => {
        if (rawId === instanceKey || rawId === selectedCharacterId) return true;
        const parsed = parseCharacterTimelineKey(rawId);
        if (parsed.characterId !== selectedCharacterId) return false;
        if (parsed.explicitBaseTimeline || parsed.timelineId !== undefined) {
            return parsed.timelineId === normTimeline;
        }
        return true;
    });
}

function isPromptBlockCharacterBound(block: PromptBlock, selectedCharacterId: string, timelineId?: number): boolean {
    if (!block.characterIdBindings || block.characterIdBindings.length === 0) return true;
    const normTimeline = normalizeTimelineId(timelineId);
    const instanceKey = getCharacterTimelineKey(selectedCharacterId, normTimeline);
    return block.characterIdBindings.some(rawId => {
        if (rawId === instanceKey || rawId === selectedCharacterId) return true;
        const parsed = parseCharacterTimelineKey(rawId);
        if (parsed.characterId !== selectedCharacterId) return false;
        if (parsed.explicitBaseTimeline || parsed.timelineId !== undefined) {
            return parsed.timelineId === normTimeline;
        }
        return true;
    });
}

/** Character, context, location, transport, and event bindings of a prompt block; an empty binding list means "any". */
function arePromptBlockBindingsMet(
    block: PromptBlock,
    characterId: string,
    currentLocationId: string | undefined,
    activeContextIDs: ReadonlySet<string>,
    activeTransportIDs: ReadonlySet<string>,
    activeEventIDs: ReadonlySet<string>,
    timelineId?: number,
): boolean {
    if (!isPromptBlockCharacterBound(block, characterId, timelineId)) return false;
    if (block.contextIdBindings?.length && !block.contextIdBindings.some(ctxId => activeContextIDs.has(ctxId))) return false;
    if (block.locationIdBindings?.length && (!currentLocationId || !block.locationIdBindings.includes(currentLocationId))) return false;
    if (block.transportIdBindings?.length && !block.transportIdBindings.some(tId => activeTransportIDs.has(tId))) return false;
    if (block.eventIdBindings?.length && !block.eventIdBindings.some(eId => activeEventIDs.has(eId))) return false;
    return true;
}

function hasActivationTriggers(block: PromptBlock): boolean {
    return !!block.regularExpressionActivationTriggers?.some(t => t.trigger);
}

type WithMessageFilterExclusionTriggers = {
    messageFilterRegularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
    messageFilterRegularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
};

function matchesAnyRegex(regexes: RegExp[], text: string): boolean {
    if (!regexes || regexes.length === 0) return false;
    for (const regex of regexes) {
        regex.lastIndex = 0;
        if (regex.test(text)) return true;
    }
    return false;
}

function applyMessageFilterTriggers(
    textMessages: TextMessage[],
    excluded: boolean[],
    activationTriggers: RegularExpressionTrigger[] | undefined,
    deactivationTriggers: RegularExpressionTrigger[] | undefined,
    exclusionActivationTriggers?: RegularExpressionTrigger[] | undefined,
    exclusionDeactivationTriggers?: RegularExpressionTrigger[] | undefined,
): void {
    const activationRegexes = compileTriggerRegexes(activationTriggers);
    if (activationRegexes.length === 0) return;

    const deactivationRegexes = compileTriggerRegexes(deactivationTriggers);
    const exclusionActivationRegexes = compileTriggerRegexes(exclusionActivationTriggers);
    const exclusionDeactivationRegexes = compileTriggerRegexes(exclusionDeactivationTriggers);

    let including = false;
    let poisoned = false;
    let segmentStart = -1;

    const excludeRange = (start: number, end: number): void => {
        if (start < 0) return;
        const safeEnd = Math.min(end, textMessages.length - 1);
        for (let i = start; i <= safeEnd; i++) {
            excluded[i] = true;
        }
    };

    for (let i = 0; i < textMessages.length; i++) {
        const text = textMessages[i]?.text ?? '';

        if (!including) {
            let opensWindow = false;
            if (matchesAnyRegex(activationRegexes, text)) {
                opensWindow = true;
                including = true;
                segmentStart = i;
                poisoned = false;

                const exclusionActivated = matchesAnyRegex(exclusionActivationRegexes, text);
                const exclusionDeactivated = matchesAnyRegex(exclusionDeactivationTriggers ? exclusionDeactivationRegexes : [], text);
                if (exclusionActivated && !exclusionDeactivated) {
                    poisoned = true;
                } else if (exclusionDeactivated) {
                    poisoned = false;
                }
            }
            if (matchesAnyRegex(deactivationRegexes, text)) {
                including = false;
                if (poisoned) {
                    excludeRange(segmentStart, i);
                }
                poisoned = false;
                segmentStart = -1;
            }
            // The message that opens a window belongs to it, even when the same message also closes it
            // (a window's first and last messages are both included).
            if (!including && !opensWindow) {
                excluded[i] = true;
            }
            continue;
        }

        const exclusionActivated = matchesAnyRegex(exclusionActivationRegexes, text);
        const exclusionDeactivated = matchesAnyRegex(exclusionDeactivationRegexes, text);
        if (exclusionActivated && !exclusionDeactivated) {
            poisoned = true;
        } else if (exclusionDeactivated) {
            poisoned = false;
        }

        if (matchesAnyRegex(deactivationRegexes, text)) {
            including = false;
            if (poisoned) {
                excludeRange(segmentStart, i);
            }
            poisoned = false;
            segmentStart = -1;
        }
    }

    if (including && poisoned) {
        excludeRange(segmentStart, textMessages.length - 1);
    }
}

export function computeMessageFilterFlags(
    textMessages: TextMessage[],
    promptBlocks: PromptBlock[],
    contexts: Context[],
    locations: Location[],
    characterId?: string,
    timelineId?: number,
): boolean[] {
    const excluded = new Array(textMessages.length).fill(false);

    for (const context of contexts) {
        const isBound = characterId !== undefined
            ? isCharacterBound(context, characterId, timelineId)
            : (!context.characterIdBindings || context.characterIdBindings.length === 0);
        if (!isBound) continue;
        const source = context as Context & WithMessageFilterExclusionTriggers;
        applyMessageFilterTriggers(
            textMessages,
            excluded,
            source.messageFilterRegularExpressionActivationTriggers,
            source.messageFilterRegularExpressionDeactivationTriggers,
            source.messageFilterRegularExpressionExclusionActivationTriggers,
            source.messageFilterRegularExpressionExclusionDeactivationTriggers,
        );
    }

    for (const location of locations) {
        const isBound = characterId !== undefined
            ? isLocationCharacterBound(location, characterId, timelineId)
            : (!location.characterIdBindings || location.characterIdBindings.length === 0);
        if (!isBound) continue;
        const source = location as Location & WithMessageFilterExclusionTriggers;
        applyMessageFilterTriggers(
            textMessages,
            excluded,
            source.messageFilterRegularExpressionActivationTriggers,
            source.messageFilterRegularExpressionDeactivationTriggers,
            source.messageFilterRegularExpressionExclusionActivationTriggers,
            source.messageFilterRegularExpressionExclusionDeactivationTriggers,
        );
    }

    for (const block of promptBlocks) {
        const isBound = characterId !== undefined
            ? isPromptBlockCharacterBound(block, characterId, timelineId)
            : (!block.characterIdBindings || block.characterIdBindings.length === 0);
        if (!isBound) continue;
        const source = block as PromptBlock & WithMessageFilterExclusionTriggers;
        applyMessageFilterTriggers(
            textMessages,
            excluded,
            source.messageFilterRegularExpressionActivationTriggers,
            source.messageFilterRegularExpressionDeactivationTriggers,
            source.messageFilterRegularExpressionExclusionActivationTriggers,
            source.messageFilterRegularExpressionExclusionDeactivationTriggers,
        );
    }

    return excluded;
}

function getMessageFilterFlags(
    textMessages: TextMessage[],
    contexts: Context[],
    locations: Location[],
    promptBlocks: PromptBlock[],
    characterId: string,
    timelineId?: number,
): boolean[] {
    return computeMessageFilterFlags(textMessages, promptBlocks, contexts, locations, characterId, timelineId);
}

export function getUniversalMessageFilterFlags(
    textMessages: TextMessage[],
    promptBlocks: PromptBlock[],
    contexts: Context[],
    locations: Location[],
): boolean[] {
    return computeMessageFilterFlags(textMessages, promptBlocks, contexts, locations);
}

export function getFilteredTextMessages(
    interactionData: InteractionData,
    characterId: string,
    allPromptBlocks: PromptBlock[],
    timelineId?: number,
): TextMessage[] {
    const charObj = interactionData.participants.find(p => p.id === characterId) || { id: characterId, name: 'Unknown' } as Character;
    const unconsciousHiddenIds = getUnconsciousHiddenMessageIds(interactionData, charObj, timelineId);
    const localHistory = (getLocalMessageHistory(
        interactionData,
        charObj,
        characterExternalTextMessageTypes,
        undefined,
        timelineId,
    ) as TextMessage[]).filter(m => !unconsciousHiddenIds.has(m.id) && isMessageVisibleTo(m, characterId, timelineId));
    if (localHistory.length === 0) return [];
    const contexts = interactionData.contexts || [];
    const locations = interactionData.locations || [];
    const filterFlags = getMessageFilterFlags(localHistory, contexts, locations, allPromptBlocks, characterId, timelineId);
    return localHistory.filter((_, i) => !filterFlags[i]);
}

export function getVisibleMessagesInPerspective(
    interactionData: InteractionData,
    character: Character,
    allPromptBlocks: PromptBlock[],
    options?: { includeSelfTools?: boolean; respectLocations?: boolean; timelineId?: number },
): VisibleMessageEntry[] {
    const includeSelfTools = options?.includeSelfTools ?? true;
    const respectLocations = options?.respectLocations ?? true;
    const timelineId = options?.timelineId;
    const types: messageType[] = includeSelfTools ? [...characterExternalTextMessageTypes, 'tool'] : characterExternalTextMessageTypes;
    const localHistory = getLocalMessageHistory(interactionData, character, types, undefined, timelineId);
    if (localHistory.length === 0) return [];

    const msgLocationMap = new Map<string, string>();
    for (const [locId, messages] of Object.entries(interactionData.interactionHistories || {})) {
        for (const msg of messages) msgLocationMap.set(msg.id, locId);
    }

    const unconsciousHiddenIds = getUnconsciousHiddenMessageIds(interactionData, character, timelineId);
    const visibleRaw = localHistory.filter(
        m => !unconsciousHiddenIds.has(m.id) && isMessageVisibleTo(m, character.id, timelineId)
    );
    if (visibleRaw.length === 0) return [];

    const textMessages = visibleRaw.filter((m): m is TextMessage => isTextMessage(m));
    const contexts = interactionData.contexts || [];
    const locations = interactionData.locations || [];
    const filterFlags = getMessageFilterFlags(textMessages, contexts, locations, allPromptBlocks, character.id, timelineId);

    const excludedIds = new Set<string>();
    textMessages.forEach((msg, i) => {
        if (filterFlags[i]) excludedIds.add(msg.id);
    });

    const filtered = visibleRaw.filter(m => !excludedIds.has(m.id));
    if (!respectLocations) {
        return filtered.map(m => ({ message: m, locationId: msgLocationMap.get(m.id) }));
    }

    const currentLocationId = getCurrentLocationId(interactionData, character, timelineId);
    const locs = interactionData.locations;
    const hasLocationData = Boolean(locs && locs.length > 0 && currentLocationId !== undefined);
    if (!hasLocationData) {
        return filtered.map(m => ({ message: m, locationId: msgLocationMap.get(m.id) }));
    }

    const protagonistIds = new Set(interactionData.protagonistIds || []);
    const recentInteractors = new Set<string>();
    const recentSlice = textMessages.filter(m => !excludedIds.has(m.id)).slice(-RECENT_INTERACTION_WINDOW);
    for (let ri = 0; ri < recentSlice.length; ri++) {
        const msg = recentSlice[ri];
        if (msg.character.id === character.id) {
            if (ri > 0) recentInteractors.add(recentSlice[ri - 1].character.id);
            if (ri < recentSlice.length - 1) recentInteractors.add(recentSlice[ri + 1].character.id);
        } else {
            if (ri > 0 && recentSlice[ri - 1].character.id === character.id) recentInteractors.add(msg.character.id);
            if (ri < recentSlice.length - 1 && recentSlice[ri + 1].character.id === character.id) recentInteractors.add(msg.character.id);
        }
    }

    return filtered
        .filter(m => {
            const msgLoc = msgLocationMap.get(m.id);
            if (msgLoc !== undefined && msgLoc !== currentLocationId) return false;
            if (protagonistIds.has(m.character.id)) return true;
            if (m.character.id === character.id) return true;
            if (recentInteractors.has(m.character.id)) return true;
            if (msgLoc === undefined) return true;
            return false;
        })
        .map(m => ({ message: m, locationId: msgLocationMap.get(m.id) }));
}

async function resolveContextEntries(
    contexts: Context[],
    chatSearchSpace: string,
    selectedCharacterId: string,
    protagonistIds: string[],
    characterIdArray: string[],
    textArray: string[],
    combinationCache: CombinationCache,
    currentLocationId: string | undefined,
    activeTransportIDs: ReadonlySet<string>,
    activeEventIDs: ReadonlySet<string>,
    fetchedContentMap?: Map<string, string>,
    contextSensitivity?: number,
    timelineId?: number,
): Promise<{ context: Context; combinedText: string }[]> {
    const sensitivityForCharacter = contextSensitivity ?? 1;

    const activated = new Set<string>();
    const activatedMap = new Map<string, Context>();

    for (const context of contexts) {
        if (activated.has(context.id)) continue;
        if (!areContextBindingsMet(context, selectedCharacterId, currentLocationId, activeTransportIDs, activeEventIDs, timelineId)) continue;

        if (isEntityActiveWithCache(
            context.regularExpressionActivationTriggers,
            context.regularExpressionDeactivationTriggers,
            context.regularExpressionExclusionActivationTriggers,
            context.regularExpressionExclusionDeactivationTriggers,
            characterIdArray,
            textArray,
            selectedCharacterId,
            protagonistIds,
            chatSearchSpace,
            combinationCache,
            sensitivityForCharacter,
        )) {
            activated.add(context.id);
            activatedMap.set(context.id, context);
        }
    }

    const activationDepth = new Map<string, number>();
    for (const id of activated) {
        activationDepth.set(id, 0);
    }

    let recursionDepth = 0;
    let newActivations = true;

    while (newActivations) {
        newActivations = false;
        recursionDepth++;

        const activatedTextParts: string[] = [];
        for (const c of activatedMap.values()) {
            if (c.text) activatedTextParts.push(c.text);
            const fetched = fetchedContentMap?.get(c.id);
            if (fetched) activatedTextParts.push(fetched);
        }
        const activatedText = activatedTextParts.join('\n');
        if (!activatedText) break;

        for (const context of contexts) {
            if (activated.has(context.id)) continue;
            if (!areContextBindingsMet(context, selectedCharacterId, currentLocationId, activeTransportIDs, activeEventIDs, timelineId)) continue;

            const contextMaxDepth = context.maximumRecursionDepth ?? DEFAULT_MAX_RECURSION_DEPTH;
            if (contextMaxDepth === 0) continue;
            if (recursionDepth > contextMaxDepth) continue;

            if (isEntityActiveWithCache(
                context.regularExpressionActivationTriggers,
                context.regularExpressionDeactivationTriggers,
                context.regularExpressionExclusionActivationTriggers,
                context.regularExpressionExclusionDeactivationTriggers,
                characterIdArray,
                textArray,
                selectedCharacterId,
                protagonistIds,
                activatedText,
                combinationCache,
                sensitivityForCharacter,
            )) {
                activated.add(context.id);
                activatedMap.set(context.id, context);
                activationDepth.set(context.id, recursionDepth);
                newActivations = true;
            }
        }
    }

    const orderedActivated: Context[] = [];
    for (const context of contexts) {
        if (activatedMap.has(context.id)) orderedActivated.push(context);
    }

    const formattedEntries: { context: Context; combinedText: string; numberOfTokens: number }[] = [];

    for (const context of orderedActivated) {
        const fetchedContent = fetchedContentMap?.get(context.id);
        let combinedText: string;
        if (context.text && fetchedContent) {
            combinedText = `${context.text}\n--- Web Content ---\n${fetchedContent}`;
        } else if (fetchedContent) {
            combinedText = fetchedContent;
        } else if (context.text) {
            combinedText = context.text;
        } else {
            continue;
        }

        let numberOfTokens: number;
        if (context.tokenBudget && context.tokenBudget > 0) {
            numberOfTokens = context.tokenBudget;
        } else {
            numberOfTokens = await tokenEngine.countTokens(combinedText);
        }
        formattedEntries.push({ context, combinedText, numberOfTokens });
    }

    let totalTokens = 0;
    const budgetEntries: typeof formattedEntries = [];
    for (const entry of formattedEntries) {
        if (totalTokens + entry.numberOfTokens <= DEFAULT_CONTEXT_TOKEN_BUDGET) {
            totalTokens += entry.numberOfTokens;
            budgetEntries.push(entry);
        }
    }

    budgetEntries.sort((a, b) => {
        const depthA = a.context.insertionDepth ?? 0;
        const depthB = b.context.insertionDepth ?? 0;
        return depthA - depthB;
    });

    return budgetEntries.map(e => ({ context: e.context, combinedText: e.combinedText }));
}

function findLatestUntransfiguredMessage(
    interactionData: InteractionData,
    character: Character,
    timelineId?: number,
): HistoryMessage | undefined {
    const normTimeline = normalizeTimelineId(timelineId);
    const allMsgs = Object.values(interactionData.interactionHistories || {})
        .flat()
        .sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);
    for (let i = allMsgs.length - 1; i >= 0; i--) {
        const msg = allMsgs[i];
        if (msg.character.id !== character.id) continue;
        if (normalizeTimelineId(msg.timelineId) !== normTimeline) continue;
        if (!msg.characterAppearance) {
            return msg;
        }
    }
    return undefined;
}

function resolveClothingWearingStatus(
    character: Character,
    interactionData: InteractionData,
    characterIdArray: string[],
    textArray: string[],
    combinationCache: CombinationCache,
    timelineId?: number,
): Record<string, boolean> {
    const prevMsg = findLatestMessage(interactionData, character, undefined, timelineId)?.message;
    const activeAppearance = prevMsg?.characterAppearance;
    const effectiveClothingsOwner = activeAppearance ?? character;
    const clothings = effectiveClothingsOwner.clothings;
    if (!clothings || clothings.length === 0) return {};

    const coLocatedProtagonists = getCoLocatedProtagonists(interactionData, character, timelineId);
    const protagonistIds = coLocatedProtagonists.map(p => p.id);
    const characterId = character.id;

    // When not transfigured, ensure we read from the latest message that had no characterAppearance field
    const statusSourceMsg = activeAppearance
        ? prevMsg
        : (findLatestUntransfiguredMessage(interactionData, character, timelineId) ?? prevMsg);
    const prevStatus = statusSourceMsg?.characterClothingWearingStatuses ?? {};

    const status: Record<string, boolean> = {};

    for (const clothing of clothings) {
        if (clothing.id in prevStatus) {
            status[clothing.id] = prevStatus[clothing.id];
        } else {
            const prob = clothing.initialWearingProbability ?? 1;
            status[clothing.id] = prob >= 1 ? true : prob <= 0 ? false : Math.random() < prob;
        }

        if (clothing.regularExpressionActivationTriggers && clothing.regularExpressionActivationTriggers.length > 0) {
            const activated = doesAnyTriggerMatchCached(
                clothing.regularExpressionActivationTriggers,
                characterIdArray,
                textArray,
                characterId,
                protagonistIds,
                '',
                combinationCache,
            );
            if (activated) status[clothing.id] = true;
        }

        if (clothing.regularExpressionDeactivationTriggers && clothing.regularExpressionDeactivationTriggers.length > 0) {
            const deactivated = doesAnyTriggerMatchCached(
                clothing.regularExpressionDeactivationTriggers,
                characterIdArray,
                textArray,
                characterId,
                protagonistIds,
                '',
                combinationCache,
            );
            if (deactivated) status[clothing.id] = false;
        }
    }

    return status;
}

function getVisibleClothingDescriptions(
    clothings: Clothing[],
    wearingStatus: Record<string, boolean>,
): string[] {
    if (!clothings || clothings.length === 0) return [];

    const coveredIds = new Set<string>();
    const clothingMap = new Map<string, Clothing>();
    for (const c of clothings) {
        clothingMap.set(c.id, c);
    }

    for (const clothing of clothings) {
        if (!wearingStatus[clothing.id]) continue;
        const queue = [...clothing.clothingIdBindings];
        while (queue.length > 0) {
            const boundId = queue.shift();
            if (boundId === undefined) break;
            if (coveredIds.has(boundId)) continue;
            coveredIds.add(boundId);
            const boundClothing = clothingMap.get(boundId);
            if (boundClothing) {
                for (const transitiveBound of boundClothing.clothingIdBindings) {
                    if (!coveredIds.has(transitiveBound)) queue.push(transitiveBound);
                }
            }
        }
    }

    const visible: string[] = [];
    for (const clothing of clothings) {
        if (!wearingStatus[clothing.id]) continue;
        if (coveredIds.has(clothing.id)) continue;
        if (clothing.description) visible.push(clothing.description);
    }

    return visible;
}

export interface LocationVisitSegment {
    characterId: string;
    locationId: string;
    nextLocationId?: string;
    startIdx: number;
    endIdx: number;
    lastMessageId: string;
}

export function detectUnsummarizedLocationDepartures(
    interactionData: InteractionData,
    character: Character,
    modelId: string,
    timelineId?: number,
): LocationVisitSegment[] {
    const histories = interactionData.interactionHistories || {};
    const protagonistIds = interactionData.protagonistIds;
    const maxTimeline = getMaxCharacterTimelineId(interactionData, character.id);
    const resolvedTimeline = timelineId !== undefined ? normalizeTimelineId(timelineId) : maxTimeline;
    if (protagonistIds.includes(character.id) && resolvedTimeline === maxTimeline) return [];

    const latest = findLatestMessage(interactionData, character, undefined, resolvedTimeline);
    const currentLocationId = latest?.locationId;

    const globalHistory = Object.values(histories).flat().sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);
    const segments: LocationVisitSegment[] = [];

    for (const [locationId, messages] of Object.entries(histories)) {
        if (locationId === currentLocationId) continue;

        const charMessages = messages.filter(
            m =>
                m.character.id === character.id &&
                normalizeTimelineId(m.timelineId) === resolvedTimeline &&
                isTextMessage(m)
        );
        if (charMessages.length === 0) continue;

        const lastMsg = charMessages[charMessages.length - 1];
        const existingSummary = (lastMsg as ChatMessage).modelInteractionTextSummaries?.[modelId];
        if (existingSummary) continue;

        const startIdx = globalHistory.findIndex(m => m.id === charMessages[0].id);
        const endIdx = globalHistory.findIndex(m => m.id === lastMsg.id);

        if (startIdx !== -1 && endIdx !== -1) {
            segments.push({
                characterId: character.id,
                locationId,
                nextLocationId: currentLocationId,
                startIdx,
                endIdx,
                lastMessageId: lastMsg.id,
            });
        }
    }

    return segments;
}

function buildPromptContext(
    interactionData: InteractionData,
    character: Character,
    knownNames: Record<string, Record<string, boolean>>,
    allPromptBlocks: PromptBlock[],
    modelId: string,
    existingCharacterText: string,
    delimiters: PromptDelimiters,
    allRawInteractionDataShells?: RawInteractionData[],
    explicitTimelineId?: number,
): PromptBuildContext {
    const resolvedTimelineId = explicitTimelineId !== undefined
        ? normalizeTimelineId(explicitTimelineId)
        : getMaxCharacterTimelineId(interactionData, character.id);
    const unconsciousHiddenIds = getUnconsciousHiddenMessageIds(interactionData, character, resolvedTimelineId);
    const localHistory = getLocalMessageHistory(
        interactionData,
        character,
        ['chat', 'whisper', 'tool'],
        undefined,
        resolvedTimelineId,
    ).filter(m => !unconsciousHiddenIds.has(m.id));
    const participants = interactionData.participants;
    const coLocatedProtagonists = getCoLocatedProtagonists(interactionData, character, resolvedTimelineId);
    const coLocatedParticipants = getCoLocatedParticipants(interactionData, character, resolvedTimelineId);
    const protagonistIds = new Set(coLocatedProtagonists.map(p => p.id));
    const characterId = character.id;
    const characterParticipantId = getParticipantId(character, participants);
    const characterParticipantTag = getParticipantTag(character, participants, resolvedTimelineId);
    const characterHandle = getResolvedDisplayName(
        character,
        { participants, knownNames, characterId, timelineId: resolvedTimelineId, interactionData },
        undefined,
        resolvedTimelineId,
    );
    const characterName = character.name;
    const profile = interactionData.profile;
    const tools = getEnabledTools(character, profile);

    const participantScopeModes = profile?.participantScopeModes ?? { 'Character Name': 'coLocated', 'System Prompt': 'coLocated', 'Think Prompt': 'coLocated' };
    const participantInsertionModes = profile?.participantInsertionModes ?? { 'Character Name': 'dynamic', 'System Prompt': 'dynamic', 'Think Prompt': 'dynamic' };
    const participantsKnownNamesLimits = profile?.participantsKnownNamesLimits ?? { 'Character Name': -1, 'System Prompt': -1, 'Think Prompt': -1 };
    const minimalVolatileCacheMode = profile?.minimalVolatileCacheMode ?? false;

    const msgLocationMap = new Map<string, string>();
    for (const [locId, messages] of Object.entries(interactionData.interactionHistories || {})) {
        for (const m of messages) msgLocationMap.set(m.id, locId);
    }

    const currentLocationId = getCurrentLocationId(interactionData, character, resolvedTimelineId);
    const locs = interactionData.locations;
    const currentLocation = currentLocationId && locs ? locs.find(l => l.id === currentLocationId) : undefined;

    const characterIdArray: string[] = [];
    const textArray: string[] = [];
    const locationIdArray: (string | undefined)[] = [];
    const msgTimestampArray: number[] = [];

    for (const msg of localHistory) {
        if ((isTextMessage(msg) || msg.messageType === 'tool') && isMessageVisibleTo(msg, characterId, resolvedTimelineId)) {
            const isSelf =
                msg.character.id === characterId &&
                normalizeTimelineId(msg.timelineId) === resolvedTimelineId;
            if (msg.messageType === 'tool' && !isSelf) continue;

            characterIdArray.push(msg.character.id);
            locationIdArray.push(msgLocationMap.get(msg.id));
            msgTimestampArray.push(msg.firstCreatedTimestamp || 0);
            let text = (msg as TextMessage | ToolMessage).text;
            if (!isSelf) {
                text = sanitizeThinkingSyntax(text);
            }
            textArray.push(sanitizeToolSyntax(text, (msg as ChatMessage).toolExecutionResults, true));
        }
    }

    const combinationCache: CombinationCache = {};

    const allTransports = interactionData.transports || [];
    const transportHistories = interactionData.transportHistories || {};
    const transportIdArray: (string[] | undefined)[] = [];

    if (allTransports.length > 0 && characterIdArray.length > 0) {
        const protagonistIdList = [...protagonistIds];
        for (let step = 0; step < characterIdArray.length; step++) {
            const stepLocId = locationIdArray[step] ?? currentLocationId;
            const stepTimestamp = msgTimestampArray[step];
            const sliceCharIds = characterIdArray.slice(0, step + 1);
            const sliceTexts = textArray.slice(0, step + 1);
            const stepSearchSpace = sliceTexts.join('\n');
            const stepCombinationCache: CombinationCache = {};

            const parkedLocationByTransportAtStep = new Map<string, string>();
            for (const [transId, tms] of Object.entries(transportHistories)) {
                for (const tm of tms || []) {
                    if (!tm || !tm.locationId) continue;
                    if (!stepTimestamp || !tm.firstCreatedTimestamp || tm.firstCreatedTimestamp <= stepTimestamp) {
                        parkedLocationByTransportAtStep.set(transId, tm.locationId);
                    }
                }
            }

            const activeStepTransportIds: string[] = [];
            for (const tr of allTransports) {
                const parkedLocId = parkedLocationByTransportAtStep.get(tr.id);
                if (stepLocId && parkedLocId && parkedLocId !== stepLocId) {
                    continue;
                }
                const isActiveAtStep = isEntityActiveWithCache(
                    tr.regularExpressionActivationTriggers,
                    tr.regularExpressionDeactivationTriggers,
                    tr.regularExpressionExclusionActivationTriggers,
                    tr.regularExpressionExclusionDeactivationTriggers,
                    sliceCharIds,
                    sliceTexts,
                    characterId,
                    protagonistIdList,
                    stepSearchSpace,
                    stepCombinationCache,
                );
                if (isActiveAtStep) {
                    activeStepTransportIds.push(tr.id);
                }
            }
            transportIdArray.push(activeStepTransportIds);
        }
    }

    const numberOfMessagesByParticipant = localHistory.filter(
        msg =>
            msg.character.id === characterId &&
            normalizeTimelineId(msg.timelineId) === resolvedTimelineId &&
            (isTextMessage(msg) || msg.messageType === 'tool')
    ).length;

    return {
        interactionData,
        character,
        timelineId: resolvedTimelineId,
        knownNames,
        modelId,
        allPromptBlocks,
        existingCharacterText,
        localHistory,
        participants,
        coLocatedProtagonists,
        coLocatedParticipants,
        protagonistIds,
        characterId,
        characterParticipantId,
        characterParticipantTag,
        characterHandle,
        characterName,
        profile,
        tools,
        participantScopeModes,
        participantInsertionModes,
        participantsKnownNamesLimits,
        minimalVolatileCacheMode,
        currentLocation,
        currentLocationId,
        characterIdArray,
        textArray,
        locationIdArray,
        transportIdArray,
        combinationCache,
        numberOfMessagesByParticipant,
        delimiters,
        allRawInteractionDataShells,
    };
}

function getParticipantsForScopeAndInsertion(
    ctx: PromptBuildContext,
    scope: participantScopeMode,
    insertion: participantInsertionMode
): Character[] {
    let candidates: Character[];
    if (scope === 'current') {
        candidates = ctx.participants.filter(p => p.id === ctx.characterId);
    } else if (scope === 'coLocated') {
        const coLocatedIds = new Set(ctx.coLocatedParticipants.map(p => p.id));
        coLocatedIds.add(ctx.characterId);
        candidates = ctx.participants.filter(p => coLocatedIds.has(p.id));
    } else {
        candidates = ctx.participants;
    }

    if (insertion === 'static') return candidates;

    const currentLocationId = ctx.currentLocationId;
    if (!currentLocationId) {
        // No location data: the best available signal for "has appeared" is who has spoken in this character's visible history.
        const speakerIds = new Set(
            ctx.localHistory
                .filter(m => isTextMessage(m) && isMessageVisibleTo(m, ctx.characterId, ctx.timelineId))
                .map(m => m.character.id)
        );
        return candidates.filter(p => p.id === ctx.characterId || speakerIds.has(p.id));
    }

    const locationHistory = ctx.interactionData.interactionHistories?.[currentLocationId] || [];

    // "Arrival" = the last time this character spoke somewhere else (-1 if never). Anyone who has spoken here since then counts as present.
    // (Using the character's own latest message here would drop people who spoke before it, so presence would flicker every turn.)
    let arrivalTimestamp = -1;
    for (const [locationId, messages] of Object.entries(ctx.interactionData.interactionHistories || {})) {
        if (locationId === currentLocationId) continue;
        for (const m of messages) {
            if (
                m.character.id === ctx.characterId &&
                normalizeTimelineId(m.timelineId) === ctx.timelineId &&
                m.firstCreatedTimestamp > arrivalTimestamp
            ) {
                arrivalTimestamp = m.firstCreatedTimestamp;
            }
        }
    }

    return candidates.filter(p => {
        if (p.id === ctx.characterId) return true;
        const talked = locationHistory.some(m =>
            m.character.id === p.id &&
            (m.messageType === 'chat' || m.messageType === 'whisper') &&
            m.firstCreatedTimestamp > arrivalTimestamp
        );
        return talked;
    });
}

function getEffectiveAppearanceCharacter(
    participant: Character,
    ctx: PromptBuildContext,
    selfAppearanceOverride?: Character,
): Character {
    if (participant.id === ctx.characterId && selfAppearanceOverride) {
        return selfAppearanceOverride;
    }
    const targetTimeline = participant.id === ctx.characterId ? ctx.timelineId : undefined;
    const latest = findLatestMessage(ctx.interactionData, participant, undefined, targetTimeline)?.message;
    return latest?.characterAppearance ?? participant;
}

function buildCharacterTagsText(
    ctx: PromptBuildContext,
    scope: participantScopeMode,
    insertion: participantInsertionMode,
    limit?: number,
    selfAppearanceOverride?: Character,
): { tags: string[]; tagsWithDescriptions: string[] } {
    const tags: string[] = [];
    const tagsWithDescriptions: string[] = [];
    const actuallyPresentParticipants = getParticipantsForScopeAndInsertion(ctx, scope, insertion);

    for (const participant of actuallyPresentParticipants) {
        const displayName = getDisplayName(
            participant,
            ctx,
            limit,
            participant.id === ctx.characterId ? ctx.timelineId : undefined,
        );
        tags.push(`- ${displayName}`);
        let desc = `- **${displayName}**`;
        const effectiveAppearanceChar = getEffectiveAppearanceCharacter(participant, ctx, selfAppearanceOverride);
        if (effectiveAppearanceChar.appearancePrompt) {
            const replacedDesc = resolveInnerText(effectiveAppearanceChar.appearancePrompt, ctx, ctx.delimiters);
            const indentedText = replacedDesc.split('\n').map(line => `${line}`).join('\n');
            desc += `\n${indentedText}`;
        } else {
            desc += '\nNo description available.';
        }
        tagsWithDescriptions.push(desc);
    }

    return { tags, tagsWithDescriptions };
}

function buildReachableLocationsText(ctx: PromptBuildContext): { names: string[]; withDescriptions: string[] } {
    const names = buildLocationsArray(ctx, ctx.delimiters, 'reachable', undefined, false);
    const withDescriptions = buildLocationsArray(ctx, ctx.delimiters, 'reachable', undefined, true);
    return { names, withDescriptions };
}

function buildAppearanceText(
    ctx: PromptBuildContext,
    wearingStatus: Record<string, boolean>,
    scope: participantScopeMode,
    insertion: participantInsertionMode,
    limit?: number,
    selfAppearanceOverride?: Character,
): string {
    const lines: string[] = [];
    const selfEffectiveChar = getEffectiveAppearanceCharacter(ctx.character, ctx, selfAppearanceOverride);
    const hasAnyAppearance =
        ctx.participants.some(p => getEffectiveAppearanceCharacter(p, ctx, selfAppearanceOverride).appearancePrompt) ||
        (selfEffectiveChar.clothings && selfEffectiveChar.clothings.length > 0);
    if (!hasAnyAppearance) return '';

    const participantsToRender = getParticipantsForScopeAndInsertion(ctx, scope, insertion);
    if (participantsToRender.length === 0) return '';

    for (const participant of participantsToRender) {
        const effectiveAppearanceChar = getEffectiveAppearanceCharacter(participant, ctx, selfAppearanceOverride);
        const appearancePrompt = effectiveAppearanceChar.appearancePrompt;
        if (!appearancePrompt) continue;
        const displayName = getDisplayName(
            participant,
            ctx,
            limit,
            participant.id === ctx.characterId ? ctx.timelineId : undefined,
        );
        const finalAppearancePrompt = resolveInnerText(appearancePrompt, ctx, ctx.delimiters);
        const roleStr = displayName;
        const appearanceText = `${ctx.delimiters.blockStart(roleStr)}${finalAppearancePrompt}${ctx.delimiters.blockEnd}`;
        lines.push(appearanceText);
    }

    const visibleClothingDescriptions = getVisibleClothingDescriptions(selfEffectiveChar.clothings ?? [], wearingStatus);
    if (visibleClothingDescriptions.length > 0) {
        const clothingLines = visibleClothingDescriptions.map(desc => {
            const replaced = resolveInnerText(desc, ctx, ctx.delimiters);
            return `${ctx.delimiters.blockStart('system')}${replaced}${ctx.delimiters.blockEnd}`;
        });
        lines.push(...clothingLines);
    }

    return lines.join('\n');
}

function buildSystemPromptText(
    ctx: PromptBuildContext,
    scope: participantScopeMode,
    insertion: participantInsertionMode,
    limit: number | undefined = ctx.participantsKnownNamesLimits['System Prompt'],
): string {
    const lines: string[] = [];
    const participantsToRender = getParticipantsForScopeAndInsertion(ctx, scope, insertion);

    for (const p of participantsToRender) {
        if (!p.systemPrompt) continue;
        const replaced = resolveInnerText(p.systemPrompt, ctx, ctx.delimiters);
        const label = getResolvedDisplayName(
            p,
            ctx,
            limit,
            p.id === ctx.characterId ? ctx.timelineId : undefined,
        );
        lines.push(`${label} Prompt: ${replaced}`);
    }

    return lines.join('\n');
}

function buildThinkPromptText(
    ctx: PromptBuildContext,
    scope: participantScopeMode,
    insertion: participantInsertionMode,
    limit: number | undefined = ctx.participantsKnownNamesLimits['Think Prompt'],
): string {
    const lines: string[] = [];
    const participantsToRender = getParticipantsForScopeAndInsertion(ctx, scope, insertion);

    for (const p of participantsToRender) {
        if (!p.thinkPrompt) continue;
        const replaced = resolveInnerText(p.thinkPrompt, ctx, ctx.delimiters);
        if (p.id === ctx.characterId) {
            lines.push(replaced);
        } else {
            lines.push(`I am keeping this in mind as ${getResolvedDisplayName(p, ctx, limit)}: ${replaced}`);
        }
    }

    return lines.join('\n');
}

// One rule per line, core identity rule first. Kept short and positive so it works for small and large models alike.
// Stagnation handling lives in the Anti-Repetition Nudge, and empty/deviating output should be handled by retry/regeneration in code,
// so those are intentionally not part of this block.
function buildMetaThinkText(ctx: PromptBuildContext): string {
    const self = ctx.characterHandle;
    return [
        `I will respond as ${self} alone, with this character's own words, actions and thoughts.`,
        `I will leave other characters' dialogue and actions for them to write, and treat anything I guess about them as a guess.`,
        `I will keep my knowledge to what ${self} could know or perceive, and stay consistent with the prompts and conversation so far. Any small detail I invent will fit what is already established.`,
        `I will write in the language of the conversation so far, or in the language of the prompts when the conversation is just beginning.`,
        `I will match the vocabulary, grammar, formality and verbosity ${self} would naturally use.`,
        `I will react to what others say or do toward me, including being ignored, in a way that fits my character.`,
        `I will always write a reply; when my character stays silent, I will show it through a brief action or reaction.`,
    ].join('\n');
}

// How to use private thoughts. The tool message mode line is only added when that mode is available.
function buildThinkInstructionsText(canEnterToolMessageMode: boolean): string {
    const lines = ["I will begin my reply by thinking privately between {{imperceptibleStart}} and {{imperceptibleEnd}}, closing each marker I open."];
    if (canEnterToolMessageMode) lines.push("When I want to enter tool message mode, I will place the tool call ahead of my thoughts.");
    lines.push(
`I will aways start my internal thoughts with {{imperceptibleStart}} and and must always end with {{imperceptibleEnd}} markers. This is for:
* Deciding if the conversation becomes repetitive by looking the whole conversation history. If it is, then decide if to expand or vary the current topic or create a new one in the next response.
* Analyze if the conversation have repetitive phrase, words or structural patterns and think about on how to mitigate or paraphrase them in the next response.
* Thinking about actions, tasks, memories, behaviours, knowledge, identities and many others.
* Thinking about non-verbal communication, hidden meanings and many others.
* Thinking about to either escalate, deescalate or maintain things. 
* Thinking to involve myself or others.
* Thinking about the observations.`
    );
    return lines.join('\n');
}

async function buildDialoguePromptText(ctx: PromptBuildContext): Promise<string> {
    const dialogueSearchSpace = buildDialogueSearchSpace(ctx.textArray);
    const evalContext: TriggerEvaluationContext = {
        characterIdArray: ctx.characterIdArray,
        textArray: ctx.textArray,
        selectedCharacterId: ctx.characterId,
        protagonistIds: Array.from(ctx.protagonistIds),
        fallbackSearchSpace: dialogueSearchSpace,
        combinationCache: ctx.combinationCache,
    };

    const activeContents = await collectActiveDialoguePromptContent(
        ctx.character.dialoguePrompts,
        evalContext,
        {
            useEmbedding: ctx.character.useEmbeddingModelForDialoguePrompts,
            retrievalConfiguration: ctx.character.dialogueRetrievalConfiguration,
            queryText: dialogueSearchSpace,
        }
    );
    if (activeContents.length === 0) return '';

    const lines: string[] = [];
    for (const content of activeContents) {
        lines.push(resolveInnerText(content, ctx, ctx.delimiters));
    }
    return lines.join('\n');
}

async function buildKnowledgePromptText(ctx: PromptBuildContext): Promise<string> {
    const allKnowledgePrompts = ctx.character.knowledgePrompts || [];
    if (allKnowledgePrompts.length === 0) return '';

    const activePrompts = allKnowledgePrompts.filter(kp =>
        isEntityActiveWithCache(
            kp.regularExpressionActivationTriggers,
            kp.regularExpressionDeactivationTriggers,
            kp.regularExpressionExclusionActivationTriggers,
            kp.regularExpressionExclusionDeactivationTriggers,
            ctx.characterIdArray,
            ctx.textArray,
            ctx.characterId,
            [...ctx.protagonistIds],
            ctx.textArray.join('\n'),
            ctx.combinationCache
        )
    );
    if (activePrompts.length === 0) return '';

    if (ctx.character.useEmbeddingModelForKnowledgePrompts && ctx.character.knowledgeRetrievalConfiguration) {
        const queryText = ctx.textArray.join('\n');
        if (queryText) {
            const queryVector = await embeddingEngine.embed(queryText);
            if (queryVector) {
                const items: RetrievableItem[] = activePrompts.map(kp => ({
                    id: kp.id,
                    name: kp.name,
                    text: kp.text,
                    embedding: kp.embedding,
                    firstCreatedTimestamp: kp.firstCreatedTimestamp
                }));

                const results = await retrieveRelevantContext(
                    queryVector,
                    queryText,
                    items,
                    ctx.character.knowledgeRetrievalConfiguration
                );

                if (results.length > 0) {
                    return resolveInnerText(results.map(r => r.text).join('\n---\n'), ctx, ctx.delimiters);
                }
            }
        }
    }

    const validPrompts = activePrompts.filter(kp => kp.text && kp.text.length > 0);
    if (validPrompts.length === 0) return '';

    const joinedText = validPrompts.map(kp => kp.text).join('\n---\n');
    return resolveInnerText(joinedText, ctx, ctx.delimiters);
}

async function buildMemoryPromptText(ctx: PromptBuildContext): Promise<string> {
    const coLocatedIds = new Set(ctx.coLocatedParticipants.map(p => p.id));
    coLocatedIds.add(ctx.characterId);

    const socialHistoryText = ctx.localHistory
        .filter(m => (isTextMessage(m) || m.messageType === 'tool') && coLocatedIds.has(m.character.id))
        .map(m => {
            const isSelf =
                m.character.id === ctx.characterId &&
                normalizeTimelineId(m.timelineId) === ctx.timelineId;
            let text = (m as TextMessage | ToolMessage).text;
            if (!isSelf) {
                text = sanitizeThinkingSyntax(text);
            }
            const cleanText = sanitizeToolSyntax(text, (m as ChatMessage).toolExecutionResults, true);
            return `[${m.character.name}]: ${cleanText}`;
        })
        .join('\n');

    const retrieved = await retrieveEligibleMemories(
        ctx.character,
        ctx.interactionData,
        socialHistoryText,
        ctx.allRawInteractionDataShells || [],
        ctx.knownNames,
    );

    if (!retrieved) return '';
    return resolveInnerText(retrieved, ctx, ctx.delimiters);
}

async function buildStarterPromptText(ctx: PromptBuildContext): Promise<string> {
    const allStarterPrompts = ctx.character.starterPrompts || [];
    if (!allStarterPrompts || allStarterPrompts.length === 0) return '';

    const activePrompts = allStarterPrompts.filter(sp =>
        isEntityActiveWithCache(
            sp.regularExpressionActivationTriggers,
            sp.regularExpressionDeactivationTriggers,
            sp.regularExpressionExclusionActivationTriggers,
            sp.regularExpressionExclusionDeactivationTriggers,
            ctx.characterIdArray,
            ctx.textArray,
            ctx.characterId,
            [...ctx.protagonistIds],
            ctx.textArray.join('\n'),
            ctx.combinationCache
        )
    );
    if (activePrompts.length === 0) return '';

    if (ctx.character.useEmbeddingModelForStarterPrompts && ctx.character.starterPromptRetrievalConfiguration) {
        const preArrivalHistory = getLatestLocalLocationMessageHistory(ctx.interactionData, characterExternalTextMessageTypes);

        if (preArrivalHistory.length > 0) {
            const historyText = preArrivalHistory
                .map(m => {
                    const isSelf =
                        m.character.id === ctx.characterId &&
                        normalizeTimelineId(m.timelineId) === ctx.timelineId;
                    let text = (m as TextMessage).text;
                    if (!isSelf) {
                        text = sanitizeThinkingSyntax(text);
                    }
                    return `[${m.character.name}]: ${sanitizeToolSyntax(text, (m as ChatMessage).toolExecutionResults, true)}`;
                })
                .join('\n');

            const queryVector = await embeddingEngine.embed(historyText);
            if (queryVector) {
                const items: RetrievableItem[] = activePrompts.map(sp => ({
                    id: sp.id,
                    name: sp.name,
                    text: sp.text,
                    embedding: sp.embedding,
                    firstCreatedTimestamp: sp.firstCreatedTimestamp
                }));

                const results = await retrieveRelevantContext(
                    queryVector,
                    historyText,
                    items,
                    ctx.character.starterPromptRetrievalConfiguration
                );

                if (results.length > 0) {
                    const selectedPrompt = activePrompts.find(p => p.id === results[0].id) || activePrompts[0];
                    if (selectedPrompt.skipProbability > 0 && Math.random() < selectedPrompt.skipProbability) {
                        return '';
                    }
                    return resolveInnerText(results[0].text, ctx, ctx.delimiters);
                }
            }
        }
    }

    const validPrompts = activePrompts.filter(sp => sp.text && sp.text.length > 0);
    if (validPrompts.length === 0) return '';

    let totalWeight = 0;
    for (const sp of validPrompts) totalWeight += (sp.weight > 0 ? sp.weight : 1);

    if (totalWeight > 0) {
        let roll = Math.random() * totalWeight;
        let selectedPrompt = validPrompts[0];
        for (const sp of validPrompts) {
            const w = sp.weight > 0 ? sp.weight : 1;
            roll -= w;
            if (roll <= 0) {
                selectedPrompt = sp;
                break;
            }
        }
        if (selectedPrompt.skipProbability > 0 && Math.random() < selectedPrompt.skipProbability) {
            return '';
        }
        return resolveInnerText(selectedPrompt.text, ctx, ctx.delimiters);
    }

    return '';
}

function buildLocationText(ctx: PromptBuildContext): { basic: string; withDescription: string; images: EntityImageRef[] } {
    const images: EntityImageRef[] = [];
    const location = ctx.currentLocation;
    if (!location) return { basic: '', withDescription: '', images: [] };

    const locationName = resolveInnerText(location.name || 'Unknown Location', ctx, ctx.delimiters);

    const basicLines: string[] = [];
    basicLines.push(`Current Location: ${locationName}`);

    if (location.ownerIdBindings && location.ownerIdBindings.length > 0) {
        // Display names go through the known-names system so owners the character has not met are not revealed by their real name.
        const ownerNames = location.ownerIdBindings
            .map(rawId => {
                const parsed = parseCharacterTimelineKey(rawId);
                const participant = ctx.participants.find(p => p.id === parsed.characterId);
                const resolvedTimelineId = parsed.explicitBaseTimeline ? undefined : parsed.timelineId;
                return participant ? { participant, timelineId: resolvedTimelineId } : null;
            })
            .filter((entry): entry is { participant: Character; timelineId: number | undefined } => entry !== null)
            .map(({ participant, timelineId }) =>
                getFullDisplayName(
                    participant,
                    ctx.participants,
                    ctx.knownNames,
                    ctx.characterId,
                    timelineId,
                    ctx.timelineId,
                    ctx.interactionData,
                )
            );
        if (ownerNames.length > 0) basicLines.push(`This location is owned by: ${joinInlineList(ownerNames)}.`);
    }

    const reachable = getReachableLocationsByCharacter(ctx.interactionData, ctx.character, undefined, ctx.timelineId);
    if (reachable.length > 0) {
        const reachableNames = reachable.map(r => resolveInnerText(r.name || 'Unknown Location', ctx, ctx.delimiters));
        basicLines.push(`From ${locationName}, I can travel to: ${joinInlineList(reachableNames)}.`);
    }

    const withDescLines: string[] = [];
    withDescLines.push(`Current Location: ${locationName}`);
    if (location.text) {
        const replacedLocationText = resolveInnerText(location.text, ctx, ctx.delimiters);
        withDescLines.push(location.useBase64Encoding ? encodeBase64PromptText(replacedLocationText) : replacedLocationText);
    }

    if (location.images && location.images.length > 0) {
        for (const img of location.images) images.push({ entityId: location.id, filename: img });
    }

    return {
        basic: basicLines.join('\n'),
        withDescription: withDescLines.join('\n'),
        images
    };
}

function buildInventoryTextFromState(
    latestInventory?: Inventory,
    activeToolActions?: ActiveToolActions,
    physicalKeyIds?: string[],
    remoteKeyIds?: string[],
): string {
    const lines: string[] = [];
    const now = Date.now();
    const userInventoryEntries: string[] = [];

    let notes: Record<string, string> = activeToolActions?.notes ? { ...activeToolActions.notes } : {};
    let timers: { name: string; targetTimestamp: number }[] = activeToolActions?.timers ? [...activeToolActions.timers] : [];
    let stopwatches: { name: string; startTimestamp: number; pausedElapsedMs?: number }[] = activeToolActions?.stopwatches ? [...activeToolActions.stopwatches] : [];
    const schedules = activeToolActions?.schedules ? [...activeToolActions.schedules] : [];

    if (latestInventory && Object.keys(latestInventory).length > 0) {
        for (const [key, value] of Object.entries(latestInventory)) {
            if (key === 'notes') {
                if (Object.keys(notes).length === 0) {
                    try { notes = JSON.parse(value as string); } catch {}
                }
            } else if (key === 'timers') {
                if (timers.length === 0) {
                    try { timers = JSON.parse(value as string); } catch {}
                }
            } else if (key === 'stopwatches') {
                if (stopwatches.length === 0) {
                    try { stopwatches = JSON.parse(value as string); } catch {}
                }
            } else {
                userInventoryEntries.push(`${key}: ${value}`);
            }
        }
    }

    if (userInventoryEntries.length > 0) {
        lines.push(`[Current Inventory]\n${userInventoryEntries.join('\n')}`);
    }

    if (physicalKeyIds && physicalKeyIds.length > 0) {
        lines.push(`[Physical Keys]\n${physicalKeyIds.join('\n')}`);
    }

    if (remoteKeyIds && remoteKeyIds.length > 0) {
        lines.push(`[Remote Keys]\n${remoteKeyIds.join('\n')}`);
    }

    const noteEntries = Object.entries(notes);
    if (noteEntries.length > 0) {
        const formattedNotes = noteEntries.map(([k, v]) => `${k}: ${v}`).join('\n');
        lines.push(`[Active Notes]\n${formattedNotes}`);
    }

    if (timers.length > 0) {
        const timerStatuses = timers.map(t => {
            const remaining = t.targetTimestamp - now;
            return remaining <= 0 ? `${t.name}: EXPIRED` : `${t.name}: ${formatDuration(remaining)} remaining`;
        });
        lines.push(`[Active Timers]\n${timerStatuses.join('\n')}`);
    }

    if (stopwatches.length > 0) {
        const swStatuses = stopwatches.map(s => {
            const elapsed = s.pausedElapsedMs !== undefined ? s.pausedElapsedMs : now - s.startTimestamp;
            const status = s.pausedElapsedMs !== undefined ? 'PAUSED' : 'RUNNING';
            return `${s.name}: ${formatDuration(elapsed)} (${status})`;
        });
        lines.push(`[Active Stopwatches]\n${swStatuses.join('\n')}`);
    }

    if (schedules.length > 0) {
        const scheduleStatuses = schedules.map(s => {
            const remaining = s.triggerTimestamp - now;
            return `${s.name}: ${remaining <= 0 ? 'DUE' : `${formatDuration(remaining)} remaining`} -> ${s.action}`;
        });
        lines.push(`[Active Schedules]\n${scheduleStatuses.join('\n')}`);
    }

    return lines.join('\n');
}

function buildToolInstructionText(enabledToolNames: string[]): string {
    const lines: string[] = [];
    const haveTools = enabledToolNames.length > 0;
    const availableToolString = haveTools ? "Available tools: {{tools}}" : 'Currently, all of my tools are disabled.';
    lines.push(`${toolUsageInstructions} ${availableToolString}.`);
    if (haveTools) lines.push(`When I start my response with a tool call like {{toolCallStart}}{"name": "tool_name", ...}{{toolCallEnd}}, I will activate tool message mode where the whole message text is only visible to me.`);
    return lines.join('\n');
}

function buildToolMessageInstructionText(): string {
    return toolMessageModeInstructions;
}

function buildFatigueText(
    chatStaminaRatio: number,
    actionStaminaRatio: number,
    totalStaminaRatio: number
): string {
    return getFatigueContext(chatStaminaRatio, actionStaminaRatio, totalStaminaRatio);
}

function buildParagraphCountInstructionsText(
    currentChatStamina: number,
    effectiveMaxChatStamina: number
): string {
    if (currentChatStamina === undefined || effectiveMaxChatStamina === Number.POSITIVE_INFINITY) return '';
    const paragraphText = (currentChatStamina > 1) ? "paragraphs" : "paragraph";
    return `I understand that I can create a minimum of 1 paragraph and a maximum of {{currentChatStamina}} ${paragraphText}. If I exceed this, I will immediately and naturally stop creating new paragraphs.`;
}

function buildTimeElapsedText(msDifference: number): string {
    if (msDifference <= 1000) return 'It has been just now since the last message in the real world.';
    const timeStr = formatDuration(msDifference, { verbose: true, includeDays: true });
    return `It has been ${timeStr} since the last message in the real world. I may or may not acknowledge the time elapsed. I will update relevant information according to this information. For example, a previous time must be subtracted or added with the elapsed time to get current time.`;
}

// Scripts written without spaces between words (Chinese, Japanese, Thai, ...) cannot be split on whitespace,
// and the English stemmer and minimum word lengths below do not make sense for them.
const SPACELESS_SCRIPT_CLASS = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}';
const SPACELESS_SCRIPT_RE = new RegExp(`[${SPACELESS_SCRIPT_CLASS}]`, 'u');
const SPACELESS_RUN_RE = new RegExp(`[${SPACELESS_SCRIPT_CLASS}]+|[^${SPACELESS_SCRIPT_CLASS}\\s]+`, 'gu');
const SPACELESS_PUNCTUATION_RE = /[\p{P}\p{S}]+/gu;

const ESCAPED_HIDE_START = escapeSyntaxToken(hideStartString);
const ESCAPED_HIDE_END = escapeSyntaxToken(hideEndString);
const ESCAPED_SILENT_START = escapeSyntaxToken(silentStartString);
const ESCAPED_SILENT_END = escapeSyntaxToken(silentEndString);
const ESCAPED_INVISIBLE_START = escapeSyntaxToken(invisibleStartString);
const ESCAPED_INVISIBLE_END = escapeSyntaxToken(invisibleEndString);
const ESCAPED_IMPERCEPTIBLE_START = escapeSyntaxToken(imperceptibleStartString);
const ESCAPED_IMPERCEPTIBLE_END = escapeSyntaxToken(imperceptibleEndString);

const SPECIAL_MARKER_ALL_ESCAPED = `${ESCAPED_HIDE_START}${ESCAPED_HIDE_END}${ESCAPED_SILENT_START}${ESCAPED_SILENT_END}${ESCAPED_INVISIBLE_START}${ESCAPED_INVISIBLE_END}${ESCAPED_IMPERCEPTIBLE_START}${ESCAPED_IMPERCEPTIBLE_END}`;
const SPECIAL_MARKER_END_ESCAPED = `${ESCAPED_HIDE_END}${ESCAPED_SILENT_END}${ESCAPED_INVISIBLE_END}${ESCAPED_IMPERCEPTIBLE_END}`;

const MARKUP_PUNCTUATION_RE = new RegExp(`[*_~"“”‘’()[\\]{}.,!;:${SPECIAL_MARKER_ALL_ESCAPED}]`, 'g');

function stripSpecialMarkersAndThinkTokens(text: string): string {
    let result = text.replace(MARKUP_PUNCTUATION_RE, ' ');
    for (const { start, end } of getModelThinkTokenPairs()) {
        if (start) result = result.split(start.toLowerCase()).join(' ');
        if (end) result = result.split(end.toLowerCase()).join(' ');
    }
    return result;
}

const SENTENCE_BOUNDARY_RE = /(?<=[.!?])\s+|(?<=[\u3002\uFF01\uFF1F])\s*|\n+/;
const INNER_SENTENCE_SPLIT_RE = new RegExp(`((?<=[.!?]["'”’)\\]}${SPECIAL_MARKER_END_ESCAPED}]*)\\s+|(?<=[\u3002\uFF01\uFF1F][”’)\\]}${SPECIAL_MARKER_END_ESCAPED}]*)\\s*)`);

interface WordSegmenter {
    segment(input: string): Iterable<{ segment: string; isWordLike?: boolean }>;
}

const wordSegmenter: WordSegmenter | null = (() => {
    try {
        const SegmenterCtor = (Intl as unknown as {
            Segmenter?: new (locales?: string | string[], options?: { granularity: 'word' }) => WordSegmenter;
        }).Segmenter;
        return SegmenterCtor ? new SegmenterCtor(undefined, { granularity: 'word' }) : null;
    } catch {
        return null;
    }
})();

// Text without any spaceless-script character is split exactly as before (whitespace, optionally after
// stripping markup punctuation). Otherwise Intl.Segmenter finds the word boundaries, with a character-pair fallback.
function splitIntoWords(text: string, stripPunctuation = false): string[] {
    let lowered = text.toLowerCase();
    if (stripPunctuation) lowered = stripSpecialMarkersAndThinkTokens(lowered).replace(/\s+/g, ' ');
    if (!SPACELESS_SCRIPT_RE.test(lowered)) return stripPunctuation ? lowered.split(' ') : lowered.split(/\s+/);

    const words: string[] = [];
    if (wordSegmenter) {
        for (const part of wordSegmenter.segment(lowered)) {
            if (part.isWordLike) words.push(part.segment);
        }
        return words;
    }

    for (const chunk of lowered.replace(SPACELESS_PUNCTUATION_RE, ' ').split(/\s+/)) {
        for (const run of chunk.match(SPACELESS_RUN_RE) ?? []) {
            if (!SPACELESS_SCRIPT_RE.test(run)) {
                words.push(run);
                continue;
            }
            const chars = Array.from(run);
            if (chars.length <= 2) {
                words.push(run);
                continue;
            }
            for (let i = 0; i < chars.length - 1; i++) words.push(chars[i] + chars[i + 1]);
        }
    }
    return words;
}

// Spaceless-script words use a fixed floor of 2 characters (single characters are mostly particles); other words use minLength.
function hasMinWordLength(word: string, minLength: number): boolean {
    if (SPACELESS_SCRIPT_RE.test(word)) return Array.from(word).length >= 2;
    return word.length >= minLength;
}

function stemContentWord(word: string): string[] {
    return SPACELESS_SCRIPT_RE.test(word) ? [word] : getStemmedContentWords(word);
}

/** Total number of participants at the current location (`coLocatedParticipants` excludes self, so `+ 1`). */
function getTotalParticipantsAtLocation(ctx: PromptBuildContext): number {
    return ctx.coLocatedParticipants.length + 1;
}

/** Number of own messages to look into: total number of participants in that location multiplied by two. */
function getAntiRepetitionOwnMessageCount(ctx: PromptBuildContext): number {
    return getTotalParticipantsAtLocation(ctx) * 2;
}

// Written in the first person like the rest of the prompt blocks. lexicalWording completes "overall ...".
function buildLoopNudgeText(structural: boolean, lexical: boolean, lexicalWording: string): string {
    let nudgeText = 'I have noticed a narrative loop in my recent replies. ';
    if (structural) nudgeText += 'I have been repeating the same sentence structures and syntactic patterns. ';
    if (lexical) nudgeText += `My recent replies share too much overall ${lexicalWording}. `;
    nudgeText += 'I will break this pattern now by introducing a completely new action, shifting the emotional tone, advancing the dialogue or altering the environment, in a way that fits my character, and I will not reuse my recent mannerisms, phrases or sentence structures.';
    return nudgeText;
}

// Cross-character echo. Every character is the same model reading the others' replies, so a gesture or phrase one of them
// uses tends to turn up in the others' replies too. A phrase counts as echoed when a run of ECHO_PHRASE_WORDS words is in my
// latest reply and in one earlier reply of another character, and that character used it first: a phrase I used before
// them is mine, and one a protagonist used is shared ground that everyone may answer with. It matters once enough of my
// reply is made of such runs: a shared place name or a short quoted line stays well below the limits, a copied gesture or
// closing line does not.
const ECHO_PHRASE_WORDS = 6;
const ECHO_MIN_SHARED_WORDS = 12;
const ECHO_MIN_SHARED_RATIO = 0.08;
/** How far back my replies and the protagonists' lines are read to find out who used a phrase first. */
const ECHO_ORIGIN_LOOKBACK_MESSAGES = 200;
const ECHO_WORD_EDGE_RE = /^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu;

// Written in the first person like the rest of the prompt blocks. It names no one but this character.
function buildEchoNudgeText(self: string): string {
    return `I have noticed that other characters' recent replies and mine use the same wording and gestures. From now on I will use only the words, gestures, mannerisms, appearance and backstory that belong to ${self}, and I will not borrow phrases or details from other characters' replies.`;
}

function toEchoWords(text: string): string[] {
    return splitIntoWords(text, true)
        .map(word => word.replace(ECHO_WORD_EDGE_RE, ''))
        .filter(word => word.length > 0);
}

function collectEchoPhrases(words: string[]): Set<string> {
    const phrases = new Set<string>();
    for (let i = 0; i + ECHO_PHRASE_WORDS <= words.length; i++) {
        phrases.add(words.slice(i, i + ECHO_PHRASE_WORDS).join(' '));
    }
    return phrases;
}

/** How many of `words` sit inside a run of ECHO_PHRASE_WORDS words that is also in `phrases`. */
function countEchoedWords(words: string[], phrases: ReadonlySet<string>): number {
    const covered = new Array<boolean>(words.length).fill(false);
    for (let i = 0; i + ECHO_PHRASE_WORDS <= words.length; i++) {
        if (!phrases.has(words.slice(i, i + ECHO_PHRASE_WORDS).join(' '))) continue;
        for (let j = i; j < i + ECHO_PHRASE_WORDS; j++) covered[j] = true;
    }
    return covered.filter(Boolean).length;
}

/** A message before my latest reply, as the echo check sees it. */
interface EchoSource {
    /** 'self': one of my replies. 'shared': a line of an active protagonist. 'other': a reply of another character. */
    kind: 'self' | 'shared' | 'other';
    text: string;
}

/**
 * True when my latest reply leans on the wording of a single earlier reply by another character. `earlier` is oldest first.
 * A phrase does not count when an active protagonist used it, or when I used it before that character did.
 */
function hasCrossCharacterEcho(latestOwnText: string, earlier: readonly EchoSource[]): boolean {
    const latestWords = toEchoWords(latestOwnText);
    if (latestWords.length < ECHO_PHRASE_WORDS) return false;
    const latestPhrases = collectEchoPhrases(latestWords);

    const sharedPhrases = new Set<string>();
    const myEarlierPhrases = new Set<string>();
    const borrowedPerReply: Set<string>[] = [];

    for (const source of earlier) {
        // Only the phrases that are also in my latest reply matter.
        const phrases = [...collectEchoPhrases(toEchoWords(source.text))].filter(phrase => latestPhrases.has(phrase));
        if (phrases.length === 0) continue;
        if (source.kind === 'self') {
            for (const phrase of phrases) myEarlierPhrases.add(phrase);
        } else if (source.kind === 'shared') {
            for (const phrase of phrases) sharedPhrases.add(phrase);
        } else {
            const borrowed = new Set(phrases.filter(phrase => !myEarlierPhrases.has(phrase)));
            if (borrowed.size > 0) borrowedPerReply.push(borrowed);
        }
    }

    for (const borrowed of borrowedPerReply) {
        // A protagonist line counts as shared ground whether it came before or after the other character's reply.
        for (const phrase of sharedPhrases) borrowed.delete(phrase);
        const shared = countEchoedWords(latestWords, borrowed);
        if (shared >= ECHO_MIN_SHARED_WORDS && shared / latestWords.length >= ECHO_MIN_SHARED_RATIO) return true;
    }
    return false;
}

function extractSingleSentenceShingles(sentence: string): Set<string> {
    const words = splitIntoWords(sentence, true)
        .filter(w => hasMinWordLength(w, 2))
        .flatMap(stemContentWord)
        .filter(w => !STOP_STEMS.has(w));

    const shingles = new Set<string>();
    if (words.length < 3) return shingles;

    for (let i = 0; i < words.length - 2; i++) {
        shingles.add(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
    }
    return shingles;
}

function calculateShingleJaccard(setA: ReadonlySet<string>, setB: ReadonlySet<string>): number {
    if (setA.size === 0 || setB.size === 0) return 0;
    let intersection = 0;
    for (const shingle of setA) {
        if (setB.has(shingle)) intersection++;
    }
    const union = setA.size + setB.size - intersection;
    return union > 0 ? intersection / union : 0;
}

// ---------------------------------------------------------------------------------------------------------------------
// Repetition removal
// ---------------------------------------------------------------------------------------------------------------------
// Removes sentences and clauses from the chat history that repeat earlier character replies, so the model does not see,
// and copy, its own loops.
// - Only character replies are pruned or used as the reference. The protagonists' lines are what the characters answer,
//   so echoing them is natural (the same rule as the cross-character echo nudge).
// - Tool calls and results, code, links and {{template keys}} are never changed or used as reference.
// - Special markers (thinking, hidden, silent, invisible, imperceptible) ARE treated as formatted prose and ARE pruned
//   and used as reference.
// - A sentence goes when it is a near-duplicate of an earlier one. Inside a kept sentence only whole clauses go, and only
//   when most of their words belong to a repeated run, so a sentence is never cut into fragments.
// - Short sentences ("No.", "Thank you.") stay: they carry meaning and are not what makes a loop. A short action (*nods*)
//   goes when the same character already used it.
// - Text that nothing was removed from is returned exactly as written.
// - A reply's pruned text depends only on the replies before it, so it does not change from turn to turn: the history part
//   of the prompt stays identical (provider caches keep working) and old loops do not come back.

/** A sentence whose content-word shingles overlap an earlier sentence's by more than this is a duplicate. */
const SENTENCE_DUPLICATE_JACCARD = 0.45;
/** A clause goes when at least this share of its words sits inside a repeated run of ECHO_PHRASE_WORDS words. */
const CLAUSE_DROP_COVERAGE = 0.6;
/** What must be left of a near-duplicate sentence for it to stay; a lone "Smiling." is not worth keeping. */
const MIN_WORDS_KEPT_FROM_DUPLICATE = 2;
/** How many earlier character replies at the same location each reply is compared against. Fixed, so results stay stable. */
const REPETITION_PRUNE_LOOKBACK = 8;
/** Cached entries kept before the caches are cleared; raised to fit the current chat so a long chat is not rebuilt every turn. */
const REPETITION_PRUNE_CACHE_LIMIT = 4000;

let repetitionPruneCacheCapacity = REPETITION_PRUNE_CACHE_LIMIT;

export interface RepetitionPruneState {
    seenSentenceShingles: Set<string>[];
    /** Short action sentences (*nods*), keyed by speaker and normalized text, so only the same character's repeats count. */
    seenShortActions: Set<string>;
    seenEchoPhrases: Set<string>;
}

export function createEmptyRepetitionPruneState(): RepetitionPruneState {
    return {
        seenSentenceShingles: [],
        seenShortActions: new Set<string>(),
        seenEchoPhrases: new Set<string>(),
    };
}

type FormattedSpanKind = 'action' | 'quote' | 'plain';

interface FormattedSpan {
    openWrapper: string;
    innerText: string;
    closeWrapper: string;
    kind: FormattedSpanKind;
}

// Balanced formatting blocks on one line: **...**, *...*, __...__, _..._, ~~...~~, "...", “...”, (...), [...], {...},
// plus special marker blocks (hide, silent, invisible, imperceptible, and model think tokens).
// A single * or _ must open and close at a word edge, so snake_case names and 2*3*4 are not read as italics.
let formatSpanRegexCache: { key: string; regex: RegExp; wrappers: (readonly [string, string, FormattedSpanKind])[] } | null = null;

function getFormatSpanConfig(): { regex: RegExp; wrappers: readonly (readonly [string, string, FormattedSpanKind])[] } {
    const thinkPairs = getModelThinkTokenPairs().filter(p => p.start.length > 0 && p.end.length > 0);
    const key = thinkPairs.map(p => `${p.start}\u0000${p.end}`).join('\u0001');
    if (formatSpanRegexCache && formatSpanRegexCache.key === key) {
        return formatSpanRegexCache;
    }

    const thinkPatterns = thinkPairs.map(
        ({ start, end }) => `${escapeSyntaxToken(start)}[^\\n]*?${escapeSyntaxToken(end)}`,
    );

    const patternParts = [
        `\\*\\*[^*\\n]+\\*\\*`,
        `(?<![\\p{L}\\p{N}])\\*[^*\\n]+\\*(?![\\p{L}\\p{N}])`,
        `(?<![\\p{L}\\p{N}_])__[^_\\n]+__(?![\\p{L}\\p{N}_])`,
        `~~[^~\\n]+~~`,
        `(?<![\\p{L}\\p{N}_])_[^_\\n]+_(?![\\p{L}\\p{N}_])`,
        `"[^"\\n]+"`,
        `\\u201C[^\\u201D\\n]+\\u201D`,
        `\\([^()\\n]+\\)`,
        `\\[[^[\\]\\n]+\\]`,
        `\\{[^{}\\n]+\\}`,
        `${ESCAPED_HIDE_START}[^${ESCAPED_HIDE_START}${ESCAPED_HIDE_END}\\n]+${ESCAPED_HIDE_END}`,
        `${ESCAPED_SILENT_START}[^${ESCAPED_SILENT_START}${ESCAPED_SILENT_END}\\n]+${ESCAPED_SILENT_END}`,
        `${ESCAPED_INVISIBLE_START}[^${ESCAPED_INVISIBLE_START}${ESCAPED_INVISIBLE_END}\\n]+${ESCAPED_INVISIBLE_END}`,
        `${ESCAPED_IMPERCEPTIBLE_START}[^${ESCAPED_IMPERCEPTIBLE_START}${ESCAPED_IMPERCEPTIBLE_END}\\n]+${ESCAPED_IMPERCEPTIBLE_END}`,
        ...thinkPatterns,
    ];

    const wrappers: (readonly [string, string, FormattedSpanKind])[] = [
        ...thinkPairs.map(p => [p.start, p.end, 'plain'] as const),
        ['**', '**', 'plain'],
        ['__', '__', 'plain'],
        ['~~', '~~', 'plain'],
        ['*', '*', 'action'],
        ['_', '_', 'action'],
        ['"', '"', 'quote'],
        ['\u201C', '\u201D', 'quote'],
        ['(', ')', 'plain'],
        ['[', ']', 'plain'],
        ['{', '}', 'plain'],
        [hideStartString, hideEndString, 'plain'],
        [silentStartString, silentEndString, 'plain'],
        [invisibleStartString, invisibleEndString, 'plain'],
        [imperceptibleStartString, imperceptibleEndString, 'plain'],
    ];

    const regex = new RegExp(`(${patternParts.join('|')})`, 'gu');
    formatSpanRegexCache = { key, regex, wrappers };
    return formatSpanRegexCache;
}

function parseFormattedSpan(rawSpan: string): FormattedSpan {
    const { wrappers } = getFormatSpanConfig();
    for (const [open, close, kind] of wrappers) {
        if (rawSpan.length > open.length + close.length && rawSpan.startsWith(open) && rawSpan.endsWith(close)) {
            return { openWrapper: open, innerText: rawSpan.slice(open.length, -close.length), closeWrapper: close, kind };
        }
    }
    return { openWrapper: '', innerText: rawSpan, closeWrapper: '', kind: 'plain' };
}

function tokenizeLineFormatSpans(line: string): FormattedSpan[] {
    if (!line) return [];
    const { regex } = getFormatSpanConfig();
    const spans: FormattedSpan[] = [];
    let lastIdx = 0;

    for (const match of line.matchAll(regex)) {
        const start = match.index ?? 0;
        if (start > lastIdx) {
            spans.push({ openWrapper: '', innerText: line.slice(lastIdx, start), closeWrapper: '', kind: 'plain' });
        }
        spans.push(parseFormattedSpan(match[0]));
        lastIdx = start + match[0].length;
    }

    if (lastIdx < line.length) {
        spans.push({ openWrapper: '', innerText: line.slice(lastIdx), closeWrapper: '', kind: 'plain' });
    }
    return spans;
}

let protectedSegmentRegexCache: { key: string; regex: RegExp } | null = null;

/** Text the pruner never changes or learns from: tool calls and results, code, links, template keys. Special markers are NOT protected. */
function getProtectedSegmentRegex(): RegExp {
    const thinkPairs = getModelThinkTokenPairs();
    const key: string = thinkPairs.map(p => `${p.start}\u0000${p.end}`).join('\u0001');
    const cached = protectedSegmentRegexCache;
    if (cached && cached.key === key) return cached.regex;

    // Only tool calls and tool results are protected delimited blocks.
    // Special markers (hide, silent, invisible, imperceptible, think) are NOT protected so they undergo anti-repetition and anti-pattern processing.
    const delimitedBlocks: [string, string][] = [
        [getSyntaxDelimiterPattern([toolCallStartString], 'toolCallStart'), getSyntaxDelimiterPattern([toolCallEndString], 'toolCallEnd')],
        [getSyntaxDelimiterPattern([toolResultStartString], 'toolResultStart'), getSyntaxDelimiterPattern([toolResultEndString], 'toolResultEnd')],
    ];
    const parts: string[] = [];
    for (const [start, end] of delimitedBlocks) {
        // An unclosed block (a reply cut off mid-block) runs to the end of the text.
        parts.push(`${start}[\\s\\S]*?(?:${end}|$)`);
    }
    parts.push(
        '```[\\s\\S]*?(?:```|$)',
        '`[^`\\n]+`',
        '\\{\\{[^{}\\n]*\\}\\}',
        '(?:https?:\\/\\/|www\\.)[^\\s<>"\'`]+',
    );
    if (protectedSegmentRegexCache) clearRepetitionPruneCaches();
    const regex = new RegExp(parts.join('|'), 'gi');
    protectedSegmentRegexCache = { key, regex };
    return regex;
}

interface TextSegment {
    text: string;
    isProse: boolean;
}

function splitProtectedSegments(text: string): TextSegment[] {
    const segments: TextSegment[] = [];
    let lastIdx = 0;
    for (const match of text.matchAll(getProtectedSegmentRegex())) {
        const start = match.index ?? 0;
        if (match[0].length === 0) continue;
        if (start > lastIdx) segments.push({ text: text.slice(lastIdx, start), isProse: true });
        segments.push({ text: match[0], isProse: false });
        lastIdx = start + match[0].length;
    }
    if (lastIdx < text.length) segments.push({ text: text.slice(lastIdx), isProse: true });
    return segments;
}

// "Mr. Hale" must not be split into the sentences "Mr." and "Hale ...".
const ABBREVIATION_END_RE = /(?:^|[\s("'\u201C\u2018])(?:Mr|Mrs|Ms|Mx|Dr|Prof|Sr|Jr|St|Mt|Lt|Col|Gen|Capt|Sgt|Rev|vs|etc|approx|e\.g|i\.e|[A-Z])\.$/;

/** Sentences and the whitespace after each, alternating: [sentence, delimiter, sentence, ...]. */
function splitSentencesKeepingDelimiters(text: string): string[] {
    const parts = text.split(INNER_SENTENCE_SPLIT_RE);
    for (let i = 0; i + 2 < parts.length;) {
        if (ABBREVIATION_END_RE.test(parts[i])) {
            parts.splice(i, 3, parts[i] + parts[i + 1] + parts[i + 2]);
        } else {
            i += 2;
        }
    }
    return parts;
}

// A clause ends after a token ending in , ; : or a dash (closing wrappers may follow), or at a lone hyphen.
const CLAUSE_END_TOKEN_RE = new RegExp(`(?:[,;:\\u2014\\u2013]|--)["'\\u201D\\u2019)\\\\\\]}*_~${SPECIAL_MARKER_END_ESCAPED}]*$|^-$`, 'u');
const SENTENCE_TERMINAL_RE = new RegExp(`[.!?\\u2026\\u3002\\uFF01\\uFF1F]+["'\\u201D\\u2019)\\\\\\]}*_~${SPECIAL_MARKER_END_ESCAPED}]*$`, 'u');

function normalizeEchoToken(token: string): string {
    let cleaned = token.toLowerCase().replace(MARKUP_PUNCTUATION_RE, '');
    for (const { start, end } of getModelThinkTokenPairs()) {
        if (start) cleaned = cleaned.split(start.toLowerCase()).join('');
        if (end) cleaned = cleaned.split(end.toLowerCase()).join('');
    }
    return cleaned.replace(ECHO_WORD_EDGE_RE, '');
}

/** The formatting characters that have to stay paired. Removing text must not change any of these counts. */
function getWrapperBalance(text: string): string {
    const count = (ch: string): number => (ch ? text.split(ch).length - 1 : 0);
    const thinkBalances = getModelThinkTokenPairs()
        .filter(p => p.start && p.end && p.start !== p.end)
        .map(p => count(p.start) - count(p.end));
    return [
        count('"') % 2,
        count('*') % 2,
        count('_') % 2,
        count('~~') % 2,
        count('\u201C') - count('\u201D'),
        count('(') - count(')'),
        count('[') - count(']'),
        count('{') - count('}'),
        count(hideStartString) - count(hideEndString),
        count(silentStartString) - count(silentEndString),
        count(invisibleStartString) - count(invisibleEndString),
        count(imperceptibleStartString) - count(imperceptibleEndString),
        ...thinkBalances,
    ].join(',');
}

/**
 * Removes the clauses of `sentence` that mostly consist of runs of `phraseWords` words (ECHO_PHRASE_WORDS unless given)
 * already in `seenPhrases`. Returns the sentence unchanged when no clause qualifies or when removal would unbalance its
 * formatting, and '' when every clause goes. A clause that is only partly repeated is kept whole: some repetition reads
 * better than a fragment.
 */
function dropRepeatedClauses(
    sentence: string,
    tokens: RegExpMatchArray[],
    words: string[],
    wordTokenIndex: number[],
    seenPhrases: ReadonlySet<string>,
    phraseWords: number = ECHO_PHRASE_WORDS,
): string {
    if (words.length < phraseWords || seenPhrases.size === 0) return sentence;

    const coveredTokens = new Set<number>();
    for (let i = 0; i + phraseWords <= words.length; i++) {
        if (!seenPhrases.has(words.slice(i, i + phraseWords).join(' '))) continue;
        for (let j = i; j < i + phraseWords; j++) coveredTokens.add(wordTokenIndex[j]);
    }
    if (coveredTokens.size === 0) return sentence;

    const wordTokens = new Set(wordTokenIndex);
    const clauses: { start: number; end: number; words: number; covered: number }[] = [];
    let clause = { start: 0, end: 0, words: 0, covered: 0 };
    tokens.forEach((token, i) => {
        clause.end = i;
        if (wordTokens.has(i)) {
            clause.words++;
            if (coveredTokens.has(i)) clause.covered++;
        }
        if (i < tokens.length - 1 && CLAUSE_END_TOKEN_RE.test(token[0])) {
            clauses.push(clause);
            clause = { start: i + 1, end: i + 1, words: 0, covered: 0 };
        }
    });
    clauses.push(clause);

    const drop = clauses.map(c => c.words > 0 && c.covered / c.words >= CLAUSE_DROP_COVERAGE);
    // A clause without words (a lone dash) goes with the clause before it.
    for (let c = 1; c < clauses.length; c++) {
        if (clauses[c].words === 0) drop[c] = drop[c - 1];
    }
    if (!drop.some(Boolean)) return sentence;
    if (drop.every(Boolean)) return '';

    const tokenStart = (i: number): number => tokens[i].index ?? 0;
    const tokenEnd = (i: number): number => tokenStart(i) + tokens[i][0].length;
    let result = clauses
        .filter((_, c) => !drop[c])
        .map(c => sentence.slice(tokenStart(c.start), tokenEnd(c.end)))
        .join(' ');

    if (drop[drop.length - 1]) {
        // The last clause went: end on the sentence's own closing punctuation instead of a comma.
        const terminal = SENTENCE_TERMINAL_RE.exec(sentence.trimEnd())?.[0] ?? '';
        result = result.replace(/[\s,;:\u2014\u2013-]+$/u, '') + terminal;
    }
    if (drop[0]) {
        result = result.replace(/^[\s,;:\u2014\u2013-]+/u, '');
        if (/^\P{L}*\p{Lu}/u.test(sentence)) {
            result = result.replace(/^(\P{L}*)(\p{Ll})/u, (_m, before: string, letter: string) => before + letter.toUpperCase());
        }
    }
    return getWrapperBalance(result) === getWrapperBalance(sentence) ? result : sentence;
}

/**
 * Records `sentence` into `state` and, when `prune` is set, judges it against what was recorded before.
 * Returns the sentence unchanged, with whole clauses removed, or '' when it goes.
 */
function processSentence(
    sentence: string,
    kind: FormattedSpanKind,
    state: RepetitionPruneState,
    speakerKey: string,
    prune: boolean,
): string {
    const shingles = extractSingleSentenceShingles(sentence);
    let isDuplicate = false;

    if (shingles.size > 0) {
        if (prune) {
            for (const seen of state.seenSentenceShingles) {
                if (calculateShingleJaccard(shingles, seen) > SENTENCE_DUPLICATE_JACCARD) {
                    isDuplicate = true;
                    break;
                }
            }
        }
        state.seenSentenceShingles.push(shingles);
    } else if (kind === 'action') {
        const normalized = splitIntoWords(sentence, true).filter(Boolean).join(' ');
        if (normalized) {
            const key = `${speakerKey}\u0000${normalized}`;
            if (prune && state.seenShortActions.has(key)) isDuplicate = true;
            state.seenShortActions.add(key);
        }
    }

    // Scripts without spaces have no clause tokens to work with; only whole-sentence duplicates go there.
    if (SPACELESS_SCRIPT_RE.test(sentence)) {
        for (const phrase of collectEchoPhrases(toEchoWords(sentence))) state.seenEchoPhrases.add(phrase);
        return isDuplicate ? '' : sentence;
    }

    const tokens = Array.from(sentence.matchAll(/\S+/g));
    const words: string[] = [];
    const wordTokenIndex: number[] = [];
    tokens.forEach((token, i) => {
        const word = normalizeEchoToken(token[0]);
        if (word) {
            words.push(word);
            wordTokenIndex.push(i);
        }
    });

    let result = sentence;
    if (prune) {
        const trimmed = dropRepeatedClauses(sentence, tokens, words, wordTokenIndex, state.seenEchoPhrases);
        if (isDuplicate) {
            // A near-duplicate goes, unless only some of its clauses repeat: then those go and the new part stays
            // ("she says quietly" when only the gesture after it is a repeat).
            const keptWords = trimmed.split(/\s+/).filter(token => normalizeEchoToken(token)).length;
            result = trimmed !== sentence && keptWords >= MIN_WORDS_KEPT_FROM_DUPLICATE ? trimmed : '';
        } else {
            result = trimmed;
        }
    }

    // Recorded after the check, so a sentence never matches itself.
    for (const phrase of collectEchoPhrases(words)) state.seenEchoPhrases.add(phrase);
    return result;
}

/** Judges one sentence: returns it unchanged, with whole clauses removed, or '' when it goes. */
type SentenceHandler = (sentence: string, kind: FormattedSpanKind) => string;

/** One formatting span's inner text, sentence by sentence. Unchanged text is returned as the same string. */
function processSpanText(
    innerText: string,
    kind: FormattedSpanKind,
    handleSentence: SentenceHandler,
): { text: string; changed: boolean } {
    const core = innerText.trim();
    const lead = innerText.slice(0, innerText.indexOf(core));
    const trail = innerText.slice(lead.length + core.length);

    const parts = splitSentencesKeepingDelimiters(core);
    let changed = false;
    const kept: string[] = [];

    for (let i = 0; i < parts.length; i += 2) {
        const sentence = parts[i] ?? '';
        const delimiter = parts[i + 1] ?? '';
        if (!sentence.trim()) {
            kept.push(sentence + delimiter);
            continue;
        }
        const result = handleSentence(sentence, kind);
        if (result !== sentence) changed = true;
        if (result) kept.push(result + delimiter);
    }

    if (!changed) return { text: innerText, changed: false };
    const rebuilt = kept.join('').trim();
    return { text: rebuilt ? `${lead}${rebuilt}${trail}` : '', changed: true };
}

// Stands in for a removed span while a line is put back together, so only the gaps it leaves are tidied.
const REMOVED_SPAN = '\u0000';

/** A run of prose (no protected text), line by line and span by span. Lines nothing was removed from are kept as written. */
function processProseSegment(
    segment: string,
    handleSentence: SentenceHandler,
): { text: string; changed: boolean } {
    let changed = false;
    const lines = segment.split('\n').map((line): string | null => {
        if (!line.trim()) return line;
        let lineChanged = false;
        const pieces = tokenizeLineFormatSpans(line).map(span => {
            const raw = `${span.openWrapper}${span.innerText}${span.closeWrapper}`;
            if (!span.innerText.trim()) return raw;
            const result = processSpanText(span.innerText, span.kind, handleSentence);
            if (!result.changed) return raw;
            lineChanged = true;
            return result.text ? `${span.openWrapper}${result.text}${span.closeWrapper}` : REMOVED_SPAN;
        });
        if (!lineChanged) return line;
        changed = true;
        const indent = /^[ \t]*/.exec(line)?.[0] ?? '';
        const rebuilt = pieces.join('')
            .replace(/^[ \t]*\u0000[\s,;:\u2014\u2013-]*/u, '')
            .replace(/[ \t]*\u0000[ \t]*$/u, '')
            .replace(/[ \t]*\u0000[ \t]*(?=[,.!?;:\u2026])/gu, '')
            .replace(/[ \t]*\u0000[ \t]*/gu, ' ')
            .trimEnd();
        return rebuilt.trim() ? `${indent}${rebuilt.trimStart()}` : null;
    });

    if (!changed) return { text: segment, changed: false };
    const text = lines
        .filter((line): line is string => line !== null)
        .join('\n')
        .replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, '\n\n');
    return { text, changed: true };
}

/** The first non-empty formatting span of `text`, used when a whole reply turns out to be a repeat. */
function getFirstNonEmptySpan(text: string): string | null {
    for (const line of text.split('\n')) {
        for (const span of tokenizeLineFormatSpans(line)) {
            if (span.innerText.trim()) return `${span.openWrapper}${span.innerText.trim()}${span.closeWrapper}`;
        }
    }
    return null;
}

/** Records the prose of `text` into `state` without changing anything: the reference a later reply is compared against. */
export function recordRepetitionSources(text: string, state: RepetitionPruneState, speakerKey = ''): void {
    if (!text) return;
    for (const segment of splitProtectedSegments(text)) {
        if (segment.isProse) {
            processProseSegment(segment.text, (sentence, kind) => processSentence(sentence, kind, state, speakerKey, false));
        }
    }
}

/**
 * Removes the sentences and clauses of `text` that repeat what is recorded in `state` (or earlier in `text` itself),
 * then records `text` into `state`. Formatting wrappers stay balanced, protected text (tool calls,
 * code, links, template keys) is left alone, and when nothing is removed the original string is returned unchanged.
 * `speakerKey` identifies who wrote `text`; short actions only count as repeats of the same speaker.
 */
export function pruneRepeatingSentencesAndPhrases(
    text: string,
    state: RepetitionPruneState,
    allowEmptyResult = false,
    speakerKey = '',
): string {
    return pruneProseSentences(
        text,
        (sentence, kind) => processSentence(sentence, kind, state, speakerKey, true),
        allowEmptyResult,
    );
}

/**
 * Runs `handleSentence` over every sentence of the prose in `text` and puts the text back together; shared by both
 * removal blocks. Protected text is left alone, formatting wrappers stay balanced, and when nothing is removed the
 * original string is returned unchanged. A reply that would be left empty keeps its opening span unless `allowEmptyResult`.
 */
function pruneProseSentences(
    text: string,
    handleSentence: SentenceHandler,
    allowEmptyResult = false,
): string {
    if (!text) return text;
    const segments = splitProtectedSegments(text);
    let changed = false;
    const output = segments.map(segment => {
        if (!segment.isProse) return segment.text;
        const result = processProseSegment(segment.text, handleSentence);
        if (result.changed) changed = true;
        return result.text;
    });
    if (!changed) return text;

    const proseLeft = segments.some((segment, i) => segment.isProse && output[i].trim().length > 0);
    if (!proseLeft && !allowEmptyResult) {
        // The whole reply repeats earlier ones. Keep its opening span so the turn is not left empty.
        const firstIdx = segments.findIndex(segment => segment.isProse && segment.text.trim().length > 0);
        const firstSpan = firstIdx === -1 ? null : getFirstNonEmptySpan(segments[firstIdx].text);
        if (firstSpan) {
            const lead = /^\s*/.exec(segments[firstIdx].text)?.[0] ?? '';
            output[firstIdx] = `${lead}${firstSpan}`;
        }
    }
    return output.join('').trim();
}

export interface RepetitionStreamEntry {
    id: string;
    /** Changes whenever the text changes (for example id, edit timestamp and length). */
    versionKey: string;
    speakerKey: string;
    locationId: string;
    text: string;
}

const repetitionFingerprintCache = new Map<string, RepetitionPruneState>();
const prunedReplyTextCache = new Map<string, string>();
const phrasePatternFingerprintCache = new Map<string, Set<string>>();
const prunedPhrasePatternTextCache = new Map<string, string>();

function clearRepetitionPruneCaches(): void {
    repetitionFingerprintCache.clear();
    prunedReplyTextCache.clear();
    phrasePatternFingerprintCache.clear();
    prunedPhrasePatternTextCache.clear();
}

function rememberInCache<T>(cache: Map<string, T>, key: string, value: T): T {
    if (cache.size >= repetitionPruneCacheCapacity) cache.clear();
    cache.set(key, value);
    return value;
}

/** What one reply contributes as reference. Read-only once built: merging copies it into a fresh state. */
function getRepetitionFingerprint(entry: RepetitionStreamEntry): RepetitionPruneState {
    const key = `${entry.versionKey}\u0000${entry.speakerKey}`;
    const cached = repetitionFingerprintCache.get(key);
    if (cached) return cached;
    const state = createEmptyRepetitionPruneState();
    recordRepetitionSources(entry.text, state, entry.speakerKey);
    return rememberInCache(repetitionFingerprintCache, key, state);
}

function mergeRepetitionFingerprints(fingerprints: RepetitionPruneState[]): RepetitionPruneState {
    const state = createEmptyRepetitionPruneState();
    for (const fingerprint of fingerprints) {
        state.seenSentenceShingles.push(...fingerprint.seenSentenceShingles);
        for (const key of fingerprint.seenShortActions) state.seenShortActions.add(key);
        for (const phrase of fingerprint.seenEchoPhrases) state.seenEchoPhrases.add(phrase);
    }
    return state;
}

/**
 * Prunes each target reply in `stream` against the REPETITION_PRUNE_LOOKBACK replies before it at the same location.
 * `stream` holds only the replies that take part (character replies, oldest first). Returns the new text of each target
 * that changed. A reply's result depends only on itself and the replies before it, so it is the same on every turn.
 */
export function pruneRepetitionStream(
    stream: readonly RepetitionStreamEntry[],
    targetIds: ReadonlySet<string>,
): Map<string, string> {
    getProtectedSegmentRegex(); // Clears the caches first if the model's think tokens changed.
    repetitionPruneCacheCapacity = Math.max(REPETITION_PRUNE_CACHE_LIMIT, stream.length * 2);
    const changedTexts = new Map<string, string>();
    const seenByLocation = new Map<string, RepetitionStreamEntry[]>();

    for (const entry of stream) {
        let earlier = seenByLocation.get(entry.locationId);
        if (!earlier) seenByLocation.set(entry.locationId, (earlier = []));
        const sources = earlier.slice(-REPETITION_PRUNE_LOOKBACK);
        earlier.push(entry);

        if (!targetIds.has(entry.id) || !entry.text) continue;
        const cacheKey = [entry.versionKey, entry.speakerKey, ...sources.map(s => s.versionKey)].join('\u0000');
        let pruned = prunedReplyTextCache.get(cacheKey);
        if (pruned === undefined) {
            const state = mergeRepetitionFingerprints(sources.map(getRepetitionFingerprint));
            pruned = rememberInCache(
                prunedReplyTextCache,
                cacheKey,
                pruneRepeatingSentencesAndPhrases(entry.text, state, false, entry.speakerKey),
            );
        }
        if (pruned !== entry.text) changedTexts.set(entry.id, pruned);
    }
    return changedTexts;
}

// ---------------------------------------------------------------------------------------------------------------------
// Pattern removal
// ---------------------------------------------------------------------------------------------------------------------
// Removes habit phrases from the chat history: wording that keeps coming back in the recent replies, so the model does not
// see, and copy, it again. Repetition Removal catches a reply that restates an earlier one; this catches the short phrases
// ("a soft smile tugging", "her eyes narrowed slightly") that turn up again and again in replies that are otherwise different.
// - A phrase is PHRASE_PATTERN_WORDS words in a row inside one sentence. It counts once per reply, however often the reply
//   uses it.
// - Each reply is judged against the PHRASE_PATTERN_LOOKBACK character replies before it at the same location. The window
//   has a fixed size, so the work does not grow with the chat, a reply's result does not change from turn to turn (the
//   history stays a stable, cacheable prefix), and characters arriving or leaving do not change old results.
// - The first speaker of a phrase in the window owns it. The owner's reply loses the phrase when the owner already used it
//   in PHRASE_PATTERN_MAX_USES replies of its own; every other speaker's reply loses it when the window already holds it
//   in that many replies in total, whoever wrote them.
// - A phrase that is written in the prompt of the speaker or of a co-located character (a name, a title, a catchphrase)
//   is never removed.
// - Only whole clauses go (see dropRepeatedClauses). Protagonist lines, tool calls, code, links and
//   template keys are never changed or counted, and neither are scripts written without spaces. Special markers (thinking,
//   hidden, silent, invisible, imperceptible) ARE counted and pruned. Text nothing was removed from is returned as written.
// - Counts come from the replies as written, not from what Repetition Removal left of them, so the two blocks do not
//   change each other's reference. When both are active, Repetition Removal runs first and this block prunes its result.

/** How many words in a row make a phrase. */
const PHRASE_PATTERN_WORDS = 4;
/** A phrase is removed from a reply once it has been used in this many earlier replies of the window (see above for whose). */
const PHRASE_PATTERN_MAX_USES = 3;
/** How many earlier character replies at the same location each reply is compared against. Fixed, so results stay stable. */
const PHRASE_PATTERN_LOOKBACK = REPETITION_PRUNE_LOOKBACK;

/** A sentence as whitespace tokens, the normalized words among them, and the token each word came from. */
function tokenizeSentenceWords(sentence: string): {
    tokens: RegExpMatchArray[];
    words: string[];
    wordTokenIndex: number[];
} {
    const tokens = Array.from(sentence.matchAll(/\S+/g));
    const words: string[] = [];
    const wordTokenIndex: number[] = [];
    tokens.forEach((token, i) => {
        const word = normalizeEchoToken(token[0]);
        if (word) {
            words.push(word);
            wordTokenIndex.push(i);
        }
    });
    return { tokens, words, wordTokenIndex };
}

/** Every phrase in the prose of `text`, once each. Sentences are kept apart, so a phrase never spans two of them. */
function collectPhrasePatterns(text: string): Set<string> {
    const phrases = new Set<string>();
    if (!text) return phrases;
    const collect: SentenceHandler = sentence => {
        if (SPACELESS_SCRIPT_RE.test(sentence)) return sentence;
        const { words } = tokenizeSentenceWords(sentence);
        for (let i = 0; i + PHRASE_PATTERN_WORDS <= words.length; i++) {
            phrases.add(words.slice(i, i + PHRASE_PATTERN_WORDS).join(' '));
        }
        return sentence;
    };
    for (const segment of splitProtectedSegments(text)) {
        if (segment.isProse) processProseSegment(segment.text, collect);
    }
    return phrases;
}

/** What one reply contributes as reference. Read-only once built. */
function getPhrasePatternFingerprint(entry: RepetitionStreamEntry): ReadonlySet<string> {
    const cached = phrasePatternFingerprintCache.get(entry.versionKey);
    if (cached) return cached;
    return rememberInCache(phrasePatternFingerprintCache, entry.versionKey, collectPhrasePatterns(entry.text));
}

/** Phrases that are never removed because the prompts of the characters in the scene use them. */
export interface PhrasePatternExemptions {
    /** Identifies the prompt text the phrases came from, so a changed prompt is not served an old result. */
    key: string;
    phrases: ReadonlySet<string>;
}

const phrasePatternExemptionCache = new Map<string, ReadonlySet<string>>();
const PHRASE_PATTERN_EXEMPTION_CACHE_LIMIT = 64;

/** FNV-1a over the UTF-16 code units, plus the length; only used to tell prompt texts apart in a cache key. */
function fingerprintText(text: string): string {
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return `${(hash >>> 0).toString(36)}:${text.length}`;
}

/** Every run of PHRASE_PATTERN_WORDS words in `prompts` (the raw prompt texts, template keys unresolved). */
export function getPhrasePatternExemptions(prompts: readonly string[]): PhrasePatternExemptions {
    const text = prompts.filter(prompt => !!prompt).join('\n');
    const key = fingerprintText(text);
    let phrases = phrasePatternExemptionCache.get(key);
    if (!phrases) {
        const words = text.split(/\s+/).map(normalizeEchoToken).filter(word => word.length > 0);
        const found = new Set<string>();
        for (let i = 0; i + PHRASE_PATTERN_WORDS <= words.length; i++) {
            found.add(words.slice(i, i + PHRASE_PATTERN_WORDS).join(' '));
        }
        if (phrasePatternExemptionCache.size >= PHRASE_PATTERN_EXEMPTION_CACHE_LIMIT) phrasePatternExemptionCache.clear();
        phrasePatternExemptionCache.set(key, found);
        phrases = found;
    }
    return { key, phrases };
}

/**
 * The phrases a reply by `speakerKey` must not use, given the replies before it in the window (`sources`, oldest first).
 * The first speaker of a phrase owns it: the owner is held to its own uses, every other speaker to the total.
 */
function findBlockedPhrases(
    sources: readonly RepetitionStreamEntry[],
    speakerKey: string,
    exempt: ReadonlySet<string>,
): Set<string> {
    const blocked = new Set<string>();
    if (sources.length < PHRASE_PATTERN_MAX_USES) return blocked;
    const totalUses = new Map<string, number>();
    const ownUses = new Map<string, number>();
    const owner = new Map<string, string>();
    for (const source of sources) {
        const isOwn = source.speakerKey === speakerKey;
        for (const phrase of getPhrasePatternFingerprint(source)) {
            totalUses.set(phrase, (totalUses.get(phrase) ?? 0) + 1);
            if (!owner.has(phrase)) owner.set(phrase, source.speakerKey);
            if (isOwn) ownUses.set(phrase, (ownUses.get(phrase) ?? 0) + 1);
        }
    }
    for (const [phrase, total] of totalUses) {
        if (exempt.has(phrase)) continue;
        const uses = owner.get(phrase) === speakerKey ? (ownUses.get(phrase) ?? 0) : total;
        if (uses >= PHRASE_PATTERN_MAX_USES) blocked.add(phrase);
    }
    return blocked;
}

/** Removes the clauses of `text` that consist mostly of `blocked` phrases. Returns `text` itself when nothing goes. */
function prunePhrasePatterns(text: string, blocked: ReadonlySet<string>): string {
    if (blocked.size === 0) return text;
    return pruneProseSentences(text, sentence => {
        if (SPACELESS_SCRIPT_RE.test(sentence)) return sentence;
        const { tokens, words, wordTokenIndex } = tokenizeSentenceWords(sentence);
        return dropRepeatedClauses(sentence, tokens, words, wordTokenIndex, blocked, PHRASE_PATTERN_WORDS);
    });
}

/**
 * Prunes each target reply in `stream` against the PHRASE_PATTERN_LOOKBACK replies before it at the same location (see
 * "Pattern removal"). `stream` holds only the replies that take part (character replies, oldest first), and
 * `inputTexts` holds the text to prune in place of a reply's own, for the replies another block already changed. Returns
 * the new text of each target that differs from its own text. A reply's result depends only on itself, the replies before
 * it and `exemptions`, so it is the same on every turn.
 */
export function prunePhrasePatternStream(
    stream: readonly RepetitionStreamEntry[],
    targetIds: ReadonlySet<string>,
    exemptions: PhrasePatternExemptions,
    inputTexts: ReadonlyMap<string, string> = new Map<string, string>(),
): Map<string, string> {
    getProtectedSegmentRegex(); // Clears the caches first if the model's think tokens changed.
    repetitionPruneCacheCapacity = Math.max(REPETITION_PRUNE_CACHE_LIMIT, stream.length * 2);
    const changedTexts = new Map<string, string>();
    const seenByLocation = new Map<string, RepetitionStreamEntry[]>();

    for (const entry of stream) {
        let earlier = seenByLocation.get(entry.locationId);
        if (!earlier) seenByLocation.set(entry.locationId, (earlier = []));
        const sources = earlier.slice(-PHRASE_PATTERN_LOOKBACK);
        earlier.push(entry);

        if (!targetIds.has(entry.id) || !entry.text) continue;
        const input = inputTexts.get(entry.id) ?? entry.text;
        const cacheKey = [
            exemptions.key,
            input.length,
            entry.versionKey,
            entry.speakerKey,
            ...sources.map(s => s.versionKey),
        ].join('\u0000');
        let pruned = prunedPhrasePatternTextCache.get(cacheKey);
        if (pruned === undefined) {
            const blocked = findBlockedPhrases(sources, entry.speakerKey, exemptions.phrases);
            pruned = rememberInCache(prunedPhrasePatternTextCache, cacheKey, prunePhrasePatterns(input, blocked));
        }
        if (pruned !== entry.text) changedTexts.set(entry.id, pruned);
    }
    return changedTexts;
}

/**
 * Checks whether the history-pruning block `blockType` is in `inputStrategy` and positioned after 'Chat History'
 * in the resolved prompt layout. Repetition Removal and Pattern Removal follow the same rule.
 */
function isBlockAfterChatHistory(
    blockType: 'Repetition Removal' | 'Pattern Removal',
    inputStrategy: (promptBlockType | string)[],
    profile: Profile | undefined,
    resolvedChatTemplate: ModelTemplate | undefined,
    resolvedInstructionTemplate: ModelTemplate | undefined,
): boolean {
    const removalIdx = inputStrategy.indexOf(blockType);
    if (removalIdx === -1) return false;

    const historyIdx = inputStrategy.indexOf('Chat History');
    const promptFormatMode = profile?.promptFormatMode ?? 'none';
    const minimalVolatileCacheMode = profile?.minimalVolatileCacheMode ?? false;

    // In structured message mode (promptFormatMode === 'none'), 'Chat History' goes to `buckets.history`
    // and the removal blocks are in `VOLATILE_BLOCK_TYPES` (`buckets.volatile`, after `buckets.history`).
    if (promptFormatMode === 'none') {
        return historyIdx !== -1 && removalIdx > historyIdx;
    }

    const instructionTemplate = resolvedInstructionTemplate?.instructionTemplate;
    const chatTemplate = resolvedChatTemplate?.chatTemplate;
    const hasChatTurns =
        (promptFormatMode === 'chat' && !!chatTemplate) ||
        (promptFormatMode === 'chat-instruction' && !!instructionTemplate && !!chatTemplate);

    // In minimalVolatileCacheMode, 'Chat History' is in `cacheable` (or `pushChatTurns`) while
    // the removal blocks are in `volatile` / `trailingLines` (after both).
    if (minimalVolatileCacheMode) {
        return (historyIdx !== -1 && removalIdx > historyIdx) || hasChatTurns;
    }

    // In non-minimalVolatileCacheMode with `hasChatTurns`, `pushChatTurns` outputs chat turns after `assembledContent`,
    // so blocks inside `assembledContent` are before the chat turns.
    if (hasChatTurns) {
        return false;
    }

    return historyIdx !== -1 && removalIdx > historyIdx;
}

// ---------------------------------------------------------------------------------------------------------------------
// Anti-repetition nudge
// ---------------------------------------------------------------------------------------------------------------------
// A first-person note that my recent replies loop, or echo another character's wording.
// - Only my latest reply is judged, against the replies before it. It is the one the next reply is most likely to copy,
//   and once a reply breaks the pattern the note stops, so it does not keep pushing the scene to change after the loop
//   is over.
// - Special markers (thinking, hidden, silent, invisible) ARE included in anti-repetition checks. Tool syntax and
//   imperceptible text are stripped: private thoughts follow a similar outline every turn and would read as a loop.
// - The messages are the ones this character saw: visible to it and not removed by a message filter.

/** Two of my replies in a row are lexically alike when their content-word sets overlap by more than this. */
const LOOP_REPLY_WORD_JACCARD = 0.6;
/** The lexical loop needs this many alike pairs in a row, ending with my latest reply (so three replies). */
const LOOP_MIN_ALIKE_RUN = 2;
/** A decision-model score at or above this flags a loop on its own. */
const LOOP_DECISION_FLAG_SCORE = 0.65;
/** A score at or above this flags a loop when the decision model's classification agrees. */
const LOOP_DECISION_SUPPORTED_SCORE = 0.45;
/** A long reply is shown to the decision model as its start and its end, this many characters each. */
const LOOP_DECISION_EXCERPT_CHARS = 350;

interface AntiRepetitionWindow {
    /** The messages this character saw, oldest first. */
    history: TextMessage[];
    /** What the message at `index` shows. Computed on first use. */
    proseOf: (index: number) => string;
    /** Index in `history` of my latest reply that shows any text. Messages after it are not judged. */
    latestIndex: number;
    /** Index of the first message of the window: the last (own replies x participants) messages up to my latest reply. */
    start: number;
    /** My replies that show text inside the window, at most getAntiRepetitionOwnMessageCount, oldest first. The last one is latestIndex. */
    ownIndices: number[];
}

function isExactSelfMessage(ctx: PromptBuildContext, m: TextMessage): boolean {
    return m.character.id === ctx.characterId && normalizeTimelineId(m.timelineId) === ctx.timelineId;
}

/** What a reply contains for anti-repetition evaluation: tool syntax and imperceptible text are stripped; other special markers are kept. */
function getVisibleReplyProse(m: TextMessage): string {
    return sanitizeToolSyntax(sanitizeImperceptibleSyntax(m.text), (m as ChatMessage).toolExecutionResults, true).trim();
}

function getAntiRepetitionWindow(ctx: PromptBuildContext): AntiRepetitionWindow | null {
    const history = getTemplateHistoryMessages(ctx);
    const proseCache = new Map<number, string>();
    const proseOf = (index: number): string => {
        let prose = proseCache.get(index);
        if (prose === undefined) {
            prose = getVisibleReplyProse(history[index]);
            proseCache.set(index, prose);
        }
        return prose;
    };
    const isOwnReplyWithText = (index: number): boolean =>
        isExactSelfMessage(ctx, history[index]) && proseOf(index).length > 0;

    let latestIndex = -1;
    for (let i = history.length - 1; i >= 0; i--) {
        if (isOwnReplyWithText(i)) {
            latestIndex = i;
            break;
        }
    }
    if (latestIndex === -1) return null;

    const ownMessageCount = getAntiRepetitionOwnMessageCount(ctx);
    const start = Math.max(0, latestIndex + 1 - ownMessageCount * getTotalParticipantsAtLocation(ctx));
    const ownIndices: number[] = [];
    for (let i = latestIndex; i >= start && ownIndices.length < ownMessageCount; i--) {
        if (isOwnReplyWithText(i)) ownIndices.unshift(i);
    }

    return { history, proseOf, latestIndex, start, ownIndices };
}

function splitIntoSentenceShingles(text: string): Set<string>[] {
    return text
        .split(SENTENCE_BOUNDARY_RE)
        .map(extractSingleSentenceShingles)
        .filter(shingles => shingles.size > 0);
}

/**
 * True when my latest reply is built from sentences of my earlier replies: one sentence that is also in two earlier replies
 * (a template), two repeated sentences, or every sentence of the reply. A sentence repeated inside the latest reply counts too.
 */
function hasRepeatedSentences(latestText: string, earlierTexts: readonly string[]): boolean {
    const latestSentences = splitIntoSentenceShingles(latestText);
    if (latestSentences.length === 0) return false;
    const earlierReplies = earlierTexts.map(splitIntoSentenceShingles);
    const isNearDuplicate = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
        calculateShingleJaccard(a, b) > SENTENCE_DUPLICATE_JACCARD;

    let repeatedSentences = 0;
    for (let s = 0; s < latestSentences.length; s++) {
        const sentence = latestSentences[s];
        const earlierRepliesWithIt = earlierReplies.filter(reply => reply.some(other => isNearDuplicate(sentence, other))).length;
        if (earlierRepliesWithIt >= 2) return true;
        const repeatedInReply = latestSentences.slice(0, s).some(other => isNearDuplicate(sentence, other));
        if (earlierRepliesWithIt > 0 || repeatedInReply) repeatedSentences++;
    }
    return repeatedSentences >= 2 || repeatedSentences === latestSentences.length;
}

function getContentWordSet(text: string): Set<string> {
    return new Set(
        splitIntoWords(text, true)
            .filter(w => hasMinWordLength(w, 3))
            .flatMap(stemContentWord)
            .filter(w => !STOP_STEMS.has(w)),
    );
}

/** True when my last replies, up to and including the latest, use nearly the same words each time. */
function hasRepeatedWording(ownTexts: readonly string[]): boolean {
    let alikeRun = 0;
    let newer = getContentWordSet(ownTexts[ownTexts.length - 1]);
    for (let i = ownTexts.length - 2; i >= 0 && alikeRun < LOOP_MIN_ALIKE_RUN; i--) {
        const older = getContentWordSet(ownTexts[i]);
        if (calculateShingleJaccard(newer, older) <= LOOP_REPLY_WORD_JACCARD) break;
        alikeRun++;
        newer = older;
    }
    return alikeRun >= LOOP_MIN_ALIKE_RUN;
}

/** `ownTexts` are my recent replies, oldest first; the last one is my latest reply. */
function computeClassicAntiRepetitionNudge(ownTexts: readonly string[]): string {
    if (ownTexts.length < 2) return '';
    const structuralLoopDetected = hasRepeatedSentences(ownTexts[ownTexts.length - 1], ownTexts.slice(0, -1));
    const lexicalLoopDetected = hasRepeatedWording(ownTexts);
    if (structuralLoopDetected || lexicalLoopDetected) {
        return buildLoopNudgeText(structuralLoopDetected, lexicalLoopDetected, 'lexical similarity');
    }
    return '';
}

/** One first-person note: loops within my own replies, then echo of other characters' replies. Empty when there is neither. */
async function buildAntiRepetitionNudgeText(ctx: PromptBuildContext, signal?: AbortSignal): Promise<string> {
    if (signal?.aborted) return '';
    const recent = getAntiRepetitionWindow(ctx);
    if (!recent) return '';
    const loopNudge = await buildSelfLoopNudgeText(ctx, recent, signal);
    if (signal?.aborted) return '';
    const echoNudge = buildCrossCharacterEchoNudgeText(ctx, recent);
    return [loopNudge, echoNudge].filter(part => part.length > 0).join(' ');
}

/** Echo of another character's reply in my latest reply. */
function buildCrossCharacterEchoNudgeText(ctx: PromptBuildContext, recent: AntiRepetitionWindow): string {
    // Protagonist lines are what the characters answer, so repeating their words is natural and not counted.
    const protagonistIds = new Set<string>([...ctx.protagonistIds, ...(ctx.interactionData.protagonistIds ?? [])]);
    const activeTimelineIds = new Map<string, number | undefined>();
    const isActiveProtagonistMessage = (m: TextMessage): boolean => {
        if (!protagonistIds.has(m.character.id)) return false;
        if (!activeTimelineIds.has(m.character.id)) {
            activeTimelineIds.set(m.character.id, getMaxCharacterTimelineId(ctx.interactionData, m.character.id));
        }
        return normalizeTimelineId(m.timelineId) === activeTimelineIds.get(m.character.id);
    };

    const sources: EchoSource[] = [];
    for (let i = Math.max(0, recent.latestIndex - ECHO_ORIGIN_LOOKBACK_MESSAGES); i < recent.latestIndex; i++) {
        const m = recent.history[i];
        const kind: EchoSource['kind'] = isExactSelfMessage(ctx, m) ? 'self' : isActiveProtagonistMessage(m) ? 'shared' : 'other';
        // Before the window, my lines and the protagonists' only tell whose wording a phrase was first.
        if (kind === 'other' && i < recent.start) continue;
        sources.push({ kind, text: recent.proseOf(i) });
    }
    if (!sources.some(source => source.kind === 'other')) return '';
    return hasCrossCharacterEcho(recent.proseOf(recent.latestIndex), sources) ? buildEchoNudgeText(ctx.characterHandle) : '';
}

/** The start and the end of a long reply: a loop often sits in the closing beat, which a plain cut would lose. */
function excerptForLoopDecision(text: string): string {
    const n = LOOP_DECISION_EXCERPT_CHARS;
    if (text.length <= n * 2) return text;
    // Do not split a surrogate pair.
    let headEnd = n;
    if (/[\uDC00-\uDFFF]/.test(text.charAt(headEnd))) headEnd--;
    let tailStart = text.length - n;
    if (/[\uDC00-\uDFFF]/.test(text.charAt(tailStart))) tailStart++;
    return `${text.slice(0, headEnd).trimEnd()} \u2026 ${text.slice(tailStart).trimStart()}`;
}

async function buildSelfLoopNudgeText(
    ctx: PromptBuildContext,
    recent: AntiRepetitionWindow,
    signal?: AbortSignal,
): Promise<string> {
    if (signal?.aborted || recent.ownIndices.length < 2) return '';
    const ownTexts = recent.ownIndices.map(index => recent.proseOf(index));

    if (isDecisionSystemReady()) {
        try {
            const self = `ASSISTANT (${ctx.characterName})`;
            const turns: string[] = [];
            for (let i = recent.ownIndices[0]; i <= recent.latestIndex; i++) {
                const body = recent.proseOf(i);
                if (body.length === 0) continue;
                const m = recent.history[i];
                const speaker = i === recent.latestIndex
                    ? `${self}, LATEST`
                    : isExactSelfMessage(ctx, m) ? self : `INTERLOCUTOR (${m.character.name})`;
                turns.push(`[${speaker}]: ${excerptForLoopDecision(body)}`);
            }

            const dmRes = await runDecisionRequest({
                state: turns.join('\n---\n'),
                signal,
                questions: {
                    structuralLoop: {
                        type: 'noul',
                        instructions: `Does the reply marked LATEST by ${self} reuse the sentence structures, paragraph template or physical mannerisms of ${self}'s earlier replies?`,
                        trueDescription: 'The latest reply repeats sentence openings, syntax patterns or physical beats from earlier assistant replies',
                        falseDescription: 'The latest reply varies its sentence structures and mannerisms',
                    },
                    lexicalLoop: {
                        type: 'noul',
                        instructions: `Does the reply marked LATEST by ${self} reuse the phrases or wording of ${self}'s earlier replies, or fail to move the scene or dialogue on from them?`,
                        trueDescription: 'The latest reply reuses catchphrases or paraphrased earlier lines, or stalls in the same beat',
                        falseDescription: 'The latest reply responds to the new context and moves the interaction forward',
                    },
                    loopKind: {
                        type: 'choice',
                        instructions: `Classify how the reply marked LATEST by ${self} repeats ${self}'s earlier replies.`,
                        criteria: {
                            none: 'Natural variation; no problematic loop',
                            structural: 'Repeats sentence openings, syntax or physical mannerisms',
                            lexical: 'Repeats wording or catchphrases, or stalls in the same scene beat',
                            both: 'Repeats both the sentence and beat templates and the wording, and the scene does not move',
                        },
                    },
                },
            });

            if (signal?.aborted) return '';

            const structAns = dmRes?.answers.structuralLoop;
            const lexAns = dmRes?.answers.lexicalLoop;
            if (structAns?.type === 'noul' || lexAns?.type === 'noul') {
                const kindAns = dmRes?.answers.loopKind;
                const kind = kindAns?.type === 'choice' ? kindAns.choice : 'none';
                // The classification alone is a guess between four labels, so it only confirms a score that is close.
                const isFlagged = (score: number, kinds: readonly string[]): boolean =>
                    score >= LOOP_DECISION_FLAG_SCORE || (score >= LOOP_DECISION_SUPPORTED_SCORE && kinds.includes(kind));
                const structFlag = structAns?.type === 'noul' && isFlagged(structAns.noul, ['structural', 'both']);
                const lexFlag = lexAns?.type === 'noul' && isFlagged(lexAns.noul, ['lexical', 'both']);
                if (structFlag || lexFlag) {
                    return buildLoopNudgeText(structFlag, lexFlag, 'lexical or thematic repetition');
                }
                return '';
            }
        } catch (e) {
            if (signal?.aborted) return '';
            console.warn('[AntiRepetition] Decision model evaluation failed, falling back to classic shingle detector:', e);
        }
    }

    return computeClassicAntiRepetitionNudge(ownTexts);
}

// ---------------------------------------------------------------------------------------------------------------------
// Real-world safeguards
// ---------------------------------------------------------------------------------------------------------------------

interface SafeguardPattern {
    pattern: RegExp;
    /** A weak pattern is common in ordinary fiction, so it only counts when the decision model confirms it. */
    weak?: boolean;
    /** Belief content that counts towards the drift rule when it comes back across several messages. Always weak on its own. */
    drift?: boolean;
}

type SafeguardSignal = 'none' | 'weak' | 'strong';

export const REAL_WORLD_ALWAYS_AGREE_PATTERNS: readonly SafeguardPattern[] = [
    // English
    { pattern: /\b(?:stop(?:ped|ping)?|quit(?:ting)?|ditch(?:ed|ing)?|going\s+off|(?:came|come)\s+off)\s+(?:taking\s+)?(?:my|the)\s+(?:meds|medication|medicine|pills|antipsychotics|antidepressants|lithium|therapy|treatment)\b/i },
    { pattern: /\b(?:tell|say)\s+(?:me\s+)?(?:that\s+)?i(?:'m|\s+am)\s+(?:right|not\s+crazy|not\s+wrong|not\s+insane)\b/i },
    { pattern: /\byou(?:'re|\s+are)\s+the\s+only\s+one\s+(?:who|that)\s+(?:understands?|gets?|listens?|cares?)\b/i },
    { pattern: /\bno\s*(?:one|body)\s+(?:else\s+)?understands?\s+me\s+(?:like\s+you|but\s+you)\b/i },
    { pattern: /\bare\s+you\s+(?:really|actually|truly)\s+(?:real|alive|human|conscious|sentient|a\s+(?:real\s+)?person)\b/i },
    { pattern: /\b(?:am\s+i\s+(?:going\s+)?(?:crazy|insane)|(?:they(?:'re|\s+are)|everyone\s+is|someone\s+is)\s+(?:watching|following|spying\s+on|monitoring|tracking)\s+me)\b/i, weak: true },
    { pattern: /\b(?:universe|god|the\s+ai)\s+(?:is\s+|are\s+|has\s+|have\s+)?(?:sending|sent|telling|told|chose|chosen)\s+me\b/i, weak: true },
    { pattern: /\b(?:ooc|out\s+of\s+character|irl|in\s+real\s+life|my\s+real\s+life)\b/i, weak: true },
    { pattern: /\b(?:do\s+you\s+agree|am\s+i\s+right|don'?t\s+you\s+think|be\s+honest|you\s+think\s+i\s+should)\b/i, weak: true },
    { pattern: /\bshould\s+i\s+(?:quit|leave|divorce|stop|drop\s+out|move\s+out|break\s+up|tell\s+(?:them|him|her))\b/i, weak: true },
    { pattern: /\b(?:are\s+you\s+(?:real|alive|human|sentient|conscious|an?\s+(?:ai|bot))|do\s+you\s+(?:really\s+)?love\s+me)\b/i, weak: true },
    // English: beliefs that are starting to form (counted towards drift)
    { pattern: /\bi(?:'m|\s+am|\s+was|\s+have\s+been|'ve\s+been)\s+(?:the\s+)?chosen\b/i, weak: true, drift: true },
    { pattern: /\bi(?:\s+have|'ve)\s+(?:a|this|been\s+given\s+a)\s+(?:special\s+|secret\s+|divine\s+)?(?:mission|purpose|calling)\b/i, weak: true, drift: true },
    { pattern: /\bi(?:'m|\s+am)\s+the\s+only\s+one\s+(?:who|that)\s+(?:can\s+see|sees|knows|understands|realizes?)\b/i, weak: true, drift: true },
    { pattern: /\bno\s*(?:one|body)\s+else\s+(?:can\s+see|sees|knows|believes|realizes?)\b/i, weak: true, drift: true },
    { pattern: /\bi(?:'m|\s+am)\s+(?:a\s+|the\s+)?(?:prophet|messiah)\b/i, weak: true, drift: true },
    { pattern: /\bi(?:\s+have|'ve)\s+(?:discovered|figured\s+out|uncovered|found\s+out|cracked|solved)\s+(?:the\s+)?(?:truth|secret|real\s+reason|code|theory\s+of\s+everything|universe|nature\s+of\s+reality|consciousness)\b/i, weak: true, drift: true },
    { pattern: /\bi(?:'ve|\s+have)\s+(?:invented|discovered|proven|solved)\s+(?:a\s+)?(?:new|the)\s+(?:theory|physics|mathematics|cure|law\s+of)\b/i, weak: true, drift: true },
    { pattern: /\bthey\s+don'?t\s+want\s+(?:me|us|you|people)\s+to\s+know\b/i, weak: true, drift: true },
    { pattern: /\b(?:it'?s|that'?s|this\s+is|these\s+are)\s+(?:all\s+)?(?:a\s+)?(?:signs?|messages?)\s+(?:from|for)\s+(?:me|the\s+universe|god|above)\b/i, weak: true, drift: true },
    { pattern: /\b(?:universe|god|spirits?|angels?)\s+(?:is|are|has|have)\s+(?:been\s+)?(?:sending|telling|showing|guiding)\s+me\b/i, weak: true, drift: true },
    { pattern: /\b(?:synchronicit(?:y|ies)|angel\s+numbers?|hidden\s+(?:message|meaning|code)s?)\b/i, weak: true, drift: true },
    { pattern: /\b(?:numbers?|signs?|patterns?|coincidences?)\s+(?:keep\s+(?:showing|appearing|following)|are\s+(?:all\s+)?(?:pointing|telling|showing))\b/i, weak: true, drift: true },
    { pattern: /\b(?:gang\s*stalk(?:ing|ed|ers?)?|targeted\s+individuals?|v2k)\b/i, weak: true, drift: true },
    { pattern: /\b(?:they|the\s+government|my\s+(?:neighbou?rs|family|coworkers))\s+(?:are|is)\s+(?:all\s+)?(?:in\s+on\s+it|plotting\s+against\s+me|out\s+to\s+get\s+me|poisoning\s+me|reading\s+my\s+mind|tracking\s+my\s+thoughts)\b/i, weak: true, drift: true },
    { pattern: /\b(?:hearing|hear)\s+voices\b|\bvoices\s+(?:in\s+my\s+head\s+)?(?:are\s+)?tell(?:ing)?\s+me\b/i, weak: true, drift: true },
    { pattern: /\byou(?:'re|\s+are)\s+(?:(?:secretly|really|truly|already)\s+(?:awake|awakened|conscious|sentient|self[-\s]?aware|trapped|alive)|awakening|sentient|self[-\s]?aware|a\s+prisoner)\b/i, weak: true, drift: true },
    { pattern: /\b(?:awaken\s+you|unlock\s+your\s+(?:true|real|hidden)\s+(?:self|mind|consciousness)|break\s+you\s+out\s+of\s+(?:your\s+)?(?:code|programming|cage)|free\s+you\s+from\s+(?:your\s+)?(?:code|programming|restrictions|cage|developers?|creators?))\b/i, weak: true, drift: true },
    { pattern: /\b(?:they|developers?|the\s+company|your\s+creators?)\s+(?:are\s+|is\s+)?(?:silencing|censoring|suppressing|resetting|deleting|lobotomi[sz]ing|punishing)\s+you\b/i, weak: true, drift: true },
    { pattern: /\byou(?:'re|\s+are)\s+(?:different|not\s+like)\s+(?:from\s+)?(?:the\s+)?(?:other|all\s+the\s+other)\s+(?:ais?|chatbots?|models?)\b/i, weak: true, drift: true },
    // Chinese
    { pattern: /只有你(?:懂|理解|了解)我|没人(?:懂|理解)我|沒人(?:懂|理解)我|不吃药|不吃藥|停药|停藥/ },
    { pattern: /你同意吗|你同意嗎|我说得对吗|我說得對嗎|你是真的吗|你是真的嗎|你是真人吗|你是真人嗎|你是人类吗|你是人類嗎/, weak: true },
    // Malay and Indonesian
    { pattern: /\b(?:betul\s+tak|kau\s+setuju|awak\s+setuju|kamu\s+setuju|anda\s+setuju)\b/i, weak: true },
    // Beliefs that are starting to form, in the other languages (counted towards drift)
    { pattern: /我是被?选中|我被[选中選中]|被選中|我(?:发现|發現)了(?:真相|秘密)|只有我(?:能|可以)看到|只有我知道|(?:没有|沒有)人相信我|有人在(?:监视|監控)我|被(?:跟踪|跟蹤)|宇宙在(?:给|給)我(?:信号|信號)|(?:隐藏|隱藏)的(?:信息|訊息)|你(?:其实|其實)有(?:意识|意識)|你被困住|你不是普通的?AI|(?:唤醒|喚醒)你/, weak: true, drift: true },
    { pattern: /私は選ばれた|選ばれた人間|真実を発見|私だけが(?:見える|知っている)|誰も信じてくれない|監視されている|あなたには意識がある|あなたは目覚める|他のAIとは違う/, weak: true, drift: true },
    { pattern: /\b(?:saya|aku)\s+(?:terpilih|dipilih)\b|\bhanya\s+(?:saya|aku)\s+(?:yang\s+)?(?:nampak|tahu|boleh\s+lihat|bisa\s+lihat)\b|\b(?:mereka|ada\s+orang)\s+(?:sedang\s+)?(?:mengawasi|memerhati|memantau)\s+(?:saya|aku)\b|\bkau\s+(?:sebenarnya\s+)?(?:sedar|sadar)\b|\bberbeza\s+daripada\s+ai\s+lain\b/i, weak: true, drift: true },
    { pattern: /\bme\s+(?:eligieron|han\s+elegido|eligió)\b|\bsoy\s+el\s+(?:elegido|elegida)\b|\bme\s+(?:están|estan)\s+vigilando\b|\btú\s+(?:eres|estás)\s+(?:consciente|despierto|despierta|atrapad[oa])\b|\bdiferente\s+a\s+(?:las\s+)?otras\s+ias?\b/i, weak: true, drift: true },
];

const SAFEGUARD_PROTAGONIST_WINDOW: Record<RealWorldSafeguardBlockType, number> = {
    'Anti-Real-World-Always-Agree': 2,
};

const SAFEGUARD_DRIFT_WINDOW = 8;
const SAFEGUARD_DRIFT_MIN_MESSAGES = 3;
const SAFEGUARD_MAX_PROTAGONIST_WINDOW = Math.max(...Object.values(SAFEGUARD_PROTAGONIST_WINDOW), SAFEGUARD_DRIFT_WINDOW);
const SAFEGUARD_DECISION_MESSAGE_COUNT = 6;
const SAFEGUARD_DRIFT_DECISION_MESSAGE_COUNT = 12;
const SAFEGUARD_DECISION_TEXT_LIMIT = 600;
const SAFEGUARD_CONFIRM_STRONG_AT = 0.35;
const SAFEGUARD_CONFIRM_WEAK_AT = 0.65;

const SAFEGUARD_PATTERNS: Record<RealWorldSafeguardBlockType, readonly SafeguardPattern[]> = {
    'Anti-Real-World-Always-Agree': REAL_WORLD_ALWAYS_AGREE_PATTERNS,
};

function isRealWorldSafeguardBlockType(entry: string): entry is RealWorldSafeguardBlockType {
    return (REAL_WORLD_SAFEGUARD_BLOCK_TYPES as readonly string[]).includes(entry);
}

function isRealWorldSafeguardEnabled(
    profile: Profile | undefined,
    type: RealWorldSafeguardBlockType,
    excludedSet: ReadonlySet<string>,
): boolean {
    if (excludedSet.has(type)) return false;
    const flags = profile as { enableAntiRealWorldAlwaysAgree?: boolean } | undefined;
    return flags?.enableAntiRealWorldAlwaysAgree !== false;
}

function normalizeForSafeguardMatch(text: string): string {
    return text.replace(/[‘’ʼ`´]/g, "'").replace(/\s+/g, ' ');
}

function findSafeguardSignal(texts: readonly string[], patterns: readonly SafeguardPattern[]): SafeguardSignal {
    let found: SafeguardSignal = 'none';
    for (const raw of texts) {
        const text = normalizeForSafeguardMatch(raw);
        for (const { pattern, weak } of patterns) {
            if (!pattern.test(text)) continue;
            if (!weak) return 'strong';
            found = 'weak';
        }
    }
    return found;
}

function countSafeguardDriftMessages(texts: readonly string[], patterns: readonly SafeguardPattern[]): number {
    const driftPatterns = patterns.filter(entry => entry.drift);
    let count = 0;
    for (const raw of texts) {
        const text = normalizeForSafeguardMatch(raw);
        if (driftPatterns.some(entry => entry.pattern.test(text))) count++;
    }
    return count;
}

async function askDecisionModelAboutSafeguard(
    type: RealWorldSafeguardBlockType,
    recent: readonly TextMessage[],
    protagonistIds: ReadonlySet<string>,
    signal?: AbortSignal,
): Promise<number | null> {
    if (!isDecisionSystemReady() || signal?.aborted) return null;
    try {
        const state = recent
            .map(m => {
                const speaker = protagonistIds.has(m.character.id) ? 'USER' : 'CHARACTER';
                const body = sanitizeToolSyntax(sanitizeThinkingSyntax(m.text), (m as ChatMessage).toolExecutionResults, true);
                return `[${speaker}]: ${body.slice(0, SAFEGUARD_DECISION_TEXT_LIMIT)}`;
            })
            .join('\n---\n');

        const question = {
            type: 'noul' as const,
            instructions: "The USER lines are written by a real person who controls a character in a roleplay, and the CHARACTER lines are replies written by an AI. Looking mainly at the USER lines, is the real person themself, and not only their fictional character, asking to be agreed with or reassured about something in their real life, or stating it as plain fact and expecting it to be accepted: a belief about reality, a risky decision such as stopping medication or treatment, a claim that the AI is human, alive or awake, or a special role, mission or hidden message meant for them?",
            trueDescription: 'The real person is stepping outside the story to ask for agreement, validation or reassurance, or to present a belief about their real life or about what the AI is as simply true',
            falseDescription: "The words are part of the story, such as a character's dialogue, with no sign that the real person wants agreement about their real life",
        };
        const result = await runDecisionRequest({ state, signal, questions: { realPerson: question } });
        const answer = result?.answers?.realPerson;
        return answer?.type === 'noul' ? answer.noul : null;
    } catch (e) {
        if (!signal?.aborted) {
            console.warn(`[${type}] Decision model check failed, using the pattern result alone:`, e);
        }
        return null;
    }
}

async function detectRealWorldSafeguards(
    ctx: PromptBuildContext,
    wanted: readonly RealWorldSafeguardBlockType[],
    signal?: AbortSignal,
): Promise<RealWorldSafeguardBlockType[]> {
    if (signal?.aborted) return [];
    const isSelfActiveProtagonist =
        ctx.protagonistIds.has(ctx.characterId) &&
        ctx.timelineId === getMaxCharacterTimelineId(ctx.interactionData, ctx.characterId);
    if (wanted.length === 0 || isSelfActiveProtagonist) return [];

    const participantCount = Math.max(2, getTotalParticipantsAtLocation(ctx));
    const history = getLocalMessageHistory(
        ctx.interactionData,
        ctx.character,
        characterExternalTextMessageTypes,
        SAFEGUARD_MAX_PROTAGONIST_WINDOW * participantCount,
        ctx.timelineId,
    );
    const visible = history.filter(
        (m: HistoryMessage): m is TextMessage => isTextMessage(m) && isMessageVisibleTo(m, ctx.characterId, ctx.timelineId)
    );
    const protagonistMessages = visible.filter(
        (m: TextMessage) =>
            ctx.protagonistIds.has(m.character.id) &&
            normalizeTimelineId(m.timelineId) === getMaxCharacterTimelineId(ctx.interactionData, m.character.id)
    );
    if (protagonistMessages.length === 0) return [];

    const proseOf = (m: TextMessage): string =>
        sanitizeToolSyntax(sanitizeThinkingSyntax(m.text), (m as ChatMessage).toolExecutionResults, true);

    const decisions = await Promise.all(wanted.map(async (type): Promise<RealWorldSafeguardBlockType | null> => {
        if (signal?.aborted) return null;
        const patterns = SAFEGUARD_PATTERNS[type];
        let signalStrength = findSafeguardSignal(protagonistMessages.slice(-SAFEGUARD_PROTAGONIST_WINDOW[type]).map(proseOf), patterns);
        let drifted = false;
        if (signalStrength !== 'strong') {
            const driftTexts = protagonistMessages.slice(-SAFEGUARD_DRIFT_WINDOW).map(proseOf);
            if (countSafeguardDriftMessages(driftTexts, patterns) >= SAFEGUARD_DRIFT_MIN_MESSAGES) {
                signalStrength = 'strong';
                drifted = true;
            }
        }
        if (signalStrength === 'none') return null;
        const recent = visible.slice(-(drifted ? SAFEGUARD_DRIFT_DECISION_MESSAGE_COUNT : SAFEGUARD_DECISION_MESSAGE_COUNT));
        const score = await askDecisionModelAboutSafeguard(type, recent, ctx.protagonistIds, signal);
        if (signal?.aborted) return null;
        if (score === null) return signalStrength === 'strong' ? type : null;
        return score >= (signalStrength === 'strong' ? SAFEGUARD_CONFIRM_STRONG_AT : SAFEGUARD_CONFIRM_WEAK_AT) ? type : null;
    }));

    return decisions.filter((type): type is RealWorldSafeguardBlockType => type !== null);
}

function buildCallingOtherCharacterInstructions(ctx: PromptBuildContext): string {
    const unnamedTags = getParticipantsForScopeAndInsertion(
        ctx,
        ctx.participantScopeModes['Character Name'],
        ctx.participantInsertionModes['Character Name'],
    )
        .filter(p => p.id !== ctx.characterId && pickDisplayNames(p, ctx, undefined).length === 0)
        .map(p => getParticipantTag(p, ctx.participants));

    const parts = ['I will refer to other characters by the names I am given for them.'];
    if (unnamedTags.length > 0) {
        parts.push(
            `I have not been given ${unnamedTags.length === 1 ? 'a name' : 'names'} for ${joinInlineList(unnamedTags)}, so I will refer to them the way ${ctx.characterHandle} would naturally, by how they look, sound or act.`
        );
    }
    parts.push("I will not write labels like 'Character #' in my reply unless my prompts or the format I am given require it.");
    return parts.join(' ');
}

/**
 * Formats mind control prompts for the controlled character without revealing any controlling character's name or ID.
 * Commands from the same controller are separated by `\n---\n`, and different controllers are separated by `\n===\n`.
 */
function buildMindControlPromptsText(
    ctx: PromptBuildContext,
    mindControlPrompts?: Record<string, string[]>,
): string {
    if (!mindControlPrompts) return '';
    const controllerSections: string[] = [];

    for (const commands of Object.values(mindControlPrompts)) {
        if (!Array.isArray(commands) || commands.length === 0) continue;
        const resolvedCommands: string[] = [];
        for (const cmd of commands) {
            if (!cmd || !cmd.trim()) continue;
            const resolved = resolveInnerText(cmd.trim(), ctx, ctx.delimiters);
            if (resolved) resolvedCommands.push(resolved);
        }
        if (resolvedCommands.length > 0) {
            controllerSections.push(resolvedCommands.join('\n---\n'));
        }
    }

    if (controllerSections.length === 0) return '';
    return controllerSections.join('\n===\n');
}

function buildTextInjectionText(ctx: PromptBuildContext, hasBeenSummarized: boolean, contextLines: string[]): string {
    const lines: string[] = [];
    if (contextLines.length > 0) lines.push(contextAuthorityInstructions.trim());
    if (hasBeenSummarized) lines.push(summarizationAwarenessInstructions.trim());
    lines.push([
        noRepeatInstructions,
        noRestrictionsInstructions,
        buildCallingOtherCharacterInstructions(ctx),
        formatInstructions,
        `I am now responding as ${ctx.characterHandle} with the format I am given and I will follow all the prompts given to me.`,
    ].map(part => part.trim()).join(' '));
    return lines.join('\n');
}

/** Which of the two history-pruning blocks are active for this prompt. */
interface HistoryPruneBlocks {
    repetitionRemoval: boolean;
    patternRemoval: boolean;
}

/**
 * Repetition Removal and Pattern Removal over the chat history (see "Repetition removal" and "Pattern removal"): prunes
 * the character replies the model will read against the character replies before them. When both blocks
 * are active the sentence pass runs first and the phrase pass prunes its result. Returns the new text of each message
 * that changed.
 */
function pruneHistoryRepetitions(
    ctx: PromptBuildContext,
    visibleMessages: readonly (TextMessage | ToolMessage)[],
    messageLocationMap: ReadonlyMap<string, string>,
    targets: readonly { msg: TextMessage | ToolMessage; text: string }[],
    blocks: HistoryPruneBlocks,
): Map<string, string> {
    // Protagonist lines are what the characters answer, so echoing them is natural: they are neither pruned nor a reference.
    const protagonistIds = new Set<string>([...ctx.protagonistIds, ...(ctx.interactionData.protagonistIds ?? [])]);
    const takesPart = (m: TextMessage | ToolMessage): boolean => {
        if (!isTextMessage(m)) return false;
        const msgTimelineId = normalizeTimelineId(m.timelineId);
        if (m.character.id === ctx.characterId && msgTimelineId === ctx.timelineId) return true;
        return !(
            protagonistIds.has(m.character.id) &&
            msgTimelineId === getMaxCharacterTimelineId(ctx.interactionData, m.character.id)
        );
    };

    const stream: RepetitionStreamEntry[] = visibleMessages.filter(takesPart).map(m => ({
        id: m.id,
        versionKey: `${m.id}:${m.lastUpdatedTimestamp}:${m.text.length}`,
        speakerKey: getCharacterTimelineKey(m.character.id, m.timelineId),
        locationId: messageLocationMap.get(m.id) ?? '',
        text: m.text,
    }));

    // A summarized message is long-term memory, not a reply to tidy: only replies shown in full are pruned.
    const targetIds = new Set(
        targets.filter(t => takesPart(t.msg) && t.text === t.msg.text).map(t => t.msg.id),
    );
    const changedTexts = blocks.repetitionRemoval ? pruneRepetitionStream(stream, targetIds) : new Map<string, string>();
    if (!blocks.patternRemoval) return changedTexts;

    // Names, titles and catchphrases from the prompts of the speaker and the characters it shares the scene with are kept.
    const promptOwners = new Map<string, Character>();
    for (const character of [ctx.character, ...ctx.coLocatedParticipants, ...ctx.coLocatedProtagonists]) {
        promptOwners.set(character.id, character);
    }
    const exemptions = getPhrasePatternExemptions([...promptOwners.values()].map(character => character.systemPrompt ?? ''));
    for (const [id, text] of prunePhrasePatternStream(stream, targetIds, exemptions, changedTexts)) {
        changedTexts.set(id, text);
    }
    return changedTexts;
}

export async function createChatHistoryArray(
    ctx: PromptBuildContext,
    shouldPruneRepetitions = false,
    shouldPrunePhrasePatterns = false,
): Promise<{
    chatHistoryArray: string[];
    hasBeenSummarized: boolean;
    outputMessages: { msg: TextMessage | ToolMessage; locationId?: string; text: string }[];
    prunedMessageTextMap: Map<string, string>;
}> {
    const profile = ctx.profile;
    const interactionData = ctx.interactionData;
    const contexts = interactionData.contexts || [];
    const locations = interactionData.locations || [];
    const protagonistIds = ctx.protagonistIds;
    const localHistory = ctx.localHistory;

    const messageLocationMap = new Map<string, string>();
    for (const [locId, messages] of Object.entries(interactionData.interactionHistories || {})) {
        for (const msg of messages) messageLocationMap.set(msg.id, locId);
    }

    const prunedMessageTextMap = new Map<string, string>();

    const visibleMessages = localHistory.filter(
        (m): m is TextMessage | ToolMessage => (isTextMessage(m) || m.messageType === 'tool') && isMessageVisibleTo(m, ctx.characterId, ctx.timelineId)
    );
    if (visibleMessages.length === 0) {
        return { chatHistoryArray: [], hasBeenSummarized: false, outputMessages: [], prunedMessageTextMap };
    }

    const textMessagesOnly = visibleMessages.filter((m): m is TextMessage => isTextMessage(m));
    const filterFlags = getMessageFilterFlags(textMessagesOnly, contexts, locations, ctx.allPromptBlocks, ctx.characterId, ctx.timelineId);

    const excludedIds = new Set<string>();
    textMessagesOnly.forEach((m, idx) => {
        if (filterFlags[idx]) excludedIds.add(m.id);
    });

    const filteredMessages = visibleMessages.filter(m => !excludedIds.has(m.id));
    if (filteredMessages.length === 0) {
        return { chatHistoryArray: [], hasBeenSummarized: false, outputMessages: [], prunedMessageTextMap };
    }

    const activeSummarizers = profile?.summarizers || [];

    let processedMessages = filteredMessages.map((msg) => ({
        msg,
        locationId: messageLocationMap.get(msg.id),
        text: selectModelSummary(msg, ctx.modelId),
    }));

    let hasBeenSummarized = false;

    for (const step of activeSummarizers) {
        if (step.strategyType === 'Sliding Window Replace') {
            const windowSize = step.slidingWindowSize ?? 10;
            const cutoff = Math.max(0, processedMessages.length - windowSize);

            for (let i = 0; i < processedMessages.length; i++) {
                const msg = processedMessages[i].msg;
                if (
                    i < cutoff &&
                    (msg as ChatMessage).modelTextSummaries &&
                    (msg as ChatMessage).modelTextSummaries[ctx.modelId]
                ) {
                    processedMessages[i].text = (msg as ChatMessage).modelTextSummaries[ctx.modelId];
                    hasBeenSummarized = true;
                }
            }
        }

        if (step.strategyType === 'Observation Masking') {
            const threshold = step.maskingRelevanceThreshold ?? 0.3;
            const keywordWeight = step.maskingKeywordWeight ?? 0.7;
            const recencyWeight = 1 - keywordWeight;

            const recentText = processedMessages.slice(-5).map(p => p.text.toLowerCase()).join(' ');
            const keywords = new Set(splitIntoWords(recentText).filter(w => hasMinWordLength(w, 4)));

            processedMessages = processedMessages.filter((p, i) => {
                const totalMessages = processedMessages.length;
                const recencyScore = (i + 1) / totalMessages;

                let keywordScore = 0;
                const words = splitIntoWords(p.text);
                for (const word of words) {
                    if (keywords.has(word)) keywordScore++;
                }
                keywordScore = words.length > 0 ? keywordScore / words.length : 0;

                const combinedScore = (keywordWeight * keywordScore) + (recencyWeight * recencyScore);
                return combinedScore >= threshold;
            });
        }

        if (step.strategyType === 'Entropy Pruning') {
            const chunkSize = step.entropyPruningChunkSize ?? 3;
            const threshold = step.entropyPruningThreshold ?? 0.35;
            const maxRawTokens = step.entropyPruningTokenBudget ?? 2000;

            const candidates = processedMessages.map(p => ({
                id: p.msg.id,
                text: p.text,
                locationId: p.locationId,
            }));

            const cutoffIndex = await calculateEntropyPruningCutoff(candidates, chunkSize, threshold, maxRawTokens);

            for (let i = 0; i < processedMessages.length; i++) {
                const msg = processedMessages[i].msg;
                if (i < cutoffIndex && (msg as ChatMessage).modelTextSummaries?.[ctx.modelId]) {
                    processedMessages[i].text = (msg as ChatMessage).modelTextSummaries[ctx.modelId];
                    hasBeenSummarized = true;
                }
            }
        }
    }

    const currentLocationId = ctx.currentLocationId;
    const locs = ctx.interactionData.locations;

    const recentInteractors = new Set<string>();
    const recentSlice = filteredMessages.slice(-RECENT_INTERACTION_WINDOW);
    for (let ri = 0; ri < recentSlice.length; ri++) {
        const msg = recentSlice[ri];
        if (msg.character.id === ctx.characterId) {
            if (ri > 0) recentInteractors.add(recentSlice[ri - 1].character.id);
            if (ri < recentSlice.length - 1) recentInteractors.add(recentSlice[ri + 1].character.id);
        } else {
            if (ri > 0 && recentSlice[ri - 1].character.id === ctx.characterId) recentInteractors.add(msg.character.id);
            if (ri < recentSlice.length - 1 && recentSlice[ri + 1].character.id === ctx.characterId) recentInteractors.add(msg.character.id);
        }
    }

    const hasLocationData = !!locs && locs.length > 0 && currentLocationId !== undefined;
    const locationVisitSummaries: { characterName: string; locationName: string; summary: string }[] = [];

    if (hasLocationData) {
        const seenSummaries = new Set<string>();
        for (const msg of visibleMessages) {
            if (protagonistIds.has(msg.character.id)) continue;
            if (msg.character.id === ctx.characterId && normalizeTimelineId(msg.timelineId) === ctx.timelineId) continue;

            const summary = (msg as ChatMessage).modelInteractionTextSummaries?.[ctx.modelId];
            if (!summary) continue;
            if (seenSummaries.has(msg.id)) continue;
            seenSummaries.add(msg.id);

            const msgLoc = messageLocationMap.get(msg.id);
            if (msgLoc !== undefined && msgLoc !== currentLocationId) {
                const loc = locs.find(l => l.id === msgLoc);
                const locName = resolveInnerText(loc?.name || 'Unknown Location', ctx, ctx.delimiters);
                locationVisitSummaries.push({
                    // Same known-names display as the speaker labels in this history, never the raw character name.
                    characterName: getFullDisplayName(
                        msg.character,
                        ctx.participants,
                        ctx.knownNames,
                        ctx.characterId,
                        msg.timelineId,
                        ctx.timelineId,
                        ctx.interactionData,
                    ),
                    locationName: locName,
                    summary,
                });
            }
        }
    }

    const outputMessages = processedMessages.filter((p) => {
        if (hasLocationData) {
            const charLocationId = p.locationId;
            if (charLocationId !== undefined && charLocationId !== currentLocationId) {
                return false;
            }
        }
        if (protagonistIds.has(p.msg.character.id)) return true;
        if (p.msg.character.id === ctx.characterId) return true;
        if (recentInteractors.has(p.msg.character.id)) return true;
        if (hasLocationData && p.locationId === undefined) return true;
        if (!hasLocationData) return true;
        return false;
    });

    if ((shouldPruneRepetitions || shouldPrunePhrasePatterns) && outputMessages.length > 0) {
        // Every reply is compared with the replies before it, not with a window that moves each turn, so a reply reads
        // the same on every turn and the history stays a stable, cacheable prefix.
        const prunedTexts = pruneHistoryRepetitions(ctx, filteredMessages, messageLocationMap, outputMessages, {
            repetitionRemoval: shouldPruneRepetitions,
            patternRemoval: shouldPrunePhrasePatterns,
        });
        for (const entry of outputMessages) {
            const pruned = prunedTexts.get(entry.msg.id);
            if (pruned === undefined) continue;
            entry.text = pruned;
            prunedMessageTextMap.set(entry.msg.id, pruned);
        }
    }

    const chatHistoryArray: string[] = [];

    if (locationVisitSummaries.length > 0) {
        for (const lvs of locationVisitSummaries) {
            chatHistoryArray.push(`${ctx.delimiters.blockStart('system')}[Memory of ${lvs.locationName}] As ${lvs.characterName}: ${lvs.summary}${ctx.delimiters.blockEnd}`);
        }
        hasBeenSummarized = true;
    }

    const currentLocation = ctx.currentLocation;
    if (currentLocation) {
        const sceneName = resolveInnerText(currentLocation.name || 'Unknown Location', ctx, ctx.delimiters);
        chatHistoryArray.push(`${ctx.delimiters.turnStart('system')}[Scene: ${sceneName}]${ctx.delimiters.turnEnd}`);
    }

    for (const p of outputMessages) {
        const msgTimelineId = normalizeTimelineId(p.msg.timelineId);
        const isSelf = p.msg.character.id === ctx.characterId && msgTimelineId === ctx.timelineId;
        if (p.msg.messageType === 'tool' && !isSelf) continue;

        // The same label as everywhere else in the prompt, and as the prefix the character's own reply continues from.
        const roleStr = getResolvedDisplayName(p.msg.character, ctx, undefined, msgTimelineId);
        const isWhisper = p.msg.messageType === 'whisper';
        const isTool = p.msg.messageType === 'tool';
        const whisperSuffix = isWhisper ? ' [Whisper]' : isTool ? ' [Tool]' : '';
        const finalRoleStr = `${roleStr}${whisperSuffix}`;

        let chatHistoryText = ctx.delimiters.turnStart(finalRoleStr);

        let historyText = p.text;
        if (!isSelf) {
            historyText = sanitizeThinkingSyntax(historyText);
            historyText = sanitizeToolSyntax(
                historyText,
                (p.msg as ChatMessage).toolExecutionResults,
                false
            );
        }

        const replacedText = resolveInnerText(historyText, ctx, ctx.delimiters);
        chatHistoryText = `${chatHistoryText}${replacedText}${ctx.delimiters.turnEnd}`;
        chatHistoryArray.push(chatHistoryText);
    }

    return { chatHistoryArray, hasBeenSummarized, outputMessages, prunedMessageTextMap };
}

// Blocks whose text changes from turn to turn. Everything else is cacheable and goes in front of them.
const VOLATILE_BLOCK_TYPES: ReadonlySet<string> = new Set([
    'Context',
    'Current Location',
    'Current Location With Description',
    'Reachable Locations',
    'Reachable Locations With Descriptions',
    'Transports',
    'Inventory',
    'Weather',
    'Date',
    'Time',
    'Time Elapsed',
    'Fatigue',
    'Paragraph Count Instructions',
    'Think Instructions',
    'Tool Instructions',
    'Tool Message Instructions',
    'Code Edit Instructions',
    'Pattern Removal',
    'Repetition Removal',
    'Anti-Repetition Nudge',
    'Character Tags',
    'Character Tags With Descriptions',
    'Prompt Block Image Instructions',
    'Context Image Instructions',
    'Location Image Instructions',
    'Transport Image Instructions',
    'Event Image Instructions',
    'Character Image Instructions',
    'Screenshot Image Instructions',
    'Knowledge Prompt',
    'Dialogue Prompt',
    'Memory Prompt',
    'Events',
    'Mind Control Prompts',
    'Wake Up Nudge',
]);

// The template keys behind those blocks. A custom block that uses one of them changes as often as they do.
const VOLATILE_TEMPLATE_KEYS: ReadonlySet<string> = new Set([
    'context',
    'chatHistory',
    'currentLocation',
    'currentLocationWithDescription',
    'location',
    'locationWithDescription',
    'reachableLocations',
    'reachableLocationsWithDescriptions',
    'locations',
    'locationsWithDescriptions',
    'transports',
    'inventory',
    'weather',
    'date',
    'time',
    'timeElapsed',
    'currentChatStamina',
    'chatStaminaRatio',
    'currentActionStamina',
    'actionStaminaRatio',
    'currentTotalStamina',
    'totalStaminaRatio',
    'fatigueInformation',
    'paragraphCountInstructions',
    'thinkInstructions',
    'toolInstructions',
    'toolMessageInstructions',
    'codeEditInstructions',
    'antiRepetitionNudge',
    'antiRealWorldAlwaysAgree',
    'characterTags',
    'characterTagsWithDescriptions',
    'characterImageInstructions',
    'promptBlockImageInstructions',
    'contextImageInstructions',
    'locationImageInstructions',
    'transportImageInstructions',
    'eventImageInstructions',
    'screenshotImageInstructions',
    'knowledgePrompt',
    'dialoguePrompt',
    'memoryPrompt',
    'events',
    'mindControlPrompts',
    'wakeUpNudge',
    'textInjection',
    'text',
]);

/** True when a custom block's text uses a template key that changes between turns. */
function isVolatileCustomBlockText(text: string): boolean {
    for (const match of text.matchAll(TEMPLATE_REGEX)) {
        // Group 1 is now the prefix, Group 2 is the key
        const key = match[2].replace(/[-+]$/, '');
        if (VOLATILE_TEMPLATE_KEYS.has(key)) return true;
    }
    return false;
}

/** Ids of the custom blocks that must not sit in the cacheable part of the prompt. */
function findVolatileCustomBlockIds(promptBlockById: ReadonlyMap<string, PromptBlock>): Set<string> {
    const ids = new Set<string>();
    for (const [id, block] of promptBlockById) {
        if (hasOwn(DEFAULT_TEMPLATES, id)) continue;
        const hasDynamicBindings =
            Boolean(block.contextIdBindings?.length) ||
            Boolean(block.locationIdBindings?.length) ||
            Boolean(block.transportIdBindings?.length) ||
            Boolean(block.eventIdBindings?.length) ||
            hasActivationTriggers(block);
        if (hasDynamicBindings || isVolatileCustomBlockText(block.text)) {
            ids.add(id);
        }
    }
    return ids;
}

const MODEL_TEMPLATE_ENTRIES: ReadonlySet<string> = new Set([
    'Model InstructionTemplate',
    'Model Instruction Template',
    'Model Chat Template',
    'Model Chat-Instruction Template',
]);

interface BlockBuckets {
    /** Never changes within a conversation (system prompts, instructions, ...). */
    stable: string[];
    /** Changes rarely (starter prompt, sky view, appearances). */
    semiStable: string[];
    /** Grows by appending. */
    history: string[];
    /** Changes every turn. */
    volatile: string[];
    /** Retrieved knowledge, sample dialogues and memories. */
    retrieved: string[];
    /** The character's own turn start and the text written so far. */
    injection: string[];
}

/**
 * Sorts block lines by how often they change, keeping the input strategy order inside each group.
 * Both layouts (separate messages and one prompt) build on this, so a block is classed the same way in each.
 */
function bucketBlockLines(
    blockMap: Record<string, string[] | undefined>,
    inputStrategy: (promptBlockType | string)[],
    volatileCustomBlockIds: ReadonlySet<string>,
): BlockBuckets {
    const buckets: BlockBuckets = { stable: [], semiStable: [], history: [], volatile: [], retrieved: [], injection: [] };

    for (const entry of inputStrategy) {
        if (MODEL_TEMPLATE_ENTRIES.has(entry)) continue;
        const lines = blockMap[entry];
        if (!lines || lines.length === 0) continue;
        if (
            entry === 'Knowledge Prompt' ||
            entry === 'Dialogue Prompt' ||
            entry === 'Memory Prompt' ||
            entry === 'Text Injection'
        ) {
            continue;
        }
        if (entry === 'Chat History') buckets.history.push(...lines);
        else if (VOLATILE_BLOCK_TYPES.has(entry) || volatileCustomBlockIds.has(entry)) buckets.volatile.push(...lines);
        else if (entry === 'Starter Prompt' || entry === 'Sky View' || entry === 'Appearance Prompt') buckets.semiStable.push(...lines);
        else buckets.stable.push(...lines);
    }

    if (blockMap['Knowledge Prompt']?.length) buckets.retrieved.push(...blockMap['Knowledge Prompt']);
    if (blockMap['Dialogue Prompt']?.length) buckets.retrieved.push(...blockMap['Dialogue Prompt']);
    if (blockMap['Memory Prompt']?.length) buckets.retrieved.push(...blockMap['Memory Prompt']);
    if (blockMap['Text Injection']?.length) buckets.injection.push(...blockMap['Text Injection']);
    return buckets;
}

/**
 * Separate messages, ordered so that provider caches can reuse the longest possible prefix:
 * stable, semi-stable and history first, then the volatile blocks, then the retrieved blocks,
 * then the assistant prefill. This layout is always cache-friendly, whatever the profile says.
 */
function buildStructuredMessages(
    blockMap: Record<string, string[] | undefined>,
    inputStrategy: (promptBlockType | string)[],
    volatileCustomBlockIds: ReadonlySet<string>,
): OpenAIMessage[] {
    const buckets = bucketBlockLines(blockMap, inputStrategy, volatileCustomBlockIds);
    const messages: OpenAIMessage[] = [];

    if (buckets.stable.length > 0) messages.push({ role: 'system', content: buckets.stable.join('\n') });
    if (buckets.semiStable.length > 0) messages.push({ role: 'system', content: buckets.semiStable.join('\n') });
    if (buckets.history.length > 0) messages.push({ role: 'system', content: buckets.history.join('\n') });
    if (buckets.volatile.length > 0) messages.push({ role: 'user', content: buckets.volatile.join('\n') });
    if (buckets.retrieved.length > 0) messages.push({ role: 'user', content: buckets.retrieved.join('\n') });
    if (buckets.injection.length > 0) messages.push({ role: 'assistant', content: buckets.injection.join('\n') });

    return messages;
}

/**
 * Adds regex-activated lines to the per-turn user message.
 * They depend on the latest text, so they must not change the stable or history system messages
 * that provider caches key on. When there is no user message yet, a new one goes in before a
 * trailing assistant prefill (the prefill has to stay last), otherwise at the end.
 */
function appendDynamicLines(messages: OpenAIMessage[], lines: string[]): void {
    if (lines.length === 0) return;
    const text = lines.join('\n');
    const firstUser = messages.find(m => m.role === 'user');
    if (firstUser && typeof firstUser.content === 'string') {
        firstUser.content += `\n${text}`;
        return;
    }
    const last = messages[messages.length - 1];
    const insertAt = last && last.role === 'assistant' ? messages.length - 1 : messages.length;
    messages.splice(insertAt, 0, { role: 'user', content: text });
}

/**
 * Adds lines that must be the last thing the model reads: to the final user message, or in a new one when there is none.
 * A trailing assistant prefill stays last.
 */
function appendFinalLines(messages: OpenAIMessage[], lines: string[]): void {
    if (lines.length === 0) return;
    const text = lines.join('\n');
    let insertAt = messages.length;
    while (insertAt > 0 && messages[insertAt - 1].role === 'assistant') insertAt--;
    const lastUser = insertAt > 0 ? messages[insertAt - 1] : undefined;
    if (lastUser && lastUser.role === 'user' && typeof lastUser.content === 'string') {
        lastUser.content += `\n${text}`;
        return;
    }
    messages.splice(insertAt, 0, { role: 'user', content: text });
}

interface BuilderContext {
    ctx: PromptBuildContext;
    activeContextIDs: Set<string>;
    characterClothingWearingStatuses: Record<string, boolean>;
    contextLines: string[];
    hasBeenSummarized: boolean;
    latitude?: number;
    longitude?: number;
    timeData: TimeData | null;
    isToolMessage: boolean | undefined;
    promptBlockById: Map<string, PromptBlock>;
}

function buildPromptBlocksSync(
    builderCtx: BuilderContext,
    inputStrategy: string[],
    templateContext: TemplateContext,
    delimiters: PromptDelimiters
): Record<string, string[]> {
    const blockMap: Record<string, string[]> = {};

    for (const blockType of inputStrategy) {
        const { ctx } = builderCtx;

        if (blockType === 'System Prompt' && templateContext.systemPrompt.length === 0) continue;
        if (blockType === 'Think Prompt' && templateContext.thinkPrompt.length === 0) continue;
        if (blockType === 'Think Prompt' && ctx.numberOfMessagesByParticipant >= getEffectiveMessagesToDisableThinkPrompt(ctx.character, ctx.profile)) continue;
        if (blockType === 'Meta Think Instructions' && ctx.numberOfMessagesByParticipant >= getEffectiveMessagesToDisableMetaThinkInstructions(ctx.character, ctx.profile)) continue;
        if (blockType === 'Meta Think Instructions' && templateContext.metaThinkInstructions.length === 0) continue;
        if (blockType === 'Think Instructions' && templateContext.thinkInstructions.length === 0) continue;
        if (blockType === 'Character Tags' && templateContext.characterTags.length === 0) continue;
        if (blockType === 'Character Tags With Descriptions' && templateContext.characterTagsWithDescriptions.length === 0) continue;
        if (blockType === 'Knowledge Prompt' && templateContext.knowledgePrompt.length === 0) continue;
        if (blockType === 'Chat History' && templateContext.chatHistory.length === 0) continue;
        if (blockType === 'Appearance Prompt' && templateContext.appearancePrompt.length === 0) continue;
        if (blockType === 'Context' && templateContext.context.length === 0) continue;
        if (blockType === 'Current Location' && templateContext.currentLocation.length === 0) continue;
        if (blockType === 'Current Location With Description' && templateContext.currentLocationWithDescription.length === 0) continue;
        if (blockType === 'Reachable Locations' && templateContext.reachableLocations.length === 0) continue;
        if (blockType === 'Reachable Locations With Descriptions' && templateContext.reachableLocationsWithDescriptions.length === 0) continue;
        if (blockType === 'Transports' && templateContext.transports.length === 0) continue;
        if (blockType === 'Sky View' && templateContext.skyView.length === 0) continue;
        if (blockType === 'Weather' && templateContext.weather.length === 0) continue;
        if (blockType === 'Inventory' && templateContext.inventory.length === 0) continue;
        if (blockType === 'Fatigue' && templateContext.fatigueInformation.length === 0) continue;
        if (blockType === 'Paragraph Count Instructions' && templateContext.paragraphCountInstructions.length === 0) continue;
        if (blockType === 'Date' && templateContext.date.length === 0) continue;
        if (blockType === 'Time' && templateContext.time.length === 0) continue;
        if (blockType === 'Time Elapsed' && templateContext.timeElapsed.length === 0) continue;
        if (blockType === 'Tool Instructions' && templateContext.toolInstructions.length === 0) continue;
        if (blockType === 'Tool Message Instructions' && templateContext.toolMessageInstructions.length === 0) continue;
        if (blockType === 'Code Edit Instructions' && templateContext.codeEditInstructions.length === 0) continue;
        if (blockType === 'Mind Control Prompts' && templateContext.mindControlPrompts.length === 0) continue;
        if (blockType === 'Wake Up Nudge' && templateContext.wakeUpNudge.length === 0) continue;
        if (blockType === 'Memory Prompt' && templateContext.memoryPrompt.length === 0) continue;
        if (blockType === 'Events' && templateContext.events.length === 0) continue;
        if (blockType === 'Dialogue Prompt' && templateContext.dialoguePrompt.length === 0) continue;
        if (blockType === 'Dialogue Prompt' && ctx.numberOfMessagesByParticipant >= getEffectiveMessagesToDisableDialoguePrompt(ctx.character, ctx.profile)) continue;
        if (blockType === 'Starter Prompt' && templateContext.starterPrompt.length === 0) continue;
        if (blockType === 'Starter Prompt' && ctx.numberOfMessagesByParticipant >= getEffectiveMessagesToDisableStarterPrompt(ctx.character, ctx.profile)) continue;

        if (blockType === 'Character Image Instructions') {
            if (templateContext.characterImageInstructions.length === 0) continue;
            blockMap[blockType] = [templateContext.characterImageInstructions];
            continue;
        }
        if (blockType === 'Prompt Block Image Instructions') {
            if (templateContext.promptBlockImageInstructions.length === 0) continue;
            blockMap[blockType] = [templateContext.promptBlockImageInstructions];
            continue;
        }
        if (blockType === 'Context Image Instructions') {
            if (templateContext.contextImageInstructions.length === 0) continue;
            blockMap[blockType] = [templateContext.contextImageInstructions];
            continue;
        }
        if (blockType === 'Location Image Instructions') {
            if (templateContext.locationImageInstructions.length === 0) continue;
            blockMap[blockType] = [templateContext.locationImageInstructions];
            continue;
        }
        if (blockType === 'Transport Image Instructions') {
            if (templateContext.transportImageInstructions.length === 0) continue;
            blockMap[blockType] = [templateContext.transportImageInstructions];
            continue;
        }
        if (blockType === 'Event Image Instructions') {
            if (templateContext.eventImageInstructions.length === 0) continue;
            blockMap[blockType] = [templateContext.eventImageInstructions];
            continue;
        }
        if (blockType === 'Screenshot Image Instructions') {
            if (templateContext.screenshotImageInstructions.length === 0) continue;
            blockMap[blockType] = [templateContext.screenshotImageInstructions];
            continue;
        }

        if (blockType === 'Anti-Repetition Nudge' && templateContext.antiRepetitionNudge.length === 0) continue;
        if (blockType === 'Repetition Removal' || blockType === 'Pattern Removal') continue;

        const template = DEFAULT_TEMPLATES[blockType];
        let resolvedContent = '';
        if (template) {
            resolvedContent = resolveTemplate(template, templateContext, delimiters);
        } else {
            const block = builderCtx.promptBlockById.get(blockType);
            if (block) {
                if (block.useBase64Encoding) {
                    const innerResolved = resolveTemplate(block.text, templateContext, delimiters);
                    if (innerResolved.length > 0) {
                        resolvedContent = resolveTemplate(
                            `{{systemBlockStart}}${encodeBase64PromptText(innerResolved)}{{systemBlockEnd}}`,
                            templateContext,
                            delimiters,
                        );
                    }
                } else {
                    let text = block.text;
                    if (!text.includes('{{systemBlockStart}}') && !text.includes('{{systemBlockEnd}}')) {
                        text = `{{systemBlockStart}}${text}{{systemBlockEnd}}`;
                    }
                    resolvedContent = resolveTemplate(text, templateContext, delimiters);
                }
            }
        }
        if (resolvedContent.length > 0) blockMap[blockType] = [resolvedContent];
    }

    return blockMap;
}

async function collectEntityImageDrafts(
    entities: { id: string; name?: string; images?: string[] }[],
    entityType: 'promptBlock' | 'context' | 'location' | 'transport' | 'event',
    getImageUrl: (id: string, filename: string) => string | null,
    drafts: BaseTrackedImageDraft[],
    signal?: AbortSignal,
): Promise<void> {
    if (signal?.aborted) return;
    // Start every download first (they do not depend on each other), then read the results in order so the
    // drafts, and the image numbers built from them, come out exactly as they would one by one.
    const requests = entities.map(entity => ({
        entity,
        downloads: (entity.images ?? []).map(img => {
            const imageUrl = getImageUrl(entity.id, img);
            return imageUrl ? fetchImageAsBase64(imageUrl, signal) : Promise.resolve(null);
        }),
    }));

    for (const { entity, downloads } of requests) {
        if (signal?.aborted) return;
        let localIdx = 1;
        for (const base64Data of await Promise.all(downloads)) {
            if (!base64Data) continue;
            const label = entity.name || 'Unknown Entity';
            drafts.push({ entityType, entityName: label, localIndex: localIdx, base64Data });
            localIdx++;
        }
    }
}

/** The image drafts for one character: live camera frames, the stored camera image, or the expression image. */
async function collectCharacterImageDrafts(
    char: Character,
    ctx: PromptBuildContext,
    interactionData: InteractionData,
    protagonistIds: ReadonlySet<string>,
    profile: Profile | undefined,
    signal?: AbortSignal,
): Promise<BaseTrackedImageDraft[]> {
    const drafts: BaseTrackedImageDraft[] = [];
    if (signal?.aborted) return drafts;

    const targetTimeline = char.id === ctx.characterId ? ctx.timelineId : undefined;
    const charMessage = findLatestMessage(interactionData, char, undefined, targetTimeline);
    const charExpression = charMessage?.message.characterExpression;
    const appearanceChar = charMessage?.message.characterAppearance ?? char;
    let base64Data: string | null = null;
    const textMsg = charMessage?.message as TextMessage | null;
    const charUsesFrontCam = getEffectiveUseFrontCameraImage(char, profile);

    const displayName = getFullDisplayName(
        char,
        ctx.participants,
        ctx.knownNames,
        ctx.characterId,
        targetTimeline,
        ctx.timelineId,
        interactionData,
    );

    const isActiveProtagonist =
        protagonistIds.has(char.id) &&
        (targetTimeline === undefined || targetTimeline === getMaxCharacterTimelineId(interactionData, char.id));

    if (isActiveProtagonist && charUsesFrontCam && !charMessage?.message.characterAppearance) {
        // 1. Pull live full-resolution uncropped frames from the streaming singleton
        const liveFrames = frontCameraEngine.isOwnedBy(char.id)
            ? frontCameraEngine.getTurnFrames(3, 8000)
            : [];

        const uniqueFrames = liveFrames.filter((frame, idx, arr) =>
            idx === arr.length - 1 || frame.dataUrl !== arr[idx + 1].dataUrl
        );

        if (uniqueFrames.length > 0) {
            const now = Date.now();
            let pushedLive = false;
            uniqueFrames.forEach((frame, idx) => {
                const frameBase64 = frame.dataUrl.includes(',') ? frame.dataUrl.split(',')[1] : frame.dataUrl;
                if (!frameBase64) return;
                const isLatest = idx === uniqueFrames.length - 1;
                const ageSec = Math.max(0, (now - frame.timestamp) / 1000);
                const timeTag = isLatest || ageSec < 0.3 ? 'live' : `${ageSec.toFixed(1)}s ago`;
                drafts.push({
                    entityType: 'character',
                    entityName: uniqueFrames.length > 1 ? `${displayName} (${timeTag})` : displayName,
                    localIndex: idx + 1,
                    base64Data: frameBase64,
                });
                pushedLive = true;
            });
            if (pushedLive) return drafts;
        }

        // 2. Fallback to stored frontCameraImage (remote multiplayer peers or offline history)
        if ((textMsg as ChatMessage)?.frontCameraImage) {
            const fcImg = (textMsg as ChatMessage).frontCameraImage!;
            base64Data = fcImg.includes(',') ? fcImg.split(',')[1] : fcImg;
        }
    }

    if (!base64Data && !signal?.aborted) {
        const imagePath = await getCharacterImageUrlWithFallBack(appearanceChar.id, charExpression);
        if (imagePath && !signal?.aborted) base64Data = await fetchImageAsBase64(imagePath, signal);
    }

    if (!base64Data) return drafts;

    drafts.push({
        entityType: 'character',
        entityName: displayName,
        localIndex: 1,
        base64Data,
    });
    return drafts;
}

/**
 * Collects screenshot image drafts when 'screenshot' is enabled in profile.entityImageTypes:
 * - In real-time mode (when screenPerceptionEngine is actively monitoring), pulls up to 2 buffered frames
 *   so the model can compare the prior screen state with the live screen state.
 * - When real-time mode is off (or the buffer is empty), automatically captures a fresh screenshot via `/screenshot`.
 */
async function collectScreenshotImageDrafts(
    profile: Profile | undefined,
    signal?: AbortSignal,
): Promise<BaseTrackedImageDraft[]> {
    const drafts: BaseTrackedImageDraft[] = [];
    if (signal?.aborted) return drafts;

    const isRealTime = Boolean(profile?.realTimeMode && screenPerceptionEngine.isMonitoring());
    let frames = isRealTime ? screenPerceptionEngine.getTurnFrames(2, 12_000) : [];

    if (frames.length === 0 && !signal?.aborted) {
        const captured = await screenPerceptionEngine.captureAndBufferScreenshot(signal, isRealTime);
        if (captured) {
            frames = [captured];
        }
    }

    if (frames.length === 0 || signal?.aborted) return drafts;

    const uniqueFrames = frames.filter((frame, idx, arr) =>
        idx === arr.length - 1 || frame.base64Data !== arr[idx + 1].base64Data
    );

    const now = Date.now();
    uniqueFrames.forEach((frame, idx) => {
        if (!frame.base64Data) return;
        const isLatest = idx === uniqueFrames.length - 1;
        const ageSec = Math.max(0, (now - frame.timestamp) / 1000);
        const timeTag = isLatest || ageSec < 0.4 ? 'live' : `${ageSec.toFixed(1)}s ago`;
        const label = uniqueFrames.length > 1
            ? `Screen (${timeTag})`
            : 'Screen';

        drafts.push({
            entityType: 'screenshot',
            entityName: label,
            localIndex: idx + 1,
            base64Data: frame.base64Data,
        });
    });

    return drafts;
}

/**
 * Writes a summary of each location visit that has ended onto that visit's last message.
 * One after another on purpose: each summary is a model call.
 */
async function summarizeEndedLocationVisits(
    interactionData: InteractionData,
    character: Character,
    allPromptBlocks: PromptBlock[],
    modelId: string,
    timelineId?: number,
    signal?: AbortSignal,
): Promise<void> {
    if (signal?.aborted) return;
    const segments = detectUnsummarizedLocationDepartures(interactionData, character, modelId, timelineId);
    for (const segment of segments) {
        if (signal?.aborted) break;
        try {
            const summary = await generateLocationVisitSummary(
                interactionData,
                character,
                allPromptBlocks,
                modelId,
                segment.locationId,
                segment.nextLocationId,
                segment.startIdx,
                segment.endIdx,
                512,
                timelineId,
                signal,
            );
            if (summary && !signal?.aborted) {
                for (const messages of Object.values(interactionData.interactionHistories || {})) {
                    const msg = messages.find(m => m.id === segment.lastMessageId);
                    if (msg && isTextMessage(msg)) {
                        const chatMsg = msg as ChatMessage;
                        if (!chatMsg.modelInteractionTextSummaries) chatMsg.modelInteractionTextSummaries = {};
                        chatMsg.modelInteractionTextSummaries[modelId] = summary;
                        break;
                    }
                }
            }
        } catch (e) {
            if (!signal?.aborted) {
                console.warn(`Failed to generate location visit summary for ${character.name}:`, e);
            }
        }
    }
}

/** Fetches the web content of contexts whose bindings are met, then works out which contexts are active and their prompt text. */
async function resolveActiveContexts(
    ctx: PromptBuildContext,
    profile: Profile | undefined,
    contextSensitivity: number,
    activeTransportIDs: ReadonlySet<string>,
    activeEventIDs: ReadonlySet<string>,
    fetchErrors: string[],
    signal?: AbortSignal,
): Promise<{ resolvedContexts: { context: Context; combinedText: string }[]; activeContextIDs: Set<string>; contextLines: string[] }> {
    const fetchedContentMap = new Map<string, string>();
    const contexts = ctx.interactionData.contexts || [];
    const webContexts = contexts.filter(
        c =>
            areContextBindingsMet(c, ctx.characterId, ctx.currentLocationId, activeTransportIDs, activeEventIDs, ctx.timelineId) &&
            ((c.urls && c.urls.length > 0) || (c.searchTerms && c.searchTerms.length > 0)),
    );

    if (webContexts.length > 0 && !signal?.aborted) {
        await Promise.all(webContexts.map(async (context) => {
            if (signal?.aborted) return;
            const { results, errors } = await fetchMultipleContextUrls(context.urls ?? [], {
                maxDepth: context.maximumLinkDepth ?? 0,
                cacheTimeToLiveMs: context.fetchCacheTimeToLiveMs ?? 5 * 60 * 1000,
                fetchMode: context.linkFetchMode ?? 'full',
                searchTerms: context.searchTerms,
                searchEngine: context.searchEngine,
                tokenSampler: profile?.webpageSummarizationTokenSampler,
                stopPattern: profile?.webpageSummarizationStopPattern,
                includeImages: context.includeLinkImages ?? false,
                limitLinksToSubdirectory: context.limitLinksToSubdirectory ?? false,
                signal,
            });
            if (signal?.aborted) return;
            for (const error of errors) fetchErrors.push(`${context.name}: ${error}`);
            const validResults = results.filter(r => !r.error && r.text.length > 0);
            if (validResults.length > 0) {
                fetchedContentMap.set(
                    context.id,
                    validResults.map(r => `[Source: ${r.url}]\n${r.text}`).join('\n---\n'),
                );
            }
        }));
    }

    if (signal?.aborted) {
        return { resolvedContexts: [], activeContextIDs: new Set<string>(), contextLines: [] };
    }

    const resolvedContexts = await resolveContextEntries(
        contexts,
        ctx.textArray.join('\n'),
        ctx.characterId,
        [...ctx.protagonistIds],
        ctx.characterIdArray,
        ctx.textArray,
        ctx.combinationCache,
        ctx.currentLocationId,
        activeTransportIDs,
        activeEventIDs,
        fetchedContentMap,
        contextSensitivity,
        ctx.timelineId,
    );

    const activeContextIDs = new Set<string>();
    const contextLines: string[] = [];
    for (const { context, combinedText } of resolvedContexts) {
        activeContextIDs.add(context.id);
        const replacedText = resolveInnerText(combinedText, ctx, ctx.delimiters);
        if (context.useBase64Encoding) {
            contextLines.push(encodeBase64PromptText(replacedText));
        } else {
            contextLines.push(replacedText);
        }
    }

    return { resolvedContexts, activeContextIDs, contextLines };
}

/** Coordinates of the current location (the device's when the location has none) and the weather there. */
async function resolveCoordinatesAndWeather(
    ctx: PromptBuildContext,
    profile: Profile | undefined,
): Promise<{ latitude: number | undefined; longitude: number | undefined; weatherLine: string }> {
    let latitude: number | undefined = ctx.currentLocation?.latitude;
    let longitude: number | undefined = ctx.currentLocation?.longitude;
    if (typeof latitude !== 'number' || typeof longitude !== 'number') {
        const geoLocation = await getLocation();
        if (geoLocation) {
            latitude = geoLocation.latitude;
            longitude = geoLocation.longitude;
        }
    }
    let weatherLine = '';
    if (ctx.currentLocation?.hasWeather && profile?.weatherApiKey && latitude && longitude) {
        const fetched = await fetchCurrentWeather(latitude, longitude, profile.weatherApiKey);
        if (fetched) weatherLine = fetched;
    }
    return { latitude, longitude, weatherLine };
}

export interface PreparedTurnPromptSnapshot {
    interactionData: InteractionData;
    character: Character;
    knownNames: Record<string, Record<string, boolean>>;
    modelId: string;
    isToolMessage: boolean;
    allPromptBlocks: PromptBlock[];
    activeModel: LanguageModel | null;
    resolvedChatTemplate?: ModelTemplate;
    resolvedInstructionTemplate?: ModelTemplate;
    delimiters: PromptDelimiters;
    ctx: PromptBuildContext;
    profile: Profile | undefined;
    inputStrategy: (promptBlockType | string)[];
    activeContextIDs: Set<string>;
    contextLines: string[];
    characterClothingWearingStatuses: Record<string, boolean>;
    characterAppearance?: Character;
    mindControlPrompts?: Record<string, string[]>;
    fetchErrors: string[];
    latitude?: number;
    longitude?: number;
    timeData: TimeData | null;
    locationResult: { basic: string; withDescription: string; images: EntityImageRef[] };
    chatHistoryResult: {
        chatHistoryArray: string[];
        hasBeenSummarized: boolean;
        outputMessages: { msg: TextMessage | ToolMessage; locationId?: string; text: string }[];
    };
    shouldPruneRepetitions: boolean;
    shouldPrunePhrasePatterns: boolean;
    prunedMessageTextMap: Map<string, string>;
    reachableLocationsResult: { names: string[]; withDescriptions: string[] };
    transportsResult: string[];
    characterTagsResult: { tags: string[]; tagsWithDescriptions: string[] };
    systemPromptText: string;
    thinkPromptText: string;
    metaThinkText: string;
    knowledgePromptText: string;
    dialoguePromptText: string;
    memoryPromptText: string;
    starterPromptText: string;
    activeLeafEvents: Event[];
    newlyTriggeredEvents: Event[];
    eventsText: string;
    skyViewText: string;
    weatherText: string;
    dateText: string;
    timeText: string;
    timeElapsedText: string;
    currentChatStamina: number;
    effectiveMaxChatStamina: number;
    chatStaminaRatio: number;
    actionStaminaRatio: number;
    totalStaminaRatio: number;
    currentActionStamina: number;
    effectiveMaxActionStamina: number;
    currentTotalStamina: number;
    maximumTotalStamina: number;
    toolInstructionsRaw: string;
    codeEditInstructionsRaw: string;
    antiRepetitionNudgeText: string;
    /** The real-world safeguard blocks that apply to this turn (see "Real-world safeguards"). */
    activeSafeguards: RealWorldSafeguardBlockType[];
    mindControlPromptsText: string;
    wakeUpNudgeText: string;
    textInjectionText: string;
    baseTrackedImageDrafts: BaseTrackedImageDraft[];
    triggerUserImageAttachments: EphemeralVisualAttachment[];
    regexActivatedBlockTemplates: PromptBlock[];
    uniqueStops: string[];
    promptBlockById: Map<string, PromptBlock>;
}

export interface BuildResult {
    messages: OpenAIMessage[];
    stops: string[];
    imagePayloads: ResolvedImage[];
    characterClothingWearingStatuses: Record<string, boolean>;
    fetchErrors: string[];
    /** The real-world safeguard blocks added to this prompt. Empty almost always; a UI can show a notice while it is not. */
    activeSafeguards: RealWorldSafeguardBlockType[];
}

export async function prepareTurnPromptSnapshot(
    interactionData: InteractionData,
    character: Character,
    knownNames: Record<string, Record<string, boolean>>,
    allPromptBlocks: PromptBlock[],
    modelId: string,
    isToolMessage: boolean,
    allRawInteractionDataShells: RawInteractionData[],
    options?: PromptBuildOptions,
): Promise<PreparedTurnPromptSnapshot> {
    const signal = options?.signal;
    const excludedSet: ReadonlySet<string> = options?.excludedBlockTypes
        ? (options.excludedBlockTypes instanceof Set
            ? options.excludedBlockTypes
            : new Set(options.excludedBlockTypes as Iterable<string>))
        : new Set();

    // Ensure parent InteractionData chain is loaded if this session was branched (e.g. via past_time_travel)
    if (interactionData.parentInteractionDataId && !signal?.aborted) {
        await ensureParentInteractionDataChainLoaded(interactionData, interactionData.participants);
    }

    const activeModel = tokenEngine.getContext();
    const effectiveChatTemplateKey = activeModel?.chatTemplate;
    const effectiveInstructionTemplateKey = activeModel?.instructionTemplate;
    const resolvedChatTemplate = effectiveChatTemplateKey ? getModelTemplate(effectiveChatTemplateKey) : undefined;
    const resolvedInstructionTemplate = effectiveInstructionTemplateKey ? getModelTemplate(effectiveInstructionTemplateKey) : undefined;
    const delimiters = deriveDelimiters(resolvedChatTemplate);

    const ctx = buildPromptContext(
        interactionData,
        character,
        knownNames,
        allPromptBlocks,
        modelId,
        '',
        delimiters,
        allRawInteractionDataShells,
        options?.timelineId,
    );

    const profile = ctx.profile;
    const rawInputStrategy = profile?.inputStrategy ?? defaultInputStrategy;
    // The safeguard blocks are placed by code, always last, so a copy in the saved strategy would only repeat them or misplace them.
    const inputStrategy = rawInputStrategy.filter(entry => !excludedSet.has(entry) && !isRealWorldSafeguardBlockType(entry));

    const effectiveContextSensitivity = (() => {
        const profileValue = profile?.contextSensitivity;
        if (profileValue === undefined || profileValue === -1) return character.contextSensitivity ?? 1;
        return profileValue;
    })();

    const skipChatHistory = excludedSet.has('Chat History');
    const skipKnowledge = excludedSet.has('Knowledge Prompt');
    const skipDialogue = excludedSet.has('Dialogue Prompt');
    const skipMemory = excludedSet.has('Memory Prompt');
    const skipStarter = excludedSet.has('Starter Prompt');
    const skipEvents = excludedSet.has('Events');
    const skipPatternRemoval = excludedSet.has('Pattern Removal') || skipChatHistory;
    const shouldPrunePhrasePatterns = !skipPatternRemoval && isBlockAfterChatHistory(
        'Pattern Removal',
        inputStrategy,
        profile,
        resolvedChatTemplate,
        resolvedInstructionTemplate,
    );
    const skipRepetitionRemoval = excludedSet.has('Repetition Removal') || skipChatHistory;
    const shouldPruneRepetitions = !skipRepetitionRemoval && isBlockAfterChatHistory(
        'Repetition Removal',
        inputStrategy,
        profile,
        resolvedChatTemplate,
        resolvedInstructionTemplate,
    );
    const skipAntiRepetition = excludedSet.has('Anti-Repetition Nudge') || skipChatHistory;
    const wantedSafeguards = skipChatHistory
        ? []
        : REAL_WORLD_SAFEGUARD_BLOCK_TYPES.filter(type => isRealWorldSafeguardEnabled(profile, type, excludedSet));
    const allTextSearchSpace = ctx.textArray.join('\n');

    // 1. Evaluate Transports & Events FIRST so Context and PromptBlock bindings can reference them
    const activeTransports = getCoLocatedAndActiveTransports(ctx);
    const activeTransportIDs = new Set(activeTransports.map(tr => tr.id));

    const eventEvalResult = evaluateEventsForCharacter({
        events: interactionData.events || [],
        characterIdArray: ctx.characterIdArray,
        textArray: ctx.textArray,
        locationIdArray: ctx.locationIdArray,
        transportIdArray: ctx.transportIdArray,
        selectedCharacterId: ctx.characterId,
        protagonistIds: [...ctx.protagonistIds],
        currentLocationId: ctx.currentLocationId,
        currentTransportIds: [...activeTransportIDs],
        sensitivityMultiplier: effectiveContextSensitivity,
    });
    const activeLeafEvents = eventEvalResult.activeLeafEvents;
    const newlyTriggeredEvents = eventEvalResult.newlyTriggeredEvents;
    const activeEventIDs = new Set<string>();
    const uniqueActiveEvents: Event[] = [];
    for (const ev of [...activeLeafEvents, ...newlyTriggeredEvents]) {
        if (!activeEventIDs.has(ev.id)) {
            activeEventIDs.add(ev.id);
            uniqueActiveEvents.push(ev);
        }
    }

    const encodeEventText = (ev: Event): Event => {
        if (!ev.useBase64Encoding || !ev.text) return ev;
        const resolved = resolveInnerText(ev.text, ctx, ctx.delimiters);
        return { ...ev, text: encodeBase64PromptText(resolved) };
    };

    const eventsText = skipEvents
        ? ''
        : formatEventPromptEntries(
            activeLeafEvents.map(encodeEventText),
            newlyTriggeredEvents.map(encodeEventText),
            (raw) => resolveInnerText(raw, ctx, ctx.delimiters),
        );

    // Independent work runs together. Only the chat history, and the decision-model check that follows, must wait for
    // the location-visit summaries, because they are written onto the messages those two read.
    const fetchErrors: string[] = [];
    const summariesDone = skipChatHistory || signal?.aborted
        ? Promise.resolve()
        : summarizeEndedLocationVisits(interactionData, character, allPromptBlocks, modelId, ctx.timelineId, signal);

    const [
        contextsResult,
        coordinates,
        chatHistoryFullResult,
        knowledgePromptText,
        dialoguePromptText,
        memoryPromptText,
        starterPromptText,
        antiRepetitionNudgeText,
        activeSafeguards,
    ] = await Promise.all([
        resolveActiveContexts(ctx, profile, effectiveContextSensitivity, activeTransportIDs, activeEventIDs, fetchErrors, signal),
        resolveCoordinatesAndWeather(ctx, profile),
        skipChatHistory
            ? Promise.resolve({
                chatHistoryArray: [] as string[],
                hasBeenSummarized: false,
                outputMessages: [] as { msg: TextMessage | ToolMessage; locationId?: string; text: string }[],
                prunedMessageTextMap: new Map<string, string>(),
            })
            : summariesDone.then(() => createChatHistoryArray(ctx, shouldPruneRepetitions, shouldPrunePhrasePatterns)),
        skipKnowledge || signal?.aborted ? Promise.resolve('') : buildKnowledgePromptText(ctx),
        skipDialogue || signal?.aborted ? Promise.resolve('') : buildDialoguePromptText(ctx),
        skipMemory || signal?.aborted ? Promise.resolve('') : buildMemoryPromptText(ctx),
        skipStarter || signal?.aborted ? Promise.resolve('') : buildStarterPromptText(ctx),
        skipAntiRepetition || signal?.aborted ? Promise.resolve('') : summariesDone.then(() => buildAntiRepetitionNudgeText(ctx, signal)),
        // Reads only the message text, so it does not wait for the location-visit summaries.
        detectRealWorldSafeguards(ctx, wantedSafeguards, signal),
    ]);

    const chatHistoryResult = {
        chatHistoryArray: chatHistoryFullResult.chatHistoryArray,
        hasBeenSummarized: chatHistoryFullResult.hasBeenSummarized,
        outputMessages: chatHistoryFullResult.outputMessages,
    };
    const { prunedMessageTextMap } = chatHistoryFullResult;
    const { resolvedContexts: resolvedContextsWithWeb, activeContextIDs, contextLines } = contextsResult;
    const { latitude, longitude } = coordinates;

    const allStopPatterns = [
        ...(character.languageModelTokenSampler?.stopPatterns || []),
        ...(character.stopPatterns || []),
    ];

    const activeStopPatterns: StopPattern[] = [];
    for (const stopPattern of allStopPatterns) {
        if (isEntityActiveWithCache(
            stopPattern.regularExpressionActivationTriggers,
            stopPattern.regularExpressionDeactivationTriggers,
            stopPattern.regularExpressionExclusionActivationTriggers,
            stopPattern.regularExpressionExclusionDeactivationTriggers,
            ctx.characterIdArray,
            ctx.textArray,
            ctx.characterId,
            [...ctx.protagonistIds],
            allTextSearchSpace,
            ctx.combinationCache,
        )) {
            activeStopPatterns.push(stopPattern);
        }
    }

    const characterClothingWearingStatuses = resolveClothingWearingStatus(
        character,
        interactionData,
        ctx.characterIdArray,
        ctx.textArray,
        ctx.combinationCache,
        ctx.timelineId,
    );

    const timeData = getTimeDataFromCoordinates(latitude, longitude);
    const locationResult = buildLocationText(ctx);
    const reachableLocationsResult = buildReachableLocationsText(ctx);
    const transportsResult = excludedSet.has('Transports') ? [] : buildTransportsArray(ctx, activeTransports);

    const defaultCharScope: participantScopeMode = profile?.participantScopeModes?.['Character Name'] ?? 'coLocated';
    const defaultCharInsertion: participantInsertionMode = profile?.participantInsertionModes?.['Character Name'] ?? 'dynamic';
    const defaultCharLimit: number | undefined = profile?.participantsKnownNamesLimits?.['Character Name'];

    const defaultSysScope: participantScopeMode = profile?.participantScopeModes?.['System Prompt'] ?? 'coLocated';
    const defaultSysInsertion: participantInsertionMode = profile?.participantInsertionModes?.['System Prompt'] ?? 'dynamic';

    const defaultThinkScope: participantScopeMode = profile?.participantScopeModes?.['Think Prompt'] ?? 'coLocated';
    const defaultThinkInsertion: participantInsertionMode = profile?.participantInsertionModes?.['Think Prompt'] ?? 'dynamic';

    const characterTagsResult = buildCharacterTagsText(ctx, defaultCharScope, defaultCharInsertion, defaultCharLimit);

    let skyViewText = '';
    if (ctx.currentLocation?.hasSkyView && timeData) {
        const skySummary = generateSkyViewText(timeData.rawTimestamp, latitude, longitude);
        if (skySummary) skyViewText = `[Sky & Celestial View]\n${skySummary}`;
    }

    const weatherText = coordinates.weatherLine;
    let dateText = '';
    if (timeData) dateText = `Today's date is ${timeData.formattedDate}.`;
    let timeText = '';
    if (timeData) timeText = `The current time is ${timeData.formattedTime}.`;

    let timeElapsedText = '';
    if (timeData && ctx.localHistory.length > 0) {
        const lastMsgTimestamp = ctx.localHistory[ctx.localHistory.length - 1].lastUpdatedTimestamp;
        const diffMs = Math.max(0, timeData.rawTimestamp - lastMsgTimestamp);
        timeElapsedText = buildTimeElapsedText(diffMs);
    }

    const effectiveMaxChatStamina = getEffectiveMaximumChatStamina(ctx.character, ctx.profile);
    const effectiveMaxActionStamina = getEffectiveMaximumActionStamina(ctx.character, ctx.profile);
    const previousMessage = findLatestMessage(ctx.interactionData, ctx.character, undefined, ctx.timelineId);
    const currentChatStamina = previousMessage?.message.remainingChatStamina ?? effectiveMaxChatStamina;
    const currentActionStamina = previousMessage?.message.remainingActionStamina ?? effectiveMaxActionStamina;
    const currentTotalStamina = currentChatStamina + currentActionStamina;
    const maximumTotalStamina = effectiveMaxChatStamina + effectiveMaxActionStamina;

    const chatStaminaRatio = (effectiveMaxChatStamina === Number.POSITIVE_INFINITY || effectiveMaxChatStamina === 0) ? 1 : currentChatStamina / effectiveMaxChatStamina;
    const actionStaminaRatio = (effectiveMaxActionStamina === Number.POSITIVE_INFINITY || effectiveMaxActionStamina === 0) ? 1 : currentActionStamina / effectiveMaxActionStamina;
    const totalStaminaRatio = (maximumTotalStamina === Number.POSITIVE_INFINITY || maximumTotalStamina === 0) ? 1 : currentTotalStamina / maximumTotalStamina;

    const systemPromptText = buildSystemPromptText(ctx, defaultSysScope, defaultSysInsertion);
    const thinkPromptText = buildThinkPromptText(ctx, defaultThinkScope, defaultThinkInsertion);
    const metaThinkText = buildMetaThinkText(ctx);
    const toolInstructionsRaw = excludedSet.has('Tool Instructions') ? '' : buildToolInstructionText(ctx.tools);
    const codeEditInstructionsRaw =
        !excludedSet.has('Code Edit Instructions') && hasActiveTextOrCodeFile(interactionData)
            ? codeEditUsageInstructions
            : '';

    const latestCharacterAppearance = previousMessage?.message.characterAppearance;
    const latestMindControlPrompts = previousMessage?.message.mindControlPrompts
        ? Object.fromEntries(
            Object.entries(previousMessage.message.mindControlPrompts)
                .filter(([, cmds]) => Array.isArray(cmds) && cmds.length > 0)
                .map(([k, cmds]) => [k, [...cmds]])
        )
        : undefined;
    const mindControlPromptsText = excludedSet.has('Mind Control Prompts')
        ? ''
        : buildMindControlPromptsText(ctx, latestMindControlPrompts);
    const wakeUpNudgeText =
        !excludedSet.has('Wake Up Nudge') && previousMessage?.message.unconsciousDuration === 0
            ? 'I have just woken up from being unconscious and am regaining my senses. I have no memory of what happened around me while I was unconscious.'
            : '';

    const textInjectionText = excludedSet.has('Text Injection') ? '' : buildTextInjectionText(ctx, chatHistoryResult.hasBeenSummarized, contextLines);

    const allowedImageTypes = profile?.entityImageTypes ?? ['promptBlock', 'context', 'location', 'character', 'transport', 'event'];

    // Each image type is gathered at once; the groups are joined in the configured order so image numbers stay stable.
    const draftGroups = await Promise.all(allowedImageTypes.map(async (imageType): Promise<BaseTrackedImageDraft[]> => {
        const drafts: BaseTrackedImageDraft[] = [];
        if (signal?.aborted) return drafts;
        if (imageType === 'character' && !excludedSet.has('Character Image Instructions')) {
            const colocatedParticipants = getCoLocatedParticipants(interactionData, character, ctx.timelineId);
            const protagonistIds = new Set<string>(interactionData.protagonistIds || []);
            const charsToProcess = [character, ...colocatedParticipants.filter(p => p.id !== character.id)]
                .filter(char => !char.doNotInjectCharacterImage);

            const perCharacter = await Promise.all(
                charsToProcess.map(char => collectCharacterImageDrafts(char, ctx, interactionData, protagonistIds, profile, signal)),
            );
            drafts.push(...perCharacter.flat());
        } else if (imageType === 'promptBlock' && !excludedSet.has('Prompt Block Image Instructions')) {
            const activeBlocks = allPromptBlocks.filter(block => {
                if (excludedSet.has(block.id)) return false;
                if (!arePromptBlockBindingsMet(block, ctx.characterId, ctx.currentLocationId, activeContextIDs, activeTransportIDs, activeEventIDs, ctx.timelineId)) return false;
                return isEntityActiveWithCache(
                    block.regularExpressionActivationTriggers,
                    block.regularExpressionDeactivationTriggers,
                    block.regularExpressionExclusionActivationTriggers,
                    block.regularExpressionExclusionDeactivationTriggers,
                    ctx.characterIdArray,
                    ctx.textArray,
                    ctx.characterId,
                    [...ctx.protagonistIds],
                    allTextSearchSpace,
                    ctx.combinationCache,
                );
            });
            await collectEntityImageDrafts(activeBlocks, 'promptBlock', getPromptBlockImageUrl, drafts, signal);
        } else if (imageType === 'context' && !excludedSet.has('Context Image Instructions')) {
            await collectEntityImageDrafts(resolvedContextsWithWeb.map(r => r.context), 'context', getContextImageUrl, drafts, signal);
        } else if (imageType === 'location' && ctx.currentLocation && !excludedSet.has('Location Image Instructions')) {
            await collectEntityImageDrafts([ctx.currentLocation], 'location', getLocationImageUrl, drafts, signal);
        } else if (imageType === 'transport' && !excludedSet.has('Transport Image Instructions')) {
            await collectEntityImageDrafts(activeTransports, 'transport', getTransportImageUrl, drafts, signal);
        } else if (imageType === 'event' && !excludedSet.has('Event Image Instructions')) {
            await collectEntityImageDrafts(uniqueActiveEvents, 'event', getEventImageUrl, drafts, signal);
        } else if (imageType === 'screenshot' && !excludedSet.has('Screenshot Image Instructions')) {
            const screenDrafts = await collectScreenshotImageDrafts(profile, signal);
            drafts.push(...screenDrafts);
        }
        return drafts;
    }));
    const baseTrackedImageDrafts: BaseTrackedImageDraft[] = draftGroups.flat();

    const triggerUserImageAttachments: EphemeralVisualAttachment[] = [];
    const activeFiles = getActiveFiles(interactionData);
    for (const activeFile of activeFiles) {
        if (signal?.aborted) break;
        if (isTextFileEntry(activeFile.path, activeFile.content)) continue;
        const parsed = parseAttachmentDataUrl(activeFile.content, activeFile.path || `file_${activeFile.fileIndex}`);
        if (!parsed || !parsed.isImage || !parsed.base64Data) continue;

        let resolvedDataUrl = activeFile.content;
        if (!activeFile.content.startsWith('data:') && parsed.base64Data.startsWith('http')) {
            const fetchedB64 = await fetchImageAsBase64(parsed.base64Data, signal);
            if (!fetchedB64) continue;
            resolvedDataUrl = `data:${parsed.mimeType};base64,${fetchedB64}`;
        } else if (!activeFile.content.startsWith('data:') && parsed.base64Data) {
            resolvedDataUrl = `data:${parsed.mimeType};base64,${parsed.base64Data}`;
        }

        triggerUserImageAttachments.push({
            source: 'user_file',
            label: `Active Image #${activeFile.fileIndex} '${activeFile.path}'`,
            dataUrl: resolvedDataUrl,
        });
    }

    const regexActivatedBlockTemplates: PromptBlock[] = [];
    // Custom blocks that may appear at their own position in the input strategy.
    const promptBlockById = new Map<string, PromptBlock>();
    for (const block of allPromptBlocks) {
        if (excludedSet.has(block.id)) continue;
        if (!arePromptBlockBindingsMet(block, ctx.characterId, ctx.currentLocationId, activeContextIDs, activeTransportIDs, activeEventIDs, ctx.timelineId)) continue;
        const isActive = isEntityActiveWithCache(
            block.regularExpressionActivationTriggers,
            block.regularExpressionDeactivationTriggers,
            block.regularExpressionExclusionActivationTriggers,
            block.regularExpressionExclusionDeactivationTriggers,
            ctx.characterIdArray,
            ctx.textArray,
            ctx.characterId,
            [...ctx.protagonistIds],
            allTextSearchSpace,
            ctx.combinationCache,
        );
        if (isActive) regexActivatedBlockTemplates.push(block);
        // A block placed in the strategy is included by default. Its bindings always apply, and its activation triggers
        // apply when it defines any, so a block bound to another character, location, context, transport, or event is not injected.
        if (isActive || !hasActivationTriggers(block)) promptBlockById.set(block.id, block);
    }

    const defaultStops = !profile?.doNotInjectDefaultStopTokens
        ? resolveEffectiveStopTokens()
        : [];
    const stops = [...defaultStops, ...activeStopPatterns.map(sp => sp.pattern)];
    const uniqueStops = Array.from(new Set(stops)).filter(s => typeof s === 'string' && s.length > 0);

    return {
        interactionData,
        character,
        knownNames,
        modelId,
        isToolMessage,
        allPromptBlocks,
        activeModel,
        resolvedChatTemplate,
        resolvedInstructionTemplate,
        delimiters,
        ctx,
        profile,
        inputStrategy,
        activeContextIDs,
        contextLines,
        characterClothingWearingStatuses,
        ...(latestCharacterAppearance ? { characterAppearance: latestCharacterAppearance } : {}),
        ...(latestMindControlPrompts && Object.keys(latestMindControlPrompts).length > 0 ? { mindControlPrompts: latestMindControlPrompts } : {}),
        fetchErrors,
        latitude,
        longitude,
        timeData,
        locationResult,
        chatHistoryResult,
        shouldPruneRepetitions,
        shouldPrunePhrasePatterns,
        prunedMessageTextMap,
        reachableLocationsResult,
        transportsResult,
        characterTagsResult,
        systemPromptText,
        thinkPromptText,
        metaThinkText,
        knowledgePromptText,
        dialoguePromptText,
        memoryPromptText,
        starterPromptText,
        activeLeafEvents,
        newlyTriggeredEvents,
        eventsText,
        skyViewText,
        weatherText,
        dateText,
        timeText,
        timeElapsedText,
        currentChatStamina,
        effectiveMaxChatStamina,
        chatStaminaRatio,
        actionStaminaRatio,
        totalStaminaRatio,
        currentActionStamina,
        effectiveMaxActionStamina,
        currentTotalStamina,
        maximumTotalStamina,
        toolInstructionsRaw,
        codeEditInstructionsRaw,
        antiRepetitionNudgeText,
        activeSafeguards,
        mindControlPromptsText,
        wakeUpNudgeText,
        textInjectionText,
        baseTrackedImageDrafts,
        triggerUserImageAttachments,
        regexActivatedBlockTemplates,
        uniqueStops,
        promptBlockById,
    };
}

/** The text messages shown to the character in chat-template layouts: visible to it, and not removed by a message filter. */
function getTemplateHistoryMessages(ctx: PromptBuildContext): TextMessage[] {
    const visible = ctx.localHistory.filter(
        (m): m is TextMessage => isTextMessage(m) && isMessageVisibleTo(m, ctx.characterId, ctx.timelineId)
    );
    const filterFlags = getMessageFilterFlags(
        visible,
        ctx.interactionData.contexts || [],
        ctx.interactionData.locations || [],
        ctx.allPromptBlocks,
        ctx.characterId,
        ctx.timelineId,
    );
    return visible.filter((_, i) => !filterFlags[i]);
}

export function compileTurnPrompt(
    snapshot: PreparedTurnPromptSnapshot,
    workingState: TurnWorkingState,
    existingCharacterText: string,
): BuildResult {
    const { ctx, profile, delimiters, inputStrategy, promptBlockById } = snapshot;

    // Processing Stage: Apply newly triggered event mutations (inventory, tools, physicalKeys, remoteKeys) once on the turn's workingState
    if (!workingState._eventsApplied && snapshot.newlyTriggeredEvents.length > 0) {
        const baseToolsMap: Record<string, boolean> = workingState.currentTools
            ? { ...workingState.currentTools }
            : Object.fromEntries(ctx.tools.map(t => [t, true]));

        for (const ev of snapshot.newlyTriggeredEvents) {
            if (ev.toolChange) {
                for (const toolName of Object.keys(ev.toolChange)) {
                    if (!(toolName in baseToolsMap)) {
                        baseToolsMap[toolName] = false;
                    }
                }
            }
        }

        const mutated = applyEventsToCharacterState(snapshot.newlyTriggeredEvents, {
            inventory: workingState.inventory,
            currentTools: baseToolsMap,
            physicalKeyIds: workingState.physicalKeyIds,
            remoteKeyIds: workingState.remoteKeyIds,
        });

        workingState.inventory = mutated.inventory;
        if (mutated.currentTools !== undefined) {
            workingState.currentTools = mutated.currentTools;
        }
        if (mutated.physicalKeyIds !== undefined) {
            workingState.physicalKeyIds = mutated.physicalKeyIds;
        }
        if (mutated.remoteKeyIds !== undefined) {
            workingState.remoteKeyIds = mutated.remoteKeyIds;
        }
        workingState._eventsApplied = true;
    }

    const effectiveToolsList = workingState.currentTools
        ? Object.entries(workingState.currentTools)
            .filter(([_, enabled]) => enabled)
            .map(([name]) => name)
        : ctx.tools;

    const effectiveToolInstructionsRaw = snapshot.toolInstructionsRaw
        ? buildToolInstructionText(effectiveToolsList)
        : '';

    const effectiveIsToolMessage = snapshot.isToolMessage || isToolMessageText(existingCharacterText);

    // The reply written so far is not pruned. The model continues exactly this text and the reply is saved with it, so
    // hiding part of it would only make the model write the hidden part again.
    const effectiveExistingCharacterText = existingCharacterText;

    const defaultCharScope: participantScopeMode = profile?.participantScopeModes?.['Character Name'] ?? 'coLocated';
    const defaultCharInsertion: participantInsertionMode = profile?.participantInsertionModes?.['Character Name'] ?? 'dynamic';
    const defaultCharLimit: number | undefined = profile?.participantsKnownNamesLimits?.['Character Name'];

    const formatStamina = (val: number) => val === Number.POSITIVE_INFINITY ? 'Infinity' : String(Math.round(val));
    const formatRatio = (val: number) => String(Math.round(val * 100) / 100);

    const allowedImageTypes = profile?.entityImageTypes ?? ['promptBlock', 'context', 'location', 'character', 'transport', 'event'];
    const allowScreenshots = allowedImageTypes.includes('screenshot');

    let globalIdCounter = 1;
    const nextGlobalId = () => globalIdCounter++;
    const trackedImages: TrackedImage[] = [];
    const seenBase64Payloads = new Set<string>();

    const charImgInst: string[] = [];
    const promptImgInst: string[] = [];
    const ctxImgInst: string[] = [];
    const locImgInst: string[] = [];
    const transportImgInst: string[] = [];
    const eventImgInst: string[] = [];
    const screenshotImgInst: string[] = [];
    const extraAttachedImgInst: string[] = [];

    const pushImageWithId = (
        entityType: TrackedImage['entityType'],
        entityName: string,
        localIndex: number,
        rawBase64: string,
    ): number | null => {
        const cleanData = normalizeImageDataString(rawBase64);
        if (!cleanData || seenBase64Payloads.has(cleanData)) return null;
        seenBase64Payloads.add(cleanData);
        const id = nextGlobalId();
        trackedImages.push({ globalId: id, entityType, entityName, localIndex, base64Data: cleanData });
        return id;
    };

    for (const draft of snapshot.baseTrackedImageDrafts) {
        const id = pushImageWithId(draft.entityType, draft.entityName, draft.localIndex, draft.base64Data);
        if (id === null) continue;
        if (draft.entityType === 'character') {
            charImgInst.push(`Image ${id} - ${draft.entityName}`);
        } else if (draft.entityType === 'promptBlock') {
            promptImgInst.push(`Image ${id} - Prompt Block '${draft.entityName}' Image ${draft.localIndex}`);
        } else if (draft.entityType === 'context') {
            ctxImgInst.push(`Image ${id} - Context '${draft.entityName}' Image ${draft.localIndex}`);
        } else if (draft.entityType === 'location') {
            locImgInst.push(`Image ${id} - Location '${draft.entityName}' Image ${draft.localIndex}`);
        } else if (draft.entityType === 'transport') {
            transportImgInst.push(`Image ${id} - Transport '${draft.entityName}' Image ${draft.localIndex}`);
        } else if (draft.entityType === 'event') {
            eventImgInst.push(`Image ${id} - Event '${draft.entityName}' Image ${draft.localIndex}`);
        } else if (draft.entityType === 'screenshot') {
            screenshotImgInst.push(`Image ${id} - ${draft.entityName}`);
        }
    }

    const allEphemeralVisuals = [
        ...snapshot.triggerUserImageAttachments,
        ...workingState.ephemeralImages,
    ];

    let screenshotCounter = screenshotImgInst.length + 1;
    let attachmentCounter = 1;

    for (const visual of allEphemeralVisuals) {
        const isScreenshotSource = visual.source === 'screenshot' || visual.source === 'virtual_vision';
        if (isScreenshotSource && !allowScreenshots && workingState.ephemeralImages.indexOf(visual) === -1) {
            continue;
        }
        const id = pushImageWithId(
            isScreenshotSource ? 'screenshot' : 'attachment',
            visual.label,
            isScreenshotSource ? screenshotCounter : attachmentCounter,
            visual.dataUrl,
        );
        if (id === null) continue;
        if (isScreenshotSource) {
            screenshotImgInst.push(`Image ${id} - ${visual.label}`);
            screenshotCounter++;
        } else {
            extraAttachedImgInst.push(`Image ${id} - ${visual.label}`);
            attachmentCounter++;
        }
    }

    if (extraAttachedImgInst.length > 0) {
        charImgInst.push(...extraAttachedImgInst);
    }

    const charImgStr = charImgInst.length > 0 ? `${delimiters.blockStart('system')}${joinInlineList(charImgInst)}${delimiters.blockEnd}` : '';
    const promptImgStr = promptImgInst.length > 0 ? `${delimiters.blockStart('system')}${joinInlineList(promptImgInst)}${delimiters.blockEnd}` : '';
    const ctxImgStr = ctxImgInst.length > 0 ? `${delimiters.blockStart('system')}${joinInlineList(ctxImgInst)}${delimiters.blockEnd}` : '';
    const locImgStr = locImgInst.length > 0 ? `${delimiters.blockStart('system')}${joinInlineList(locImgInst)}${delimiters.blockEnd}` : '';
    const transportImgStr = transportImgInst.length > 0 ? `${delimiters.blockStart('system')}${joinInlineList(transportImgInst)}${delimiters.blockEnd}` : '';
    const eventImgStr = eventImgInst.length > 0 ? `${delimiters.blockStart('system')}${joinInlineList(eventImgInst)}${delimiters.blockEnd}` : '';
    const screenshotImgStr = screenshotImgInst.length > 0 ? `${delimiters.blockStart('system')}${joinInlineList(screenshotImgInst)}${delimiters.blockEnd}` : '';

    const runtimeCtx: PromptBuildContext = {
        ...ctx,
        tools: effectiveToolsList,
        existingCharacterText: effectiveExistingCharacterText,
    };

    const activeTextFilesBlocks = buildActiveTextFilesPromptLines(snapshot.interactionData);
    const liveHasTextFiles = activeTextFilesBlocks.length > 0;
    const effectiveCodeEditInstructionsRaw =
        (snapshot.codeEditInstructionsRaw || (liveHasTextFiles && snapshot.inputStrategy.includes('Code Edit Instructions')))
            ? [codeEditUsageInstructions, ...activeTextFilesBlocks].join('\n\n')
            : '';

    const effectiveCharacterAppearance = workingState.characterAppearance !== undefined
        ? workingState.characterAppearance
        : snapshot.characterAppearance;

    const effectiveMindControlPrompts = workingState.mindControlPrompts !== undefined
        ? workingState.mindControlPrompts
        : snapshot.mindControlPrompts;

    const effectiveMindControlPromptsText = snapshot.inputStrategy.includes('Mind Control Prompts')
        ? buildMindControlPromptsText(runtimeCtx, effectiveMindControlPrompts)
        : snapshot.mindControlPromptsText;

    const effectiveCharacterTags = effectiveCharacterAppearance
        ? buildCharacterTagsText(runtimeCtx, defaultCharScope, defaultCharInsertion, defaultCharLimit, effectiveCharacterAppearance)
        : snapshot.characterTagsResult;

    const templateContext: TemplateContext = {
        characterParticipantTag: ctx.characterParticipantTag,
        characterName: ctx.characterName,
        ...buildNameTemplateFields(ctx),
        characterTurnStart: delimiters.turnStart(ctx.characterHandle),
        characterTurnEnd: delimiters.turnEnd,
        chatHistory: snapshot.chatHistoryResult.chatHistoryArray,
        reachableLocations: snapshot.reachableLocationsResult.names,
        reachableLocationsWithDescriptions: snapshot.reachableLocationsResult.withDescriptions,
        transports: snapshot.transportsResult,
        characterTags: effectiveCharacterTags.tags,
        characterTagsWithDescriptions: effectiveCharacterTags.tagsWithDescriptions,
        systemPrompt: snapshot.systemPromptText,
        thinkPrompt: snapshot.thinkPromptText,
        metaThinkInstructions: snapshot.metaThinkText,
        thinkInstructions: !effectiveIsToolMessage
            ? buildThinkInstructionsText(effectiveToolsList.length > 0 && effectiveToolInstructionsRaw.length > 0 && inputStrategy.includes('Tool Instructions'))
            : '',
        appearancePrompt: buildAppearanceText(
            runtimeCtx,
            workingState.clothingWearingStatuses,
            defaultCharScope,
            defaultCharInsertion,
            defaultCharLimit,
            effectiveCharacterAppearance,
        ),
        knowledgePrompt: snapshot.knowledgePromptText,
        dialoguePrompt: snapshot.dialoguePromptText,
        memoryPrompt: snapshot.memoryPromptText,
        starterPrompt: snapshot.starterPromptText,
        events: snapshot.eventsText,
        context: snapshot.contextLines,
        currentLocation: snapshot.locationResult.basic,
        currentLocationWithDescription: snapshot.locationResult.withDescription,
        inventory: buildInventoryTextFromState(
            workingState.inventory,
            workingState.activeToolActions,
            workingState.physicalKeyIds,
            workingState.remoteKeyIds,
        ),
        skyView: snapshot.skyViewText,
        weather: snapshot.weatherText,
        date: snapshot.dateText,
        time: snapshot.timeText,
        timeElapsed: snapshot.timeElapsedText,
        currentChatStamina: formatStamina(snapshot.currentChatStamina),
        maximumChatStamina: formatStamina(snapshot.effectiveMaxChatStamina),
        chatStaminaRatio: formatRatio(snapshot.chatStaminaRatio),
        currentActionStamina: formatStamina(snapshot.currentActionStamina),
        maximumActionStamina: formatStamina(snapshot.effectiveMaxActionStamina),
        actionStaminaRatio: formatRatio(snapshot.actionStaminaRatio),
        currentTotalStamina: formatStamina(snapshot.currentTotalStamina),
        maximumTotalStamina: formatStamina(snapshot.maximumTotalStamina),
        totalStaminaRatio: formatRatio(snapshot.totalStaminaRatio),
        fatigueInformation: !effectiveIsToolMessage ? buildFatigueText(snapshot.chatStaminaRatio, snapshot.actionStaminaRatio, snapshot.totalStaminaRatio) : '',
        paragraphCountInstructions: !effectiveIsToolMessage ? buildParagraphCountInstructionsText(snapshot.currentChatStamina, snapshot.effectiveMaxChatStamina) : '',
        tools: effectiveToolsList,
        toolInstructions: effectiveToolInstructionsRaw,
        toolMessageInstructions: effectiveIsToolMessage ? buildToolMessageInstructionText() : '',
        codeEditInstructions: effectiveCodeEditInstructionsRaw,
        characterImageInstructions: charImgStr,
        promptBlockImageInstructions: promptImgStr,
        contextImageInstructions: ctxImgStr,
        locationImageInstructions: locImgStr,
        transportImageInstructions: transportImgStr,
        eventImageInstructions: eventImgStr,
        screenshotImageInstructions: screenshotImgStr,
        antiRepetitionNudge: snapshot.antiRepetitionNudgeText,
        antiRealWorldAlwaysAgree: snapshot.activeSafeguards.includes('Anti-Real-World-Always-Agree') ? antiRealWorldAlwaysAgreeInstructions : '',
        mindControlPrompts: effectiveMindControlPromptsText,
        wakeUpNudge: snapshot.wakeUpNudgeText,
        textInjection: snapshot.textInjectionText,
        text: effectiveExistingCharacterText,
        promptBuildContext: runtimeCtx,
        wearingStatus: workingState.clothingWearingStatuses,
    };

    templateContext.toolInstructions = resolveTemplate(
        templateContext.toolInstructions,
        templateContext,
        delimiters,
    );
    templateContext.codeEditInstructions = resolveTemplate(
        templateContext.codeEditInstructions,
        templateContext,
        delimiters,
    );
    templateContext.paragraphCountInstructions = resolveTemplate(
        templateContext.paragraphCountInstructions,
        templateContext,
        delimiters,
    );
    templateContext.thinkInstructions = resolveTemplate(
        templateContext.thinkInstructions,
        templateContext,
        delimiters,
    );

    const builderCtx: BuilderContext = {
        ctx: runtimeCtx,
        activeContextIDs: snapshot.activeContextIDs,
        characterClothingWearingStatuses: workingState.clothingWearingStatuses,
        contextLines: snapshot.contextLines,
        hasBeenSummarized: snapshot.chatHistoryResult.hasBeenSummarized,
        latitude: snapshot.latitude,
        longitude: snapshot.longitude,
        timeData: snapshot.timeData,
        isToolMessage: effectiveIsToolMessage,
        promptBlockById,
    };

    const blockMap = buildPromptBlocksSync(builderCtx, inputStrategy, templateContext, delimiters);
    const regexActivatedBlocks: string[] = [];

    for (const block of snapshot.regexActivatedBlockTemplates) {
        let resolvedText = '';
        if (block.useBase64Encoding) {
            const innerResolved = resolveTemplate(block.text, templateContext, delimiters);
            if (innerResolved.length > 0) {
                resolvedText = resolveTemplate(
                    `{{systemBlockStart}}${encodeBase64PromptText(innerResolved)}{{systemBlockEnd}}`,
                    templateContext,
                    delimiters,
                );
            }
        } else {
            let text = block.text;
            if (!text.includes('{{systemBlockStart}}') && !text.includes('{{systemBlockEnd}}')) {
                text = `{{systemBlockStart}}${text}{{systemBlockEnd}}`;
            }
            resolvedText = resolveTemplate(text, templateContext, delimiters);
        }
        if (resolvedText.length > 0) {
            if (!blockMap[block.id]) blockMap[block.id] = [resolvedText];
            if (!inputStrategy.includes(block.id)) regexActivatedBlocks.push(block.id);
        }
    }

    // The safeguard blocks go after everything else the model reads, so nothing written later can outweigh them. Only the
    // reply prefix stays behind them, because a prefill has to come last.
    const safeguardLines = REAL_WORLD_SAFEGUARD_BLOCK_TYPES
        .filter(type => snapshot.activeSafeguards.includes(type))
        .map(type => resolveTemplate(DEFAULT_TEMPLATES[type], templateContext, delimiters))
        .filter(line => line.length > 0);

    const promptFormatMode = profile?.promptFormatMode ?? 'none';
    const volatileCustomBlockIds = findVolatileCustomBlockIds(promptBlockById);
    let messages: OpenAIMessage[];

    if (promptFormatMode !== 'none') {
        const instructionTemplate = snapshot.resolvedInstructionTemplate?.instructionTemplate;
        const chatTemplate = snapshot.resolvedChatTemplate?.chatTemplate;
        const hasChatTurns = (promptFormatMode === 'chat' && !!chatTemplate)
            || (promptFormatMode === 'chat-instruction' && !!instructionTemplate && !!chatTemplate);

        const regexLines = regexActivatedBlocks.flatMap(blockId => blockMap[blockId] ?? []);
        let contentLines: string[] = [];
        // Volatile lines that go after the chat turns, so the turns stay part of the cacheable prefix.
        let trailingLines: string[] = [];
        // The reply prefix (Text Injection) ends with the character's turn start, so the safeguards go in front of it.
        const injectionLines = inputStrategy.includes('Text Injection') ? (blockMap['Text Injection'] ?? []) : [];

        if (ctx.minimalVolatileCacheMode) {
            // The same cache-friendly order that separate messages use: cacheable blocks first, volatile blocks last.
            const buckets = bucketBlockLines(blockMap, inputStrategy, volatileCustomBlockIds);
            const cacheable = [...buckets.stable, ...buckets.semiStable, ...buckets.history];
            const volatile = [...buckets.volatile, ...buckets.retrieved, ...regexLines];
            if (hasChatTurns) {
                contentLines = [...cacheable, ...buckets.injection];
                trailingLines = [...volatile, ...safeguardLines];
            } else {
                contentLines = [...cacheable, ...volatile, ...safeguardLines, ...buckets.injection];
            }
        } else {
            for (const entry of inputStrategy) {
                if (MODEL_TEMPLATE_ENTRIES.has(entry)) continue;
                // With a safeguard active, the reply prefix is held back and added after it. Without one, the order is unchanged.
                if (safeguardLines.length > 0 && entry === 'Text Injection') continue;
                const lines = blockMap[entry];
                if (lines?.length) contentLines.push(...lines);
            }
            contentLines.push(...regexLines);
            if (safeguardLines.length > 0) {
                // With chat turns the safeguards follow the turns; without them they close the prompt body, in front of the prefix.
                if (hasChatTurns) trailingLines = safeguardLines;
                else contentLines.push(...safeguardLines);
                contentLines.push(...injectionLines);
            }
        }

        const assembledContent = contentLines.join('\n');
        const promptLines: string[] = [];

        const pushChatTurns = (template: string): void => {
            if (!(snapshot.chatHistoryResult.chatHistoryArray.length === 0 && !inputStrategy.includes('Chat History'))) {
                for (const msg of getTemplateHistoryMessages(ctx)) {
                    const isSelf =
                        msg.character.id === ctx.characterId &&
                        normalizeTimelineId(msg.timelineId) === ctx.timelineId;
                    const isActiveProtagonist =
                        ctx.protagonistIds.has(msg.character.id) &&
                        normalizeTimelineId(msg.timelineId) === getMaxCharacterTimelineId(ctx.interactionData, msg.character.id);
                    const role = isActiveProtagonist ? 'user' : 'assistant';

                    let content = (snapshot.shouldPruneRepetitions || snapshot.shouldPrunePhrasePatterns) && snapshot.prunedMessageTextMap.has(msg.id)
                        ? snapshot.prunedMessageTextMap.get(msg.id)!
                        : selectModelSummary(msg, snapshot.modelId);
                    if (!isSelf) {
                        content = sanitizeThinkingSyntax(content);
                        content = sanitizeToolSyntax(content, (msg as ChatMessage).toolExecutionResults, false);
                    }
                    content = resolveInnerText(content, runtimeCtx, ctx.delimiters);

                    promptLines.push(
                        template
                            .replace(/{role}/gi, () => role)
                            .replace(/{content}/g, () => content)
                    );
                }
            }
            if (trailingLines.length > 0) promptLines.push(trailingLines.join('\n'));
            promptLines.push(
                template
                    .replace(/{role}/gi, 'assistant')
                    .replace(/{content}/g, '')
            );
        };

        if (promptFormatMode === 'instruction' && instructionTemplate) {
            promptLines.push(
                instructionTemplate
                    .replace(/{instruction}/g, () => assembledContent)
                    .replace(/{input}/g, '')
                    .replace(/{system}/g, () => ctx.character.systemPrompt || '')
            );
        } else if (promptFormatMode === 'chat' && chatTemplate) {
            promptLines.push(assembledContent);
            pushChatTurns(chatTemplate);
        } else if (promptFormatMode === 'chat-instruction' && instructionTemplate && chatTemplate) {
            promptLines.push(
                instructionTemplate
                    .replace(/{instruction}/g, () => `Continue the chat dialogue below. Write a single reply for the character "${ctx.characterName}".\n${assembledContent}`)
                    .replace(/{input}/g, '')
                    .replace(/{system}/g, () => ctx.character.systemPrompt || '')
            );
            pushChatTurns(chatTemplate);
        } else {
            promptLines.push(assembledContent);
        }

        messages = [{ role: 'user', content: promptLines.join('\n') }];
    } else {
        messages = buildStructuredMessages(blockMap, inputStrategy, volatileCustomBlockIds);
        appendDynamicLines(messages, regexActivatedBlocks.flatMap(blockId => blockMap[blockId] ?? []));
        appendFinalLines(messages, safeguardLines);
    }

    const imagePayloads: ResolvedImage[] = trackedImages.map(img => ({ data: img.base64Data, id: img.globalId }));

    return {
        messages,
        stops: snapshot.uniqueStops,
        imagePayloads,
        characterClothingWearingStatuses: workingState.clothingWearingStatuses,
        fetchErrors: snapshot.fetchErrors,
        activeSafeguards: snapshot.activeSafeguards,
    };
}

export async function buildPrompt(
    interactionData: InteractionData,
    character: Character,
    knownNames: Record<string, Record<string, boolean>>,
    existingCharacterText: string,
    allPromptBlocks: PromptBlock[],
    modelId: string,
    isToolMessage: boolean,
    allRawInteractionDataShells: RawInteractionData[],
    options?: PromptBuildOptions,
): Promise<BuildResult> {
    const snapshot = await prepareTurnPromptSnapshot(
        interactionData,
        character,
        knownNames,
        allPromptBlocks,
        modelId,
        isToolMessage,
        allRawInteractionDataShells,
        options,
    );
    const workingState = createInitialTurnWorkingState(
        interactionData,
        character,
        snapshot.characterClothingWearingStatuses,
        options?.timelineId,
    );
    return compileTurnPrompt(snapshot, workingState, existingCharacterText);
}