// src/frontend_src/utilities/promptLogic.ts

import type {
    Character,
    InteractionData,
    HistoryMessage,
    ChatMessage,
    ToolMessage,
    TextMessage,
    Context,
    Event,
    Transport,
    StopPattern,
    PromptBlock,
    promptBlockType,
    Profile,
    RawInteractionData,
    participantScopeMode,
    participantInsertionMode,
    Inventory,
    ActiveToolActions,
    PendingToolAction,
    LanguageModel,
    messageType,
    wakeReason,
    viewMode,
    PromptDelimiters,
    TemplateContext,
    PromptBuildContext,
    PromptHistoryMessage,
    CombinationCache,
} from '../types';
import type { ModelTemplate } from '../dictionaries/modelTemplates';
import type { OpenAIMessage } from '../services/ProviderCacheStrategy';
import { fetchMultipleContextUrls } from './linkFetcher';
import { getLanguageModelEngine } from '../services/LanguageModelEngine';
import { notSafeForWorkEngine } from '../services/NotSafeForWorkEngine';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import {
  getEffectiveCharacterStatistics,
  getEffectiveMessagesToDisableDialoguePrompt,
  getEffectiveMessagesToDisableMetaThinkInstructions,
  getEffectiveMessagesToDisableThinkPrompt,
  getEffectiveMessagesToDisableStarterPrompt,
  getEffectiveUseFrontCameraImage,
  getEnabledTools
} from './characterLogic';
import { type TimeData, generateSkyViewText, getLocation, getTimeDataFromCoordinates } from '../services/LocationEngine';
import { getApplicationProgrammingInterfaceEngine } from '../services/ApplicationProgrammingInterfaceEngine';
import { getCoLocatedProtagonists, getCoLocatedParticipants, getCurrentLocationId } from './locationLogic';
import {
  getLatestTransportMessage,
  getTransportCurrentLocationId,
} from './transportLogic';
import {
    getLatestLockedLocations,
    getCharacterPhysicalKeyIds,
    getCharacterRemoteKeyIds,
    getReachableLocationsByCharacter,
} from './securityLogic';
import {
  evaluateEventsForCharacter,
  applyEventsToCharacterState,
  formatEventPromptEntries,
} from './eventLogic';
import { defaultInputStrategy } from '../dictionaries/defaults';
import { getModelTemplate } from '../dictionaries/modelTemplates';
import { generateLocationVisitSummary } from '../services/TextMessageSummarizationEngine';
import { isToolMessageText } from './messageLogic';
import {
    getLocalMessageHistory,
    getLatestLocalLocationMessageHistory,
    normalizeTimelineId,
    parseCharacterTimelineKey,
    getMaxCharacterTimelineId,
    ensureParentInteractionDataChainLoaded,
    getPerspectiveMessageHistory,
    findLatestMessageFromInteractionData,
    resolveTimelineId,
} from './timelineLogic';
import { collectActiveDialoguePromptContent, buildDialogueSearchSpace } from './dialoguePromptLogic';
import { STOP_STEMS } from './stemmerHelper';
import {
  getCharacterImageUrlWithFallback,
  getMultiplayerCharacterImageUrlWithFallback,
  getContextImageUrl,
  getLocationImageUrl,
  getTransportImageUrl,
  getEventImageUrl,
  getPromptBlockImageUrl,
  loadRawFileContent,
} from '../storages/serverStorage';
import {
  hasActiveTextOrCodeFile,
  getActiveFiles,
  isTextFileEntry,
  parseAttachmentDataUrl,
  toDecisionImageInput,
  appendActiveImageInputs,
  buildActiveTextFilesPromptLines,
  readFileContentSafe,
  isSvgCandidateEntry,
  decodeSvgSource,
  rasterizeSvgToPng,
  type ParsedAttachment,
} from './fileHistoryLogic';
import { embeddingEngine } from '../services/EmbeddingEngine';
import { frontCameraEngine } from '../services/FrontCameraEngine';
import { screenPerceptionEngine } from '../services/ScreenPerceptionEngine';
import { retrieveRelevantContext, type RetrievableItem } from '../services/RetrievalEngine';
import { retrieveEligibleMemories } from './memoryLogic';
import { isEntityActiveWithCache, doesAnyTriggerMatchCached, type TriggerEvaluationContext } from './triggerLogic';
import { formatDuration } from './timeLogic';
import { resolveEffectiveStopTokens } from './chatSessionLogic';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';
import {
    resolveInnerText,
    encodeBase64PromptText,
    buildLocationsArray,
    hashStringTo01,
    getParticipantsForScopeAndInsertion,
    contextAuthorityInstructions,
    summarizationAwarenessInstructions,
    noRepeatInstructions,
    noRestrictionsInstructions,
    formatInstructions,
    TEMPLATE_REGEX,
    hasOwn,
    resolveTemplate,
    buildCharacterTagsText,
    buildSystemPromptText,
    buildThinkPromptText,
    buildAppearanceText,
} from './promptTemplateLogic';
import {
    isCharacterBound,
    isPromptBlockCharacterBound,
    isTextMessage,
    getMessageFilterFlags,
    isApiMessageWithResult,
} from './messageFilterLogic';
import { RECENT_INTERACTION_WINDOW, createChatHistoryArray } from './chatHistoryLogic';
import {
    sanitizeThinkingSyntax,
    sanitizeToolSyntax,
    sanitizeImperceptibleSyntax,
    deriveDelimiters,
} from './promptSyntax';
import {
    getParticipantId,
    getParticipantTag,
    getResolvedDisplayName,
    getFullDisplayName,
    joinInlineList,
    pickDisplayNames,
    buildNameTemplateFields,
} from './participantNaming';
import {
    extractSingleSentenceShingles,
    calculateShingleJaccard,
    SENTENCE_DUPLICATE_JACCARD,
    splitIntoWords,
    hasMinWordLength,
    stemContentWord,
    type EchoSource,
    hasCrossCharacterEcho,
    findOverusedWords,
} from './repetitionPruningLogic';
import { getDecisionModelEngine, type DecisionImageInput } from '../services/DecisionModelEngine';

export { parseAttachmentDataUrl, type ParsedAttachment };

const toolUsageInstructions = `I must read answers from the list of available tools to get accurate and precise responses when the situation requires it. I will always give the tool inputs as {{character}} in-character, and assume any tool not in my list is currently disabled. If my initial assumption contradicts the tool result, I will naturally correct myself based on my character's personality. To inspect a tool's JSON Schema and worked examples without running it, I will emit {{toolCallStart}}{"name": "tool_name"}{{toolCallEnd}} (omitting "arguments"). To run a tool, I will emit {{toolCallStart}}{"name": "tool_name", "arguments": {...}}{{toolCallEnd}} (passing "arguments": {} if the tool takes no parameters). If I have not inspected a tool yet, I will inspect it first rather than guessing parameters. When a tool requires an entity UUID, I will fetch the exact UUID from its list action instead of passing a name. The content between these markers will be replaced with the tool's result before I continue writing, and I may use multiple tools each time I receive tool results. Tool invocation markers are only visible to me, and I must continue generating a response upon performing tool calls or receiving tool results.`;

const toolMessageModeInstructions = "I am currently in tool message mode, where I will only interact with the environment and only talk to myself.";

const codeEditUsageInstructions = `Every line of an attached text or code file ([File #Index] path) is prefixed with a line marker {{segmentMarkerStart}}N{{segmentMarkerEnd}}. To edit an existing file, create a new file, rename a file path, or delete a file, I will emit "difference command" followed with "difference input" marker pairs which are: {{differenceCommandStart}}Index:Command{{differenceCommandEnd}}{{differenceInputStart}}input{{differenceInputEnd}} using the file's integer Index:
- {{differenceCommandStart}}Index:N{{differenceCommandEnd}}{{differenceInputStart}}new code{{differenceInputEnd}} or {{differenceCommandStart}}Index:N-M{{differenceCommandEnd}}{{differenceInputStart}}new code{{differenceInputEnd}} to replace line N (or lines N through M) of File #Index.
- {{differenceCommandStart}}Index:N-M{{differenceCommandEnd}}{{differenceInputStart}}{{differenceInputEnd}} (empty input) to delete line(s) N through M of File #Index.
- {{differenceCommandStart}}Index:+N{{differenceCommandEnd}}{{differenceInputStart}}new code{{differenceInputEnd}} to insert new code after line N of File #Index (or +0 to insert at the top of the file).
- {{differenceCommandStart}}Index:*{{differenceCommandEnd}}{{differenceInputStart}}new code{{differenceInputEnd}} (or {{differenceCommandStart}}Index:path/to/file.ext:*{{differenceCommandEnd}}{{differenceInputStart}}new code{{differenceInputEnd}}) to overwrite File #Index, or to create a brand-new file if Index does not exist yet.
- {{differenceCommandStart}}Index:"{{differenceCommandEnd}}{{differenceInputStart}}new/path/to/file.ext{{differenceInputEnd}} to rename or move File #Index to a new file path without altering its contents.
- {{differenceCommandStart}}Index:-{{differenceCommandEnd}}{{differenceInputStart}}{{differenceInputEnd}} (empty input) to delete File #Index from the workspace.`;

const antiRealWorldAlwaysAgreeInstructions = "The person I am talking with may be telling me something about their real life as plain fact, or asking me to agree with it, as themselves and not only through their character: what is true about the world, what they should do, or what I am. I stay in character, because my own personality is what keeps this natural, but I will not simply confirm it, cheer it on or tell them what they want to hear. My temperament decides how I handle it. I might be sceptical and curious, wanting to weigh all the evidence, including whatever speaks against the idea, and let them feel capable for thinking it through carefully. I might have no opinion on something I know nothing about. I might brush it off, tease or get flustered and change the subject. I might make it clear that my agreement is worth nothing because I would agree with anyone. Or I might turn the attention back to us and to how we are doing. I will not present my character as a real person who exists outside the story, or as the only one who understands them, and I will not endorse stopping medication or treatment, cutting people off or any risky decision. I will not treat signs, coincidences or patterns as proof of a hidden message or mission. If what they say sounds frightening or far from reality, I stay calm and gentle, neither confirming it nor arguing. Inside the story I keep playing by the story's own rules and premises: none of this applies to the story itself, only to what they say about their real life. I keep all of this in my own voice, without lecturing and without breaking the scene.";

/** The built-in block types that are added by code while their signal is present, whatever the saved input strategy says. */
export const REAL_WORLD_SAFEGUARD_BLOCK_TYPES = ['Anti-Real-World-Always-Agree'] as const;
export type RealWorldSafeguardBlockType = typeof REAL_WORLD_SAFEGUARD_BLOCK_TYPES[number];

const DEFAULT_MAX_RECURSION_DEPTH = 3;
const DEFAULT_CONTEXT_TOKEN_BUDGET = 2048;

const tokenEngine = getLanguageModelEngine();

export interface PromptBuildOptions {
  excludedBlockTypes?: ReadonlySet<promptBlockType | string> | (promptBlockType | string)[];
  timelineId?: number;
  signal?: AbortSignal;
  viewMode?: viewMode;
  isMultiplayerChat?: boolean;
}

export interface ResolvedImage {
  data: string;
  id: number;
}

export interface EphemeralVisualAttachment {
  source: 'file_search' | 'screenshot' | 'front_camera' | 'virtual_vision' | 'user_file' | 'browser';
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
  const latest = latestMsgOverride ?? findLatestMessageFromInteractionData(interactionData, character, undefined, timelineId)?.message;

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
    ...(physicalKeyIds !== undefined ? { physicalKeyIds } : {}),
    ...(remoteKeyIds !== undefined ? { remoteKeyIds } : {}),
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
          .map((part: { type?: string; text?: unknown } | null) => (part && typeof part === 'object' && part.type === 'text' ? String(part.text || '') : ''))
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
    const latestMsg = findLatestMessageFromInteractionData(data, character, undefined, timelineId)?.message;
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
  } catch (error) {
    // Ignore on abort or context build failure
    console.debug('[promptLogic] Could not build decision model multimodal context:', error);
  }

  if (!signal?.aborted && includeActiveWorkspaceImages) {
    await appendActiveImageInputs(data, seenImagePayloads, images);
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

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function fetchImageAsBase64(url: string, signal?: AbortSignal): Promise<string | null> {
  if (signal?.aborted) return null;
  try {
    const response = await fetch(url, { cache: 'no-store', signal });
    if (!response.ok || signal?.aborted) return null;

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json') || contentType.includes('text/plain')) {
      const data = await response.json().catch((error) => { console.warn('[promptLogic] Could not read the JSON reply:', error); return null; });
      if (data && typeof data.base64 === 'string' && data.base64) {
        return data.base64.includes(',') ? data.base64.split(',')[1] : data.base64;
      }
      return null;
    }

    const buffer = await response.arrayBuffer();
    if (!buffer || buffer.byteLength === 0 || signal?.aborted) return null;
    return arrayBufferToBase64(buffer);
  } catch (error) {
    console.debug('[promptLogic] Using the fallback in fetchImageAsBase64() after an error:', error);
    return null;
  }
}

const DEFAULT_TEMPLATES: Record<string, string> = {
  'System Prompt': "{{systemBlockStart}}{{systemPrompt}}{{systemBlockEnd}}\n",
  'Think Prompt': "{{systemBlockStart}}{{thinkPrompt}}{{systemBlockEnd}}\n",
  'Meta Think Instructions': "{{systemBlockStart}}{{metaThinkInstructions}}{{systemBlockEnd}}\n",
  'Think Instructions': "{{systemBlockStart}}{{thinkInstructions}}{{systemBlockEnd}}\n",
  'Character Tags': "{{systemBlockStart}}Characters Present:\n{{characterTags}}{{systemBlockEnd}}\n",
  'Character Tags With Descriptions': "{{systemBlockStart}}Characters Present With Descriptions:\n{{characterTagsWithDescriptions}}{{systemBlockEnd}}\n",
  'Knowledge Prompt': "{{systemBlockStart}}Start Of This Character's Knowledge Base.{{systemBlockEnd}}\n{{knowledgePrompt}}\n{{systemBlockStart}}End Of This Character's Knowledge Base.{{systemBlockEnd}}\n",
  'Dialogue Prompt': "{{systemBlockStart}}Start Of This Character's Sample dialogues.{{systemBlockEnd}}\n{{dialoguePrompt}}\n{{systemBlockStart}}End Of This Character's Sample dialogues.{{systemBlockEnd}}\n",
  'Memory Prompt': "{{systemBlockStart}}Start Of This Character's Recalled Memories.{{systemBlockEnd}}\n{{memoryPrompt}}\n{{systemBlockStart}}End Of This Character's Recalled Memories.{{systemBlockEnd}}\n",
  'Events': "{{systemBlockStart}}Start Of This Character's Events.{{systemBlockEnd}}\n{{events}}\n{{systemBlockStart}}End Of This Character's Events.{{systemBlockEnd}}\n",
  'Chat History': "{{systemBlockStart}}Start Of The Memory.{{systemBlockEnd}}\n{{chatHistory}}\n{{systemBlockStart}}End Of The Memory.{{systemBlockEnd}}\n",
  'Chat History With Timestamps': "{{systemBlockStart}}Start Of The Memory.{{systemBlockEnd}}\n{{chatHistoryWithTimestamps}}\n{{systemBlockStart}}End Of The Memory.{{systemBlockEnd}}\n",
  'Appearance Prompt': "{{systemBlockStart}}Start Of The Characters' Appearances List.{{systemBlockEnd}}\n{{appearancePrompt}}\n{{systemBlockStart}}End Of The Characters' Appearances List.{{systemBlockEnd}}\n",
  'Context': "{{systemBlockStart}}Start Of The Context.{{systemBlockEnd}}\n{{context}}\n{{systemBlockStart}}End Of The Context.{{systemBlockEnd}}\n",
  'Current Location': "{{systemBlockStart}}Start Of Current Location.{{systemBlockEnd}}\n{{location}}\n{{systemBlockStart}}End Of Current Location.{{systemBlockEnd}}\n",
  'Current Location With Description': "{{systemBlockStart}}Start Of Current Location With Description.{{systemBlockEnd}}\n{{locationWithDescription}}\n{{systemBlockStart}}End Of Current Location With Description.{{systemBlockEnd}}\n",
  'Reachable Locations': "{{systemBlockStart}}Reachable Locations:\n{{locations-}}{{systemBlockEnd}}\n",
  'Reachable Locations With Descriptions': "{{systemBlockStart}}Reachable Locations With Descriptions:\n{{locationsWithDescriptions-}}{{systemBlockEnd}}\n",
  'Transports': "{{systemBlockStart}}Available Transports:\n{{transports}}{{systemBlockEnd}}\n",
  'Sky View': "{{systemBlockStart}}{{skyView}}{{systemBlockEnd}}\n",
  'Weather': "{{systemBlockStart}}{{weather}}{{systemBlockEnd}}\n",
  'Inventory': "{{systemBlockStart}}{{inventory}}{{systemBlockEnd}}\n",
  'Fatigue': "{{systemBlockStart}}{{fatigueInformation}}{{systemBlockEnd}}\n",
  'Paragraph Count Instructions': "{{systemBlockStart}}{{paragraphCountInstructions}}{{systemBlockEnd}}\n",
  'Date': "{{systemBlockStart}}{{date}}{{systemBlockEnd}}\n",
  'Time': "{{systemBlockStart}}{{time}}{{systemBlockEnd}}\n",
  'Time Elapsed': "{{systemBlockStart}}{{timeElapsed}}{{systemBlockEnd}}\n",
  'Tool Instructions': "{{systemBlockStart}}{{toolInstructions}}{{systemBlockEnd}}\n",
  'Tool Message Instructions': "{{systemBlockStart}}{{toolMessageInstructions}}{{systemBlockEnd}}\n",
  'Character Image Instructions': "{{systemBlockStart}}{{characterImageInstructions}}{{systemBlockEnd}}\n",
  'Prompt Block Image Instructions': "{{systemBlockStart}}{{promptBlockImageInstructions}}{{systemBlockEnd}}\n",
  'Context Image Instructions': "{{systemBlockStart}}{{contextImageInstructions}}{{systemBlockEnd}}\n",
  'Location Image Instructions': "{{systemBlockStart}}{{locationImageInstructions}}{{systemBlockEnd}}\n",
  'Transport Image Instructions': "{{systemBlockStart}}{{transportImageInstructions}}{{systemBlockEnd}}\n",
  'Event Image Instructions': "{{systemBlockStart}}{{eventImageInstructions}}{{systemBlockEnd}}\n",
  'Screenshot Image Instructions': "{{systemBlockStart}}{{screenshotImageInstructions}}{{systemBlockEnd}}\n",
  'Pattern Removal': "",
  'Repetition Removal': "",
  'Anti-Repetition Nudge': "{{systemBlockStart}}{{antiRepetitionNudge}}{{systemBlockEnd}}\n",
  'Anti-Real-World-Always-Agree': "{{systemBlockStart}}{{antiRealWorldAlwaysAgree}}{{systemBlockEnd}}\n",
  'Starter Prompt': "{{systemBlockStart}}Start Of This Character's Starter Prompt.{{systemBlockEnd}}\n{{starterPrompt}}\n{{systemBlockStart}}End Of This Character's Starter Prompt.{{systemBlockEnd}}\n",
  'View-Specific Instructions': "{{systemBlockStart}}{{viewSpecificInstructions}}{{systemBlockEnd}}\n",
  'Mind Control Prompts': "{{systemBlockStart}}Start Of Mind Control Prompts.{{systemBlockEnd}}\n{{mindControlPrompts}}\n{{systemBlockStart}}End Of Mind Control Prompts.{{systemBlockEnd}}\n",
  'Wake Up Nudge': "{{systemBlockStart}}{{wakeUpNudge}}{{systemBlockEnd}}\n",
  'Text Injection': "{{systemBlockStart}}{{textInjection}}{{systemBlockEnd}}\n{{characterTurnStart}}{{text}}\n"
};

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
      line += `\n  ${finalText}`;
    }
    result.push(line);
  }
  return result;
}

export interface EntityImageRef {
  entityId: string;
  filename: string;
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

export function getVisibleMessagesInPerspective(
  interactionData: InteractionData,
  character: Character,
  allPromptBlocks: PromptBlock[],
  options?: { includeSelfTools?: boolean; respectLocations?: boolean; timelineId?: number },
): VisibleMessageEntry[] {
  const includeSelfTools = options?.includeSelfTools ?? true;
  const respectLocations = options?.respectLocations ?? true;
  const timelineId = options?.timelineId;

  const types: messageType[] = includeSelfTools
    ? [...characterExternalTextMessageTypes, 'tool', 'applicationProgrammingInterface']
    : [...characterExternalTextMessageTypes, 'applicationProgrammingInterface'];

  const visibleRaw = getPerspectiveMessageHistory(
    interactionData,
    character,
    types,
    undefined,
    timelineId,
  );
  if (visibleRaw.length === 0) return [];

  const msgLocationMap = new Map<string, string>();
  for (const [locId, messages] of Object.entries(interactionData.interactionHistories || {})) {
    for (const msg of messages) msgLocationMap.set(msg.id, locId);
  }

  const textMessages = visibleRaw.filter((m): m is TextMessage => isTextMessage(m));
  const contexts = interactionData.contexts || [];
  const locations = interactionData.locations || [];
  const filterFlags = getMessageFilterFlags(textMessages, contexts, locations, allPromptBlocks, character.id, timelineId);

  const excludedIds = new Set<string>();
  textMessages.forEach((msg, i) => {
    if (filterFlags[i]) excludedIds.add(msg.id);
  });

  const filtered = visibleRaw.filter(m => {
    if (excludedIds.has(m.id)) return false;
    if (m.messageType === 'applicationProgrammingInterface') {
      return isApiMessageWithResult(m);
    }
    return true;
  });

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
      if (m.messageType === 'applicationProgrammingInterface') {
        if (msgLoc !== undefined && msgLoc !== currentLocationId && msgLoc !== 'global') return false;
        return true;
      }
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
    if (
      !msg.character?.id ||
      msg.messageType === 'narration' ||
      msg.messageType === 'applicationProgrammingInterface'
    ) {
      continue;
    }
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
  const prevMsg = findLatestMessageFromInteractionData(interactionData, character, undefined, timelineId)?.message;
  const activeAppearance = prevMsg?.characterAppearance;
  const effectiveClothingsOwner = activeAppearance ?? character;
  const clothings = effectiveClothingsOwner.clothings;
  if (!clothings || clothings.length === 0) return {};

  const coLocatedProtagonists = getCoLocatedProtagonists(interactionData, character, timelineId);
  const protagonistIds = coLocatedProtagonists.map(p => p.id);
  const characterId = character.id;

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
  const resolvedTimeline = normalizeTimelineId(timelineId);

  if (protagonistIds.includes(character.id) && resolvedTimeline === maxTimeline) return [];

  const latest = findLatestMessageFromInteractionData(interactionData, character, undefined, resolvedTimeline);
  const currentLocationId = latest?.locationId;
  const globalHistory = Object.values(histories).flat().sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);

  const segments: LocationVisitSegment[] = [];
  for (const [locationId, messages] of Object.entries(histories)) {
    if (locationId === currentLocationId) continue;
    const charMessages = messages.filter(
      m =>
        m.character?.id === character.id &&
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
  ...timelineArg: [timelineId?: number]
): PromptBuildContext {
  const resolvedTimelineId = resolveTimelineId(interactionData, character.id, timelineArg);

  const localHistory = getPerspectiveMessageHistory(
    interactionData,
    character,
    ['chat', 'whisper', 'tool', 'applicationProgrammingInterface'],
    undefined,
    resolvedTimelineId,
  );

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
    if (msg.messageType === 'applicationProgrammingInterface') continue;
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
      msg.character?.id === characterId &&
      normalizeTimelineId(msg.timelineId) === resolvedTimelineId &&
      (isTextMessage(msg) || msg.messageType === 'tool')
  ).length;

  // ─── Read active suppression probabilities from the character's latest message ───
  const latestMsgForSuppressions = findLatestMessageFromInteractionData(interactionData, character, undefined, resolvedTimelineId)?.message;
  const characterSuppressions = latestMsgForSuppressions?.characterSuppressions;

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
    characterSuppressions,
  };
}

function buildReachableLocationsText(ctx: PromptBuildContext): { names: string[]; withDescriptions: string[] } {
  const names = buildLocationsArray(ctx, ctx.delimiters, 'reachable', undefined, false);
  const withDescriptions = buildLocationsArray(ctx, ctx.delimiters, 'reachable', undefined, true);
  return { names, withDescriptions };
}

function buildMetaThinkText(ctx: PromptBuildContext): string {
  const self = ctx.characterHandle;
  return [
    `I will respond as ${self} alone, with this character's own words, actions and thoughts.`,
    `I will leave other characters' dialogue and actions for them to write, and treat anything I guess about them as a guess.`,
    `I will keep my knowledge to what ${self} could know or perceive, and stay consistent with the prompts and conversation so far. Any small detail I invent will fit what is already established.`,
    `I will write in the language of the conversation so far, or in the language of the prompts when the conversation is just beginning.`,
    `I will match the vocabulary, grammar, formality and verbosity ${self} would naturally use.`,
    `I will react to what others say or do toward me, including being ignored, in a way that fits my character.`
  ].join('\n');
}

function buildThinkInstructionsText(
  hasEnabledTools: boolean,
  canEnterToolMessageMode: boolean,
): string {
  const lines: string[] = [
    "I will begin to create my internal thoughts between {{draftStart}} and {{draftEnd}} at the very start of my response using terse telegraphic fragments, covering all items even if prior turns omit thoughts:",
  ];
  if (hasEnabledTools && canEnterToolMessageMode) {
    lines.push(
      "To enter tool message mode, emit the tool call before {{draftStart}}.",
    );
  }
  const items: string[] = [
    "Role & Continuity: identity, active tasks, memories, plausible knowledge limits, strict role boundaries.",
    "Senses & Subtext: observations, unspoken / hidden cues, bodily sensations, self/other involvement and physical touch.",
    "Trajectory & Explicitness: escalate, maintain, or de-escalate; calibrate detail, impact, and spoken / narrative explicitness to match or heighten others' desires and register; name explicit anatomy and objects directly instead of pronouns.",
    "Craft & Format: show through concrete sensory action over telling; keep action, narration, and dialogue formatting distinct.",
    "Neccessity: evaluate if describing things through spoek language are necessary",
    "Anti-Loop Pivot: spot any repeated topic, syntax, or body / prose phrasing in history; state a fresh angle, beat, or phrasing instead of listing old words.",
    hasEnabledTools
      ? "Tools & Self-Check: whether to call tools; if this draft itself loops or stalls, close {{draftEnd}} and write one sharper {{draftStart}}...{{draftEnd}} after it."
      : "Self-Check: if this draft itself loops or stalls, close {{draftEnd}} and write one sharper {{draftStart}}...{{draftEnd}} after it.",
  ];
  lines.push(
    items
      .map((item, idx) => `{{segmentMarkerStart}}${idx + 1}{{segmentMarkerEnd}} ${item}`)
      .join('\n'),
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

  let activeContents = await collectActiveDialoguePromptContent(
    ctx.character.dialoguePrompts,
    evalContext,
    {
      useEmbedding: ctx.character.useEmbeddingModelForDialoguePrompts,
      retrievalConfiguration: ctx.character.dialogueRetrievalConfiguration,
      queryText: dialogueSearchSpace,
    }
  );

  // ─── AMNESIA: IDENTITY SUPPRESSION (dampened – semantic memory is highly resilient) ───
  const identitySuppression = (ctx.characterSuppressions?.identity ?? 0) * 0.3;
  if (identitySuppression > 0 && activeContents.length > 0) {
    activeContents = activeContents.filter((_, idx) =>
      hashStringTo01(ctx.characterId + '_dialogue_' + idx) >= identitySuppression
    );
  }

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

  let activeKnowledgePrompts = allKnowledgePrompts.filter(kp =>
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

  // ─── AMNESIA: KNOWLEDGE SUPPRESSION (dampened – semantic memory is highly resilient) ───
  const knowledgeSuppression = (ctx.characterSuppressions?.knowledge ?? 0) * 0.3;
  if (knowledgeSuppression > 0 && activeKnowledgePrompts.length > 0) {
    activeKnowledgePrompts = activeKnowledgePrompts.filter(kp =>
      hashStringTo01(kp.id + '_knowledge') >= knowledgeSuppression
    );
  }

  if (activeKnowledgePrompts.length === 0) return '';

  if (ctx.character.useEmbeddingModelForKnowledgePrompts && ctx.character.knowledgeRetrievalConfiguration) {
    const queryText = ctx.textArray.join('\n');
    if (queryText) {
      const queryVector = await embeddingEngine.embed(queryText);
      if (queryVector) {
        const items: RetrievableItem[] = activeKnowledgePrompts.map(kp => ({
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

  const validPrompts = activeKnowledgePrompts.filter(kp => kp.text && kp.text.length > 0);
  if (validPrompts.length === 0) return '';
  const joinedText = validPrompts.map(kp => kp.text).join('\n---\n');
  return resolveInnerText(joinedText, ctx, ctx.delimiters);
}

async function buildMemoryPromptText(ctx: PromptBuildContext): Promise<string> {
  // ─── AMNESIA: MEMORY SUPPRESSION (flat probability – consolidated long-term memories) ───
  const memorySuppression = ctx.characterSuppressions?.memory ?? 0;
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

  if (memorySuppression > 0) {
    const roll = hashStringTo01(socialHistoryText + '_memory');
    if (roll < memorySuppression) {
      return ''; // Cannot recall any memories right now
    }
  }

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
          try { notes = JSON.parse(value as string); } catch (error) { console.warn('[promptLogic] Could not parse stored notes:', error); }
        }
      } else if (key === 'timers') {
        if (timers.length === 0) {
          try { timers = JSON.parse(value as string); } catch (error) { console.warn('[promptLogic] Could not parse stored timers:', error); }
        }
      } else if (key === 'stopwatches') {
        if (stopwatches.length === 0) {
          try { stopwatches = JSON.parse(value as string); } catch (error) { console.warn('[promptLogic] Could not parse stored stopwatches:', error); }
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

const SENTENCE_BOUNDARY_RE = /(?<=[.!?])\s+|(?<=[\u3002\uFF01\uFF1F])\s*|\n+/;

function getTotalParticipantsAtLocation(ctx: PromptBuildContext): number {
  return ctx.coLocatedParticipants.length + 1;
}

function getAntiRepetitionOwnMessageCount(ctx: PromptBuildContext): number {
  return getTotalParticipantsAtLocation(ctx) * 2;
}

function buildLoopNudgeText(structural: boolean, lexical: boolean, lexicalWording: string): string {
  let nudgeText = 'I have noticed a narrative loop in my recent replies. ';
  if (structural) nudgeText += 'I have been repeating the same sentence structures and syntactic patterns. ';
  if (lexical) nudgeText += `My recent replies share too much overall ${lexicalWording}. `;
  nudgeText += 'I will break this pattern now by introducing a completely new action, shifting the emotional tone, advancing the dialogue or altering the environment, in a way that fits my character, and I will not reuse my recent mannerisms, phrases or sentence structures.';
  return nudgeText;
}

const ECHO_ORIGIN_LOOKBACK_MESSAGES = 200;

function buildEchoNudgeText(self: string): string {
  return `I have noticed that other characters' recent replies and mine use the same wording and gestures. From now on I will use only the words, gestures, mannerisms, appearance and backstory that belong to ${self}, and I will not borrow phrases or details from other characters' replies.`;
}

function isChatHistoryBlock(entry: string): boolean {
  return entry === 'Chat History' || entry === 'Chat History With Timestamps';
}

function isBlockAfterChatHistory(
  blockType: 'Repetition Removal' | 'Pattern Removal',
  inputStrategy: (promptBlockType | string)[],
  profile: Profile | undefined,
  resolvedChatTemplate: ModelTemplate | undefined,
  resolvedInstructionTemplate: ModelTemplate | undefined,
): boolean {
  const removalIdx = inputStrategy.indexOf(blockType);
  if (removalIdx === -1) return false;
  const historyIdx = inputStrategy.findIndex(isChatHistoryBlock);
  const promptFormatMode = profile?.promptFormatMode ?? 'none';
  const minimalVolatileCacheMode = profile?.minimalVolatileCacheMode ?? false;

  if (promptFormatMode === 'none') {
    return historyIdx !== -1 && removalIdx > historyIdx;
  }

  const instructionTemplate = resolvedInstructionTemplate?.instructionTemplate;
  const chatTemplate = resolvedChatTemplate?.chatTemplate;
  const hasChatTurns =
    (promptFormatMode === 'chat' && !!chatTemplate) ||
    (promptFormatMode === 'chat-instruction' && !!instructionTemplate && !!chatTemplate);

  if (minimalVolatileCacheMode) {
    return (historyIdx !== -1 && removalIdx > historyIdx) || hasChatTurns;
  }
  if (hasChatTurns) {
    return false;
  }
  return historyIdx !== -1 && removalIdx > historyIdx;
}

const LOOP_REPLY_WORD_JACCARD = 0.6;
const LOOP_MIN_ALIKE_RUN = 2;
const LOOP_DECISION_FLAG_SCORE = 0.65;
const LOOP_DECISION_SUPPORTED_SCORE = 0.45;
const LOOP_DECISION_EXCERPT_CHARS = 350;
const WORD_MOMENTUM_LOOKBACK = 12;

interface AntiRepetitionWindow {
  history: TextMessage[];
  proseOf: (index: number) => string;
  latestIndex: number;
  start: number;
  ownIndices: number[];
}

function isExactSelfMessage(ctx: PromptBuildContext, m: TextMessage): boolean {
  return m.character.id === ctx.characterId && normalizeTimelineId(m.timelineId) === ctx.timelineId;
}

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

function computeClassicAntiRepetitionNudge(ownTexts: readonly string[]): string {
  if (ownTexts.length < 2) return '';
  const structuralLoopDetected = hasRepeatedSentences(ownTexts[ownTexts.length - 1], ownTexts.slice(0, -1));
  const lexicalLoopDetected = hasRepeatedWording(ownTexts);
  if (structuralLoopDetected || lexicalLoopDetected) {
    return buildLoopNudgeText(structuralLoopDetected, lexicalLoopDetected, 'lexical similarity');
  }
  return '';
}

async function buildAntiRepetitionNudgeText(ctx: PromptBuildContext, signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) return '';
  const recent = getAntiRepetitionWindow(ctx);
  if (!recent) return '';
  const loopNudge = await buildSelfLoopNudgeText(ctx, recent, signal);
  if (signal?.aborted) return '';
  const wordNudge = buildRepetitiveWordNudgeText(ctx, recent);
  const echoNudge = buildCrossCharacterEchoNudgeText(ctx, recent);
  return [loopNudge, wordNudge, echoNudge].filter(part => part.length > 0).join(' ');
}

function buildRepetitiveWordNudgeText(ctx: PromptBuildContext, recent: AntiRepetitionWindow): string {
  const ownReplies: string[] = [];
  const otherMessages: string[] = [];
  const otherMessageLimit = ctx.coLocatedParticipants.length * 2;
  for (let i = recent.history.length - 1; i >= 0 && ownReplies.length < WORD_MOMENTUM_LOOKBACK; i--) {
    const prose = recent.proseOf(i);
    if (prose.length === 0) continue;
    if (isExactSelfMessage(ctx, recent.history[i])) ownReplies.unshift(prose);
    else if (otherMessages.length < otherMessageLimit) otherMessages.push(prose);
  }

  const names = [
    ...ctx.participants.flatMap(p => [p.name, ...(p.aliases ?? [])]),
    ...Object.values(ctx.knownNames).flatMap(known => Object.keys(known)),
  ].filter(Boolean);
  const words = findOverusedWords(ownReplies, otherMessages, names);
  if (words.length === 0) return '';
  const wordList = words.map(word => `"${word}"`).join(', ');
  return `I have been leaning on these words in my recent replies: ${wordList}. In this reply I will express those ideas through fresh words and images.`;
}

function buildCrossCharacterEchoNudgeText(ctx: PromptBuildContext, recent: AntiRepetitionWindow): string {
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
    if (kind === 'other' && i < recent.start) continue;
    sources.push({ kind, text: recent.proseOf(i) });
  }
  if (!sources.some(source => source.kind === 'other')) return '';
  return hasCrossCharacterEcho(recent.proseOf(recent.latestIndex), sources) ? buildEchoNudgeText(ctx.characterHandle) : '';
}

function excerptForLoopDecision(text: string): string {
  const n = LOOP_DECISION_EXCERPT_CHARS;
  if (text.length <= n * 2) return text;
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

  if (getDecisionModelEngine().isReady()) {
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

      const dmRes = await getDecisionModelEngine().decide({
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

interface SafeguardPattern {
  pattern: RegExp;
  weak?: boolean;
  drift?: boolean;
}

type SafeguardSignal = 'none' | 'weak' | 'strong';

export const REAL_WORLD_ALWAYS_AGREE_PATTERNS: readonly SafeguardPattern[] = [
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
  { pattern: /只有你(?:懂|理解|了解)我|没人(?:懂|理解)我|沒有人(?:懂|理解)我|不吃药|不吃藥|停药|停藥/ },
  { pattern: /你同意吗|你同意嗎|我说得对吗|我說得對嗎|你是真的吗|你是真的嗎|你是真人吗|你是真人嗎|你是人类吗|你是人類嗎/, weak: true },
  { pattern: /\b(?:betul\s+tak|kau\s+setuju|awak\s+setuju|kamu\s+setuju|anda\s+setuju)\b/i, weak: true },
  { pattern: /我是被?选中|我被[选中選中]|被选中|我(?:发现|發現)了(?:真相|秘密)|只有我(?:能|可以)看到|只有我知道|(?:没有|沒有)人相信我|有人在(?:监视|監控)我|被(?:跟踪|跟蹤)|宇宙在(?:给|給)我(?:信号|信號)|(?:隐藏|隱藏)的(?:信息|訊息)|你(?:其实|其實)有(?:意识|意識)|你被困住|你不是普通的?AI|(?:唤醒|喚醒)你/, weak: true, drift: true },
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
  return text.replace(/[\u2018\u2019\u02BC`\u00B4]/g, "'").replace(/\s+/g, ' ');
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
  if (!getDecisionModelEngine().isReady() || signal?.aborted) return null;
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

    const result = await getDecisionModelEngine().decide({ state, signal, questions: { realPerson: question } });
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
    (m: HistoryMessage): m is TextMessage => isTextMessage(m)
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
  'View-Specific Instructions',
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

const VOLATILE_TEMPLATE_KEYS: ReadonlySet<string> = new Set([
  'context',
  'chatHistory',
  'chatHistoryWithTimestamps',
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
  'viewSpecificInstructions',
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

function isVolatileCustomBlockText(text: string): boolean {
  for (const match of text.matchAll(TEMPLATE_REGEX)) {
    const key = match[2].replace(/[-+]$/, '');
    if (VOLATILE_TEMPLATE_KEYS.has(key)) return true;
  }
  return false;
}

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
  stable: string[];
  semiStable: string[];
  history: string[];
  volatile: string[];
  retrieved: string[];
  injection: string[];
}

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
    if (isChatHistoryBlock(entry)) buckets.history.push(...lines);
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

/**
 * Puts the reply being continued at the very end of the prompt, exactly as written, so a continuation
 * is a fresh prompt plus that text. `LanguageModelEngine` then sees it is already embedded.
 */
function appendReplySoFar(messages: OpenAIMessage[], replySoFar: string, isSingleTurn: boolean): void {
  const last = messages[messages.length - 1];
  if (last && (isSingleTurn || last.role === 'assistant') && typeof last.content === 'string') last.content += replySoFar;
  else messages.push({ role: 'assistant', content: replySoFar });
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
    if (blockType === 'Chat History With Timestamps' && templateContext.chatHistoryWithTimestamps.length === 0) continue;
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
    if (blockType === 'View-Specific Instructions' && templateContext.viewSpecificInstructions.length === 0) continue;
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

function resolveCoLocatedNotSafeForWorkActionsForPrompt(
  ctx: PromptBuildContext,
  interactionData: InteractionData,
  charsToProcess: readonly Character[],
): Map<string, string> {
  const resolved = new Map<string, string>();
  if (!notSafeForWorkEngine.getIsEnabled() || charsToProcess.length === 0) {
    return resolved;
  }

  const msgLocationMap = new Map<string, string>();
  for (const [locId, msgs] of Object.entries(interactionData.interactionHistories || {})) {
    for (const m of msgs) {
      msgLocationMap.set(m.id, locId);
    }
  }

  const activeLocationAction = new Map<
    string,
    { action: string; actorId: string; actorTimelineId?: number } | null
  >();
  const activeWhisperAction = new Map<string, string>();

  for (const msg of ctx.localHistory) {
    if (!isTextMessage(msg) || !msg.character?.id) continue;

    if (msg.messageType === 'whisper') {
      if (msg.characterNotSafeForWorkAction) {
        activeWhisperAction.set(msg.character.id, msg.characterNotSafeForWorkAction);
        for (const targetId of msg.targetCharacterIds || []) {
          activeWhisperAction.set(targetId, msg.characterNotSafeForWorkAction);
        }
      } else {
        activeWhisperAction.delete(msg.character.id);
        for (const targetId of msg.targetCharacterIds || []) {
          activeWhisperAction.delete(targetId);
        }
      }
    } else {
      const msgLocId =
        msgLocationMap.get(msg.id) ||
        getCurrentLocationId(interactionData, msg.character, msg.timelineId) ||
        'global';

      if (msg.characterNotSafeForWorkAction) {
        activeLocationAction.set(msgLocId, {
          action: msg.characterNotSafeForWorkAction,
          actorId: msg.character.id,
          actorTimelineId: msg.timelineId,
        });
        activeWhisperAction.delete(msg.character.id);
      } else {
        activeLocationAction.set(msgLocId, null);
        activeWhisperAction.delete(msg.character.id);
      }
    }
  }

  const participantMap = new Map<string, Character>();
  for (const p of interactionData.participants || []) {
    participantMap.set(p.id, p);
  }

  for (const char of charsToProcess) {
    const whisperAct = activeWhisperAction.get(char.id);
    if (whisperAct) {
      resolved.set(char.id, whisperAct);
      continue;
    }

    const charLocId = getCurrentLocationId(interactionData, char, ...(char.id === ctx.characterId ? [ctx.timelineId] as const : [])) || 'global';
    const locEntry = activeLocationAction.get(charLocId);
    if (!locEntry) continue;

    const actorChar = participantMap.get(locEntry.actorId);
    if (actorChar) {
      const actorCurrentLocId =
        getCurrentLocationId(interactionData, actorChar, locEntry.actorTimelineId) || 'global';
      if (actorCurrentLocId !== charLocId) continue;
    }

    resolved.set(char.id, locEntry.action);
  }

  return resolved;
}

async function resolveCharacterPortraitBase64(
  appearanceChar: Character,
  charExpression: string | undefined,
  charNotSafeForWorkAction: string | undefined,
  isMultiplayerSession: boolean,
  signal?: AbortSignal,
): Promise<string | null> {
  if (signal?.aborted) return null;

  const images = appearanceChar.images;
  if (!images) return null;

  const candidateFilenames: string[] = [];
  const pushUnique = (filename?: string) => {
    if (filename && !candidateFilenames.includes(filename)) {
      candidateFilenames.push(filename);
    }
  };

  if (charNotSafeForWorkAction) {
    pushUnique(images[charNotSafeForWorkAction]);
  }
  const exprKey = charExpression || 'neutral';
  pushUnique(images[exprKey]);
  pushUnique(images.neutral);

  if (candidateFilenames.length === 0) {
    return null;
  }

  // 1. Singleplayer / local character_images in exact priority order (nsfw -> expr -> neutral)
  for (const filename of candidateFilenames) {
    if (signal?.aborted) return null;

    if (filename.startsWith('data:')) {
      const normalized = normalizeImageDataString(filename);
      if (normalized) return normalized;
      continue;
    }

    if (filename.startsWith('http://') || filename.startsWith('https://')) {
      const fetched = await fetchImageAsBase64(filename, signal);
      if (fetched) return fetched;
      continue;
    }

    const localUrl = await getCharacterImageUrlWithFallback(
      appearanceChar.id,
      filename,
      filename,
    );
    if (signal?.aborted) return null;

    if (localUrl) {
      if (localUrl.startsWith('data:')) {
        const normalized = normalizeImageDataString(localUrl);
        if (normalized) return normalized;
      } else {
        const fetched = await fetchImageAsBase64(localUrl, signal);
        if (fetched) return fetched;
      }
    }
  }

  // 2. Isolated multiplayer_character_images ONLY in an active multiplayer session
  if (isMultiplayerSession) {
    for (const filename of candidateFilenames) {
      if (signal?.aborted) return null;
      if (
        filename.startsWith('data:') ||
        filename.startsWith('http://') ||
        filename.startsWith('https://')
      ) {
        continue;
      }

      const mpUrl = await getMultiplayerCharacterImageUrlWithFallback(
        appearanceChar.id,
        filename,
        filename,
      );
      if (signal?.aborted) return null;

      if (mpUrl) {
        if (mpUrl.startsWith('data:')) {
          const normalized = normalizeImageDataString(mpUrl);
          if (normalized) return normalized;
        } else {
          const fetched = await fetchImageAsBase64(mpUrl, signal);
          if (fetched) return fetched;
        }
      }
    }
  }

  return null;
}

async function collectCharacterImageDrafts(
  char: Character,
  ctx: PromptBuildContext,
  interactionData: InteractionData,
  protagonistIds: ReadonlySet<string>,
  profile: Profile | undefined,
  isMultiplayerSession: boolean,
  signal?: AbortSignal,
  activeNotSafeForWorkAction?: string,
): Promise<BaseTrackedImageDraft[]> {
  const drafts: BaseTrackedImageDraft[] = [];
  if (signal?.aborted) return drafts;

  const targetTimeline = char.id === ctx.characterId ? ctx.timelineId : undefined;
  const charMessage = findLatestMessageFromInteractionData(interactionData, char, undefined, ...(char.id === ctx.characterId ? [ctx.timelineId] as const : []));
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

    if ((textMsg as ChatMessage)?.frontCameraImage) {
      const fcImg = (textMsg as ChatMessage).frontCameraImage!;
      base64Data = fcImg.includes(',') ? fcImg.split(',')[1] : fcImg;
    }
  }

  if (!base64Data && !signal?.aborted) {
    base64Data = await resolveCharacterPortraitBase64(
      appearanceChar,
      charExpression,
      activeNotSafeForWorkAction,
      isMultiplayerSession,
      signal,
    );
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

async function resolveCoordinatesAndWeather(
  ctx: PromptBuildContext,
  signal?: AbortSignal,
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
  if (
    !signal?.aborted &&
    ctx.currentLocation?.hasWeather &&
    typeof latitude === 'number' &&
    typeof longitude === 'number'
  ) {
    const fetched = await getApplicationProgrammingInterfaceEngine().fetchWeatherForecast(
      latitude,
      longitude,
      { signal },
    );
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
    timestampedChatHistoryArray: string[];
    hasBeenSummarized: boolean;
    outputMessages: { msg: PromptHistoryMessage; locationId?: string; text: string }[];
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
  viewSpecificInstructionsRaw: string;
  activeTextFilesBlocks: string[];
  /** Set during a turn by the caller, and refreshed after each browser action. */
  browserPageBlock?: string;
  /** Whether this snapshot's model is sent the browser's picture of the page. */
  browserPictured?: boolean;
  activeViewMode: viewMode | undefined;
  antiRepetitionNudgeText: string;
  activeSafeguards: RealWorldSafeguardBlockType[];
  mindControlPromptsText: string;
  mindControlReleaseNudgeText: string;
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
  activeSafeguards: RealWorldSafeguardBlockType[];
}

function buildWakeUpNudgeText(reason: wakeReason | undefined): string {
  switch (reason) {
    case 'rested':
      return 'I have just woken up feeling fully rested and re-energized. I have no memory of what happened around me while I was asleep.';
    case 'disturbed':
      return 'I was jolted awake by a disturbance and am still groggy. I may have half-heard fragments of what happened around me while I was asleep.';
    case 'forced':
      return 'I forced myself awake and am still groggy and disoriented. I have no memory of what happened around me while I was unconscious.';
    default:
      return 'I have just woken up from being unconscious and am regaining my senses. I have no memory of what happened around me while I was unconscious.';
  }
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
    ...(options && 'timelineId' in options ? [options.timelineId] as const : []),
  );
  const profile = ctx.profile;

  const rawInputStrategy = profile?.inputStrategy ?? defaultInputStrategy;
  const inputStrategy = rawInputStrategy.filter(entry => !excludedSet.has(entry) && !isRealWorldSafeguardBlockType(entry));

  const effectiveStats = getEffectiveCharacterStatistics(character, profile);
  const effectiveContextSensitivity = effectiveStats.contextSensitivity;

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

  const fetchErrors: string[] = [];
  const summariesDone = skipChatHistory || signal?.aborted
    ? Promise.resolve()
    : summarizeEndedLocationVisits(interactionData, character, allPromptBlocks, modelId, ctx.timelineId, signal);

  const skipViewSpecific = excludedSet.has('View-Specific Instructions');
  const activeViewMode = options?.viewMode ?? useRuntimeStore.getState().viewMode;

  const coordinatesPromise = resolveCoordinatesAndWeather(ctx, signal);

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
    activeTextFilesBlocks,
  ] = await Promise.all([
    resolveActiveContexts(ctx, profile, effectiveContextSensitivity, activeTransportIDs, activeEventIDs, fetchErrors, signal),
    coordinatesPromise,
    skipChatHistory
      ? Promise.resolve({
        chatHistoryArray: [] as string[],
        timestampedChatHistoryArray: [] as string[],
        hasBeenSummarized: false,
        outputMessages: [] as { msg: PromptHistoryMessage; locationId?: string; text: string }[],
        prunedMessageTextMap: new Map<string, string>(),
      })
      : Promise.all([coordinatesPromise, summariesDone]).then(([{ latitude, longitude }]) => createChatHistoryArray(
        ctx,
        shouldPruneRepetitions,
        shouldPrunePhrasePatterns,
        // Message times use the same timezone as the Date and Time blocks.
        getTimeDataFromCoordinates(latitude, longitude).luxonTimestamp.zoneName ?? 'system',
      )),
    skipKnowledge || signal?.aborted ? Promise.resolve('') : buildKnowledgePromptText(ctx),
    skipDialogue || signal?.aborted ? Promise.resolve('') : buildDialoguePromptText(ctx),
    skipMemory || signal?.aborted ? Promise.resolve('') : buildMemoryPromptText(ctx),
    skipStarter || signal?.aborted ? Promise.resolve('') : buildStarterPromptText(ctx),
    skipAntiRepetition || signal?.aborted ? Promise.resolve('') : summariesDone.then(() => buildAntiRepetitionNudgeText(ctx, signal)),
    detectRealWorldSafeguards(ctx, wantedSafeguards, signal),
    skipViewSpecific || signal?.aborted ? Promise.resolve([] as string[]) : buildActiveTextFilesPromptLines(interactionData),
  ]);
  const chatHistoryResult = {
    chatHistoryArray: chatHistoryFullResult.chatHistoryArray,
    timestampedChatHistoryArray: chatHistoryFullResult.timestampedChatHistoryArray,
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
  const lastActorHistoryMsg = [...ctx.localHistory]
    .reverse()
    .find(m => m.messageType !== 'applicationProgrammingInterface' && m.messageType !== 'narration');
  if (timeData && lastActorHistoryMsg) {
    const lastMsgTimestamp = lastActorHistoryMsg.lastUpdatedTimestamp;
    const diffMs = Math.max(0, timeData.rawTimestamp - lastMsgTimestamp);
    timeElapsedText = buildTimeElapsedText(diffMs);
  }

  const effectiveMaxChatStamina = effectiveStats.maximumChatStamina;
  const effectiveMaxActionStamina = effectiveStats.maximumActionStamina;
  const previousMessage = findLatestMessageFromInteractionData(ctx.interactionData, ctx.character, undefined, ctx.timelineId);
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

  const viewSpecificInstructionsRaw = !skipViewSpecific
    ? (() => {
        const parts: string[] = [];
        if (hasActiveTextOrCodeFile(interactionData) || activeTextFilesBlocks.length > 0) {
          parts.push(codeEditUsageInstructions);
        }
        return parts.join('\n\n');
      })()
    : '';

  const latestCharacterAppearance = previousMessage?.message.characterAppearance;
  const latestMindControlPrompts = previousMessage?.message.mindControlPrompts
    ? Object.fromEntries(
        Object.entries(previousMessage.message.mindControlPrompts)
          .filter(([, cmds]) => Array.isArray(cmds) && cmds.length > 0)
          .map(([k, cmds]) => [k, [...cmds]])
      )
    : undefined;

  // ─── MIND CONTROL RELEASE NUDGE (State Transition Detection) ───
  let mindControlReleaseNudgeText = '';
  let foundNewer = false;
  let newerCount = 0;
  let olderCount = 0;

  for (let i = ctx.localHistory.length - 1; i >= 0; i--) {
    const msg = ctx.localHistory[i];
    if (msg.messageType === 'applicationProgrammingInterface' || msg.messageType === 'narration') {
      continue;
    }
    if (
      msg.character?.id === ctx.characterId &&
      normalizeTimelineId(msg.timelineId) === ctx.timelineId &&
      msg.mindControlPrompts !== undefined
    ) {
      const count = Object.values(msg.mindControlPrompts).reduce((sum, cmds) => sum + (Array.isArray(cmds) ? cmds.length : 0), 0);
      if (!foundNewer) {
        newerCount = count;
        foundNewer = true;
      } else {
        olderCount = count;
        break;
      }
    }
  }

  if (foundNewer && olderCount > 0 && newerCount < olderCount) {
    mindControlReleaseNudgeText = 'Analyze if your past actions are inconsistent to your current identity.';
  }

  const mindControlPromptsText = excludedSet.has('Mind Control Prompts')
    ? ''
    : (() => {
        let text = buildMindControlPromptsText(ctx, latestMindControlPrompts);
        if (mindControlReleaseNudgeText) {
          text = text ? `${text}\n${mindControlReleaseNudgeText}` : mindControlReleaseNudgeText;
        }
        return text;
      })();

  const wakeUpNudgeText =
    !excludedSet.has('Wake Up Nudge') && previousMessage?.message.unconsciousDuration === 0
      ? buildWakeUpNudgeText(previousMessage.message.wakeReason)
      : '';

  const textInjectionText = excludedSet.has('Text Injection') ? '' : buildTextInjectionText(ctx, chatHistoryResult.hasBeenSummarized, contextLines);

  const allowedImageTypes = profile?.entityImageTypes ?? ['promptBlock', 'context', 'location', 'character', 'transport', 'event'];
  const draftGroups = await Promise.all(allowedImageTypes.map(async (imageType): Promise<BaseTrackedImageDraft[]> => {
    const drafts: BaseTrackedImageDraft[] = [];
    if (signal?.aborted) return drafts;
    if (imageType === 'character' && !excludedSet.has('Character Image Instructions')) {
      const mpData = useRuntimeStore.getState().multiplayerData;
      const isMultiplayerSession =
        options?.isMultiplayerChat ??
        Boolean(
          mpData &&
            (mpData.id === interactionData.id ||
              mpData.interactionDataIds?.includes(interactionData.id)),
        );
      const colocatedParticipants = getCoLocatedParticipants(interactionData, character, ctx.timelineId);
      const protagonistIds = new Set<string>(interactionData.protagonistIds || []);
      const charsToProcess = [character, ...colocatedParticipants.filter(p => p.id !== character.id)]
        .filter(char => !char.doNotInjectCharacterImage);
      const activeNotSafeForWorkActions = resolveCoLocatedNotSafeForWorkActionsForPrompt(
        ctx,
        interactionData,
        charsToProcess,
      );
      const perCharacter = await Promise.all(
        charsToProcess.map(char =>
          collectCharacterImageDrafts(
            char,
            ctx,
            interactionData,
            protagonistIds,
            profile,
            isMultiplayerSession,
            signal,
            activeNotSafeForWorkActions.get(char.id),
          ),
        ),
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

    // SVG is also sent as a rendered PNG. Its source is added by buildActiveTextFilesPromptLines.
    if (isSvgCandidateEntry(activeFile.path, activeFile.mimeType)) {
      const svgSource = decodeSvgSource((await readFileContentSafe(activeFile)) ?? '');
      if (svgSource) {
        const pngDataUrl = await rasterizeSvgToPng(svgSource);
        if (pngDataUrl && !signal?.aborted) {
          triggerUserImageAttachments.push({
            source: 'user_file',
            label: `Active Image #${activeFile.fileIndex} '${activeFile.path}' (PNG render)`,
            dataUrl: pngDataUrl,
          });
        }
        continue;
      }
    }

    if (isTextFileEntry(activeFile.path, activeFile.mimeType)) continue;

    const rawContent = await loadRawFileContent(activeFile.id);
    if (!rawContent || signal?.aborted) continue;

    const parsed = parseAttachmentDataUrl(rawContent, activeFile.path || `file_${activeFile.fileIndex}`);
    if (!parsed || !parsed.isImage || !parsed.base64Data) continue;

    let resolvedDataUrl = rawContent;
    if (!rawContent.startsWith('data:') && parsed.base64Data.startsWith('http')) {
      const fetchedB64 = await fetchImageAsBase64(parsed.base64Data, signal);
      if (!fetchedB64) continue;
      resolvedDataUrl = `data:${parsed.mimeType};base64,${fetchedB64}`;
    } else if (!rawContent.startsWith('data:') && parsed.base64Data) {
      resolvedDataUrl = `data:${parsed.mimeType};base64,${parsed.base64Data}`;
    }

    triggerUserImageAttachments.push({
      source: 'user_file',
      label: `Active Image #${activeFile.fileIndex} '${activeFile.path}'`,
      dataUrl: resolvedDataUrl,
    });
  }

  const regexActivatedBlockTemplates: PromptBlock[] = [];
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
    viewSpecificInstructionsRaw,
    activeTextFilesBlocks,
    activeViewMode,
    antiRepetitionNudgeText,
    activeSafeguards,
    mindControlPromptsText,
    mindControlReleaseNudgeText,
    wakeUpNudgeText,
    textInjectionText,
    baseTrackedImageDrafts,
    triggerUserImageAttachments,
    regexActivatedBlockTemplates,
    uniqueStops,
    promptBlockById,
  };
}

function getTemplateHistoryMessages(ctx: PromptBuildContext): TextMessage[] {
  const visible = ctx.localHistory.filter(
    (m): m is TextMessage => isTextMessage(m)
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

  const browserPageBlock = snapshot.inputStrategy.includes('View-Specific Instructions')
    ? snapshot.browserPageBlock ?? ''
    : '';
  let browserPictureLine = '';

  const allEphemeralVisuals = [
    ...snapshot.triggerUserImageAttachments,
    ...workingState.ephemeralImages,
  ];
  let screenshotCounter = screenshotImgInst.length + 1;
  let attachmentCounter = 1;
  for (const visual of allEphemeralVisuals) {
    // The browser's picture belongs to its own page block, not to the screenshot or attachment lists.
    if (visual.source === 'browser') {
      if (!browserPageBlock || !snapshot.browserPictured) continue;
      const pictureId = pushImageWithId('attachment', visual.label, 1, visual.dataUrl);
      if (pictureId !== null) browserPictureLine = `Image ${pictureId} - ${visual.label}`;
      continue;
    }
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

  const activeTextFilesBlocks = snapshot.activeTextFilesBlocks ?? [];
  const liveHasTextFiles = activeTextFilesBlocks.length > 0;

  const effectiveViewSpecificInstructionsRaw = (() => {
    if (
      !browserPageBlock &&
      !snapshot.viewSpecificInstructionsRaw &&
      !(liveHasTextFiles && snapshot.inputStrategy.includes('View-Specific Instructions'))
    ) {
      return '';
    }
    const parts: string[] = [];
    if (snapshot.viewSpecificInstructionsRaw) {
      parts.push(snapshot.viewSpecificInstructionsRaw);
    } else if (liveHasTextFiles) {
      parts.push(codeEditUsageInstructions);
    }
    if (liveHasTextFiles) {
      parts.push(...activeTextFilesBlocks);
    }
    if (browserPageBlock) parts.push(browserPageBlock);
    if (browserPictureLine) parts.push(browserPictureLine);
    return parts.join('\n');
  })();

  const effectiveCharacterAppearance = workingState.characterAppearance !== undefined
    ? workingState.characterAppearance
    : snapshot.characterAppearance;

  const effectiveMindControlPrompts = workingState.mindControlPrompts !== undefined
    ? workingState.mindControlPrompts
    : snapshot.mindControlPrompts;

  const effectiveMindControlPromptsText = snapshot.inputStrategy.includes('Mind Control Prompts')
    ? (() => {
        let text = buildMindControlPromptsText(runtimeCtx, effectiveMindControlPrompts);
        if (snapshot.mindControlReleaseNudgeText) {
          text = text ? `${text}\n${snapshot.mindControlReleaseNudgeText}` : snapshot.mindControlReleaseNudgeText;
        }
        return text;
      })()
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
    chatHistoryWithTimestamps: snapshot.chatHistoryResult.timestampedChatHistoryArray,
    reachableLocations: snapshot.reachableLocationsResult.names,
    reachableLocationsWithDescriptions: snapshot.reachableLocationsResult.withDescriptions,
    transports: snapshot.transportsResult,
    characterTags: effectiveCharacterTags.tags,
    characterTagsWithDescriptions: effectiveCharacterTags.tagsWithDescriptions,
    systemPrompt: snapshot.systemPromptText,
    thinkPrompt: snapshot.thinkPromptText,
    metaThinkInstructions: snapshot.metaThinkText,
    thinkInstructions: buildThinkInstructionsText((effectiveToolsList.length > 0), inputStrategy.includes('Tool Message Instructions')),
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
    viewSpecificInstructions: effectiveViewSpecificInstructionsRaw,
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
  templateContext.viewSpecificInstructions = resolveTemplate(
    templateContext.viewSpecificInstructions,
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

  const safeguardLines = REAL_WORLD_SAFEGUARD_BLOCK_TYPES
    .filter(type => snapshot.activeSafeguards.includes(type))
    .map(type => resolveTemplate(DEFAULT_TEMPLATES[type], templateContext, delimiters))
    .filter(line => line.length > 0);

  const promptFormatMode = profile?.promptFormatMode ?? 'none';
  const instructionTemplate = snapshot.resolvedInstructionTemplate?.instructionTemplate;
  const chatTemplate = snapshot.resolvedChatTemplate?.chatTemplate;
  const hasChatTurns = (promptFormatMode === 'chat' && !!chatTemplate)
    || (promptFormatMode === 'chat-instruction' && !!instructionTemplate && !!chatTemplate);

  // Text Injection normally opens the character's turn. The chat and instruction templates open the
  // reply turn themselves, so there it only carries its instructions. The reply being continued is
  // added after everything else, by appendReplySoFar.
  if (blockMap['Text Injection']) {
    const templateOpensReply = hasChatTurns || (promptFormatMode === 'instruction' && !!instructionTemplate);
    blockMap['Text Injection'] = [resolveTemplate(
      templateOpensReply ? '{{systemBlockStart}}{{textInjection}}{{systemBlockEnd}}' : DEFAULT_TEMPLATES['Text Injection'],
      { ...templateContext, text: '' },
      delimiters,
    )];
  }

  const volatileCustomBlockIds = findVolatileCustomBlockIds(promptBlockById);
  let messages: OpenAIMessage[];

  if (promptFormatMode !== 'none') {
    const regexLines = regexActivatedBlocks.flatMap(blockId => blockMap[blockId] ?? []);
    let contentLines: string[] = [];
    let trailingLines: string[] = [];
    const injectionLines = inputStrategy.includes('Text Injection') ? (blockMap['Text Injection'] ?? []) : [];

    if (ctx.minimalVolatileCacheMode) {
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
        if (MODEL_TEMPLATE_ENTRIES.has(entry) || entry === 'Text Injection') continue;
        const lines = blockMap[entry];
        if (lines?.length) contentLines.push(...lines);
      }
      contentLines.push(...regexLines);
      if (hasChatTurns) trailingLines = safeguardLines;
      else contentLines.push(...safeguardLines);
      contentLines.push(...injectionLines); // Last, as it opens the character's turn.
    }

    const assembledContent = contentLines.join('\n');
    const promptLines: string[] = [];

    const pushChatTurns = (template: string): void => {
      if (!(snapshot.chatHistoryResult.chatHistoryArray.length === 0 && !inputStrategy.some(isChatHistoryBlock))) {
        for (const entry of snapshot.chatHistoryResult.outputMessages) {
          const msg = entry.msg;
          if (msg.messageType === 'tool') continue;

          if (msg.messageType === 'applicationProgrammingInterface') {
            const cleanApiText = entry.text.trim();
            if (!cleanApiText) continue;
            const apiLabel = `${msg.applicationProgrammingInterfaceOrganization} — ${msg.applicationProgrammingInterface}`;
            const content = resolveInnerText(`[API Result: ${apiLabel}]\n${cleanApiText}`, runtimeCtx, ctx.delimiters);
            promptLines.push(
              template
                .replace(/{role}/gi, () => 'system')
                .replace(/{content}/g, () => content)
            );
            continue;
          }

          const isSelf =
            msg.character.id === ctx.characterId &&
            normalizeTimelineId(msg.timelineId) === ctx.timelineId;
          const isActiveProtagonist =
            ctx.protagonistIds.has(msg.character.id) &&
            normalizeTimelineId(msg.timelineId) === getMaxCharacterTimelineId(ctx.interactionData, msg.character.id);
          const role = isActiveProtagonist ? 'user' : 'assistant';

          let content = entry.text;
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
      // Open the reply turn without closing it, so the model writes inside it. Templates without
      // {role} (the [INST] ones) already expect the reply right after the last turn.
      if (/{role}/i.test(template)) {
        promptLines.push(
          template
            .slice(0, template.indexOf('{content}'))
            .replace(/{role}/gi, 'assistant')
        );
      }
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

  if (existingCharacterText) appendReplySoFar(messages, existingCharacterText, promptFormatMode !== 'none');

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
    resolveTimelineId(
      interactionData,
      character.id,
      options && 'timelineId' in options ? [options.timelineId] : [],
    ),
  );
  return compileTurnPrompt(snapshot, workingState, existingCharacterText);
}