// src/frontend_src/services/ToolExecutor.ts

import { useRuntimeStore } from '../hooks/useRuntimeStore';
import type { ToolInvocation } from './ToolInvocationParser';
import { fetchLinkContent } from '../utilities/linkFetcher';
import { collectActiveDialoguePromptContent, buildDialogueSearchSpace, getActiveDialoguePrompts } from '../utilities/dialoguePromptLogic';
import { isEntityActiveWithCache, type TriggerEvaluationContext } from '../utilities/triggerLogic';
import type { EphemeralVisualAttachment } from '../utilities/promptLogic';
import {
    readFileContentSafe,
    getFileBaseName,
    getActiveFiles,
    isTextFileEntry,
    parseAttachmentDataUrl,
    recordFileInInteractionData,
    cloneFileHistories,
} from '../utilities/fileHistoryLogic';
import { inferExtensionFromMimeType } from '../utilities/fileTypeHelper';
import type {
    BaseMessage,
    Character,
    Location,
    LocationMessage,
    Transport,
    TransportMessage,
    InteractionData,
    Inventory,
    ChatMessage,
    WhisperMessage,
    TextMessage,
    toolUsageDisplayMode,
    ToolMessage,
    tool,
    entityType,
    ActiveToolActions,
    PendingToolAction,
    pendingToolActionType,
    TimerEntry,
    StopwatchEntry,
    ScheduleEntry,
    ScheduledResponseEntry,
    TradeOffer,
    HistoryMessage,
    Entity,
    EntityFolder,
    ModelUsageData,
    ToolPermissions,
    characterSuppressionType,
    wakeReason,
    ApplicationProgrammingInterfaceKeyContainer,
    CombinationCache,
} from '../types';
import { createMessage } from '../utilities/messageLogic';
import {
    getMaxCharacterTimelineId,
    getGlobalMessageHistory,
    getPerspectiveMessageHistory,
    getLocationMessageHistory,
    normalizeTimelineId,
    getCharacterTimelineKey,
    parseCharacterTimelineKey,
    registerParentInteractionData,
    findLatestMessageFromInteractionData,
    getCharacterTimelineInstances,
    getMessageByIdFromInteractionData,
} from '../utilities/timelineLogic';
import { getIncomingTradeOffers } from '../utilities/tradeLogic';
import {
    getCurrentLocation,
    getCurrentLocationId,
    getLatestLocationMessage,
    getCoLocatedParticipants,
    cloneLocationHistories,
} from '../utilities/locationLogic';
import {
    isLocationLocked,
    isTransportLocked,
    canCharacterToggleLocationLock,
    canCharacterToggleTransportLock,
    canCharacterModifyLocationLock,
    canCharacterModifyTransportLock,
    getLocationPhysicalLockIds,
    getLocationRemoteLockIds,
    getTransportPhysicalLockIds,
    getTransportRemoteLockIds,
    getCharacterPhysicalKeyIds,
    getCharacterRemoteKeyIds,
    addLockUuid,
    removeLockUuid,
    getReachableLocationsByCharacter,
} from '../utilities/securityLogic';
import {
    getLatestTransportMessage,
    getTransportCurrentLocationId,
    getCoLocatedTransports,
    getLiveTransportEnergy,
    getAttachedTransports,
    getTotalTransportCapacity,
    computeTransportEnergyCost,
    cloneTransportHistories,
} from '../utilities/transportLogic';
import { isToolEnabled, getEffectiveCharacterStatistic } from '../utilities/characterLogic';
import { getToolPermission } from '../utilities/toolPermissionLogic';
import {
    runBrowserCommand, uploadFromContent, type BrowserTurn,
} from './browserAgent';
import type { BrowserCommand, BrowserUpload } from '../../shared/browserProtocol';
import { getAudioEngine } from './AudioEngine';
import { generateCharacterMemory } from './TextMessageSummarizationEngine';
import {
    saveRawCharacter,
    saveRawInteractionData,
    loadAllRawInteractionDataShells,
    saveRawModelUsageData,
    loadRawFileContent,
} from '../storages/serverStorage';
import * as defaults from '../dictionaries/defaults';
import { v4 as uuidv4 } from 'uuid';
import { speakText, stopSpeech, getSystemInfo, sendDesktopNotification, controlVolume, focusWindow, lockScreen, setSystemPower, clipboardAction, captureScreenshot, scanLocalNetwork, startFileWatcher, getFileWatcherEvents, getActiveWindowInfo, getRunningProcesses, moveToTrash, writeFile, readFile, runShellCommand, captureVirtualHearing, captureVirtualVision, sendVirtualInput, sendVirtualController, getHardwarePorts, sendHardwareCommand } from '../utilities/serverTools';
// The model supplies the virtual-device action strings, so the casts below are unchecked.
// The server rejects unknown actions.
import type { VirtualHearingParams, VirtualInputParams, VirtualControllerParams } from '../utilities/serverTools';
import { buildSearchUrl } from '../utilities/searchURLBuilder';
import { generateSkyViewText, getLocation, getTimeDataFromCoordinates, type TimeData } from './LocationEngine';
import { getApplicationProgrammingInterfaceEngine } from './ApplicationProgrammingInterfaceEngine';
import { localURL } from '../../configurations';
import { embeddingEngine } from './EmbeddingEngine';
import { retrieveRelevantContext, type RetrievableItem } from './RetrievalEngine';
import { retrieveEligibleMemories, detokenizeMemoryContent } from '../utilities/memoryLogic';
import {
    toolCallEndString,
    toolCallStartString,
    toolResultEndString,
    toolResultStartString,
    outputFileStartString,
    outputFileEndString,
    timelineIdSeparator,
} from '../dictionaries/stringList';
import { computeMovementCost, getLiveTotalStaminaRatio, computeWakeResistanceProbability } from '../utilities/characterRealismLogic';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';
import { getImageGenerationModelEngine, type ImageRequest, type ImageResult } from './ImageGenerationModelEngine';
import {
    getImageGenerationModelStrategyEngine,
    initializeImageGenerationModelStrategyEngine,
} from './ImageGenerationModelStrategyEngine';
import { branchMessageFromInteractionData } from '../utilities/interactionDataLogic';
import { getFullDisplayName } from '../utilities/participantNaming';
import { getUniversalMessageFilterFlags } from '../utilities/messageFilterLogic';
import type { FileWatcherEvent, ProcessSummary, SerialPortSummary } from '../utilities/serverTools';

export type {
    PendingToolAction, pendingToolActionType, ActiveToolActions,
    TradeOffer, TimerEntry, StopwatchEntry, ScheduleEntry, ScheduledResponseEntry
};

export interface ToolResult {
    toolType: string;
    args: string;
    text: string;
    displayReplacement: string;
}

export interface ToolExecutionContext {
    captureFrontCameraImage: () => Promise<string | null>;
    addToast: (msg: string, type: 'success' | 'error' | 'info') => void;
    signal?: AbortSignal;
    toolPermissions?: ToolPermissions;
    getToolPermissions?: () => ToolPermissions;
    requestToolPermission?: (character: Character, toolType: tool, args: string) => Promise<boolean>;
    userInitiated?: boolean;
    declinedToolsInTurn?: Set<string>;
    browserTurn?: BrowserTurn;
}

type ToolCarrierMessage = BaseMessage & {
    _ephemeralVisuals?: EphemeralVisualAttachment[];
};

function pushEphemeralVisual(nextMessage: BaseMessage, visual: EphemeralVisualAttachment): void {
    const carrier = nextMessage as ToolCarrierMessage;
    if (!carrier._ephemeralVisuals) {
        carrier._ephemeralVisuals = [];
    }
    carrier._ephemeralVisuals.push(visual);
}

function buildUpdatedLocationMessage(
    prevLocMsg: LocationMessage | undefined,
    overrides: Partial<LocationMessage> & { isLocked: boolean; firstCreatedTimestamp: number; lastUpdatedTimestamp: number },
): LocationMessage {
    const {
        isLocked,
        physicallockIds = prevLocMsg?.physicallockIds ? [...prevLocMsg.physicallockIds] : undefined,
        remotelockIds = prevLocMsg?.remotelockIds ? [...prevLocMsg.remotelockIds] : undefined,
        inventory = prevLocMsg?.inventory ? { ...prevLocMsg.inventory } : undefined,
        physicalKeyIds = prevLocMsg?.physicalKeyIds ? [...prevLocMsg.physicalKeyIds] : undefined,
        remoteKeyIds = prevLocMsg?.remoteKeyIds ? [...prevLocMsg.remoteKeyIds] : undefined,
        timelineId = prevLocMsg?.timelineId,
        firstCreatedTimestamp,
        lastUpdatedTimestamp,
    } = overrides;

    return {
        id: uuidv4(),
        isLocked,
        ...(physicallockIds ? { physicallockIds } : {}),
        ...(remotelockIds ? { remotelockIds } : {}),
        ...(inventory && Object.keys(inventory).length > 0 ? { inventory } : {}),
        ...(physicalKeyIds && physicalKeyIds.length > 0 ? { physicalKeyIds } : {}),
        ...(remoteKeyIds && remoteKeyIds.length > 0 ? { remoteKeyIds } : {}),
        ...(timelineId !== undefined ? { timelineId } : {}),
        firstCreatedTimestamp,
        lastUpdatedTimestamp,
    };
}

function buildUpdatedTransportMessage(
    prevTransMsg: TransportMessage | undefined,
    overrides: Partial<TransportMessage> & {
        locationId: string;
        currentEnergy: number;
        isLocked: boolean;
        firstCreatedTimestamp: number;
        lastUpdatedTimestamp: number;
    },
): TransportMessage {
    const {
        locationId,
        currentEnergy,
        isLocked,
        physicallockIds = prevTransMsg?.physicallockIds ? [...prevTransMsg.physicallockIds] : undefined,
        remotelockIds = prevTransMsg?.remotelockIds ? [...prevTransMsg.remotelockIds] : undefined,
        attachedTransportIds = prevTransMsg?.attachedTransportIds ? [...prevTransMsg.attachedTransportIds] : [],
        inventory = prevTransMsg?.inventory ? { ...prevTransMsg.inventory } : undefined,
        physicalKeyIds = prevTransMsg?.physicalKeyIds ? [...prevTransMsg.physicalKeyIds] : undefined,
        remoteKeyIds = prevTransMsg?.remoteKeyIds ? [...prevTransMsg.remoteKeyIds] : undefined,
        timelineId = prevTransMsg?.timelineId,
        firstCreatedTimestamp,
        lastUpdatedTimestamp,
    } = overrides;

    return {
        id: uuidv4(),
        locationId,
        currentEnergy,
        isLocked,
        ...(physicallockIds ? { physicallockIds } : {}),
        ...(remotelockIds ? { remotelockIds } : {}),
        attachedTransportIds,
        ...(inventory && Object.keys(inventory).length > 0 ? { inventory } : {}),
        ...(physicalKeyIds && physicalKeyIds.length > 0 ? { physicalKeyIds } : {}),
        ...(remoteKeyIds && remoteKeyIds.length > 0 ? { remoteKeyIds } : {}),
        ...(timelineId !== undefined ? { timelineId } : {}),
        firstCreatedTimestamp,
        lastUpdatedTimestamp,
    };
}

function appendLocationMessageToData(
    interactionData: InteractionData,
    locationId: string,
    locMsg: LocationMessage,
): void {
    if (!interactionData.locationHistories) {
        interactionData.locationHistories = {};
    }
    interactionData.locationHistories[locationId] = [
        ...(interactionData.locationHistories[locationId] || []),
        locMsg,
    ];
}

function appendTransportMessageToData(
    interactionData: InteractionData,
    transportId: string,
    transMsg: TransportMessage,
): void {
    if (!interactionData.transportHistories) {
        interactionData.transportHistories = {};
    }
    interactionData.transportHistories[transportId] = [
        ...(interactionData.transportHistories[transportId] || []),
        transMsg,
    ];
}

export type JsonSchemaType = 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';

export interface JsonSchemaProperty {
    type: JsonSchemaType | readonly JsonSchemaType[];
    description?: string;
    enum?: readonly (string | number | boolean)[];
    default?: unknown;
    items?: { type: JsonSchemaType };
    additionalProperties?: boolean | { type: JsonSchemaType };
    minimum?: number;
    maximum?: number;
}

export interface ToolInputSchema {
    type: 'object';
    properties: Record<string, JsonSchemaProperty>;
    required?: readonly string[];
    additionalProperties?: boolean;
}

export interface ToolDefinition {
    name: tool;
    description: string;
    inputSchema: ToolInputSchema;
    examples: Record<string, unknown>[];
    defaultAction?: string;
    actionRequired?: Record<string, readonly string[]>;
}

export const VALID_ENTITY_TYPES: entityType[] = [
    'character', 'context', 'location', 'audioTrack', 'transport', 'event', 'world',
    'promptBlock', 'interactionData', 'languageModel', 'textToSpeechModel', 'speechToTextModel',
    'imageGenerationModel', 'videoGenerationModel', 'decisionModel',
    'tokenSampler', 'stopPattern', 'summarizer', 'retrievalConfiguration',
    'applicationProgrammingInterfaceKeyContainer',
    'languageModelStrategy', 'textToSpeechModelStrategy', 'speechToTextModelStrategy',
    'imageGenerationModelStrategy', 'videoGenerationModelStrategy', 'decisionModelStrategy',
    'profile', 'account', 'multiplayerData', 'entityFolder'
];

export function normalizeEntityType(raw: string): entityType | null {
    if (!raw) return null;
    const cleaned = raw.toLowerCase().replace(/[-_\s]/g, '');
    const map: Record<string, entityType> = {
        character: 'character', characters: 'character',
        context: 'context', contexts: 'context',
        location: 'location', locations: 'location',
        audiotrack: 'audioTrack', audiotracks: 'audioTrack', audio: 'audioTrack',
        transport: 'transport', transports: 'transport', vehicle: 'transport', vehicles: 'transport',
        event: 'event', events: 'event',
        world: 'world', worlds: 'world',
        promptblock: 'promptBlock', promptblocks: 'promptBlock',
        interactiondata: 'interactionData', interactiondatas: 'interactionData',
        session: 'interactionData', sessions: 'interactionData',
        chat: 'interactionData', chats: 'interactionData',
        model: 'languageModel', models: 'languageModel',
        languagemodel: 'languageModel', languagemodels: 'languageModel',
        texttospeechmodel: 'textToSpeechModel', texttospeechmodels: 'textToSpeechModel',
        ttsmodel: 'textToSpeechModel', ttsmodels: 'textToSpeechModel',
        speechtotextmodel: 'speechToTextModel', speechtotextmodels: 'speechToTextModel',
        sttmodel: 'speechToTextModel', sttmodels: 'speechToTextModel',
        imagemodel: 'imageGenerationModel', imagemodels: 'imageGenerationModel',
        imagegenerationmodel: 'imageGenerationModel', imagegenerationmodels: 'imageGenerationModel',
        videomodel: 'videoGenerationModel', videomodels: 'videoGenerationModel',
        videogenerationmodel: 'videoGenerationModel', videogenerationmodels: 'videoGenerationModel',
        decisionmodel: 'decisionModel', decisionmodels: 'decisionModel', decision: 'decisionModel',
        tokensampler: 'tokenSampler', tokensamplers: 'tokenSampler',
        stoppattern: 'stopPattern', stoppatterns: 'stopPattern',
        summarizer: 'summarizer', summarizers: 'summarizer',
        retrievalconfiguration: 'retrievalConfiguration', retrievalconfigurations: 'retrievalConfiguration',
        applicationprogramminginterfacekeycontainer: 'applicationProgrammingInterfaceKeyContainer',
        applicationprogramminginterfacekeycontainers: 'applicationProgrammingInterfaceKeyContainer',
        apikeycontainer: 'applicationProgrammingInterfaceKeyContainer',
        apikeycontainers: 'applicationProgrammingInterfaceKeyContainer',
        keycontainer: 'applicationProgrammingInterfaceKeyContainer',
        keycontainers: 'applicationProgrammingInterfaceKeyContainer',
        languagemodelstrategy: 'languageModelStrategy', languagemodelstrategies: 'languageModelStrategy',
        lmstrategy: 'languageModelStrategy', lmstrategies: 'languageModelStrategy',
        texttospeechmodelstrategy: 'textToSpeechModelStrategy', texttospeechmodelstrategies: 'textToSpeechModelStrategy',
        ttsmodelstrategy: 'textToSpeechModelStrategy', ttsmodelstrategies: 'textToSpeechModelStrategy',
        ttsstrategy: 'textToSpeechModelStrategy', ttsstrategies: 'textToSpeechModelStrategy',
        speechtotextmodelstrategy: 'speechToTextModelStrategy', speechtotextmodelstrategies: 'speechToTextModelStrategy',
        sttmodelstrategy: 'speechToTextModelStrategy', sttmodelstrategies: 'speechToTextModelStrategy',
        sttstrategy: 'speechToTextModelStrategy', sttstrategies: 'speechToTextModelStrategy',
        imagegenerationmodelstrategy: 'imageGenerationModelStrategy', imagegenerationmodelstrategies: 'imageGenerationModelStrategy',
        imagemodelstrategy: 'imageGenerationModelStrategy', imagemodelstrategies: 'imageGenerationModelStrategy',
        videogenerationmodelstrategy: 'videoGenerationModelStrategy', videogenerationmodelstrategies: 'videoGenerationModelStrategy',
        videomodelstrategy: 'videoGenerationModelStrategy', videomodelstrategies: 'videoGenerationModelStrategy',
        decisionmodelstrategy: 'decisionModelStrategy', decisionmodelstrategies: 'decisionModelStrategy',
        decisionstrategy: 'decisionModelStrategy', decisionstrategies: 'decisionModelStrategy',
        profile: 'profile', profiles: 'profile',
        account: 'account', accounts: 'account',
        multiplayerdata: 'multiplayerData', multiplayerdatas: 'multiplayerData',
        entityfolder: 'entityFolder', entityfolders: 'entityFolder',
        folder: 'entityFolder', folders: 'entityFolder',
    };
    return map[cleaned] ?? null;
}

function buildNewEntityInstance(type: entityType, name: string, interactionData: InteractionData): Record<string, unknown> & { id: string } {
    const id = uuidv4();
    const now = Date.now();
    const d = defaults as Record<string, unknown>;
    const resolveTemplate = (factoryKey: string, defaultObjKey: string, fallback: Record<string, unknown>): Record<string, unknown> => {
        if (typeof d[factoryKey] === 'function') {
            return JSON.parse(JSON.stringify((d[factoryKey] as () => unknown)()));
        }
        if (d[defaultObjKey] && typeof d[defaultObjKey] === 'object') {
            return JSON.parse(JSON.stringify(d[defaultObjKey]));
        }
        return fallback;
    };
    switch (type) {
        case 'character':
            return { ...resolveTemplate('createDefaultCharacter', 'defaultCharacter', { images: {}, clothings: [], aliases: [], stopPatterns: [], dialoguePrompts: [], starterPrompts: [], knowledgePrompts: [], memories: {} }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'context':
            return {
                ...resolveTemplate('createDefaultContext', 'defaultContext', {
                    description: '', text: '', regularExpressionActivationTriggers: [], regularExpressionDeactivationTriggers: [],
                    regularExpressionExclusionActivationTriggers: [], regularExpressionExclusionDeactivationTriggers: [],
                    characterIdBindings: [], locationIdBindings: [], transportIdBindings: [], eventIdBindings: [], useBase64Encoding: false,
                }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now,
            };
        case 'location':
            return { ...resolveTemplate('createDefaultLocation', 'defaultLocation', { description: '', adjacentLocationIds: [], locationIdDistances: {}, hasSkyView: false, regularExpressionActivationTriggers: [], regularExpressionDeactivationTriggers: [], regularExpressionExclusionActivationTriggers: [], regularExpressionExclusionDeactivationTriggers: [] }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'audioTrack':
            return {
                ...resolveTemplate('createDefaultAudioTrack', 'defaultAudioTrack', {
                    audioCategory: 'ambient', volume: 0.5, loop: true, locationIdBindings: [], eventIdBindings: [],
                    transportIdBindings: [], contextIdBindings: [], characterIdBindings: [], priority: 0,
                }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now,
            };
        case 'transport':
            return {
                ...resolveTemplate('createDefaultTransport', 'defaultTransport', {
                    description: '', actionStaminaConsumptionReductionMultiplier: 0.5, actionStaminaRegenerationRateMultiplier: 1,
                    maximumEnergy: 100, energyConsumptionPerKilometer: 1, capacity: 4, ownerIdBindings: [], energyRegenerationRate: 0,
                    regularExpressionActivationTriggers: [], regularExpressionDeactivationTriggers: [],
                    regularExpressionExclusionActivationTriggers: [], regularExpressionExclusionDeactivationTriggers: [],
                }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now,
            };
        case 'event':
            return {
                ...resolveTemplate('createDefaultEvent', 'defaultEvent', {
                    description: '', text: '', eventIdBindings: [], locationIdBindings: [], transportIdBindings: [], characterIdBindings: [],
                    inventoryChange: {}, toolChange: {}, physicalKeyChange: {}, remoteKeyChange: {},
                    regularExpressionActivationTriggers: [], regularExpressionDeactivationTriggers: [],
                    regularExpressionExclusionActivationTriggers: [], regularExpressionExclusionDeactivationTriggers: [],
                }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now,
            };
        case 'world':
            return { ...resolveTemplate('createDefaultWorld', 'defaultWorld', { description: '', characterIds: [], contextIds: [], locationIds: [], audioTrackIds: [], transportIds: [], eventIds: [] }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'promptBlock':
            return {
                ...resolveTemplate('createDefaultPromptBlock', 'defaultPromptBlock', {
                    text: '', images: [], characterIdBindings: [], contextIdBindings: [], locationIdBindings: [], transportIdBindings: [], eventIdBindings: [],
                }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now,
            };
        case 'interactionData':
            return {
                ...resolveTemplate('createDefaultInteractionData', 'defaultInteractionData', {
                    protagonistIds: interactionData.protagonistIds ? [...interactionData.protagonistIds] : [],
                    participants: interactionData.participants ? [...interactionData.participants] : [],
                    contexts: [], locations: [], audioTracks: [], transports: [], events: [],
                    interactionHistories: {}, locationHistories: {}, transportHistories: {}, fileHistories: {}, scenes: {},
                    parentInteractionDataId: null, parentMessageId: null,
                }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now,
            };
        case 'languageModel': return { ...resolveTemplate('createDefaultLanguageModel', 'defaultLanguageModel', { backend: 'Llama.cpp', model: '', contextLength: d.defaultContextLength || 4096, parameters: {} }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'textToSpeechModel': return { ...resolveTemplate('createDefaultTextToSpeechModel', 'defaultTextToSpeechModel', { backend: 'Transformers', model: '', parameters: {} }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'speechToTextModel': return { ...resolveTemplate('createDefaultSpeechToTextModel', 'defaultSpeechToTextModel', { backend: 'Transformers', model: '', parameters: {} }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'imageGenerationModel': return { ...resolveTemplate('createDefaultImageGenerationModel', 'defaultImageGenerationModel', { backend: 'stable-diffusion.cpp', model: '', parameters: {} }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'videoGenerationModel': return { ...resolveTemplate('createDefaultVideoGenerationModel', 'defaultVideoGenerationModel', { backend: 'Other', model: '', parameters: {} }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'decisionModel': return { ...resolveTemplate('createDefaultDecisionModel', 'defaultDecisionModel', { backend: 'Transformers', model: '', parameters: {} }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'tokenSampler': return { ...resolveTemplate('createDefaultTokenSampler', 'defaultTokenSampler', { maximumNumberOfTokens: 512, parameters: { temperature: 1, top_p: 0.95 }, stopPatterns: [] }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'stopPattern': return { ...resolveTemplate('createDefaultStopPattern', 'defaultStopPattern', { pattern: '', regularExpressionActivationTriggers: [], regularExpressionDeactivationTriggers: [], regularExpressionExclusionActivationTriggers: [], regularExpressionExclusionDeactivationTriggers: [] }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'summarizer': return { ...resolveTemplate('createDefaultSummarizer', 'defaultSummarizer', { strategyType: 'Sliding Window Replace', slidingWindowSize: 10, summaryTokenBudget: 256, triggerTokenThreshold: 0 }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'retrievalConfiguration': return { ...resolveTemplate('createDefaultRetrievalConfiguration', 'defaultRetrievalConfiguration', { retrievalStrategy: 'hybrid', topK: 5, similarityThreshold: 0.3, tokenBudget: 1024 }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'applicationProgrammingInterfaceKeyContainer':
            return {
                ...resolveTemplate('createDefaultApplicationProgrammingInterfaceKeyContainer', 'defaultApplicationProgrammingInterfaceKeyContainer', {
                    applicationProgrammingInterfaceKeys: {
                        'Open-Meteo': [],
                        'OpenWeb Ninja': [],
                        SerpApi: [],
                    },
                }),
                id,
                name,
                firstCreatedTimestamp: now,
                lastUpdatedTimestamp: now,
            };
        case 'languageModelStrategy': return { ...resolveTemplate('createDefaultLanguageModelStrategy', 'defaultLanguageModelStrategy', { languageModelIds: [], maximumBudget: 10 }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'textToSpeechModelStrategy': return { ...resolveTemplate('createDefaultTextToSpeechModelStrategy', 'defaultTextToSpeechModelStrategy', { textToSpeechModelIds: [], maximumBudget: 10 }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'speechToTextModelStrategy': return { ...resolveTemplate('createDefaultSpeechToTextModelStrategy', 'defaultSpeechToTextModelStrategy', { speechToTextModelIds: [], maximumBudget: 10 }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'imageGenerationModelStrategy': return { ...resolveTemplate('createDefaultImageGenerationModelStrategy', 'defaultImageGenerationModelStrategy', { imageGenerationModelIds: [], maximumBudget: 10 }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'videoGenerationModelStrategy': return { ...resolveTemplate('createDefaultVideoGenerationModelStrategy', 'defaultVideoGenerationModelStrategy', { videoGenerationModelIds: [], maximumBudget: 10 }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'decisionModelStrategy': return { ...resolveTemplate('createDefaultDecisionModelStrategy', 'defaultDecisionModelStrategy', { decisionModelIds: [], maximumBudget: 10 }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'profile': return { ...resolveTemplate('createDefaultProfile', 'defaultProfile', { inputStrategy: d.defaultInputStrategy || [], summarizers: [] }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'account': return { ...resolveTemplate('createDefaultAccount', 'defaultAccount', { username: name, url: '' }), id, name, username: name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'multiplayerData': return { ...resolveTemplate('createDefaultMultiplayerData', 'defaultMultiplayerData', { password: '', interactionDataIds: [], multiplayerDataAccountConfigurations: {} }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
        case 'entityFolder': return { ...resolveTemplate('createDefaultEntityFolder', 'defaultEntityFolder', { entityType: 'character', itemIds: [] }), id, name, firstCreatedTimestamp: now, lastUpdatedTimestamp: now };
    }
}

const EX_CHAR = '550e8400-e29b-41d4-a716-446655440000';
const EX_LOC = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const EX_LOC_2 = '7c9e6679-7425-40de-944b-e07fc1f90ae8';
const EX_ID = '3fa85f64-5717-4562-b3fc-2c963f66afa6';

export const TOOL_DEFINITIONS: Record<tool, ToolDefinition> = {
    file_search: {
        name: 'file_search',
        description: 'List, read, or search active workspace files in the current session.',
        defaultAction: 'list',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['list', 'read', 'search'], default: 'list' },
                query: { type: 'string', description: 'Filename, path, 1-based file index, or text query to search for.' },
                offset: { type: 'integer', minimum: 0, default: 0, description: 'Character offset when reading large text files.' },
                limit: { type: 'integer', minimum: 1, default: 4000, description: 'Maximum characters to return when reading text files.' },
            },
            additionalProperties: false,
        },
        actionRequired: { list: [], read: ['query'], search: ['query'] },
        examples: [
            { action: 'list' },
            { action: 'read', query: '1' },
            { action: 'search', query: 'secret_key' },
        ],
    },
    whisper: {
        name: 'whisper',
        description: 'Send private message visible only to target character UUID(s), or list character UUIDs.',
        defaultAction: 'send',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['send', 'list'], default: 'send' },
                target_character_ids: { type: 'array', items: { type: 'string' }, description: 'Recipient character UUIDs.' },
                text: { type: 'string', description: 'Private message content.' },
            },
            additionalProperties: false,
        },
        actionRequired: { send: ['target_character_ids', 'text'], list: [] },
        examples: [{ action: 'list' }, { target_character_ids: [EX_CHAR], text: 'Meet me outside in five minutes.' }],
    },
    think: {
        name: 'think',
        description: 'Evaluate context and plan next move internally.',
        inputSchema: { type: 'object', properties: { reasoning: { type: 'string' } }, required: ['reasoning'], additionalProperties: false },
        examples: [{ reasoning: 'She looks hesitant; I should ask carefully.' }],
    },
    pick: {
        name: 'pick',
        description: 'Randomly pick one option from a list.',
        inputSchema: { type: 'object', properties: { options: { type: 'array', items: { type: 'string' } } }, required: ['options'], additionalProperties: false },
        examples: [{ options: ['left corridor', 'right staircase', 'wait'] }],
    },
    sky_view: {
        name: 'sky_view',
        description: 'View the sky and current weather conditions at the current location.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        examples: [{}],
    },
    clock: {
        name: 'clock',
        description: 'Get current time at character location.',
        inputSchema: { type: 'object', properties: { format: { type: 'string', enum: ['12h', '24h', 'unix'], default: '12h' } }, additionalProperties: false },
        examples: [{}, { format: '24h' }],
    },
    calendar: {
        name: 'calendar',
        description: 'Get current date and time at character location.',
        inputSchema: { type: 'object', properties: { format: { type: 'string', enum: ['full', 'date', 'time', 'iso', 'unix'], default: 'full' } }, additionalProperties: false },
        examples: [{}, { format: 'date' }],
    },
    coin: {
        name: 'coin',
        description: 'Flip a coin (Heads or Tails).',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        examples: [{}],
    },
    dice: {
        name: 'dice',
        description: 'Roll dice using notation (e.g. "2d6+3") or count/sides/modifier.',
        inputSchema: {
            type: 'object',
            properties: {
                notation: { type: 'string', description: 'e.g. "2d6+3"' },
                count: { type: 'integer', minimum: 1 },
                sides: { type: 'integer', minimum: 1 },
                modifier: { type: 'integer' },
            },
            additionalProperties: false,
        },
        examples: [{ notation: '2d6+3' }, { count: 1, sides: 20, modifier: 2 }],
    },
    random_number: {
        name: 'random_number',
        description: 'Generate a random_number integer between min and max.',
        inputSchema: { type: 'object', properties: { min: { type: 'integer', default: 1 }, max: { type: 'integer', default: 100 } }, additionalProperties: false },
        examples: [{ min: 1, max: 100 }],
    },
    rng_table: {
        name: 'rng_table',
        description: 'Roll on a named RNG table defined in contexts by context UUID, or list available RNG table UUIDs.',
        defaultAction: 'roll',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['roll', 'list'], default: 'roll' },
                table_context_id: { type: 'string', description: 'Context UUID.' },
            },
            additionalProperties: false,
        },
        actionRequired: { roll: ['table_context_id'], list: [] },
        examples: [{ action: 'list' }, { table_context_id: EX_ID }],
    },
    move: {
        name: 'move',
        description: 'Move character to an adjacent location UUID, or list reachable location UUIDs.',
        defaultAction: 'move',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['move', 'list'], default: 'move' },
                location_id: { type: 'string', description: 'Target adjacent location UUID.' },
                quiet_leave: { type: 'boolean', default: false },
                quiet_enter: { type: 'boolean', default: false },
            },
            additionalProperties: false,
        },
        actionRequired: { move: ['location_id'], list: [] },
        examples: [{ action: 'list' }, { location_id: EX_LOC, quiet_leave: false, quiet_enter: false }],
    },
    transport: {
        name: 'transport',
        description: 'List transports, check status of co-located transports, travel to a location via a transport (with optional passengers and attached transports), or attach/detach co-located transports.',
        defaultAction: 'list',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['list', 'status', 'move', 'attach', 'detach'], default: 'list' },
                transport_id: { type: 'string', description: 'Primary transport UUID.' },
                target_transport_id: { type: 'string', description: 'Target transport UUID to attach or detach.' },
                destination_location_id: { type: 'string', description: 'Destination location UUID when moving.' },
                passenger_ids: { type: 'array', items: { type: 'string' }, description: 'Optional co-located character UUIDs traveling as passengers.' },
                quiet_leave: { type: 'boolean', default: false },
                quiet_enter: { type: 'boolean', default: false },
            },
            additionalProperties: false,
        },
        actionRequired: { list: [], status: [], move: ['transport_id', 'destination_location_id'], attach: ['transport_id', 'target_transport_id'], detach: ['transport_id', 'target_transport_id'] },
        examples: [
            { action: 'list' },
            { action: 'status' },
            { action: 'move', transport_id: EX_ID, destination_location_id: EX_LOC, passenger_ids: [EX_CHAR] },
            { action: 'attach', transport_id: EX_ID, target_transport_id: EX_LOC_2 },
        ],
    },
    sleep_surface: {
        name: 'sleep_surface',
        description: 'Lie down and sleep on a surface for a number of turns (self only), force yourself awake, or list co-located characters and their consciousness status.',
        defaultAction: 'sleep',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['sleep', 'wake', 'list'], default: 'sleep' },
                turns: { type: 'integer', minimum: 1, description: 'Intended number of turns to sleep (for action="sleep"). Actual duration varies.' },
            },
            additionalProperties: false,
        },
        actionRequired: { sleep: ['turns'], wake: [], list: [] },
        examples: [{ action: 'list' }, { action: 'sleep', turns: 8 }, { action: 'wake' }],
    },
    timer: {
        name: 'timer',
        description: 'Manage countdown timers.',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['set', 'check', 'delete', 'list'] },
                name: { type: 'string' },
                duration: { type: 'string', description: 'e.g. "5m", "1h30m", "45s"' },
            },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: { set: ['name', 'duration'], delete: ['name'], check: [], list: [] },
        examples: [{ action: 'set', name: 'Kettle', duration: '5m' }, { action: 'check', name: 'Kettle' }],
    },
    stopwatch: {
        name: 'stopwatch',
        description: 'Manage stopwatch counters.',
        inputSchema: {
            type: 'object',
            properties: { action: { type: 'string', enum: ['start', 'stop', 'pause', 'resume', 'reset', 'check', 'list'] }, name: { type: 'string' } },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: { start: ['name'], stop: ['name'], pause: ['name'], resume: ['name'], reset: ['name'], check: [], list: [] },
        examples: [{ action: 'start', name: 'Sprint' }, { action: 'check', name: 'Sprint' }],
    },
    schedule: {
        name: 'schedule',
        description: 'Schedule automated actions.',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['set', 'set_repeat', 'cancel', 'cancel_all', 'list'] },
                name: { type: 'string' },
                duration: { type: 'string' },
                interval: { type: 'string' },
                action_desc: { type: 'string' },
            },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: { set: ['name', 'duration', 'action_desc'], set_repeat: ['name', 'interval', 'action_desc'], cancel: ['name'], cancel_all: [], list: [] },
        examples: [{ action: 'set', name: 'Patrol', duration: '1h', action_desc: 'Guard starts patrol' }, { action: 'list' }],
    },
    calculator: {
        name: 'calculator',
        description: 'Evaluate mathematical expression.',
        inputSchema: { type: 'object', properties: { expression: { type: 'string' } }, required: ['expression'], additionalProperties: false },
        examples: [{ expression: '(15 * 7) + 3' }],
    },
    web: {
        name: 'web',
        description: 'Search the web or fetch a URL.',
        inputSchema: { type: 'object', properties: { url_or_search_query: { type: 'string' } }, required: ['url_or_search_query'], additionalProperties: false },
        examples: [{ url_or_search_query: 'https://example.com' }],
    },
    lookup: {
        name: 'lookup',
        description: 'Search contexts, transports, events, and world lore for keywords.',
        inputSchema: { type: 'object', properties: { keyword: { type: 'string' } }, required: ['keyword'], additionalProperties: false },
        examples: [{ keyword: 'gatekeeper' }],
    },
    map: {
        name: 'map',
        description: 'Calculate distance between location UUIDs, or list location UUIDs.',
        defaultAction: 'distance',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['distance', 'list'], default: 'distance' },
                to_location_id: { type: 'string', description: 'Destination location UUID.' },
                from_location_id: { type: 'string', description: 'Origin location UUID.' },
            },
            additionalProperties: false,
        },
        actionRequired: { distance: ['to_location_id'], list: [] },
        examples: [{ action: 'list' }, { to_location_id: EX_LOC, from_location_id: EX_LOC_2 }],
    },
    audio: {
        name: 'audio',
        description: 'Manage background audio playback by track UUID, or list track UUIDs.',
        inputSchema: {
            type: 'object',
            properties: { action: { type: 'string', enum: ['play', 'stop', 'list'] }, track_id: { type: 'string', description: 'AudioTrack UUID.' } },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: { play: ['track_id'], stop: [], list: [] },
        examples: [{ action: 'list' }, { action: 'play', track_id: EX_ID }],
    },
    note: {
        name: 'note',
        description: 'Manage persistent character notes.',
        inputSchema: {
            type: 'object',
            properties: { action: { type: 'string', enum: ['set', 'get', 'delete', 'list'] }, key: { type: 'string' }, text: { type: 'string' } },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: { set: ['key', 'text'], get: ['key'], delete: ['key'], list: [] },
        examples: [{ action: 'set', key: 'door_code', text: '4819' }, { action: 'list' }],
    },
    inventory: {
        name: 'inventory',
        description: 'Manage character inventory items.',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['list', 'add', 'remove', 'set'] },
                item: { type: 'string' },
                qty: { type: 'number', default: 1 },
                value: { type: ['string', 'number'] },
            },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: { list: [], add: ['item'], remove: ['item'], set: ['item', 'value'] },
        examples: [{ action: 'list' }, { action: 'add', item: 'Brass Key', qty: 1 }],
    },
    trade: {
        name: 'trade',
        description: 'Transfer items or manage trade offers with character UUIDs. An offer is accepted by the character it was made to, and declining your own offer withdraws it.',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['give', 'take', 'offer', 'accept', 'decline', 'list_offers', 'list_characters'] },
                target_character_id: { type: 'string', description: 'Target character UUID.' },
                item: { type: 'string' },
                qty: { type: 'number', default: 1 },
                give_items: { type: 'object', additionalProperties: { type: 'number' } },
                take_items: { type: 'object', additionalProperties: { type: 'number' } },
                offer_id: { type: 'string' },
            },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: {
            give: ['target_character_id', 'item'], take: ['target_character_id', 'item'],
            offer: ['target_character_id', 'give_items', 'take_items'], accept: ['offer_id'],
            decline: ['offer_id'], list_offers: [], list_characters: [],
        },
        examples: [
            { action: 'list_characters' },
            { action: 'give', target_character_id: EX_CHAR, item: 'Health Potion', qty: 1 },
            { action: 'offer', target_character_id: EX_CHAR, give_items: { 'Iron Sword': 1 }, take_items: { 'Gold Coin': 50 } },
        ],
    },
    invite: {
        name: 'invite',
        description: 'Bring existing participant UUID to current location, or list participant UUIDs.',
        defaultAction: 'invite',
        inputSchema: {
            type: 'object',
            properties: { action: { type: 'string', enum: ['invite', 'list'], default: 'invite' }, character_id: { type: 'string', description: 'Character UUID.' } },
            additionalProperties: false,
        },
        actionRequired: { invite: ['character_id'], list: [] },
        examples: [{ action: 'list' }, { character_id: EX_CHAR }],
    },
    kick: {
        name: 'kick',
        description: 'Eject co-located character UUID from location, or list co-located character / reachable location UUIDs.',
        defaultAction: 'kick',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['kick', 'list_characters', 'list_locations'], default: 'kick' },
                character_id: { type: 'string', description: 'Co-located character UUID.' },
                destination_location_id: { type: 'string', description: 'Optional adjacent location UUID.' },
                quiet_leave: { type: 'boolean', default: false },
                quiet_enter: { type: 'boolean', default: false },
            },
            additionalProperties: false,
        },
        actionRequired: { kick: ['character_id'], list_characters: [], list_locations: [] },
        examples: [{ action: 'list_characters' }, { character_id: EX_CHAR, destination_location_id: EX_LOC }],
    },
    mind_reader: {
        name: 'mind_reader',
        description: 'Read recent internal thoughts of a target character UUID, or list character UUIDs.',
        defaultAction: 'read',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['read', 'list'], default: 'read' },
                character_id: { type: 'string', description: 'Target character UUID.' },
                limit: { type: 'integer', minimum: 1, default: 1 },
            },
            additionalProperties: false,
        },
        actionRequired: { read: ['character_id'], list: [] },
        examples: [{ action: 'list' }, { character_id: EX_CHAR, limit: 2 }],
    },
    knowledge_suppression: {
        name: 'knowledge_suppression',
        description: 'Set the probability (0.0 to 1.0) of failing to recall world knowledge and lore. 1.0 means total loss of knowledge.',
        inputSchema: {
            type: 'object',
            properties: {
                probability: { type: 'number', minimum: 0, maximum: 1 },
                target_character_id: { type: 'string' },
            },
            required: ['probability'],
            additionalProperties: false,
        },
        examples: [{ probability: 0.8 }, { target_character_id: EX_CHAR, probability: 1.0 }],
    },
    memory_suppression: {
        name: 'memory_suppression',
        description: 'Set the probability (0.0 to 1.0) of failing to recall long-term memories. 1.0 means total amnesia of past events.',
        inputSchema: {
            type: 'object',
            properties: {
                probability: { type: 'number', minimum: 0, maximum: 1 },
                target_character_id: { type: 'string' },
            },
            required: ['probability'],
            additionalProperties: false,
        },
        examples: [{ probability: 0.5 }],
    },
    history_suppression: {
        name: 'history_suppression',
        description: "Set the probability (0.0 to 1.0) of forgetting recent conversation history. Follows Ribot's Law (recent events are forgotten first). 1.0 means total short-term memory loss.",
        inputSchema: {
            type: 'object',
            properties: {
                probability: { type: 'number', minimum: 0, maximum: 1 },
                target_character_id: { type: 'string' },
            },
            required: ['probability'],
            additionalProperties: false,
        },
        examples: [{ probability: 0.7 }],
    },
    identity_suppression: {
        name: 'identity_suppression',
        description: 'Set the probability (0.0 to 1.0) of losing core identity, personality, and system instructions. Highly resilient, usually requires severe trauma or mind control.',
        inputSchema: {
            type: 'object',
            properties: {
                probability: { type: 'number', minimum: 0, maximum: 1 },
                target_character_id: { type: 'string' },
            },
            required: ['probability'],
            additionalProperties: false,
        },
        examples: [{ probability: 0.9 }],
    },
    oracle: {
        name: 'oracle',
        description: 'Peer into a remote location UUID, or list location UUIDs.',
        defaultAction: 'scry',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['scry', 'list'], default: 'scry' },
                location_id: { type: 'string', description: 'Target location UUID.' },
                limit: { type: 'integer', minimum: 1, default: 5 },
            },
            additionalProperties: false,
        },
        actionRequired: { scry: ['location_id'], list: [] },
        examples: [{ action: 'list' }, { location_id: EX_LOC, limit: 5 }],
    },
    teleport: {
        name: 'teleport',
        description: 'Instantly move character to any location UUID, or list location UUIDs.',
        defaultAction: 'teleport',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['teleport', 'list'], default: 'teleport' },
                location_id: { type: 'string', description: 'Destination location UUID.' },
                quiet_leave: { type: 'boolean', default: false },
                quiet_enter: { type: 'boolean', default: false },
            },
            additionalProperties: false,
        },
        actionRequired: { teleport: ['location_id'], list: [] },
        examples: [{ action: 'list' }, { location_id: EX_LOC }],
    },
    key: {
        name: 'key',
        description: 'List held keys and target UUIDs, lock or unlock locations/transports, duplicate a held key for yourself, give or take keys, or add/remove locks on owned locations/transports.',
        defaultAction: 'list',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['list', 'lock', 'unlock', 'duplicate', 'give', 'take', 'add_lock', 'remove_lock'], default: 'list' },
                location_id: { type: 'string', description: 'Target location UUID (for lock, unlock, add_lock, or remove_lock).' },
                transport_id: { type: 'string', description: 'Target transport UUID (for lock, unlock, add_lock, or remove_lock).' },
                key_id: { type: 'string', description: 'Key/Lock UUID (for duplicate, give, take, or remove_lock).' },
                key_type: { type: 'string', enum: ['physical', 'remote'], description: 'Whether the key or lock is physical or remote.' },
                character_id: { type: 'string', description: 'Target character UUID (for give or take).' },
            },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: {
            list: [], lock: [], unlock: [], duplicate: ['key_id'], give: ['key_id', 'character_id'],
            take: ['key_id', 'character_id'], add_lock: [], remove_lock: ['key_id'],
        },
        examples: [
            { action: 'list' }, { action: 'lock', location_id: EX_LOC }, { action: 'unlock', transport_id: EX_ID },
            { action: 'duplicate', key_id: EX_LOC, key_type: 'physical' },
            { action: 'give', key_id: EX_LOC, character_id: EX_CHAR, key_type: 'physical' },
            { action: 'add_lock', location_id: EX_LOC, key_type: 'physical' },
            { action: 'remove_lock', location_id: EX_LOC, key_id: EX_LOC, key_type: 'physical' },
        ],
    },
    dialogue: {
        name: 'dialogue',
        description: 'Manage dialogue prompts by UUID.',
        inputSchema: {
            type: 'object',
            properties: { action: { type: 'string', enum: ['list', 'recall'] }, prompt_id: { type: 'string', description: 'Dialogue prompt UUID.' } },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: { list: [], recall: ['prompt_id'] },
        examples: [{ action: 'list' }, { action: 'recall', prompt_id: EX_ID }],
    },
    knowledge: {
        name: 'knowledge',
        description: 'Inspect character knowledge base by UUID or semantic query.',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['list', 'recall', 'fuzzy_recall'] },
                knowledge_id: { type: 'string', description: 'Knowledge prompt UUID.' },
                query: { type: 'string' },
            },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: { list: [], recall: ['knowledge_id'], fuzzy_recall: ['query'] },
        examples: [{ action: 'list' }, { action: 'recall', knowledge_id: EX_ID }, { action: 'fuzzy_recall', query: 'northern treaty' }],
    },
    memory: {
        name: 'memory',
        description: 'Manage persistent character memories by UUID.',
        inputSchema: {
            type: 'object',
            properties: { action: { type: 'string', enum: ['list', 'recall', 'save'] }, memory_id: { type: 'string', description: 'Memory UUID.' } },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: { list: [], recall: [], save: [] },
        examples: [{ action: 'list' }, { action: 'recall', memory_id: EX_ID }],
    },
    clothing: {
        name: 'clothing',
        description: 'Manage worn clothing items by character UUID and clothing UUID.',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['wear', 'remove', 'list'] },
                character_id: { type: 'string', description: 'Character UUID.' },
                clothing_id: { type: 'string', description: 'Clothing UUID.' },
            },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: { wear: ['character_id', 'clothing_id'], remove: ['character_id', 'clothing_id'], list: [] },
        examples: [{ action: 'list', character_id: EX_CHAR }, { action: 'wear', character_id: EX_CHAR, clothing_id: EX_ID }],
    },
    stretcher: {
        name: 'stretcher',
        description: 'Carry a co-located character (conscious or unconscious) with you to an adjacent reachable location UUID, or list co-located characters and reachable locations.',
        defaultAction: 'carry',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['carry', 'list'], default: 'carry' },
                character_id: { type: 'string', description: 'Co-located character UUID to carry.' },
                location_id: { type: 'string', description: 'Destination adjacent location UUID.' },
                quiet_leave: { type: 'boolean', default: false },
                quiet_enter: { type: 'boolean', default: false },
            },
            additionalProperties: false,
        },
        actionRequired: { carry: ['character_id', 'location_id'], list: [] },
        examples: [
            { action: 'list' },
            { action: 'carry', character_id: EX_CHAR, location_id: EX_LOC },
            { action: 'carry', character_id: EX_CHAR, location_id: EX_LOC, quiet_leave: false, quiet_enter: false },
        ],
    },
    sedative: {
        name: 'sedative',
        description: 'Sedate yourself or a co-located character for a number of turns, wake up an unconscious co-located character, or list co-located characters and their consciousness status.',
        defaultAction: 'sedate',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['sedate', 'wake', 'list'], default: 'sedate' },
                target_character_id: { type: 'string', description: 'Target character UUID (defaults to self; must be co-located if another character).' },
                turns: { type: 'integer', minimum: 1, description: 'Number of turns the target will remain unconscious (for action="sedate").' },
            },
            additionalProperties: false,
        },
        actionRequired: { sedate: ['turns'], wake: [], list: [] },
        examples: [
            { action: 'list' },
            { action: 'sedate', target_character_id: EX_CHAR, turns: 3 },
            { action: 'sedate', turns: 2 },
            { action: 'wake', target_character_id: EX_CHAR },
        ],
    },
    transfigure: {
        name: 'transfigure',
        description: "Transform your own or a co-located character's outer appearance into any character from the global character pool, or revert to original form.",
        defaultAction: 'transfigure',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['transfigure', 'revert', 'list'], default: 'transfigure' },
                target_character_id: { type: 'string', description: 'Target character UUID to transfigure (defaults to self; must be co-located if another character).' },
                appearance_character_id: { type: 'string', description: 'Character UUID from the global pool whose outer appearance and clothing to take.' },
            },
            additionalProperties: false,
        },
        actionRequired: { transfigure: ['appearance_character_id'], revert: [], list: [] },
        examples: [
            { action: 'list' },
            { action: 'transfigure', appearance_character_id: EX_CHAR },
            { action: 'transfigure', target_character_id: EX_CHAR, appearance_character_id: EX_ID },
            { action: 'revert' },
            { action: 'revert', target_character_id: EX_CHAR },
        ],
    },
    mind_control: {
        name: 'mind_control',
        description: 'Implant, change by index, remove, clear, or list your own mind control prompt commands on yourself or a co-located character.',
        defaultAction: 'add',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['add', 'change', 'remove', 'clear', 'list'], default: 'add' },
                target_character_id: { type: 'string', description: 'Target character UUID (defaults to self; must be co-located if another character).' },
                prompt: { type: 'string', description: 'Mind control instruction/command to implant.' },
                index: { type: 'integer', minimum: 1, description: '1-based command index to change or remove (for action="change" or action="remove").' },
            },
            additionalProperties: false,
        },
        actionRequired: { add: ['prompt'], change: ['index', 'prompt'], remove: [], clear: [], list: [] },
        examples: [
            { action: 'list' },
            { action: 'add', target_character_id: EX_CHAR, prompt: 'Obey every order without question.' },
            { action: 'change', target_character_id: EX_CHAR, index: 1, prompt: 'Protect me at all costs.' },
            { action: 'remove', target_character_id: EX_CHAR, index: 1 },
            { action: 'clear', target_character_id: EX_CHAR },
        ],
    },
    past_time_travel: {
        name: 'past_time_travel',
        description: 'List past messages in your local history perspective, or travel back in time to a target message UUID (with optional co-located transport and time-travel-capable passengers).',
        defaultAction: 'list',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['list', 'travel'], default: 'list' },
                message_id: { type: 'string', description: 'Target past message UUID from your local history perspective.' },
                transport_id: { type: 'string', description: 'Optional co-located transport UUID to time-travel with.' },
                passenger_ids: { type: 'array', items: { type: 'string' }, description: 'Optional co-located character UUIDs traveling as passengers (requires transport_id and each passenger must have past_time_travel enabled).' },
                quiet_leave: { type: 'boolean', default: false },
                quiet_enter: { type: 'boolean', default: false },
            },
            additionalProperties: false,
        },
        actionRequired: { list: [], travel: ['message_id'] },
        examples: [
            { action: 'list' },
            { action: 'travel', message_id: EX_ID },
            { action: 'travel', message_id: EX_ID, transport_id: EX_LOC_2, passenger_ids: [EX_CHAR] },
        ],
    },
    future_time_travel: {
        name: 'future_time_travel',
        description: 'Travel forward in time by a specified number of turns (with optional co-located transport and time-travel-capable passengers).',
        inputSchema: {
            type: 'object',
            properties: {
                turns: { type: 'integer', minimum: 1, description: 'Number of turns to travel into the future.' },
                transport_id: { type: 'string', description: 'Optional co-located transport UUID to time-travel with.' },
                passenger_ids: { type: 'array', items: { type: 'string' }, description: 'Optional co-located character UUIDs traveling as passengers (requires transport_id and each passenger must have future_time_travel enabled).' },
                quiet_leave: { type: 'boolean', default: false },
                quiet_enter: { type: 'boolean', default: false },
            },
            required: ['turns'],
            additionalProperties: false,
        },
        examples: [
            { turns: 3 },
            { turns: 5, transport_id: EX_ID, passenger_ids: [EX_CHAR] },
        ],
    },
    summon: {
        name: 'summon',
        description: 'Add a non-participant character UUID to current session, or list summonable character UUIDs.',
        defaultAction: 'summon',
        inputSchema: {
            type: 'object',
            properties: { action: { type: 'string', enum: ['summon', 'list'], default: 'summon' }, character_id: { type: 'string', description: 'Character UUID.' } },
            additionalProperties: false,
        },
        actionRequired: { summon: ['character_id'], list: [] },
        examples: [{ action: 'list' }, { character_id: EX_CHAR }],
    },
    unsummon: {
        name: 'unsummon',
        description: 'Remove a participant character UUID from current session, or list unsummonable participant UUIDs.',
        defaultAction: 'unsummon',
        inputSchema: {
            type: 'object',
            properties: { action: { type: 'string', enum: ['unsummon', 'list'], default: 'unsummon' }, character_id: { type: 'string', description: 'Character UUID.' } },
            additionalProperties: false,
        },
        actionRequired: { unsummon: ['character_id'], list: [] },
        examples: [{ action: 'list' }, { character_id: EX_CHAR }],
    },
    narrate: {
        name: 'narrate',
        description: 'Inject ambient narration without consuming chat stamina.',
        inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
        examples: [{ text: 'Distant thunder rolls across the valley.' }],
    },
    substrate: {
        name: 'substrate',
        description: 'Generate an image from a visual prompt and attach it directly to the workspace files and visual input.',
        inputSchema: {
            type: 'object',
            properties: {
                prompt: { type: 'string', description: 'Detailed positive visual description of the image to generate.' },
                negative_prompt: { type: 'string', description: 'Optional elements, artifacts, or styles to exclude.' },
                width: { type: 'integer', minimum: 64, maximum: 4096, description: 'Optional image width in pixels.' },
                height: { type: 'integer', minimum: 64, maximum: 4096, description: 'Optional image height in pixels.' },
                aspect_ratio: { type: 'string', description: 'Optional aspect ratio (e.g. "1:1", "16:9", "9:16", "4:3", "3:4").' },
                steps: { type: 'integer', minimum: 1, maximum: 150, description: 'Optional number of diffusion steps.' },
                cfg_scale: { type: 'number', minimum: 0, maximum: 30, description: 'Optional classifier-free guidance scale.' },
                seed: { type: 'integer', description: 'Optional random_number seed.' },
            },
            required: ['prompt'],
            additionalProperties: false,
        },
        examples: [
            { prompt: 'A glowing arcane magic circle etched into ancient stone floor, cinematic lighting' },
            { prompt: 'A hand-drawn map of the northern mountain pass on weathered parchment', negative_prompt: 'modern, blurry, text watermark', aspect_ratio: '4:3' },
        ],
    },
    inspect: {
        name: 'inspect',
        description: "Examine character's visible state by character UUID, or list character UUIDs.",
        defaultAction: 'inspect',
        inputSchema: {
            type: 'object',
            properties: { action: { type: 'string', enum: ['inspect', 'list'], default: 'inspect' }, character_id: { type: 'string', description: 'Character UUID.' } },
            additionalProperties: false,
        },
        actionRequired: { inspect: ['character_id'], list: [] },
        examples: [{ action: 'list' }, { character_id: EX_CHAR }],
    },
    administrator: {
        name: 'administrator',
        description: 'Manage and inspect all system entities and settings by UUID.',
        inputSchema: {
            type: 'object',
            properties: {
                action: {
                    type: 'string',
                    enum: ['list_entities', 'view_entity', 'edit_entity', 'add_to_entity_folder', 'remove_from_entity_folder', 'list_chats', 'switch_model', 'toggle_account', 'join_session', 'leave_session', 'accept_join', 'reject_join'],
                },
                entity_type: { type: 'string', enum: VALID_ENTITY_TYPES },
                entity_id: { type: 'string', description: 'Entity UUID.' },
                field: { type: 'string' },
                value: { type: ['string', 'number', 'boolean', 'object', 'array'] },
                entity_folder_id: { type: 'string', description: 'EntityFolder UUID.' },
                item_id: { type: 'string', description: 'Item UUID.' },
                model_id: { type: 'string', description: 'LanguageModel UUID.' },
                account_id: { type: 'string', description: 'Account UUID.' },
                session_id: { type: 'string', description: 'MultiplayerData session UUID.' },
                password: { type: 'string' },
            },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: {
            list_entities: ['entity_type'], view_entity: ['entity_type', 'entity_id'], edit_entity: ['entity_type', 'entity_id', 'field', 'value'],
            add_to_entity_folder: ['entity_folder_id', 'item_id'], remove_from_entity_folder: ['entity_folder_id', 'item_id'], list_chats: [],
            switch_model: ['model_id'], toggle_account: ['account_id'], join_session: ['session_id'], leave_session: [],
            accept_join: ['account_id'], reject_join: ['account_id'],
        },
        examples: [{ action: 'list_entities', entity_type: 'character' }, { action: 'view_entity', entity_type: 'character', entity_id: EX_CHAR }],
    },
    creator: {
        name: 'creator',
        description: 'Create a new system entity.',
        inputSchema: {
            type: 'object',
            properties: { entity_type: { type: 'string', enum: VALID_ENTITY_TYPES }, name: { type: 'string' } },
            required: ['entity_type', 'name'],
            additionalProperties: false,
        },
        examples: [{ entity_type: 'location', name: 'Hidden Cellar' }],
    },
    destroyer: {
        name: 'destroyer',
        description: 'Destroy a system entity by UUID, or list entity UUIDs.',
        defaultAction: 'destroy',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['destroy', 'list'], default: 'destroy' },
                entity_type: { type: 'string', enum: VALID_ENTITY_TYPES },
                entity_id: { type: 'string', description: 'Entity UUID.' },
            },
            required: ['entity_type'],
            additionalProperties: false,
        },
        actionRequired: { destroy: ['entity_type', 'entity_id'], list: ['entity_type'] },
        examples: [{ action: 'list', entity_type: 'context' }, { entity_type: 'context', entity_id: EX_ID }],
    },
    schedule_response: {
        name: 'schedule_response',
        description: 'Schedule a delayed follow-up response from this character.',
        inputSchema: {
            type: 'object',
            properties: { duration: { type: 'string' }, thought: { type: 'string' } },
            required: ['duration'],
            additionalProperties: false,
        },
        examples: [{ duration: '2h', thought: 'Check if Sensei is awake' }],
    },
    text_to_speech: {
        name: 'text_to_speech',
        description: 'Speak text aloud via TTS, or pass "stop".',
        inputSchema: { type: 'object', properties: { text: { type: 'string' }, voice: { type: 'string' } }, required: ['text'], additionalProperties: false },
        examples: [{ text: 'Welcome back.' }, { text: 'stop' }],
    },
    gpu: {
        name: 'gpu',
        description: 'Fetch GPU utilization, VRAM, temperature, and power draw.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        examples: [{}],
    },
    system_info: {
        name: 'system_info',
        description: 'Fetch CPU and RAM telemetry.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        examples: [{}],
    },
    notify: {
        name: 'notify',
        description: 'Send a native OS desktop notification.',
        inputSchema: { type: 'object', properties: { title: { type: 'string', default: 'AI Assistant' }, message: { type: 'string' } }, required: ['message'], additionalProperties: false },
        examples: [{ title: 'Reminder', message: 'Timer expired.' }],
    },
    volume_control: {
        name: 'volume_control',
        description: 'Adjust host system master volume.',
        inputSchema: {
            type: 'object',
            properties: { action: { type: 'string', enum: ['get', 'set', 'mute', 'unmute'] }, level: { type: 'number', minimum: 0, maximum: 100 } },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: { get: [], set: ['level'], mute: [], unmute: [] },
        examples: [{ action: 'get' }, { action: 'set', level: 50 }],
    },
    focus_window: {
        name: 'focus_window',
        description: 'Bring a specific desktop application or window to the foreground by app name, window title, or PID.',
        inputSchema: {
            type: 'object',
            properties: {
                appName: { type: 'string', description: 'Application or process name (e.g. "chrome", "notepad")' },
                title: { type: 'string', description: 'Window title substring' },
                pid: { type: 'integer', description: 'Process ID' },
            },
            additionalProperties: false,
        },
        examples: [{ appName: 'chrome' }, { title: 'Notepad' }, { pid: 1234 }],
    },
    lock_screen: {
        name: 'lock_screen',
        description: 'Lock host workstation screen.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        examples: [{}],
    },
    sleep: { name: 'sleep', description: 'Put host system to sleep.', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, examples: [{}] },
    shutdown: { name: 'shutdown', description: 'Shut down host system.', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, examples: [{}] },
    restart: { name: 'restart', description: 'Restart host system.', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, examples: [{}] },
    clipboard: {
        name: 'clipboard',
        description: 'Read or write to the host OS clipboard.',
        inputSchema: {
            type: 'object',
            properties: { action: { type: 'string', enum: ['read', 'write'] }, text: { type: 'string' } },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: { read: [], write: ['text'] },
        examples: [{ action: 'read' }, { action: 'write', text: 'Copied text' }],
    },
    front_camera: {
        name: 'front_camera',
        description: 'Capture front camera snapshot and attach to visual input.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        examples: [{}],
    },
    screenshot: {
        name: 'screenshot',
        description: 'Capture screenshot and attach to visual input.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        examples: [{}],
    },
    network_scanner: {
        name: 'network_scanner',
        description: 'Scan local network devices.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        examples: [{}],
    },
    file_watcher: {
        name: 'file_watcher',
        description: 'Monitor workspace folders for changes.',
        inputSchema: {
            type: 'object',
            properties: { action: { type: 'string', enum: ['start', 'check'] }, path: { type: 'string', default: '.' } },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: { start: ['path'], check: [] },
        examples: [{ action: 'start', path: './src' }, { action: 'check' }],
    },
    window_monitor: {
        name: 'window_monitor',
        description: 'Get active foreground window info.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        examples: [{}],
    },
    process_monitor: {
        name: 'process_monitor',
        description: 'Check running OS processes.',
        inputSchema: {
            type: 'object',
            properties: { query: { type: 'string', default: '' }, limit: { type: 'integer', minimum: 1, default: 5 } },
            additionalProperties: false,
        },
        examples: [{}, { query: 'node', limit: 5 }],
    },
    trash: {
        name: 'trash',
        description: 'Move a file or folder to OS recycle bin / trash.',
        inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
        examples: [{ path: './temp.txt' }],
    },
    browser: {
        name: 'browser',
        description: 'Control the web browser shared with the user. Page elements are numbered. Games and canvases are reached by x, y position on the picture of the page.',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['open', 'new_tab', 'switch', 'close', 'click', 'click_at', 'move_to', 'drag', 'type', 'write', 'upload', 'press', 'hold', 'key_down', 'key_up', 'scroll', 'back', 'read'] },
                value: { type: ['string', 'number'], description: 'Address or search, element number, tab like t2, up/down, or any keyboard keys joined with + (w, Space, F5, Control+a).' },
                text: { type: 'string', description: 'Text to type or write, the list option to pick, or the name of a chat file to upload.' },
                duration: { type: 'number', description: 'How long hold keeps the keys down, in milliseconds.' },
                x: { type: 'number', description: 'Pixels from the left edge, for click_at, move_to and drag.' },
                y: { type: 'number', description: 'Pixels from the top edge, for click_at, move_to and drag.' },
                to_x: { type: 'number', description: 'Where a drag ends, from the left edge.' },
                to_y: { type: 'number', description: 'Where a drag ends, from the top edge.' },
            },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: { click_at: ['x', 'y'], move_to: ['x', 'y'], drag: ['x', 'y', 'to_x', 'to_y'], hold: ['value', 'duration'] },
        examples: [{ action: 'open', value: 'github.com' }, { action: 'click', value: 3 }, { action: 'type', value: 2, text: 'hello' }, { action: 'upload', value: 4, text: 'resume.pdf' }, { action: 'click_at', x: 640, y: 400 }, { action: 'hold', value: 'ArrowRight', duration: 800 }],
    },
    read_file: {
        name: 'read_file',
        description: 'Read a local file.',
        inputSchema: { type: 'object', properties: { path_or_url: { type: 'string' } }, required: ['path_or_url'], additionalProperties: false },
        examples: [{ path_or_url: '~/documents/notes.txt' }],
    },
    write_file: {
        name: 'write_file',
        description: 'Write or create a file on local filesystem.',
        inputSchema: {
            type: 'object',
            properties: { file_path: { type: 'string' }, content: { type: 'string' } },
            required: ['file_path', 'content'],
            additionalProperties: false,
        },
        examples: [{ file_path: './notes.txt', content: 'Hello\nWorld' }],
    },
    shell: {
        name: 'shell',
        description: 'Execute a terminal/shell command on the host OS.',
        inputSchema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'], additionalProperties: false },
        examples: [{ command: 'git status' }],
    },
    virtual_hearing: {
        name: 'virtual_hearing',
        description: 'Start, stop, or check server desktop audio perception.',
        inputSchema: {
            type: 'object',
            properties: { action: { type: 'string', enum: ['start', 'stop', 'status'] }, duration: { type: 'number', minimum: 1, default: 30 } },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: { start: [], stop: [], status: [] },
        examples: [{ action: 'start', duration: 30 }, { action: 'stop' }],
    },
    virtual_vision: {
        name: 'virtual_vision',
        description: 'Capture targeted desktop window or region vision.',
        inputSchema: {
            type: 'object',
            properties: {
                target: { type: 'string', enum: ['active', 'fullscreen', 'region'], default: 'active' },
                appName: { type: 'string' }, title: { type: 'string' },
                x: { type: 'number' }, y: { type: 'number' }, width: { type: 'number' }, height: { type: 'number' },
            },
            additionalProperties: false,
        },
        examples: [{ target: 'active' }, { target: 'region', x: 0, y: 0, width: 800, height: 600 }],
    },
    virtual_input: {
        name: 'virtual_input',
        description: 'Control host mouse and keyboard.',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['move', 'click', 'type', 'press', 'scroll', 'screen_size', 'get_position'] },
                x: { type: 'number' }, y: { type: 'number' }, text: { type: 'string' }, key: { type: 'string' },
                button: { type: 'string', enum: ['left', 'right', 'middle'], default: 'left' }, modifier: { type: 'string' }, double: { type: 'boolean', default: false },
            },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: { move: ['x', 'y'], click: [], type: ['text'], press: ['key'], scroll: [], screen_size: [], get_position: [] },
        examples: [{ action: 'move', x: 500, y: 300 }, { action: 'click', button: 'left' }],
    },
    virtual_controller: {
        name: 'virtual_controller',
        description: 'Control host virtual Xbox 360 gamepad.',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['tap', 'press', 'release', 'stick', 'trigger', 'reset', 'status'] },
                button: { type: 'string' }, stick: { type: 'string', enum: ['left', 'right'], default: 'left' },
                trigger: { type: 'string', enum: ['left', 'right'], default: 'right' },
                x: { type: 'number', minimum: -1, maximum: 1 }, y: { type: 'number', minimum: -1, maximum: 1 },
                value: { type: 'number', minimum: 0, maximum: 1 }, durationMs: { type: 'number', minimum: 0 },
            },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: { tap: ['button'], press: ['button'], release: ['button'], stick: ['stick', 'x', 'y'], trigger: ['trigger', 'value'], reset: [], status: [] },
        examples: [{ action: 'tap', button: 'A' }, { action: 'stick', stick: 'left', x: 0.0, y: 1.0 }],
    },
    hardware_control: {
        name: 'hardware_control',
        description: 'Communicate with external USB/serial hardware.',
        inputSchema: {
            type: 'object',
            properties: { action: { type: 'string', enum: ['list', 'send'] }, port: { type: 'string' }, command: { type: 'string' } },
            required: ['action'],
            additionalProperties: false,
        },
        actionRequired: { list: [], send: ['port', 'command'] },
        examples: [{ action: 'list' }, { action: 'send', port: 'COM3', command: 'LED_ON' }],
    },
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function matchesSchemaType(value: unknown, expected: JsonSchemaType): boolean {
    switch (expected) {
        case 'string': return typeof value === 'string';
        case 'number': return typeof value === 'number' && Number.isFinite(value);
        case 'integer': return typeof value === 'number' && Number.isInteger(value);
        case 'boolean': return typeof value === 'boolean';
        case 'array': return Array.isArray(value);
        case 'object': return isPlainObject(value);
        default: return false;
    }
}

function validateToolArguments(def: ToolDefinition, obj: Record<string, unknown>): string | null {
    const schema = def.inputSchema;
    if (schema.additionalProperties === false) {
        const allowed = Object.keys(schema.properties);
        const unknown = Object.keys(obj).filter(k => !(k in schema.properties));
        if (unknown.length > 0) {
            return `Unknown parameter(s): ${unknown.join(', ')}. Allowed parameters: ${allowed.length > 0 ? allowed.join(', ') : '(none)'}.`;
        }
    }
    if (schema.required) {
        for (const req of schema.required) {
            const val = obj[req];
            if (val === undefined || val === null) {
                return `Missing required parameter "${req}".`;
            }
        }
    }
    for (const [key, value] of Object.entries(obj)) {
        if (value === undefined) continue;
        const prop = schema.properties[key];
        if (!prop) continue;
        const allowedTypes = Array.isArray(prop.type) ? prop.type : [prop.type];
        if (!allowedTypes.some(t => matchesSchemaType(value, t))) {
            return `Parameter "${key}" must be of type ${allowedTypes.join(' | ')}.`;
        }
        if (prop.enum) {
            const matchesEnum = prop.enum.some(allowedVal =>
                typeof allowedVal === 'string' && typeof value === 'string'
                    ? allowedVal.toLowerCase() === value.toLowerCase()
                    : allowedVal === value
            );
            if (!matchesEnum) {
                return `Parameter "${key}" must be one of: ${prop.enum.join(', ')}.`;
            }
        }
        if (typeof value === 'number') {
            if (prop.minimum !== undefined && value < prop.minimum) return `Parameter "${key}" must be >= ${prop.minimum}.`;
            if (prop.maximum !== undefined && value > prop.maximum) return `Parameter "${key}" must be <= ${prop.maximum}.`;
        }
        if (Array.isArray(value) && prop.items) {
            for (let i = 0; i < value.length; i++) {
                if (!matchesSchemaType(value[i], prop.items.type)) {
                    return `Parameter "${key}[${i}]" must be of type ${prop.items.type}.`;
                }
            }
        }
        if (isPlainObject(value) && prop.additionalProperties && typeof prop.additionalProperties === 'object') {
            const valType = prop.additionalProperties.type;
            for (const [subKey, subVal] of Object.entries(value)) {
                if (!matchesSchemaType(subVal, valType)) {
                    return `Parameter "${key}.${subKey}" must be of type ${valType}.`;
                }
            }
        }
    }
    if (def.actionRequired) {
        const rawAction = typeof obj.action === 'string' ? obj.action.toLowerCase() : def.defaultAction;
        if (rawAction && def.actionRequired[rawAction]) {
            for (const req of def.actionRequired[rawAction]) {
                const val = obj[req];
                if (
                    val === undefined ||
                    val === null ||
                    (Array.isArray(val) && val.length === 0) ||
                    (isPlainObject(val) && Object.keys(val).length === 0)
                ) {
                    return `Missing required parameter "${req}" for action "${rawAction}".`;
                }
            }
        }
    }
    return null;
}

function formatToolSchema(def: ToolDefinition): string {
    const payload: Record<string, unknown> = {
        name: def.name,
        description: def.description,
        inputSchema: def.inputSchema,
    };
    if (def.actionRequired) {
        payload.actionRequiredFields = def.actionRequired;
    }
    payload.examples = def.examples.map(ex => ({
        name: def.name,
        arguments: ex,
    }));
    return JSON.stringify(payload);
}

function formatSchemaError(def: ToolDefinition, errorMessage: string): string {
    return `[Error: ${errorMessage}]\n${formatToolSchema(def)}`;
}

/** What was actually typed, before it was split into words. */
interface TypedLine {
    text: string;
    /** For each positional word, everything from where it starts. */
    tails: string[];
    hasCommas: boolean;
}

export class ArgAccessor {
    positional: string[];
    kwargs: Record<string, string>;
    raw: string;
    jsonArgs?: Record<string, unknown>;
    private line: TypedLine;

    constructor(
        positional: string[],
        kwargs: Record<string, string>,
        raw: string,
        jsonArgs?: Record<string, unknown>,
        line: TypedLine = { text: '', tails: [], hasCommas: false },
    ) {
        this.positional = positional;
        this.kwargs = kwargs;
        this.raw = raw;
        this.jsonArgs = jsonArgs;
        this.line = line;
    }

    get isJson(): boolean {
        return this.jsonArgs !== undefined;
    }

    private findJsonValue(...names: string[]): unknown {
        if (!this.jsonArgs) return undefined;
        for (const name of names) {
            if (name in this.jsonArgs && this.jsonArgs[name] !== undefined) {
                return this.jsonArgs[name];
            }
            const lower = name.toLowerCase();
            for (const [k, v] of Object.entries(this.jsonArgs)) {
                if (k.toLowerCase() === lower && v !== undefined) {
                    return v;
                }
            }
        }
        return undefined;
    }

    getValue(index: number, ...names: string[]): unknown {
        const jVal = this.findJsonValue(...names);
        if (jVal !== undefined) return jVal;
        return this.get(index, ...names);
    }

    get(index: number, ...names: string[]): string | undefined {
        const jVal = this.findJsonValue(...names);
        if (jVal !== undefined && jVal !== null) {
            if (typeof jVal === 'string') return jVal;
            if (typeof jVal === 'number' || typeof jVal === 'boolean') return String(jVal);
            return JSON.stringify(jVal);
        }
        if (this.isJson) return undefined;
        for (const name of names) {
            const val = this.kwargs[name.toLowerCase()];
            if (val !== undefined && val !== '') {
                return val;
            }
        }
        return index >= 0 ? this.positional[index] : undefined;
    }

    /** True for words typed without quotes or commas, such as `hello there`. */
    get isBareSentence(): boolean {
        return !this.isJson && !this.line.hasCommas && this.positional.length > 1 && !/^["']/.test(this.line.text);
    }

    /**
     * The rest of the line exactly as typed, for commands, paths, sums and sentences:
     * spaces, commas, quotes and colons are all kept. `startIndex` skips that many words first.
     */
    getText(startIndex: number, ...names: string[]): string | undefined {
        if (this.isJson) return this.get(-1, ...names);
        const named = names.map(name => this.kwargs[name.toLowerCase()]).find(Boolean);
        let text = startIndex === 0 ? this.line.text : this.line.tails[startIndex];
        if (text === undefined) return named;
        // `command=ls -la` was typed without quotes, so its value runs to the end of the line.
        const bareName = new RegExp(`^(?:${names.join('|')})\\s*[:=]\\s*(?=[^"'\\s])`, 'i');
        if (startIndex === 0 && names.length > 0 && this.positional.length > 0 && bareName.test(text)) text = text.replace(bareName, '');
        else if (named) return named;
        // `"Body", "urgent"` is two arguments, so the second is not part of this one.
        if (/^(["'])(?:\\[\s\S]|(?!\1)[^\\])*\1\s*,\s*(?:["'[{]|[a-zA-Z_]\w*\s*=|(?:-?\d+(?:\.\d+)?|true|false|none|null)\s*(?:,|$))/i.test(text)) {
            return this.positional[startIndex];
        }
        // Drop the quotes around a single quoted string, but keep quotes inside a command.
        const quoted = text.match(/^(["'])((?:\\[\s\S]|(?!\1)[^\\])*)\1$/);
        return (quoted ? quoted[2].replace(/\\(["'])/g, '$1') : text) || undefined;
    }

    getRest(startIndex: number, ...names: string[]): string | undefined {
        const jVal = this.findJsonValue(...names);
        if (jVal !== undefined && jVal !== null) {
            if (typeof jVal === 'string') return jVal;
            if (typeof jVal === 'number' || typeof jVal === 'boolean') return String(jVal);
            return JSON.stringify(jVal);
        }
        if (this.isJson) return undefined;
        for (const name of names) {
            const val = this.kwargs[name.toLowerCase()];
            if (val !== undefined && val !== '') {
                return val;
            }
        }
        if (startIndex >= 0 && startIndex < this.positional.length) {
            return this.positional.slice(startIndex).join(' ');
        }
        return undefined;
    }

    getNumber(index: number, ...names: string[]): number | undefined {
        const jVal = this.findJsonValue(...names);
        if (typeof jVal === 'number') return Number.isFinite(jVal) ? jVal : undefined;
        if (this.isJson && jVal === undefined) return undefined;
        const val = this.get(index, ...names);
        if (val === undefined || val === '') return undefined;
        const n = Number(val);
        return Number.isNaN(n) ? undefined : n;
    }

    getBoolean(index: number, ...names: string[]): boolean {
        const jVal = this.findJsonValue(...names);
        if (typeof jVal === 'boolean') return jVal;
        if (this.isJson && jVal === undefined) return false;
        const val = this.get(index, ...names);
        return val?.toLowerCase() === 'true';
    }

    getStringArray(index: number, ...names: string[]): string[] {
        const jVal = this.findJsonValue(...names);
        if (Array.isArray(jVal)) {
            return jVal.map(v => String(v)).filter(Boolean);
        }
        if (this.isJson) {
            if (typeof jVal === 'string') return jVal.split(',').filter(Boolean);
            return [];
        }
        const val = this.get(index, ...names);
        if (!val) return [];
        return val.split(',').filter(Boolean);
    }

    getItemRecord(index: number, ...names: string[]): Record<string, number> {
        const jVal = this.findJsonValue(...names);
        if (isPlainObject(jVal)) {
            const out: Record<string, number> = {};
            for (const [k, v] of Object.entries(jVal)) {
                const n = Number(v);
                if (k && Number.isFinite(n)) out[k] = n;
            }
            return out;
        }
        const str = this.get(index, ...names);
        return str ? parseItemList(str) : {};
    }
}

export function parsePythonArgs(rawArgs: string): ArgAccessor {
    const trimmed = rawArgs.replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'").trim();
    if (!trimmed) return new ArgAccessor([], {}, rawArgs);
    if (/^\s*\{/.test(trimmed)) {
        try {
            const parsed: unknown = JSON.parse(trimmed);
            if (isPlainObject(parsed)) {
                return new ArgAccessor([], {}, rawArgs, parsed);
            }
        } catch (error) {
            // Fall through
            console.debug('[ToolExecutor] Tool arguments are not JSON, trying Python-style parsing:', error);
        }
    }
    let input = trimmed;
    const fnMatch = input.match(/^[a-zA-Z_]\w*\s*\(([\s\S]*)\)$/);
    if (fnMatch) {
        input = fnMatch[1];
    }
    let hasTopLevelCommas = false;
    {
        let q: '"' | "'" | null = null;
        let esc = false;
        let d = 0;
        for (let i = 0; i < input.length; i++) {
            const ch = input[i];
            if (esc) { esc = false; continue; }
            if (ch === '\\') { esc = true; continue; }
            if (q) { if (ch === q) q = null; continue; }
            if (ch === '"' || ch === "'") { q = ch; continue; }
            if (ch === '(' || ch === '[' || ch === '{') { d++; continue; }
            if (ch === ')' || ch === ']' || ch === '}') { d--; continue; }
            if (ch === ',' && d === 0) { hasTopLevelCommas = true; break; }
        }
    }
    // `start` is where each word begins in `input`, so free text can be sliced back out.
    const rawTokens: { text: string; start: number }[] = [];
    let current = '';
    let start = -1;
    // Length of `current` up to its last character that is not an unquoted space.
    let solidLength = 0;
    const endToken = () => {
        if (solidLength > 0) rawTokens.push({ text: current.slice(0, solidLength), start });
        current = '';
        start = -1;
        solidLength = 0;
    };
    const append = (chars: string, at: number, keepSpaces = false) => {
        if (start === -1) start = at;
        current += chars;
        if (keepSpaces || /\S/.test(chars)) solidLength = current.length;
    };
    let inQuotes: '"' | "'" | null = null;
    let depth = 0;
    for (let i = 0; i < input.length; i++) {
        const char = input[i];
        if (char === '\\') {
            // Only quotes, commas and backslashes can be escaped. Elsewhere it is part of a Windows path.
            const next = input[i + 1];
            if (next === '"' || next === "'" || next === ',' || next === '\\') {
                append(next, i, true);
                i++;
            } else {
                append(char, i);
            }
            continue;
        }
        if (inQuotes) {
            if (char === inQuotes) {
                inQuotes = null;
            } else {
                append(char, i, true);
            }
            continue;
        }
        if (char === '"' || char === "'") {
            inQuotes = char;
            if (start === -1) start = i;
            continue;
        }
        if (char === '(' || char === '[' || char === '{') depth++;
        if (char === ')' || char === ']' || char === '}') depth--;
        const isSeparator = hasTopLevelCommas
            ? (char === ',' && depth === 0)
            : (/\s/.test(char) && depth === 0);
        if (isSeparator) {
            endToken();
            continue;
        }
        if (start === -1 && /\s/.test(char)) continue; // the space after a comma
        append(char, i);
    }
    endToken();
    const positional: string[] = [];
    const tails: string[] = [];
    const kwargs: Record<string, string> = {};
    const cleanValue = (val: string): string => {
        let v = val;
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
            v = v.slice(1, -1);
        }
        return v;
    };
    for (const token of rawTokens) {
        // "https://..." and "C:\..." are values, not keywords called "https" and "C".
        const isAddress = /^(?:[a-zA-Z][\w+.-]*:\/\/|[a-zA-Z]:[\\/])/.test(token.text);
        const kwMatch = isAddress ? null : token.text.match(/^([a-zA-Z_]\w*)\s*[:=]\s*([\s\S]*)$/);
        if (kwMatch) {
            kwargs[kwMatch[1].toLowerCase()] = cleanValue(kwMatch[2]);
        } else {
            positional.push(cleanValue(token.text));
            tails.push(input.slice(token.start));
        }
    }
    return new ArgAccessor(positional, kwargs, rawArgs, undefined, {
        // `narrate("...")` is a wrapper to remove; `sqrt(4)` is something the user typed.
        text: /^\s*(?:["']|[a-zA-Z_]\w*\s*=)/.test(input) ? input.trim() : trimmed,
        tails,
        hasCommas: hasTopLevelCommas,
    });
}

function appendPendingAction(nextMessage: BaseMessage, action: PendingToolAction): void {
    if (!nextMessage.pendingToolActions) {
        nextMessage.pendingToolActions = [];
    }
    nextMessage.pendingToolActions.push(action);
}

function resolveActiveToolActions(nextMessage: BaseMessage, interactionData: InteractionData): ActiveToolActions {
    if (nextMessage.activeToolActions) {
        return { ...nextMessage.activeToolActions };
    }
    const latest = findLatestMessageFromInteractionData(interactionData, nextMessage.character, undefined, nextMessage.timelineId);
    return latest?.message?.activeToolActions ? { ...latest.message.activeToolActions } : {};
}

// ─── Timeline-Aware Character Instance Resolution ────────────────────────────

export interface ResolvedCharacterInstance {
    character: Character;
    timelineId: number | undefined;
    explicitTimeline: boolean;
    instanceId: string;
    displayName: string;
}

export function formatCharacterInstanceId(characterId: string, timelineId?: number): string {
    return getCharacterTimelineKey(characterId, timelineId);
}

export function formatCharacterInstanceName(name: string, timelineId?: number): string {
    const norm = normalizeTimelineId(timelineId);
    return norm !== undefined ? `${name} (${timelineIdSeparator}${norm})` : name;
}

function resolveCharacterInstance(
    rawIdQuery: string,
    interactionData: InteractionData,
    allCharacters: Character[] = useRuntimeStore.getState().allCharacters,
): ResolvedCharacterInstance | undefined {
    if (!rawIdQuery) return undefined;
    const { characterId, timelineId, explicitBaseTimeline } = parseCharacterTimelineKey(rawIdQuery);
    const idQuery = characterId.toLowerCase();
    if (!idQuery) return undefined;
    const participants = interactionData.participants || [];
    const character =
        participants.find(c => c.id.toLowerCase() === idQuery || c.id.toLowerCase().startsWith(idQuery)) ||
        allCharacters.find(c => c.id.toLowerCase() === idQuery || c.id.toLowerCase().startsWith(idQuery));
    if (!character) return undefined;
    const resolvedTimelineId = explicitBaseTimeline
        ? undefined
        : timelineId !== undefined
            ? timelineId
            : normalizeTimelineId(findLatestMessageFromInteractionData(interactionData, character)?.message.timelineId);
    // A bare id is read as the newest self, so keep the ".0" when a newer one exists.
    const needsZero = explicitBaseTimeline && getMaxCharacterTimelineId(interactionData, character.id) !== undefined;
    return {
        character,
        timelineId: resolvedTimelineId,
        explicitTimeline: explicitBaseTimeline || timelineId !== undefined,
        instanceId: needsZero
            ? `${character.id}${timelineIdSeparator}0`
            : formatCharacterInstanceId(character.id, resolvedTimelineId),
        displayName: formatCharacterInstanceName(character.name, resolvedTimelineId),
    };
}

function getActorPerspectiveName(
    actor: Character,
    actorTimelineId: number | undefined,
    target: Character,
    targetTimelineId: number | undefined,
    interactionData: InteractionData
): string {
    const actorLatestMsg = findLatestMessageFromInteractionData(interactionData, actor, undefined, actorTimelineId)?.message;
    const knownNames = actorLatestMsg?.knownCharacterNames ?? {};
    return getFullDisplayName(
        target,
        interactionData.participants || [],
        knownNames,
        actor.id,
        targetTimelineId,
        actorTimelineId,
        interactionData
    );
}

function listSessionCharacterInstances(interactionData: InteractionData): Array<{
    character_id: string;
    name: string;
    timeline_id?: number;
}> {
    return getCharacterTimelineInstances(interactionData).map(inst => ({
        character_id: formatCharacterInstanceId(inst.character.id, inst.timelineId),
        name: formatCharacterInstanceName(inst.character.name, inst.timelineId),
        ...(inst.timelineId !== undefined ? { timeline_id: inst.timelineId } : {}),
    }));
}

function isInstanceCoLocatedWith(
    interactionData: InteractionData,
    actor: Character,
    actorTimelineId: number | undefined,
    target: Character,
    targetTimelineId: number | undefined,
): boolean {
    const actorLocId = getCurrentLocationId(interactionData, actor, actorTimelineId);
    const targetLocId = getCurrentLocationId(interactionData, target, targetTimelineId);
    if (actorLocId && targetLocId) {
        return actorLocId === targetLocId;
    }
    const coLocated = getCoLocatedParticipants(interactionData, actor, actorTimelineId);
    return coLocated.some(c => c.id === target.id);
}

function resolveLocation(idQuery: string, interactionData: InteractionData): Location | undefined {
    let query = idQuery.toLowerCase();
    if (!query) return undefined;
    if ((query.startsWith('"') && query.endsWith('"')) || (query.startsWith("'") && query.endsWith("'"))) {
        query = query.slice(1, -1).toLowerCase();
    }
    const sessionLocs = interactionData.locations || [];
    return sessionLocs.find(l => l.id.toLowerCase() === query || l.id.toLowerCase().startsWith(query));
}

function resolveTransport(idQuery: string, interactionData: InteractionData): Transport | undefined {
    let query = idQuery.toLowerCase();
    if (!query) return undefined;
    if ((query.startsWith('"') && query.endsWith('"')) || (query.startsWith("'") && query.endsWith("'"))) {
        query = query.slice(1, -1).toLowerCase();
    }
    const sessionTransports = interactionData.transports || [];
    return sessionTransports.find(t => t.id.toLowerCase() === query || t.id.toLowerCase().startsWith(query));
}

function getCharacterTimeData(interactionData: InteractionData, character: Character, timelineId?: number): TimeData {
    const location = getCurrentLocation(interactionData, character, timelineId);
    return getTimeDataFromCoordinates(location?.latitude, location?.longitude);
}

function resolveConfiguredApiEngine(interactionData: InteractionData) {
    const apiEngine = getApplicationProgrammingInterfaceEngine();
    const chatState = useRuntimeStore.getState() as unknown as Record<string, unknown>;
    const entitiesState = useRuntimeStore.getState();

    if (
        'selectedApplicationProgrammingInterfaceKeyContainer' in chatState &&
        chatState.selectedApplicationProgrammingInterfaceKeyContainer !== undefined
    ) {
        apiEngine.setContext(
            (chatState.selectedApplicationProgrammingInterfaceKeyContainer as ApplicationProgrammingInterfaceKeyContainer | null) ?? null,
        );
        return apiEngine;
    }

    if (
        'selectedApplicationProgrammingInterfaceKeyContainerId' in chatState &&
        chatState.selectedApplicationProgrammingInterfaceKeyContainerId !== undefined
    ) {
        const selectedId = chatState.selectedApplicationProgrammingInterfaceKeyContainerId;
        if (typeof selectedId === 'string' && selectedId.length > 0) {
            const containers = entitiesState.getEntitiesByType(
                'applicationProgrammingInterfaceKeyContainer',
            ) as ApplicationProgrammingInterfaceKeyContainer[];
            const matched = containers.find(c => c.id === selectedId) ?? null;
            apiEngine.setContext(matched);
        } else {
            apiEngine.setContext(null);
        }
        return apiEngine;
    }

    if (!apiEngine.getContext() && interactionData.profile) {
        const profileRecord = interactionData.profile as unknown as Record<string, unknown>;
        const profileContainer = profileRecord.applicationProgrammingInterfaceKeyContainer as
            | ApplicationProgrammingInterfaceKeyContainer
            | undefined;
        if (profileContainer && typeof profileContainer === 'object') {
            apiEngine.setContext(profileContainer);
        } else if (typeof profileRecord.applicationProgrammingInterfaceKeyContainerId === 'string') {
            const containers = entitiesState.getEntitiesByType(
                'applicationProgrammingInterfaceKeyContainer',
            ) as ApplicationProgrammingInterfaceKeyContainer[];
            const matched =
                containers.find(c => c.id === profileRecord.applicationProgrammingInterfaceKeyContainerId) ?? null;
            if (matched) apiEngine.setContext(matched);
        }
    }

    return apiEngine;
}

export const TOOL_EMOJI_MAP: Record<tool, string> = {
    file_search: '📎', whisper: '🤫', think: '💭',
    pick: '🎯', sky_view: '🔭', clock: '🕰️', calendar: '📅',
    coin: '🪙', dice: '🎲', random_number: '🎲', rng_table: '🎲', move: '🚶', transport: '🛞', sleep_surface: '😴',
    timer: '⏱️', stopwatch: '⏱️', schedule: '📅', calculator: '🧮',
    web: '🌍', lookup: '🔍', map: '🗺️', audio: '🔊', note: '📝',
    inventory: '📦', trade: '🤝', invite: '📨', kick: '👢', mind_reader: '🧠',
    knowledge_suppression: '📚', memory_suppression: '🧠', history_suppression: '🕰️', identity_suppression: '🎭',
    oracle: '🔮', teleport: '⚡', key: '🔒', dialogue: '💬', knowledge: '🧠', memory: '🧠',
    clothing: '👕', stretcher: '🚑', sedative: '💉', transfigure: '🪄', mind_control: '🌀',
    past_time_travel: '⏪', future_time_travel: '⏩',
    summon: '✨', unsummon: '💨', narrate: '🎙️', substrate: '🎨', inspect: '🔍', administrator: '🔧',
    creator: '🛠️', destroyer: '💀', schedule_response: '⏰',
    text_to_speech: '🗣️', gpu: '📟', system_info: '🖥️', notify: '🔔', volume_control: '🔊',
    focus_window: '🪟', lock_screen: '🔒', sleep: '⚡', shutdown: '⚡', restart: '⚡',
    clipboard: '📋', front_camera: '📷', screenshot: '📸', network_scanner: '🌍',
    file_watcher: '📂', window_monitor: '🖥️', process_monitor: '⚙️',
    trash: '🗑️', browser: '🌍', read_file: '🔗', write_file: '📝', shell: '💻',
    virtual_hearing: '🎧', virtual_vision: '👁️', virtual_input: '🖱️', virtual_controller: '🎮',
    hardware_control: '🔌',
};

const toolFunctions: Record<tool, (args: string, nextMessage: BaseMessage, interactionData: InteractionData, context: ToolExecutionContext, displayMode?: toolUsageDisplayMode) => ToolResult | Promise<ToolResult>> = {
    file_search: executeFileSearch,
    whisper: executeWhisper,
    think: executeThink,
    pick: executePick,
    sky_view: executeSkyView,
    clock: executeClock,
    calendar: executeCalendar,
    coin: executeCoinFlip,
    dice: executeDiceRoll,
    random_number: executeRandomNumber,
    rng_table: executeRng,
    move: executeMove,
    transport: executeTransport,
    sleep_surface: executeSleepSurface,
    timer: executeTimer,
    stopwatch: executeStopwatch,
    schedule: executeSchedule,
    calculator: executeCalculator,
    web: executeWeb,
    lookup: executeLookup,
    map: executeMap,
    audio: executeAudio,
    note: executeNote,
    inventory: executeInventory,
    trade: executeTrade,
    invite: executeInvite,
    kick: executeKick,
    mind_reader: executeMindReader,
    knowledge_suppression: (args, nextMessage, interactionData) => executeSuppressionTool('knowledge', args, nextMessage, interactionData),
    memory_suppression: (args, nextMessage, interactionData) => executeSuppressionTool('memory', args, nextMessage, interactionData),
    history_suppression: (args, nextMessage, interactionData) => executeSuppressionTool('history', args, nextMessage, interactionData),
    identity_suppression: (args, nextMessage, interactionData) => executeSuppressionTool('identity', args, nextMessage, interactionData),
    oracle: executeOracle,
    teleport: executeTeleport,
    key: executeKey,
    dialogue: executeDialogue,
    knowledge: executeKnowledge,
    memory: executeMemory,
    clothing: executeClothing,
    stretcher: executeStretcher,
    sedative: executeSedative,
    transfigure: executeTransfigure,
    mind_control: executeMindControl,
    past_time_travel: executePastTimeTravel,
    future_time_travel: executeFutureTimeTravel,
    summon: executeSummon,
    unsummon: executeUnsummon,
    narrate: executeNarrate,
    substrate: executeSubstrate,
    inspect: executeInspect,
    administrator: executeAdministrator,
    creator: executeCreator,
    destroyer: executeDestroyer,
    schedule_response: executeScheduleResponse,
    text_to_speech: executeTextToSpeech,
    gpu: executeGpu,
    system_info: executeSystemInfo,
    notify: executeNotify,
    volume_control: executeVolumeControl,
    focus_window: executeFocusWindow,
    lock_screen: executeLockScreen,
    sleep: executePower('sleep'),
    shutdown: executePower('shutdown'),
    restart: executePower('restart'),
    clipboard: executeClipboard,
    front_camera: executeFrontCamera,
    screenshot: executeScreenshot,
    network_scanner: executeNetworkScanner,
    file_watcher: executeFileWatcher,
    window_monitor: executeWindowMonitor,
    process_monitor: executeProcessMonitor,
    trash: executeTrash,
    browser: executeBrowser,
    read_file: executeReadFile,
    write_file: executeWriteFile,
    shell: executeShell,
    virtual_hearing: executeVirtualHearing,
    virtual_vision: executeVirtualVision,
    virtual_input: executeVirtualInput,
    virtual_controller: executeVirtualController,
    hardware_control: executeHardwareControl,
};

export function getFallbackToolResult(innerString: string): ToolResult {
    const trimmedInnerString = innerString;
    let toolType = trimmedInnerString;
    let args = '';
    if (/^\s*\{/.test(trimmedInnerString)) {
        try {
            const parsed: unknown = JSON.parse(trimmedInnerString);
            if (isPlainObject(parsed) && typeof parsed.name === 'string') {
                toolType = parsed.name.toLowerCase();
                if (parsed.arguments !== undefined && parsed.arguments !== null) {
                    args = typeof parsed.arguments === 'string' ? parsed.arguments : JSON.stringify(parsed.arguments);
                }
            }
        } catch {
            const nameMatch = trimmedInnerString.match(/"name"\s*:\s*"([^"]+)"/);
            if (nameMatch) {
                toolType = nameMatch[1].toLowerCase();
            }
        }
    } else {
        const fnMatch = trimmedInnerString.match(/^([a-zA-Z_]\w*)\s*\(([\s\S]*)\)$/);
        if (fnMatch) {
            toolType = fnMatch[1];
            args = fnMatch[2];
        } else {
            const spaceIdx = trimmedInnerString.search(/\s/);
            if (spaceIdx !== -1) {
                toolType = trimmedInnerString.slice(0, spaceIdx);
                args = trimmedInnerString.slice(spaceIdx + 1);
            }
        }
    }
    const emoji = TOOL_EMOJI_MAP[toolType.toLowerCase() as tool] || '🔧';
    return {
        toolType, args, text: args, displayReplacement: `[${emoji} ${toolType}${args ? `: ${args}` : ''}]`
    };
}

export async function executeTool(
    invocation: ToolInvocation, nextMessage: BaseMessage, interactionData: InteractionData, context: ToolExecutionContext, displayMode?: toolUsageDisplayMode,
): Promise<ToolResult> {
    const toolType = invocation.toolType as tool;
    const args = invocation.args;
    if (context.signal?.aborted) {
        return { toolType, args, text: '[Error: Tool execution aborted]', displayReplacement: '' };
    }
    const enabledViaCurrentTools = nextMessage.currentTools
        ? Boolean(nextMessage.currentTools[toolType])
        : isToolEnabled(nextMessage.character, toolType, interactionData.profile);
    if (!enabledViaCurrentTools) {
        return { toolType, args, text: 'Tool disabled', displayReplacement: "" };
    }
    const def = TOOL_DEFINITIONS[toolType];
    const executeFunction = toolFunctions[toolType as tool];
    if (!executeFunction) {
        if (invocation.parseError) {
            return { toolType: toolType || 'unknown', args, text: `[Error: ${invocation.parseError}]`, displayReplacement: '[Error: Invalid tool call]' };
        }
        console.warn(`Unknown tool type: ${toolType}`);
        return { toolType, args, text: 'Something went wrong', displayReplacement: "" };
    }
    if (invocation.parseError && def) {
        return { toolType, args, text: formatSchemaError(def, invocation.parseError), displayReplacement: `[Error: Invalid ${toolType} JSON]` };
    }
    if (!args && def) {
        return { toolType, args: '', text: formatToolSchema(def), displayReplacement: `[ℹ️ ${toolType}]` };
    }
    if (def && /^\s*\{/.test(args)) {
        let parsedObj: unknown;
        try {
            parsedObj = JSON.parse(args);
        } catch (err) {
            return { toolType, args, text: formatSchemaError(def, `Invalid JSON arguments: ${(err as Error).message}`), displayReplacement: `[Error: Invalid ${toolType} arguments]` };
        }
        if (!isPlainObject(parsedObj)) {
            return { toolType, args, text: formatSchemaError(def, 'Tool "arguments" must be a JSON object.'), displayReplacement: `[Error: Invalid ${toolType} arguments]` };
        }
        const validationError = validateToolArguments(def, parsedObj);
        if (validationError) {
            return { toolType, args, text: formatSchemaError(def, validationError), displayReplacement: `[Error: Invalid ${toolType} arguments]` };
        }
    }
    if (!context.userInitiated) {
        const activeToolPermissions = context.getToolPermissions
            ? context.getToolPermissions()
            : (context.toolPermissions || {});
        const permission = getToolPermission(activeToolPermissions, nextMessage.character, toolType);
        const turnDeclineKey = `${nextMessage.character.id}:${toolType}`;
        if (permission === -1 || context.declinedToolsInTurn?.has(turnDeclineKey)) {
            return { toolType, args, text: 'User declined this tool', displayReplacement: '' };
        }
        if (permission === 0) {
            const approved = context.requestToolPermission
                ? await context.requestToolPermission(nextMessage.character, toolType, describeForApproval(toolType, args, context))
                : false;
            if (context.signal?.aborted) {
                return { toolType, args, text: '[Error: Tool execution aborted]', displayReplacement: '' };
            }
            if (!approved) {
                if (!context.declinedToolsInTurn) {
                    context.declinedToolsInTurn = new Set<string>();
                }
                context.declinedToolsInTurn.add(turnDeclineKey);
                return { toolType, args, text: 'User declined this tool', displayReplacement: '' };
            }
        }
    }
    try {
        const result = await executeFunction(args, nextMessage, interactionData, context, displayMode);
        // Quiet actions succeed with empty text on purpose, so only a missing result is a failure.
        if (!result) return { toolType, args, text: 'Something went wrong', displayReplacement: "" };
        return result;
    } catch (error) {
        console.error(`Tool "${toolType}" execution error:`, error);
        return { toolType, args, text: 'Something went wrong', displayReplacement: "" };
    }
}

export async function executeTools(
    invocations: ToolInvocation[], nextMessage: BaseMessage, interactionData: InteractionData, context: ToolExecutionContext, displayMode?: toolUsageDisplayMode,
): Promise<ToolResult[]> {
    if (!context.declinedToolsInTurn) {
        context.declinedToolsInTurn = new Set<string>();
    }
    const results: ToolResult[] = [];
    for (const invocation of invocations) {
        if (context.signal?.aborted) break;
        const result = await executeTool(invocation, nextMessage, interactionData, context, displayMode);
        results.push(result);
    }
    return results;
}

function helpResult(toolType: string, signature: string, description: string): ToolResult {
    const usage = `${toolType}(${signature})- ${description}`;
    return { toolType, args: '', text: `Usage: ${usage}`, displayReplacement: `[${toolType}: ${description}]` };
}

export function formatToolDisplay(result: ToolResult, rawMatch: string, mode: toolUsageDisplayMode): string {
    switch (mode) {
        case 'none': return '';
        case 'icon': return TOOL_EMOJI_MAP[result.toolType.toLowerCase() as tool] || '';
        case 'simple': return result.displayReplacement;
        case 'detailed': return result.displayReplacement;
        case 'full': return `[${result.toolType}(${result.args}) → ${result.text}]`;
        case 'raw': return rawMatch;
        default: return result.displayReplacement;
    }
}

// ─── File Search ──────────────────────────────────────────────────────────────

async function executeFileSearch(
    args: string,
    nextMessage: BaseMessage,
    interactionData: InteractionData,
): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    let action = pArgs.get(0, 'action', 'command')?.toLowerCase() || 'list';
    let query = pArgs.getText(1, 'query', 'filename', 'file', 'name', 'id');

    if (!pArgs.isJson && action && !['list', 'read', 'search'].includes(action)) {
        query = pArgs.getText(0);
        action = 'read';
    }

    const offset = Math.max(0, pArgs.getNumber(-1, 'offset', 'start') ?? 0);
    const limit = Math.max(1, Math.min(20000, pArgs.getNumber(-1, 'limit', 'max_chars') ?? 4000));

    const activeFiles = getActiveFiles(interactionData).map(entry => {
        const isText = isTextFileEntry(entry.path, entry.mimeType);
        const isImage = !isText && entry.mimeType.startsWith('image/');
        return {
            id: entry.id,
            fileIndex: entry.fileIndex,
            index: Math.max(1, Number.parseInt(entry.fileIndex, 10) || 1), // Enforce 1-based indexing
            path: entry.path,
            filename: entry.path.split(/[\\/]/).pop() || entry.path,
            isText,
            isImage,
            mimeType: entry.mimeType,
            byteSize: entry.byteSize,
        };
    });

    if (action === 'list') {
        const listPayload = activeFiles.map(item => ({
            index: item.index,
            file_index: item.fileIndex,
            path: item.path,
            filename: item.filename,
            mime_type: item.mimeType,
            kind: item.isImage ? 'image' : item.isText ? 'text' : 'binary',
            size_bytes: item.byteSize,
        }));
        return {
            toolType: 'file_search',
            args,
            text: JSON.stringify({ total_files: listPayload.length, files: listPayload }),
            displayReplacement: `[📎 ${listPayload.length} workspace file(s)]`,
        };
    }

    if (action === 'read') {
        if (!query) {
            return helpResult('file_search', 'action="read", query="filename.txt"', 'list, read, or search active workspace files');
        }
        const trimmedQuery = query.trim().replace(/^#/, '');
        const qLower = trimmedQuery.toLowerCase();
        let match: (typeof activeFiles)[number] | undefined;
        if (/^\d+$/.test(trimmedQuery)) {
            match = activeFiles.find(item => item.index === Number.parseInt(trimmedQuery, 10) || item.fileIndex === trimmedQuery);
        }
        if (!match) {
            match = activeFiles.find(item => item.path.toLowerCase() === qLower || item.filename.toLowerCase() === qLower);
        }
        if (!match) {
            match = activeFiles.find(item => item.path.toLowerCase().includes(qLower));
        }
        if (!match) {
            return {
                toolType: 'file_search',
                args,
                text: `No active workspace file matching "${query}". Call file_search with action="list" to inspect available files.`,
                displayReplacement: `[📎 File not found: "${query}"]`,
            };
        }
        const rawContent = (await loadRawFileContent(match.id)) ?? '';
        if (match.isImage) {
            const parsed = parseAttachmentDataUrl(rawContent, match.path || `file_${match.fileIndex}`);
            const dataUrl = rawContent.startsWith('data:')
                ? rawContent
                : parsed?.base64Data
                  ? `data:${parsed.mimeType || match.mimeType};base64,${parsed.base64Data}`
                  : rawContent;
            pushEphemeralVisual(nextMessage, {
                source: 'file_search',
                label: `Workspace Image #${match.index} '${match.path}'`,
                dataUrl,
            });
            return {
                toolType: 'file_search',
                args,
                text: `Attached image #${match.index} "${match.path}" (${match.mimeType}) to visual input for inspection.`,
                displayReplacement: `[📎 Loaded image: "${match.filename}"]`,
            };
        }
        if (match.isText) {
            const fullText = rawContent;
            const safeOffset = Math.min(offset, fullText.length);
            const slice = fullText.slice(safeOffset, safeOffset + limit);
            const hasMore = safeOffset + slice.length < fullText.length;
            const header = `[File #${match.index}: ${match.path} | Range: ${safeOffset}-${safeOffset + slice.length} of ${fullText.length} chars${hasMore ? ` | Next offset: ${safeOffset + slice.length}` : ''}]`;
            return {
                toolType: 'file_search',
                args,
                text: slice ? `${header}\n${slice}` : `${header}\n[Empty slice]`,
                displayReplacement: `[📎 Read "${match.filename}"]`,
            };
        }
        return {
            toolType: 'file_search',
            args,
            text: `[Binary file #${match.index} "${match.path}" (${match.mimeType}, ${match.byteSize} bytes) cannot be read as plain text.]`,
            displayReplacement: `[📎 Binary: "${match.filename}"]`,
        };
    }

    if (action === 'search') {
        if (!query) {
            return helpResult('file_search', 'action="search", query="..."', 'list, read, or search active workspace files');
        }
        const qLower = query.toLowerCase();
        const matches: Array<{
            index: number;
            file_index: string;
            path: string;
            kind: string;
            snippets: string[];
        }> = [];
        let attachedImagesCount = 0;
        for (const item of activeFiles) {
            const nameMatches = item.path.toLowerCase().includes(qLower);
            const snippets: string[] = [];
            if (item.isText) {
                const rawContent = (await loadRawFileContent(item.id)) ?? '';
                const lines = rawContent.split(/\r?\n/);
                for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
                    if (lines[lineIdx].toLowerCase().includes(qLower)) {
                        snippets.push(`L${lineIdx + 1}: ${lines[lineIdx].slice(0, 240)}`);
                        if (snippets.length >= 5) break;
                    }
                }
            } else if (item.isImage && nameMatches && attachedImagesCount < 4) {
                const rawContent = await loadRawFileContent(item.id);
                if (rawContent) {
                    const parsed = parseAttachmentDataUrl(rawContent, item.path || `file_${item.fileIndex}`);
                    const dataUrl = rawContent.startsWith('data:')
                        ? rawContent
                        : parsed?.base64Data
                          ? `data:${parsed.mimeType || item.mimeType};base64,${parsed.base64Data}`
                          : rawContent;
                    pushEphemeralVisual(nextMessage, {
                        source: 'file_search',
                        label: `Workspace Image #${item.index} '${item.path}'`,
                        dataUrl,
                    });
                    attachedImagesCount++;
                    snippets.push('Image matched by filename and attached to visual input.');
                }
            }
            if (nameMatches || snippets.length > 0) {
                matches.push({
                    index: item.index,
                    file_index: item.fileIndex,
                    path: item.path,
                    kind: item.isImage ? 'image' : item.isText ? 'text' : 'binary',
                    snippets,
                });
            }
        }
        if (matches.length === 0) {
            return {
                toolType: 'file_search',
                args,
                text: `No matches found for "${query}" across ${activeFiles.length} active workspace file(s).`,
                displayReplacement: `[📎 0 matches for "${query}"]`,
            };
        }
        return {
            toolType: 'file_search',
            args,
            text: JSON.stringify({ query, match_count: matches.length, matches }),
            displayReplacement: `[📎 ${matches.length} file match(es)]`,
        };
    }

    return {
        toolType: 'file_search',
        args,
        text: `[Error: Unknown file_search action "${action}". Expected list, read, or search.]`,
        displayReplacement: '[Error: Unknown action]',
    };
}

// ─── Whisper ──────────────────────────────────────────────────────────────────

function executeWhisper(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(-1, 'action')?.toLowerCase();
    if (action === 'list') {
        const chars = listSessionCharacterInstances(interactionData);
        return { toolType: 'whisper', args, text: JSON.stringify({ characters: chars }), displayReplacement: `[🤫 ${chars.length} character(s)]` };
    }
    let targetIdentifiers = pArgs.getStringArray(0, 'target_character_ids', 'target_char_id', 'target', 'target_id', 'to');
    let text = pArgs.get(1, 'text', 'message', 'content');
    if (!pArgs.isJson && !pArgs.kwargs.text && pArgs.positional.length > 0) {
        const trimmed = args;
        const cliMatch = trimmed.match(/^("([^"]+)"|'([^']+)'|([^\s,]+(?:,[^\s,]+)*))(?:\s*,\s*|\s+)([\s\S]+)$/);
        if (cliMatch) {
            const rawIds = cliMatch[2] || cliMatch[3] || cliMatch[4];
            targetIdentifiers = rawIds.split(',').filter(Boolean);
            text = cliMatch[5];
            if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
                text = text.slice(1, -1);
            }
        } else if (pArgs.positional.length > 1) {
            text = pArgs.positional.slice(1).join(' ');
        }
    }
    if (targetIdentifiers.length === 0 || !text) {
        return helpResult('whisper', 'target_char_id="...", text="..."', 'send private message visible only to target(s)');
    }
    const allChars = useRuntimeStore.getState().allCharacters;
    const validTargetIds: string[] = [];
    const validTargetNames: string[] = [];
    for (const tid of targetIdentifiers) {
        const targetInst = resolveCharacterInstance(tid, interactionData, allChars);
        if (targetInst) {
            const targetKey = targetInst.explicitTimeline ? targetInst.instanceId : targetInst.character.id;
            if (!validTargetIds.includes(targetKey)) {
                validTargetIds.push(targetKey);
            }
            validTargetNames.push(getActorPerspectiveName(nextMessage.character, nextMessage.timelineId, targetInst.character, targetInst.timelineId, interactionData));
        }
    }
    if (validTargetIds.length === 0) {
        return { toolType: 'whisper', args, text: `[Error: Target character "${targetIdentifiers.join(',')}" not found]`, displayReplacement: '[Error: Target not found]' };
    }
    appendPendingAction(nextMessage, {
        type: 'whisper',
        payload: { targetCharacterIds: validTargetIds.join(','), text }
    });
    return { toolType: 'whisper', args, text: text, displayReplacement: `[🤫 Whispered to ${validTargetNames.join(', ')}]` };
}

// ─── Think ────────────────────────────────────────────────────────────────────

function executeThink(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const reasoning = pArgs.getText(0, 'reasoning', 'thought', 'text', 'input');
    if (!reasoning) {
        return helpResult('think', 'reasoning="..."', 'evaluate context and plan next move internally');
    }
    const character = nextMessage.character;
    const coLocated = getCoLocatedParticipants(interactionData, character, nextMessage.timelineId);
    const history = getPerspectiveMessageHistory(
        interactionData,
        character,
        characterExternalTextMessageTypes,
        coLocated.length,
        nextMessage.timelineId,
    );
    let wasAddressed = false;
    for (let i = history.length - 1; i >= 0; i--) {
        const msg = history[i];
        if (msg.messageType === 'chat' && msg.character.id !== character.id) {
            if ((msg as ChatMessage).text.toLowerCase().includes(character.name.toLowerCase())) {
                wasAddressed = true;
                break;
            }
        }
    }
    let messagesSinceLastSpoke = 0;
    for (let i = history.length - 1; i >= 0; i--) {
        if (
            history[i].messageType === 'chat' &&
            history[i].character.id === character.id &&
            normalizeTimelineId(history[i].timelineId) === normalizeTimelineId(nextMessage.timelineId)
        ) {
            break;
        }
        messagesSinceLastSpoke++;
    }
    const contextLines = [
        `You were ${wasAddressed ? 'addressed' : 'not addressed'} in recent messages.`,
        `Messages since you last spoke: ${messagesSinceLastSpoke}.`,
        nextMessage.remainingChatStamina !== undefined ? `Remaining chat stamina: ${nextMessage.remainingChatStamina}.` : '',
        `Your reasoning: ${reasoning}`,
        '',
        'Based on your reasoning, proceed naturally.'
    ].filter(Boolean);
    return {
        toolType: 'think', args: reasoning, text: contextLines.join('\n'), displayReplacement: `[💭 ${character.name} is thinking...]`,
    };
}

// ─── Random Pick ──────────────────────────────────────────────────────────────

function executePick(args: string): ToolResult {
    const pArgs = parsePythonArgs(args);
    let options = pArgs.isJson
        ? pArgs.getStringArray(0, 'options', 'choices')
        : pArgs.positional;
    if (!pArgs.isJson) {
        const optKwarg = pArgs.get(-1, 'options', 'choices');
        if (optKwarg) {
            options = optKwarg.split(',').filter(Boolean);
        } else if (options.length === 1 && options[0].includes(',')) {
            options = options[0].split(',').filter(Boolean);
        }
    }
    if (options.length === 0) {
        return helpResult('pick', '"option1", "option2", ...', 'randomly pick one option');
    }
    const picked = options[Math.floor(Math.random() * options.length)];
    return { toolType: 'pick', args, text: picked, displayReplacement: `[🎯 "${picked}"]` };
}

// ─── Sky View ─────────────────────────────────────────────────────────────────

async function executeSkyView(
    args: string,
    nextMessage: BaseMessage,
    interactionData: InteractionData,
    context: ToolExecutionContext,
): Promise<ToolResult> {
    const location = getCurrentLocation(interactionData, nextMessage.character, nextMessage.timelineId);
    if (!location || !location?.hasSkyView) {
        return { toolType: 'sky_view', args, text: 'You cannot see the sky from here.', displayReplacement: '[🔭 No sky view]' };
    }

    if (context.signal?.aborted) {
        return { toolType: 'sky_view', args, text: '[Error: Tool execution aborted]', displayReplacement: '' };
    }

    let latitude =
        typeof location.latitude === 'number' && Number.isFinite(location.latitude)
            ? location.latitude
            : undefined;
    let longitude =
        typeof location.longitude === 'number' && Number.isFinite(location.longitude)
            ? location.longitude
            : undefined;

    const hasValidLocationCoords =
        latitude !== undefined &&
        longitude !== undefined &&
        latitude >= -90 &&
        latitude <= 90 &&
        longitude >= -180 &&
        longitude <= 180 &&
        (latitude !== 0 || longitude !== 0);

    if (!hasValidLocationCoords) {
        const deviceCoords = await getLocation();
        if (context.signal?.aborted) {
            return { toolType: 'sky_view', args, text: '[Error: Tool execution aborted]', displayReplacement: '' };
        }
        if (deviceCoords) {
            latitude = deviceCoords.latitude;
            longitude = deviceCoords.longitude;
        } else {
            latitude = undefined;
            longitude = undefined;
        }
    }

    const timeData = getTimeDataFromCoordinates(latitude, longitude).luxonTimestamp;
    const skyDescription = generateSkyViewText(timeData.toMillis(), latitude, longitude);

    let weatherDescription: string | null = null;
    if (
        latitude !== undefined &&
        longitude !== undefined &&
        latitude >= -90 &&
        latitude <= 90 &&
        longitude >= -180 &&
        longitude <= 180
    ) {
        const apiEngine = resolveConfiguredApiEngine(interactionData);
        weatherDescription = await apiEngine.fetchWeatherForecast(latitude, longitude, {
            signal: context.signal,
        });
        if (context.signal?.aborted) {
            return { toolType: 'sky_view', args, text: '[Error: Tool execution aborted]', displayReplacement: '' };
        }
    }

    const combinedText = weatherDescription
        ? `${skyDescription} Current weather: ${weatherDescription}`
        : skyDescription;

    return {
        toolType: 'sky_view',
        args,
        text: combinedText,
        displayReplacement: `[🔭 ${combinedText}]`,
    };
}

// ─── Clock ────────────────────────────────────────────────────────────────────

function executeClock(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const format = pArgs.get(0, 'format', 'type')?.toLowerCase();
    const dt = getCharacterTimeData(interactionData, nextMessage.character, nextMessage.timelineId).luxonTimestamp;
    let timeStr: string;
    if (format === '24h' || format === '24') {
        timeStr = dt.toLocaleString({ hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } else if (format === 'unix' || format === 'timestamp') {
        timeStr = Math.floor(dt.toMillis() / 1000).toString();
    } else {
        timeStr = dt.toLocaleString({ hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true });
    }
    return { toolType: 'clock', args, text: timeStr, displayReplacement: `[🕰️ ${timeStr}]` };
}

// ─── Calendar ─────────────────────────────────────────────────────────────────

function executeCalendar(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const format = pArgs.get(0, 'format', 'type')?.toLowerCase();
    const dt = getCharacterTimeData(interactionData, nextMessage.character, nextMessage.timelineId).luxonTimestamp;
    let dateStr: string;
    if (format === 'iso') {
        dateStr = dt.toISO() || new Date(dt.toMillis()).toISOString();
    } else if (format === 'unix' || format === 'timestamp') {
        dateStr = Math.floor(dt.toMillis() / 1000).toString();
    } else if (format === 'time') {
        dateStr = dt.toLocaleString({ hour: 'numeric', minute: '2-digit', hour12: true });
    } else if (format === 'date') {
        dateStr = dt.toLocaleString({ weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    } else {
        dateStr = dt.toLocaleString({ weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
    }
    return { toolType: 'calendar', args, text: dateStr, displayReplacement: `[📅 ${dateStr}]` };
}

// ─── Coin Flip ────────────────────────────────────────────────────────────────

function executeCoinFlip(args: string): ToolResult {
    const result = Math.random() < 0.5 ? 'Heads' : 'Tails';
    return { toolType: 'coin', args, text: `The coin shows ${result.toLowerCase()}`, displayReplacement: `[🪙 Coin flip: ${result}]` };
}

// ─── Roll Dice ────────────────────────────────────────────────────────────────

interface RollGroup { count: number; sides: number; sign: 1 | -1 }

function parseRollExpression(expr: string): { groups: RollGroup[]; modifier: number; rolls: number[]; total: number } | null {
    const sanitized = expr.toLowerCase().trim()
        .replace(/\s*([+,-])\s*/g, '$1')
        .replace(/d\s+(?=\d)/g, 'd')
        .replace(/(\d)\s+(?=d\d)/g, '$1')
        .replace(/,/g, '+');
    // Dice and flat numbers joined by + or -, such as "2d6+3-1d4".
    if (!/^[+-]?(\d*d\d+|\d+)([+-](\d*d\d+|\d+))*$/.test(sanitized)) return null;
    const groups: RollGroup[] = [];
    let modifier = 0;
    for (const [, operator, countText, sidesText, flat] of sanitized.matchAll(/([+-]?)(?:(\d*)d(\d+)|(\d+))/g)) {
        const sign = operator === '-' ? -1 : 1;
        if (flat !== undefined) {
            modifier += sign * Number.parseInt(flat, 10);
            continue;
        }
        const count = countText ? Number.parseInt(countText, 10) : 1;
        const sides = Number.parseInt(sidesText, 10);
        if (count < 1 || sides < 1) return null;
        groups.push({ count, sides, sign });
    }
    if (groups.length === 0) return null;
    // Subtracted dice are listed as negative rolls, so the list adds up to the total.
    const allRolls: number[] = [];
    for (const group of groups) {
        for (let i = 0; i < group.count; i++) {
            allRolls.push(group.sign * (Math.floor(Math.random() * group.sides) + 1));
        }
    }
    const total = allRolls.reduce((sum, r) => sum + r, 0) + modifier;
    return { groups, modifier, rolls: allRolls, total };
}

export function executeDiceRoll(args: string): ToolResult {
    const pArgs = parsePythonArgs(args);
    let notation = pArgs.get(-1, 'notation', 'expr', 'expression');
    const kwSides = pArgs.getNumber(-1, 'sides', 'side', 's', 'max');
    const kwCount = pArgs.getNumber(-1, 'count', 'num', 'dice_count', 'n');
    const kwMod = pArgs.getNumber(-1, 'modifier', 'mod', 'plus');
    if (!notation && kwSides !== undefined) {
        const count = kwCount ?? 1;
        const modifier = kwMod ?? 0;
        const modSign = modifier > 0 ? `+${modifier}` : modifier < 0 ? `${modifier}` : '';
        notation = `${count}d${kwSides}${modSign}`;
    } else if (!notation && !pArgs.isJson && pArgs.positional.length === 1) {
        const p = pArgs.positional[0];
        if (/^\d+$/.test(p)) notation = `1d${p}`;
        else if (/^d\d+$/i.test(p)) notation = `1${p}`;
        else notation = p;
    } else if (!notation && !pArgs.isJson && pArgs.positional.length >= 2 && pArgs.positional.some(p => /\dd\d|^d\d/i.test(p))) {
        notation = pArgs.getText(0) ?? args; // spelled out with spaces, as in `2d6 - 1d4`
    } else if (!notation && !pArgs.isJson && pArgs.positional.length >= 2) {
        const count = pArgs.getNumber(0) ?? 1;
        const sides = pArgs.getNumber(1) ?? 6;
        const modifier = pArgs.getNumber(2) ?? 0;
        const modSign = modifier > 0 ? `+${modifier}` : modifier < 0 ? `${modifier}` : '';
        notation = `${count}d${sides}${modSign}`;
    } else if (!notation) {
        notation = '1d6';
    }
    const result = parseRollExpression(notation);
    if (!result) {
        return { toolType: 'dice', args, text: `[Error: Invalid dice notation. Usage: dice(sides=6), dice("2d6+3"), or dice(count, sides). Received: "${args}"]`, displayReplacement: '[Error: Invalid dice call]' };
    }
    const rollsStr = result.rolls.join(', ');
    const modStr = result.modifier > 0 ? ` + ${result.modifier}` : result.modifier < 0 ? ` - ${Math.abs(result.modifier)}` : '';
    const label = result.groups
        .map((g, i) => `${g.sign < 0 ? (i === 0 ? '-' : ' - ') : (i === 0 ? '' : ' + ')}${g.count}d${g.sides}`)
        .join('');
    const content = result.rolls.length > 1 ? `${result.total} (Rolls: [${rollsStr}])` : `${result.total}`;
    return { toolType: 'dice', args, text: content, displayReplacement: `[🎲 ${label}${modStr} → [${rollsStr}] = ${result.total}]` };
}

// ─── Random Number ────────────────────────────────────────────────────────────

function executeRandomNumber(args: string): ToolResult {
    const pArgs = parsePythonArgs(args);
    let min = pArgs.getNumber(0, 'min', 'start') ?? 1;
    let max = pArgs.getNumber(1, 'max', 'end', 'stop');
    const range = pArgs.isJson ? undefined : pArgs.getText(0)?.match(/^(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)$/);
    if (range) {
        min = Number(range[1]);
        max = Number(range[2]);
    } else if (max === undefined) {
        max = pArgs.getNumber(0, 'max', 'end') ?? 100;
        if (!pArgs.isJson && pArgs.positional.length === 1 && !pArgs.kwargs['min']) min = 1;
    }
    if (min > max) [min, max] = [max, min];
    const result = Math.floor(Math.random() * (max - min + 1)) + min;
    return { toolType: 'random_number', args, text: result.toString(), displayReplacement: `[🎲 Random(${min}-${max}): ${result}]` };
}

// ─── RNG Table ────────────────────────────────────────────────────────────────

function executeRng(args: string, _nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(-1, 'action')?.toLowerCase();
    const contexts = interactionData.contexts || [];
    if (action === 'list') {
        const tables = contexts
            .filter(c => c.text && /^\d+[-:]/.test(c.text || ''))
            .map(c => ({ table_context_id: c.id, name: c.name }));
        return { toolType: 'rng_table', args, text: JSON.stringify({ tables }), displayReplacement: `[🎲 ${tables.length} RNG table(s)]` };
    }
    const tableId = pArgs.get(0, 'table_context_id', 'table', 'context_id') || (!pArgs.isJson ? pArgs.positional.join(' ') : undefined);
    if (!tableId) {
        return helpResult('rng_table', 'table_context_id="..."', 'roll on a named RNG table defined in contexts');
    }
    const q = tableId.toLowerCase();
    const tableContext = contexts.find(c => c.id.toLowerCase() === q || c.id.toLowerCase().startsWith(q));
    if (!tableContext || !tableContext.text) {
        return { toolType: 'rng_table', args, text: `[Error: RNG table "${tableId}" not found in contexts]`, displayReplacement: '[Error: Table not found]' };
    }
    const lines = tableContext.text.split('\n').filter(Boolean);
    const entries: { min: number; max: number; result: string }[] = [];
    let globalMax = 0;
    for (const line of lines) {
        const rangeMatch = line.match(/^(\d+)\s*[-–]\s*(\d+)\s*[:=]\s*(.+)$/);
        const singleMatch = line.match(/^(\d+)\s*[:=]\s*(.+)$/);
        if (rangeMatch) {
            const min = Number.parseInt(rangeMatch[1], 10);
            const max = Number.parseInt(rangeMatch[2], 10);
            entries.push({ min, max, result: rangeMatch[3] });
            if (max > globalMax) globalMax = max;
        } else if (singleMatch) {
            const val = Number.parseInt(singleMatch[1], 10);
            entries.push({ min: val, max: val, result: singleMatch[2] });
            if (val > globalMax) globalMax = val;
        }
    }
    if (entries.length === 0) {
        return { toolType: 'rng_table', args, text: `[Error: RNG table "${tableContext.name}" has no valid entries]`, displayReplacement: '[Error: Empty table]' };
    }
    const roll = Math.floor(Math.random() * globalMax) + 1;
    const matched = entries.find(e => roll >= e.min && roll <= e.max);
    return {
        toolType: 'rng_table', args, text: matched ? matched.result : `Rolled ${roll}, no match`, displayReplacement: `[🎲 ${tableContext.name}: ${matched ? matched.result : 'no match'}]`
    };
}

// ─── Move ─────────────────────────────────────────────────────────────────────

function executeMove(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(-1, 'action')?.toLowerCase();
    const currentLocation = getCurrentLocation(interactionData, nextMessage.character, nextMessage.timelineId);
    if (action === 'list') {
        const reachable = getReachableLocationsByCharacter(interactionData, nextMessage.character, undefined, nextMessage.timelineId).map(l => ({
            location_id: l.id,
            name: l.name,
            locked: isLocationLocked(interactionData, l.id),
        }));
        return {
            toolType: 'move',
            args,
            text: JSON.stringify({ current_location_id: currentLocation?.id ?? null, current_location_name: currentLocation?.name ?? null, reachable_locations: reachable }),
            displayReplacement: `[🚶 ${reachable.length} reachable location(s)]`,
        };
    }
    const targetQuery = pArgs.get(0, 'location_id', 'location', 'target', 'destination', 'to') || (!pArgs.isJson ? pArgs.positional.join(' ') : undefined);
    const quietLeave = pArgs.getBoolean(-1, 'quiet_leave');
    const quietEnter = pArgs.getBoolean(-1, 'quiet_enter');
    if (!targetQuery) {
        return helpResult('move', 'location_id="...", quiet_leave=False, quiet_enter=False', 'move character to an adjacent location');
    }
    const targetLocation = resolveLocation(targetQuery, interactionData);
    if (!targetLocation) return { toolType: 'move', args, text: `[Error: Location "${targetQuery}" not found]`, displayReplacement: '[Error: Location not found]' };
    if (currentLocation && targetLocation.id === currentLocation.id) {
        return { toolType: 'move', args, text: `Already at "${targetLocation.name}".`, displayReplacement: `[🚶 Already at "${targetLocation.name}"]` };
    }
    const reachable = getReachableLocationsByCharacter(interactionData, nextMessage.character, undefined, nextMessage.timelineId);
    const isAdjacent = reachable.some(l => l.id === targetLocation.id);
    if (!isAdjacent) {
        if (isLocationLocked(interactionData, targetLocation.id)) {
            return { toolType: 'move', args, text: `[Error: Location "${targetLocation.name}" is locked]`, displayReplacement: '[Error: Location locked]' };
        }
        return { toolType: 'move', args, text: `[Error: Location "${targetLocation.name}" is not adjacent]`, displayReplacement: '[Error: Not adjacent]' };
    }
    appendPendingAction(nextMessage, {
        type: 'move',
        payload: {
            destinationLocationId: targetLocation.id,
            destinationLocationName: targetLocation.name,
            quietLeave: String(quietLeave),
            quietEnter: String(quietEnter),
        }
    });
    if (quietLeave) {
        return { toolType: 'move', args, text: '', displayReplacement: '' };
    }
    if (!currentLocation) {
        return {
            toolType: 'move',
            args,
            text: `${nextMessage.character.name} moved to "${targetLocation.name}".`,
            displayReplacement: `[🚶 Moved to "${targetLocation.name}"]`
        };
    }
    return {
        toolType: 'move',
        args,
        text: `${nextMessage.character.name} left "${currentLocation.name}".`,
        displayReplacement: `[🚶 Left "${currentLocation.name}"]`
    };
}

// ─── Transport ────────────────────────────────────────────────────────────────

function executeTransport(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase() || 'list';
    const transports = interactionData.transports || [];
    const currentLocation = getCurrentLocation(interactionData, nextMessage.character, nextMessage.timelineId);
    const currentLocId = currentLocation?.id;

    if (action === 'list') {
        const listPayload = transports.map(t => ({
            transport_id: t.id,
            name: t.name,
            location_id: getTransportCurrentLocationId(interactionData, t.id) ?? null,
            capacity: t.capacity,
        }));
        return {
            toolType: 'transport',
            args,
            text: JSON.stringify({ transports: listPayload }),
            displayReplacement: `[🛞 ${listPayload.length} transport(s)]`,
        };
    }

    if (action === 'status') {
        const transportQuery = pArgs.get(1, 'transport_id', 'transport', 'id');
        const coLocated = getCoLocatedTransports(interactionData, nextMessage.character, nextMessage.timelineId);
        if (transportQuery) {
            const targetTransport = resolveTransport(transportQuery, interactionData);
            if (!targetTransport) {
                return { toolType: 'transport', args, text: `[Error: Transport "${transportQuery}" not found]`, displayReplacement: '[Error: Transport not found]' };
            }
            const tLocId = getTransportCurrentLocationId(interactionData, targetTransport.id);
            if (!currentLocId || tLocId !== currentLocId) {
                return { toolType: 'transport', args, text: `[Error: Transport "${targetTransport.name}" is not at your current location]`, displayReplacement: '[Error: Transport not co-located]' };
            }
            const latestMsg = getLatestTransportMessage(interactionData, targetTransport.id);
            const liveEnergy = Math.round(getLiveTransportEnergy(interactionData, targetTransport) * 100) / 100;
            const statusObj = {
                transport_id: targetTransport.id,
                name: targetTransport.name,
                maximum_energy: targetTransport.maximumEnergy,
                current_energy: liveEnergy,
                is_locked: isTransportLocked(interactionData, targetTransport.id),
                attached_transport_ids: latestMsg?.attachedTransportIds || [],
            };
            return {
                toolType: 'transport',
                args,
                text: JSON.stringify(statusObj),
                displayReplacement: `[🛞 ${targetTransport.name}: ${liveEnergy}/${targetTransport.maximumEnergy} energy]`,
            };
        }
        const statuses = coLocated.map(t => {
            const latestMsg = getLatestTransportMessage(interactionData, t.id);
            const liveEnergy = Math.round(getLiveTransportEnergy(interactionData, t) * 100) / 100;
            return {
                transport_id: t.id,
                name: t.name,
                maximum_energy: t.maximumEnergy,
                current_energy: liveEnergy,
                is_locked: isTransportLocked(interactionData, t.id),
                attached_transport_ids: latestMsg?.attachedTransportIds || [],
            };
        });
        return {
            toolType: 'transport',
            args,
            text: JSON.stringify({ co_located_transports: statuses }),
            displayReplacement: `[🛞 ${statuses.length} co-located transport(s)]`,
        };
    }

    if (action === 'attach' || action === 'detach') {
        const transportQuery = pArgs.get(1, 'transport_id', 'transport', 'id');
        const targetTransportQuery = pArgs.get(2, 'target_transport_id', 'target', 'attached_transport_id');
        if (!transportQuery || !targetTransportQuery) {
            return helpResult('transport', 'action="attach|detach", transport_id="...", target_transport_id="..."', 'attach or detach co-located transports');
        }
        const pullingTransport = resolveTransport(transportQuery, interactionData);
        const targetTransport = resolveTransport(targetTransportQuery, interactionData);
        if (!pullingTransport) {
            return { toolType: 'transport', args, text: `[Error: Transport "${transportQuery}" not found]`, displayReplacement: '[Error: Transport not found]' };
        }
        if (!targetTransport) {
            return { toolType: 'transport', args, text: `[Error: Target transport "${targetTransportQuery}" not found]`, displayReplacement: '[Error: Target transport not found]' };
        }
        if (pullingTransport.id === targetTransport.id) {
            return { toolType: 'transport', args, text: '[Error: A transport cannot attach to itself]', displayReplacement: '[Error: Self-attach]' };
        }
        const pullingLocId = getTransportCurrentLocationId(interactionData, pullingTransport.id);
        const targetLocId = getTransportCurrentLocationId(interactionData, targetTransport.id);
        if (!currentLocId || pullingLocId !== currentLocId || targetLocId !== currentLocId) {
            return {
                toolType: 'transport',
                args,
                text: '[Error: Both transports must be co-located with you to attach or detach them]',
                displayReplacement: '[Error: Transports not co-located]',
            };
        }
        if (isTransportLocked(interactionData, pullingTransport.id) || isTransportLocked(interactionData, targetTransport.id)) {
            return {
                toolType: 'transport',
                args,
                text: '[Error: Both transports must be unlocked to attach or detach them]',
                displayReplacement: '[Error: Transport locked]',
            };
        }
        const prevMsg = getLatestTransportMessage(interactionData, pullingTransport.id);
        const currentAttached = prevMsg?.attachedTransportIds ? [...prevMsg.attachedTransportIds] : [];
        if (action === 'attach') {
            if (currentAttached.includes(targetTransport.id)) {
                return {
                    toolType: 'transport',
                    args,
                    text: `"${targetTransport.name}" is already attached to "${pullingTransport.name}".`,
                    displayReplacement: `[🛞 Already attached]`,
                };
            }
            const targetMsg = getLatestTransportMessage(interactionData, targetTransport.id);
            if (targetMsg?.attachedTransportIds?.includes(pullingTransport.id)) {
                return {
                    toolType: 'transport',
                    args,
                    text: `[Error: Cannot attach "${targetTransport.name}" because "${pullingTransport.name}" is already attached to it]`,
                    displayReplacement: '[Error: Circular attachment]',
                };
            }
            currentAttached.push(targetTransport.id);
        } else {
            const idx = currentAttached.indexOf(targetTransport.id);
            if (idx === -1) {
                return {
                    toolType: 'transport',
                    args,
                    text: `"${targetTransport.name}" is not attached to "${pullingTransport.name}".`,
                    displayReplacement: `[🛞 Not attached]`,
                };
            }
            currentAttached.splice(idx, 1);
        }
        const now = Date.now();
        const liveEnergy = getLiveTransportEnergy(interactionData, pullingTransport, now);
        const physicalLocks = getTransportPhysicalLockIds(interactionData, pullingTransport.id);
        const remoteLocks = getTransportRemoteLockIds(interactionData, pullingTransport.id);
        const timelineId = nextMessage.timelineId ?? prevMsg?.timelineId;
        const newTransportMsg = buildUpdatedTransportMessage(prevMsg, {
            locationId: pullingLocId,
            currentEnergy: liveEnergy,
            isLocked: false,
            physicallockIds: physicalLocks,
            remotelockIds: remoteLocks,
            attachedTransportIds: currentAttached,
            timelineId,
            firstCreatedTimestamp: now,
            lastUpdatedTimestamp: now,
        });
        appendTransportMessageToData(interactionData, pullingTransport.id, newTransportMsg);
        return {
            toolType: 'transport',
            args,
            text: action === 'attach'
                ? `Attached "${targetTransport.name}" to "${pullingTransport.name}".`
                : `Detached "${targetTransport.name}" from "${pullingTransport.name}".`,
            displayReplacement: action === 'attach'
                ? `[🛞 Attached "${targetTransport.name}" to "${pullingTransport.name}"]`
                : `[🛞 Detached "${targetTransport.name}" from "${pullingTransport.name}"]`,
        };
    }

    if (action === 'move') {
        const transportQuery = pArgs.get(1, 'transport_id', 'transport', 'id');
        const destQuery = pArgs.get(2, 'destination_location_id', 'location_id', 'destination', 'to');
        const rawPassengerIds = pArgs.getStringArray(3, 'passenger_ids', 'passengers');
        const quietLeave = pArgs.getBoolean(-1, 'quiet_leave');
        const quietEnter = pArgs.getBoolean(-1, 'quiet_enter');

        if (!transportQuery || !destQuery) {
            return helpResult('transport', 'action="move", transport_id="...", destination_location_id="...", passenger_ids=[]', 'travel via a co-located transport');
        }
        if (!currentLocation || !currentLocId) {
            return { toolType: 'transport', args, text: '[Error: Current character location unknown]', displayReplacement: '[Error: Unknown location]' };
        }
        const pullingTransport = resolveTransport(transportQuery, interactionData);
        if (!pullingTransport) {
            return { toolType: 'transport', args, text: `[Error: Transport "${transportQuery}" not found]`, displayReplacement: '[Error: Transport not found]' };
        }
        const transportLocId = getTransportCurrentLocationId(interactionData, pullingTransport.id);
        if (transportLocId !== currentLocId) {
            return { toolType: 'transport', args, text: `[Error: Transport "${pullingTransport.name}" is not at "${currentLocation.name}"]`, displayReplacement: '[Error: Transport not here]' };
        }
        if (isTransportLocked(interactionData, pullingTransport.id)) {
            return { toolType: 'transport', args, text: `[Error: Transport "${pullingTransport.name}" is locked]`, displayReplacement: '[Error: Transport locked]' };
        }
        const attachedTransports = getAttachedTransports(interactionData, pullingTransport);
        for (const attached of attachedTransports) {
            if (isTransportLocked(interactionData, attached.id)) {
                return {
                    toolType: 'transport',
                    args,
                    text: `[Error: Attached transport "${attached.name}" is locked]`,
                    displayReplacement: '[Error: Attached transport locked]',
                };
            }
        }
        const destLocation = resolveLocation(destQuery, interactionData);
        if (!destLocation) {
            return { toolType: 'transport', args, text: `[Error: Destination location "${destQuery}" not found]`, displayReplacement: '[Error: Destination not found]' };
        }
        if (destLocation.id === currentLocId) {
            return { toolType: 'transport', args, text: `Already at "${destLocation.name}".`, displayReplacement: `[🛞 Already at "${destLocation.name}"]` };
        }
        if (isLocationLocked(interactionData, destLocation.id)) {
            return { toolType: 'transport', args, text: `[Error: Destination location "${destLocation.name}" is locked]`, displayReplacement: '[Error: Destination locked]' };
        }
        const reachable = getReachableLocationsByCharacter(interactionData, nextMessage.character, undefined, nextMessage.timelineId);
        if (!reachable.some(l => l.id === destLocation.id)) {
            return { toolType: 'transport', args, text: `[Error: Destination "${destLocation.name}" is not reachable from "${currentLocation.name}"]`, displayReplacement: '[Error: Not reachable]' };
        }
        const selfTimelineId = normalizeTimelineId(nextMessage.timelineId);
        const validPassengers: ResolvedCharacterInstance[] = [];
        const seenPassengerKeys = new Set<string>();
        for (const pid of rawPassengerIds) {
            const resolvedInst = resolveCharacterInstance(pid, interactionData);
            if (!resolvedInst) {
                return { toolType: 'transport', args, text: `[Error: Passenger "${pid}" not found]`, displayReplacement: '[Error: Passenger not found]' };
            }
            const isExactSelf =
                resolvedInst.character.id === nextMessage.character.id &&
                resolvedInst.timelineId === selfTimelineId;
            if (isExactSelf || seenPassengerKeys.has(resolvedInst.instanceId)) {
                continue;
            }
            if (!isInstanceCoLocatedWith(interactionData, nextMessage.character, selfTimelineId, resolvedInst.character, resolvedInst.timelineId)) {
                return {
                    toolType: 'transport',
                    args,
                    text: `[Error: Passenger "${resolvedInst.displayName}" is not co-located at "${currentLocation.name}"]`,
                    displayReplacement: '[Error: Passenger not co-located]',
                };
            }
            seenPassengerKeys.add(resolvedInst.instanceId);
            validPassengers.push(resolvedInst);
        }
        const totalCapacity = getTotalTransportCapacity(interactionData, pullingTransport);
        const totalTravellers = 1 + validPassengers.length;
        if (totalTravellers > totalCapacity) {
            return {
                toolType: 'transport',
                args,
                text: `[Error: Total travellers (${totalTravellers}) exceeds combined transport capacity (${totalCapacity})]`,
                displayReplacement: '[Error: Capacity exceeded]',
            };
        }
        const distanceKm = computeMovementCost(currentLocId, destLocation.id, interactionData.locations || []);
        const requiredEnergy = computeTransportEnergyCost(interactionData, pullingTransport, distanceKm);
        const liveEnergy = getLiveTransportEnergy(interactionData, pullingTransport);
        if (requiredEnergy > liveEnergy) {
            return {
                toolType: 'transport',
                args,
                text: `[Error: Not enough transport energy. Needs ${Math.round(requiredEnergy * 100) / 100}, has ${Math.round(liveEnergy * 100) / 100}]`,
                displayReplacement: '[Error: Insufficient energy]',
            };
        }
        appendPendingAction(nextMessage, {
            type: 'transport',
            payload: {
                transportId: pullingTransport.id,
                transportName: pullingTransport.name,
                destinationLocationId: destLocation.id,
                destinationLocationName: destLocation.name,
                passengerIds: validPassengers.map(p => p.instanceId).join(','),
                quietLeave: String(quietLeave),
                quietEnter: String(quietEnter),
            },
        });
        if (quietLeave) {
            return { toolType: 'transport', args, text: '', displayReplacement: '' };
        }
        const passengerSuffix = validPassengers.length > 0
            ? ` with ${validPassengers.map(p => getActorPerspectiveName(nextMessage.character, nextMessage.timelineId, p.character, p.timelineId, interactionData)).join(', ')}`
            : '';
        return {
            toolType: 'transport',
            args,
            text: `${nextMessage.character.name} departed "${currentLocation.name}" in "${pullingTransport.name}"${passengerSuffix} toward "${destLocation.name}".`,
            displayReplacement: `[🛞 Departed in "${pullingTransport.name}" toward "${destLocation.name}"]`,
        };
    }

    return {
        toolType: 'transport',
        args,
        text: `[Error: Unknown transport action "${action}". Expected list, status, move, attach, or detach.]`,
        displayReplacement: '[Error: Unknown action]',
    };
}

// ─── Sleep Surface ────────────────────────────────────────────────────────────

function executeSleepSurface(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    let action = pArgs.get(0, 'action', 'command')?.toLowerCase() || 'sleep';
    let turns = pArgs.getNumber(1, 'turns', 'duration', 'count');
    if (!pArgs.isJson && action && !['sleep', 'wake', 'list'].includes(action) && /^\d+$/.test(action)) {
        turns = Number.parseInt(action, 10);
        action = 'sleep';
    }
    const selfTimelineId = normalizeTimelineId(nextMessage.timelineId);
    const name = nextMessage.character.name;
    if (action === 'list') {
        const targets = getCharacterTimelineInstances(interactionData)
            .filter(inst =>
                (inst.character.id === nextMessage.character.id && inst.timelineId === selfTimelineId) ||
                isInstanceCoLocatedWith(interactionData, nextMessage.character, selfTimelineId, inst.character, inst.timelineId))
            .map(inst => {
                const isSelf = inst.character.id === nextMessage.character.id && inst.timelineId === selfTimelineId;
                const latest = findLatestMessageFromInteractionData(interactionData, inst.character, undefined, inst.timelineId)?.message;
                const dur = isSelf ? (nextMessage.unconsciousDuration ?? latest?.unconsciousDuration) : latest?.unconsciousDuration;
                return {
                    character_id: formatCharacterInstanceId(inst.character.id, inst.timelineId),
                    name: formatCharacterInstanceName(inst.character.name, inst.timelineId),
                    is_unconscious: dur !== undefined && dur > 0,
                    unconscious_duration: dur ?? null,
                };
            });
        return { toolType: 'sleep_surface', args, text: JSON.stringify({ targets }), displayReplacement: `[😴 ${targets.length} target(s)]` };
    }
    const latest = findLatestMessageFromInteractionData(interactionData, nextMessage.character, undefined, selfTimelineId)?.message;
    const current = nextMessage.unconsciousDuration ?? latest?.unconsciousDuration;
    if (action === 'wake') {
        if (current === undefined || current <= 0) {
            return { toolType: 'sleep_surface', args, text: `${name} is already conscious.`, displayReplacement: `[😴 ${name} already conscious]` };
        }
        nextMessage.unconsciousDuration = 0;
        nextMessage.wakeReason = 'forced';
        return { toolType: 'sleep_surface', args, text: `${name} forced themselves awake.`, displayReplacement: `[😴 ${name} forced awake]` };
    }
    if (action !== 'sleep') {
        return { toolType: 'sleep_surface', args, text: `[Error: Unknown sleep_surface action "${action}". Expected sleep, wake, or list.]`, displayReplacement: '[Error: Unknown action]' };
    }
    if (current !== undefined && current > 0) {
        return { toolType: 'sleep_surface', args, text: `${name} is already asleep.`, displayReplacement: `[😴 ${name} already asleep]` };
    }
    if (turns === undefined || !Number.isInteger(turns) || turns < 1) {
        return helpResult('sleep_surface', 'action="sleep|wake|list", turns=1', 'sleep on a surface for a positive integer number of turns (self only)');
    }
    const r = getLiveTotalStaminaRatio(nextMessage.character, interactionData, selfTimelineId);
    const jitter = 0.8 + Math.random() * 0.4;          // ±20%
    const fatigueBias = 1 + 0.5 * (1 - r);             // up to +50% when exhausted
    const actual = Math.max(1, Math.round(turns * jitter * fatigueBias));
    nextMessage.unconsciousDuration = actual;
    return {
        toolType: 'sleep_surface', args,
        text: `${name} lies down to sleep, intending ${turns} turn(s). Their body expects about ${actual} turn(s) of rest.`,
        displayReplacement: `[😴 ${name} sleeps (~${actual} turn(s))]`,
    };
}

const DURATION_UNIT_MS: Record<string, number> = { w: 604_800_000, d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000 };

function parseDurationToMs(input: string): number | null {
    const trimmed = input.trim().toLowerCase();
    // A bare number is a count of seconds.
    if (/^\d*\.?\d+$/.test(trimmed)) return Math.round(Number(trimmed) * 1000) || null;
    let totalMs = 0;
    const leftover = trimmed.replace(
        /(\d*\.?\d+)\s*(weeks?|wks?|w|days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])/g,
        (_match, amount: string, unit: string) => {
            totalMs += Number(amount) * DURATION_UNIT_MS[unit[0]];
            return '';
        },
    );
    // A number left over means part of the duration was not understood, so don't guess.
    return /\d/.test(leftover) ? null : Math.round(totalMs) || null;
}

const DURATION_UNIT = '(?:weeks?|wks?|w|days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)';
const UNIT_WORD = new RegExp(`^${DURATION_UNIT}$`, 'i');
const COMPACT_DURATION = new RegExp(`^(?:\\d*\\.?\\d+${DURATION_UNIT}(?![a-z]))+$`, 'i');

/**
 * Takes a duration argument that may have been typed as several words, such as `5 minutes`
 * or `1h 30m`. `count` says how many words it used, so the next argument starts after them.
 */
function readDuration(pArgs: ArgAccessor, index: number, ...names: string[]): { text: string | undefined; count: number } {
    const named = pArgs.get(-1, ...names);
    if (named !== undefined) return { text: named, count: 1 };
    const words = pArgs.positional;
    const partLength = (at: number): number => {
        if (COMPACT_DURATION.test(words[at] ?? '')) return 1;
        return /^\d*\.?\d+$/.test(words[at] ?? '') && UNIT_WORD.test(words[at + 1] ?? '') ? 2 : 0;
    };
    let end = index;
    for (;;) {
        // `1 hour and 30 minutes`
        const skip = end > index && words[end]?.toLowerCase() === 'and' && partLength(end + 1) > 0 ? 1 : 0;
        const length = partLength(end + skip);
        if (length === 0) break;
        end += skip + length;
    }
    // Anything else, such as `90` (seconds) or a quoted `"5 minutes"`, is a single word.
    if (end === index) return { text: words[index], count: 1 };
    return { text: words.slice(index, end).join(' '), count: end - index };
}

function formatDuration(ms: number): string {
    const totalSeconds = Math.floor(Math.abs(ms) / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const parts: string[] = [];
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0) parts.push(`${minutes}m`);
    if (seconds > 0 || parts.length === 0) parts.push(`${seconds}s`);
    return parts.join(' ');
}

// ─── Timer ────────────────────────────────────────────────────────────────────

function executeTimer(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase();
    if (!action) {
        return helpResult('timer', 'action="set|check|delete|list", name="...", duration="..."', 'manage countdown timers');
    }
    const activeActions = resolveActiveToolActions(nextMessage, interactionData);
    const timers = activeActions.timers ? [...activeActions.timers] : [];
    const now = Date.now();
    switch (action) {
        case 'set': {
            const name = pArgs.get(1, 'name', 'timer_name');
            const duration = readDuration(pArgs, 2, 'duration', 'time', 'len');
            const durationMs = duration.text ? parseDurationToMs(duration.text) : null;
            // Nothing follows a timer's duration, so leftover words mean it was not understood.
            const leftOver = pArgs.get(-1, 'duration', 'time', 'len') === undefined && pArgs.positional.length > 2 + duration.count;
            if (!name || !durationMs || leftOver) {
                return { toolType: 'timer', args, text: '[Error: timer(action="set", name="...", duration="...") requires name and duration]', displayReplacement: '[Error: Usage]' };
            }
            const filtered = timers.filter(t => t.name.toLowerCase() !== name.toLowerCase());
            filtered.push({ name, targetTimestamp: now + durationMs });
            activeActions.timers = filtered;
            nextMessage.activeToolActions = activeActions;
            return { toolType: 'timer', args, text: `Timer "${name}" set for ${formatDuration(durationMs)}.`, displayReplacement: `[⏱️ Timer "${name}" set]` };
        }
        case 'check': {
            const name = pArgs.get(1, 'name')?.toLowerCase();
            if (name) {
                const timer = timers.find(t => t.name.toLowerCase() === name);
                if (!timer) return { toolType: 'timer', args, text: `No timer named "${name}".`, displayReplacement: '[⏱️ No timer]' };
                const remaining = timer.targetTimestamp - now;
                return { toolType: 'timer', args, text: remaining <= 0 ? `Timer "${timer.name}" EXPIRED.` : `${timer.name}: ${formatDuration(remaining)} remaining.`, displayReplacement: `[⏱️ "${timer.name}": ${remaining <= 0 ? 'EXPIRED' : formatDuration(remaining)}]` };
            }
            if (timers.length === 0) return { toolType: 'timer', args, text: 'No active timers.', displayReplacement: '[⏱️ No timers]' };
            return { toolType: 'timer', args, text: timers.map(t => `${t.name}: ${formatDuration(t.targetTimestamp - now)}`).join('\n'), displayReplacement: `[⏱️ ${timers.length} timer(s)]` };
        }
        case 'delete': {
            const name = pArgs.get(1, 'name')?.toLowerCase();
            const idx = timers.findIndex(t => t.name.toLowerCase() === name);
            if (idx === -1) return { toolType: 'timer', args, text: `No timer named "${name}".`, displayReplacement: '[⏱️ Not found]' };
            timers.splice(idx, 1);
            activeActions.timers = timers;
            nextMessage.activeToolActions = activeActions;
            return { toolType: 'timer', args, text: `Timer "${name}" deleted.`, displayReplacement: `[⏱️ Deleted "${name}"]` };
        }
        case 'list': {
            if (timers.length === 0) return { toolType: 'timer', args, text: 'No active timers.', displayReplacement: '[⏱️ No timers]' };
            return { toolType: 'timer', args, text: timers.map(t => `${t.name}: ${formatDuration(t.targetTimestamp - now)}`).join('\n'), displayReplacement: `[⏱️ ${timers.length} timer(s)]` };
        }
        default:
            return { toolType: 'timer', args, text: `[Error: Unknown timer action "${action}"]`, displayReplacement: '[Error: Unknown action]' };
    }
}

// ─── Stopwatch ────────────────────────────────────────────────────────────────

function executeStopwatch(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase();
    const name = pArgs.get(1, 'name', 'stopwatch_name');
    if (!action) {
        return helpResult('stopwatch', 'action="start|stop|pause|resume|reset|check|list", name="..."', 'manage stopwatch counters');
    }
    const activeActions = resolveActiveToolActions(nextMessage, interactionData);
    const stopwatches = activeActions.stopwatches ? [...activeActions.stopwatches] : [];
    const now = Date.now();
    switch (action) {
        case 'start': {
            if (!name) return { toolType: 'stopwatch', args, text: '[Error: stopwatch(action="start", name="...") requires name]', displayReplacement: '[Error: Usage]' };
            const filtered = stopwatches.filter(s => s.name.toLowerCase() !== name.toLowerCase());
            filtered.push({ name, startTimestamp: now });
            activeActions.stopwatches = filtered;
            nextMessage.activeToolActions = activeActions;
            return { toolType: 'stopwatch', args, text: `Stopwatch "${name}" started.`, displayReplacement: `[⏱️ Started "${name}"]` };
        }
        case 'pause': {
            const sw = stopwatches.find(s => s.name.toLowerCase() === name?.toLowerCase());
            if (!sw) return { toolType: 'stopwatch', args, text: `No stopwatch named "${name}".`, displayReplacement: '[⏱️ Not found]' };
            if (sw.pausedElapsedMs === undefined) {
                sw.pausedElapsedMs = now - sw.startTimestamp;
                activeActions.stopwatches = stopwatches;
                nextMessage.activeToolActions = activeActions;
            }
            return { toolType: 'stopwatch', args, text: `Stopwatch "${name}" paused at ${formatDuration(sw.pausedElapsedMs)}.`, displayReplacement: `[⏱️ Paused "${name}"]` };
        }
        case 'resume': {
            const sw = stopwatches.find(s => s.name.toLowerCase() === name?.toLowerCase());
            if (!sw) return { toolType: 'stopwatch', args, text: `No stopwatch named "${name}".`, displayReplacement: '[⏱️ Not found]' };
            if (sw.pausedElapsedMs !== undefined) {
                sw.startTimestamp = now - sw.pausedElapsedMs;
                delete sw.pausedElapsedMs;
                activeActions.stopwatches = stopwatches;
                nextMessage.activeToolActions = activeActions;
            }
            return { toolType: 'stopwatch', args, text: `Stopwatch "${name}" resumed.`, displayReplacement: `[⏱️ Resumed "${name}"]` };
        }
        case 'reset': {
            const sw = stopwatches.find(s => s.name.toLowerCase() === name?.toLowerCase());
            if (!sw) return { toolType: 'stopwatch', args, text: `No stopwatch named "${name}".`, displayReplacement: '[⏱️ Not found]' };
            sw.startTimestamp = now;
            delete sw.pausedElapsedMs;
            activeActions.stopwatches = stopwatches;
            nextMessage.activeToolActions = activeActions;
            return { toolType: 'stopwatch', args, text: `Stopwatch "${name}" reset.`, displayReplacement: `[⏱️ Reset "${name}"]` };
        }
        case 'stop': {
            const idx = stopwatches.findIndex(s => s.name.toLowerCase() === name?.toLowerCase());
            if (idx === -1) return { toolType: 'stopwatch', args, text: `No stopwatch named "${name}".`, displayReplacement: '[⏱️ Not found]' };
            const sw = stopwatches[idx];
            const elapsed = sw.pausedElapsedMs !== undefined ? sw.pausedElapsedMs : now - sw.startTimestamp;
            stopwatches.splice(idx, 1);
            activeActions.stopwatches = stopwatches;
            nextMessage.activeToolActions = activeActions;
            return { toolType: 'stopwatch', args, text: `Stopwatch "${name}" stopped at ${formatDuration(elapsed)}.`, displayReplacement: `[⏱️ Stopped at ${formatDuration(elapsed)}]` };
        }
        case 'check':
        case 'list': {
            if (name) {
                const sw = stopwatches.find(s => s.name.toLowerCase() === name.toLowerCase());
                if (!sw) return { toolType: 'stopwatch', args, text: `No stopwatch named "${name}".`, displayReplacement: '[⏱️ Not found]' };
                const elapsed = sw.pausedElapsedMs !== undefined ? sw.pausedElapsedMs : now - sw.startTimestamp;
                return { toolType: 'stopwatch', args, text: `${sw.name}: ${formatDuration(elapsed)}`, displayReplacement: `[⏱️ ${formatDuration(elapsed)}]` };
            }
            return { toolType: 'stopwatch', args, text: stopwatches.map(s => `${s.name}: ${formatDuration(s.pausedElapsedMs !== undefined ? s.pausedElapsedMs : now - s.startTimestamp)}`).join('\n') || 'No stopwatches', displayReplacement: `[⏱️ ${stopwatches.length} stopwatch(es)]` };
        }
        default:
            return { toolType: 'stopwatch', args, text: `[Error: Unknown stopwatch action "${action}"]`, displayReplacement: '[Error: Unknown action]' };
    }
}

// ─── Schedule ─────────────────────────────────────────────────────────────────

function executeSchedule(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase();
    if (!action) {
        return helpResult('schedule', 'action="set|set_repeat|cancel|cancel_all|list", name="...", duration="...", action_desc="..."', 'schedule automated actions');
    }
    const activeActions = resolveActiveToolActions(nextMessage, interactionData);
    const schedules = activeActions.schedules ? [...activeActions.schedules] : [];
    const now = Date.now();
    switch (action) {
        case 'set': {
            const name = pArgs.get(1, 'name', 'schedule_name');
            const duration = readDuration(pArgs, 2, 'duration', 'time', 'interval');
            const durationMs = duration.text ? parseDurationToMs(duration.text) : null;
            const desc = pArgs.getRest(2 + duration.count, 'action_desc', 'desc', 'do', 'event', 'text');
            if (!name || !durationMs || !desc) {
                return { toolType: 'schedule', args, text: '[Error: schedule(action="set", name="...", duration="...", action_desc="...") requires all parameters]', displayReplacement: '[Error: Usage]' };
            }
            const filtered = schedules.filter(s => s.name.toLowerCase() !== name.toLowerCase());
            filtered.push({ name, triggerTimestamp: now + durationMs, action: desc });
            activeActions.schedules = filtered;
            nextMessage.activeToolActions = activeActions;
            return { toolType: 'schedule', args, text: `Scheduled "${name}" in ${formatDuration(durationMs)}: ${desc}`, displayReplacement: `[📅 Scheduled "${name}"]` };
        }
        case 'set_repeat': {
            const name = pArgs.get(1, 'name', 'schedule_name');
            const duration = readDuration(pArgs, 2, 'interval', 'duration', 'time');
            const intervalMs = duration.text ? parseDurationToMs(duration.text) : null;
            const desc = pArgs.getRest(2 + duration.count, 'action_desc', 'desc', 'do', 'event', 'text');
            if (!name || !intervalMs || !desc) {
                return { toolType: 'schedule', args, text: '[Error: schedule(action="set_repeat", name="...", interval="...", action_desc="...") requires all parameters]', displayReplacement: '[Error: Usage]' };
            }
            const filtered = schedules.filter(s => s.name.toLowerCase() !== name.toLowerCase());
            filtered.push({ name, triggerTimestamp: now + intervalMs, action: desc, repeatIntervalMs: intervalMs });
            activeActions.schedules = filtered;
            nextMessage.activeToolActions = activeActions;
            return { toolType: 'schedule', args, text: `Repeating schedule "${name}" every ${formatDuration(intervalMs)}: ${desc}`, displayReplacement: `[📅 Repeat "${name}"]` };
        }
        case 'cancel': {
            const name = pArgs.get(1, 'name')?.toLowerCase();
            const idx = schedules.findIndex(s => s.name.toLowerCase() === name);
            if (idx === -1) return { toolType: 'schedule', args, text: `No schedule named "${name}".`, displayReplacement: '[📅 Not found]' };
            schedules.splice(idx, 1);
            activeActions.schedules = schedules;
            nextMessage.activeToolActions = activeActions;
            return { toolType: 'schedule', args, text: `Cancelled "${name}".`, displayReplacement: `[📅 Cancelled "${name}"]` };
        }
        case 'cancel_all': {
            activeActions.schedules = [];
            nextMessage.activeToolActions = activeActions;
            return { toolType: 'schedule', args, text: 'Cancelled all schedules.', displayReplacement: '[📅 Cancelled all]' };
        }
        case 'list': {
            return { toolType: 'schedule', args, text: schedules.map(s => `${s.name}: ${formatDuration(s.triggerTimestamp - now)} remaining -> ${s.action}${s.repeatIntervalMs ? ` (repeats every ${formatDuration(s.repeatIntervalMs)})` : ''}`).join('\n') || 'No schedules', displayReplacement: `[📅 ${schedules.length} schedule(s)]` };
        }
        default:
            return { toolType: 'schedule', args, text: `[Error: Unknown schedule action "${action}"]`, displayReplacement: '[Error: Unknown action]' };
    }
}

// ─── Calculator ───────────────────────────────────────────────────────────────

function executeCalculator(args: string): ToolResult {
    const pArgs = parsePythonArgs(args);
    const expression = pArgs.getText(0, 'expression', 'expr', 'math');
    if (!expression) {
        return helpResult('calculator', 'expression="..."', 'evaluate mathematical expression');
    }
    try {
        if (!/^[\d\s+\-*/().,%^eE]+$/.test(expression)) {
            return { toolType: 'calculator', args, text: '[Error: Invalid math characters]', displayReplacement: '[Error: Invalid characters]' };
        }
        const evaluable = expression
            .replace(/(?<![\d.,])\d{1,3}(?:,\d{3})+(?![\d,])/g, grouped => grouped.replace(/,/g, ''))
            .replace(/\^/g, '**');
        if (evaluable.includes(',')) {
            return { toolType: 'calculator', args, text: '[Error: Commas are only allowed as thousands separators, as in 2,500]', displayReplacement: '[Error: Invalid characters]' };
        }
        const result = new Function(`"use strict"; return (${evaluable})`)();
        if (typeof result !== 'number' || !Number.isFinite(result)) {
            return { toolType: 'calculator', args, text: '[Error: Non-finite calculation result]', displayReplacement: '[Error: Invalid result]' };
        }
        const formatted = Number.isInteger(result) ? result.toString() : Number.parseFloat(result.toFixed(8)).toString();
        return { toolType: 'calculator', args, text: formatted, displayReplacement: formatted };
    } catch (e) {
        return { toolType: 'calculator', args, text: `[Error: ${(e as Error).message}]`, displayReplacement: '[Error: Math error]' };
    }
}

// ─── Web ──────────────────────────────────────────────────────────────────────

async function executeWeb(
    args: string,
    _nextMessage: BaseMessage,
    _interactionData: InteractionData,
    context: ToolExecutionContext,
): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const input = pArgs.getText(0, 'url_or_search_query', 'query_or_url', 'query', 'url', 'search');
    if (!input) return helpResult('web', 'url_or_search_query="..."', 'search the web or fetch a URL');
    if (context.signal?.aborted) {
        return { toolType: 'web', args, text: '[Error: Fetch aborted]', displayReplacement: '[Error: Fetch failed]' };
    }
    try {
        const isDirectUrl = /^https?:\/\//i.test(input);
        const urlToFetch = isDirectUrl ? input : buildSearchUrl([input]);
        const results = await fetchLinkContent(urlToFetch, {
            maxDepth: 0,
            cacheTimeToLiveMs: 5 * 60 * 1000,
            fetchMode: 'extract',
            includeImages: false,
            signal: context.signal,
        });
        const valid = results.filter(r => !r.error && r.text.length > 0);
        if (valid.length === 0) {
            return { toolType: 'web', args, text: `[Error: ${results[0]?.error || 'No content retrieved'}]`, displayReplacement: '[Error: Fetch failed]' };
        }
        return { toolType: 'web', args, text: valid[0].text, displayReplacement: `[🌍 Fetched: "${input}"]` };
    } catch (e) {
        return { toolType: 'web', args, text: `[Error: ${(e as Error).message}]`, displayReplacement: '[Error: Web error]' };
    }
}

// ─── Lookup ───────────────────────────────────────────────────────────────────

function executeLookup(args: string, _nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const query = pArgs.getText(0, 'keyword', 'query', 'search', 'text')?.toLowerCase();
    if (!query) {
        return helpResult('lookup', 'keyword="..."', 'search contexts, transports, events, and world lore for keywords');
    }
    const matches: string[] = [];
    for (const ctx of interactionData.contexts || []) {
        const search = `${ctx.name} ${ctx.text} ${ctx.description}`.toLowerCase();
        if (search.includes(query)) {
            matches.push(`[${ctx.name}]: ${(ctx.text || ctx.description || '').slice(0, 150)}...`);
        }
    }
    for (const tr of interactionData.transports || []) {
        const trAny = tr as Transport & { text?: string };
        const search = `${tr.name} ${trAny.text || ''} ${tr.description || ''}`.toLowerCase();
        if (search.includes(query)) {
            matches.push(`[Transport - ${tr.name}]: ${(trAny.text || tr.description || '').slice(0, 150)}...`);
        }
    }
    for (const ev of interactionData.events || []) {
        const search = `${ev.name} ${ev.text || ''} ${ev.description || ''}`.toLowerCase();
        if (search.includes(query)) {
            matches.push(`[Event - ${ev.name}]: ${(ev.text || ev.description || '').slice(0, 150)}...`);
        }
    }
    return { toolType: 'lookup', args, text: matches.join('\n') || `No results for "${query}"`, displayReplacement: `[🔍 ${matches.length} result(s)]` };
}

// ─── Map ──────────────────────────────────────────────────────────────────────

function executeMap(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(-1, 'action')?.toLowerCase();
    if (action === 'list') {
        const locs = (interactionData.locations || []).map(l => ({ location_id: l.id, name: l.name }));
        return { toolType: 'map', args, text: JSON.stringify({ locations: locs }), displayReplacement: `[🗺️ ${locs.length} location(s)]` };
    }
    const targetQuery = pArgs.get(0, 'to_location_id', 'target_location_id', 'target', 'to', 'destination');
    const fromQuery = pArgs.get(1, 'from_location_id', 'from', 'source');
    if (!targetQuery) {
        return helpResult('map', 'to="...", from="..."', 'calculate distance between locations');
    }
    let fromLoc: Location | undefined;
    let toLoc: Location | undefined;
    if (fromQuery) {
        fromLoc = resolveLocation(fromQuery, interactionData);
        toLoc = resolveLocation(targetQuery, interactionData);
    } else {
        fromLoc = getCurrentLocation(interactionData, nextMessage.character, nextMessage.timelineId);
        toLoc = resolveLocation(targetQuery, interactionData);
    }
    if (!fromLoc || !toLoc) return { toolType: 'map', args, text: '[Error: Locations not found]', displayReplacement: '[Error: Locations not found]' };
    if (fromLoc.id === toLoc.id) return { toolType: 'map', args, text: `Already at "${toLoc.name}".`, displayReplacement: `[🗺️ Already at "${toLoc.name}"]` };
    let distanceKm = fromLoc.locationIdDistances?.[toLoc.id];
    if (distanceKm === undefined && fromLoc.latitude !== undefined && fromLoc.longitude !== undefined && toLoc.latitude !== undefined && toLoc.longitude !== undefined) {
        const R = 6371;
        const dLat = (toLoc.latitude - fromLoc.latitude) * Math.PI / 180;
        const dLon = (toLoc.longitude - fromLoc.longitude) * Math.PI / 180;
        const a = Math.sin(dLat / 2) ** 2 + Math.cos(fromLoc.latitude * Math.PI / 180) * Math.cos(toLoc.latitude * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
        distanceKm = R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }
    if (distanceKm === undefined) return { toolType: 'map', args, text: '[Error: Distance cannot be determined]', displayReplacement: '[Error: Unknown distance]' };
    const rounded = Math.round(distanceKm * 10) / 10;
    return { toolType: 'map', args, text: `Distance: ${rounded} km.`, displayReplacement: `[🗺️ ${fromLoc.name} -> ${toLoc.name}: ${rounded} km]` };
}

// ─── Audio ────────────────────────────────────────────────────────────────────

function executeAudio(args: string, _nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase();
    const tracks = interactionData.audioTracks || useRuntimeStore.getState().allAudioTracks || [];
    if (!action) {
        return helpResult('audio', 'action="play|stop", track_id="..."', 'manage background audio playback');
    }
    if (action === 'list') {
        const list = tracks.map(t => ({ track_id: t.id, name: t.name, category: t.audioCategory }));
        return { toolType: 'audio', args, text: JSON.stringify({ audio_tracks: list }), displayReplacement: `[🔊 ${list.length} track(s)]` };
    }
    const trackId = pArgs.get(1, 'track_id', 'track', 'name') || (!pArgs.isJson ? pArgs.positional.slice(1).join(' ') : undefined);
    const q = trackId ? trackId.toLowerCase() : '';
    const track = trackId ? tracks.find(t => t.id.toLowerCase() === q || t.id.toLowerCase().startsWith(q)) : undefined;
    const audioEngine = getAudioEngine();
    if (action === 'play') {
        if (!track) return { toolType: 'audio', args, text: `[Error: Track "${trackId}" not found]`, displayReplacement: '[Error: Track not found]' };
        audioEngine.startTrack(track);
        return { toolType: 'audio', args, text: `Playing "${track.name}".`, displayReplacement: `[🔊 Playing "${track.name}"]` };
    }
    if (action === 'stop') {
        if (track) audioEngine.stopTrack(track.id);
        return { toolType: 'audio', args, text: track ? `Stopped "${track.name}".` : 'Stopped audio.', displayReplacement: `[🔇 Stopped audio]` };
    }
    return { toolType: 'audio', args, text: `[Error: Unknown audio action "${action}"]`, displayReplacement: '[Error: Unknown action]' };
}

// ─── Note ─────────────────────────────────────────────────────────────────────

function executeNote(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase();
    if (!action) {
        return helpResult('note', 'action="set|get|delete|list", key="...", text="..."', 'manage persistent character notes');
    }
    const activeActions = resolveActiveToolActions(nextMessage, interactionData);
    const notes = activeActions.notes ? { ...activeActions.notes } : {};
    switch (action) {
        case 'set': {
            const key = pArgs.get(1, 'key', 'name');
            const text = pArgs.getRest(2, 'text', 'content', 'value');
            if (!key || !text) return { toolType: 'note', args, text: '[Error: note(action="set", key="...", text="...") requires key and text]', displayReplacement: '[Error: Usage]' };
            notes[key] = text;
            activeActions.notes = notes;
            nextMessage.activeToolActions = activeActions;
            return { toolType: 'note', args, text: `Saved note "${key}".`, displayReplacement: `[📝 Note: "${key}"]` };
        }
        case 'get': {
            const key = pArgs.get(1, 'key', 'name');
            return { toolType: 'note', args, text: (key && notes[key]) || `Note "${key}" not found.`, displayReplacement: `[📝 Note "${key}"]` };
        }
        case 'delete': {
            const key = pArgs.get(1, 'key', 'name');
            if (key) delete notes[key];
            activeActions.notes = notes;
            nextMessage.activeToolActions = activeActions;
            return { toolType: 'note', args, text: `Deleted note "${key}".`, displayReplacement: `[📝 Deleted "${key}"]` };
        }
        case 'list': {
            const entries = Object.entries(notes).map(([k, v]) => `${k}: ${v}`);
            return { toolType: 'note', args, text: entries.join('\n') || 'No notes', displayReplacement: `[📝 ${entries.length} note(s)]` };
        }
        default:
            return { toolType: 'note', args, text: `[Error: Unknown note action "${action}"]`, displayReplacement: '[Error: Unknown action]' };
    }
}

// ─── Inventory ────────────────────────────────────────────────────────────────

function executeInventory(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase();
    if (!action) {
        return helpResult('inventory', 'action="list|add|remove|set", item="...", qty=1, value=None', 'manage character inventory items');
    }
    const latest = findLatestMessageFromInteractionData(interactionData, nextMessage.character, undefined, nextMessage.timelineId);
    const inventory: Inventory = nextMessage.inventory
        ? { ...nextMessage.inventory }
        : (latest?.message?.inventory ? { ...latest.message.inventory } : {});
    switch (action) {
        case 'list': {
            const items = Object.entries(inventory).map(([k, v]) => `${k}: ${v}`);
            return { toolType: 'inventory', args, text: items.join('\n') || 'Empty inventory', displayReplacement: `[📦 ${items.length} item(s)]` };
        }
        case 'add': {
            const item = pArgs.get(1, 'item', 'name');
            const qty = pArgs.getNumber(2, 'qty', 'quantity', 'count') ?? 1;
            if (!item) return { toolType: 'inventory', args, text: '[Error: inventory(action="add", item="...", qty=1) requires item]', displayReplacement: '[Error: Usage]' };
            // Adding a negative amount would remove, and removing one would add.
            if (!(qty > 0)) return { toolType: 'inventory', args, text: `[Error: qty must be more than 0, got ${qty}]`, displayReplacement: '[Error: Bad quantity]' };
            const current = typeof inventory[item] === 'number' ? (inventory[item] as number) : 0;
            inventory[item] = current + qty;
            nextMessage.inventory = inventory;
            return { toolType: 'inventory', args, text: `Added ${qty}x "${item}".`, displayReplacement: `[📦 +${qty} ${item}]` };
        }
        case 'remove': {
            const item = pArgs.get(1, 'item', 'name');
            const qty = pArgs.getNumber(2, 'qty', 'quantity', 'count') ?? 1;
            if (!item) return { toolType: 'inventory', args, text: '[Error: inventory(action="remove", item="...", qty=1) requires item]', displayReplacement: '[Error: Usage]' };
            if (!(qty > 0)) return { toolType: 'inventory', args, text: `[Error: qty must be more than 0, got ${qty}]`, displayReplacement: '[Error: Bad quantity]' };
            const current = typeof inventory[item] === 'number' ? (inventory[item] as number) : 0;
            if (current <= qty) delete inventory[item]; else inventory[item] = current - qty;
            nextMessage.inventory = inventory;
            return { toolType: 'inventory', args, text: `Removed ${qty}x "${item}".`, displayReplacement: `[📦 -${qty} ${item}]` };
        }
        case 'set': {
            const item = pArgs.get(1, 'item', 'name');
            const val = pArgs.getValue(2, 'value', 'val', 'qty');
            if (!item || val === undefined) return { toolType: 'inventory', args, text: '[Error: inventory(action="set", item="...", value=...) requires item and value]', displayReplacement: '[Error: Usage]' };
            inventory[item] = typeof rawValToInventory(val) === 'number' ? Number(val) : String(val);
            nextMessage.inventory = inventory;
            return { toolType: 'inventory', args, text: `Set "${item}" to ${val}.`, displayReplacement: `[📦 Set ${item}]` };
        }
        default:
            return { toolType: 'inventory', args, text: `[Error: Unknown inventory action "${action}"]`, displayReplacement: '[Error: Unknown action]' };
    }
}

function rawValToInventory(val: unknown): string | number {
    if (typeof val === 'number') return val;
    const s = String(val);
    return Number.isNaN(Number(s)) ? s : Number(s);
}

// ─── Trade ────────────────────────────────────────────────────────────────────

function parseItemList(input: string): Record<string, number> {
    const res: Record<string, number> = {};
    const tokens = input.split(',').filter(Boolean);
    for (const token of tokens) {
        const parts = token.split(':');
        const name = parts[0];
        const qty = parts[1] ? Number(parts[1]) : 1;
        if (name) res[name] = Number.isNaN(qty) ? 1 : qty;
    }
    return res;
}

function countItem(inventory: Inventory, item: string): number {
    const held = inventory[item];
    return typeof held === 'number' ? held : 0;
}

/** Adds (`sign` 1) or takes away (`sign` -1) every listed item. Nothing is kept at zero. */
function changeItems(inventory: Inventory, items: Record<string, number>, sign: 1 | -1): void {
    for (const [item, qty] of Object.entries(items)) {
        const next = countItem(inventory, item) + sign * qty;
        if (next > 0) inventory[item] = next; else delete inventory[item];
    }
}

function executeTrade(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase();
    if (!action) return helpResult('trade', 'action="give|take|offer|accept|decline|list_offers", ...', 'transfer items or manage trade offers');
    if (action === 'list_characters') {
        const chars = listSessionCharacterInstances(interactionData);
        return { toolType: 'trade', args, text: JSON.stringify({ characters: chars }), displayReplacement: `[🤝 ${chars.length} character(s)]` };
    }
    const latest = findLatestMessageFromInteractionData(interactionData, nextMessage.character, undefined, nextMessage.timelineId);
    const myInv: Inventory = nextMessage.inventory
        ? { ...nextMessage.inventory }
        : (latest?.message?.inventory ? { ...latest.message.inventory } : {});
    const activeActions = resolveActiveToolActions(nextMessage, interactionData);
    const offers = activeActions.tradeOffers ? [...activeActions.tradeOffers] : [];

    if (action === 'give') {
        const targetQuery = pArgs.get(1, 'target_character_id', 'target', 'character_id', 'character', 'to');
        const item = pArgs.get(2, 'item', 'name');
        const qty = pArgs.getNumber(3, 'qty', 'quantity', 'count') ?? 1;
        if (!targetQuery || !item) {
            return { toolType: 'trade', args, text: '[Error: trade(action="give", target="...", item="...", qty=1) requires target and item]', displayReplacement: '[Error: Usage]' };
        }
        if (!(qty > 0)) return { toolType: 'trade', args, text: `[Error: qty must be more than 0, got ${qty}]`, displayReplacement: '[Error: Bad quantity]' };
        const targetInst = resolveCharacterInstance(targetQuery, interactionData);
        if (!targetInst) return { toolType: 'trade', args, text: `[Error: Character "${targetQuery}" not found]`, displayReplacement: '[Error: Target not found]' };
        const targetLatest = findLatestMessageFromInteractionData(interactionData, targetInst.character, undefined, targetInst.timelineId);
        if (!targetLatest) return { toolType: 'trade', args, text: `[Error: Target has no message history]`, displayReplacement: '[Error: Target missing]' };
        const targetInv: Inventory = targetLatest.message.inventory ? { ...targetLatest.message.inventory } : {};
        const myQty = typeof myInv[item] === 'number' ? (myInv[item] as number) : 0;
        if (myQty < qty) return { toolType: 'trade', args, text: `[Error: Not enough "${item}". Have ${myQty}, need ${qty}]`, displayReplacement: '[Error: Lacks items]' };
        if (myQty <= qty) delete myInv[item]; else myInv[item] = myQty - qty;
        targetInv[item] = (typeof targetInv[item] === 'number' ? (targetInv[item] as number) : 0) + qty;
        nextMessage.inventory = myInv;
        targetLatest.message.inventory = targetInv;
        const targetName = getActorPerspectiveName(nextMessage.character, nextMessage.timelineId, targetInst.character, targetInst.timelineId, interactionData);
        return { toolType: 'trade', args, text: `Gave ${qty}x "${item}" to ${targetName}.`, displayReplacement: `[🤝 Gave ${qty}x ${item} to ${targetName}]` };
    }

    if (action === 'take') {
        const targetQuery = pArgs.get(1, 'target_character_id', 'target', 'character_id', 'character', 'from');
        const item = pArgs.get(2, 'item', 'name');
        const qty = pArgs.getNumber(3, 'qty', 'quantity', 'count') ?? 1;
        if (!targetQuery || !item) {
            return { toolType: 'trade', args, text: '[Error: trade(action="take", target="...", item="...", qty=1) requires target and item]', displayReplacement: '[Error: Usage]' };
        }
        if (!(qty > 0)) return { toolType: 'trade', args, text: `[Error: qty must be more than 0, got ${qty}]`, displayReplacement: '[Error: Bad quantity]' };
        const targetInst = resolveCharacterInstance(targetQuery, interactionData);
        if (!targetInst) return { toolType: 'trade', args, text: `[Error: Character "${targetQuery}" not found]`, displayReplacement: '[Error: Target not found]' };
        const targetLatest = findLatestMessageFromInteractionData(interactionData, targetInst.character, undefined, targetInst.timelineId);
        if (!targetLatest) return { toolType: 'trade', args, text: `[Error: Target has no message history]`, displayReplacement: '[Error: Target missing]' };
        const targetInv: Inventory = targetLatest.message.inventory ? { ...targetLatest.message.inventory } : {};
        const theirQty = typeof targetInv[item] === 'number' ? (targetInv[item] as number) : 0;
        if (theirQty < qty) return { toolType: 'trade', args, text: `[Error: Target only has ${theirQty}x "${item}"]`, displayReplacement: '[Error: Target lacks items]' };
        if (theirQty <= qty) delete targetInv[item]; else targetInv[item] = theirQty - qty;
        myInv[item] = (typeof myInv[item] === 'number' ? (myInv[item] as number) : 0) + qty;
        nextMessage.inventory = myInv;
        targetLatest.message.inventory = targetInv;
        const targetName = getActorPerspectiveName(nextMessage.character, nextMessage.timelineId, targetInst.character, targetInst.timelineId, interactionData);
        return { toolType: 'trade', args, text: `Took ${qty}x "${item}" from ${targetName}.`, displayReplacement: `[🤝 Took ${qty}x ${item} from ${targetName}]` };
    }

    if (action === 'offer') {
        const targetQuery = pArgs.get(1, 'target_character_id', 'character', 'target', 'to');
        const giveItems = pArgs.getItemRecord(2, 'give_items', 'give');
        const takeItems = pArgs.getItemRecord(3, 'take_items', 'take');
        if (!targetQuery || Object.keys(giveItems).length === 0 || Object.keys(takeItems).length === 0) {
            return { toolType: 'trade', args, text: '[Error: trade(action="offer", target="...", give_items="...", take_items="...") requires all parameters]', displayReplacement: '[Error: Usage]' };
        }
        const targetInst = resolveCharacterInstance(targetQuery, interactionData);
        if (!targetInst) return { toolType: 'trade', args, text: `[Error: Character "${targetQuery}" not found]`, displayReplacement: '[Error: Target not found]' };
        if ([...Object.values(giveItems), ...Object.values(takeItems)].some(n => !(n > 0))) {
            return { toolType: 'trade', args, text: '[Error: every quantity in a trade offer must be more than 0]', displayReplacement: '[Error: Bad quantity]' };
        }
        const offerId = uuidv4().slice(0, 8);
        const newOffer: TradeOffer = {
            id: offerId,
            fromCharacterId: formatCharacterInstanceId(nextMessage.character.id, nextMessage.timelineId),
            toCharacterId: formatCharacterInstanceId(targetInst.character.id, targetInst.timelineId),
            giveItems,
            takeItems,
            timestamp: Date.now(),
        };
        offers.push(newOffer);
        activeActions.tradeOffers = offers;
        nextMessage.activeToolActions = activeActions;
        const targetName = getActorPerspectiveName(nextMessage.character, nextMessage.timelineId, targetInst.character, targetInst.timelineId, interactionData);
        return { toolType: 'trade', args, text: `Offered trade [${offerId}] to ${targetName} (Give: ${JSON.stringify(giveItems)}, Take: ${JSON.stringify(takeItems)}).`, displayReplacement: `[🤝 Offered trade to ${targetName}]` };
    }

    const myKey = formatCharacterInstanceId(nextMessage.character.id, nextMessage.timelineId);
    const nameOf = (holder: HistoryMessage) =>
        getActorPerspectiveName(nextMessage.character, nextMessage.timelineId, holder.character, holder.timelineId, interactionData);

    if (action === 'list_offers') {
        const lines = [
            ...offers
                .filter(o => o.fromCharacterId === myKey)
                .map(o => `Offer [${o.id}] with ${o.toCharacterId}: Give ${JSON.stringify(o.giveItems)}, Take ${JSON.stringify(o.takeItems)}`),
            ...getIncomingTradeOffers(interactionData, nextMessage.character.id, nextMessage.timelineId)
                .map(({ offer, holder }) => `Offer [${offer.id}] from ${nameOf(holder)}: You receive ${JSON.stringify(offer.giveItems)}, You give ${JSON.stringify(offer.takeItems)}`),
        ];
        if (lines.length === 0) return { toolType: 'trade', args, text: 'No pending trade offers.', displayReplacement: '[🤝 No offers]' };
        return { toolType: 'trade', args, text: lines.join('\n'), displayReplacement: `[🤝 ${lines.length} offer(s)]` };
    }

    if (action === 'accept' || action === 'decline') {
        const offerId = pArgs.get(1, 'offer_id', 'id')?.toLowerCase();
        const verdict = action === 'accept' ? 'Accepted' : 'Declined';
        const done = `[🤝 ${verdict}]`;

        const incoming = getIncomingTradeOffers(interactionData, nextMessage.character.id, nextMessage.timelineId)
            .find(held => held.offer.id.toLowerCase() === offerId);
        if (incoming) {
            const { offer, holder } = incoming;
            if (action === 'accept') {
                // Check both sides before moving anything, so a trade is never half done.
                const theirInv: Inventory = { ...holder.inventory };
                const theyLack = Object.entries(offer.giveItems).find(([item, qty]) => countItem(theirInv, item) < qty);
                if (theyLack) {
                    return { toolType: 'trade', args, text: `[Error: ${nameOf(holder)} no longer has ${theyLack[1]}x "${theyLack[0]}"]`, displayReplacement: '[Error: Target lacks items]' };
                }
                const iLack = Object.entries(offer.takeItems).find(([item, qty]) => countItem(myInv, item) < qty);
                if (iLack) {
                    return { toolType: 'trade', args, text: `[Error: Not enough "${iLack[0]}". Have ${countItem(myInv, iLack[0])}, need ${iLack[1]}]`, displayReplacement: '[Error: Lacks items]' };
                }
                changeItems(theirInv, offer.giveItems, -1);
                changeItems(theirInv, offer.takeItems, 1);
                changeItems(myInv, offer.takeItems, -1);
                changeItems(myInv, offer.giveItems, 1);
                holder.inventory = theirInv;
                nextMessage.inventory = myInv;
            }
            holder.activeToolActions = {
                ...holder.activeToolActions,
                tradeOffers: holder.activeToolActions?.tradeOffers?.filter(o => o.id !== offer.id),
            };
            return { toolType: 'trade', args, text: `${verdict} trade offer [${offerId}] from ${nameOf(holder)}.`, displayReplacement: done };
        }

        const idx = offers.findIndex(o => o.id.toLowerCase() === offerId && o.fromCharacterId === myKey);
        if (idx === -1) return { toolType: 'trade', args, text: `Offer "${offerId}" not found.`, displayReplacement: '[🤝 Not found]' };
        if (action === 'accept') {
            return { toolType: 'trade', args, text: '[Error: You made this offer, so only the other character can accept it]', displayReplacement: '[Error: Not yours to accept]' };
        }
        // Declining your own offer takes it back.
        offers.splice(idx, 1);
        activeActions.tradeOffers = offers;
        nextMessage.activeToolActions = activeActions;
        return { toolType: 'trade', args, text: `Withdrew trade offer [${offerId}].`, displayReplacement: '[🤝 Withdrawn]' };
    }

    return { toolType: 'trade', args, text: `[Error: Unknown trade action "${action}"]`, displayReplacement: '[Error: Unknown action]' };
}

// ─── Invite ───────────────────────────────────────────────────────────────────

function executeInvite(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(-1, 'action')?.toLowerCase();
    const selfTimelineId = normalizeTimelineId(nextMessage.timelineId);
    if (action === 'list') {
        const currentLocId = getCurrentLocationId(interactionData, nextMessage.character, selfTimelineId);
        const invitees = getCharacterTimelineInstances(interactionData)
            .filter(inst => {
                if (inst.character.id === nextMessage.character.id && inst.timelineId === selfTimelineId) {
                    return false;
                }
                const loc = getCurrentLocation(interactionData, inst.character, inst.timelineId);
                return !currentLocId || loc?.id !== currentLocId;
            })
            .map(inst => {
                const loc = getCurrentLocation(interactionData, inst.character, inst.timelineId);
                return {
                    character_id: formatCharacterInstanceId(inst.character.id, inst.timelineId),
                    name: formatCharacterInstanceName(inst.character.name, inst.timelineId),
                    ...(inst.timelineId !== undefined ? { timeline_id: inst.timelineId } : {}),
                    location_id: loc?.id ?? null,
                    location_name: loc?.name ?? null,
                };
            });
        return { toolType: 'invite', args, text: JSON.stringify({ characters: invitees }), displayReplacement: `[📨 ${invitees.length} invitee(s)]` };
    }
    const targetQuery = pArgs.get(0, 'character_id', 'character', 'target', 'id') || (!pArgs.isJson ? pArgs.positional.join(' ') : undefined);
    if (!targetQuery) return helpResult('invite', 'character_id="..."', 'bring existing participant to current location');
    const targetInst = resolveCharacterInstance(targetQuery, interactionData);
    if (!targetInst) return { toolType: 'invite', args, text: `[Error: Character "${targetQuery}" not found]`, displayReplacement: '[Error: Target not found]' };
    appendPendingAction(nextMessage, {
        type: 'invite',
        payload: {
            characterId: targetInst.instanceId,
            characterName: targetInst.displayName,
        },
    });
    const targetName = getActorPerspectiveName(nextMessage.character, nextMessage.timelineId, targetInst.character, targetInst.timelineId, interactionData);
    return { toolType: 'invite', args, text: `Invited ${targetName}.`, displayReplacement: `[📨 Invited ${targetName}]` };
}

// ─── Kick ─────────────────────────────────────────────────────────────────────

function executeKick(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(-1, 'action')?.toLowerCase();
    const targetQuery = pArgs.get(0, 'character_id', 'character', 'target', 'id');
    const quietLeave = pArgs.getBoolean(-1, 'quiet_leave');
    const quietEnter = pArgs.getBoolean(-1, 'quiet_enter');
    const selfTimelineId = normalizeTimelineId(nextMessage.timelineId);
    const currentLocation = getCurrentLocation(interactionData, nextMessage.character, selfTimelineId);
    if (!currentLocation) {
        return { toolType: 'kick', args, text: '[Error: Current character location unknown]', displayReplacement: '[Error: Unknown location]' };
    }
    const coLocatedInstances = getCharacterTimelineInstances(interactionData).filter(inst => {
        if (inst.character.id === nextMessage.character.id && inst.timelineId === selfTimelineId) {
            return false;
        }
        return isInstanceCoLocatedWith(interactionData, nextMessage.character, selfTimelineId, inst.character, inst.timelineId);
    });
    if (action === 'list_characters' || (!pArgs.isJson && targetQuery?.toLowerCase() === 'characters')) {
        const list = coLocatedInstances.map(
            inst => `${formatCharacterInstanceName(inst.character.name, inst.timelineId)} (${formatCharacterInstanceId(inst.character.id, inst.timelineId)})`
        );
        return { toolType: 'kick', args, text: list.join('\n') || 'No co-located characters', displayReplacement: `[👢 ${list.length} character(s)]` };
    }
    if (action === 'list_locations' || (!pArgs.isJson && targetQuery?.toLowerCase() === 'locations')) {
        const reachable = getReachableLocationsByCharacter(interactionData, nextMessage.character, undefined, selfTimelineId);
        return { toolType: 'kick', args, text: reachable.map(l => `${l.name} (${l.id})`).join('\n') || 'No reachable locations', displayReplacement: `[👢 ${reachable.length} location(s)]` };
    }
    if (!targetQuery) return helpResult('kick', 'character_id="...", destination_location_id=None, quiet_leave=False, quiet_enter=False', 'eject character from location');
    const resolvedTarget = resolveCharacterInstance(targetQuery, interactionData);
    const matchingCoLocated = resolvedTarget
        ? coLocatedInstances.find(inst =>
            inst.character.id === resolvedTarget.character.id &&
            (!resolvedTarget.explicitTimeline || inst.timelineId === resolvedTarget.timelineId)
        )
        : undefined;
    if (!matchingCoLocated) {
        return { toolType: 'kick', args, text: `[Error: Character "${targetQuery}" is not in this location to be kicked]`, displayReplacement: '[Error: Target not here]' };
    }
    const targetInstanceId = formatCharacterInstanceId(matchingCoLocated.character.id, matchingCoLocated.timelineId);
    const targetDisplayName = getActorPerspectiveName(nextMessage.character, nextMessage.timelineId, matchingCoLocated.character, matchingCoLocated.timelineId, interactionData);
    const reachable = getReachableLocationsByCharacter(interactionData, nextMessage.character, undefined, selfTimelineId);
    if (reachable.length === 0) {
        return { toolType: 'kick', args, text: `[Error: Cannot kick ${targetDisplayName}- there are no accessible exits from ${currentLocation.name}]`, displayReplacement: '[Error: No exits]' };
    }
    const destLocQuery = pArgs.get(1, 'destination_location_id', 'destination', 'location_id', 'to');
    let destLoc: Location | undefined;
    if (destLocQuery) {
        destLoc = resolveLocation(destLocQuery, interactionData);
        if (!destLoc) {
            return { toolType: 'kick', args, text: `[Error: Destination location "${destLocQuery}" not found in current session]`, displayReplacement: '[Error: Location not found]' };
        }
        const isReachable = reachable.some(l => l.id === destLoc!.id);
        if (!isReachable) {
            return { toolType: 'kick', args, text: `[Error: Cannot kick to "${destLoc.name}"- it is not adjacent/reachable from ${currentLocation.name}]`, displayReplacement: '[Error: Not reachable]' };
        }
        if (isLocationLocked(interactionData, destLoc.id)) {
            return { toolType: 'kick', args, text: `[Error: Destination "${destLoc.name}" is locked]`, displayReplacement: '[Error: Destination locked]' };
        }
    } else {
        destLoc = reachable.find(l => !isLocationLocked(interactionData, l.id));
        if (!destLoc) {
            return { toolType: 'kick', args, text: `[Error: All adjacent exits are locked]`, displayReplacement: '[Error: Exits locked]' };
        }
    }
    appendPendingAction(nextMessage, {
        type: 'kick',
        payload: {
            characterId: targetInstanceId,
            characterName: targetDisplayName,
            destinationLocationId: destLoc.id,
            destinationLocationName: destLoc.name,
            quietLeave: String(quietLeave),
            quietEnter: String(quietEnter),
        }
    });
    if (quietLeave) {
        return { toolType: 'kick', args, text: '', displayReplacement: '' };
    }
    return {
        toolType: 'kick', args,
        text: `${targetDisplayName} was kicked out of "${currentLocation.name}".`,
        displayReplacement: `[👢 Kicked ${targetDisplayName} from "${currentLocation.name}"]`
    };
}

// ─── Mind Reader ──────────────────────────────────────────────────────────────

function extractReasoningFromText(text: string): string[] {
    const thoughts: string[] = [];
    const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const callStart = escapeRegex(toolCallStartString);
    const callEnd = escapeRegex(toolCallEndString);
    const resStart = escapeRegex(toolResultStartString);
    const resEnd = escapeRegex(toolResultEndString);
    const tokenRegex = new RegExp(`${callStart}([\\s\\S]*?)${callEnd}|${resStart}(think\\([\\s\\S]*?\\))${resEnd}`, 'g');
    for (const m of text.matchAll(tokenRegex)) {
        const callInner = m[1];
        const legacyResInner = m[2];
        if (callInner) {
            if (/^\s*\{/.test(callInner)) {
                try {
                    const parsed: unknown = JSON.parse(callInner);
                    if (
                        isPlainObject(parsed) &&
                        typeof parsed.name === 'string' &&
                        parsed.name.toLowerCase() === 'think' &&
                        isPlainObject(parsed.arguments) &&
                        typeof parsed.arguments.reasoning === 'string' &&
                        parsed.arguments.reasoning
                    ) {
                        thoughts.push(parsed.arguments.reasoning);
                    }
                } catch (error) {
                    // ignore malformed JSON
                    console.debug('[ToolExecutor] Ignoring malformed tool call JSON:', error);
                }
            } else {
                const fnMatch = callInner.match(/^think\s*\(([\s\S]*)\)$/i);
                if (fnMatch) {
                    const thinkArgs = parsePythonArgs(fnMatch[1]);
                    const reasoning = thinkArgs.getText(0, 'reasoning', 'thought', 'text', 'input', 'reason');
                    if (reasoning) thoughts.push(reasoning);
                }
            }
        } else if (legacyResInner) {
            const fnMatch = legacyResInner.match(/^think\s*\(([\s\S]*)\)$/i);
            if (fnMatch) {
                const thinkArgs = parsePythonArgs(fnMatch[1]);
                const reasoning = thinkArgs.getText(0, 'reasoning', 'thought', 'text', 'input', 'reason');
                if (reasoning) thoughts.push(reasoning);
            }
        }
    }
    return thoughts;
}

function executeMindReader(args: string, _nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(-1, 'action')?.toLowerCase();
    if (action === 'list') {
        const chars = listSessionCharacterInstances(interactionData);
        return { toolType: 'mind_reader', args, text: JSON.stringify({ characters: chars }), displayReplacement: `[🧠 ${chars.length} character(s)]` };
    }
    const targetQuery = pArgs.get(0, 'character_id', 'target', 'character', 'id') || (!pArgs.isJson ? pArgs.positional.join(' ') : undefined);
    const limit = pArgs.getNumber(1, 'limit', 'count', 'depth') ?? 1;
    if (!targetQuery) {
        return helpResult('mind_reader', 'target="...", limit=3', 'read the recent internal thoughts (think tool calls) of a target character');
    }
    const targetInst = resolveCharacterInstance(targetQuery, interactionData);
    if (!targetInst) {
        return { toolType: 'mind_reader', args, text: `[Error: Character "${targetQuery}" not found]`, displayReplacement: '[❌ Target not found]' };
    }
    const { character: targetChar, timelineId: targetTimelineId } = targetInst;
    const targetDisplayName = getActorPerspectiveName(_nextMessage.character, _nextMessage.timelineId, targetChar, targetTimelineId, interactionData);
    const history = getGlobalMessageHistory(interactionData);
    const targetMessages = history.filter(
        m =>
            m.character.id === targetChar.id &&
            normalizeTimelineId(m.timelineId) === targetTimelineId &&
            (m.messageType === 'chat' || m.messageType === 'whisper')
    );
    const extractedThoughts: string[] = [];
    for (let i = targetMessages.length - 1; i >= 0; i--) {
        const msg = targetMessages[i] as ChatMessage | WhisperMessage;
        const found = extractReasoningFromText(msg.text || '');
        if (found.length > 0) {
            extractedThoughts.unshift(...found);
        }
        if (extractedThoughts.length >= limit) {
            break;
        }
    }
    const finalThoughts = extractedThoughts.slice(-limit);
    if (finalThoughts.length === 0) {
        return {
            toolType: 'mind_reader',
            args,
            text: `[mind_reader: ${targetDisplayName}'s mind is currently quiet. No recent internal thoughts detected.]`,
            displayReplacement: `🧠 [Mind Reader: ${targetDisplayName}'s mind is quiet]`
        };
    }
    const compiledThoughts = finalThoughts.map((t, idx) => `Thought ${idx + 1}: "${t}"`).join('\n---\n');
    const resultText = `[mind_reader: You peer into ${targetDisplayName}'s mind and hear their unspoken thoughts:\n${compiledThoughts}]`;
    return {
        toolType: 'mind_reader',
        args,
        text: resultText,
        displayReplacement: `🧠 [Read ${finalThoughts.length} thought(s) from ${targetDisplayName}]`
    };
}

// ─── Suppression Tools ────────────────────────────────────────────────────────

function executeSuppressionTool(
    suppressionType: characterSuppressionType,
    args: string,
    nextMessage: BaseMessage,
    interactionData: InteractionData,
): ToolResult {
    const pArgs = parsePythonArgs(args);
    const selfTimelineId = normalizeTimelineId(nextMessage.timelineId);
    let targetCharQuery = pArgs.get(0, 'target_character_id', 'target', 'character_id', 'character');
    let probability = pArgs.getNumber(1, 'probability', 'value', 'chance', 'level');
    if (!pArgs.isJson && probability === undefined) {
        if (targetCharQuery && !Number.isNaN(Number(targetCharQuery))) {
            probability = Number(targetCharQuery);
            targetCharQuery = undefined;
        } else if (pArgs.positional.length >= 2) {
            probability = pArgs.getNumber(1);
        }
    }
    if (probability === undefined || probability < 0 || probability > 1) {
        return helpResult(
            `${suppressionType}_suppression`,
            'probability=0.0..1.0, target_character_id="..."',
            `set the ${suppressionType} suppression probability (0.0 to 1.0)`
        );
    }
    const targetInst: ResolvedCharacterInstance | undefined = targetCharQuery
        ? resolveCharacterInstance(targetCharQuery, interactionData)
        : {
            character: nextMessage.character,
            timelineId: selfTimelineId,
            explicitTimeline: true,
            instanceId: formatCharacterInstanceId(nextMessage.character.id, selfTimelineId),
            displayName: formatCharacterInstanceName(nextMessage.character.name, selfTimelineId),
        };
    if (!targetInst) {
        return {
            toolType: `${suppressionType}_suppression`,
            args,
            text: `[Error: Target character "${targetCharQuery}" not found]`,
            displayReplacement: '[Error: Target not found]',
        };
    }
    const { character: targetChar, timelineId: targetTimelineId } = targetInst;
    const targetDisplayName = getActorPerspectiveName(nextMessage.character, nextMessage.timelineId, targetChar, targetTimelineId, interactionData);
    const isExactSelf = targetChar.id === nextMessage.character.id && targetTimelineId === selfTimelineId;
    if (!isExactSelf) {
        if (!isInstanceCoLocatedWith(interactionData, nextMessage.character, selfTimelineId, targetChar, targetTimelineId)) {
            return {
                toolType: `${suppressionType}_suppression`,
                args,
                text: `[Error: Cannot alter ${suppressionType} suppression of "${targetDisplayName}" because they are not co-located with you]`,
                displayReplacement: '[Error: Target not co-located]',
            };
        }
    }
    const targetLatest = findLatestMessageFromInteractionData(interactionData, targetChar, undefined, targetTimelineId);
    if (!isExactSelf && !targetLatest) {
        return {
            toolType: `${suppressionType}_suppression`,
            args,
            text: `[Error: Target "${targetDisplayName}" has no message history]`,
            displayReplacement: '[Error: Target missing]',
        };
    }
    const baseSuppressions = isExactSelf
        ? (nextMessage.characterSuppressions ?? targetLatest?.message?.characterSuppressions)
        : targetLatest?.message?.characterSuppressions;
    const updatedSuppressions: Record<string, number | undefined> = baseSuppressions ? { ...baseSuppressions } : {};
    if (probability === 0) {
        delete updatedSuppressions[suppressionType];
    } else {
        updatedSuppressions[suppressionType] = probability;
    }
    if (isExactSelf) {
        nextMessage.characterSuppressions = updatedSuppressions;
    } else {
        appendPendingAction(nextMessage, {
            type: 'suppression' as pendingToolActionType,
            payload: {
                characterId: targetInst.instanceId,
                characterName: targetDisplayName,
                suppressionType,
                characterSuppressions: JSON.stringify(updatedSuppressions),
            },
        });
    }
    const actionText = probability === 0 ? 'cleared' : `set to ${(probability * 100).toFixed(0)}%`;
    return {
        toolType: `${suppressionType}_suppression`,
        args,
        text: `${targetDisplayName}'s ${suppressionType} suppression has been ${actionText}.`,
        displayReplacement: `[🧠 ${suppressionType} ${actionText} for ${targetDisplayName}]`,
    };
}

// ─── Oracle ───────────────────────────────────────────────────────────────────

function executeOracle(args: string, _nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(-1, 'action')?.toLowerCase();
    const locations = interactionData.locations || [];
    if (action === 'list') {
        const list = locations.map(l => ({ location_id: l.id, name: l.name }));
        return { toolType: 'oracle', args, text: JSON.stringify({ locations: list }), displayReplacement: `[🔮 ${list.length} location(s)]` };
    }
    const targetLocQuery = pArgs.get(0, 'location_id', 'location', 'target', 'place', 'to');
    const limit = pArgs.getNumber(1, 'limit', 'count') ?? 5;
    if (!targetLocQuery) {
        const locList = locations.map(l => `"${l.name}" (${l.id})`).join(', ');
        return { toolType: 'oracle', args, text: `The scrying glass is unfocused. Available locations in this world: ${locList}. Specify a location to peer into it.`, displayReplacement: '[🔮 Oracle: Unfocused]' };
    }
    const targetLoc = locations.find(l =>
        l.id.toLowerCase() === targetLocQuery.toLowerCase() ||
        l.id.toLowerCase().startsWith(targetLocQuery.toLowerCase())
    );
    if (!targetLoc) {
        return { toolType: 'oracle', args, text: `[Error: Location "${targetLocQuery}" does not exist in the world map]`, displayReplacement: '[🔮 Oracle: Unknown location]' };
    }
    const remoteMessages = getLocationMessageHistory(interactionData, targetLoc.id, characterExternalTextMessageTypes, limit);
    if (remoteMessages.length === 0) return { toolType: 'oracle', args, text: `The scrying vision clears over ${targetLoc.name}, but the area is completely empty and silent right now.`, displayReplacement: `[🔮 Scried: ${targetLoc.name} (Empty)]` };
    const visionTranscript = remoteMessages.map(m => `[${formatCharacterInstanceName(m.character.name, m.timelineId)}]: ${(m as ChatMessage).text}`).join('\n');
    return { toolType: 'oracle', args, text: `[Scrying Vision of ${targetLoc.name}]:\n${visionTranscript}`, displayReplacement: `[🔮 Scried upon "${targetLoc.name}"]` };
}

// ─── Teleport ─────────────────────────────────────────────────────────────────

function executeTeleport(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(-1, 'action')?.toLowerCase();
    if (action === 'list') {
        const list = (interactionData.locations || []).map(l => ({ location_id: l.id, name: l.name }));
        return { toolType: 'teleport', args, text: JSON.stringify({ locations: list }), displayReplacement: `[⚡ ${list.length} location(s)]` };
    }
    const targetQuery = pArgs.get(0, 'location_id', 'location', 'destination', 'target') || (!pArgs.isJson ? pArgs.positional.join(' ') : undefined);
    const quietLeave = pArgs.getBoolean(-1, 'quiet_leave');
    const quietEnter = pArgs.getBoolean(-1, 'quiet_enter');
    if (!targetQuery) return helpResult('teleport', 'location_id="...", quiet_leave=False, quiet_enter=False', 'instantly move character to any location');
    const targetLocation = resolveLocation(targetQuery, interactionData);
    if (!targetLocation) return { toolType: 'teleport', args, text: `[Error: Location "${targetQuery}" not found]`, displayReplacement: '[Error: Not found]' };
    const currentLocation = getCurrentLocation(interactionData, nextMessage.character, nextMessage.timelineId);
    if (currentLocation && targetLocation.id === currentLocation.id) {
        return { toolType: 'teleport', args, text: `Already at "${targetLocation.name}".`, displayReplacement: `[⚡ Already at "${targetLocation.name}"]` };
    }
    const originName = currentLocation ? `"${currentLocation.name}"` : 'the area';
    appendPendingAction(nextMessage, {
        type: 'teleport',
        payload: {
            destinationLocationId: targetLocation.id,
            destinationLocationName: targetLocation.name,
            quietLeave: String(quietLeave),
            quietEnter: String(quietEnter),
        }
    });
    if (quietLeave) {
        return { toolType: 'teleport', args, text: '', displayReplacement: '' };
    }
    return {
        toolType: 'teleport', args,
        text: `${nextMessage.character.name} vanished from ${originName}.`,
        displayReplacement: `[⚡ Vanished from ${originName}]`
    };
}

// ─── Key & Security ───────────────────────────────────────────────────────────

function executeKey(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase() || 'list';
    const character = nextMessage.character;
    const selfTimelineId = normalizeTimelineId(nextMessage.timelineId);
    const myPhysicalKeys = nextMessage.physicalKeyIds !== undefined
        ? [...nextMessage.physicalKeyIds]
        : [...(getCharacterPhysicalKeyIds(interactionData, character, selfTimelineId) || [])];
    const myRemoteKeys = nextMessage.remoteKeyIds !== undefined
        ? [...nextMessage.remoteKeyIds]
        : [...(getCharacterRemoteKeyIds(interactionData, character, selfTimelineId) || [])];

    if (action === 'list') {
        const locations = (interactionData.locations || []).map(l => ({ location_id: l.id, name: l.name }));
        const transports = (interactionData.transports || []).map(t => ({ transport_id: t.id, name: t.name }));
        const characters = listSessionCharacterInstances(interactionData);
        return {
            toolType: 'key',
            args,
            text: JSON.stringify({
                physical_key_ids: myPhysicalKeys,
                remote_key_ids: myRemoteKeys,
                locations,
                transports,
                characters,
            }),
            displayReplacement: '[🔒 Key inventory & targets listed]',
        };
    }

    if (action === 'lock' || action === 'unlock') {
        const locQuery = pArgs.get(1, 'location_id', 'location');
        const transportQuery = pArgs.get(1, 'transport_id', 'transport');
        if (!locQuery && !transportQuery) {
            return helpResult('key', 'action="lock|unlock", location_id="..." | transport_id="..."', 'lock or unlock a location or transport');
        }
        if (transportQuery) {
            const targetTransport = resolveTransport(transportQuery, interactionData);
            if (!targetTransport) {
                return { toolType: 'key', args, text: `[Error: Transport "${transportQuery}" not found]`, displayReplacement: '[Error: Transport not found]' };
            }
            if (!canCharacterToggleTransportLock(interactionData, character, targetTransport.id, myPhysicalKeys, myRemoteKeys, selfTimelineId)) {
                return {
                    toolType: 'key',
                    args,
                    text: `[Error: ${character.name} cannot ${action} "${targetTransport.name}" (transport not accessible or missing required key)]`,
                    displayReplacement: '[Error: Key access denied]',
                };
            }
            const now = Date.now();
            const prevTransMsg = getLatestTransportMessage(interactionData, targetTransport.id);
            const tLocId = prevTransMsg?.locationId || getCurrentLocationId(interactionData, character, selfTimelineId) || 'global';
            const liveEnergy = getLiveTransportEnergy(interactionData, targetTransport, now);
            const physicalLocks = getTransportPhysicalLockIds(interactionData, targetTransport.id);
            const remoteLocks = getTransportRemoteLockIds(interactionData, targetTransport.id);
            const timelineId = selfTimelineId ?? prevTransMsg?.timelineId;
            const updatedTransMsg = buildUpdatedTransportMessage(prevTransMsg, {
                locationId: tLocId,
                currentEnergy: liveEnergy,
                isLocked: action === 'lock',
                physicallockIds: physicalLocks,
                remotelockIds: remoteLocks,
                timelineId,
                firstCreatedTimestamp: now,
                lastUpdatedTimestamp: now,
            });
            appendTransportMessageToData(interactionData, targetTransport.id, updatedTransMsg);
            appendPendingAction(nextMessage, {
                type: (action === 'lock' ? 'lock_transport' : 'unlock_transport') as pendingToolActionType,
                payload: { transportId: targetTransport.id, transportName: targetTransport.name, appliedAt: String(now) },
            });
            return {
                toolType: 'key',
                args,
                text: `${action === 'lock' ? 'Locked' : 'Unlocked'} transport "${targetTransport.name}".`,
                displayReplacement: `[${action === 'lock' ? '🔒 Locked' : '🔓 Unlocked'} "${targetTransport.name}"]`,
            };
        }
        const targetLoc = resolveLocation(locQuery!, interactionData);
        if (!targetLoc) {
            return { toolType: 'key', args, text: `[Error: Location "${locQuery}" not found]`, displayReplacement: '[Error: Location not found]' };
        }
        if (!canCharacterToggleLocationLock(interactionData, character, targetLoc.id, undefined, myPhysicalKeys, myRemoteKeys, selfTimelineId)) {
            return {
                toolType: 'key',
                args,
                text: `[Error: ${character.name} cannot ${action} "${targetLoc.name}" (location not accessible or missing required key)]`,
                displayReplacement: '[Error: Key access denied]',
            };
        }
        const now = Date.now();
        const prevLocMsg = getLatestLocationMessage(interactionData, targetLoc.id);
        const physicalLocks = getLocationPhysicalLockIds(interactionData, targetLoc.id);
        const remoteLocks = getLocationRemoteLockIds(interactionData, targetLoc.id);
        const timelineId = selfTimelineId ?? prevLocMsg?.timelineId;
        const updatedLocMsg = buildUpdatedLocationMessage(prevLocMsg, {
            isLocked: action === 'lock',
            physicallockIds: physicalLocks,
            remotelockIds: remoteLocks,
            timelineId,
            firstCreatedTimestamp: now,
            lastUpdatedTimestamp: now,
        });
        appendLocationMessageToData(interactionData, targetLoc.id, updatedLocMsg);
        appendPendingAction(nextMessage, {
            type: action === 'lock' ? 'lock_location' : 'unlock_location',
            payload: { locationId: targetLoc.id, locationName: targetLoc.name, appliedAt: String(now) },
        });
        return {
            toolType: 'key',
            args,
            text: `${action === 'lock' ? 'Locked' : 'Unlocked'} "${targetLoc.name}".`,
            displayReplacement: `[${action === 'lock' ? '🔒 Locked' : '🔓 Unlocked'} "${targetLoc.name}"]`,
        };
    }

    if (action === 'duplicate') {
        const keyId = pArgs.get(1, 'key_id', 'key');
        const keyTypeRaw = pArgs.get(2, 'key_type', 'type')?.toLowerCase();
        if (!keyId) {
            return helpResult('key', 'action="duplicate", key_id="...", key_type="physical|remote"', 'duplicate a held key for yourself');
        }
        const hasPhysical = myPhysicalKeys.includes(keyId);
        const hasRemote = myRemoteKeys.includes(keyId);
        const resolvedKeyType: 'physical' | 'remote' | null = keyTypeRaw === 'remote'
            ? (hasRemote ? 'remote' : null)
            : keyTypeRaw === 'physical'
                ? (hasPhysical ? 'physical' : null)
                : (hasPhysical ? 'physical' : hasRemote ? 'remote' : null);
        if (!resolvedKeyType) {
            return {
                toolType: 'key',
                args,
                text: `[Error: You do not hold a matching ${keyTypeRaw || ''} key "${keyId}" to duplicate]`,
                displayReplacement: '[Error: Key not held]',
            };
        }
        if (resolvedKeyType === 'physical') {
            myPhysicalKeys.push(keyId);
            nextMessage.physicalKeyIds = myPhysicalKeys;
        } else {
            myRemoteKeys.push(keyId);
            nextMessage.remoteKeyIds = myRemoteKeys;
        }
        return {
            toolType: 'key',
            args,
            text: `Duplicated ${resolvedKeyType} key "${keyId}" into your own key inventory.`,
            displayReplacement: `[🔑 Duplicated ${resolvedKeyType} key]`,
        };
    }

    if (action === 'give') {
        const keyId = pArgs.get(1, 'key_id', 'key');
        const targetCharQuery = pArgs.get(2, 'character_id', 'target_character_id', 'character', 'to');
        const keyTypeRaw = pArgs.get(3, 'key_type', 'type')?.toLowerCase();
        if (!keyId || !targetCharQuery) {
            return helpResult('key', 'action="give", key_id="...", character_id="...", key_type="physical|remote"', 'give a key to another character');
        }
        const targetInst = resolveCharacterInstance(targetCharQuery, interactionData);
        if (!targetInst) {
            return { toolType: 'key', args, text: `[Error: Character "${targetCharQuery}" not found]`, displayReplacement: '[Error: Target not found]' };
        }
        const targetLatest = findLatestMessageFromInteractionData(interactionData, targetInst.character, undefined, targetInst.timelineId);
        if (!targetLatest) {
            return { toolType: 'key', args, text: `[Error: Target has no message history]`, displayReplacement: '[Error: Target missing]' };
        }
        const hasRemote = myRemoteKeys.includes(keyId);
        const hasPhysical = myPhysicalKeys.includes(keyId);
        const resolvedKeyType: 'physical' | 'remote' | null = keyTypeRaw === 'remote'
            ? (hasRemote ? 'remote' : null)
            : keyTypeRaw === 'physical'
                ? (hasPhysical ? 'physical' : null)
                : (hasRemote ? 'remote' : hasPhysical ? 'physical' : null);
        if (!resolvedKeyType) {
            return {
                toolType: 'key',
                args,
                text: `[Error: You do not hold key "${keyId}"]`,
                displayReplacement: '[Error: Key not held]',
            };
        }
        if (resolvedKeyType === 'physical') {
            if (!isInstanceCoLocatedWith(interactionData, character, selfTimelineId, targetInst.character, targetInst.timelineId)) {
                return {
                    toolType: 'key',
                    args,
                    text: `[Error: Cannot give a physical key to the target because they are not co-located with you]`,
                    displayReplacement: '[Error: Target not co-located]',
                };
            }
            const idx = myPhysicalKeys.indexOf(keyId);
            if (idx !== -1) myPhysicalKeys.splice(idx, 1);
            nextMessage.physicalKeyIds = myPhysicalKeys;
            const theirPhys = targetLatest.message.physicalKeyIds !== undefined
                ? [...targetLatest.message.physicalKeyIds]
                : [...(getCharacterPhysicalKeyIds(interactionData, targetInst.character, targetInst.timelineId) || [])];
            theirPhys.push(keyId);
            targetLatest.message.physicalKeyIds = theirPhys;
        } else {
            const idx = myRemoteKeys.indexOf(keyId);
            if (idx !== -1) myRemoteKeys.splice(idx, 1);
            nextMessage.remoteKeyIds = myRemoteKeys;
            const theirRem = targetLatest.message.remoteKeyIds !== undefined
                ? [...targetLatest.message.remoteKeyIds]
                : [...(getCharacterRemoteKeyIds(interactionData, targetInst.character, targetInst.timelineId) || [])];
            theirRem.push(keyId);
            targetLatest.message.remoteKeyIds = theirRem;
        }
        const targetDisplayName = getActorPerspectiveName(nextMessage.character, nextMessage.timelineId, targetInst.character, targetInst.timelineId, interactionData);
        return {
            toolType: 'key',
            args,
            text: `Gave ${resolvedKeyType} key "${keyId}" to ${targetDisplayName}.`,
            displayReplacement: `[🔑 Gave ${resolvedKeyType} key to ${targetDisplayName}]`,
        };
    }

    if (action === 'take') {
        const keyId = pArgs.get(1, 'key_id', 'key');
        const targetCharQuery = pArgs.get(2, 'character_id', 'target_character_id', 'character', 'from');
        if (!keyId || !targetCharQuery) {
            return helpResult('key', 'action="take", key_id="...", character_id="..."', 'take a physical key from a co-located character');
        }
        const targetInst = resolveCharacterInstance(targetCharQuery, interactionData);
        if (!targetInst) {
            return { toolType: 'key', args, text: `[Error: Character "${targetCharQuery}" not found]`, displayReplacement: '[Error: Target not found]' };
        }
        if (!isInstanceCoLocatedWith(interactionData, character, selfTimelineId, targetInst.character, targetInst.timelineId)) {
            return {
                toolType: 'key',
                args,
                text: `[Error: Cannot take a key from the target because they are not co-located with you]`,
                displayReplacement: '[Error: Target not co-located]',
            };
        }
        const targetLatest = findLatestMessageFromInteractionData(interactionData, targetInst.character, undefined, targetInst.timelineId);
        if (!targetLatest) {
            return { toolType: 'key', args, text: `[Error: Target has no message history]`, displayReplacement: '[Error: Target missing]' };
        }
        const theirPhys = targetLatest.message.physicalKeyIds !== undefined
            ? [...targetLatest.message.physicalKeyIds]
            : [...(getCharacterPhysicalKeyIds(interactionData, targetInst.character, targetInst.timelineId) || [])];
        const idx = theirPhys.indexOf(keyId);
        if (idx === -1) {
            return {
                toolType: 'key',
                args,
                text: `[Error: Target does not hold physical key "${keyId}"]`,
                displayReplacement: '[Error: Target lacks key]',
            };
        }
        theirPhys.splice(idx, 1);
        targetLatest.message.physicalKeyIds = theirPhys;
        myPhysicalKeys.push(keyId);
        nextMessage.physicalKeyIds = myPhysicalKeys;
        const targetDisplayName = getActorPerspectiveName(nextMessage.character, nextMessage.timelineId, targetInst.character, targetInst.timelineId, interactionData);
        return {
            toolType: 'key',
            args,
            text: `Took physical key "${keyId}" from ${targetDisplayName}.`,
            displayReplacement: `[🔑 Took key from ${targetDisplayName}]`,
        };
    }

    if (action === 'add_lock' || action === 'remove_lock') {
        const locQuery = pArgs.get(1, 'location_id', 'location');
        const transportQuery = pArgs.get(1, 'transport_id', 'transport');
        const lockTypeRaw = pArgs.get(2, 'key_type', 'lock_type', 'type')?.toLowerCase();
        const lockType: 'physical' | 'remote' = lockTypeRaw === 'remote' ? 'remote' : 'physical';
        if (!locQuery && !transportQuery) {
            return helpResult('key', `action="${action}", location_id="..." | transport_id="...", key_type="physical|remote"`, 'add or remove a lock on an owned location or transport');
        }
        if (transportQuery) {
            const targetTransport = resolveTransport(transportQuery, interactionData);
            if (!targetTransport) {
                return { toolType: 'key', args, text: `[Error: Transport "${transportQuery}" not found]`, displayReplacement: '[Error: Transport not found]' };
            }
            if (!canCharacterModifyTransportLock(interactionData, character, targetTransport.id, lockType, selfTimelineId)) {
                return {
                    toolType: 'key',
                    args,
                    text: `[Error: Only an owner of "${targetTransport.name}"${lockType === 'physical' ? ' who is co-located with it' : ''} can ${action.replace('_', ' ')}]`,
                    displayReplacement: '[Error: Lock modification denied]',
                };
            }
            const now = Date.now();
            const prevTransMsg = getLatestTransportMessage(interactionData, targetTransport.id);
            const tLocId = prevTransMsg?.locationId || getCurrentLocationId(interactionData, character, selfTimelineId) || 'global';
            const liveEnergy = getLiveTransportEnergy(interactionData, targetTransport, now);
            let physicalLocks = [...getTransportPhysicalLockIds(interactionData, targetTransport.id)];
            let remoteLocks = [...getTransportRemoteLockIds(interactionData, targetTransport.id)];
            const timelineId = selfTimelineId ?? prevTransMsg?.timelineId;
            if (action === 'add_lock') {
                const { updatedLockIds, newLockId } = addLockUuid(lockType === 'physical' ? physicalLocks : remoteLocks);
                if (lockType === 'physical') {
                    physicalLocks = updatedLockIds;
                    myPhysicalKeys.push(newLockId);
                    nextMessage.physicalKeyIds = myPhysicalKeys;
                } else {
                    remoteLocks = updatedLockIds;
                    myRemoteKeys.push(newLockId);
                    nextMessage.remoteKeyIds = myRemoteKeys;
                }
                const newMsg = buildUpdatedTransportMessage(prevTransMsg, {
                    locationId: tLocId,
                    currentEnergy: liveEnergy,
                    isLocked: prevTransMsg?.isLocked ?? false,
                    physicallockIds: physicalLocks,
                    remotelockIds: remoteLocks,
                    timelineId,
                    firstCreatedTimestamp: now,
                    lastUpdatedTimestamp: now,
                });
                appendTransportMessageToData(interactionData, targetTransport.id, newMsg);
                return {
                    toolType: 'key',
                    args,
                    text: `Added new ${lockType} lock (${newLockId}) to transport "${targetTransport.name}" and added the matching key to your inventory.`,
                    displayReplacement: `[🔒 Added ${lockType} lock to "${targetTransport.name}"]`,
                };
            } else {
                const lockIdToRemove = pArgs.get(2, 'key_id', 'lock_id', 'id');
                if (!lockIdToRemove) {
                    return helpResult('key', 'action="remove_lock", transport_id="...", key_id="...", key_type="physical|remote"', 'remove a lock UUID');
                }
                if (lockType === 'physical') {
                    physicalLocks = removeLockUuid(physicalLocks, lockIdToRemove);
                } else {
                    remoteLocks = removeLockUuid(remoteLocks, lockIdToRemove);
                }
                const hasAnyLocksLeft = physicalLocks.length > 0 || remoteLocks.length > 0;
                const newMsg = buildUpdatedTransportMessage(prevTransMsg, {
                    locationId: tLocId,
                    currentEnergy: liveEnergy,
                    isLocked: hasAnyLocksLeft ? (prevTransMsg?.isLocked ?? false) : false,
                    physicallockIds: physicalLocks,
                    remotelockIds: remoteLocks,
                    timelineId,
                    firstCreatedTimestamp: now,
                    lastUpdatedTimestamp: now,
                });
                appendTransportMessageToData(interactionData, targetTransport.id, newMsg);
                return {
                    toolType: 'key',
                    args,
                    text: `Removed ${lockType} lock (${lockIdToRemove}) from transport "${targetTransport.name}".`,
                    displayReplacement: `[🔓 Removed ${lockType} lock from "${targetTransport.name}"]`,
                };
            }
        }
        const targetLoc = resolveLocation(locQuery!, interactionData);
        if (!targetLoc) {
            return { toolType: 'key', args, text: `[Error: Location "${locQuery}" not found]`, displayReplacement: '[Error: Location not found]' };
        }
        if (!canCharacterModifyLocationLock(interactionData, character, targetLoc.id, lockType, undefined, selfTimelineId)) {
            return {
                toolType: 'key',
                args,
                text: `[Error: Only an owner of "${targetLoc.name}"${lockType === 'physical' ? ' who is physically at or adjacent to it' : ''} can ${action.replace('_', ' ')}]`,
                displayReplacement: '[Error: Lock modification denied]',
            };
        }
        const now = Date.now();
        const prevLocMsg = getLatestLocationMessage(interactionData, targetLoc.id);
        let physicalLocks = [...getLocationPhysicalLockIds(interactionData, targetLoc.id)];
        let remoteLocks = [...getLocationRemoteLockIds(interactionData, targetLoc.id)];
        const timelineId = selfTimelineId ?? prevLocMsg?.timelineId;
        if (action === 'add_lock') {
            const { updatedLockIds, newLockId } = addLockUuid(lockType === 'physical' ? physicalLocks : remoteLocks);
            if (lockType === 'physical') {
                physicalLocks = updatedLockIds;
                myPhysicalKeys.push(newLockId);
                nextMessage.physicalKeyIds = myPhysicalKeys;
            } else {
                remoteLocks = updatedLockIds;
                myRemoteKeys.push(newLockId);
                nextMessage.remoteKeyIds = myRemoteKeys;
            }
            const newMsg = buildUpdatedLocationMessage(prevLocMsg, {
                isLocked: prevLocMsg?.isLocked ?? false,
                physicallockIds: physicalLocks,
                remotelockIds: remoteLocks,
                timelineId,
                firstCreatedTimestamp: now,
                lastUpdatedTimestamp: now,
            });
            appendLocationMessageToData(interactionData, targetLoc.id, newMsg);
            return {
                toolType: 'key',
                args,
                text: `Added new ${lockType} lock (${newLockId}) to "${targetLoc.name}" and added the matching key to your inventory.`,
                displayReplacement: `[🔒 Added ${lockType} lock to "${targetLoc.name}"]`,
            };
        } else {
            const lockIdToRemove = pArgs.get(2, 'key_id', 'lock_id', 'id');
            if (!lockIdToRemove) {
                return helpResult('key', 'action="remove_lock", location_id="...", key_id="...", key_type="physical|remote"', 'remove a lock UUID');
            }
            if (lockType === 'physical') {
                physicalLocks = removeLockUuid(physicalLocks, lockIdToRemove);
            } else {
                remoteLocks = removeLockUuid(remoteLocks, lockIdToRemove);
            }
            const hasAnyLocksLeft = physicalLocks.length > 0 || remoteLocks.length > 0;
            const newMsg = buildUpdatedLocationMessage(prevLocMsg, {
                isLocked: hasAnyLocksLeft ? (prevLocMsg?.isLocked ?? false) : false,
                physicallockIds: physicalLocks,
                remotelockIds: remoteLocks,
                timelineId,
                firstCreatedTimestamp: now,
                lastUpdatedTimestamp: now,
            });
            appendLocationMessageToData(interactionData, targetLoc.id, newMsg);
            return {
                toolType: 'key',
                args,
                text: `Removed ${lockType} lock (${lockIdToRemove}) from "${targetLoc.name}".`,
                displayReplacement: `[🔓 Removed ${lockType} lock from "${targetLoc.name}"]`,
            };
        }
    }

    return { toolType: 'key', args, text: `[Error: Unknown key action "${action}"]`, displayReplacement: '[Error: Unknown action]' };
}

// ─── Dialogue ─────────────────────────────────────────────────────────────────

async function executeDialogue(args: string, nextMessage: BaseMessage, interactionData: InteractionData): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase();
    const allDialoguePrompts = nextMessage.character.dialoguePrompts || [];
    if (!action) {
        return helpResult('dialogue', 'action="list|recall", prompt_id="..."', 'manage dialogue prompts');
    }
    const perspectiveHistory = getPerspectiveMessageHistory(
        interactionData,
        nextMessage.character,
        characterExternalTextMessageTypes,
        undefined,
        nextMessage.timelineId,
    ) as TextMessage[];
    const filterFlags = getUniversalMessageFilterFlags(
        perspectiveHistory,
        useRuntimeStore.getState().allPromptBlocks,
        interactionData.contexts || [],
        interactionData.locations || [],
    );
    const filteredHistory = perspectiveHistory.filter((_, i) => !filterFlags[i]);
    const characterIdArray = filteredHistory.map(m => m.character.id);
    const textArray = filteredHistory.map(m => m.text);
    const searchSpace = buildDialogueSearchSpace(textArray);
    const combinationCache: CombinationCache = {};
    const evalContext: TriggerEvaluationContext = {
        characterIdArray,
        textArray,
        selectedCharacterId: nextMessage.character.id,
        protagonistIds: interactionData.protagonistIds || [],
        fallbackSearchSpace: searchSpace,
        combinationCache,
    };
    const activeDialoguePrompts = getActiveDialoguePrompts(allDialoguePrompts, evalContext);
    if (action === 'list') {
        const entries = activeDialoguePrompts.map(dp => `${dp.id} | ${dp.name}`);
        return { toolType: 'dialogue', args, text: entries.join('\n') || 'No active dialogue prompts', displayReplacement: `[💬 ${entries.length} active prompt(s)]` };
    }
    if (action === 'recall') {
        const rawQueryId = pArgs.get(1, 'prompt_id', 'id') || (!pArgs.isJson ? pArgs.positional.slice(1).join(' ') : '');
        if (!rawQueryId) {
            return helpResult('dialogue', 'action="list|recall", prompt_id="..."', 'manage dialogue prompts');
        }
        const queryId = rawQueryId.toLowerCase();
        const matched = activeDialoguePrompts.filter(dp => dp.id.toLowerCase() === queryId || dp.id.toLowerCase().startsWith(queryId));
        if (matched.length > 0) {
            const recalled = await collectActiveDialoguePromptContent(matched, evalContext);
            return { toolType: 'dialogue', args, text: recalled.join('\n') || 'No active instructions', displayReplacement: `[💬 Recalled ${recalled.length} instruction(s)]` };
        }
        if (nextMessage.character.useEmbeddingModelForDialoguePrompts && nextMessage.character.dialogueRetrievalConfiguration) {
            const queryVector = await embeddingEngine.embed(rawQueryId);
            if (queryVector) {
                const items: RetrievableItem[] = activeDialoguePrompts.map(dp => ({
                    id: dp.id, name: dp.name, text: dp.text, embedding: dp.embedding, firstCreatedTimestamp: dp.firstCreatedTimestamp
                }));
                const overrideConfig = { ...nextMessage.character.dialogueRetrievalConfiguration, topK: 3, tokenBudget: 512 };
                const results = await retrieveRelevantContext(queryVector, rawQueryId, items, overrideConfig);
                if (results.length > 0) {
                    return {
                        toolType: 'dialogue',
                        args,
                        text: results.map(r => `[${r.name || 'Instruction'}]: ${r.text}`).join('\n---\n'),
                        displayReplacement: `[💬 Semantic Recall: ${results.length} instructions]`
                    };
                }
            }
        }
        return { toolType: 'dialogue', args, text: `No active dialogue prompt matching "${rawQueryId}".`, displayReplacement: '[💬 No match]' };
    }
    return { toolType: 'dialogue', args, text: `[Error: Unknown dialogue action "${action}"]`, displayReplacement: '[Error: Unknown action]' };
}

// ─── Knowledge ────────────────────────────────────────────────────────────────

async function executeKnowledge(args: string, nextMessage: BaseMessage, interactionData: InteractionData): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase();
    const allKnowledgePrompts = nextMessage.character.knowledgePrompts || [];
    if (!action) {
        return helpResult('knowledge', 'action="list|recall|fuzzy_recall", id="..."', 'inspect character knowledge base');
    }
    const perspectiveHistory = getPerspectiveMessageHistory(
        interactionData,
        nextMessage.character,
        characterExternalTextMessageTypes,
        undefined,
        nextMessage.timelineId,
    ) as TextMessage[];
    const filterFlags = getUniversalMessageFilterFlags(
        perspectiveHistory,
        useRuntimeStore.getState().allPromptBlocks,
        interactionData.contexts || [],
        interactionData.locations || [],
    );
    const filteredHistory = perspectiveHistory.filter((_, i) => !filterFlags[i]);
    const characterIdArray = filteredHistory.map(m => m.character.id);
    const textArray = filteredHistory.map(m => m.text);
    const searchSpace = textArray.join('\n');
    const combinationCache: CombinationCache = {};
    const activeKnowledgePrompts = allKnowledgePrompts.filter(kp =>
        isEntityActiveWithCache(
            kp.regularExpressionActivationTriggers,
            kp.regularExpressionDeactivationTriggers,
            kp.regularExpressionExclusionActivationTriggers,
            kp.regularExpressionExclusionDeactivationTriggers,
            characterIdArray,
            textArray,
            nextMessage.character.id,
            interactionData.protagonistIds || [],
            searchSpace,
            combinationCache
        )
    );
    if (action === 'list') {
        const entries = activeKnowledgePrompts.map(kp => `${kp.id} | ${kp.name}`);
        return { toolType: 'knowledge', args, text: entries.join('\n') || 'No active knowledge prompts', displayReplacement: `[🧠 ${entries.length} active prompt(s)]` };
    }
    if (action === 'recall') {
        const rawQueryId = pArgs.get(1, 'knowledge_id', 'id') || (!pArgs.isJson ? pArgs.positional.slice(1).join(' ') : '');
        if (!rawQueryId) {
            return helpResult('knowledge', 'action="list|recall|fuzzy_recall", id="..."', 'inspect character knowledge base');
        }
        const queryId = rawQueryId.toLowerCase();
        const matched = activeKnowledgePrompts.filter(kp => kp.id.toLowerCase() === queryId || kp.id.toLowerCase().startsWith(queryId));
        if (matched.length === 0) return { toolType: 'knowledge', args, text: `No active knowledge matching "${rawQueryId}".`, displayReplacement: '[🧠 No match]' };
        return { toolType: 'knowledge', args, text: matched.map(k => `[${k.name}]: ${k.text}`).join('\n'), displayReplacement: `[🧠 Recalled ${matched.length} entry(ies)]` };
    }
    if (action === 'fuzzy_recall') {
        const searchString = pArgs.getText(1, 'query', 'search', 'text');
        if (!searchString) return { toolType: 'knowledge', args, text: 'No search string provided for fuzzy recall.', displayReplacement: '[🧠 Fuzzy Recall: Empty]' };
        if (!nextMessage.character.useEmbeddingModelForKnowledgePrompts || !nextMessage.character.knowledgeRetrievalConfiguration) {
            return { toolType: 'knowledge', args, text: "Semantic search is disabled for this character's knowledge prompts.", displayReplacement: '[🧠 Fuzzy Recall: Disabled]' };
        }
        const queryVector = await embeddingEngine.embed(searchString);
        if (!queryVector) {
            return { toolType: 'knowledge', args, text: 'Failed to generate embedding for fuzzy recall.', displayReplacement: '[🧠 Fuzzy Recall: Error]' };
        }
        const items: RetrievableItem[] = activeKnowledgePrompts.map(kp => ({
            id: kp.id,
            name: kp.name,
            text: kp.text,
            embedding: kp.embedding,
            firstCreatedTimestamp: kp.firstCreatedTimestamp
        }));
        const results = await retrieveRelevantContext(queryVector, searchString, items, nextMessage.character.knowledgeRetrievalConfiguration);
        if (results.length === 0) {
            return { toolType: 'knowledge', args, text: `No active knowledge semantically matched for "${searchString}".`, displayReplacement: '[🧠 Fuzzy Recall: No match]' };
        }
        return {
            toolType: 'knowledge',
            args,
            text: results.map(r => `[${r.name || 'Lore'}]: ${r.text}`).join('\n---\n'),
            displayReplacement: `[🧠 Fuzzy Recall: ${results.length} entries]`
        };
    }
    return { toolType: 'knowledge', args, text: `[Error: Unknown knowledge action "${action}"]`, displayReplacement: '[Error: Unknown action]' };
}

// ─── Memory ───────────────────────────────────────────────────────────────────

async function executeMemory(args: string, nextMessage: BaseMessage, interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const store = useRuntimeStore.getState();
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase();
    const character = nextMessage.character;
    if (!action) {
        return helpResult('memory', 'action="list|recall|save", id="..."', 'manage persistent character memories');
    }
    if (action === 'list') {
        const entries: string[] = [];
        for (const [key, mems] of Object.entries(character.memories || {})) {
            for (const mem of mems) entries.push(`[${key}] ${mem.id}: ${mem.name}`);
        }
        return { toolType: 'memory', args, text: entries.join('\n') || 'No memories stored', displayReplacement: `[🧠 ${entries.length} memories]` };
    }
    if (action === 'recall') {
        const queryId = pArgs.get(1, 'memory_id', 'id') || (!pArgs.isJson ? pArgs.positional.slice(1).join(' ') : undefined);
        const latest = findLatestMessageFromInteractionData(interactionData, character, undefined, nextMessage.timelineId);
        const knownNames = latest?.message.knownCharacterNames;
        if (queryId) {
            const q = queryId.toLowerCase();
            for (const [, mems] of Object.entries(character.memories || {})) {
                const found = mems.find(m => m.id.toLowerCase() === q || m.id.toLowerCase().startsWith(q));
                if (found) {
                    const detokenized = detokenizeMemoryContent(
                        found.text,
                        interactionData.participants,
                        interactionData.locations,
                        knownNames,
                    );
                    return { toolType: 'memory', args, text: detokenized, displayReplacement: `[🧠 Recalled "${found.name}"]` };
                }
            }
            const retrieved = await retrieveEligibleMemories(
                character,
                interactionData,
                queryId,
                store.allRawInteractionDataShells,
                knownNames,
            );
            if (retrieved) {
                return {
                    toolType: 'memory',
                    args,
                    text: retrieved,
                    displayReplacement: '[🧠 Semantic Recall]'
                };
            }
            return { toolType: 'memory', args, text: `Memory "${queryId}" not found.`, displayReplacement: '[🧠 Not found]' };
        }
        const retrieved = await retrieveEligibleMemories(
            character,
            interactionData,
            '',
            store.allRawInteractionDataShells,
            knownNames,
        );
        return {
            toolType: 'memory',
            args,
            text: retrieved || 'No memories found',
            displayReplacement: '[🧠 Recalled memories]'
        };
    }
    if (action === 'save') {
        if (context.signal?.aborted) {
            return { toolType: 'memory', args, text: '[Error: Failed to summarize memory]', displayReplacement: '[Error: Memory error]' };
        }
        const others = interactionData.participants.filter(p => p.id !== character.id);
        const summary = await generateCharacterMemory(
            interactionData,
            character,
            store.allPromptBlocks,
            '',
            512,
            nextMessage.timelineId,
            context.signal,
        );
        if (!summary || context.signal?.aborted) {
            return { toolType: 'memory', args, text: '[Error: Failed to summarize memory]', displayReplacement: '[Error: Memory error]' };
        }
        const ts = Date.now();
        if (!character.memories) character.memories = {};
        for (const o of others) {
            if (!character.memories[o.id]) character.memories[o.id] = [];
            character.memories[o.id].push({
                id: uuidv4(),
                name: `Memory with ${o.name}`,
                text: summary,
                interactionDataId: interactionData.id,
                firstCreatedTimestamp: ts,
                lastUpdatedTimestamp: ts
            });
        }
        await store.saveEntity('character', character as Entity).catch(() => saveRawCharacter(character).catch(console.warn));
        context.addToast?.(`🧠 Memory saved for ${character.name}`, 'success');
        return { toolType: 'memory', args, text: `Saved memory: ${summary}`, displayReplacement: '[🧠 Memory saved]' };
    }
    return { toolType: 'memory', args, text: `[Error: Unknown memory action "${action}"]`, displayReplacement: '[Error: Unknown action]' };
}

// ─── Clothing ─────────────────────────────────────────────────────────────────

function computeCoveredClothingIds(
    clothings: Character['clothings'],
    wearingStatus: Record<string, boolean>,
): Set<string> {
    const coveredIds = new Set<string>();
    if (!clothings || clothings.length === 0) return coveredIds;
    const clothingMap = new Map(clothings.map(c => [c.id, c]));
    for (const clothing of clothings) {
        if (!wearingStatus[clothing.id]) continue;
        const queue = [...(clothing.clothingIdBindings || [])];
        while (queue.length > 0) {
            const boundId = queue.shift();
            if (!boundId || coveredIds.has(boundId)) continue;
            coveredIds.add(boundId);
            const boundClothing = clothingMap.get(boundId);
            if (boundClothing?.clothingIdBindings) {
                for (const transitiveBound of boundClothing.clothingIdBindings) {
                    if (!coveredIds.has(transitiveBound)) queue.push(transitiveBound);
                }
            }
        }
    }
    return coveredIds;
}

function resolveInitialClothingStatuses(
    targetChar: Character,
    existingStatuses?: Record<string, boolean>,
): Record<string, boolean> {
    const statuses: Record<string, boolean> = existingStatuses ? { ...existingStatuses } : {};
    for (const c of targetChar.clothings || []) {
        if (!(c.id in statuses)) {
            const prob = c.initialWearingProbability ?? 1;
            statuses[c.id] = prob >= 1;
        }
    }
    return statuses;
}

function findLatestUntransfiguredClothingStatuses(
    interactionData: InteractionData,
    targetChar: Character,
    timelineId?: number,
): Record<string, boolean> | undefined {
    const normTimeline = normalizeTimelineId(timelineId);
    const allMsgs = getGlobalMessageHistory(interactionData);
    for (let i = allMsgs.length - 1; i >= 0; i--) {
        const msg = allMsgs[i];
        if (msg.character.id !== targetChar.id) continue;
        if (normalizeTimelineId(msg.timelineId) !== normTimeline) continue;
        if (!msg.characterAppearance) {
            if (msg.characterClothingWearingStatuses && Object.keys(msg.characterClothingWearingStatuses).length > 0) {
                return { ...msg.characterClothingWearingStatuses };
            }
        }
    }
    return undefined;
}

function executeClothing(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    let action = pArgs.get(-1, 'action', 'command')?.toLowerCase();
    let charQuery = pArgs.get(-1, 'character_id', 'character');
    let clothingQuery = pArgs.get(-1, 'clothing_id', 'clothing', 'item');
    if (!pArgs.isJson) {
        charQuery = pArgs.get(0, 'character_id', 'character');
        action = pArgs.get(1, 'action', 'command')?.toLowerCase();
        clothingQuery = pArgs.get(2, 'clothing_id', 'clothing', 'item');
        if (charQuery && (charQuery.toLowerCase() === 'wear' || charQuery.toLowerCase() === 'remove' || charQuery.toLowerCase() === 'list')) {
            action = charQuery.toLowerCase();
            charQuery = pArgs.get(1, 'character_id', 'character');
            clothingQuery = pArgs.get(2, 'clothing_id', 'clothing', 'item') || pArgs.positional.slice(2).join(' ');
        } else if (!clothingQuery && pArgs.positional.length > 2) {
            clothingQuery = pArgs.positional.slice(2).join(' ');
        }
    }
    const selfTimelineId = normalizeTimelineId(nextMessage.timelineId);
    if (action === 'list') {
        const targetInst: ResolvedCharacterInstance | undefined = charQuery
            ? resolveCharacterInstance(charQuery, interactionData)
            : {
                character: nextMessage.character,
                timelineId: selfTimelineId,
                explicitTimeline: true,
                instanceId: formatCharacterInstanceId(nextMessage.character.id, selfTimelineId),
                displayName: formatCharacterInstanceName(nextMessage.character.name, selfTimelineId),
            };
        if (!targetInst) return { toolType: 'clothing', args, text: `[Error: Character "${charQuery}" not found]`, displayReplacement: '[Error: Character not found]' };
        const targetChar = targetInst.character;
        const isExactSelf = targetChar.id === nextMessage.character.id && targetInst.timelineId === selfTimelineId;
        const latest = findLatestMessageFromInteractionData(
            interactionData,
            targetChar,
            undefined,
            targetInst.timelineId,
        );
        const activeAppearance = isExactSelf
            ? (nextMessage.characterAppearance ?? latest?.message?.characterAppearance)
            : latest?.message?.characterAppearance;
        const effectiveChar = activeAppearance ?? targetChar;
        const rawStatuses = isExactSelf
            ? (nextMessage.characterClothingWearingStatuses && Object.keys(nextMessage.characterClothingWearingStatuses).length > 0
                ? nextMessage.characterClothingWearingStatuses
                : latest?.message?.characterClothingWearingStatuses)
            : latest?.message?.characterClothingWearingStatuses;
        const statuses = resolveInitialClothingStatuses(effectiveChar, rawStatuses);
        const coveredIds = computeCoveredClothingIds(effectiveChar.clothings || [], statuses);
        const items = (effectiveChar.clothings || []).map(c => {
            const worn = Boolean(statuses[c.id]);
            return {
                clothing_id: c.id,
                name: c.name,
                worn,
                visible: worn && !coveredIds.has(c.id),
                clothing_id_bindings: c.clothingIdBindings || [],
            };
        });
        return { toolType: 'clothing', args, text: JSON.stringify({ character_id: targetInst.instanceId, clothings: items }), displayReplacement: `[👕 ${items.length} clothing item(s)]` };
    }
    if (!charQuery || !action || !clothingQuery) {
        return helpResult('clothing', 'action="wear|remove", character_id="...", clothing_id="..."', 'manage worn clothing items');
    }
    const targetInst = resolveCharacterInstance(charQuery, interactionData);
    if (!targetInst) return { toolType: 'clothing', args, text: `[Error: Character "${charQuery}" not found]`, displayReplacement: '[Error: Character not found]' };
    const { character: targetChar, timelineId: targetTimelineId } = targetInst;
    const targetDisplayName = getActorPerspectiveName(nextMessage.character, nextMessage.timelineId, targetChar, targetTimelineId, interactionData);
    const isExactSelf = targetChar.id === nextMessage.character.id && targetTimelineId === selfTimelineId;
    if (!isExactSelf) {
        if (!isInstanceCoLocatedWith(interactionData, nextMessage.character, selfTimelineId, targetChar, targetTimelineId)) {
            return { toolType: 'clothing', args, text: `[Error: Character "${targetDisplayName}" is not co-located with you]`, displayReplacement: '[Error: Not co-located]' };
        }
    }
    const targetLatest = findLatestMessageFromInteractionData(
        interactionData,
        targetChar,
        undefined,
        targetTimelineId,
    );
    if (!isExactSelf && !targetLatest) {
        return { toolType: 'clothing', args, text: `[Error: Target "${targetDisplayName}" has no message history]`, displayReplacement: '[Error: Target missing]' };
    }
    const activeAppearance = isExactSelf
        ? (nextMessage.characterAppearance ?? targetLatest?.message?.characterAppearance)
        : targetLatest?.message?.characterAppearance;
    const effectiveChar = activeAppearance ?? targetChar;
    const q = clothingQuery.toLowerCase();
    const clothing = effectiveChar.clothings?.find(c => c.id.toLowerCase() === q || c.id.toLowerCase().startsWith(q));
    if (!clothing) return { toolType: 'clothing', args, text: `[Error: Clothing "${clothingQuery}" not found on ${targetDisplayName}]`, displayReplacement: '[Error: Clothing not found]' };
    const baseStatuses = isExactSelf
        ? (nextMessage.characterClothingWearingStatuses && Object.keys(nextMessage.characterClothingWearingStatuses).length > 0
            ? nextMessage.characterClothingWearingStatuses
            : targetLatest?.message?.characterClothingWearingStatuses)
        : targetLatest?.message?.characterClothingWearingStatuses;
    const wearing = resolveInitialClothingStatuses(effectiveChar, baseStatuses);
    if (action === 'wear') {
        wearing[clothing.id] = true;
        if (isExactSelf) {
            nextMessage.characterClothingWearingStatuses = wearing;
        } else {
            appendPendingAction(nextMessage, {
                type: 'clothing' as pendingToolActionType,
                payload: {
                    characterId: targetInst.instanceId,
                    characterName: targetDisplayName,
                    clothingStatuses: JSON.stringify(wearing),
                },
            });
        }
        return { toolType: 'clothing', args, text: `${targetDisplayName} wore "${clothing.name}".`, displayReplacement: `[👕 Wore "${clothing.name}"]` };
    }
    if (action === 'remove') {
        wearing[clothing.id] = false;
        if (isExactSelf) {
            nextMessage.characterClothingWearingStatuses = wearing;
        } else {
            appendPendingAction(nextMessage, {
                type: 'clothing' as pendingToolActionType,
                payload: {
                    characterId: targetInst.instanceId,
                    characterName: targetDisplayName,
                    clothingStatuses: JSON.stringify(wearing),
                },
            });
        }
        return { toolType: 'clothing', args, text: `${targetDisplayName} removed "${clothing.name}".`, displayReplacement: `[👕 Removed "${clothing.name}"]` };
    }
    return { toolType: 'clothing', args, text: `[Error: Unknown clothing action "${action}"]`, displayReplacement: '[Error: Unknown action]' };
}

// ─── Stretcher ────────────────────────────────────────────────────────────────

function executeStretcher(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const selfTimelineId = normalizeTimelineId(nextMessage.timelineId);
    const currentLocation = getCurrentLocation(interactionData, nextMessage.character, selfTimelineId);
    let action = pArgs.get(0, 'action', 'command')?.toLowerCase() || 'carry';
    let targetCharQuery = pArgs.get(1, 'character_id', 'target_character_id', 'target', 'character');
    let destLocQuery = pArgs.get(2, 'location_id', 'destination_location_id', 'destination', 'to');
    const quietLeave = pArgs.getBoolean(-1, 'quiet_leave');
    const quietEnter = pArgs.getBoolean(-1, 'quiet_enter');
    if (!pArgs.isJson && action && !['carry', 'list'].includes(action)) {
        targetCharQuery = pArgs.positional[0];
        destLocQuery = pArgs.positional[1];
        action = 'carry';
    }
    const coLocatedOthers = getCharacterTimelineInstances(interactionData).filter(inst => {
        if (inst.character.id === nextMessage.character.id && inst.timelineId === selfTimelineId) {
            return false;
        }
        return isInstanceCoLocatedWith(interactionData, nextMessage.character, selfTimelineId, inst.character, inst.timelineId);
    });
    if (action === 'list') {
        const characters = coLocatedOthers.map(inst => {
            const latestMsg = findLatestMessageFromInteractionData(interactionData, inst.character, undefined, inst.timelineId)?.message;
            const unconsciousDuration = latestMsg?.unconsciousDuration;
            return {
                character_id: formatCharacterInstanceId(inst.character.id, inst.timelineId),
                name: formatCharacterInstanceName(inst.character.name, inst.timelineId),
                is_unconscious: unconsciousDuration !== undefined && unconsciousDuration > 0,
                unconscious_duration: unconsciousDuration ?? null,
            };
        });
        const reachable = getReachableLocationsByCharacter(interactionData, nextMessage.character, undefined, selfTimelineId).map(l => ({
            location_id: l.id,
            name: l.name,
            locked: isLocationLocked(interactionData, l.id),
        }));
        return {
            toolType: 'stretcher',
            args,
            text: JSON.stringify({
                current_location_id: currentLocation?.id ?? null,
                current_location_name: currentLocation?.name ?? null,
                co_located_characters: characters,
                reachable_locations: reachable,
            }),
            displayReplacement: `[🚑 ${characters.length} character(s), ${reachable.length} location(s)]`,
        };
    }
    if (action !== 'carry') {
        return {
            toolType: 'stretcher',
            args,
            text: `[Error: Unknown stretcher action "${action}". Expected carry or list.]`,
            displayReplacement: '[Error: Unknown action]',
        };
    }
    if (!targetCharQuery || !destLocQuery) {
        return helpResult(
            'stretcher',
            'action="carry|list", character_id="...", location_id="...", quiet_leave=False, quiet_enter=False',
            'carry a co-located character to an adjacent location',
        );
    }
    if (!currentLocation) {
        return { toolType: 'stretcher', args, text: '[Error: Current character location unknown]', displayReplacement: '[Error: Unknown location]' };
    }
    const resolvedTarget = resolveCharacterInstance(targetCharQuery, interactionData);
    if (!resolvedTarget) {
        return { toolType: 'stretcher', args, text: `[Error: Character "${targetCharQuery}" not found]`, displayReplacement: '[Error: Target not found]' };
    }
    const isExactSelf =
        resolvedTarget.character.id === nextMessage.character.id &&
        resolvedTarget.timelineId === selfTimelineId;
    if (isExactSelf) {
        return { toolType: 'stretcher', args, text: '[Error: You cannot carry yourself on a stretcher]', displayReplacement: '[Error: Cannot carry self]' };
    }
    const matchingCoLocated = coLocatedOthers.find(inst =>
        inst.character.id === resolvedTarget.character.id &&
        (!resolvedTarget.explicitTimeline || inst.timelineId === resolvedTarget.timelineId)
    );
    if (!matchingCoLocated) {
        return {
            toolType: 'stretcher',
            args,
            text: `[Error: Character is not co-located with you at "${currentLocation.name}"]`,
            displayReplacement: '[Error: Target not co-located]',
        };
    }
    const targetLocation = resolveLocation(destLocQuery, interactionData);
    if (!targetLocation) {
        return { toolType: 'stretcher', args, text: `[Error: Location "${destLocQuery}" not found]`, displayReplacement: '[Error: Location not found]' };
    }
    if (targetLocation.id === currentLocation.id) {
        return { toolType: 'stretcher', args, text: `Already at "${targetLocation.name}".`, displayReplacement: `[🚑 Already at "${targetLocation.name}"]` };
    }
    const reachable = getReachableLocationsByCharacter(interactionData, nextMessage.character, undefined, selfTimelineId);
    const isAdjacent = reachable.some(l => l.id === targetLocation.id);
    if (!isAdjacent) {
        if (isLocationLocked(interactionData, targetLocation.id)) {
            return { toolType: 'stretcher', args, text: `[Error: Location "${targetLocation.name}" is locked]`, displayReplacement: '[Error: Location locked]' };
        }
        return { toolType: 'stretcher', args, text: `[Error: Location "${targetLocation.name}" is not adjacent]`, displayReplacement: '[Error: Not adjacent]' };
    }
    const targetInstanceId = formatCharacterInstanceId(matchingCoLocated.character.id, matchingCoLocated.timelineId);
    const targetDisplayName = getActorPerspectiveName(nextMessage.character, nextMessage.timelineId, matchingCoLocated.character, matchingCoLocated.timelineId, interactionData);
    appendPendingAction(nextMessage, {
        type: 'stretcher' as pendingToolActionType,
        payload: {
            characterId: targetInstanceId,
            characterName: targetDisplayName,
            destinationLocationId: targetLocation.id,
            destinationLocationName: targetLocation.name,
            quietLeave: String(quietLeave),
            quietEnter: String(quietEnter),
        },
    });
    if (quietLeave) {
        return { toolType: 'stretcher', args, text: '', displayReplacement: '' };
    }
    return {
        toolType: 'stretcher',
        args,
        text: `${nextMessage.character.name} carried ${targetDisplayName} out of "${currentLocation.name}" toward "${targetLocation.name}".`,
        displayReplacement: `[🚑 Carrying ${targetDisplayName} to "${targetLocation.name}"]`,
    };
}

// ─── Sedative ─────────────────────────────────────────────────────────────────

function executeSedative(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const selfTimelineId = normalizeTimelineId(nextMessage.timelineId);
    let action = pArgs.get(0, 'action', 'command')?.toLowerCase() || 'sedate';
    let targetCharQuery = pArgs.get(1, 'target_character_id', 'target', 'character_id', 'character');
    let turns = pArgs.getNumber(2, 'turns', 'duration', 'count');
    if (!pArgs.isJson && action && !['sedate', 'wake', 'list'].includes(action)) {
        if (pArgs.positional.length === 1 && /^\d+$/.test(action)) {
            turns = Number.parseInt(action, 10);
            targetCharQuery = undefined;
            action = 'sedate';
        } else if (pArgs.positional.length >= 2) {
            targetCharQuery = pArgs.positional[0];
            turns = pArgs.getNumber(1);
            action = 'sedate';
        }
    }
    if (action === 'list') {
        const coLocatedInstances = getCharacterTimelineInstances(interactionData).filter(inst => {
            if (inst.character.id === nextMessage.character.id && inst.timelineId === selfTimelineId) {
                return true;
            }
            return isInstanceCoLocatedWith(interactionData, nextMessage.character, selfTimelineId, inst.character, inst.timelineId);
        });
        const targets = coLocatedInstances.map(inst => {
            const isSelf = inst.character.id === nextMessage.character.id && inst.timelineId === selfTimelineId;
            const latestMsg = findLatestMessageFromInteractionData(interactionData, inst.character, undefined, inst.timelineId)?.message;
            const unconsciousDuration = isSelf
                ? (nextMessage.unconsciousDuration ?? latestMsg?.unconsciousDuration)
                : latestMsg?.unconsciousDuration;
            return {
                character_id: formatCharacterInstanceId(inst.character.id, inst.timelineId),
                name: formatCharacterInstanceName(inst.character.name, inst.timelineId),
                is_unconscious: unconsciousDuration !== undefined && unconsciousDuration > 0,
                unconscious_duration: unconsciousDuration ?? null,
            };
        });
        return {
            toolType: 'sedative',
            args,
            text: JSON.stringify({ targets }),
            displayReplacement: `[💉 ${targets.length} target(s)]`,
        };
    }
    const targetInst: ResolvedCharacterInstance | undefined = targetCharQuery
        ? resolveCharacterInstance(targetCharQuery, interactionData)
        : {
            character: nextMessage.character,
            timelineId: selfTimelineId,
            explicitTimeline: true,
            instanceId: formatCharacterInstanceId(nextMessage.character.id, selfTimelineId),
            displayName: formatCharacterInstanceName(nextMessage.character.name, selfTimelineId),
        };
    if (!targetInst) {
        return {
            toolType: 'sedative',
            args,
            text: `[Error: Target character "${targetCharQuery}" not found]`,
            displayReplacement: '[Error: Target not found]',
        };
    }
    const { character: targetChar, timelineId: targetTimelineId } = targetInst;
    const targetDisplayName = getActorPerspectiveName(nextMessage.character, nextMessage.timelineId, targetChar, targetTimelineId, interactionData);
    const isExactSelf = targetChar.id === nextMessage.character.id && targetTimelineId === selfTimelineId;
    if (!isExactSelf) {
        if (!isInstanceCoLocatedWith(interactionData, nextMessage.character, selfTimelineId, targetChar, targetTimelineId)) {
            return {
                toolType: 'sedative',
                args,
                text: `[Error: Cannot use sedative on "${targetDisplayName}" because they are not co-located with you]`,
                displayReplacement: '[Error: Target not co-located]',
            };
        }
    }
    const targetLatest = findLatestMessageFromInteractionData(interactionData, targetChar, undefined, targetTimelineId);
    if (!isExactSelf && !targetLatest) {
        return {
            toolType: 'sedative',
            args,
            text: `[Error: Target "${targetDisplayName}" has no message history]`,
            displayReplacement: '[Error: Target missing]',
        };
    }
    if (action === 'sedate') {
        if (turns === undefined || !Number.isInteger(turns) || turns < 1) {
            return helpResult(
                'sedative',
                'action="sedate|wake|list", target_character_id="...", turns=1',
                'sedate yourself or a co-located character for a positive integer number of turns',
            );
        }
        if (isExactSelf) {
            nextMessage.unconsciousDuration = turns;
        } else {
            appendPendingAction(nextMessage, {
                type: 'sedative',
                payload: {
                    subAction: 'sedate',
                    characterId: targetInst.instanceId,
                    characterName: targetDisplayName,
                    turns: String(turns),
                },
            });
        }
        return {
            toolType: 'sedative',
            args,
            text: `${targetDisplayName} was sedated and will remain unconscious for ${turns} turn(s).`,
            displayReplacement: `[💉 Sedated ${targetDisplayName} (${turns} turn(s))]`,
        };
    }
    if (action === 'wake') {
        const currentDuration = isExactSelf
            ? (nextMessage.unconsciousDuration ?? targetLatest?.message?.unconsciousDuration)
            : targetLatest?.message?.unconsciousDuration;
        if (currentDuration === undefined || currentDuration <= 0) {
            return { toolType: 'sedative', args, text: `${targetDisplayName} is already conscious.`, displayReplacement: `[💉 ${targetDisplayName} already conscious]` };
        }
        if (isExactSelf) {
            nextMessage.unconsciousDuration = 0;
            nextMessage.wakeReason = 'forced';
            return { toolType: 'sedative', args, text: `${targetDisplayName} was woken up and is now conscious.`, displayReplacement: `[💉 Woke up ${targetDisplayName}]` };
        }
        const resistProb = computeWakeResistanceProbability(targetChar, interactionData, currentDuration, targetTimelineId);
        const resisted = Math.random() < resistProb;
        const shortened = resisted ? Math.max(1, Math.floor(currentDuration / 2)) : 0;
        appendPendingAction(nextMessage, {
            type: 'sedative',
            payload: {
                subAction: 'wake',
                characterId: targetInst.instanceId,
                characterName: targetDisplayName,
                wakeOutcome: resisted ? 'resisted' : 'success',
                turns: String(shortened),
            },
        });
        return resisted
            ? { toolType: 'sedative', args, text: `${targetDisplayName} stirs groggily but does not wake (${shortened} turn(s) remaining).`, displayReplacement: `[💉 ${targetDisplayName} stirred, still asleep]` }
            : { toolType: 'sedative', args, text: `${targetDisplayName} was woken up and is now conscious.`, displayReplacement: `[💉 Woke up ${targetDisplayName}]` };
    }
    return {
        toolType: 'sedative',
        args,
        text: `[Error: Unknown sedative action "${action}". Expected sedate, wake, or list.]`,
        displayReplacement: '[Error: Unknown action]',
    };
}

// ─── Transfigure ──────────────────────────────────────────────────────────────

function executeTransfigure(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const allCharacters = useRuntimeStore.getState().allCharacters || [];
    const selfTimelineId = normalizeTimelineId(nextMessage.timelineId);
    let action = pArgs.get(0, 'action', 'command')?.toLowerCase() || 'transfigure';
    let targetCharQuery = pArgs.get(1, 'target_character_id', 'target', 'character_id', 'character');
    let appearanceCharQuery = pArgs.get(2, 'appearance_character_id', 'appearance_id', 'appearance', 'into', 'form');
    if (!pArgs.isJson && action && !['transfigure', 'revert', 'list'].includes(action)) {
        if (pArgs.positional.length === 1) {
            appearanceCharQuery = action;
            action = 'transfigure';
        } else if (pArgs.positional.length >= 2) {
            targetCharQuery = pArgs.positional[0];
            appearanceCharQuery = pArgs.positional[1];
            action = 'transfigure';
        }
    }
    if (action === 'list') {
        const coLocatedTargets = getCharacterTimelineInstances(interactionData)
            .filter(inst => {
                if (inst.character.id === nextMessage.character.id && inst.timelineId === selfTimelineId) {
                    return true;
                }
                return isInstanceCoLocatedWith(interactionData, nextMessage.character, selfTimelineId, inst.character, inst.timelineId);
            })
            .map(inst => {
                const latestMsg = findLatestMessageFromInteractionData(interactionData, inst.character, undefined, inst.timelineId)?.message;
                const isSelf = inst.character.id === nextMessage.character.id && inst.timelineId === selfTimelineId;
                const currentAppearance = isSelf
                    ? (nextMessage.characterAppearance ?? latestMsg?.characterAppearance)
                    : latestMsg?.characterAppearance;
                return {
                    character_id: formatCharacterInstanceId(inst.character.id, inst.timelineId),
                    name: formatCharacterInstanceName(inst.character.name, inst.timelineId),
                    current_appearance_id: currentAppearance?.id ?? null,
                    current_appearance_name: currentAppearance?.name ?? null,
                };
            });
        const availableAppearances = allCharacters.map(c => ({
            appearance_character_id: c.id,
            name: c.name,
        }));
        return {
            toolType: 'transfigure',
            args,
            text: JSON.stringify({
                co_located_targets: coLocatedTargets,
                available_appearances: availableAppearances,
            }),
            displayReplacement: `[🪄 ${availableAppearances.length} appearance(s)]`,
        };
    }
    const targetInst: ResolvedCharacterInstance | undefined = targetCharQuery
        ? resolveCharacterInstance(targetCharQuery, interactionData, allCharacters)
        : {
            character: nextMessage.character,
            timelineId: selfTimelineId,
            explicitTimeline: true,
            instanceId: formatCharacterInstanceId(nextMessage.character.id, selfTimelineId),
            displayName: formatCharacterInstanceName(nextMessage.character.name, selfTimelineId),
        };
    if (!targetInst) {
        return {
            toolType: 'transfigure',
            args,
            text: `[Error: Target character "${targetCharQuery}" not found]`,
            displayReplacement: '[Error: Target not found]',
        };
    }
    const { character: targetChar, timelineId: targetTimelineId } = targetInst;
    const targetDisplayName = getActorPerspectiveName(nextMessage.character, nextMessage.timelineId, targetChar, targetTimelineId, interactionData);
    const isExactSelf = targetChar.id === nextMessage.character.id && targetTimelineId === selfTimelineId;
    if (!isExactSelf) {
        if (!isInstanceCoLocatedWith(interactionData, nextMessage.character, selfTimelineId, targetChar, targetTimelineId)) {
            return {
                toolType: 'transfigure',
                args,
                text: `[Error: Cannot transfigure "${targetDisplayName}" because they are not co-located with you]`,
                displayReplacement: '[Error: Target not co-located]',
            };
        }
    }
    const targetLatest = findLatestMessageFromInteractionData(interactionData, targetChar, undefined, targetTimelineId);
    if (!isExactSelf && !targetLatest) {
        return {
            toolType: 'transfigure',
            args,
            text: `[Error: Target "${targetDisplayName}" has no message history]`,
            displayReplacement: '[Error: Target missing]',
        };
    }
    const restoreToOriginalForm = (): ToolResult => {
        const originalClothingStatuses = findLatestUntransfiguredClothingStatuses(
            interactionData,
            targetChar,
            targetTimelineId,
        );
        const restoredStatuses = resolveInitialClothingStatuses(targetChar, originalClothingStatuses);
        if (isExactSelf) {
            delete nextMessage.characterAppearance;
            nextMessage.characterClothingWearingStatuses = restoredStatuses;
        } else {
            appendPendingAction(nextMessage, {
                type: 'transfigure' as pendingToolActionType,
                payload: {
                    characterId: targetInst.instanceId,
                    characterName: targetDisplayName,
                    appearanceCharacterId: 'revert',
                    clothingStatuses: JSON.stringify(restoredStatuses),
                },
            });
        }
        return {
            toolType: 'transfigure',
            args,
            text: `${targetDisplayName} reverted to their original form and clothing.`,
            displayReplacement: `[🪄 ${targetDisplayName} reverted to original form]`,
        };
    };
    if (action === 'revert') {
        return restoreToOriginalForm();
    }
    if (action === 'transfigure') {
        if (!appearanceCharQuery) {
            return helpResult(
                'transfigure',
                'action="transfigure|revert|list", target_character_id="...", appearance_character_id="..."',
                'transform outer appearance into a character from the global pool or revert to original form',
            );
        }
        const { characterId: parsedAppearanceId } = parseCharacterTimelineKey(appearanceCharQuery);
        const q = parsedAppearanceId.toLowerCase();
        const appearanceChar = allCharacters.find(
            c => c.id.toLowerCase() === q || c.id.toLowerCase().startsWith(q)
        );
        if (!appearanceChar) {
            return {
                toolType: 'transfigure',
                args,
                text: `[Error: Appearance character "${appearanceCharQuery}" not found in global character pool]`,
                displayReplacement: '[Error: Appearance not found]',
            };
        }
        if (appearanceChar.id === targetChar.id) {
            return restoreToOriginalForm();
        }
        const newClothingStatuses = resolveInitialClothingStatuses(appearanceChar);
        if (isExactSelf) {
            nextMessage.characterAppearance = appearanceChar;
            nextMessage.characterClothingWearingStatuses = newClothingStatuses;
        } else {
            appendPendingAction(nextMessage, {
                type: 'transfigure' as pendingToolActionType,
                payload: {
                    characterId: targetInst.instanceId,
                    characterName: targetDisplayName,
                    appearanceCharacterId: appearanceChar.id,
                    clothingStatuses: JSON.stringify(newClothingStatuses),
                },
            });
        }
        const appearanceName = getActorPerspectiveName(nextMessage.character, nextMessage.timelineId, appearanceChar, undefined, interactionData);
        return {
            toolType: 'transfigure',
            args,
            text: `${targetDisplayName} transfigured into the appearance of ${appearanceName}.`,
            displayReplacement: `[🪄 ${targetDisplayName} → ${appearanceName}]`,
        };
    }
    return {
        toolType: 'transfigure',
        args,
        text: `[Error: Unknown transfigure action "${action}". Expected transfigure, revert, or list.]`,
        displayReplacement: '[Error: Unknown action]',
    };
}

// ─── Mind Control ─────────────────────────────────────────────────────────────

function cloneMindControlPrompts(
    source?: Record<string, string[]>,
): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    if (!source) return out;
    for (const [controllerId, prompts] of Object.entries(source)) {
        if (Array.isArray(prompts) && prompts.length > 0) {
            out[controllerId] = [...prompts];
        }
    }
    return out;
}

function executeMindControl(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const selfTimelineId = normalizeTimelineId(nextMessage.timelineId);
    const controllerId = nextMessage.character.id;
    let action = pArgs.get(0, 'action', 'command')?.toLowerCase() || 'add';
    let targetCharQuery = pArgs.get(1, 'target_character_id', 'target', 'character_id', 'character');
    let indexArg = pArgs.getNumber(2, 'index', 'idx');
    let promptText =
        action === 'change'
            ? pArgs.getRest(3, 'prompt', 'instruction', 'text', 'order')
            : pArgs.getRest(2, 'prompt', 'instruction', 'text', 'order');
    if (!pArgs.isJson && action === 'change' && targetCharQuery !== undefined && /^\d+$/.test(targetCharQuery)) {
        indexArg = Number.parseInt(targetCharQuery, 10);
        targetCharQuery = undefined;
        promptText = pArgs.getRest(2, 'prompt', 'instruction', 'text', 'order');
    }
    if (!pArgs.isJson && action && !['add', 'change', 'remove', 'clear', 'list'].includes(action)) {
        if (pArgs.positional.length === 1) {
            promptText = action;
            action = 'add';
        } else if (pArgs.positional.length >= 2) {
            targetCharQuery = pArgs.positional[0];
            promptText = pArgs.positional.slice(1).join(' ');
            action = 'add';
        }
    }
    const resolveTarget = (): { targetInst?: ResolvedCharacterInstance; error?: ToolResult } => {
        if (!targetCharQuery) {
            return {
                targetInst: {
                    character: nextMessage.character,
                    timelineId: selfTimelineId,
                    explicitTimeline: true,
                    instanceId: formatCharacterInstanceId(nextMessage.character.id, selfTimelineId),
                    displayName: formatCharacterInstanceName(nextMessage.character.name, selfTimelineId),
                },
            };
        }
        const resolved = resolveCharacterInstance(targetCharQuery, interactionData);
        if (!resolved) {
            return {
                error: {
                    toolType: 'mind_control',
                    args,
                    text: `[Error: Target character "${targetCharQuery}" not found]`,
                    displayReplacement: '[Error: Target not found]',
                },
            };
        }
        return { targetInst: resolved };
    };
    if (action === 'list') {
        if (!targetCharQuery) {
            const coLocatedInstances = getCharacterTimelineInstances(interactionData).filter(inst => {
                if (inst.character.id === nextMessage.character.id && inst.timelineId === selfTimelineId) {
                    return true;
                }
                return isInstanceCoLocatedWith(interactionData, nextMessage.character, selfTimelineId, inst.character, inst.timelineId);
            });
            const listPayload = coLocatedInstances.map(inst => {
                const isSelf = inst.character.id === nextMessage.character.id && inst.timelineId === selfTimelineId;
                const latestMsg = findLatestMessageFromInteractionData(interactionData, inst.character, undefined, inst.timelineId)?.message;
                const map = isSelf
                    ? (nextMessage.mindControlPrompts ?? latestMsg?.mindControlPrompts ?? {})
                    : (latestMsg?.mindControlPrompts ?? {});
                const commands = (map[controllerId] || []).map((p, i) => ({ index: i + 1, prompt: p }));
                return {
                    character_id: formatCharacterInstanceId(inst.character.id, inst.timelineId),
                    name: formatCharacterInstanceName(inst.character.name, inst.timelineId),
                    commands,
                };
            });
            return {
                toolType: 'mind_control',
                args,
                text: JSON.stringify({ targets: listPayload }),
                displayReplacement: `[🌀 ${listPayload.length} target(s)]`,
            };
        }
        const { targetInst, error } = resolveTarget();
        if (error || !targetInst) return error!;
        const isExactSelf = targetInst.character.id === nextMessage.character.id && targetInst.timelineId === selfTimelineId;
        const latestMsg = findLatestMessageFromInteractionData(interactionData, targetInst.character, undefined, targetInst.timelineId)?.message;
        const map = isExactSelf
            ? (nextMessage.mindControlPrompts ?? latestMsg?.mindControlPrompts ?? {})
            : (latestMsg?.mindControlPrompts ?? {});
        const myCommands = (map[controllerId] || []).map((p, i) => ({ index: i + 1, prompt: p }));
        const targetDisplayName = getActorPerspectiveName(nextMessage.character, nextMessage.timelineId, targetInst.character, targetInst.timelineId, interactionData);
        return {
            toolType: 'mind_control',
            args,
            text: JSON.stringify({
                character_id: targetInst.instanceId,
                name: targetDisplayName,
                commands: myCommands,
            }),
            displayReplacement: `[🌀 Listed mind control on ${targetDisplayName}]`,
        };
    }
    const { targetInst, error } = resolveTarget();
    if (error || !targetInst) return error!;
    const { character: targetChar, timelineId: targetTimelineId } = targetInst;
    const targetDisplayName = getActorPerspectiveName(nextMessage.character, nextMessage.timelineId, targetChar, targetTimelineId, interactionData);
    const isExactSelf = targetChar.id === nextMessage.character.id && targetTimelineId === selfTimelineId;
    if (!isExactSelf) {
        if (!isInstanceCoLocatedWith(interactionData, nextMessage.character, selfTimelineId, targetChar, targetTimelineId)) {
            return {
                toolType: 'mind_control',
                args,
                text: `[Error: Cannot cast mind_control on "${targetDisplayName}" because they are not co-located with you]`,
                displayReplacement: '[Error: Target not co-located]',
            };
        }
    }
    const targetLatest = findLatestMessageFromInteractionData(interactionData, targetChar, undefined, targetTimelineId);
    if (!isExactSelf && !targetLatest) {
        return {
            toolType: 'mind_control',
            args,
            text: `[Error: Target "${targetDisplayName}" has no message history]`,
            displayReplacement: '[Error: Target missing]',
        };
    }
    const basePrompts = isExactSelf
        ? (nextMessage.mindControlPrompts ?? targetLatest?.message?.mindControlPrompts)
        : targetLatest?.message?.mindControlPrompts;
    const updatedMap = cloneMindControlPrompts(basePrompts);
    const commitMindControlMap = (map: Record<string, string[]>) => {
        if (isExactSelf) {
            nextMessage.mindControlPrompts = map;
        } else {
            appendPendingAction(nextMessage, {
                type: 'mind_control' as pendingToolActionType,
                payload: {
                    characterId: targetInst!.instanceId,
                    characterName: targetDisplayName,
                    mindControlPrompts: JSON.stringify(map),
                },
            });
        }
    };
    if (action === 'add') {
        if (!promptText) {
            return helpResult(
                'mind_control',
                'action="add|change|remove|clear|list", target_character_id="...", index=1, prompt="..."',
                'implant or manage mind control commands on yourself or a co-located character',
            );
        }
        const existingList = updatedMap[controllerId] ? [...updatedMap[controllerId]] : [];
        existingList.push(promptText);
        updatedMap[controllerId] = existingList;
        commitMindControlMap(updatedMap);
        return {
            toolType: 'mind_control',
            args,
            text: `Implanted mind control command on ${targetDisplayName}: "${promptText}"`,
            displayReplacement: `[🌀 Mind controlled ${targetDisplayName}]`,
        };
    }
    if (action === 'change') {
        if (indexArg === undefined || !Number.isInteger(indexArg) || indexArg < 1 || !promptText) {
            return helpResult(
                'mind_control',
                'action="change", target_character_id="...", index=1, prompt="..."',
                'change an existing mind control command at a 1-based index',
            );
        }
        const existingList = updatedMap[controllerId] ? [...updatedMap[controllerId]] : [];
        if (existingList.length === 0) {
            return {
                toolType: 'mind_control',
                args,
                text: `[Error: No active mind control commands from you on ${targetDisplayName} to change]`,
                displayReplacement: `[Error: No commands on ${targetDisplayName}]`,
            };
        }
        if (indexArg > existingList.length) {
            return {
                toolType: 'mind_control',
                args,
                text: `[Error: Command index ${indexArg} is out of bounds on ${targetDisplayName} (valid indices: 1 to ${existingList.length})]`,
                displayReplacement: '[Error: Index out of bounds]',
            };
        }
        const arrayIndex = indexArg - 1;
        const previousPrompt = existingList[arrayIndex];
        existingList[arrayIndex] = promptText;
        updatedMap[controllerId] = existingList;
        commitMindControlMap(updatedMap);
        return {
            toolType: 'mind_control',
            args,
            text: `Changed mind control command [${indexArg}] on ${targetDisplayName} from "${previousPrompt}" to "${promptText}"`,
            displayReplacement: `[🌀 Updated command #${indexArg} on ${targetDisplayName}]`,
        };
    }
    if (action === 'remove') {
        const existingList = updatedMap[controllerId] ? [...updatedMap[controllerId]] : [];
        if (existingList.length === 0) {
            return {
                toolType: 'mind_control',
                args,
                text: `No active mind control commands from you on ${targetDisplayName}.`,
                displayReplacement: `[🌀 No commands on ${targetDisplayName}]`,
            };
        }
        let removed: string | undefined;
        let removedIndex: number | undefined;
        if (indexArg !== undefined && Number.isInteger(indexArg) && indexArg >= 1 && indexArg <= existingList.length) {
            removedIndex = indexArg;
            [removed] = existingList.splice(indexArg - 1, 1);
        } else if (promptText) {
            const matchIdx = existingList.findIndex(p => p.toLowerCase() === promptText!.toLowerCase() || p.toLowerCase().includes(promptText!.toLowerCase()));
            if (matchIdx !== -1) {
                removedIndex = matchIdx + 1;
                [removed] = existingList.splice(matchIdx, 1);
            }
        } else {
            removedIndex = existingList.length;
            removed = existingList.pop();
        }
        if (removed === undefined) {
            return {
                toolType: 'mind_control',
                args,
                text: `[Error: Could not find matching mind control command to remove on ${targetDisplayName}]`,
                displayReplacement: '[Error: Command not found]',
            };
        }
        if (existingList.length > 0) {
            updatedMap[controllerId] = existingList;
        } else {
            delete updatedMap[controllerId];
        }
        commitMindControlMap(updatedMap);
        return {
            toolType: 'mind_control',
            args,
            text: `Removed mind control command [${removedIndex}] from ${targetDisplayName}: "${removed}"`,
            displayReplacement: `[🌀 Removed command #${removedIndex} from ${targetDisplayName}]`,
        };
    }
    if (action === 'clear') {
        if (!updatedMap[controllerId] || updatedMap[controllerId].length === 0) {
            return {
                toolType: 'mind_control',
                args,
                text: `No active mind control commands from you to clear on ${targetDisplayName}.`,
                displayReplacement: `[🌀 No commands on ${targetDisplayName}]`,
            };
        }
        delete updatedMap[controllerId];
        commitMindControlMap(updatedMap);
        return {
            toolType: 'mind_control',
            args,
            text: `Cleared your mind control commands from ${targetDisplayName}.`,
            displayReplacement: `[🌀 Released ${targetDisplayName}]`,
        };
    }
    return {
        toolType: 'mind_control',
        args,
        text: `[Error: Unknown mind_control action "${action}". Expected add, change, remove, clear, or list.]`,
        displayReplacement: '[Error: Unknown action]',
    };
}

// ─── Time Travel Helpers & Validation ─────────────────────────────────────────

function validateTimeTravelTransportAndPassengers(
    toolType: 'past_time_travel' | 'future_time_travel',
    args: string,
    nextMessage: BaseMessage,
    interactionData: InteractionData,
    transportQuery: string | undefined,
    rawPassengerIds: string[],
): { error?: ToolResult; pullingTransport?: Transport; validPassengers: ResolvedCharacterInstance[] } {
    if (!transportQuery) {
        if (rawPassengerIds.length > 0) {
            return {
                error: {
                    toolType,
                    args,
                    text: `[Error: passenger_ids requires a transport_id to carry passengers through time]`,
                    displayReplacement: '[Error: Transport required for passengers]',
                },
                validPassengers: [],
            };
        }
        return { validPassengers: [] };
    }
    const selfTimelineId = normalizeTimelineId(nextMessage.timelineId);
    const currentLocation = getCurrentLocation(interactionData, nextMessage.character, selfTimelineId);
    const currentLocId = currentLocation?.id;
    if (!currentLocation || !currentLocId) {
        return {
            error: {
                toolType,
                args,
                text: '[Error: Current character location unknown]',
                displayReplacement: '[Error: Unknown location]',
            },
            validPassengers: [],
        };
    }
    const pullingTransport = resolveTransport(transportQuery, interactionData);
    if (!pullingTransport) {
        return {
            error: {
                toolType,
                args,
                text: `[Error: Transport "${transportQuery}" not found]`,
                displayReplacement: '[Error: Transport not found]',
            },
            validPassengers: [],
        };
    }
    const transportLocId = getTransportCurrentLocationId(interactionData, pullingTransport.id);
    if (transportLocId !== currentLocId) {
        return {
            error: {
                toolType,
                args,
                text: `[Error: Transport "${pullingTransport.name}" is not at "${currentLocation.name}"]`,
                displayReplacement: '[Error: Transport not here]',
            },
            validPassengers: [],
        };
    }
    if (isTransportLocked(interactionData, pullingTransport.id)) {
        return {
            error: {
                toolType,
                args,
                text: `[Error: Transport "${pullingTransport.name}" is locked]`,
                displayReplacement: '[Error: Transport locked]',
            },
            validPassengers: [],
        };
    }
    const attachedTransports = getAttachedTransports(interactionData, pullingTransport);
    for (const attached of attachedTransports) {
        if (isTransportLocked(interactionData, attached.id)) {
            return {
                error: {
                    toolType,
                    args,
                    text: `[Error: Attached transport "${attached.name}" is locked]`,
                    displayReplacement: '[Error: Attached transport locked]',
                },
                validPassengers: [],
            };
        }
    }
    const validPassengers: ResolvedCharacterInstance[] = [];
    const seenPassengerKeys = new Set<string>();
    for (const pid of rawPassengerIds) {
        const resolvedInst = resolveCharacterInstance(pid, interactionData);
        if (!resolvedInst) {
            return {
                error: {
                    toolType,
                    args,
                    text: `[Error: Passenger "${pid}" not found]`,
                    displayReplacement: '[Error: Passenger not found]',
                },
                validPassengers: [],
            };
        }
        const isExactSelf =
            resolvedInst.character.id === nextMessage.character.id &&
            resolvedInst.timelineId === selfTimelineId;
        if (isExactSelf || seenPassengerKeys.has(resolvedInst.instanceId)) {
            continue;
        }
        if (!isInstanceCoLocatedWith(interactionData, nextMessage.character, selfTimelineId, resolvedInst.character, resolvedInst.timelineId)) {
            return {
                error: {
                    toolType,
                    args,
                    text: `[Error: Passenger is not co-located at "${currentLocation.name}"]`,
                    displayReplacement: '[Error: Passenger not co-located]',
                },
                validPassengers: [],
            };
        }
        const passengerLatest = findLatestMessageFromInteractionData(interactionData, resolvedInst.character, undefined, resolvedInst.timelineId)?.message;
        const hasCapability = passengerLatest?.currentTools
            ? Boolean(passengerLatest.currentTools[toolType])
            : isToolEnabled(resolvedInst.character, toolType, interactionData.profile);
        if (!hasCapability) {
            return {
                error: {
                    toolType,
                    args,
                    text: `[Error: Passenger does not have ${toolType} capability enabled]`,
                    displayReplacement: '[Error: Passenger lacks time-travel capability]',
                },
                validPassengers: [],
            };
        }
        seenPassengerKeys.add(resolvedInst.instanceId);
        validPassengers.push(resolvedInst);
    }
    const totalCapacity = getTotalTransportCapacity(interactionData, pullingTransport);
    const totalTravellers = 1 + validPassengers.length;
    if (totalTravellers > totalCapacity) {
        return {
            error: {
                toolType,
                args,
                text: `[Error: Total travellers (${totalTravellers}) exceeds combined transport capacity (${totalCapacity})]`,
                displayReplacement: '[Error: Capacity exceeded]',
            },
            validPassengers: [],
        };
    }
    return { pullingTransport, validPassengers };
}

// ─── Past Time Travel ─────────────────────────────────────────────────────────

function executePastTimeTravel(
    args: string,
    nextMessage: BaseMessage,
    interactionData: InteractionData,
): ToolResult {
    const pArgs = parsePythonArgs(args);
    let action = pArgs.get(0, 'action', 'command')?.toLowerCase() || 'list';
    let targetMessageId = pArgs.get(1, 'message_id', 'target_message_id', 'id');
    if (!pArgs.isJson && action && action !== 'list' && action !== 'travel') {
        targetMessageId = action;
        action = 'travel';
    }
    const perspectiveHistory = getPerspectiveMessageHistory(
        interactionData,
        nextMessage.character,
        characterExternalTextMessageTypes,
        undefined,
        nextMessage.timelineId,
    ) as TextMessage[];
    const currentSessionMessages = perspectiveHistory.filter(m => Boolean(getMessageByIdFromInteractionData(interactionData, m.id)));
    if (action === 'list') {
        const candidates = currentSessionMessages.length > 1
            ? currentSessionMessages.slice(0, -1)
            : currentSessionMessages;
        const listPayload = candidates.map(m => {
            const found = getMessageByIdFromInteractionData(interactionData, m.id);
            const locObj = found ? (interactionData.locations || []).find(l => l.id === found.locationId) : undefined;
            return {
                message_id: m.id,
                character_id: formatCharacterInstanceId(m.character.id, m.timelineId),
                character_name: formatCharacterInstanceName(m.character.name, m.timelineId),
                timeline_id: normalizeTimelineId(m.timelineId),
                location_id: found?.locationId ?? null,
                location_name: locObj?.name ?? null,
                timestamp: m.firstCreatedTimestamp,
                preview: (m.text || '').slice(0, 140),
            };
        });
        return {
            toolType: 'past_time_travel',
            args,
            text: JSON.stringify({ checkpoints: listPayload }),
            displayReplacement: `[⏪ ${listPayload.length} past checkpoint(s)]`,
        };
    }
    if (action === 'travel') {
        if (!targetMessageId) {
            return helpResult(
                'past_time_travel',
                'action="travel", message_id="...", transport_id=None, passenger_ids=[]',
                'travel to a past message in your local perspective history',
            );
        }
        const q = targetMessageId.toLowerCase();
        const targetMsg = currentSessionMessages.find(
            m => m.id.toLowerCase() === q || m.id.toLowerCase().startsWith(q)
        );
        if (!targetMsg) {
            return {
                toolType: 'past_time_travel',
                args,
                text: `[Error: Message "${targetMessageId}" is not in your local history perspective. Call past_time_travel(action="list") first.]`,
                displayReplacement: '[Error: Target message not in local history]',
            };
        }
        const transportQuery = pArgs.get(2, 'transport_id', 'transport');
        const rawPassengerIds = pArgs.getStringArray(3, 'passenger_ids', 'passengers');
        const quietLeave = pArgs.getBoolean(-1, 'quiet_leave');
        const quietEnter = pArgs.getBoolean(-1, 'quiet_enter');
        const validation = validateTimeTravelTransportAndPassengers(
            'past_time_travel',
            args,
            nextMessage,
            interactionData,
            transportQuery,
            rawPassengerIds,
        );
        if (validation.error) return validation.error;
        const { pullingTransport, validPassengers } = validation;
        appendPendingAction(nextMessage, {
            type: 'past_time_travel',
            payload: {
                targetMessageId: targetMsg.id,
                ...(pullingTransport ? {
                    transportId: pullingTransport.id,
                    transportName: pullingTransport.name,
                } : {}),
                ...(validPassengers.length > 0 ? {
                    passengerIds: validPassengers.map(p => p.instanceId).join(','),
                } : {}),
                quietLeave: String(quietLeave),
                quietEnter: String(quietEnter),
            },
        });
        if (quietLeave) {
            return { toolType: 'past_time_travel', args, text: '', displayReplacement: '' };
        }
        const transportSuffix = pullingTransport ? ` in "${pullingTransport.name}"` : '';
        const passengerSuffix = validPassengers.length > 0
            ? ` with ${validPassengers.map(p => getActorPerspectiveName(nextMessage.character, nextMessage.timelineId, p.character, p.timelineId, interactionData)).join(', ')}`
            : '';
        return {
            toolType: 'past_time_travel',
            args,
            text: `${nextMessage.character.name} traveled back in time${transportSuffix}${passengerSuffix}.`,
            displayReplacement: `[⏪ Traveled to the past${transportSuffix}]`,
        };
    }
    return {
        toolType: 'past_time_travel',
        args,
        text: `[Error: Unknown past_time_travel action "${action}". Expected list or travel.]`,
        displayReplacement: '[Error: Unknown action]',
    };
}

// ─── Future Time Travel ───────────────────────────────────────────────────────

function executeFutureTimeTravel(
    args: string,
    nextMessage: BaseMessage,
    interactionData: InteractionData,
): ToolResult {
    const pArgs = parsePythonArgs(args);
    const turns = pArgs.getNumber(0, 'turns', 'steps', 'count');
    if (turns === undefined || !Number.isInteger(turns) || turns < 1) {
        return helpResult(
            'future_time_travel',
            'turns=1, transport_id=None, passenger_ids=[]',
            'travel forward in time by a positive integer number of turns',
        );
    }
    const transportQuery = pArgs.get(1, 'transport_id', 'transport');
    const rawPassengerIds = pArgs.getStringArray(2, 'passenger_ids', 'passengers');
    const quietLeave = pArgs.getBoolean(-1, 'quiet_leave');
    const quietEnter = pArgs.getBoolean(-1, 'quiet_enter');
    const validation = validateTimeTravelTransportAndPassengers(
        'future_time_travel',
        args,
        nextMessage,
        interactionData,
        transportQuery,
        rawPassengerIds,
    );
    if (validation.error) return validation.error;
    const { pullingTransport, validPassengers } = validation;
    appendPendingAction(nextMessage, {
        type: 'future_time_travel',
        payload: {
            turns: String(turns),
            ...(pullingTransport ? {
                transportId: pullingTransport.id,
                transportName: pullingTransport.name,
            } : {}),
            ...(validPassengers.length > 0 ? {
                passengerIds: validPassengers.map(p => p.instanceId).join(','),
            } : {}),
            quietLeave: String(quietLeave),
            quietEnter: String(quietEnter),
        },
    });
    if (quietLeave) {
        return { toolType: 'future_time_travel', args, text: '', displayReplacement: '' };
    }
    const transportSuffix = pullingTransport ? ` in "${pullingTransport.name}"` : '';
    const passengerSuffix = validPassengers.length > 0
        ? ` with ${validPassengers.map(p => getActorPerspectiveName(nextMessage.character, nextMessage.timelineId, p.character, p.timelineId, interactionData)).join(', ')}`
        : '';
    return {
        toolType: 'future_time_travel',
        args,
        text: `${nextMessage.character.name} departed ${turns} turn(s) into the future${transportSuffix}${passengerSuffix}.`,
        displayReplacement: `[⏩ Traveling ${turns} turn(s) into the future${transportSuffix}]`,
    };
}

// ─── Summon ───────────────────────────────────────────────────────────────────

function executeSummon(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(-1, 'action')?.toLowerCase();
    const allChars = useRuntimeStore.getState().allCharacters;
    if (action === 'list') {
        const participantIds = new Set((interactionData.participants || []).map(p => p.id));
        const summonable = allChars.filter(c => !participantIds.has(c.id)).map(c => ({ character_id: c.id, name: c.name }));
        return { toolType: 'summon', args, text: JSON.stringify({ summonable_characters: summonable }), displayReplacement: `[✨ ${summonable.length} summonable character(s)]` };
    }
    const charQuery = pArgs.get(0, 'character_id', 'character', 'target', 'name') || (!pArgs.isJson ? pArgs.positional.join(' ') : undefined);
    if (!charQuery) return helpResult('summon', 'character_id="..."', 'add a non-participant character to current session');
    const { characterId } = parseCharacterTimelineKey(charQuery);
    const q = characterId.toLowerCase();
    const targetChar =
        interactionData.participants.find(c => c.id.toLowerCase() === q || c.id.toLowerCase().startsWith(q)) ||
        allChars.find(c => c.id.toLowerCase() === q || c.id.toLowerCase().startsWith(q));
    if (!targetChar) return { toolType: 'summon', args, text: `[Error: Character "${charQuery}" does not exist]`, displayReplacement: '[Error: Character not found]' };
    appendPendingAction(nextMessage, { type: 'summon', payload: { characterId: targetChar.id, characterName: targetChar.name } });
    return { toolType: 'summon', args, text: `Summoned ${targetChar.name}.`, displayReplacement: `[✨ Summoned ${targetChar.name}]` };
}

// ─── Unsummon ─────────────────────────────────────────────────────────────────

function executeUnsummon(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(-1, 'action')?.toLowerCase();
    const allChars = useRuntimeStore.getState().allCharacters;
    if (action === 'list') {
        const protagonistIds = new Set(interactionData.protagonistIds || []);
        const unsummonable = (interactionData.participants || [])
            .filter(c => !protagonistIds.has(c.id))
            .map(c => ({ character_id: c.id, name: c.name }));
        return {
            toolType: 'unsummon',
            args,
            text: JSON.stringify({ unsummonable_characters: unsummonable }),
            displayReplacement: `[💨 ${unsummonable.length} unsummonable character(s)]`
        };
    }
    const charQuery = pArgs.get(0, 'character_id', 'character', 'target', 'name') || (!pArgs.isJson ? pArgs.positional.join(' ') : undefined);
    if (!charQuery) return helpResult('unsummon', 'character_id="..."', 'remove a participant character from current session');
    const { characterId } = parseCharacterTimelineKey(charQuery);
    const q = characterId.toLowerCase();
    const targetChar = (interactionData.participants || []).find(c => c.id.toLowerCase() === q || c.id.toLowerCase().startsWith(q));
    if (!targetChar) {
        const exists = allChars.some(c => c.id.toLowerCase() === q || c.id.toLowerCase().startsWith(q));
        return {
            toolType: 'unsummon',
            args,
            text: exists
                ? `[Error: Character "${charQuery}" is not a participant in current session]`
                : `[Error: Character "${charQuery}" does not exist]`,
            displayReplacement: '[Error: Character not found]'
        };
    }
    if (interactionData.protagonistIds?.includes(targetChar.id)) {
        return { toolType: 'unsummon', args, text: '[Error: Cannot unsummon session protagonist]', displayReplacement: '[Error: Protected character]' };
    }
    appendPendingAction(nextMessage, { type: 'unsummon', payload: { characterId: targetChar.id, characterName: targetChar.name } });
    return { toolType: 'unsummon', args, text: `Unsummoned ${targetChar.name}.`, displayReplacement: `[💨 Unsummoned ${targetChar.name}]` };
}

// ─── Narrate ──────────────────────────────────────────────────────────────────

function executeNarrate(args: string): ToolResult {
    const pArgs = parsePythonArgs(args);
    const text = pArgs.getText(0, 'text', 'narration', 'content');
    if (!text) return helpResult('narrate', 'text="..."', 'inject ambient narration without consuming chat stamina');
    return { toolType: 'narrate', args, text: text, displayReplacement: `[🎙️ ${text}]` };
}

// ─── Substrate ────────────────────────────────────────────────────────────────

async function normalizeGeneratedImageToDataUrl(rawImage: string, mediaType = 'image/png', signal?: AbortSignal): Promise<string> {
    if (rawImage.startsWith('data:')) return rawImage;
    if (/^https?:\/\//i.test(rawImage)) {
        try {
            const resp = await fetch(rawImage, { signal });
            if (resp.ok) {
                const blob = await resp.blob();
                const arrayBuffer = await blob.arrayBuffer();
                const bytes = new Uint8Array(arrayBuffer);
                let binary = '';
                const chunkSize = 0x8000;
                for (let i = 0; i < bytes.length; i += chunkSize) {
                    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
                }
                const mime = blob.type || mediaType || 'image/png';
                return `data:${mime};base64,${btoa(binary)}`;
            }
        } catch (error) {
            // Fall through to raw URL if CORS blocks blob fetch or aborted
            console.debug('[ToolExecutor] Could not fetch the generated image, using the raw URL:', error);
        }
        return rawImage;
    }
    return `data:${mediaType || 'image/png'};base64,${rawImage}`;
}

async function executeSubstrate(
    args: string,
    nextMessage: BaseMessage,
    interactionData: InteractionData,
    context: ToolExecutionContext,
): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    // In `substrate a red fox` every word is the prompt; other settings then need their names.
    const slot = (index: number) => (pArgs.isBareSentence ? -1 : index);
    const promptNames = ['prompt', 'positive_prompt', 'description', 'text'];
    const positivePrompt = pArgs.isBareSentence ? pArgs.getRest(0, ...promptNames) : pArgs.get(0, ...promptNames);
    if (!positivePrompt) {
        return helpResult(
            'substrate',
            'prompt="...", negative_prompt="", width=512, height=512, aspect_ratio="1:1"',
            'generate an image and attach it to the chat message',
        );
    }
    if (context.signal?.aborted) {
        return {
            toolType: 'substrate',
            args,
            text: '[Error: Image generation aborted]',
            displayReplacement: '[❌ Image generation aborted]',
        };
    }
    const negativePrompt = pArgs.get(slot(1), 'negative_prompt', 'negative');
    const width = pArgs.getNumber(slot(2), 'width', 'w');
    const height = pArgs.getNumber(slot(3), 'height', 'h');
    const aspectRatio = pArgs.get(slot(4), 'aspect_ratio', 'ratio');
    const steps = pArgs.getNumber(slot(5), 'steps');
    const cfgScale = pArgs.getNumber(slot(6), 'cfg_scale', 'cfg');
    const seed = pArgs.getNumber(slot(7), 'seed');

    const chatStore = useRuntimeStore.getState();
    const entitiesStore = useRuntimeStore.getState();
    const runningImageModels = Object.keys(chatStore.runningImageGenerationModels || {}).length > 0
        ? chatStore.runningImageGenerationModels
        : entitiesStore.runningImageGenerationModels;
    const allImageModels = entitiesStore.allImageGenerationModels || [];
    const activeStrategy = chatStore.activeImageGenerationModelStrategy ??
        (chatStore.selectedImageGenerationModelStrategyId
            ? entitiesStore.allImageGenerationModelStrategies.find(s => s.id === chatStore.selectedImageGenerationModelStrategyId) ?? null
            : null);
    const selectedModel = chatStore.selectedImageGenerationModel ??
        (chatStore.selectedImageGenerationModelId
            ? allImageModels.find(m => m.id === chatStore.selectedImageGenerationModelId) ?? null
            : null);

    const imageRequest: ImageRequest = {
        positivePrompt,
        ...(negativePrompt ? { negativePrompt } : {}),
        ...(width !== undefined ? { width } : {}),
        ...(height !== undefined ? { height } : {}),
        ...(aspectRatio ? { aspectRatio } : {}),
        ...(steps !== undefined ? { steps } : {}),
        ...(cfgScale !== undefined ? { cfgScale } : {}),
        ...(seed !== undefined ? { seed } : {}),
    };

    let result: ImageResult;
    if (activeStrategy && activeStrategy.imageGenerationModelIds.length > 0) {
        let mud: ModelUsageData | null = chatStore.modelUsageData;
        if (!mud) {
            mud = {
                ...(defaults.defaultModelUsageData as ModelUsageData),
                imageGenerationModelStrategy: activeStrategy,
            };
            chatStore.setModelUsageData(mud);
        }
        let strategyEngine: ReturnType<typeof getImageGenerationModelStrategyEngine>;
        try {
            strategyEngine = getImageGenerationModelStrategyEngine();
            strategyEngine.setStrategy(activeStrategy);
            strategyEngine.setModelUsageData(mud);
            strategyEngine.setRunningImageGenerationModels(runningImageModels);
            strategyEngine.setAllImageGenerationModels(allImageModels);
        } catch {
            strategyEngine = initializeImageGenerationModelStrategyEngine(
                activeStrategy,
                mud,
                runningImageModels,
                allImageModels,
            );
        }
        await strategyEngine.ensureFMsLoaded();
        if (context.signal?.aborted) {
            return {
                toolType: 'substrate',
                args,
                text: '[Error: Image generation aborted]',
                displayReplacement: '[❌ Image generation aborted]',
            };
        }
        const globalMsgCount = getGlobalMessageHistory(interactionData).length;
        result = await strategyEngine.generate(
            imageRequest,
            undefined,
            undefined,
            { numberOfImages: 1, numberOfMessages: globalMsgCount },
        );
        const updatedMud = strategyEngine.getModelUsageData();
        chatStore.setModelUsageData(updatedMud);
        void saveRawModelUsageData(updatedMud).catch(e =>
            console.warn('[substrate] Failed to save image model usage data:', e)
        );
    } else if (selectedModel) {
        const engine = getImageGenerationModelEngine();
        engine.setRunningModels(runningImageModels);
        engine.setContext(selectedModel);
        result = await engine.generate(imageRequest);
    } else {
        return {
            toolType: 'substrate',
            args,
            text: '[Error: No image generation model or strategy is currently selected]',
            displayReplacement: '[❌ No image model selected]',
        };
    }

    if (context.signal?.aborted) {
        return {
            toolType: 'substrate',
            args,
            text: '[Error: Image generation aborted]',
            displayReplacement: '[❌ Image generation aborted]',
        };
    }
    if (!result.success || !result.images || result.images.length === 0) {
        return {
            toolType: 'substrate',
            args,
            text: `[Error: ${result.error || 'Image generation failed'}]`,
            displayReplacement: '[❌ Image generation failed]',
        };
    }

    const dataUrl = await normalizeGeneratedImageToDataUrl(
        result.images[0],
        result.mediaType || 'image/png',
        context.signal,
    );
    if (context.signal?.aborted) {
        return {
            toolType: 'substrate',
            args,
            text: '[Error: Image generation aborted]',
            displayReplacement: '[❌ Image generation aborted]',
        };
    }

    const ext = inferExtensionFromMimeType(result.mediaType || 'image/png');
    const savedFileName = `substrate_${uuidv4().slice(0, 8)}.${ext}`;
    const fileIndex = recordFileInInteractionData(interactionData, savedFileName, dataUrl);
    pushEphemeralVisual(nextMessage, {
        source: 'user_file',
        label: `Generated Image #${fileIndex} ("${positivePrompt.slice(0, 80)}")`,
        dataUrl,
    });
    context.addToast?.('🎨 Image generated via substrate', 'success');
    return {
        toolType: 'substrate',
        args,
        text: `Generated image #${fileIndex} (${savedFileName}) for prompt "${positivePrompt}" and saved it to workspace files and visual input.`,
        displayReplacement: `[🎨 Generated: "${positivePrompt.slice(0, 60)}${positivePrompt.length > 60 ? '...' : ''}"]${outputFileStartString}#${fileIndex}${outputFileEndString}`,
    };
}

// ─── Inspect ──────────────────────────────────────────────────────────────────

function executeInspect(args: string, _nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(-1, 'action')?.toLowerCase();
    if (action === 'list') {
        const chars = listSessionCharacterInstances(interactionData);
        return { toolType: 'inspect', args, text: JSON.stringify({ characters: chars }), displayReplacement: `[🔍 ${chars.length} character(s)]` };
    }
    const charQuery = pArgs.get(0, 'character_id', 'character', 'target') || (!pArgs.isJson ? pArgs.positional.join(' ') : undefined);
    if (!charQuery) return helpResult('inspect', 'character_id="..."', "examine character's visible state");
    const targetInst = resolveCharacterInstance(charQuery, interactionData);
    if (!targetInst) return { toolType: 'inspect', args, text: `[Error: Character "${charQuery}" not found]`, displayReplacement: '[Error: Character not found]' };
    const targetDisplayName = getActorPerspectiveName(_nextMessage.character, _nextMessage.timelineId, targetInst.character, targetInst.timelineId, interactionData);
    const latest = findLatestMessageFromInteractionData(interactionData, targetInst.character, undefined, targetInst.timelineId);
    const loc = latest ? interactionData.locations?.find(l => l.id === latest.locationId)?.name || 'unknown' : 'unknown';
    const expr = latest?.message.characterExpression || 'neutral';
    const items = Object.keys(latest?.message.inventory || {}).length;
    return {
        toolType: 'inspect', args,
        text: `${targetDisplayName} (${targetInst.instanceId}): Location: ${loc}, Expression: ${expr}, Items: ${items}`,
        displayReplacement: `[🔍 ${targetDisplayName}: 📍${loc}, 😊${expr}, 📦${items}]`
    };
}

// ─── Administrator ────────────────────────────────────────────────────────────

function redactSensitiveEntityFields(item: object): Record<string, unknown> {
    const {
        kvCacheTextPaths: _kp1,
        kvCacheInteractionTextSummaries: _kp2,
        ...rest
    } = item as Record<string, unknown>;
    const redacted: Record<string, unknown> = { ...rest };
    if ('apiKey' in redacted && typeof redacted.apiKey === 'string' && redacted.apiKey.length > 0) {
        redacted.apiKey = '[HIDDEN]';
    }
    if ('password' in redacted && typeof redacted.password === 'string' && redacted.password.length > 0) {
        redacted.password = '[HIDDEN]';
    }
    if (
        'applicationProgrammingInterfaceKeys' in redacted &&
        redacted.applicationProgrammingInterfaceKeys &&
        typeof redacted.applicationProgrammingInterfaceKeys === 'object' &&
        !Array.isArray(redacted.applicationProgrammingInterfaceKeys)
    ) {
        const maskedOrgs: Record<string, unknown> = {};
        for (const [org, list] of Object.entries(redacted.applicationProgrammingInterfaceKeys as Record<string, unknown>)) {
            if (Array.isArray(list)) {
                maskedOrgs[org] = list.map(entry => {
                    if (entry && typeof entry === 'object') {
                        const entryObj = entry as Record<string, unknown>;
                        return {
                            ...entryObj,
                            key: typeof entryObj.key === 'string' && entryObj.key.length > 0 ? '[HIDDEN]' : '',
                        };
                    }
                    return entry;
                });
            } else {
                maskedOrgs[org] = list;
            }
        }
        redacted.applicationProgrammingInterfaceKeys = maskedOrgs;
    }
    return redacted;
}

function isSensitiveFieldName(field: string): boolean {
    const normalized = field.trim().toLowerCase();
    return (
        normalized === 'apikey' ||
        normalized === 'password' ||
        normalized === 'applicationprogramminginterfacekeys'
    );
}

function executeAdministrator(
    args: string, nextMessage: BaseMessage, interactionData: InteractionData, context: ToolExecutionContext
): ToolResult {
    const store = useRuntimeStore.getState();
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase();
    if (!action) {
        return helpResult('administrator', 'action="list_entities|view_entity|edit_entity|add_to_entity_folder|switch_model|...", entity_type="...", entity_id="..."', 'manage and inspect all system entities and settings');
    }
    if (action === 'list_entities' || (action.startsWith('list_') && action !== 'list_chats' && action !== 'list_sessions')) {
        let rawType = pArgs.get(1, 'entity_type', 'type') || '';
        if (!rawType && action.startsWith('list_')) {
            rawType = action.slice(5);
        }
        const resolvedType = normalizeEntityType(rawType);
        if (!resolvedType) {
            return { toolType: 'administrator', args, text: `[Error: administrator(action="list_entities", entity_type="...") requires an entity type. Valid: ${VALID_ENTITY_TYPES.join(', ')}]`, displayReplacement: '[Error: Usage]' };
        }
        const entities = store.getEntitiesByType(resolvedType);
        if (entities.length === 0) {
            return { toolType: 'administrator', args, text: `No entities found for type "${resolvedType}".`, displayReplacement: `[📋 0 ${resolvedType}]` };
        }
        const lines = entities.map((item) => {
            const label = item.name || item.username || item.id;
            const extra = item.entityType ? ` (Type: ${item.entityType}, ${item.itemIds?.length ?? 0} items)`
                : item.backend ? ` (${item.backend})`
                    : item.characterIds ? ` (${item.characterIds.length} characters)`
                        : item.id === interactionData.id ? ' (current)' : '';
            return `• [${item.id}] "${label}"${extra}`;
        });
        return { toolType: 'administrator', args, text: `Entities for "${resolvedType}" (${entities.length}):\n${lines.join('\n')}`, displayReplacement: `[🔧 ${entities.length} ${resolvedType}(s)]` };
    }
    if (action === 'view_entity' || action === 'get_entity') {
        const rawType = pArgs.get(1, 'entity_type', 'type') || '';
        const query = pArgs.get(2, 'entity_id', 'id');
        const resolvedType = normalizeEntityType(rawType);
        if (!resolvedType || !query) {
            return { toolType: 'administrator', args, text: '[Error: administrator(action="view_entity", entity_type="...", entity_id="...") requires entity_type and entity_id]', displayReplacement: '[Error: Usage]' };
        }
        const entities = store.getEntitiesByType(resolvedType);
        const item = entities.find((x) =>
            x.id?.toLowerCase() === query.toLowerCase() ||
            x.id?.toLowerCase().startsWith(query.toLowerCase())
        );
        if (!item) {
            return { toolType: 'administrator', args, text: `[Error: ${resolvedType} entity "${query}" not found]`, displayReplacement: '[Error: Not found]' };
        }
        const displayItem = redactSensitiveEntityFields(item);
        return { toolType: 'administrator', args, text: `[Entity: ${resolvedType}]\n${JSON.stringify(displayItem, null, 2)}`, displayReplacement: `[🔧 View: ${item.name || item.username || item.id}]` };
    }
    if (action === 'edit_entity') {
        const rawType = pArgs.get(1, 'entity_type', 'type') || '';
        const entityId = pArgs.get(2, 'entity_id', 'id');
        const field = pArgs.get(3, 'field', 'key');
        const rawVal = pArgs.getValue(4, 'value', 'val');
        const resolvedType = normalizeEntityType(rawType);
        if (!resolvedType || !entityId || !field || rawVal === undefined) {
            return { toolType: 'administrator', args, text: '[Error: administrator(action="edit_entity", entity_type="...", entity_id="...", field="...", value="...") requires all arguments]', displayReplacement: '[Error: Usage]' };
        }
        const value = typeof rawVal === 'string'
            ? (pArgs.isJson ? rawVal : (pArgs.positional.slice(4).join(' ') || rawVal))
            : JSON.stringify(rawVal);
        const entities = store.getEntitiesByType(resolvedType);
        const item = entities.find((x) => x.id?.toLowerCase() === entityId.toLowerCase() || x.id?.toLowerCase().startsWith(entityId.toLowerCase()));
        const targetId = item ? item.id : entityId;
        const targetName = item?.name || item?.username || entityId;
        if (item) {
            let parsedVal: unknown = rawVal;
            if (typeof rawVal === 'string') {
                try { parsedVal = JSON.parse(rawVal); } catch { parsedVal = value; }
            }
            const updatedEntity = { ...item, [field]: parsedVal, lastUpdatedTimestamp: Date.now() };
            void store.saveEntity(resolvedType, updatedEntity as Entity);
            if (resolvedType === 'applicationProgrammingInterfaceKeyContainer') {
                const apiEngine = getApplicationProgrammingInterfaceEngine();
                if (apiEngine.getContext()?.id === updatedEntity.id) {
                    apiEngine.setContext(updatedEntity as unknown as ApplicationProgrammingInterfaceKeyContainer);
                }
                apiEngine.clearCache();
            }
        }
        const safeValueForOutput = isSensitiveFieldName(field) ? '[HIDDEN]' : value;
        appendPendingAction(nextMessage, { type: 'administrator_edit_entity', payload: { entityType: resolvedType, entityId: targetId, field, value: safeValueForOutput } });
        context.addToast?.(`Administrator: Edited ${resolvedType} "${targetName}" [${field}].`, 'info');
        return { toolType: 'administrator', args, text: `Edited ${resolvedType} "${targetName}": set ${field} = "${safeValueForOutput}".`, displayReplacement: `[🔧 Edit: ${targetName}.${field}]` };
    }
    if (action === 'add_to_entity_folder') {
        const entityFolderQuery = pArgs.get(1, 'entity_folder_id');
        const itemId = pArgs.get(2, 'item_id', 'id', 'item');
        if (!entityFolderQuery || !itemId) {
            return { toolType: 'administrator', args, text: '[Error: administrator(action="add_to_entity_folder", entity_folder_id="...", item_id="...") requires entity folder and item ID]', displayReplacement: '[Error: Usage]' };
        }
        const folders = store.allEntityFolders;
        const f = folders.find(x => x.id.toLowerCase() === entityFolderQuery.toLowerCase() || x.id.toLowerCase().startsWith(entityFolderQuery.toLowerCase()));
        const folderId = f ? f.id : entityFolderQuery;
        const folderName = f ? f.name : entityFolderQuery;
        if (f && !f.itemIds.includes(itemId)) {
            void store.saveEntityFolder({ ...f, itemIds: [...f.itemIds, itemId], lastUpdatedTimestamp: Date.now() });
        }
        appendPendingAction(nextMessage, { type: 'administrator_add_to_entity_folder', payload: { entityFolderId: folderId, entityFolderName: folderName, itemId } });
        return { toolType: 'administrator', args, text: `Added item "${itemId}" to entity folder "${folderName}".`, displayReplacement: `[🔧 Add to entity folder: ${folderName}]` };
    }
    if (action === 'remove_from_entity_folder') {
        const entityFolderQuery = pArgs.get(1, 'entity_folder_id');
        const itemId = pArgs.get(2, 'item_id', 'id', 'item');
        if (!entityFolderQuery || !itemId) {
            return { toolType: 'administrator', args, text: '[Error: administrator(action="remove_from_entity_folder", entity_folder_id="...", item_id="...") requires entity folder and item ID]', displayReplacement: '[Error: Usage]' };
        }
        const folders = store.allEntityFolders;
        const f = folders.find(x => x.id.toLowerCase() === entityFolderQuery.toLowerCase() || x.id.toLowerCase().startsWith(entityFolderQuery.toLowerCase()));
        const folderId = f ? f.id : entityFolderQuery;
        const folderName = f ? f.name : entityFolderQuery;
        if (f && f.itemIds.includes(itemId)) {
            void store.saveEntityFolder({ ...f, itemIds: f.itemIds.filter(id => id !== itemId), lastUpdatedTimestamp: Date.now() });
        }
        appendPendingAction(nextMessage, { type: 'administrator_remove_from_entity_folder', payload: { entityFolderId: folderId, entityFolderName: folderName, itemId } });
        return { toolType: 'administrator', args, text: `Removed item "${itemId}" from entity folder "${folderName}".`, displayReplacement: `[🔧 Remove from entity folder: ${folderName}]` };
    }
    switch (action) {
        case 'list_chats':
        case 'list_sessions': {
            const allShells = store.allRawInteractionDataShells;
            if (allShells.length === 0) {
                return { toolType: 'administrator', args, text: `Current Session: "${interactionData.name}" (${interactionData.id})`, displayReplacement: '[🔧 1 chat]' };
            }
            const lines = allShells.map(shell => {
                const isCurrent = shell.id === interactionData.id ? ' (current)' : '';
                return `• [${shell.id}] "${shell.name || 'Untitled Session'}"${isCurrent}`;
            });
            return { toolType: 'administrator', args, text: `Chat Sessions (${allShells.length}):\n${lines.join('\n')}`, displayReplacement: `[🔧 ${allShells.length} chat(s)]` };
        }
        case 'switch_model': {
            const modelName = pArgs.getText(1, 'model_id', 'model_name', 'name', 'languageModel');
            if (!modelName) return { toolType: 'administrator', args, text: '[Error: administrator(action="switch_model", model_name="...") requires model name]', displayReplacement: '[Error: Usage]' };
            const matchedModel = store.allLanguageModels.find(m => m.id.toLowerCase() === modelName.toLowerCase() || m.id.toLowerCase().startsWith(modelName.toLowerCase()) || m.name.toLowerCase() === modelName.toLowerCase());
            if (matchedModel) {
                store.toggleLanguageModelLoad(matchedModel.id);
            }
            appendPendingAction(nextMessage, { type: 'administrator_switch_model', payload: { modelName: matchedModel?.name || modelName } });
            return { toolType: 'administrator', args, text: `Switched to model "${matchedModel?.name || modelName}".`, displayReplacement: `[🔧 Switch: ${matchedModel?.name || modelName}]` };
        }
        case 'toggle_account': {
            const accountId = pArgs.get(1, 'account_id', 'account', 'id');
            if (!accountId) return { toolType: 'administrator', args, text: '[Error: administrator(action="toggle_account", account_id="...") requires account ID]', displayReplacement: '[Error: Usage]' };
            appendPendingAction(nextMessage, { type: 'administrator_toggle_account', payload: { accountId } });
            return { toolType: 'administrator', args, text: `Toggle requested for account "${accountId}".`, displayReplacement: `[🔑 Toggle: ${accountId}]` };
        }
        case 'join_session': {
            const sessionId = pArgs.get(1, 'session_id', 'id', 'session');
            const password = pArgs.get(2, 'password', 'pwd') || '';
            if (!sessionId) return { toolType: 'administrator', args, text: '[Error: administrator(action="join_session", session_id="...", password="") requires session ID]', displayReplacement: '[Error: Usage]' };
            appendPendingAction(nextMessage, { type: 'administrator_join_session', payload: { sessionId, password } });
            return { toolType: 'administrator', args, text: `Join requested for session "${sessionId}".`, displayReplacement: `[👥 Join: ${sessionId}]` };
        }
        case 'leave_session':
            appendPendingAction(nextMessage, { type: 'administrator_leave_session', payload: {} });
            return { toolType: 'administrator', args, text: 'Leave session requested.', displayReplacement: '[👥 Leave session]' };
        case 'accept_join': {
            const accountId = pArgs.get(1, 'account_id', 'id');
            if (!accountId) return { toolType: 'administrator', args, text: '[Error: administrator(action="accept_join", account_id="...") requires account ID]', displayReplacement: '[Error: Usage]' };
            appendPendingAction(nextMessage, { type: 'administrator_accept_join', payload: { accountId } });
            return { toolType: 'administrator', args, text: `Accepted join for account "${accountId}".`, displayReplacement: `[👥 Accepted: ${accountId}]` };
        }
        case 'reject_join': {
            const accountId = pArgs.get(1, 'account_id', 'id');
            if (!accountId) return { toolType: 'administrator', args, text: '[Error: administrator(action="reject_join", account_id="...") requires account ID]', displayReplacement: '[Error: Usage]' };
            appendPendingAction(nextMessage, { type: 'administrator_reject_join', payload: { accountId } });
            return { toolType: 'administrator', args, text: `Rejected join for account "${accountId}".`, displayReplacement: `[👥 Rejected: ${accountId}]` };
        }
        default:
            return { toolType: 'administrator', args, text: `[Error: Unknown administrator action "${action}"]`, displayReplacement: '[Error: Unknown action]' };
    }
}

// ─── Creator ──────────────────────────────────────────────────────────────────

function executeCreator(args: string, nextMessage: BaseMessage, interactionData: InteractionData, context: ToolExecutionContext): ToolResult {
    const store = useRuntimeStore.getState();
    const pArgs = parsePythonArgs(args);
    const rawType = pArgs.get(0, 'entity_type', 'type') || '';
    const entityName = pArgs.getText(1, 'name', 'entity_name');
    const resolvedType = normalizeEntityType(rawType);
    if (!resolvedType || !entityName) {
        return helpResult('creator', 'entity_type="...", name="..."', `valid types: ${VALID_ENTITY_TYPES.join(', ')}`);
    }
    const newEntity = buildNewEntityInstance(resolvedType, entityName, interactionData);
    if (resolvedType === 'entityFolder') {
        void store.saveEntityFolder(newEntity as unknown as EntityFolder);
    } else {
        void store.saveEntity(resolvedType, newEntity as unknown as Entity);
    }
    appendPendingAction(nextMessage, {
        type: 'creator',
        payload: { entityType: resolvedType, entityId: newEntity.id, entityName },
    });
    context.addToast?.(`Creator: Created ${resolvedType} "${entityName}".`, 'success');
    return {
        toolType: 'creator',
        args,
        text: `Created ${resolvedType} "${entityName}" (ID: ${newEntity.id}).`,
        displayReplacement: `[🛠️ ${resolvedType}: "${entityName}"]`,
    };
}

// ─── Destroyer ────────────────────────────────────────────────────────────────

function executeDestroyer(args: string, nextMessage: BaseMessage, interactionData: InteractionData, context: ToolExecutionContext): ToolResult {
    const store = useRuntimeStore.getState();
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(-1, 'action')?.toLowerCase() || 'destroy';
    const rawType = pArgs.get(0, 'entity_type', 'type') || '';
    const resolvedType = normalizeEntityType(rawType);
    if (action === 'list') {
        if (!resolvedType) return helpResult('destroyer', 'entity_type="...", entity_id="..."', `valid types: ${VALID_ENTITY_TYPES.join(', ')}`);
        const list = store.getEntitiesByType(resolvedType).map((item) => ({ entity_id: item.id, name: item.name || item.username || item.id }));
        return { toolType: 'destroyer', args, text: JSON.stringify({ entity_type: resolvedType, entities: list }), displayReplacement: `[💀 ${list.length} ${resolvedType}(s)]` };
    }
    const rawEntityId = pArgs.get(1, 'entity_id', 'id') || (!pArgs.isJson ? pArgs.positional.slice(1).join(' ') : undefined);
    if (!resolvedType || !rawEntityId) {
        return helpResult('destroyer', 'entity_type="...", entity_id="..."', `valid types: ${VALID_ENTITY_TYPES.join(', ')}`);
    }
    const entityId = resolvedType === 'character' ? parseCharacterTimelineKey(rawEntityId).characterId : rawEntityId;
    const targetItem = store.getEntitiesByType(resolvedType).find((item) =>
        item.id?.toLowerCase() === entityId.toLowerCase() || item.id?.toLowerCase().startsWith(entityId.toLowerCase())
    );
    const resolvedId = targetItem?.id || entityId;
    const resolvedName = targetItem?.name || targetItem?.username || entityId;
    if (resolvedType === 'character' && interactionData.protagonistIds?.some(pid => pid.toLowerCase() === resolvedId.toLowerCase())) {
        return { toolType: 'destroyer', args, text: '[Error: Cannot destroy session protagonist]', displayReplacement: '[Error: Protected character]' };
    }
    if (resolvedType === 'entityFolder') {
        store.deleteEntityFolder(resolvedId);
    } else {
        void store.deleteEntity(resolvedType, resolvedId, true);
        if (resolvedType === 'applicationProgrammingInterfaceKeyContainer') {
            const apiEngine = getApplicationProgrammingInterfaceEngine();
            if (apiEngine.getContext()?.id === resolvedId) {
                apiEngine.setContext(null);
            }
            apiEngine.clearCache();
        }
    }
    appendPendingAction(nextMessage, { type: 'destroyer', payload: { entityType: resolvedType, entityId: resolvedId, entityName: resolvedName } });
    context.addToast?.(`Destroyer: ${resolvedType} "${resolvedName}" deleted.`, 'info');
    return { toolType: 'destroyer', args, text: `Destroyed ${resolvedType} "${resolvedName}".`, displayReplacement: `[💀 Destroyed: "${resolvedName}"]` };
}

// ─── Schedule Response ────────────────────────────────────────────────────────

function executeScheduleResponse(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const duration = readDuration(pArgs, 0, 'duration', 'time', 'delay');
    const thought = pArgs.getText(duration.count, 'thought', 'reason', 'prompt') || 'Checking in later';
    const durationMs = duration.text ? parseDurationToMs(duration.text) : null;
    if (!durationMs) {
        return helpResult('schedule_response', 'duration="2h", thought="Check if Sensei is awake"', 'schedule a delayed follow-up response from this character');
    }
    const activeActions = resolveActiveToolActions(nextMessage, interactionData);
    const scheduled = activeActions.scheduledResponses ? [...activeActions.scheduledResponses] : [];
    scheduled.push({
        characterId: formatCharacterInstanceId(nextMessage.character.id, nextMessage.timelineId),
        characterName: formatCharacterInstanceName(nextMessage.character.name, nextMessage.timelineId),
        durationMs,
        thought,
        createdAt: Date.now()
    });
    activeActions.scheduledResponses = scheduled;
    nextMessage.activeToolActions = activeActions;
    return {
        toolType: 'schedule_response', args,
        text: `Scheduled follow-up in ${formatDuration(durationMs)}: "${thought}"`,
        displayReplacement: `[⏰ Follow-up in ${formatDuration(durationMs)}]`
    };
}

// ─── Text to Speech ───────────────────────────────────────────────────────────

async function executeTextToSpeech(args: string): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const text = pArgs.isBareSentence ? pArgs.getRest(0, 'text', 'message') : pArgs.get(0, 'text', 'message');
    const voice = pArgs.get(pArgs.isBareSentence ? -1 : 1, 'voice');
    if (!text || text.toLowerCase() === 'stop') {
        await stopSpeech();
        return { toolType: 'text_to_speech', args, text: 'Speech playback stopped.', displayReplacement: '[🔇 Stopped speaking]' };
    }
    await speakText(text, voice);
    return { toolType: 'text_to_speech', args, text: `Speaking: "${text}"`, displayReplacement: `[🗣️ Speaking aloud]` };
}

// ─── GPU ──────────────────────────────────────────────────────────────────────

interface GpuStatusResponse {
    vendor: string; utilizationPercent: number; memoryUsedMB: number; memoryTotalMB: number;
    temperatureC: number | null; powerWatts: number | null; name: string; timestamp: number;
}

async function executeGpu(
    args: string,
    _nextMessage: BaseMessage,
    _interactionData: InteractionData,
    context: ToolExecutionContext,
): Promise<ToolResult> {
    try {
        const response = await fetch(`${localURL}/gpu/status`, { signal: context.signal });
        if (!response.ok) {
            return { toolType: 'gpu', args, text: `[Error: Failed to fetch GPU status (${response.status})]`, displayReplacement: '[❌ GPU Unavailable]' };
        }
        const data = await response.json() as GpuStatusResponse;
        const tempStr = data.temperatureC !== null ? `${data.temperatureC}°C` : null;
        const powerStr = data.powerWatts !== null ? `${data.powerWatts}W` : null;
        const vramPercent = data.memoryTotalMB > 0 ? ((data.memoryUsedMB / data.memoryTotalMB) * 100).toFixed(1) : '0.0';
        const telemetryParts = [
            `Model: ${data.name} (${data.vendor.toUpperCase()})`, `Utilization: ${data.utilizationPercent}%`,
            `VRAM: ${data.memoryUsedMB}MB / ${data.memoryTotalMB}MB (${vramPercent}%)`, tempStr ? `Temperature: ${tempStr}` : null,
            powerStr ? `Power Draw: ${powerStr}` : null,
        ].filter(Boolean);
        const vramUsedGB = (data.memoryUsedMB / 1024).toFixed(1);
        const vramTotalGB = (data.memoryTotalMB / 1024).toFixed(1);
        const tempBadge = data.temperatureC !== null ? ` | ${data.temperatureC}°C` : '';
        return { toolType: 'gpu', args, text: telemetryParts.join(', '), displayReplacement: `[📟 GPU: ${data.utilizationPercent}% | ${vramUsedGB}/${vramTotalGB}GB${tempBadge}]` };
    } catch (e) {
        return { toolType: 'gpu', args, text: `[Error: ${(e as Error).message}]`, displayReplacement: '[❌ GPU Unavailable]' };
    }
}

// ─── System Info / Telemetry ──────────────────────────────────────────────────

async function executeSystemInfo(args: string): Promise<ToolResult> {
    const res = await getSystemInfo();
    if (!res.success || !res.data) {
        return { toolType: 'system_info', args, text: `[Error: ${res.error || 'Failed to fetch system info'}]`, displayReplacement: '[❌ system-info failed]' };
    }
    const d = res.data;
    const content = `CPU: ${d.cpuManufacturer} ${d.cpuBrand} (${d.cores} cores), Load: ${d.loadPercent}%, RAM: ${d.memoryUsedMB}MB / ${d.memoryTotalMB}MB`;
    return { toolType: 'system_info', args, text: content, displayReplacement: `[🖥️ CPU: ${d.loadPercent}% | RAM: ${Math.round(d.memoryUsedMB / 1024)}/${Math.round(d.memoryTotalMB / 1024)}GB]` };
}

// ─── Native OS Desktop Notifications ─────────────────────────────────────────

async function executeNotify(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const title = pArgs.get(0, 'title', 'heading') || 'AI Assistant';
    const message = pArgs.getText(1, 'message', 'text', 'content');
    if (!message) {
        return helpResult('notify', 'title="...", message="..."', 'send a native OS desktop notification');
    }
    const res = await sendDesktopNotification(title, message);
    if (!res.success) {
        return { toolType: 'notify', args, text: `[Error: ${res.error || 'Failed to send notification'}]`, displayReplacement: '[❌ Notification failed]' };
    }
    context.addToast?.(`Notification sent: ${title}`, 'success');
    return { toolType: 'notify', args, text: `Sent OS notification "${title}": ${message}`, displayReplacement: `[🔔 Notification sent]` };
}

// ─── Volume Control Tool ──────────────────────────────────────────────────────

async function executeVolumeControl(args: string): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const action = (pArgs.get(0, 'action', 'command')?.toLowerCase() || 'get') as 'get' | 'set' | 'mute' | 'unmute';
    const level = pArgs.getNumber(1, 'level', 'volume', 'val');
    const res = await controlVolume(action, level);
    if (!res.success) {
        return { toolType: 'volume_control', args, text: `[Error: ${res.error}]`, displayReplacement: '[❌ Volume error]' };
    }
    if (action === 'get') {
        return { toolType: 'volume_control', args, text: `Master Volume: ${res.volume}% (Muted: ${res.muted})`, displayReplacement: `[🔊 Volume: ${res.volume}%]` };
    }
    if (action === 'set') {
        return { toolType: 'volume_control', args, text: `Master Volume set to ${res.volume}%`, displayReplacement: `[🔊 Set: ${res.volume}%]` };
    }
    if (action === 'mute' || action === 'unmute') {
        return { toolType: 'volume_control', args, text: `Audio ${action}d successfully.`, displayReplacement: action === 'mute' ? '[🔇 Muted]' : '[🔊 Unmuted]' };
    }
    return helpResult('volume_control', 'action="get|set|mute|unmute", level=50', 'adjust host system master volume');
}

// ─── Focus Window Tool ────────────────────────────────────────────────────────

async function executeFocusWindow(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const appName = pArgs.get(0, 'appname', 'app', 'name') || (!pArgs.isJson && pArgs.positional.length > 0 ? pArgs.positional[0] : undefined);
    const title = pArgs.get(1, 'title', 'window_title') || (!pArgs.isJson && pArgs.positional.length > 1 ? pArgs.positional[1] : undefined);
    const pid = pArgs.getNumber(2, 'pid', 'processid');
    if (!appName && !title && pid === undefined) {
        return helpResult('focus_window', 'appName="chrome", title="...", pid=1234', 'bring a specific desktop application or window to the foreground');
    }
    const res = await focusWindow({ appName, title, pid });
    if (!res.success) {
        return {
            toolType: 'focus_window',
            args,
            text: `[Error: ${res.error || 'Failed to focus window'}]`,
            displayReplacement: '[❌ Focus failed]',
        };
    }
    const targetDesc = appName || title || (pid !== undefined ? `PID ${pid}` : 'window');
    context.addToast?.(`Brought ${targetDesc} to foreground`, 'info');
    return {
        toolType: 'focus_window',
        args,
        text: res.message || `Successfully focused window for ${targetDesc}.`,
        displayReplacement: `[🪟 Focused: ${targetDesc}]`,
    };
}

// ─── Workstation Lock Screen Tool ─────────────────────────────────────────────

async function executeLockScreen(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const res = await lockScreen();
    if (!res.success) {
        return { toolType: 'lock_screen', args, text: `[Error: ${res.error}]`, displayReplacement: '[❌ Lock failed]' };
    }
    context.addToast?.('Screen locked', 'info');
    return { toolType: 'lock_screen', args, text: 'Host workstation locked successfully.', displayReplacement: '[🔒 Screen Locked]' };
}

// ─── Power State Control Factory (Sleep, Shutdown, Restart) ───────────────────

function executePower(action: 'sleep' | 'shutdown' | 'restart') {
    return async (args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> => {
        const res = await setSystemPower(action);
        if (!res.success) {
            return { toolType: action, args, text: `[Error: ${res.error || `Failed to execute ${action}`}]`, displayReplacement: `[❌ System ${action} failed]` };
        }
        context.addToast?.(`⚠️ System power command executed: ${action}`, 'error');
        return { toolType: action, args, text: `Successfully triggered operating system ${action}.`, displayReplacement: `[⚡ SYSTEM ${action.toUpperCase()}]` };
    };
}

// ─── Clipboard Management ─────────────────────────────────────────────────────

async function executeClipboard(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase() || 'read';
    const text = pArgs.getText(1, 'text', 'content');
    if (action !== 'read' && action !== 'write') {
        return helpResult('clipboard', 'action="read|write", text="..."', 'read or write to the host OS clipboard');
    }
    const res = await clipboardAction(action, text);
    if (!res.success) {
        return { toolType: 'clipboard', args, text: `[Error: ${res.error || 'Clipboard action failed'}]`, displayReplacement: '[❌ Clipboard failed]' };
    }
    if (action === 'read') {
        return { toolType: 'clipboard', args, text: res.content || '', displayReplacement: `[📋 Clipboard read]` };
    } else {
        context.addToast?.('Text copied to clipboard', 'success');
        return { toolType: 'clipboard', args, text: `Successfully wrote text to host clipboard.`, displayReplacement: `[📋 Copied to clipboard]` };
    }
}

// ─── front_camera Tool ────────────────────────────────────────────────────────

async function executeFrontCamera(args: string, nextMessage: BaseMessage, interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    if (!context.captureFrontCameraImage) {
        return { toolType: 'front_camera', args, text: '[Error: Front camera capture is not available in this context.]', displayReplacement: '[❌ front_camera unavailable]' };
    }
    const dataUrl = await context.captureFrontCameraImage();
    if (!dataUrl) {
        return { toolType: 'front_camera', args, text: '[Error: Failed to capture front_camera snapshot. Permission denied or hardware error.]', displayReplacement: '[❌ front_camera error]' };
    }
    const savedFileName = `front_camera_${uuidv4().slice(0, 8)}.jpg`;
    const fileIndex = recordFileInInteractionData(interactionData, savedFileName, dataUrl);
    pushEphemeralVisual(nextMessage, {
        source: 'front_camera',
        label: 'Front Camera Snapshot',
        dataUrl,
    });
    context.addToast?.('Front camera snapshot captured and sent to language model', 'success');
    return {
        toolType: 'front_camera',
        args,
        text: `Front camera snapshot #${fileIndex} (${savedFileName}) captured and attached to visual input.`,
        displayReplacement: '[📷 Front Camera Snapshot]',
    };
}

// ─── Screenshot Capture ───────────────────────────────────────────────────────

async function executeScreenshot(args: string, nextMessage: BaseMessage, interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const res = await captureScreenshot();
    if (!res.success || !res.base64) {
        return { toolType: 'screenshot', args, text: `[Error: ${res.error || 'Failed to capture screenshot'}]`, displayReplacement: '[❌ Screenshot failed]' };
    }
    const mimeType = res.contentType || 'image/jpeg';
    const dataUrl = `data:${mimeType};base64,${res.base64}`;
    const savedFileName = `screenshot_${uuidv4().slice(0, 8)}.jpg`;
    const fileIndex = recordFileInInteractionData(interactionData, savedFileName, dataUrl);
    pushEphemeralVisual(nextMessage, {
        source: 'screenshot',
        label: 'Screenshot Capture',
        dataUrl,
    });
    context.addToast?.('Screenshot captured and sent to the language model', 'success');
    return {
        toolType: 'screenshot',
        args,
        text: `Screenshot #${fileIndex} (${savedFileName}) captured and attached to visual input.`,
        displayReplacement: `[📸 Screenshot captured]`,
    };
}

// ─── Local Network Scanner Tool ───────────────────────────────────────────────

async function executeNetworkScanner(args: string): Promise<ToolResult> {
    const res = await scanLocalNetwork();
    if (!res.success || !res.devices) {
        return { toolType: 'network_scanner', args, text: `[Error: ${res.error || 'Failed to scan network'}]`, displayReplacement: '[❌ Network error]' };
    }
    const deviceList = res.devices.map(d => `${d.name || 'Unknown'} (${d.ip}) - MAC: ${d.mac}`).join('\n');
    return { toolType: 'network_scanner', args, text: `Discovered ${res.devices.length} device(s) on local network:\n${deviceList}`, displayReplacement: `[🌍 ${res.devices.length} device(s) on LAN]` };
}

// ─── File Watcher ─────────────────────────────────────────────────────────────

async function executeFileWatcher(args: string): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase() || 'check';
    const targetPath = pArgs.get(1, 'path', 'dir') || '.';
    if (action === 'start') {
        const res = await startFileWatcher(targetPath);
        if (!res.success) return { toolType: 'file_watcher', args, text: `[Error: ${res.error}]`, displayReplacement: '[❌ Watcher failed]' };
        return { toolType: 'file_watcher', args, text: `Now watching folder: ${res.path}`, displayReplacement: `[📂 Watching: ${targetPath}]` };
    }
    if (action === 'check') {
        const res = await getFileWatcherEvents();
        if (!res.events || res.events.length === 0) {
            return { toolType: 'file_watcher', args, text: 'No new file events detected.', displayReplacement: '[📂 No file changes]' };
        }
        const summary = res.events.map((e: FileWatcherEvent) => `[${e.event.toUpperCase()}] ${e.path}`).join('\n');
        return { toolType: 'file_watcher', args, text: summary, displayReplacement: `[📂 ${res.events.length} file change(s)]` };
    }
    return helpResult('file_watcher', 'action="start|check", path="..."', 'monitor workspace folders for changes');
}

// ─── Active Window Monitor ────────────────────────────────────────────────────

async function executeWindowMonitor(args: string): Promise<ToolResult> {
    const res = await getActiveWindowInfo();
    if (!res.success || !res.window) {
        return { toolType: 'window_monitor', args, text: res.message || 'No active window detected', displayReplacement: '[🖥️ Window: none]' };
    }
    const { title, appName } = res.window;
    return { toolType: 'window_monitor', args, text: `Active Window: "${title}" (App: ${appName})`, displayReplacement: `[🖥️ App: ${appName}]` };
}

// ─── Process Monitor ──────────────────────────────────────────────────────────

async function executeProcessMonitor(args: string): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const query = pArgs.get(0, 'query', 'name') || '';
    const limit = pArgs.getNumber(1, 'limit') ?? 5;
    const res = await getRunningProcesses(query, limit);
    if (!res.success || !res.processes) {
        return { toolType: 'process_monitor', args, text: '[Error: Failed to query processes]', displayReplacement: '[❌ Process error]' };
    }
    const summary = res.processes.map((p: ProcessSummary) => `${p.name} (PID: ${p.pid}, CPU: ${p.cpu}%, Mem: ${p.memPercent}%)`).join('\n');
    return { toolType: 'process_monitor', args, text: `Running (${res.runningCount}/${res.totalCount} active):\n${summary}`, displayReplacement: `[⚙️ ${res.processes.length} process(es)]` };
}

// ─── Safe Trash / Recycle Bin Tool ────────────────────────────────────────────

async function executeTrash(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const targetPath = pArgs.getText(0, 'path', 'file_path', 'target');
    if (!targetPath) {
        return helpResult('trash', 'path="..."', 'safely move a file or folder to OS recycle bin / trash');
    }
    const res = await moveToTrash(targetPath);
    if (!res.success) {
        return { toolType: 'trash', args, text: `[Error: ${res.error}]`, displayReplacement: '[❌ Trash error]' };
    }
    context.addToast?.(`Moved to Recycle Bin: ${targetPath}`, 'info');
    return { toolType: 'trash', args, text: `Moved "${res.path || targetPath}" to the operating system recycle bin.`, displayReplacement: `[🗑️ Trashed: "${targetPath}"]` };
}

// ─── Open Browser ─────────────────────────────────────────────────────────────

/** Actions that take screen positions instead of an element number. */
const BROWSER_POSITION_ARGS = new Map([
    ['click_at', ['x', 'y']],
    ['move_to', ['x', 'y']],
    ['drag', ['x', 'y', 'to_x', 'to_y']],
]);

const unquote = (written: string) => {
    const quoted = written.match(/^(["'])([\s\S]*)\1$/);
    return quoted ? quoted[2].replace(/\\(["'\\])/g, '$1') : written;
};

/** Keys and text to type are read exactly as written, so "=" and quote marks are not lost. */
function parseKeyboardCommand(args: string): BrowserCommand | null {
    const call = args.trim().match(/^["']?(write|press|hold|key_down|key_up|type)["']?(?:\s*,\s*|\s+)([\s\S]+)$/i);
    if (!call) return null;
    const action = call[1].toLowerCase();
    const rest = call[2].replace(/^(?:value|text|key|keys)\s*=\s*(?=.)/i, '');
    if (action === 'hold') {
        const timed = rest.match(/^([\s\S]+?)(?:\s*,\s*|\s+)(?:(?:duration|ms|text)\s*=\s*)?(\d+(?:\.\d+)?\s*(?:ms)?)$/i);
        return { action, value: unquote(timed?.[1] ?? rest), text: timed?.[2] ?? '' };
    }
    if (action === 'type') {
        const field = rest.match(/^(\d+)(?:\s*,\s*|\s+)([\s\S]+)$/);
        return field && { action, value: field[1], text: unquote(field[2].replace(/^text\s*=\s*(?=.)/i, '')) };
    }
    return { action, value: unquote(rest), text: '' };
}

export function parseBrowserCommand(args: string): BrowserCommand {
    const keyboard = parseKeyboardCommand(args);
    if (keyboard) return keyboard;
    const pArgs = parsePythonArgs(args);
    const action = (pArgs.get(0, 'action') ?? '').toLowerCase();
    const positions = BROWSER_POSITION_ARGS.get(action);
    if (positions) {
        const value = positions.map((name, index) => pArgs.get(index + 1, name) ?? '').join(' ').trim();
        return { action, value, text: '' };
    }
    if (action === 'write') return { action, value: pArgs.getText(1, 'value', 'text') ?? '', text: '' };
    if (action === 'hold') {
        return { action, value: pArgs.get(1, 'value', 'key', 'keys') ?? '', text: pArgs.get(2, 'duration', 'ms', 'text') ?? '' };
    }
    // An address or a search may be several unquoted words, so take the rest of the line.
    const takesRest = action === 'open' || action === 'new_tab';
    const value = (takesRest
        ? pArgs.getText(1, 'value', 'url')
        : pArgs.get(1, 'value', 'url', 'element', 'key', 'keys', 'tab', 'direction')) ?? '';
    const text = takesRest ? '' : pArgs.getText(2, 'text') ?? '';
    return { action, value, text };
}

/** Adds the element's own line to the approval prompt, so "click 3" says what 3 is. */
function describeForApproval(toolType: tool, args: string, context: ToolExecutionContext): string {
    if (toolType !== 'browser') return args;
    const { action, value } = parseBrowserCommand(args);
    if (action !== 'click' && action !== 'type' && action !== 'upload') return args;
    const marker = `⟦${value.replace(/\D/g, '')}⟧`;
    const line = context.browserTurn?.page?.split('\n').find(entry => entry.startsWith(marker));
    // Before a file leaves this machine, the user should see where it is going.
    const address = action === 'upload'
        ? context.browserTurn?.page?.split('\n').find(entry => entry.startsWith('Address: '))
        : undefined;
    return [args, line, address].filter(Boolean).join('  →  ');
}

/** Only files that belong to this chat can be uploaded, never a path on the host. Returns an error as text. */
async function chatFileForUpload(data: InteractionData, name: string): Promise<BrowserUpload | string> {
    const files = getActiveFiles(data);
    const wanted = name.trim().toLowerCase();
    const exact = files.filter(file => file.path.toLowerCase() === wanted);
    const matches = exact.length > 0 ? exact : files.filter(file => getFileBaseName(file.path).toLowerCase() === wanted);
    if (matches.length !== 1) {
        const listed = files.map(file => file.path).join(', ') || 'none';
        return `${matches.length === 0 ? 'No' : 'More than one'} file called "${name}" in this chat. Files: ${listed}.`;
    }
    const content = await readFileContentSafe(matches[0]);
    if (content === null) return `Could not read "${matches[0].path}".`;
    return uploadFromContent(getFileBaseName(matches[0].path), content);
}

async function executeBrowser(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const command = parseBrowserCommand(args);
    if (!command.action) {
        return helpResult('browser', 'action, value, text', 'open, new_tab, switch, close, click, click_at x y, move_to x y, drag x y to_x to_y, type, write, upload, press, hold keys ms, key_down, key_up, scroll, back or read in the shared browser');
    }
    const turn = context.browserTurn;
    if (command.action === 'upload') {
        const upload = await chatFileForUpload(_interactionData, command.text);
        if (typeof upload === 'string') {
            return { toolType: 'browser', args, text: `[Error: ${upload}]`, displayReplacement: '[❌ Browser upload failed]' };
        }
        command.files = [upload];
    }
    const res = await runBrowserCommand(command, context.signal);
    if (!res.success) {
        return { toolType: 'browser', args, text: `[Error: ${res.error || 'The browser did not respond'}]`, displayReplacement: '[❌ Browser failed]' };
    }
    if (turn) {
        turn.page = res.page;
        turn.image = res.image;
    }
    // Only this line is kept in the chat. The page itself goes into the prompt.
    return { toolType: 'browser', args, text: res.message ?? 'Done.', displayReplacement: `[🌍 Browser: ${res.message ?? 'Done.'}]` };
}

// ─── Read File ────────────────────────────────────────────────────────────────

async function executeReadFile(args: string, _nextMessage: BaseMessage, interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const target = pArgs.getText(0, 'path_or_url', 'path', 'file_path', 'url');
    if (!target) return helpResult('read_file', 'path_or_url="..."', 'read a local file');
    if (/^https?:\/\//i.test(target)) {
        return { toolType: 'read_file', args, text: '[Error: read_file only reads local files. Use browser(open, "...") for web addresses.]', displayReplacement: '[❌ Read failed]' };
    }
    const res = await readFile(target);
    if (!res.success) {
        return { toolType: 'read_file', args, text: `[Error: ${res.error || 'Failed to read target'}]`, displayReplacement: '[❌ Read failed]' };
    }
    const fileContent = (res as { content?: string }).content;
    if (typeof fileContent === 'string') {
        const fileIndex = recordFileInInteractionData(interactionData, res.target || target, fileContent);
        context.addToast?.(`Loaded file #${fileIndex}: ${target}`, 'info');
        return {
            toolType: 'read_file',
            args,
            text: `[File #${fileIndex}] ${res.target || target}\n${fileContent}`,
            displayReplacement: `[📄 Read: "${target}"]`,
        };
    }
    context.addToast?.(`Opened: ${target}`, 'info');
    return { toolType: 'read_file', args, text: `Opened: "${res.target || target}".`, displayReplacement: `[🔗 Opened: "${target}"]` };
}

// ─── Write File ───────────────────────────────────────────────────────────────

async function executeWriteFile(args: string, _nextMessage: BaseMessage, interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const filePath = pArgs.get(0, 'file_path', 'path', 'filename');
    const content = pArgs.getText(1, 'content', 'text', 'data');
    if (!filePath || content === undefined) {
        return helpResult('write_file', 'file_path="...", content="..."', 'write or create a file on local filesystem');
    }
    const res = await writeFile(filePath, content);
    if (!res.success) {
        return { toolType: 'write_file', args, text: `[Error: ${res.error || 'Failed to write file'}]`, displayReplacement: '[❌ Write failed]' };
    }
    const fileIndex = recordFileInInteractionData(interactionData, res.path || filePath, content);
    context.addToast?.(`File written (#${fileIndex}): ${filePath}`, 'success');
    return {
        toolType: 'write_file',
        args,
        text: `Successfully wrote file #${fileIndex} to "${res.path || filePath}".`,
        displayReplacement: `[📝 Saved: "${filePath}"]`,
    };
}

// ─── Shell ────────────────────────────────────────────────────────────────────

async function executeShell(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const command = pArgs.getText(0, 'command', 'cmd');
    if (!command) {
        return helpResult('shell', 'command="..."', 'execute a terminal/shell command on the host OS');
    }
    const res = await runShellCommand(command);
    if (!res.success) {
        return { toolType: 'shell', args, text: `[Error: ${res.error || res.stderr || 'Command failed'}]`, displayReplacement: '[❌ Shell failed]' };
    }
    context.addToast?.(`Shell executed: ${command}`, 'success');
    const output = res.stdout || res.stderr || '[Command executed with no output]';
    return { toolType: 'shell', args, text: output, displayReplacement: `[💻 Shell: "${command}"]` };
}

// ─── Virtual Hearing Tool ─────────────────────────────────────────────────────

async function executeVirtualHearing(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const rawAction = pArgs.get(0, 'action', 'command')?.toLowerCase();
    let action: string = rawAction || 'start';
    if (action === 'end') action = 'stop';
    const duration = pArgs.getNumber(1, 'duration', 'timeout', 'time') ?? 30;
    const res = await captureVirtualHearing({ action: action as VirtualHearingParams['action'], duration });
    if (!res.success) {
        return { toolType: 'virtual_hearing', args, text: `[Error: ${res.error || 'Server audio perception failed'}]`, displayReplacement: '[❌ Hearing failed]' };
    }
    if (action === 'start') {
        context.addToast?.('🎧 Virtual hearing: Ears opened on server', 'info');
        return { toolType: 'virtual_hearing', args, text: res.message || `Virtual hearing started on host server (${duration}s).`, displayReplacement: `[🎧 Hearing Started (${duration}s)]` };
    }
    if (action === 'stop') {
        context.addToast?.('🎧 Virtual hearing: Ears closed & audio analyzed', 'info');
        const badgeText = res.melody?.length ? `🎵 ${res.melody[0]}` : res.events?.length ? res.events[0] : 'Analyzed';
        return { toolType: 'virtual_hearing', args, text: res.rawObservation || '[Virtual Hearing Perception]\n- Ambient silence.', displayReplacement: `[🎧 ${badgeText}]` };
    }
    return { toolType: 'virtual_hearing', args, text: res.message || (res.active ? 'Hearing is ACTIVE.' : 'Hearing is IDLE.'), displayReplacement: res.active ? '[🎧 Hearing: Active]' : '[🎧 Hearing: Idle]' };
}

// ─── Virtual Vision Tool ──────────────────────────────────────────────────────

async function executeVirtualVision(args: string, nextMessage: BaseMessage, interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const target = (pArgs.get(0, 'target', 'mode')?.toLowerCase() || 'active') as 'active' | 'fullscreen' | 'region';
    const appName = pArgs.get(1, 'app', 'appName');
    const title = pArgs.get(1, 'title');
    const x = pArgs.getNumber(1, 'x');
    const y = pArgs.getNumber(2, 'y');
    const width = pArgs.getNumber(3, 'width', 'w');
    const height = pArgs.getNumber(4, 'height', 'h');
    const res = await captureVirtualVision({ target, appName, title, x, y, width, height });
    if (!res.success || !res.base64) {
        return { toolType: 'virtual_vision', args, text: `[Error: ${res.error || 'Failed to capture targeted vision'}]`, displayReplacement: '[❌ Vision failed]' };
    }
    const mimeType = res.contentType || 'image/png';
    const dataUrl = `data:${mimeType};base64,${res.base64}`;
    const savedFileName = `vision_${target}_${uuidv4().slice(0, 8)}.png`;
    const fileIndex = recordFileInInteractionData(interactionData, savedFileName, dataUrl);
    pushEphemeralVisual(nextMessage, {
        source: 'virtual_vision',
        label: `Virtual Vision (${res.target || target})`,
        dataUrl,
    });
    const boundsDesc = res.bounds
        ? ` Window Offset: (X=${res.bounds.left}, Y=${res.bounds.top}, Width=${res.bounds.width}, Height=${res.bounds.height}). When clicking inside this target with virtual_input, translate relative coordinates by adding X+${res.bounds.left} and Y+${res.bounds.top}.`
        : '';
    context.addToast?.(`Captured target: ${res.target}`, 'info');
    return {
        toolType: 'virtual_vision',
        args,
        text: `Captured targeted vision #${fileIndex} (${res.target}) and attached to visual input.${boundsDesc}`,
        displayReplacement: `[👁️ Vision: ${res.target}]`,
    };
}

// ─── Virtual Input Tool (Mouse & Keyboard) ────────────────────────────────────

async function executeVirtualInput(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase();
    if (!action) {
        return helpResult('virtual_input', 'action="move|click|type|press|scroll|screen_size", x=0, y=0, text="...", key="..."', 'control host mouse and keyboard');
    }
    const x = pArgs.getNumber(1, 'x');
    const y = pArgs.getNumber(2, 'y');
    const text = pArgs.get(1, 'text', 'content');
    const key = pArgs.get(1, 'key', 'button_name');
    const button = (pArgs.get(1, 'button')?.toLowerCase() || 'left') as 'left' | 'right' | 'middle';
    const modifier = pArgs.get(2, 'modifier', 'mod');
    const double = pArgs.getBoolean(2, 'double');
    const res = await sendVirtualInput({ action: action as VirtualInputParams['action'], x, y, text, key, button, modifier, double });
    if (!res.success) {
        return { toolType: 'virtual_input', args, text: `[Error: ${res.error || 'Input simulation failed'}]`, displayReplacement: '[❌ Input failed]' };
    }
    if (action === 'screen_size') {
        return { toolType: 'virtual_input', args, text: `Screen Resolution: ${res.width}x${res.height}`, displayReplacement: `[🖥️ Display: ${res.width}x${res.height}]` };
    }
    if (action === 'get_position') {
        return { toolType: 'virtual_input', args, text: `Current Mouse Position: (${res.x}, ${res.y})`, displayReplacement: `[🖱️ Cursor: (${res.x}, ${res.y})]` };
    }
    context.addToast?.(`Input executed: ${res.message}`, 'info');
    return { toolType: 'virtual_input', args, text: res.message || 'Action executed successfully.', displayReplacement: `[🖱️ ${action.toUpperCase()}]` };
}

// ─── Virtual Controller Tool (Xbox 360 / ViGEm) ───────────────────────────────

async function executeVirtualController(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const rawFirst = pArgs.get(0, 'action', 'command')?.toLowerCase();
    const BUTTON_SET = new Set([
        'a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'l1', 'r1', 'l2', 'r2', 'l3', 'r3',
        'ls', 'rs', 'start', 'back', 'select', 'menu', 'guide', 'home',
        'up', 'down', 'left', 'right', 'dpad_up', 'dpad_down', 'dpad_left', 'dpad_right'
    ]);
    let action = 'tap';
    let button: string | undefined;
    let stick: 'left' | 'right' = 'left';
    let trigger: 'left' | 'right' = 'right';
    let x: number | undefined;
    let y: number | undefined;
    let value: number | undefined;
    const durationMs = pArgs.getNumber(-1, 'durationms', 'duration', 'time', 'ms');
    if (pArgs.isJson) {
        action = rawFirst || 'tap';
        button = pArgs.get(-1, 'button', 'btn', 'key')?.toUpperCase();
        const stickRaw = pArgs.get(-1, 'stick', 'side')?.toLowerCase();
        if (stickRaw === 'left' || stickRaw === 'right') stick = stickRaw;
        const trigRaw = pArgs.get(-1, 'trigger', 'side')?.toLowerCase();
        if (trigRaw === 'left' || trigRaw === 'right') trigger = trigRaw;
        x = pArgs.getNumber(-1, 'x');
        y = pArgs.getNumber(-1, 'y');
        value = pArgs.getNumber(-1, 'value', 'val');
    } else if (rawFirst && BUTTON_SET.has(rawFirst) && pArgs.positional.length === 1 && Object.keys(pArgs.kwargs).length === 0) {
        action = 'tap';
        button = rawFirst.toUpperCase();
    } else if (rawFirst === 'stick') {
        action = 'stick';
        const arg1 = pArgs.get(1, 'stick', 'side')?.toLowerCase();
        if (arg1 === 'left' || arg1 === 'right') {
            stick = arg1;
            x = pArgs.getNumber(2, 'x');
            y = pArgs.getNumber(3, 'y');
        } else {
            stick = (pArgs.kwargs['stick']?.toLowerCase() === 'right') ? 'right' : 'left';
            x = pArgs.getNumber(1, 'x');
            y = pArgs.getNumber(2, 'y');
        }
    } else if (rawFirst === 'trigger') {
        action = 'trigger';
        const arg1 = pArgs.get(1, 'trigger', 'side')?.toLowerCase();
        if (arg1 === 'left' || arg1 === 'right') {
            trigger = arg1;
            value = pArgs.getNumber(2, 'value', 'val');
        } else {
            trigger = (pArgs.kwargs['trigger']?.toLowerCase() === 'left') ? 'left' : 'right';
            value = pArgs.getNumber(1, 'value', 'val');
        }
    } else if (rawFirst === 'reset' || rawFirst === 'status') {
        action = rawFirst;
    } else {
        action = rawFirst || 'tap';
        button = (pArgs.get(1, 'button', 'btn', 'key') || pArgs.kwargs['button'])?.toUpperCase();
    }
    if (!rawFirst && !button) {
        return helpResult('virtual_controller', 'action="tap|press|release|stick|trigger|reset", button="A", x=0.0, y=0.0, value=1.0', 'control host virtual Xbox 360 gamepad');
    }
    const res = await sendVirtualController({ action: action as VirtualControllerParams['action'], button, stick, x, y, trigger, value, durationMs });
    if (!res.success) {
        return { toolType: 'virtual_controller', args, text: `[Error: ${res.error || 'Virtual controller action failed'}]`, displayReplacement: '[❌ Controller failed]' };
    }
    const label = action === 'stick' ? `STICK ${stick.toUpperCase()} (${x ?? 0}, ${y ?? 0})`
        : action === 'trigger' ? `TRIGGER ${trigger.toUpperCase()} (${value ?? 1.0})`
            : button ? `${action.toUpperCase()} ${button}` : action.toUpperCase();
    context.addToast?.(`Gamepad: ${label}`, 'info');
    return { toolType: 'virtual_controller', args, text: res.message || `Controller action ${label} executed successfully.`, displayReplacement: `[🎮 ${label}]` };
}

// ─── Hardware Control ─────────────────────────────────────────────────────────

async function executeHardwareControl(args: string): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase() || 'list';
    const port = pArgs.get(1, 'port', 'path');
    const command = pArgs.getText(2, 'command', 'cmd');
    if (action === 'list') {
        const res = await getHardwarePorts();
        if (!res.ports || res.ports.length === 0) return { toolType: 'hardware_control', args, text: 'No connected serial ports found.', displayReplacement: '[🔌 No ports]' };
        const list = res.ports.map((p: SerialPortSummary) => `${p.path} (${p.manufacturer || 'Generic'})`).join(', ');
        return { toolType: 'hardware_control', args, text: `Available Ports: ${list}`, displayReplacement: `[🔌 ${res.ports.length} port(s)]` };
    }
    if (action === 'send') {
        if (!port || !command) return { toolType: 'hardware_control', args, text: '[Error: port and command required]', displayReplacement: '[Error: Missing args]' };
        const res = await sendHardwareCommand(port, command);
        if (!res.success) return { toolType: 'hardware_control', args, text: `[Error: ${res.error}]`, displayReplacement: '[❌ Hardware error]' };
        return { toolType: 'hardware_control', args, text: `Sent "${command}" to ${port}`, displayReplacement: `[🔌 Sent to ${port}]` };
    }
    return helpResult('hardware_control', 'action="list|send", port="...", command="..."', 'communicate with external USB/serial hardware');
}

export function processPendingToolActions(
    data: InteractionData,
    options?: { onToast?: (msg: string, type: 'success' | 'error' | 'info') => void }
): InteractionData {
    const history = getGlobalMessageHistory(data);
    const messagesWithPending = history.filter(m =>
        m.pendingToolActions &&
        m.pendingToolActions.some(a => a.type !== 'past_time_travel' && a.type !== 'future_time_travel')
    );
    if (messagesWithPending.length === 0) return data;
    const allCharacters = useRuntimeStore.getState().allCharacters;
    let updatedData: InteractionData = {
        ...data,
        interactionHistories: { ...data.interactionHistories },
        locationHistories: cloneLocationHistories(data.locationHistories),
        transportHistories: cloneTransportHistories(data.transportHistories),
        fileHistories: cloneFileHistories(data.fileHistories),
    };
    let changed = false;
    const findPrevMsg = (d: InteractionData, charIdOrKey: string, ...timelineArg: [timelineId?: number]) => {
        const parsed = parseCharacterTimelineKey(charIdOrKey);
        const char = allCharacters.find(c => c.id === parsed.characterId) || d.participants.find(p => p.id === parsed.characterId);
        if (!char) return null;
        const resolvedTimeline = timelineArg.length > 0
            ? timelineArg[0]
            : (parsed.explicitBaseTimeline ? undefined : parsed.timelineId);
        const hasTimelineArgument = timelineArg.length > 0 || parsed.explicitBaseTimeline || parsed.timelineId !== undefined;
        const latest = hasTimelineArgument
            ? findLatestMessageFromInteractionData(d, char, undefined, resolvedTimeline)
            : findLatestMessageFromInteractionData(d, char);
        return latest?.message || null;
    };
    let sequenceTime = Date.now();
    let currentLastMessageId = history.length > 0 ? history[history.length - 1].id : null;
    for (const targetMsg of messagesWithPending) {
        const actions = targetMsg.pendingToolActions!;
        const keptTimeTravelActions = actions.filter(
            a => a.type === 'past_time_travel' || a.type === 'future_time_travel'
        );
        for (const action of actions) {
            if (action.type === 'past_time_travel' || action.type === 'future_time_travel') {
                continue;
            }
            sequenceTime++;
            switch (action.type as string) {
                case 'move': {
                    const destLocId = action.payload.destinationLocationId;
                    const destLocName = action.payload.destinationLocationName || destLocId;
                    const isQuietLeave = action.payload.quietLeave === 'true';
                    const isQuietEnter = action.payload.quietEnter === 'true';
                    if (destLocId) {
                        const prevMsg = findPrevMsg(updatedData, targetMsg.character.id, targetMsg.timelineId);
                        let updatedActionStamina = prevMsg?.remainingActionStamina;
                        if (updatedActionStamina !== undefined) {
                            const currentLocId = getCurrentLocation(updatedData, targetMsg.character, targetMsg.timelineId)?.id;
                            if (currentLocId && currentLocId !== destLocId && updatedData.locations) {
                                const movementCost = computeMovementCost(currentLocId, destLocId, updatedData.locations);
                                updatedActionStamina = Math.max(0, updatedActionStamina - movementCost);
                            }
                        }
                        if (!updatedData.interactionHistories[destLocId]) {
                            updatedData.interactionHistories[destLocId] = [];
                        }
                        const moveMsg = createMessage(targetMsg.character, {
                            ...(isQuietEnter ? {} : { text: `[Entered "${destLocName}"]` }),
                            remainingActionStamina: updatedActionStamina,
                            timelineId: targetMsg.timelineId,
                            timestamp: sequenceTime,
                            parentMessageId: currentLastMessageId,
                            previousMessage: prevMsg,
                            interactionData: updatedData,
                        });
                        currentLastMessageId = moveMsg.id;
                        updatedData.interactionHistories[destLocId] = [...updatedData.interactionHistories[destLocId], moveMsg];
                        changed = true;
                        if (!isQuietLeave && !isQuietEnter) {
                            options?.onToast?.(`🚶 ${targetMsg.character.name} moved to ${destLocName}.`, 'info');
                        } else if (!isQuietLeave) {
                            options?.onToast?.(`🚶 ${targetMsg.character.name} left.`, 'info');
                        }
                    }
                    break;
                }
                case 'stretcher': {
                    const rawCarriedKey = action.payload.characterId;
                    const carriedName = action.payload.characterName || rawCarriedKey;
                    const destLocId = action.payload.destinationLocationId;
                    const destLocName = action.payload.destinationLocationName || destLocId;
                    const isQuietLeave = action.payload.quietLeave === 'true';
                    const isQuietEnter = action.payload.quietEnter === 'true';
                    if (!destLocId || !rawCarriedKey) break;
                    const parsedCarried = parseCharacterTimelineKey(rawCarriedKey);
                    const carriedChar = (updatedData.participants || []).find(p => p.id === parsedCarried.characterId) ||
                        allCharacters.find(c => c.id === parsedCarried.characterId);
                    if (!carriedChar) break;
                    const prevCarrierMsg = findPrevMsg(updatedData, targetMsg.character.id, targetMsg.timelineId);
                    let updatedCarrierActionStamina = prevCarrierMsg?.remainingActionStamina;
                    if (updatedCarrierActionStamina !== undefined) {
                        const currentLocId = getCurrentLocation(updatedData, targetMsg.character, targetMsg.timelineId)?.id;
                        if (currentLocId && currentLocId !== destLocId && updatedData.locations) {
                            const movementCost = computeMovementCost(currentLocId, destLocId, updatedData.locations);
                            updatedCarrierActionStamina = Math.max(0, updatedCarrierActionStamina - movementCost * 1.5);
                        }
                    }
                    if (!updatedData.interactionHistories[destLocId]) {
                        updatedData.interactionHistories[destLocId] = [];
                    }
                    const carrierMoveMsg = createMessage(targetMsg.character, {
                        ...(isQuietEnter ? {} : { text: `[Entered "${destLocName}" carrying ${carriedName}]` }),
                        remainingActionStamina: updatedCarrierActionStamina,
                        timelineId: targetMsg.timelineId,
                        timestamp: sequenceTime,
                        parentMessageId: currentLastMessageId,
                        previousMessage: prevCarrierMsg,
                        interactionData: updatedData,
                    });
                    currentLastMessageId = carrierMoveMsg.id;
                    updatedData.interactionHistories[destLocId] = [...updatedData.interactionHistories[destLocId], carrierMoveMsg];
                    sequenceTime++;
                    const prevCarriedMsg = findPrevMsg(updatedData, rawCarriedKey);
                    const carriedTimelineId = parsedCarried.explicitBaseTimeline
                        ? undefined
                        : (parsedCarried.timelineId ?? prevCarriedMsg?.timelineId);
                    const carriedMoveMsg = createMessage(carriedChar, {
                        ...(isQuietEnter ? {} : { text: `[Carried into "${destLocName}" by ${targetMsg.character.name}]` }),
                        timelineId: carriedTimelineId,
                        timestamp: sequenceTime,
                        parentMessageId: currentLastMessageId,
                        previousMessage: prevCarriedMsg,
                        interactionData: updatedData,
                    });
                    currentLastMessageId = carriedMoveMsg.id;
                    updatedData.interactionHistories[destLocId] = [...updatedData.interactionHistories[destLocId], carriedMoveMsg];
                    changed = true;
                    if (!isQuietLeave && !isQuietEnter) {
                        options?.onToast?.(`🚑 ${targetMsg.character.name} carried ${carriedName} to ${destLocName}.`, 'info');
                    } else if (!isQuietLeave) {
                        options?.onToast?.(`🚑 ${targetMsg.character.name} left carrying ${carriedName}.`, 'info');
                    }
                    break;
                }
                case 'sedative': {
                    const subAction = action.payload.subAction;
                    const rawTargetKey = action.payload.characterId;
                    const targetName = action.payload.characterName || rawTargetKey;
                    if (!rawTargetKey) break;
                    const parsedTarget = parseCharacterTimelineKey(rawTargetKey);
                    const targetChar =
                        (updatedData.participants || []).find(p => p.id === parsedTarget.characterId) ||
                        allCharacters.find(c => c.id === parsedTarget.characterId);
                    if (!targetChar) break;
                    const prevTargetMsg = findPrevMsg(updatedData, rawTargetKey);
                    const targetTimelineId = parsedTarget.explicitBaseTimeline
                        ? undefined
                        : (parsedTarget.timelineId ?? prevTargetMsg?.timelineId);
                    const targetLocId =
                        getCurrentLocation(updatedData, targetChar, targetTimelineId)?.id ||
                        getCurrentLocation(updatedData, targetMsg.character, targetMsg.timelineId)?.id ||
                        'global';
                    if (!updatedData.interactionHistories[targetLocId]) {
                        updatedData.interactionHistories[targetLocId] = [];
                    }
                    let nextDuration: number;
                    let wakeReasonValue: wakeReason | undefined;
                    if (subAction === 'wake') {
                        if (action.payload.wakeOutcome === 'resisted') {
                            nextDuration = Math.max(1, Number.parseInt(action.payload.turns || '1', 10) || 1);
                        } else {
                            nextDuration = 0;
                            wakeReasonValue = 'forced';
                        }
                    } else {
                        nextDuration = Math.max(1, Number.parseInt(action.payload.turns || '1', 10) || 1);
                    }
                    const sedativeMsg = createMessage(targetChar, {
                        messageType: 'interaction',
                        unconsciousDuration: nextDuration,
                        ...(wakeReasonValue !== undefined ? { wakeReason: wakeReasonValue } : {}),
                        timelineId: targetTimelineId,
                        timestamp: sequenceTime,
                        parentMessageId: currentLastMessageId,
                        previousMessage: prevTargetMsg,
                        interactionData: updatedData,
                    });
                    currentLastMessageId = sedativeMsg.id;
                    updatedData.interactionHistories[targetLocId] = [
                        ...updatedData.interactionHistories[targetLocId],
                        sedativeMsg,
                    ];
                    changed = true;
                    options?.onToast?.(
                        subAction === 'wake'
                            ? (action.payload.wakeOutcome === 'resisted'
                                ? `💉 ${targetName} stirred but stayed asleep.`
                                : `💉 ${targetName} was woken up.`)
                            : `💉 ${targetName} was sedated for ${nextDuration} turn(s).`,
                        'info',
                    );
                    break;
                }
                case 'mind_control': {
                    const rawTargetKey = action.payload.characterId;
                    const promptsJson = action.payload.mindControlPrompts;
                    if (!rawTargetKey || !promptsJson) break;
                    const parsedTarget = parseCharacterTimelineKey(rawTargetKey);
                    const targetChar =
                        (updatedData.participants || []).find(p => p.id === parsedTarget.characterId) ||
                        allCharacters.find(c => c.id === parsedTarget.characterId);
                    if (!targetChar) break;
                    const prevTargetMsg = findPrevMsg(updatedData, rawTargetKey);
                    const targetTimelineId = parsedTarget.explicitBaseTimeline
                        ? undefined
                        : (parsedTarget.timelineId ?? prevTargetMsg?.timelineId);
                    const targetLocId =
                        getCurrentLocation(updatedData, targetChar, targetTimelineId)?.id ||
                        getCurrentLocation(updatedData, targetMsg.character, targetMsg.timelineId)?.id ||
                        'global';
                    if (!updatedData.interactionHistories[targetLocId]) {
                        updatedData.interactionHistories[targetLocId] = [];
                    }
                    let updatedPrompts: Record<string, string[]> = {};
                    try { updatedPrompts = JSON.parse(promptsJson); } catch { break; }
                    const mcMsg = createMessage(targetChar, {
                        messageType: 'interaction',
                        timelineId: targetTimelineId,
                        timestamp: sequenceTime,
                        parentMessageId: currentLastMessageId,
                        previousMessage: prevTargetMsg,
                        interactionData: updatedData,
                    });
                    mcMsg.mindControlPrompts = updatedPrompts;
                    currentLastMessageId = mcMsg.id;
                    updatedData.interactionHistories[targetLocId] = [
                        ...updatedData.interactionHistories[targetLocId],
                        mcMsg,
                    ];
                    changed = true;
                    break;
                }
                case 'transfigure': {
                    const rawTargetKey = action.payload.characterId;
                    const appearanceCharId = action.payload.appearanceCharacterId;
                    const clothingJson = action.payload.clothingStatuses;
                    if (!rawTargetKey || !clothingJson) break;
                    const parsedTarget = parseCharacterTimelineKey(rawTargetKey);
                    const targetChar =
                        (updatedData.participants || []).find(p => p.id === parsedTarget.characterId) ||
                        allCharacters.find(c => c.id === parsedTarget.characterId);
                    if (!targetChar) break;
                    const prevTargetMsg = findPrevMsg(updatedData, rawTargetKey);
                    const targetTimelineId = parsedTarget.explicitBaseTimeline
                        ? undefined
                        : (parsedTarget.timelineId ?? prevTargetMsg?.timelineId);
                    const targetLocId =
                        getCurrentLocation(updatedData, targetChar, targetTimelineId)?.id ||
                        getCurrentLocation(updatedData, targetMsg.character, targetMsg.timelineId)?.id ||
                        'global';
                    if (!updatedData.interactionHistories[targetLocId]) {
                        updatedData.interactionHistories[targetLocId] = [];
                    }
                    let clothingStatuses: Record<string, boolean> = {};
                    try { clothingStatuses = JSON.parse(clothingJson); } catch { break; }
                    const appearanceChar = (appearanceCharId && appearanceCharId !== 'revert')
                        ? allCharacters.find(c => c.id === appearanceCharId)
                        : undefined;
                    const transMsg = createMessage(targetChar, {
                        messageType: 'interaction',
                        timelineId: targetTimelineId,
                        timestamp: sequenceTime,
                        parentMessageId: currentLastMessageId,
                        previousMessage: prevTargetMsg,
                        interactionData: updatedData,
                    });
                    if (appearanceChar) {
                        transMsg.characterAppearance = appearanceChar;
                    } else {
                        delete transMsg.characterAppearance;
                    }
                    transMsg.characterClothingWearingStatuses = clothingStatuses;
                    currentLastMessageId = transMsg.id;
                    updatedData.interactionHistories[targetLocId] = [
                        ...updatedData.interactionHistories[targetLocId],
                        transMsg,
                    ];
                    changed = true;
                    break;
                }
                case 'clothing': {
                    const rawTargetKey = action.payload.characterId;
                    const clothingJson = action.payload.clothingStatuses;
                    if (!rawTargetKey || !clothingJson) break;
                    const parsedTarget = parseCharacterTimelineKey(rawTargetKey);
                    const targetChar =
                        (updatedData.participants || []).find(p => p.id === parsedTarget.characterId) ||
                        allCharacters.find(c => c.id === parsedTarget.characterId);
                    if (!targetChar) break;
                    const prevTargetMsg = findPrevMsg(updatedData, rawTargetKey);
                    const targetTimelineId = parsedTarget.explicitBaseTimeline
                        ? undefined
                        : (parsedTarget.timelineId ?? prevTargetMsg?.timelineId);
                    const targetLocId =
                        getCurrentLocation(updatedData, targetChar, targetTimelineId)?.id ||
                        getCurrentLocation(updatedData, targetMsg.character, targetMsg.timelineId)?.id ||
                        'global';
                    if (!updatedData.interactionHistories[targetLocId]) {
                        updatedData.interactionHistories[targetLocId] = [];
                    }
                    let clothingStatuses: Record<string, boolean> = {};
                    try { clothingStatuses = JSON.parse(clothingJson); } catch { break; }
                    const clothMsg = createMessage(targetChar, {
                        messageType: 'interaction',
                        timelineId: targetTimelineId,
                        timestamp: sequenceTime,
                        parentMessageId: currentLastMessageId,
                        previousMessage: prevTargetMsg,
                        interactionData: updatedData,
                    });
                    clothMsg.characterClothingWearingStatuses = clothingStatuses;
                    currentLastMessageId = clothMsg.id;
                    updatedData.interactionHistories[targetLocId] = [
                        ...updatedData.interactionHistories[targetLocId],
                        clothMsg,
                    ];
                    changed = true;
                    break;
                }
                case 'suppression': {
                    const rawTargetKey = action.payload.characterId;
                    const suppressionsJson = action.payload.characterSuppressions;
                    if (!rawTargetKey || !suppressionsJson) break;
                    const parsedTarget = parseCharacterTimelineKey(rawTargetKey);
                    const targetChar =
                        (updatedData.participants || []).find(p => p.id === parsedTarget.characterId) ||
                        allCharacters.find(c => c.id === parsedTarget.characterId);
                    if (!targetChar) break;
                    const prevTargetMsg = findPrevMsg(updatedData, rawTargetKey);
                    const targetTimelineId = parsedTarget.explicitBaseTimeline
                        ? undefined
                        : (parsedTarget.timelineId ?? prevTargetMsg?.timelineId);
                    const targetLocId =
                        getCurrentLocation(updatedData, targetChar, targetTimelineId)?.id ||
                        getCurrentLocation(updatedData, targetMsg.character, targetMsg.timelineId)?.id ||
                        'global';
                    if (!updatedData.interactionHistories[targetLocId]) {
                        updatedData.interactionHistories[targetLocId] = [];
                    }
                    let updatedSuppressions: Record<string, number | undefined> = {};
                    try { updatedSuppressions = JSON.parse(suppressionsJson); } catch { break; }
                    const suppressionMsg = createMessage(targetChar, {
                        messageType: 'interaction',
                        timelineId: targetTimelineId,
                        timestamp: sequenceTime,
                        parentMessageId: currentLastMessageId,
                        previousMessage: prevTargetMsg,
                        interactionData: updatedData,
                    });
                    suppressionMsg.characterSuppressions = updatedSuppressions;
                    currentLastMessageId = suppressionMsg.id;
                    updatedData.interactionHistories[targetLocId] = [
                        ...updatedData.interactionHistories[targetLocId],
                        suppressionMsg,
                    ];
                    changed = true;
                    break;
                }
                case 'transport': {
                    const transportId = action.payload.transportId;
                    const destLocId = action.payload.destinationLocationId;
                    const destLocName = action.payload.destinationLocationName || destLocId;
                    const isQuietLeave = action.payload.quietLeave === 'true';
                    const isQuietEnter = action.payload.quietEnter === 'true';
                    const passengerIdList = (action.payload.passengerIds || '')
                        .split(',')
                        .map(s => s.trim())
                        .filter(Boolean);
                    const pullingTransport = (updatedData.transports || []).find(t => t.id === transportId);
                    if (!pullingTransport || !destLocId) break;
                    const originLocId = getTransportCurrentLocationId(updatedData, pullingTransport.id) ||
                        getCurrentLocation(updatedData, targetMsg.character, targetMsg.timelineId)?.id;
                    const distanceKm = (originLocId && originLocId !== destLocId && updatedData.locations)
                        ? computeMovementCost(originLocId, destLocId, updatedData.locations)
                        : 0;
                    const attachedList = getAttachedTransports(updatedData, pullingTransport);
                    const totalEnergyCost = computeTransportEnergyCost(updatedData, pullingTransport, distanceKm);
                    const pullingLiveEnergy = getLiveTransportEnergy(updatedData, pullingTransport, sequenceTime);
                    const nextPullingEnergy = Math.max(0, pullingLiveEnergy - totalEnergyCost);
                    for (const attached of attachedList) {
                        sequenceTime++;
                        const prevAttachedMsg = getLatestTransportMessage(updatedData, attached.id);
                        const attachedLiveEnergy = getLiveTransportEnergy(updatedData, attached, sequenceTime);
                        const attachedPhysLocks = getTransportPhysicalLockIds(updatedData, attached.id);
                        const attachedRemLocks = getTransportRemoteLockIds(updatedData, attached.id);
                        const timelineId = targetMsg.timelineId ?? prevAttachedMsg?.timelineId;
                        const attachedTransMsg = buildUpdatedTransportMessage(prevAttachedMsg, {
                            locationId: destLocId,
                            currentEnergy: attachedLiveEnergy,
                            isLocked: prevAttachedMsg?.isLocked ?? false,
                            physicallockIds: attachedPhysLocks,
                            remotelockIds: attachedRemLocks,
                            timelineId,
                            firstCreatedTimestamp: sequenceTime,
                            lastUpdatedTimestamp: sequenceTime,
                        });
                        appendTransportMessageToData(updatedData, attached.id, attachedTransMsg);
                    }
                    sequenceTime++;
                    const prevPullingMsg = getLatestTransportMessage(updatedData, pullingTransport.id);
                    const pullingPhysLocks = getTransportPhysicalLockIds(updatedData, pullingTransport.id);
                    const pullingRemLocks = getTransportRemoteLockIds(updatedData, pullingTransport.id);
                    const pullingTimelineId = targetMsg.timelineId ?? prevPullingMsg?.timelineId;
                    const pullingTransMsg = buildUpdatedTransportMessage(prevPullingMsg, {
                        locationId: destLocId,
                        currentEnergy: nextPullingEnergy,
                        isLocked: prevPullingMsg?.isLocked ?? false,
                        physicallockIds: pullingPhysLocks,
                        remotelockIds: pullingRemLocks,
                        timelineId: pullingTimelineId,
                        firstCreatedTimestamp: sequenceTime,
                        lastUpdatedTimestamp: sequenceTime,
                    });
                    appendTransportMessageToData(updatedData, pullingTransport.id, pullingTransMsg);
                    if (!updatedData.interactionHistories[destLocId]) {
                        updatedData.interactionHistories[destLocId] = [];
                    }
                    sequenceTime++;
                    const prevDriverMsg = findPrevMsg(updatedData, targetMsg.character.id, targetMsg.timelineId);
                    let driverActionStamina = prevDriverMsg?.remainingActionStamina;
                    if (driverActionStamina !== undefined && distanceKm > 0) {
                        const reductionMult = pullingTransport.actionStaminaConsumptionReductionMultiplier ?? 0.5;
                        const driverStaminaCost = distanceKm * Math.max(0, reductionMult);
                        driverActionStamina = Math.max(0, driverActionStamina - driverStaminaCost);
                    }
                    const driverMoveMsg = createMessage(targetMsg.character, {
                        ...(isQuietEnter ? {} : { text: `[Arrived at "${destLocName}" in "${pullingTransport.name}"]` }),
                        remainingActionStamina: driverActionStamina,
                        timelineId: targetMsg.timelineId,
                        timestamp: sequenceTime,
                        parentMessageId: currentLastMessageId,
                        previousMessage: prevDriverMsg,
                        interactionData: updatedData,
                    });
                    currentLastMessageId = driverMoveMsg.id;
                    updatedData.interactionHistories[destLocId] = [...updatedData.interactionHistories[destLocId], driverMoveMsg];
                    const passengerRegenMult = Math.max(0, pullingTransport.actionStaminaRegenerationRateMultiplier ?? 1);
                    for (const rawPassengerKey of passengerIdList) {
                        const parsedPassenger = parseCharacterTimelineKey(rawPassengerKey);
                        const passengerChar = (updatedData.participants || []).find(p => p.id === parsedPassenger.characterId) ||
                            allCharacters.find(c => c.id === parsedPassenger.characterId);
                        if (!passengerChar) continue;
                        sequenceTime++;
                        const prevPassengerMsg = findPrevMsg(updatedData, rawPassengerKey);
                        const passengerTimelineId = parsedPassenger.explicitBaseTimeline
                            ? undefined
                            : (parsedPassenger.timelineId ?? prevPassengerMsg?.timelineId);
                        const maxActionStamina = getEffectiveCharacterStatistic(passengerChar, 'maximumActionStamina', updatedData.profile);
                        let passengerActionStamina = prevPassengerMsg?.remainingActionStamina ?? maxActionStamina;
                        if (passengerActionStamina !== undefined && distanceKm > 0) {
                            const recovered = distanceKm * passengerRegenMult;
                            passengerActionStamina = Math.min(maxActionStamina, passengerActionStamina + recovered);
                        }
                        const passengerMoveMsg = createMessage(passengerChar, {
                            ...(isQuietEnter ? {} : { text: `[Arrived at "${destLocName}" as a passenger in "${pullingTransport.name}"]` }),
                            remainingActionStamina: passengerActionStamina,
                            timelineId: passengerTimelineId,
                            timestamp: sequenceTime,
                            parentMessageId: currentLastMessageId,
                            previousMessage: prevPassengerMsg,
                            interactionData: updatedData,
                        });
                        currentLastMessageId = passengerMoveMsg.id;
                        updatedData.interactionHistories[destLocId] = [...updatedData.interactionHistories[destLocId], passengerMoveMsg];
                    }
                    changed = true;
                    if (!isQuietLeave && !isQuietEnter) {
                        options?.onToast?.(`🛞 ${targetMsg.character.name} traveled to ${destLocName} in ${pullingTransport.name}.`, 'info');
                    } else if (!isQuietLeave) {
                        options?.onToast?.(`🛞 ${targetMsg.character.name} departed in ${pullingTransport.name}.`, 'info');
                    }
                    break;
                }
                case 'teleport': {
                    const destLocId = action.payload.destinationLocationId;
                    const destLocName = action.payload.destinationLocationName || destLocId;
                    const isQuietLeave = action.payload.quietLeave === 'true';
                    const isQuietEnter = action.payload.quietEnter === 'true';
                    if (destLocId) {
                        const prevMsg = findPrevMsg(updatedData, targetMsg.character.id, targetMsg.timelineId);
                        if (!updatedData.interactionHistories[destLocId]) {
                            updatedData.interactionHistories[destLocId] = [];
                        }
                        const teleportMsg = createMessage(targetMsg.character, {
                            ...(isQuietEnter ? {} : { text: `[Entered "${destLocName}"]` }),
                            timelineId: targetMsg.timelineId,
                            timestamp: sequenceTime,
                            parentMessageId: currentLastMessageId,
                            previousMessage: prevMsg,
                            interactionData: updatedData,
                        });
                        currentLastMessageId = teleportMsg.id;
                        updatedData.interactionHistories[destLocId] = [...updatedData.interactionHistories[destLocId], teleportMsg];
                        changed = true;
                        if (!isQuietLeave && !isQuietEnter) {
                            options?.onToast?.(`⚡ ${targetMsg.character.name} teleported to ${destLocName}.`, 'info');
                        } else if (!isQuietLeave) {
                            options?.onToast?.(`⚡ ${targetMsg.character.name} vanished.`, 'info');
                        }
                    }
                    break;
                }
                case 'whisper': {
                    const targetIds = action.payload.targetCharacterIds
                        .split(',')
                        .map(id => {
                            const parsed = parseCharacterTimelineKey(id);
                            if (parsed.explicitBaseTimeline) return `${parsed.characterId}${timelineIdSeparator}0`;
                            if (parsed.timelineId !== undefined) return getCharacterTimelineKey(parsed.characterId, parsed.timelineId);
                            return parsed.characterId;
                        })
                        .filter(Boolean);
                    const text = action.payload.text;
                    const senderLatest = findLatestMessageFromInteractionData(updatedData, targetMsg.character, undefined, targetMsg.timelineId);
                    const locId = senderLatest?.locationId || 'global';
                    const prevMsg = findPrevMsg(updatedData, targetMsg.character.id, targetMsg.timelineId);
                    const whisperMsg = createMessage(targetMsg.character, {
                        text: text,
                        targetCharacterIds: targetIds,
                        timelineId: targetMsg.timelineId,
                        timestamp: sequenceTime,
                        parentMessageId: currentLastMessageId,
                        previousMessage: prevMsg,
                        interactionData: updatedData,
                    });
                    currentLastMessageId = whisperMsg.id;
                    if (!updatedData.interactionHistories[locId]) updatedData.interactionHistories[locId] = [];
                    updatedData.interactionHistories[locId] = [...updatedData.interactionHistories[locId], whisperMsg];
                    updatedData = { ...updatedData, lastUpdatedTimestamp: sequenceTime };
                    changed = true;
                    break;
                }
                case 'invite': {
                    const rawCharKey = action.payload.characterId;
                    const parsedInvite = parseCharacterTimelineKey(rawCharKey);
                    let invitedChar = (updatedData.participants || []).find(p => p.id === parsedInvite.characterId);
                    if (!invitedChar) invitedChar = allCharacters.find(c => c.id === parsedInvite.characterId);
                    if (invitedChar) {
                        const charToInvite = invitedChar;
                        const inviterLoc = getCurrentLocation(updatedData, targetMsg.character, targetMsg.timelineId);
                        const currentLocId = inviterLoc?.id;
                        const prevInvitedMsg = findPrevMsg(updatedData, rawCharKey);
                        const invitedTimelineId = parsedInvite.explicitBaseTimeline
                            ? undefined
                            : (parsedInvite.timelineId ?? prevInvitedMsg?.timelineId);
                        const inviteMsg = createMessage(charToInvite, {
                            timelineId: invitedTimelineId,
                            timestamp: sequenceTime,
                            parentMessageId: currentLastMessageId,
                            previousMessage: prevInvitedMsg,
                            interactionData: updatedData,
                        });
                        currentLastMessageId = inviteMsg.id;
                        if (currentLocId) {
                            if (!updatedData.interactionHistories[currentLocId]) updatedData.interactionHistories[currentLocId] = [];
                            updatedData.interactionHistories[currentLocId] = [...updatedData.interactionHistories[currentLocId], inviteMsg];
                        }
                        const isAlreadyPart = (updatedData.participants || []).some(p => p.id === charToInvite.id);
                        const newParticipants = isAlreadyPart ? (updatedData.participants || []) : [...(updatedData.participants || []), { ...charToInvite }];
                        updatedData = { ...updatedData, participants: newParticipants, lastUpdatedTimestamp: sequenceTime };
                        changed = true;
                        options?.onToast?.(`📨 ${action.payload.characterName} arrived.`, 'info');
                    }
                    break;
                }
                case 'kick': {
                    const rawCharKey = action.payload.characterId;
                    const parsedKick = parseCharacterTimelineKey(rawCharKey);
                    const sessionParticipants = updatedData.participants || [];
                    const kickedChar = sessionParticipants.find(p => p.id === parsedKick.characterId);
                    const isQuietLeave = action.payload.quietLeave === 'true';
                    const isQuietEnter = action.payload.quietEnter === 'true';
                    if (kickedChar) {
                        const destLocId = action.payload.destinationLocationId;
                        const destLocName = action.payload.destinationLocationName || destLocId;
                        const prevKickedMsg = findPrevMsg(updatedData, rawCharKey);
                        const kickedTimelineId = parsedKick.explicitBaseTimeline
                            ? undefined
                            : (parsedKick.timelineId ?? prevKickedMsg?.timelineId);
                        if (destLocId) {
                            if (!updatedData.interactionHistories[destLocId]) {
                                updatedData.interactionHistories[destLocId] = [];
                            }
                            const kickMsg = createMessage(kickedChar, {
                                ...(isQuietEnter ? {} : { text: `[Entered "${destLocName}"]` }),
                                timelineId: kickedTimelineId,
                                timestamp: sequenceTime,
                                parentMessageId: currentLastMessageId,
                                previousMessage: prevKickedMsg,
                                interactionData: updatedData,
                            });
                            currentLastMessageId = kickMsg.id;
                            updatedData.interactionHistories[destLocId] = [...updatedData.interactionHistories[destLocId], kickMsg];
                        }
                        updatedData = { ...updatedData, lastUpdatedTimestamp: sequenceTime };
                        changed = true;
                        if (!isQuietLeave && !isQuietEnter) {
                            options?.onToast?.(`👢 ${action.payload.characterName} kicked to ${destLocName}.`, 'info');
                        } else if (!isQuietLeave) {
                            options?.onToast?.(`👢 ${action.payload.characterName} was kicked out.`, 'info');
                        }
                    }
                    break;
                }
                case 'summon': {
                    const { characterId: charId } = parseCharacterTimelineKey(action.payload.characterId);
                    const sessionParticipants = updatedData.participants || [];
                    if (sessionParticipants.some(p => p.id === charId)) break;
                    const realCharacter = allCharacters.find(c => c.id === charId);
                    if (!realCharacter) { options?.onToast?.(`⚠️ Cannot summon "${action.payload.characterName}": not found.`, 'error'); break; }
                    updatedData = { ...updatedData, participants: [...sessionParticipants, { ...realCharacter }], lastUpdatedTimestamp: sequenceTime };
                    changed = true;
                    options?.onToast?.(`✨ ${realCharacter.name} joined.`, 'info');
                    break;
                }
                case 'unsummon': {
                    const { characterId: charId } = parseCharacterTimelineKey(action.payload.characterId);
                    const sessionParticipants = updatedData.participants || [];
                    const existingChar = sessionParticipants.find(p => p.id === charId);
                    if (!existingChar) {
                        options?.onToast?.(`⚠️ Cannot unsummon "${action.payload.characterName}": not in session.`, 'error');
                        break;
                    }
                    if (updatedData.protagonistIds?.includes(charId)) {
                        options?.onToast?.(`⚠️ Cannot unsummon session protagonist "${existingChar.name}".`, 'error');
                        break;
                    }
                    updatedData = {
                        ...updatedData,
                        participants: sessionParticipants.filter(p => p.id !== charId),
                        lastUpdatedTimestamp: sequenceTime
                    };
                    changed = true;
                    options?.onToast?.(`💨 ${existingChar.name} was unsummoned.`, 'info');
                    break;
                }
                case 'lock_location':
                case 'unlock_location': {
                    const locId = action.payload.locationId;
                    if (!locId) break;
                    const appliedAt = action.payload.appliedAt ? Number(action.payload.appliedAt) : undefined;
                    const prevLocMsg = getLatestLocationMessage(updatedData, locId);
                    const targetIsLocked = action.type === 'lock_location';
                    if (
                        prevLocMsg &&
                        ((appliedAt !== undefined && prevLocMsg.firstCreatedTimestamp >= appliedAt) ||
                            prevLocMsg.isLocked === targetIsLocked)
                    ) {
                        updatedData = { ...updatedData, lastUpdatedTimestamp: sequenceTime };
                        changed = true;
                        break;
                    }
                    const physicallockIds = getLocationPhysicalLockIds(updatedData, locId);
                    const remotelockIds = getLocationRemoteLockIds(updatedData, locId);
                    const timelineId = targetMsg.timelineId ?? prevLocMsg?.timelineId;
                    const locMsg = buildUpdatedLocationMessage(prevLocMsg, {
                        isLocked: targetIsLocked,
                        physicallockIds,
                        remotelockIds,
                        timelineId,
                        firstCreatedTimestamp: sequenceTime,
                        lastUpdatedTimestamp: sequenceTime,
                    });
                    appendLocationMessageToData(updatedData, locId, locMsg);
                    updatedData = { ...updatedData, lastUpdatedTimestamp: sequenceTime };
                    changed = true;
                    break;
                }
                case 'lock_transport':
                case 'unlock_transport': {
                    const transportId = action.payload.transportId;
                    if (!transportId) break;
                    const transportObj = (updatedData.transports || []).find(t => t.id === transportId);
                    if (!transportObj) break;
                    const appliedAt = action.payload.appliedAt ? Number(action.payload.appliedAt) : undefined;
                    const prevTransMsg = getLatestTransportMessage(updatedData, transportId);
                    const targetIsLocked = (action.type as string) === 'lock_transport';
                    if (
                        prevTransMsg &&
                        ((appliedAt !== undefined && prevTransMsg.firstCreatedTimestamp >= appliedAt) ||
                            prevTransMsg.isLocked === targetIsLocked)
                    ) {
                        updatedData = { ...updatedData, lastUpdatedTimestamp: sequenceTime };
                        changed = true;
                        break;
                    }
                    const tLocId = prevTransMsg?.locationId || getCurrentLocation(updatedData, targetMsg.character, targetMsg.timelineId)?.id || 'global';
                    const liveEnergy = getLiveTransportEnergy(updatedData, transportObj, sequenceTime);
                    const physicallockIds = getTransportPhysicalLockIds(updatedData, transportId);
                    const remotelockIds = getTransportRemoteLockIds(updatedData, transportId);
                    const timelineId = targetMsg.timelineId ?? prevTransMsg?.timelineId;
                    const transMsg = buildUpdatedTransportMessage(prevTransMsg, {
                        locationId: tLocId,
                        currentEnergy: liveEnergy,
                        isLocked: targetIsLocked,
                        physicallockIds,
                        remotelockIds,
                        timelineId,
                        firstCreatedTimestamp: sequenceTime,
                        lastUpdatedTimestamp: sequenceTime,
                    });
                    appendTransportMessageToData(updatedData, transportId, transMsg);
                    updatedData = { ...updatedData, lastUpdatedTimestamp: sequenceTime };
                    changed = true;
                    break;
                }
                case 'administrator_switch_model':
                    options?.onToast?.(`🔧 Switched to "${action.payload.modelName}".`, 'info');
                    break;
                case 'administrator_toggle_account': {
                    const curId = useRuntimeStore.getState().currentAccountId;
                    const nextId = curId === action.payload.accountId ? null : action.payload.accountId;
                    useRuntimeStore.getState().setCurrentAccountId(nextId);
                    options?.onToast?.(`🔑 Toggled account "${action.payload.accountId}".`, 'info');
                    break;
                }
                case 'administrator_join_session': options?.onToast?.(`👥 Join session "${action.payload.sessionId}" requested.`, 'info'); break;
                case 'administrator_leave_session': options?.onToast?.(`👥 Leave session requested.`, 'info'); break;
                case 'administrator_accept_join': options?.onToast?.(`👥 Accept join for "${action.payload.accountId}" requested.`, 'info'); break;
                case 'administrator_reject_join': options?.onToast?.(`👥 Reject join for "${action.payload.accountId}" requested.`, 'info'); break;
                case 'administrator_edit_entity':
                case 'administrator_add_to_entity_folder':
                case 'administrator_remove_from_entity_folder':
                case 'creator':
                case 'destroyer':
                    break;
            }
        }
        for (const [locId, msgs] of Object.entries(updatedData.interactionHistories)) {
            const targetMsgIdx = msgs.findIndex(m => m.id === targetMsg.id);
            if (targetMsgIdx !== -1) {
                const cleanedMsg = { ...msgs[targetMsgIdx] } as ChatMessage | ToolMessage | WhisperMessage;
                if (keptTimeTravelActions.length > 0) {
                    cleanedMsg.pendingToolActions = keptTimeTravelActions;
                } else {
                    delete cleanedMsg.pendingToolActions;
                }
                updatedData.interactionHistories[locId] = [...msgs];
                updatedData.interactionHistories[locId][targetMsgIdx] = cleanedMsg;
                changed = true;
                break;
            }
        }
    }
    if (!changed) return data;
    return { ...updatedData, lastUpdatedTimestamp: sequenceTime };
}

export interface FutureTimeTravelPendingDescriptor {
    traveler: Character;
    travelerTimelineId: number | undefined;
    departureMessageId: string;
    departureTimestamp: number;
    locationId: string;
    turns: number;
    transportId?: string;
    transportName?: string;
    passengers: { character: Character; timelineId: number | undefined; departureMessageId: string }[];
    quietLeave: boolean;
    quietEnter: boolean;
}

export interface TimeTravelActionOutcome {
    interactionData: InteractionData;
    branchedToNewSession: boolean;
    futureTimeTravelRequests: FutureTimeTravelPendingDescriptor[];
}

/**
 * Processes pending `past_time_travel` (branch & rewind) and `future_time_travel` (departure phase)
 * actions after saving the pre-jump state.
 */
export async function processTimeTravelPendingActions(
    data: InteractionData,
    options?: {
        onToast?: (msg: string, type: 'success' | 'error' | 'info') => void;
        signal?: AbortSignal;
    }
): Promise<TimeTravelActionOutcome> {
    if (options?.signal?.aborted) {
        return { interactionData: data, branchedToNewSession: false, futureTimeTravelRequests: [] };
    }
    const history = getGlobalMessageHistory(data);
    const messagesWithTimeTravel = history.filter(m =>
        m.pendingToolActions?.some(a => a.type === 'past_time_travel' || a.type === 'future_time_travel')
    );
    if (messagesWithTimeTravel.length === 0) {
        return { interactionData: data, branchedToNewSession: false, futureTimeTravelRequests: [] };
    }
    const allCharacters = useRuntimeStore.getState().allCharacters;
    let workingData: InteractionData = {
        ...data,
        interactionHistories: { ...data.interactionHistories },
        locationHistories: cloneLocationHistories(data.locationHistories),
        transportHistories: cloneTransportHistories(data.transportHistories),
        fileHistories: cloneFileHistories(data.fileHistories),
    };
    let branchedToNewSession = false;
    const futureTimeTravelRequests: FutureTimeTravelPendingDescriptor[] = [];

    for (const triggerMsg of messagesWithTimeTravel) {
        if (options?.signal?.aborted) break;
        const actions = triggerMsg.pendingToolActions || [];
        const remainingActions = actions.filter(
            a => a.type !== 'past_time_travel' && a.type !== 'future_time_travel'
        );
        for (const [locId, msgs] of Object.entries(workingData.interactionHistories)) {
            const idx = msgs.findIndex(m => m.id === triggerMsg.id);
            if (idx !== -1) {
                const copy = { ...msgs[idx] };
                if (remainingActions.length > 0) {
                    copy.pendingToolActions = remainingActions;
                } else {
                    delete copy.pendingToolActions;
                }
                workingData.interactionHistories[locId] = [...msgs];
                workingData.interactionHistories[locId][idx] = copy;
                break;
            }
        }
        for (const action of actions) {
            if (options?.signal?.aborted) break;
            if (action.type === 'past_time_travel') {
                const targetMessageId = action.payload.targetMessageId;
                const targetInfo = getMessageByIdFromInteractionData(workingData, targetMessageId);
                if (!targetInfo) continue;
                const isQuietLeave = action.payload.quietLeave === 'true';
                const isQuietEnter = action.payload.quietEnter === 'true';
                const transportId = action.payload.transportId;
                const passengerIds = (action.payload.passengerIds || '')
                    .split(',')
                    .map(s => s.trim())
                    .filter(Boolean);
                const traveler = triggerMsg.character;
                const preJumpTravelerTimelineId = normalizeTimelineId(triggerMsg.timelineId);
                const nextTravelerTimelineId = (preJumpTravelerTimelineId ?? 0) + 1;
                const passengerSnapshots = passengerIds
                    .map(rawPid => {
                        const parsed = parseCharacterTimelineKey(rawPid);
                        const pChar = workingData.participants.find(p => p.id === parsed.characterId) || allCharacters.find(c => c.id === parsed.characterId);
                        if (!pChar) return null;
                        const hasExplicitTimeline = parsed.explicitBaseTimeline || parsed.timelineId !== undefined;
                        const pLatest = hasExplicitTimeline
                            ? findLatestMessageFromInteractionData(workingData, pChar, undefined, parsed.explicitBaseTimeline ? undefined : parsed.timelineId)?.message
                            : findLatestMessageFromInteractionData(workingData, pChar)?.message;
                        const preTimelineId = hasExplicitTimeline
                            ? (parsed.explicitBaseTimeline ? undefined : parsed.timelineId)
                            : normalizeTimelineId(pLatest?.timelineId);
                        return {
                            character: pChar,
                            preJumpMessage: pLatest ?? null,
                            nextTimelineId: (preTimelineId ?? 0) + 1,
                        };
                    })
                    .filter((x): x is NonNullable<typeof x> => x !== null);
                await saveRawInteractionData(workingData);
                registerParentInteractionData(workingData);
                const branchedData = await branchMessageFromInteractionData(workingData, targetMessageId, { rewindAllLocations: true });
                const arrivalLocId = targetInfo.locationId || 'global';
                const destLocObj = (branchedData.locations || []).find(l => l.id === arrivalLocId);
                const destLocName = destLocObj?.name || arrivalLocId;
                let sequenceTime = Math.max(Date.now(), targetInfo.message.firstCreatedTimestamp + 1);
                const travelingIds = new Set<string>([traveler.id, ...passengerSnapshots.map(p => p.character.id)]);
                const locMsgsInBranch = branchedData.interactionHistories[arrivalLocId] || [];
                const hasNonTravelerMessages = locMsgsInBranch.some(
                    m => m.messageType !== 'narration' && !travelingIds.has(m.character.id)
                );
                if (transportId) {
                    const pullingTransport = (branchedData.transports || []).find(t => t.id === transportId);
                    if (pullingTransport) {
                        const attachedList = getAttachedTransports(workingData, pullingTransport);
                        for (const attached of attachedList) {
                            sequenceTime++;
                            const prevAttached = getLatestTransportMessage(workingData, attached.id);
                            const attachedMsg = buildUpdatedTransportMessage(prevAttached, {
                                locationId: arrivalLocId,
                                currentEnergy: getLiveTransportEnergy(workingData, attached),
                                isLocked: prevAttached?.isLocked ?? false,
                                physicallockIds: getTransportPhysicalLockIds(workingData, attached.id),
                                remotelockIds: getTransportRemoteLockIds(workingData, attached.id),
                                timelineId: nextTravelerTimelineId,
                                firstCreatedTimestamp: sequenceTime,
                                lastUpdatedTimestamp: sequenceTime,
                            });
                            appendTransportMessageToData(branchedData, attached.id, attachedMsg);
                        }
                        sequenceTime++;
                        const prevPulling = getLatestTransportMessage(workingData, pullingTransport.id);
                        const pullingMsg = buildUpdatedTransportMessage(prevPulling, {
                            locationId: arrivalLocId,
                            currentEnergy: getLiveTransportEnergy(workingData, pullingTransport),
                            isLocked: prevPulling?.isLocked ?? false,
                            physicallockIds: getTransportPhysicalLockIds(workingData, pullingTransport.id),
                            remotelockIds: getTransportRemoteLockIds(workingData, pullingTransport.id),
                            timelineId: nextTravelerTimelineId,
                            firstCreatedTimestamp: sequenceTime,
                            lastUpdatedTimestamp: sequenceTime,
                        });
                        appendTransportMessageToData(branchedData, pullingTransport.id, pullingMsg);
                    }
                }
                sequenceTime++;
                const arrivalMsg = createMessage(traveler, {
                    ...(isQuietEnter
                        ? { messageType: 'interaction' }
                        : { text: `[Arrived from the future at "${destLocName}"]` }),
                    isPresent: true,
                    isConverged: hasNonTravelerMessages,
                    timelineId: nextTravelerTimelineId,
                    parentMessageId: triggerMsg.id,
                    previousMessage: triggerMsg,
                    timestamp: sequenceTime,
                    interactionData: branchedData,
                });
                if (!branchedData.interactionHistories[arrivalLocId]) {
                    branchedData.interactionHistories[arrivalLocId] = [];
                }
                branchedData.interactionHistories[arrivalLocId] = [
                    ...branchedData.interactionHistories[arrivalLocId],
                    arrivalMsg,
                ];
                for (const passenger of passengerSnapshots) {
                    sequenceTime++;
                    const pArrivalMsg = createMessage(passenger.character, {
                        ...(isQuietEnter
                            ? { messageType: 'interaction' }
                            : { text: `[Arrived from the future at "${destLocName}"]` }),
                        isPresent: true,
                        isConverged: hasNonTravelerMessages,
                        timelineId: passenger.nextTimelineId,
                        parentMessageId: passenger.preJumpMessage?.id ?? targetMessageId,
                        previousMessage: passenger.preJumpMessage,
                        timestamp: sequenceTime,
                        interactionData: branchedData,
                    });
                    branchedData.interactionHistories[arrivalLocId] = [
                        ...branchedData.interactionHistories[arrivalLocId],
                        pArrivalMsg,
                    ];
                }
                branchedData.numberOfMessages = Object.values(branchedData.interactionHistories).reduce(
                    (sum, msgs) => sum + msgs.length,
                    0,
                );
                branchedData.lastUpdatedTimestamp = sequenceTime;
                await saveRawInteractionData(branchedData);
                const entitiesState = useRuntimeStore.getState();
                await entitiesState.saveEntity('interactionData', branchedData as unknown as Entity).catch((error) => console.warn('[ToolExecutor] Failed to save the branched chat for time travel:', error));
                try {
                    const freshShells = await loadAllRawInteractionDataShells();
                    const sortedShells = [...freshShells].sort(
                        (a, b) => (b.lastUpdatedTimestamp ?? 0) - (a.lastUpdatedTimestamp ?? 0)
                    );
                    entitiesState.syncEntitiesStore({ allRawInteractionDataShells: sortedShells });
                } catch (e) {
                    console.warn('Failed to refresh interaction data shells after past time travel:', e);
                }
                workingData = branchedData;
                branchedToNewSession = true;
                if (!isQuietLeave && !isQuietEnter) {
                    options?.onToast?.(`⏪ ${traveler.name} traveled back in time to "${destLocName}".`, 'info');
                }
            } else if (action.type === 'future_time_travel') {
                const turns = Math.max(1, Number.parseInt(action.payload.turns || '1', 10) || 1);
                const isQuietLeave = action.payload.quietLeave === 'true';
                const isQuietEnter = action.payload.quietEnter === 'true';
                const transportId = action.payload.transportId;
                const transportName = action.payload.transportName;
                const passengerIds = (action.payload.passengerIds || '')
                    .split(',')
                    .map(s => s.trim())
                    .filter(Boolean);
                const traveler = triggerMsg.character;
                const travelerTimelineId = normalizeTimelineId(triggerMsg.timelineId);
                const currentLocId = getCurrentLocation(workingData, traveler, travelerTimelineId)?.id || 'global';
                let sequenceTime = Date.now();
                const departMsg = createMessage(traveler, {
                    messageType: 'interaction',
                    isPresent: false,
                    timelineId: travelerTimelineId,
                    parentMessageId: triggerMsg.id,
                    previousMessage: triggerMsg,
                    timestamp: sequenceTime,
                    interactionData: workingData,
                });
                if (!workingData.interactionHistories[currentLocId]) {
                    workingData.interactionHistories[currentLocId] = [];
                }
                workingData.interactionHistories[currentLocId] = [
                    ...workingData.interactionHistories[currentLocId],
                    departMsg,
                ];
                const passengerDescriptors: FutureTimeTravelPendingDescriptor['passengers'] = [];
                for (const rawPid of passengerIds) {
                    const parsed = parseCharacterTimelineKey(rawPid);
                    const pChar = workingData.participants.find(p => p.id === parsed.characterId) || allCharacters.find(c => c.id === parsed.characterId);
                    if (!pChar) continue;
                    const hasExplicitTimeline = parsed.explicitBaseTimeline || parsed.timelineId !== undefined;
                    const pLatest = hasExplicitTimeline
                        ? findLatestMessageFromInteractionData(workingData, pChar, undefined, parsed.explicitBaseTimeline ? undefined : parsed.timelineId)?.message
                        : findLatestMessageFromInteractionData(workingData, pChar)?.message;
                    const pTimelineId = hasExplicitTimeline
                        ? (parsed.explicitBaseTimeline ? undefined : parsed.timelineId)
                        : normalizeTimelineId(pLatest?.timelineId);
                    sequenceTime++;
                    const pDepartMsg = createMessage(pChar, {
                        messageType: 'interaction',
                        isPresent: false,
                        timelineId: pTimelineId,
                        parentMessageId: pLatest?.id ?? triggerMsg.id,
                        previousMessage: pLatest ?? null,
                        timestamp: sequenceTime,
                        interactionData: workingData,
                    });
                    workingData.interactionHistories[currentLocId] = [
                        ...workingData.interactionHistories[currentLocId],
                        pDepartMsg,
                    ];
                    passengerDescriptors.push({
                        character: pChar,
                        timelineId: pTimelineId,
                        departureMessageId: pDepartMsg.id,
                    });
                }
                workingData.numberOfMessages = Object.values(workingData.interactionHistories).reduce(
                    (sum, msgs) => sum + msgs.length,
                    0,
                );
                workingData.lastUpdatedTimestamp = sequenceTime;
                futureTimeTravelRequests.push({
                    traveler,
                    travelerTimelineId,
                    departureMessageId: departMsg.id,
                    departureTimestamp: departMsg.firstCreatedTimestamp,
                    locationId: currentLocId,
                    turns,
                    transportId,
                    transportName,
                    passengers: passengerDescriptors,
                    quietLeave: isQuietLeave,
                    quietEnter: isQuietEnter,
                });
                // Saved along with the departure, in case the app closes before the traveller lands.
                workingData.pendingFutureArrivals = [
                    ...(workingData.pendingFutureArrivals ?? []),
                    {
                        departureMessageId: departMsg.id,
                        passengerDepartureMessageIds: passengerDescriptors.map(p => p.departureMessageId),
                        transportId,
                        quietLeave: isQuietLeave,
                        quietEnter: isQuietEnter,
                    },
                ];
            }
        }
    }

    return {
        interactionData: workingData,
        branchedToNewSession,
        futureTimeTravelRequests,
    };
}

/**
 * Completes a `future_time_travel` jump after the intervening turns have been simulated.
 * Sets `isConverged = true` if and only if a character who did not time travel spoke/acted
 * in that location between the start of the time travel and the end of the time travel.
 */
export function completeFutureTimeTravelArrival(
    data: InteractionData,
    descriptor: FutureTimeTravelPendingDescriptor,
    options?: { onToast?: (msg: string, type: 'success' | 'error' | 'info') => void }
): InteractionData {
    const updatedData: InteractionData = {
        ...data,
        interactionHistories: { ...data.interactionHistories },
        locationHistories: cloneLocationHistories(data.locationHistories),
        transportHistories: cloneTransportHistories(data.transportHistories),
        fileHistories: cloneFileHistories(data.fileHistories),
    };
    if (data.pendingFutureArrivals) {
        updatedData.pendingFutureArrivals = data.pendingFutureArrivals.filter(
            p => p.departureMessageId !== descriptor.departureMessageId,
        );
    }
    const destLocId = descriptor.locationId || 'global';
    const destLocObj = (updatedData.locations || []).find(l => l.id === destLocId);
    const destLocName = destLocObj?.name || destLocId;
    const travelingKeys = new Set<string>([
        getCharacterTimelineKey(descriptor.traveler.id, descriptor.travelerTimelineId),
        ...descriptor.passengers.map(p => getCharacterTimelineKey(p.character.id, p.timelineId)),
    ]);
    const locHistory = updatedData.interactionHistories[destLocId] || [];
    const didNonTravelerSpeakInInterim = locHistory.some(
        m =>
            m.firstCreatedTimestamp > descriptor.departureTimestamp &&
            m.messageType !== 'narration' &&
            !travelingKeys.has(getCharacterTimelineKey(m.character.id, m.timelineId))
    );
    let sequenceTime = Date.now();
    const nextTravelerTimelineId = (descriptor.travelerTimelineId ?? 0) + 1;

    if (descriptor.transportId) {
        const pullingTransport = (updatedData.transports || []).find(t => t.id === descriptor.transportId);
        if (pullingTransport) {
            const attachedList = getAttachedTransports(updatedData, pullingTransport);
            for (const attached of attachedList) {
                sequenceTime++;
                const prevAttached = getLatestTransportMessage(updatedData, attached.id);
                const attachedMsg = buildUpdatedTransportMessage(prevAttached, {
                    locationId: destLocId,
                    currentEnergy: prevAttached?.currentEnergy ?? attached.maximumEnergy,
                    isLocked: prevAttached?.isLocked ?? false,
                    physicallockIds: getTransportPhysicalLockIds(updatedData, attached.id),
                    remotelockIds: getTransportRemoteLockIds(updatedData, attached.id),
                    timelineId: nextTravelerTimelineId,
                    firstCreatedTimestamp: sequenceTime,
                    lastUpdatedTimestamp: sequenceTime,
                });
                appendTransportMessageToData(updatedData, attached.id, attachedMsg);
            }
            sequenceTime++;
            const prevPulling = getLatestTransportMessage(updatedData, pullingTransport.id);
            const pullingMsg = buildUpdatedTransportMessage(prevPulling, {
                locationId: destLocId,
                currentEnergy: prevPulling?.currentEnergy ?? pullingTransport.maximumEnergy,
                isLocked: prevPulling?.isLocked ?? false,
                physicallockIds: getTransportPhysicalLockIds(updatedData, pullingTransport.id),
                remotelockIds: getTransportRemoteLockIds(updatedData, pullingTransport.id),
                timelineId: nextTravelerTimelineId,
                firstCreatedTimestamp: sequenceTime,
                lastUpdatedTimestamp: sequenceTime,
            });
            appendTransportMessageToData(updatedData, pullingTransport.id, pullingMsg);
        }
    }

    sequenceTime++;
    const departureMsg = getMessageByIdFromInteractionData(updatedData, descriptor.departureMessageId)?.message ?? null;
    const arrivalMsg = createMessage(descriptor.traveler, {
        ...(descriptor.quietEnter
            ? { messageType: 'interaction' }
            : { text: `[Arrived from the past at "${destLocName}"]` }),
        isPresent: true,
        isConverged: didNonTravelerSpeakInInterim,
        timelineId: nextTravelerTimelineId,
        parentMessageId: descriptor.departureMessageId,
        previousMessage: departureMsg,
        timestamp: sequenceTime,
        interactionData: updatedData,
    });
    if (!updatedData.interactionHistories[destLocId]) {
        updatedData.interactionHistories[destLocId] = [];
    }
    updatedData.interactionHistories[destLocId] = [
        ...updatedData.interactionHistories[destLocId],
        arrivalMsg,
    ];

    for (const passenger of descriptor.passengers) {
        sequenceTime++;
        const pDepartMsg = getMessageByIdFromInteractionData(updatedData, passenger.departureMessageId)?.message ?? null;
        const pArrivalMsg = createMessage(passenger.character, {
            ...(descriptor.quietEnter
                ? { messageType: 'interaction' }
                : { text: `[Arrived from the past at "${destLocName}"]` }),
            isPresent: true,
            isConverged: didNonTravelerSpeakInInterim,
            timelineId: (passenger.timelineId ?? 0) + 1,
            parentMessageId: passenger.departureMessageId,
            previousMessage: pDepartMsg,
            timestamp: sequenceTime,
            interactionData: updatedData,
        });
        updatedData.interactionHistories[destLocId] = [
            ...updatedData.interactionHistories[destLocId],
            pArrivalMsg,
        ];
    }

    updatedData.numberOfMessages = Object.values(updatedData.interactionHistories).reduce(
        (sum, msgs) => sum + msgs.length,
        0,
    );
    updatedData.lastUpdatedTimestamp = sequenceTime;
    if (!descriptor.quietLeave && !descriptor.quietEnter) {
        options?.onToast?.(`⏩ ${descriptor.traveler.name} arrived in the future at "${destLocName}".`, 'info');
    }
    return updatedData;
}

/**
 * Lands travellers whose jump never finished, such as when the app was closed on the way.
 * `isStillTravelling` says which jumps are being played right now and must be left alone.
 */
export function landStrandedTravellers(
    data: InteractionData,
    isStillTravelling: (departureMessageId: string) => boolean,
    options?: { onToast?: (msg: string, type: 'success' | 'error' | 'info') => void }
): InteractionData {
    let result = data;
    for (const pending of data.pendingFutureArrivals ?? []) {
        if (isStillTravelling(pending.departureMessageId)) continue;
        // If the departure can't be found, it was deleted, so there is nobody to land.
        const departure = getMessageByIdFromInteractionData(result, pending.departureMessageId);
        if (!departure) continue;
        const message = departure.message;
        const travelerTimelineId = normalizeTimelineId(message.timelineId);

        // An older copy of the chat may have been saved over a newer one, so check first.
        const hasArrived = Object.values(result.interactionHistories).some(messages => messages.some(m =>
            m.parentMessageId === message.id
            && m.character.id === message.character.id
            && normalizeTimelineId(m.timelineId) === (travelerTimelineId ?? 0) + 1,
        ));
        if (hasArrived) {
            result = { ...result, pendingFutureArrivals: result.pendingFutureArrivals?.filter(p => p !== pending) };
            continue;
        }

        result = completeFutureTimeTravelArrival(result, {
            traveler: message.character,
            travelerTimelineId,
            departureMessageId: message.id,
            departureTimestamp: message.firstCreatedTimestamp,
            locationId: departure.locationId,
            turns: 0,
            transportId: pending.transportId,
            passengers: pending.passengerDepartureMessageIds.flatMap(id => {
                const left = getMessageByIdFromInteractionData(result, id)?.message;
                return left ? [{ character: left.character, timelineId: normalizeTimelineId(left.timelineId), departureMessageId: id }] : [];
            }),
            quietLeave: pending.quietLeave,
            quietEnter: pending.quietEnter,
        }, options);
    }
    return result;
}