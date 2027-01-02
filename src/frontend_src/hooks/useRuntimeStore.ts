// src/frontend_src/hooks/useRuntimeStore.ts

import { create } from 'zustand';
import type {
    Account,
    ApplicationProgrammingInterfaceKeyContainer,
    AudioTrack,
    Character,
    Context,
    DecisionModel,
    DecisionModelStrategy,
    Entity,
    EntityFolder,
    Event,
    Extension,
    HistoryMessage,
    ImageGenerationModel,
    ImageGenerationModelStrategy,
    InteractionData,
    InterjectableActions,
    LanguageModel,
    LanguageModelStrategy,
    Location,
    Memory,
    ModelUsageData,
    MultiplayerData,
    Profile,
    PromptBlock,
    RawInteractionData,
    RetrievalConfiguration,
    SessionData,
    SpeechToTextModel,
    SpeechToTextModelStrategy,
    StopPattern,
    Summarizer,
    TextToSpeechModel,
    TextToSpeechModelStrategy,
    TokenSampler,
    ToolPermissionInformation,
    ToolPermissions,
    Transport,
    VideoGenerationModel,
    VideoGenerationModelStrategy,
    World,
    entityType,
    tool,
    viewMode,
} from '../types';
import type { modalName, ModalController } from './useAppModals';
import type { EntityModalController } from './useEntityModals';
import {
    loadAllCharacterShells,
    loadCharacterShell,
    loadRawCharacter,
    saveRawCharacter,
    deleteRawCharacter,
    loadAllRawContexts,
    saveRawContext,
    deleteRawContext,
    loadAllRawLocations,
    saveRawLocation,
    deleteRawLocation,
    loadAllRawAudioTracks,
    saveRawAudioTrack,
    deleteRawAudioTrack,
    loadAllRawTransports,
    saveRawTransport,
    deleteRawTransport,
    loadAllRawEvents,
    saveRawEvent,
    deleteRawEvent,
    loadAllRawWorlds,
    saveRawWorld,
    deleteRawWorld,
    loadAllRawModels,
    saveRawLanguageModel,
    deleteRawModel,
    loadAllRawTextToSpeechModels,
    saveRawTextToSpeechModel,
    deleteRawTextToSpeechModel,
    loadAllRawSpeechToTextModels,
    saveRawSpeechToTextModel,
    deleteRawSpeechToTextModel,
    loadAllRawImageGenerationModels,
    saveRawImageGenerationModel,
    deleteRawImageGenerationModel,
    loadAllRawVideoGenerationModels,
    saveRawVideoGenerationModel,
    deleteRawVideoGenerationModel,
    loadAllRawDecisionModels,
    saveRawDecisionModel,
    deleteRawDecisionModel,
    loadAllRawPromptBlocks,
    saveRawPromptBlock,
    deleteRawPromptBlock,
    loadAllRawTokenSamplers,
    saveRawTokenSampler,
    deleteRawTokenSampler,
    loadAllRawStopPatterns,
    saveRawStopPattern,
    deleteRawStopPattern,
    loadAllRawSummarizers,
    saveRawSummarizer,
    deleteRawSummarizer,
    loadAllRawRetrievalConfigurations,
    saveRawRetrievalConfiguration,
    deleteRawRetrievalConfiguration,
    loadAllRawApplicationProgrammingInterfaceKeyContainers,
    saveRawApplicationProgrammingInterfaceKeyContainer,
    deleteRawApplicationProgrammingInterfaceKeyContainer,
    loadAllRawProfiles,
    saveRawProfile,
    deleteRawProfile,
    loadAllRawLanguageModelStrategies,
    saveRawLanguageModelStrategy,
    deleteRawLanguageModelStrategy,
    loadAllRawTextToSpeechModelStrategies,
    saveRawTextToSpeechModelStrategy,
    deleteRawTextToSpeechModelStrategy,
    loadAllRawSpeechToTextModelStrategies,
    saveRawSpeechToTextModelStrategy,
    deleteRawSpeechToTextModelStrategy,
    loadAllRawImageGenerationModelStrategies,
    saveRawImageGenerationModelStrategy,
    deleteRawImageGenerationModelStrategy,
    loadAllRawVideoGenerationModelStrategies,
    saveRawVideoGenerationModelStrategy,
    deleteRawVideoGenerationModelStrategy,
    loadAllRawDecisionModelStrategies,
    saveRawDecisionModelStrategy,
    deleteRawDecisionModelStrategy,
    loadAllRawAccounts,
    saveRawAccount,
    deleteRawAccount,
    loadAllRawMultiplayerData,
    saveRawMultiplayerData,
    deleteRawMultiplayerData,
    loadAllRawEntityFolders,
    saveRawEntityFolder,
    deleteRawEntityFolder,
    loadAllRawMemories,
    saveRawMemory,
    deleteRawMemory,
    loadAllRawInteractionDataShells,
    loadRawInteractionData,
    saveRawInteractionData,
    deleteRawInteractionData,
    loadRawSessionData,
    saveRawSessionData,
    loadInterjectableActions,
    saveInterjectableActions,
    loadRawToolPermissions,
    saveRawToolPermissions,
    loadRawModelUsageData,
    saveRawModelUsageData,
} from '../storages/serverStorage';
import { cloneChatUpToMessage } from '../utilities/messageLogic';
import { branchMessageFromInteractionData, deleteMessageInInteractionData } from '../utilities/interactionDataLogic';
import type { EntitySummary } from '../types';
import type { PendingToolPermissionRequest } from './useChatSession';

// =============================================================================
// INVERSION-OF-CONTROL SERVICE HOOKS (BREAKS STORE <-> SERVICE CYCLES)
// =============================================================================

export interface RuntimeServiceHooks {
    onBeforeSessionSwitch?: () => void;
    onRunningLanguageModelsChange?: (models: RunningModelStatusMap) => void;
    onPrimeMarkovSession?: (chat: InteractionData | null) => void;
    onClearMarkovSession?: (sessionId: string) => void;
}

let serviceHooks: RuntimeServiceHooks = {};

// =============================================================================
// EXPORTED TYPES & INTERFACES
// =============================================================================

export interface RuntimeAssetCatalog {
    characters: Character[];
    contexts: Context[];
    locations: Location[];
    audioTracks: AudioTrack[];
    transports: Transport[];
    events: Event[];
    worlds: World[];
    languageModels: LanguageModel[];
    textToSpeechModels: TextToSpeechModel[];
    speechToTextModels: SpeechToTextModel[];
    imageGenerationModels: ImageGenerationModel[];
    videoGenerationModels: VideoGenerationModel[];
    decisionModels: DecisionModel[];
    promptBlocks: PromptBlock[];
    tokenSamplers: TokenSampler[];
    stopPatterns: StopPattern[];
    summarizers: Summarizer[];
    retrievalConfigurations: RetrievalConfiguration[];
    apiKeyContainers: ApplicationProgrammingInterfaceKeyContainer[];
    profiles: Profile[];
    languageModelStrategies: LanguageModelStrategy[];
    textToSpeechModelStrategies: TextToSpeechModelStrategy[];
    speechToTextModelStrategies: SpeechToTextModelStrategy[];
    imageGenerationModelStrategies: ImageGenerationModelStrategy[];
    videoGenerationModelStrategies: VideoGenerationModelStrategy[];
    decisionModelStrategies: DecisionModelStrategy[];
    accounts: Account[];
    multiplayerData: MultiplayerData[];
    entityFolders: EntityFolder[];
    extensions: Extension[];
    memories: Memory[];
}

export type RuntimeAssetCollection = keyof RuntimeAssetCatalog;
export type RuntimeAsset<K extends RuntimeAssetCollection> = RuntimeAssetCatalog[K][number];
export type AssetEntityType = Exclude<entityType, 'interactionData'>;

export type ModelRuntimeKind =
    | 'language'
    | 'textToSpeech'
    | 'speechToText'
    | 'imageGeneration'
    | 'videoGeneration'
    | 'decision';

export interface ModelRuntimeStatus {
    isRunning: boolean;
    isIdle?: boolean;
    isLoading?: boolean;
    port?: number;
    status?: string;
    error?: string;
}

export type RunningModelStatusMap = Record<string, ModelRuntimeStatus>;
export type RunningModelStateMap = RunningModelStatusMap;

export type ModelRuntimeStatuses = Record<
    ModelRuntimeKind,
    Record<string, ModelRuntimeStatus>
>;

export interface EntityModalsOrchestrator {
    activeModal: {
        entityType: entityType;
        selectedItem: Entity | null;
        isReadOnly: boolean;
        onSaveRedirect?: (item: Entity) => void;
    } | null;
    onOpenModal: <T extends Entity>(
        entityType: entityType,
        selectedItem?: T,
        isReadOnly?: boolean,
        onSaveRedirect?: (item: T) => void,
    ) => void;
    onCloseModal: () => void;
    onSave: (item: Entity, entityTypeOverride?: entityType) => Promise<void>;
    onDelete: (identifier: string, entityTypeOverride?: entityType, silent?: boolean) => Promise<void>;
    getModalProperties: <T extends Entity = Entity>(entityType: entityType) => EntityModalController<T>;
}

export const ENTITY_TYPE_TO_COLLECTION: Record<AssetEntityType, RuntimeAssetCollection> = {
    character: 'characters',
    context: 'contexts',
    location: 'locations',
    audioTrack: 'audioTracks',
    transport: 'transports',
    event: 'events',
    world: 'worlds',
    languageModel: 'languageModels',
    textToSpeechModel: 'textToSpeechModels',
    speechToTextModel: 'speechToTextModels',
    imageGenerationModel: 'imageGenerationModels',
    videoGenerationModel: 'videoGenerationModels',
    decisionModel: 'decisionModels',
    promptBlock: 'promptBlocks',
    tokenSampler: 'tokenSamplers',
    stopPattern: 'stopPatterns',
    summarizer: 'summarizers',
    retrievalConfiguration: 'retrievalConfigurations',
    applicationProgrammingInterfaceKeyContainer: 'apiKeyContainers',
    profile: 'profiles',
    languageModelStrategy: 'languageModelStrategies',
    textToSpeechModelStrategy: 'textToSpeechModelStrategies',
    speechToTextModelStrategy: 'speechToTextModelStrategies',
    imageGenerationModelStrategy: 'imageGenerationModelStrategies',
    videoGenerationModelStrategy: 'videoGenerationModelStrategies',
    decisionModelStrategy: 'decisionModelStrategies',
    account: 'accounts',
    multiplayerData: 'multiplayerData',
    entityFolder: 'entityFolders',
};

interface LegacyCollectionProjection {
    allCharacters: Character[];
    allContexts: Context[];
    allLocations: Location[];
    allAudioTracks: AudioTrack[];
    allTransports: Transport[];
    allEvents: Event[];
    allWorlds: World[];
    allLanguageModels: LanguageModel[];
    allTextToSpeechModels: TextToSpeechModel[];
    allSpeechToTextModels: SpeechToTextModel[];
    allImageGenerationModels: ImageGenerationModel[];
    allVideoGenerationModels: VideoGenerationModel[];
    allDecisionModels: DecisionModel[];
    allPromptBlocks: PromptBlock[];
    allTokenSamplers: TokenSampler[];
    allStopPatterns: StopPattern[];
    allSummarizers: Summarizer[];
    allRetrievalConfigurations: RetrievalConfiguration[];
    allApplicationProgrammingInterfaceKeyContainers: ApplicationProgrammingInterfaceKeyContainer[];
    allProfiles: Profile[];
    allLanguageModelStrategies: LanguageModelStrategy[];
    allTextToSpeechModelStrategies: TextToSpeechModelStrategy[];
    allSpeechToTextModelStrategies: SpeechToTextModelStrategy[];
    allImageGenerationModelStrategies: ImageGenerationModelStrategy[];
    allVideoGenerationModelStrategies: VideoGenerationModelStrategy[];
    allDecisionModelStrategies: DecisionModelStrategy[];
    allAccounts: Account[];
    allMultiplayerData: MultiplayerData[];
    allEntityFolders: EntityFolder[];
    allExtensions: Extension[];
    allMemories: Memory[];
}

type PersistedSessionStateKey =
    | 'selectedCharacterId'
    | 'selectedLanguageModelId'
    | 'selectedTextToSpeechModelId'
    | 'selectedSpeechToTextModelId'
    | 'selectedImageGenerationModelId'
    | 'selectedVideoGenerationModelId'
    | 'selectedDecisionModelId'
    | 'selectedApplicationProgrammingInterfaceKeyContainerId'
    | 'selectedProfileId'
    | 'selectedLanguageModelStrategyId'
    | 'selectedTextToSpeechModelStrategyId'
    | 'selectedSpeechToTextModelStrategyId'
    | 'selectedImageGenerationModelStrategyId'
    | 'selectedVideoGenerationModelStrategyId'
    | 'selectedDecisionModelStrategyId'
    | 'currentAccountId'
    | 'activeExtensionIds'
    | 'viewMode';

const PERSISTED_SESSION_KEYS: readonly PersistedSessionStateKey[] = [
    'selectedCharacterId',
    'selectedLanguageModelId',
    'selectedTextToSpeechModelId',
    'selectedSpeechToTextModelId',
    'selectedImageGenerationModelId',
    'selectedVideoGenerationModelId',
    'selectedDecisionModelId',
    'selectedApplicationProgrammingInterfaceKeyContainerId',
    'selectedProfileId',
    'selectedLanguageModelStrategyId',
    'selectedTextToSpeechModelStrategyId',
    'selectedSpeechToTextModelStrategyId',
    'selectedImageGenerationModelStrategyId',
    'selectedVideoGenerationModelStrategyId',
    'selectedDecisionModelStrategyId',
    'currentAccountId',
    'activeExtensionIds',
    'viewMode',
] as const;

export interface RuntimeStoreState extends LegacyCollectionProjection {
    // ─── Core Runtime State ────────────────────────────────────────────────
    assets: RuntimeAssetCatalog;
    assetLoading: Partial<Record<RuntimeAssetCollection, boolean>>;
    assetErrors: Partial<Record<RuntimeAssetCollection, string>>;

    interactionData: InteractionData | null;
    interactionShells: RawInteractionData[];
    allRawInteractionDataShells: RawInteractionData[];
    session: SessionData;
    sessionLoaded: boolean;

    modelRuntime: ModelRuntimeStatuses;
    runningLanguageModels: RunningModelStatusMap;
    runningTextToSpeechModels: RunningModelStatusMap;
    runningSpeechToTextModels: RunningModelStatusMap;
    runningImageGenerationModels: RunningModelStatusMap;
    runningVideoGenerationModels: RunningModelStatusMap;
    runningDecisionModels: RunningModelStatusMap;

    modelUsageData: ModelUsageData | null;
    toolPermissions: ToolPermissions;
    actions: InterjectableActions;
    allActions: InterjectableActions;

    isLoading: boolean;
    isReady: boolean;
    loadError: string | null;

    // ─── Active Chat & Session State ───────────────────────────────────────
    localProtagonist: Character | null;
    selectedLanguageModel: LanguageModel | null;
    selectedTextToSpeechModel: TextToSpeechModel | null;
    selectedSpeechToTextModel: SpeechToTextModel | null;
    selectedImageGenerationModel: ImageGenerationModel | null;
    selectedVideoGenerationModel: VideoGenerationModel | null;
    selectedDecisionModel: DecisionModel | null;
    selectedApplicationProgrammingInterfaceKeyContainer: ApplicationProgrammingInterfaceKeyContainer | null;

    activeLanguageModelStrategy: LanguageModelStrategy | null;
    activeTextToSpeechModelStrategy: TextToSpeechModelStrategy | null;
    activeSpeechToTextModelStrategy: SpeechToTextModelStrategy | null;
    activeImageGenerationModelStrategy: ImageGenerationModelStrategy | null;
    activeVideoGenerationModelStrategy: VideoGenerationModelStrategy | null;
    activeDecisionModelStrategy: DecisionModelStrategy | null;

    selectedCharacterId: string | null;
    selectedLanguageModelId: string | null;
    selectedTextToSpeechModelId: string | null;
    selectedSpeechToTextModelId: string | null;
    selectedImageGenerationModelId: string | null;
    selectedVideoGenerationModelId: string | null;
    selectedDecisionModelId: string | null;
    selectedApplicationProgrammingInterfaceKeyContainerId: string | null;
    selectedProfileId: string | null;

    selectedLanguageModelStrategyId: string | null;
    selectedTextToSpeechModelStrategyId: string | null;
    selectedSpeechToTextModelStrategyId: string | null;
    selectedImageGenerationModelStrategyId: string | null;
    selectedVideoGenerationModelStrategyId: string | null;
    selectedDecisionModelStrategyId: string | null;

    numberOfTokens: number;
    sessionStartTimestamp: number | null;
    currentAccountId: string | null;
    multiplayerData: MultiplayerData | null;
    activeExtensionIds: string[];
    viewMode: viewMode;

    // ─── Modals, Toast & Manager Callbacks ─────────────────────────────────
    modals: Record<modalName, ModalController>;
    closeAllModals: () => void;
    entityModals: EntityModalsOrchestrator;
    addToast: (message: string, type: 'success' | 'error' | 'info') => void;

    pendingToolPermissionRequest: PendingToolPermissionRequest | null;
    resolvePendingToolPermission: (approved: boolean) => void;
    saveToolPermission: (characterId: string, toolName: tool, info: ToolPermissionInformation) => Promise<void>;
    deleteToolPermission: (characterId: string, toolName: tool) => Promise<void>;
    deleteCharacterToolPermissions: (characterId: string) => Promise<void>;

    toggleLanguageModelLoad: (identifier: string) => void;
    toggleTextToSpeechModelLoad: (identifier: string) => void;
    toggleSpeechToTextModelLoad: (identifier: string) => void;
    toggleImageGenerationModelLoad: (identifier: string) => void;
    toggleVideoGenerationModelLoad: (identifier: string) => void;
    toggleDecisionModelLoad: (identifier: string) => void;
    toggleApplicationProgrammingInterfaceKeyContainer: (identifier: string) => void;

    activateLanguageModelStrategy: (identifier: string | null) => void;
    activateTextToSpeechModelStrategy: (identifier: string | null) => void;
    activateSpeechToTextModelStrategy: (identifier: string | null) => void;
    activateImageGenerationModelStrategy: (identifier: string | null) => void;
    activateVideoGenerationModelStrategy: (identifier: string | null) => void;
    activateDecisionModelStrategy: (identifier: string | null) => void;

    // ─── Lifecycle, Persistence & Hydration Actions ────────────────────────
    initialize: (options?: { skipInteractionRestore?: boolean }) => Promise<void>;
    refreshAssets: () => Promise<void>;
    refreshAssetCollection: <K extends RuntimeAssetCollection>(collection: K) => Promise<void>;
    refreshInteractionShells: () => Promise<void>;
    refreshInteraction: () => Promise<void>;

    openInteraction: (id: string, includeMultiplayerCharacters?: boolean) => Promise<InteractionData>;
    deleteInteraction: (id: string) => Promise<void>;
    setInteractionData: (
        update:
            | InteractionData
            | null
            | ((current: InteractionData | null) => InteractionData | null),
    ) => void;
    saveInteraction: () => Promise<void>;

    saveAsset: <K extends RuntimeAssetCollection>(
        collection: K,
        asset: RuntimeAsset<K>,
    ) => Promise<void>;
    deleteAsset: (collection: RuntimeAssetCollection, id: string) => Promise<void>;
    setExtensions: (extensions: Extension[]) => void;

    saveEntity: (type: entityType, item: Entity) => Promise<void>;
    deleteEntity: (type: entityType, identifier: string, silent?: boolean) => Promise<void>;
    getEntitiesByType: (type: entityType) => EntitySummary[];
    loadFullCharacter: (identifier: string) => Promise<Character | null>;

    saveEntityFolder: (folder: EntityFolder) => Promise<boolean>;
    onSaveEntityFolder: (folder: EntityFolder) => Promise<boolean>;
    deleteEntityFolder: (identifier: string) => void;
    onDeleteEntityFolder: (identifier: string) => void;
    setAllEntityFolders: (folders: EntityFolder[]) => void;
    setSaveEntityFolder: (fn: ((folder: EntityFolder) => Promise<boolean>) | null) => void;
    deleteMemory: (identifier: string) => void;
    deleteExtension: (identifier: string) => void;

    updateSession: (patch: Partial<SessionData>) => Promise<void>;

    setModelRuntimeStatus: (
        kind: ModelRuntimeKind,
        modelId: string,
        status: ModelRuntimeStatus,
    ) => void;
    replaceModelRuntimeStatuses: (
        kind: ModelRuntimeKind,
        statuses: Record<string, ModelRuntimeStatus>,
    ) => void;

    updateRunningLanguageModels: (models: RunningModelStatusMap) => void;
    updateRunningTextToSpeechModels: (models: RunningModelStatusMap) => void;
    updateRunningSpeechToTextModels: (models: RunningModelStatusMap) => void;
    updateRunningImageGenerationModels: (models: RunningModelStatusMap) => void;
    updateRunningVideoGenerationModels: (models: RunningModelStatusMap) => void;
    updateRunningDecisionModels: (models: RunningModelStatusMap) => void;

    setModelUsageData: (data: ModelUsageData | null) => void;
    saveModelUsageData: (data: ModelUsageData) => Promise<void>;
    setToolPermissions: (permissions: ToolPermissions) => void;
    refreshToolPermissions: () => Promise<void>;
    setActions: (actions: InterjectableActions) => void;
    saveActions: (actions: InterjectableActions) => Promise<void>;

    // ─── Selection & UI Setters ────────────────────────────────────────────
    setLocalProtagonist: (character: Character | null) => void;

    setActiveLanguageModelStrategy: (strategy: LanguageModelStrategy | null) => void;
    setActiveTextToSpeechModelStrategy: (strategy: TextToSpeechModelStrategy | null) => void;
    setActiveSpeechToTextModelStrategy: (strategy: SpeechToTextModelStrategy | null) => void;
    setActiveImageGenerationModelStrategy: (strategy: ImageGenerationModelStrategy | null) => void;
    setActiveVideoGenerationModelStrategy: (strategy: VideoGenerationModelStrategy | null) => void;
    setActiveDecisionModelStrategy: (strategy: DecisionModelStrategy | null) => void;

    setSelectedLanguageModel: (model: LanguageModel | null) => void;
    setSelectedTextToSpeechModel: (model: TextToSpeechModel | null) => void;
    setSelectedSpeechToTextModel: (model: SpeechToTextModel | null) => void;
    setSelectedImageGenerationModel: (model: ImageGenerationModel | null) => void;
    setSelectedVideoGenerationModel: (model: VideoGenerationModel | null) => void;
    setSelectedDecisionModel: (model: DecisionModel | null) => void;
    setSelectedApplicationProgrammingInterfaceKeyContainer: (
        container: ApplicationProgrammingInterfaceKeyContainer | null,
    ) => void;

    setSelectedCharacterId: (id: string | null) => void;
    setSelectedLanguageModelId: (id: string | null) => void;
    setLastSelectedModelId: (id: string | null) => void;
    setSelectedTextToSpeechModelId: (id: string | null) => void;
    setSelectedSpeechToTextModelId: (id: string | null) => void;
    setSelectedImageGenerationModelId: (id: string | null) => void;
    setSelectedVideoGenerationModelId: (id: string | null) => void;
    setSelectedDecisionModelId: (id: string | null) => void;
    setSelectedApplicationProgrammingInterfaceKeyContainerId: (id: string | null) => void;
    setSelectedProfileId: (id: string | null) => void;

    setSelectedLanguageModelStrategyId: (id: string | null) => void;
    setSelectedTextToSpeechModelStrategyId: (id: string | null) => void;
    setSelectedSpeechToTextModelStrategyId: (id: string | null) => void;
    setSelectedImageGenerationModelStrategyId: (id: string | null) => void;
    setSelectedVideoGenerationModelStrategyId: (id: string | null) => void;
    setSelectedDecisionModelStrategyId: (id: string | null) => void;

    setNumberOfTokens: (count: number) => void;
    setActiveChatId: (id: string | null) => void;
    setCurrentAccountId: (id: string | null) => void;
    setActiveExtensionIds: (ids: string[]) => void;
    setViewMode: (mode: viewMode) => void;

    // ─── Message & Branching Actions ───────────────────────────────────────
    copyToClipboard: (text: string) => Promise<void>;
    deleteMessage: (id: string) => Promise<void>;
    branchChat: (messageId: string) => Promise<void>;
    cloneChat: (messageId: string) => Promise<void>;

    // ─── Transitional Sync Bridge ──────────────────────────────────────────
    syncRuntimeBridge: (partial: Partial<RuntimeStoreState>) => void;
    syncEntitiesStore: (partial: Partial<RuntimeStoreState>) => void;
}

export type EntitiesStoreState = RuntimeStoreState;

// =============================================================================
// INTERNAL CONSTANTS & PROJECTION MAPS
// =============================================================================

const noopAsync = async () => {};
const noop = () => {};

const defaultEntityModals: EntityModalsOrchestrator = {
    activeModal: null,
    onOpenModal: noop,
    onCloseModal: noop,
    onSave: noopAsync,
    onDelete: noopAsync,
    getModalProperties: () => ({
        isOpen: false,
        selectedItem: null,
        isReadOnly: false,
        onOpen: noop,
        onClose: noop,
        onSave: noopAsync,
        onDelete: noopAsync,
    }),
};

const emptyAssets: RuntimeAssetCatalog = {
    characters: [],
    contexts: [],
    locations: [],
    audioTracks: [],
    transports: [],
    events: [],
    worlds: [],
    languageModels: [],
    textToSpeechModels: [],
    speechToTextModels: [],
    imageGenerationModels: [],
    videoGenerationModels: [],
    decisionModels: [],
    promptBlocks: [],
    tokenSamplers: [],
    stopPatterns: [],
    summarizers: [],
    retrievalConfigurations: [],
    apiKeyContainers: [],
    profiles: [],
    languageModelStrategies: [],
    textToSpeechModelStrategies: [],
    speechToTextModelStrategies: [],
    imageGenerationModelStrategies: [],
    videoGenerationModelStrategies: [],
    decisionModelStrategies: [],
    accounts: [],
    multiplayerData: [],
    entityFolders: [],
    extensions: [],
    memories: [],
};

const emptyModelRuntime: ModelRuntimeStatuses = {
    language: {},
    textToSpeech: {},
    speechToText: {},
    imageGeneration: {},
    videoGeneration: {},
    decision: {},
};

const LEGACY_KEY_TO_COLLECTION: Record<keyof LegacyCollectionProjection, RuntimeAssetCollection> = {
    allCharacters: 'characters',
    allContexts: 'contexts',
    allLocations: 'locations',
    allAudioTracks: 'audioTracks',
    allTransports: 'transports',
    allEvents: 'events',
    allWorlds: 'worlds',
    allLanguageModels: 'languageModels',
    allTextToSpeechModels: 'textToSpeechModels',
    allSpeechToTextModels: 'speechToTextModels',
    allImageGenerationModels: 'imageGenerationModels',
    allVideoGenerationModels: 'videoGenerationModels',
    allDecisionModels: 'decisionModels',
    allPromptBlocks: 'promptBlocks',
    allTokenSamplers: 'tokenSamplers',
    allStopPatterns: 'stopPatterns',
    allSummarizers: 'summarizers',
    allRetrievalConfigurations: 'retrievalConfigurations',
    allApplicationProgrammingInterfaceKeyContainers: 'apiKeyContainers',
    allProfiles: 'profiles',
    allLanguageModelStrategies: 'languageModelStrategies',
    allTextToSpeechModelStrategies: 'textToSpeechModelStrategies',
    allSpeechToTextModelStrategies: 'speechToTextModelStrategies',
    allImageGenerationModelStrategies: 'imageGenerationModelStrategies',
    allVideoGenerationModelStrategies: 'videoGenerationModelStrategies',
    allDecisionModelStrategies: 'decisionModelStrategies',
    allAccounts: 'accounts',
    allMultiplayerData: 'multiplayerData',
    allEntityFolders: 'entityFolders',
    allExtensions: 'extensions',
    allMemories: 'memories',
};

const RUNTIME_KIND_TO_LEGACY_KEY: Record<
    ModelRuntimeKind,
    | 'runningLanguageModels'
    | 'runningTextToSpeechModels'
    | 'runningSpeechToTextModels'
    | 'runningImageGenerationModels'
    | 'runningVideoGenerationModels'
    | 'runningDecisionModels'
> = {
    language: 'runningLanguageModels',
    textToSpeech: 'runningTextToSpeechModels',
    speechToText: 'runningSpeechToTextModels',
    imageGeneration: 'runningImageGenerationModels',
    videoGeneration: 'runningVideoGenerationModels',
    decision: 'runningDecisionModels',
};

const LEGACY_RUNNING_KEY_TO_KIND: Record<string, ModelRuntimeKind> = {
    runningLanguageModels: 'language',
    runningTextToSpeechModels: 'textToSpeech',
    runningSpeechToTextModels: 'speechToText',
    runningImageGenerationModels: 'imageGeneration',
    runningVideoGenerationModels: 'videoGeneration',
    runningDecisionModels: 'decision',
};

const STRATEGY_COLLECTION_BINDINGS = [
    {
        collection: 'languageModelStrategies',
        selectedIdKey: 'selectedLanguageModelStrategyId',
        activeKey: 'activeLanguageModelStrategy',
    },
    {
        collection: 'textToSpeechModelStrategies',
        selectedIdKey: 'selectedTextToSpeechModelStrategyId',
        activeKey: 'activeTextToSpeechModelStrategy',
    },
    {
        collection: 'speechToTextModelStrategies',
        selectedIdKey: 'selectedSpeechToTextModelStrategyId',
        activeKey: 'activeSpeechToTextModelStrategy',
    },
    {
        collection: 'imageGenerationModelStrategies',
        selectedIdKey: 'selectedImageGenerationModelStrategyId',
        activeKey: 'activeImageGenerationModelStrategy',
    },
    {
        collection: 'videoGenerationModelStrategies',
        selectedIdKey: 'selectedVideoGenerationModelStrategyId',
        activeKey: 'activeVideoGenerationModelStrategy',
    },
    {
        collection: 'decisionModelStrategies',
        selectedIdKey: 'selectedDecisionModelStrategyId',
        activeKey: 'activeDecisionModelStrategy',
    },
] as const;

function reconcileActiveStrategySlice(
    state: RuntimeStoreState,
    nextAssets: RuntimeAssetCatalog,
): { statePatch: Partial<RuntimeStoreState>; sessionPatch: Partial<SessionData> } {
    const statePatch: Partial<RuntimeStoreState> = {};
    const sessionPatch: Partial<SessionData> = {};

    for (const { collection, selectedIdKey, activeKey } of STRATEGY_COLLECTION_BINDINGS) {
        const selectedId = state[selectedIdKey];
        const currentActive = state[activeKey] as { id: string } | null;
        const list = nextAssets[collection] as Array<{ id: string }>;

        if (selectedId) {
            const fresh = list.find((item) => item.id === selectedId) ?? null;
            if (fresh) {
                if (!Object.is(currentActive, fresh)) {
                    (statePatch as Record<string, unknown>)[activeKey] = fresh;
                }
            } else {
                (statePatch as Record<string, unknown>)[selectedIdKey] = null;
                (sessionPatch as Record<string, unknown>)[selectedIdKey] = null;
                if (currentActive !== null) {
                    (statePatch as Record<string, unknown>)[activeKey] = null;
                }
            }
        } else if (currentActive) {
            const fresh = list.find((item) => item.id === currentActive.id) ?? null;
            if (fresh) {
                if (!Object.is(currentActive, fresh)) {
                    (statePatch as Record<string, unknown>)[activeKey] = fresh;
                }
            } else {
                (statePatch as Record<string, unknown>)[activeKey] = null;
            }
        }
    }

    return { statePatch, sessionPatch };
}

function projectLegacyCollections(assets: RuntimeAssetCatalog): LegacyCollectionProjection {
    return {
        allCharacters: assets.characters,
        allContexts: assets.contexts,
        allLocations: assets.locations,
        allAudioTracks: assets.audioTracks,
        allTransports: assets.transports,
        allEvents: assets.events,
        allWorlds: assets.worlds,
        allLanguageModels: assets.languageModels,
        allTextToSpeechModels: assets.textToSpeechModels,
        allSpeechToTextModels: assets.speechToTextModels,
        allImageGenerationModels: assets.imageGenerationModels,
        allVideoGenerationModels: assets.videoGenerationModels,
        allDecisionModels: assets.decisionModels,
        allPromptBlocks: assets.promptBlocks,
        allTokenSamplers: assets.tokenSamplers,
        allStopPatterns: assets.stopPatterns,
        allSummarizers: assets.summarizers,
        allRetrievalConfigurations: assets.retrievalConfigurations,
        allApplicationProgrammingInterfaceKeyContainers: assets.apiKeyContainers,
        allProfiles: assets.profiles,
        allLanguageModelStrategies: assets.languageModelStrategies,
        allTextToSpeechModelStrategies: assets.textToSpeechModelStrategies,
        allSpeechToTextModelStrategies: assets.speechToTextModelStrategies,
        allImageGenerationModelStrategies: assets.imageGenerationModelStrategies,
        allVideoGenerationModelStrategies: assets.videoGenerationModelStrategies,
        allDecisionModelStrategies: assets.decisionModelStrategies,
        allAccounts: assets.accounts,
        allMultiplayerData: assets.multiplayerData,
        allEntityFolders: assets.entityFolders,
        allExtensions: assets.extensions,
        allMemories: assets.memories,
    };
}

function projectSessionFields(session: SessionData): Partial<RuntimeStoreState> {
    const updates: Partial<RuntimeStoreState> = {};
    for (const key of PERSISTED_SESSION_KEYS) {
        if (session[key] !== undefined) {
            (updates as Record<string, unknown>)[key] = session[key];
        }
    }
    return updates;
}

function sortShellsByTimestamp(shells: RawInteractionData[]): RawInteractionData[] {
    return [...shells].sort(
        (a, b) => (b.lastUpdatedTimestamp ?? 0) - (a.lastUpdatedTimestamp ?? 0),
    );
}

function upsertAsset<K extends RuntimeAssetCollection>(
    assets: RuntimeAssetCatalog,
    collection: K,
    asset: RuntimeAsset<K>,
): RuntimeAssetCatalog {
    const current = assets[collection] as Array<{ id: string }>;
    const index = current.findIndex((item) => item.id === asset.id);
    const next = [...current];

    if (index === -1) {
        next.push(asset);
    } else {
        next[index] = asset;
    }

    return {
        ...assets,
        [collection]: next,
    } as RuntimeAssetCatalog;
}

function removeAsset(
    assets: RuntimeAssetCatalog,
    collection: RuntimeAssetCollection,
    id: string,
): RuntimeAssetCatalog {
    const current = assets[collection] as Array<{ id: string }>;
    return {
        ...assets,
        [collection]: current.filter((item) => item.id !== id),
    } as RuntimeAssetCatalog;
}

// =============================================================================
// STORAGE I/O DISPATCHERS
// =============================================================================

async function loadCollectionFromStorage<K extends RuntimeAssetCollection>(
    collection: K,
    currentExtensions: Extension[],
): Promise<RuntimeAssetCatalog[K]> {
    switch (collection) {
        case 'characters':
            return (await loadAllCharacterShells()) as RuntimeAssetCatalog[K];
        case 'contexts':
            return (await loadAllRawContexts()) as RuntimeAssetCatalog[K];
        case 'locations':
            return (await loadAllRawLocations()) as RuntimeAssetCatalog[K];
        case 'audioTracks':
            return (await loadAllRawAudioTracks()) as RuntimeAssetCatalog[K];
        case 'transports':
            return (await loadAllRawTransports()) as RuntimeAssetCatalog[K];
        case 'events':
            return (await loadAllRawEvents()) as RuntimeAssetCatalog[K];
        case 'worlds':
            return (await loadAllRawWorlds()) as RuntimeAssetCatalog[K];
        case 'languageModels':
            return (await loadAllRawModels()) as RuntimeAssetCatalog[K];
        case 'textToSpeechModels':
            return (await loadAllRawTextToSpeechModels()) as RuntimeAssetCatalog[K];
        case 'speechToTextModels':
            return (await loadAllRawSpeechToTextModels()) as RuntimeAssetCatalog[K];
        case 'imageGenerationModels':
            return (await loadAllRawImageGenerationModels()) as RuntimeAssetCatalog[K];
        case 'videoGenerationModels':
            return (await loadAllRawVideoGenerationModels()) as RuntimeAssetCatalog[K];
        case 'decisionModels':
            return (await loadAllRawDecisionModels()) as RuntimeAssetCatalog[K];
        case 'promptBlocks':
            return (await loadAllRawPromptBlocks()) as RuntimeAssetCatalog[K];
        case 'tokenSamplers':
            return (await loadAllRawTokenSamplers()) as RuntimeAssetCatalog[K];
        case 'stopPatterns':
            return (await loadAllRawStopPatterns()) as RuntimeAssetCatalog[K];
        case 'summarizers':
            return (await loadAllRawSummarizers()) as RuntimeAssetCatalog[K];
        case 'retrievalConfigurations':
            return (await loadAllRawRetrievalConfigurations()) as RuntimeAssetCatalog[K];
        case 'apiKeyContainers':
            return (await loadAllRawApplicationProgrammingInterfaceKeyContainers()) as RuntimeAssetCatalog[K];
        case 'profiles':
            return (await loadAllRawProfiles()) as RuntimeAssetCatalog[K];
        case 'languageModelStrategies':
            return (await loadAllRawLanguageModelStrategies()) as RuntimeAssetCatalog[K];
        case 'textToSpeechModelStrategies':
            return (await loadAllRawTextToSpeechModelStrategies()) as RuntimeAssetCatalog[K];
        case 'speechToTextModelStrategies':
            return (await loadAllRawSpeechToTextModelStrategies()) as RuntimeAssetCatalog[K];
        case 'imageGenerationModelStrategies':
            return (await loadAllRawImageGenerationModelStrategies()) as RuntimeAssetCatalog[K];
        case 'videoGenerationModelStrategies':
            return (await loadAllRawVideoGenerationModelStrategies()) as RuntimeAssetCatalog[K];
        case 'decisionModelStrategies':
            return (await loadAllRawDecisionModelStrategies()) as RuntimeAssetCatalog[K];
        case 'accounts':
            return (await loadAllRawAccounts()) as RuntimeAssetCatalog[K];
        case 'multiplayerData':
            return (await loadAllRawMultiplayerData()) as RuntimeAssetCatalog[K];
        case 'entityFolders':
            return (await loadAllRawEntityFolders()) as RuntimeAssetCatalog[K];
        case 'extensions':
            return currentExtensions as RuntimeAssetCatalog[K];
        case 'memories':
            return (await loadAllRawMemories()) as RuntimeAssetCatalog[K];
    }
}

async function loadAllAssetsFromStorage(currentExtensions: Extension[]): Promise<RuntimeAssetCatalog> {
    const [
        characters,
        contexts,
        locations,
        audioTracks,
        transports,
        events,
        worlds,
        languageModels,
        textToSpeechModels,
        speechToTextModels,
        imageGenerationModels,
        videoGenerationModels,
        decisionModels,
        promptBlocks,
        tokenSamplers,
        stopPatterns,
        summarizers,
        retrievalConfigurations,
        apiKeyContainers,
        profiles,
        languageModelStrategies,
        textToSpeechModelStrategies,
        speechToTextModelStrategies,
        imageGenerationModelStrategies,
        videoGenerationModelStrategies,
        decisionModelStrategies,
        accounts,
        multiplayerData,
        entityFolders,
        extensions,
        memories,
    ] = await Promise.all([
        loadCollectionFromStorage('characters', currentExtensions),
        loadCollectionFromStorage('contexts', currentExtensions),
        loadCollectionFromStorage('locations', currentExtensions),
        loadCollectionFromStorage('audioTracks', currentExtensions),
        loadCollectionFromStorage('transports', currentExtensions),
        loadCollectionFromStorage('events', currentExtensions),
        loadCollectionFromStorage('worlds', currentExtensions),
        loadCollectionFromStorage('languageModels', currentExtensions),
        loadCollectionFromStorage('textToSpeechModels', currentExtensions),
        loadCollectionFromStorage('speechToTextModels', currentExtensions),
        loadCollectionFromStorage('imageGenerationModels', currentExtensions),
        loadCollectionFromStorage('videoGenerationModels', currentExtensions),
        loadCollectionFromStorage('decisionModels', currentExtensions),
        loadCollectionFromStorage('promptBlocks', currentExtensions),
        loadCollectionFromStorage('tokenSamplers', currentExtensions),
        loadCollectionFromStorage('stopPatterns', currentExtensions),
        loadCollectionFromStorage('summarizers', currentExtensions),
        loadCollectionFromStorage('retrievalConfigurations', currentExtensions),
        loadCollectionFromStorage('apiKeyContainers', currentExtensions),
        loadCollectionFromStorage('profiles', currentExtensions),
        loadCollectionFromStorage('languageModelStrategies', currentExtensions),
        loadCollectionFromStorage('textToSpeechModelStrategies', currentExtensions),
        loadCollectionFromStorage('speechToTextModelStrategies', currentExtensions),
        loadCollectionFromStorage('imageGenerationModelStrategies', currentExtensions),
        loadCollectionFromStorage('videoGenerationModelStrategies', currentExtensions),
        loadCollectionFromStorage('decisionModelStrategies', currentExtensions),
        loadCollectionFromStorage('accounts', currentExtensions),
        loadCollectionFromStorage('multiplayerData', currentExtensions),
        loadCollectionFromStorage('entityFolders', currentExtensions),
        loadCollectionFromStorage('extensions', currentExtensions),
        loadCollectionFromStorage('memories', currentExtensions),
    ]);

    return {
        characters,
        contexts,
        locations,
        audioTracks,
        transports,
        events,
        worlds,
        languageModels,
        textToSpeechModels,
        speechToTextModels,
        imageGenerationModels,
        videoGenerationModels,
        decisionModels,
        promptBlocks,
        tokenSamplers,
        stopPatterns,
        summarizers,
        retrievalConfigurations,
        apiKeyContainers,
        profiles,
        languageModelStrategies,
        textToSpeechModelStrategies,
        speechToTextModelStrategies,
        imageGenerationModelStrategies,
        videoGenerationModelStrategies,
        decisionModelStrategies,
        accounts,
        multiplayerData,
        entityFolders,
        extensions,
        memories,
    };
}

async function saveAssetToStorage<K extends RuntimeAssetCollection>(
    collection: K,
    asset: RuntimeAsset<K>,
): Promise<void> {
    switch (collection) {
        case 'characters':
            await saveRawCharacter(asset as Character);
            break;
        case 'contexts':
            await saveRawContext(asset as Context);
            break;
        case 'locations':
            await saveRawLocation(asset as Location);
            break;
        case 'audioTracks':
            await saveRawAudioTrack(asset as AudioTrack);
            break;
        case 'transports':
            await saveRawTransport(asset as Transport);
            break;
        case 'events':
            await saveRawEvent(asset as Event);
            break;
        case 'worlds':
            await saveRawWorld(asset as World);
            break;
        case 'languageModels':
            await saveRawLanguageModel(asset as LanguageModel);
            break;
        case 'textToSpeechModels':
            await saveRawTextToSpeechModel(asset as TextToSpeechModel);
            break;
        case 'speechToTextModels':
            await saveRawSpeechToTextModel(asset as SpeechToTextModel);
            break;
        case 'imageGenerationModels':
            await saveRawImageGenerationModel(asset as ImageGenerationModel);
            break;
        case 'videoGenerationModels':
            await saveRawVideoGenerationModel(asset as VideoGenerationModel);
            break;
        case 'decisionModels':
            await saveRawDecisionModel(asset as DecisionModel);
            break;
        case 'promptBlocks':
            await saveRawPromptBlock(asset as PromptBlock);
            break;
        case 'tokenSamplers':
            await saveRawTokenSampler(asset as TokenSampler);
            break;
        case 'stopPatterns':
            await saveRawStopPattern(asset as StopPattern);
            break;
        case 'summarizers':
            await saveRawSummarizer(asset as Summarizer);
            break;
        case 'retrievalConfigurations':
            await saveRawRetrievalConfiguration(asset as RetrievalConfiguration);
            break;
        case 'apiKeyContainers':
            await saveRawApplicationProgrammingInterfaceKeyContainer(
                asset as ApplicationProgrammingInterfaceKeyContainer,
            );
            break;
        case 'profiles':
            await saveRawProfile(asset as Profile);
            break;
        case 'languageModelStrategies':
            await saveRawLanguageModelStrategy(asset as LanguageModelStrategy);
            break;
        case 'textToSpeechModelStrategies':
            await saveRawTextToSpeechModelStrategy(asset as TextToSpeechModelStrategy);
            break;
        case 'speechToTextModelStrategies':
            await saveRawSpeechToTextModelStrategy(asset as SpeechToTextModelStrategy);
            break;
        case 'imageGenerationModelStrategies':
            await saveRawImageGenerationModelStrategy(asset as ImageGenerationModelStrategy);
            break;
        case 'videoGenerationModelStrategies':
            await saveRawVideoGenerationModelStrategy(asset as VideoGenerationModelStrategy);
            break;
        case 'decisionModelStrategies':
            await saveRawDecisionModelStrategy(asset as DecisionModelStrategy);
            break;
        case 'accounts':
            await saveRawAccount(asset as Account);
            break;
        case 'multiplayerData':
            await saveRawMultiplayerData(asset as MultiplayerData);
            break;
        case 'entityFolders':
            await saveRawEntityFolder(asset as EntityFolder);
            break;
        case 'extensions':
            break;
        case 'memories':
            await saveRawMemory(asset as Memory);
            break;
    }
}

async function deleteAssetFromStorage(
    collection: RuntimeAssetCollection,
    id: string,
): Promise<void> {
    switch (collection) {
        case 'characters':
            await deleteRawCharacter(id);
            break;
        case 'contexts':
            await deleteRawContext(id);
            break;
        case 'locations':
            await deleteRawLocation(id);
            break;
        case 'audioTracks':
            await deleteRawAudioTrack(id);
            break;
        case 'transports':
            await deleteRawTransport(id);
            break;
        case 'events':
            await deleteRawEvent(id);
            break;
        case 'worlds':
            await deleteRawWorld(id);
            break;
        case 'languageModels':
            await deleteRawModel(id);
            break;
        case 'textToSpeechModels':
            await deleteRawTextToSpeechModel(id);
            break;
        case 'speechToTextModels':
            await deleteRawSpeechToTextModel(id);
            break;
        case 'imageGenerationModels':
            await deleteRawImageGenerationModel(id);
            break;
        case 'videoGenerationModels':
            await deleteRawVideoGenerationModel(id);
            break;
        case 'decisionModels':
            await deleteRawDecisionModel(id);
            break;
        case 'promptBlocks':
            await deleteRawPromptBlock(id);
            break;
        case 'tokenSamplers':
            await deleteRawTokenSampler(id);
            break;
        case 'stopPatterns':
            await deleteRawStopPattern(id);
            break;
        case 'summarizers':
            await deleteRawSummarizer(id);
            break;
        case 'retrievalConfigurations':
            await deleteRawRetrievalConfiguration(id);
            break;
        case 'apiKeyContainers':
            await deleteRawApplicationProgrammingInterfaceKeyContainer(id);
            break;
        case 'profiles':
            await deleteRawProfile(id);
            break;
        case 'languageModelStrategies':
            await deleteRawLanguageModelStrategy(id);
            break;
        case 'textToSpeechModelStrategies':
            await deleteRawTextToSpeechModelStrategy(id);
            break;
        case 'speechToTextModelStrategies':
            await deleteRawSpeechToTextModelStrategy(id);
            break;
        case 'imageGenerationModelStrategies':
            await deleteRawImageGenerationModelStrategy(id);
            break;
        case 'videoGenerationModelStrategies':
            await deleteRawVideoGenerationModelStrategy(id);
            break;
        case 'decisionModelStrategies':
            await deleteRawDecisionModelStrategy(id);
            break;
        case 'accounts':
            await deleteRawAccount(id);
            break;
        case 'multiplayerData':
            await deleteRawMultiplayerData(id);
            break;
        case 'entityFolders':
            await deleteRawEntityFolder(id);
            break;
        case 'extensions':
            break;
        case 'memories':
            await deleteRawMemory(id);
            break;
    }
}

// =============================================================================
// HYDRATION & IN-MEMORY RECONCILIATION HELPERS
// =============================================================================

function syncStopPattern(
    stopPattern: StopPattern,
    stopPatternMap: Map<string, StopPattern>,
): { value: StopPattern; changed: boolean } {
    const fresh = stopPatternMap.get(stopPattern.id);
    if (fresh && fresh.lastUpdatedTimestamp !== stopPattern.lastUpdatedTimestamp) {
        return { value: fresh, changed: true };
    }
    return { value: stopPattern, changed: false };
}

function syncStopPatternArray(
    stopPatterns: StopPattern[] | undefined,
    stopPatternMap: Map<string, StopPattern>,
): { value: StopPattern[] | undefined; changed: boolean } {
    if (!stopPatterns?.length) return { value: stopPatterns, changed: false };
    let changed = false;
    const next = stopPatterns.map((sp) => {
        const res = syncStopPattern(sp, stopPatternMap);
        if (res.changed) changed = true;
        return res.value;
    });
    return { value: changed ? next : stopPatterns, changed };
}

function syncSummarizerArray(
    summarizers: Summarizer[] | undefined,
    summarizerMap: Map<string, Summarizer>,
): { value: Summarizer[]; changed: boolean } {
    if (!summarizers?.length) return { value: summarizers ?? [], changed: false };
    let changed = false;
    const next = summarizers
        .map((s) => {
            const fresh = summarizerMap.get(s.id);
            if (!fresh) {
                changed = true;
                return null;
            }
            if (fresh.lastUpdatedTimestamp !== s.lastUpdatedTimestamp) {
                changed = true;
                return fresh;
            }
            return s;
        })
        .filter((s): s is Summarizer => s !== null);
    return { value: changed ? next : summarizers, changed };
}

function syncTokenSampler(
    sampler: TokenSampler | undefined,
    tokenSamplerMap: Map<string, TokenSampler>,
    stopPatternMap: Map<string, StopPattern>,
): { value: TokenSampler | undefined; changed: boolean } {
    if (!sampler) return { value: sampler, changed: false };

    const fresh = tokenSamplerMap.get(sampler.id);
    let next =
        fresh && fresh.lastUpdatedTimestamp !== sampler.lastUpdatedTimestamp
            ? fresh
            : sampler;
    let changed = next !== sampler;

    const syncedStops = syncStopPatternArray(next.stopPatterns, stopPatternMap);
    if (syncedStops.changed && syncedStops.value) {
        next = { ...next, stopPatterns: syncedStops.value };
        changed = true;
    }

    return { value: next, changed };
}

function syncRetrievalConfiguration(
    config: RetrievalConfiguration | undefined,
    retrievalConfigMap: Map<string, RetrievalConfiguration>,
): { value: RetrievalConfiguration | undefined; changed: boolean } {
    if (!config) return { value: config, changed: false };
    const fresh = retrievalConfigMap.get(config.id);
    if (fresh && fresh.lastUpdatedTimestamp !== config.lastUpdatedTimestamp) {
        return { value: fresh, changed: true };
    }
    return { value: config, changed: false };
}

function syncCharacterNestedEntities(
    character: Character,
    tokenSamplerMap: Map<string, TokenSampler>,
    stopPatternMap: Map<string, StopPattern>,
    retrievalConfigMap: Map<string, RetrievalConfiguration>,
): { value: Character; changed: boolean } {
    const lmSampler = syncTokenSampler(
        character.languageModelTokenSampler,
        tokenSamplerMap,
        stopPatternMap,
    );
    const ttsSampler = syncTokenSampler(
        character.textToSpeechModelTokenSampler,
        tokenSamplerMap,
        stopPatternMap,
    );
    const stopPatterns = syncStopPatternArray(character.stopPatterns, stopPatternMap);
    const dialogueRc = syncRetrievalConfiguration(
        character.dialogueRetrievalConfiguration,
        retrievalConfigMap,
    );
    const starterRc = syncRetrievalConfiguration(
        character.starterPromptRetrievalConfiguration,
        retrievalConfigMap,
    );
    const knowledgeRc = syncRetrievalConfiguration(
        character.knowledgeRetrievalConfiguration,
        retrievalConfigMap,
    );
    const memoryRc = syncRetrievalConfiguration(
        character.memoryRetrievalConfiguration,
        retrievalConfigMap,
    );

    const changed =
        lmSampler.changed ||
        ttsSampler.changed ||
        stopPatterns.changed ||
        dialogueRc.changed ||
        starterRc.changed ||
        knowledgeRc.changed ||
        memoryRc.changed;

    if (!changed) return { value: character, changed: false };

    return {
        value: {
            ...character,
            languageModelTokenSampler: lmSampler.value,
            textToSpeechModelTokenSampler: ttsSampler.value,
            stopPatterns: stopPatterns.value,
            dialogueRetrievalConfiguration: dialogueRc.value,
            starterPromptRetrievalConfiguration: starterRc.value,
            knowledgeRetrievalConfiguration: knowledgeRc.value,
            memoryRetrievalConfiguration: memoryRc.value,
        },
        changed: true,
    };
}

function syncProfileNestedEntities(
    profile: Profile,
    tokenSamplerMap: Map<string, TokenSampler>,
    stopPatternMap: Map<string, StopPattern>,
    retrievalConfigMap: Map<string, RetrievalConfiguration>,
    summarizerMap: Map<string, Summarizer>,
): { value: Profile; changed: boolean } {
    const charLmSampler = syncTokenSampler(
        profile.characterLanguageModelTokenSampler,
        tokenSamplerMap,
        stopPatternMap,
    );
    const charTtsSampler = syncTokenSampler(
        profile.characterTextToSpeechModelTokenSampler,
        tokenSamplerMap,
        stopPatternMap,
    );
    const webSampler = syncTokenSampler(
        profile.webpageSummarizationTokenSampler,
        tokenSamplerMap,
        stopPatternMap,
    );
    const chatSummarySampler = syncTokenSampler(
        profile.interactionDataSummarizationTokenSampler,
        tokenSamplerMap,
        stopPatternMap,
    );

    const charStop = profile.characterStopPattern
        ? syncStopPattern(profile.characterStopPattern, stopPatternMap)
        : { value: undefined, changed: false };
    const webStop = profile.webpageSummarizationStopPattern
        ? syncStopPattern(profile.webpageSummarizationStopPattern, stopPatternMap)
        : { value: undefined, changed: false };
    const chatSummaryStop = profile.interactionDataSummarizationStopPattern
        ? syncStopPattern(profile.interactionDataSummarizationStopPattern, stopPatternMap)
        : { value: undefined, changed: false };

    const dialogueRc = syncRetrievalConfiguration(
        profile.characterDialogueRetrievalConfiguration,
        retrievalConfigMap,
    );
    const starterRc = syncRetrievalConfiguration(
        profile.characterStarterPromptRetrievalConfiguration,
        retrievalConfigMap,
    );
    const knowledgeRc = syncRetrievalConfiguration(
        profile.characterKnowledgeRetrievalConfiguration,
        retrievalConfigMap,
    );
    const memoryRc = syncRetrievalConfiguration(
        profile.characterMemoryRetrievalConfiguration,
        retrievalConfigMap,
    );
    const summarizers = syncSummarizerArray(profile.summarizers, summarizerMap);

    const changed =
        charLmSampler.changed ||
        charTtsSampler.changed ||
        webSampler.changed ||
        chatSummarySampler.changed ||
        charStop.changed ||
        webStop.changed ||
        chatSummaryStop.changed ||
        dialogueRc.changed ||
        starterRc.changed ||
        knowledgeRc.changed ||
        memoryRc.changed ||
        summarizers.changed;

    if (!changed) return { value: profile, changed: false };

    return {
        value: {
            ...profile,
            summarizers: summarizers.value,
            characterLanguageModelTokenSampler: charLmSampler.value,
            characterTextToSpeechModelTokenSampler: charTtsSampler.value,
            webpageSummarizationTokenSampler: webSampler.value,
            interactionDataSummarizationTokenSampler: chatSummarySampler.value,
            characterStopPattern: charStop.value,
            webpageSummarizationStopPattern: webStop.value,
            interactionDataSummarizationStopPattern: chatSummaryStop.value,
            characterDialogueRetrievalConfiguration: dialogueRc.value,
            characterStarterPromptRetrievalConfiguration: starterRc.value,
            characterKnowledgeRetrievalConfiguration: knowledgeRc.value,
            characterMemoryRetrievalConfiguration: memoryRc.value,
        },
        changed: true,
    };
}

function remapHistoryCharacters(
    interactionHistories: Record<string, HistoryMessage[]> | undefined,
    participantMap: Map<string, Character>,
): Record<string, HistoryMessage[]> {
    const nextHistories: Record<string, HistoryMessage[]> = {};
    for (const [locId, msgs] of Object.entries(interactionHistories || {})) {
        nextHistories[locId] = msgs.map((m) => {
            const freshMsgChar = m.character?.id ? participantMap.get(m.character.id) : undefined;
            return freshMsgChar ? { ...m, character: freshMsgChar } : m;
        });
    }
    return nextHistories;
}

async function hydrateLoadedInteraction(
    interaction: InteractionData,
    assets: RuntimeAssetCatalog,
): Promise<InteractionData> {
    const charSet = new Set(assets.characters.map((c) => c.id));
    const tokenSamplerMap = new Map(assets.tokenSamplers.map((ts) => [ts.id, ts]));
    const stopPatternMap = new Map(assets.stopPatterns.map((sp) => [sp.id, sp]));
    const retrievalConfigMap = new Map(assets.retrievalConfigurations.map((rc) => [rc.id, rc]));
    const summarizerMap = new Map(assets.summarizers.map((s) => [s.id, s]));

    const hydratedParticipants = await Promise.all(
        (interaction.participants || []).map(async (p) => {
            let baseChar = p;
            if (charSet.has(p.id)) {
                const fullChar = await loadRawCharacter(p.id);
                if (fullChar) baseChar = fullChar;
            }
            return syncCharacterNestedEntities(
                baseChar,
                tokenSamplerMap,
                stopPatternMap,
                retrievalConfigMap,
            ).value;
        }),
    );

    const participantMap = new Map<string, Character>();
    for (const p of hydratedParticipants) participantMap.set(p.id, p);

    const remappedHistories = remapHistoryCharacters(
        interaction.interactionHistories,
        participantMap,
    );

    const hydratedProfile = interaction.profile
        ? syncProfileNestedEntities(
              interaction.profile,
              tokenSamplerMap,
              stopPatternMap,
              retrievalConfigMap,
              summarizerMap,
          ).value
        : undefined;

    return {
        ...interaction,
        participants: hydratedParticipants,
        interactionHistories: remappedHistories,
        profile: hydratedProfile,
    };
}

async function reconcileInteractionInMemory(
    current: InteractionData,
    assets: RuntimeAssetCatalog,
    deletedTarget?: { collection: RuntimeAssetCollection; id: string },
): Promise<{ interactionData: InteractionData; changed: boolean }> {
    const charMap = new Map(assets.characters.map((c) => [c.id, c]));
    const contextMap = new Map(assets.contexts.map((c) => [c.id, c]));
    const locationMap = new Map(assets.locations.map((l) => [l.id, l]));
    const audioTrackMap = new Map(assets.audioTracks.map((t) => [t.id, t]));
    const transportMap = new Map(assets.transports.map((tr) => [tr.id, tr]));
    const eventMap = new Map(assets.events.map((ev) => [ev.id, ev]));
    const tokenSamplerMap = new Map(assets.tokenSamplers.map((ts) => [ts.id, ts]));
    const stopPatternMap = new Map(assets.stopPatterns.map((sp) => [sp.id, sp]));
    const retrievalConfigMap = new Map(assets.retrievalConfigurations.map((rc) => [rc.id, rc]));
    const summarizerMap = new Map(assets.summarizers.map((s) => [s.id, s]));
    const profileMap = new Map(assets.profiles.map((p) => [p.id, p]));

    let changed = false;
    let participantsChanged = false;

    const freshParticipants = await Promise.all(
        (current.participants || []).map(async (p) => {
            const freshShell = charMap.get(p.id);
            let nextChar = p;

            if (freshShell && freshShell.lastUpdatedTimestamp !== p.lastUpdatedTimestamp) {
                const hydrated = await loadRawCharacter(p.id);
                nextChar = hydrated || freshShell;
                participantsChanged = true;
            }

            const nestedSync = syncCharacterNestedEntities(
                nextChar,
                tokenSamplerMap,
                stopPatternMap,
                retrievalConfigMap,
            );
            if (nestedSync.changed) {
                nextChar = nestedSync.value;
                participantsChanged = true;
            }

            return nextChar;
        }),
    );

    const updated: InteractionData = { ...current };

    if (participantsChanged) {
        updated.participants = freshParticipants;
        const participantMap = new Map(freshParticipants.map((p) => [p.id, p]));
        updated.interactionHistories = remapHistoryCharacters(
            current.interactionHistories,
            participantMap,
        );
        changed = true;
    }

    if (current.contexts?.length) {
        let contextsChanged = false;
        const freshContexts = current.contexts
            .map((ctx) => {
                if (deletedTarget?.collection === 'contexts' && deletedTarget.id === ctx.id) {
                    contextsChanged = true;
                    return null;
                }
                const fresh = contextMap.get(ctx.id);
                if (fresh && fresh.lastUpdatedTimestamp !== ctx.lastUpdatedTimestamp) {
                    contextsChanged = true;
                    return fresh;
                }
                return ctx;
            })
            .filter((c): c is Context => c !== null);

        if (contextsChanged) {
            updated.contexts = freshContexts;
            changed = true;
        }
    }

    if (current.locations?.length) {
        let locationsChanged = false;
        const freshLocations = current.locations
            .map((loc) => {
                if (deletedTarget?.collection === 'locations' && deletedTarget.id === loc.id) {
                    locationsChanged = true;
                    return null;
                }
                const fresh = locationMap.get(loc.id);
                if (fresh && fresh.lastUpdatedTimestamp !== loc.lastUpdatedTimestamp) {
                    locationsChanged = true;
                    return fresh;
                }
                return loc;
            })
            .filter((l): l is Location => l !== null);

        if (locationsChanged) {
            updated.locations = freshLocations;
            changed = true;
        }
    }

    if (current.audioTracks?.length) {
        let audioChanged = false;
        const freshTracks = current.audioTracks
            .map((track) => {
                if (deletedTarget?.collection === 'audioTracks' && deletedTarget.id === track.id) {
                    audioChanged = true;
                    return null;
                }

                const fresh = audioTrackMap.get(track.id);
                if (fresh && fresh.lastUpdatedTimestamp !== track.lastUpdatedTimestamp) {
                    audioChanged = true;
                    return fresh;
                }
                return track;
            })
            .filter((t): t is AudioTrack => t !== null);

        if (audioChanged) {
            updated.audioTracks = freshTracks;
            changed = true;
        }
    }

    if (current.transports?.length) {
        let transportsChanged = false;
        const freshTransports = current.transports
            .map((tr) => {
                if (deletedTarget?.collection === 'transports' && deletedTarget.id === tr.id) {
                    transportsChanged = true;
                    return null;
                }
                const fresh = transportMap.get(tr.id);
                if (fresh && fresh.lastUpdatedTimestamp !== tr.lastUpdatedTimestamp) {
                    transportsChanged = true;
                    return fresh;
                }
                return tr;
            })
            .filter((t): t is Transport => t !== null);

        if (transportsChanged) {
            updated.transports = freshTransports;
            changed = true;
        }
    }

    if (current.events?.length) {
        let eventsChanged = false;
        const freshEvents = current.events
            .map((ev) => {
                if (deletedTarget?.collection === 'events' && deletedTarget.id === ev.id) {
                    eventsChanged = true;
                    return null;
                }
                const fresh = eventMap.get(ev.id);
                if (fresh && fresh.lastUpdatedTimestamp !== ev.lastUpdatedTimestamp) {
                    eventsChanged = true;
                    return fresh;
                }
                return ev;
            })
            .filter((e): e is Event => e !== null);

        if (eventsChanged) {
            updated.events = freshEvents;
            changed = true;
        }
    }

    if (current.profile) {
        if (deletedTarget?.collection === 'profiles' && deletedTarget.id === current.profile.id) {
            updated.profile = undefined;
            changed = true;
        } else {
            const freshProfile = profileMap.get(current.profile.id);
            let nextProfile =
                freshProfile && freshProfile.lastUpdatedTimestamp !== current.profile.lastUpdatedTimestamp
                    ? freshProfile
                    : current.profile;
            let profileChanged = nextProfile !== current.profile;

            const nestedProfileSync = syncProfileNestedEntities(
                nextProfile,
                tokenSamplerMap,
                stopPatternMap,
                retrievalConfigMap,
                summarizerMap,
            );
            if (nestedProfileSync.changed) {
                nextProfile = nestedProfileSync.value;
                profileChanged = true;
            }

            if (profileChanged) {
                updated.profile = nextProfile;
                changed = true;
            }
        }
    }

    return { interactionData: changed ? updated : current, changed };
}

function derivePrimaryProtagonist(chat: InteractionData | null): Character | null {
    if (!chat) return null;
    const primaryId = chat.protagonistIds?.[0];
    if (primaryId) {
        const found = chat.participants?.find((p) => p.id === primaryId);
        if (found) return found;
    }
    return chat.participants?.[0] ?? null;
}

// =============================================================================
// EQUALITY GUARDS FOR MODAL CONTROLLERS
// =============================================================================

function areModalsRecordEqual(
    prev: Record<modalName, ModalController> | undefined,
    next: Record<modalName, ModalController> | undefined,
): boolean {
    if (Object.is(prev, next)) return true;
    if (!prev || !next) return false;
    const prevKeys = Object.keys(prev) as modalName[];
    const nextKeys = Object.keys(next) as modalName[];
    if (prevKeys.length !== nextKeys.length) return false;
    for (const k of nextKeys) {
        if (!prev[k] || prev[k].isOpen !== next[k].isOpen) {
            return false;
        }
    }
    return true;
}

function areEntityModalsEqual(
    prev: EntityModalsOrchestrator | undefined,
    next: EntityModalsOrchestrator | undefined,
): boolean {
    if (Object.is(prev, next)) return true;
    if (!prev || !next) return false;
    if (prev === defaultEntityModals || next === defaultEntityModals) return false;
    const a = prev.activeModal;
    const b = next.activeModal;
    if (Object.is(a, b)) return true;
    if (!a || !b) return false;
    return (
        a.entityType === b.entityType &&
        a.isReadOnly === b.isReadOnly &&
        Object.is(a.selectedItem, b.selectedItem) &&
        Object.is(a.onSaveRedirect, b.onSaveRedirect)
    );
}

// =============================================================================
// ZUSTAND STORE
// =============================================================================

export const useRuntimeStore = create<RuntimeStoreState>()((set, get) => {
    let initialization: Promise<void> | null = null;
    let reconcileSeq = 0;
    let customSaveFolderOverride: ((folder: EntityFolder) => Promise<boolean>) | null = null;
    let customDeleteExtensionOverride: ((id: string) => void) | null = null;

    const setAssetsAndProject = (
        nextAssets: RuntimeAssetCatalog,
        extraPatch?: Partial<RuntimeStoreState>,
    ) => {
        const current = get();
        const { statePatch, sessionPatch } = reconcileActiveStrategySlice(current, nextAssets);
        const hasSessionPatch = Object.keys(sessionPatch).length > 0;

        set({
            assets: nextAssets,
            ...projectLegacyCollections(nextAssets),
            ...statePatch,
            ...(hasSessionPatch ? { session: { ...current.session, ...sessionPatch } } : {}),
            ...(extraPatch ?? {}),
        });

        if (hasSessionPatch) {
            void saveRawSessionData(sessionPatch);
        }
    };

    const reconcileActiveInteraction = async (
        nextAssets: RuntimeAssetCatalog,
        deletedTarget?: { collection: RuntimeAssetCollection; id: string },
    ) => {
        const current = get().interactionData;
        if (!current) return;

        const seq = ++reconcileSeq;
        const { interactionData: reconciled, changed } = await reconcileInteractionInMemory(
            current,
            nextAssets,
            deletedTarget,
        );

        if (seq !== reconcileSeq) return;
        const latest = get().interactionData;
        if (!latest || latest.id !== current.id) return;

        const currentProtagonist = get().localProtagonist;
        let nextProtagonist: Character | null | undefined = undefined;

        if (currentProtagonist) {
            const fromParticipants = reconciled.participants.find(
                (p) => p.id === currentProtagonist.id,
            );
            if (fromParticipants && fromParticipants !== currentProtagonist) {
                nextProtagonist = fromParticipants;
            } else {
                const freshShell = nextAssets.characters.find(
                    (c) => c.id === currentProtagonist.id,
                );
                if (
                    freshShell &&
                    freshShell.lastUpdatedTimestamp !== currentProtagonist.lastUpdatedTimestamp
                ) {
                    const hydratedCurrent = await loadRawCharacter(currentProtagonist.id);
                    if (seq !== reconcileSeq) return;
                    nextProtagonist = hydratedCurrent || freshShell;
                }
            }
        }

        if (changed || nextProtagonist !== undefined) {
            set({
                ...(changed
                    ? {
                          interactionData: {
                              ...reconciled,
                              lastUpdatedTimestamp: Date.now(),
                          },
                      }
                    : {}),
                ...(nextProtagonist !== undefined ? { localProtagonist: nextProtagonist } : {}),
            });
        }
    };

    const setStateKey =
        <K extends keyof RuntimeStoreState>(
            key: K,
            sideEffect?: (val: RuntimeStoreState[K]) => void,
        ) =>
        (val: RuntimeStoreState[K]) => {
            set({ [key]: val } as Pick<RuntimeStoreState, K>);
            sideEffect?.(val);
        };

    const setPersistedSessionKey =
        <K extends PersistedSessionStateKey>(key: K) =>
        (val: RuntimeStoreState[K]) => {
            const patch = { [key]: val } as Partial<SessionData>;
            set((state) => ({
                [key]: val,
                session: { ...state.session, ...patch },
            } as Partial<RuntimeStoreState>));
            void saveRawSessionData(patch);
        };

    const forkChatAtMessage = async (
        messageId: string,
        forkFn: (data: InteractionData, msgId: string) => Promise<InteractionData>,
        errorLabel: string,
    ) => {
        serviceHooks.onBeforeSessionSwitch?.();
        const { interactionData, assets } = get();
        if (!interactionData) return;

        try {
            const forkedChat = await forkFn(interactionData, messageId);
            await saveRawInteractionData(forkedChat);
            await get().updateSession({ activeChatId: forkedChat.id });

            const parentFolder = assets.entityFolders.find(
                (f) => f.entityType === 'interactionData' && f.itemIds.includes(interactionData.id),
            );
            if (parentFolder) {
                await get().saveEntityFolder({
                    ...parentFolder,
                    itemIds: [...parentFolder.itemIds, forkedChat.id],
                    lastUpdatedTimestamp: Date.now(),
                });
            }

            await get().refreshInteractionShells();
            serviceHooks.onBeforeSessionSwitch?.();
            set({ interactionData: forkedChat });
            serviceHooks.onClearMarkovSession?.(forkedChat.id);
        } catch (e) {
            console.error(`Failed to ${errorLabel} chat`, e);
        }
    };

    const applyBridgeSync = (partial: Partial<RuntimeStoreState>) => {
        const current = get();
        const changedDataSlice: Partial<RuntimeStoreState> = {};
        const silentUpdates: Partial<RuntimeStoreState> = {};
        let hasDataChange = false;
        let nextAssets: RuntimeAssetCatalog | null = null;
        let nextModelRuntime: ModelRuntimeStatuses | null = null;

        for (const key of Object.keys(partial) as Array<keyof RuntimeStoreState>) {
            const nextVal = partial[key];
            const prevVal = current[key];

            if (Object.is(prevVal, nextVal)) continue;

            if (typeof nextVal === 'function') {
                Object.assign(current, { [key]: nextVal });
                Object.assign(silentUpdates, { [key]: nextVal });
                continue;
            }

            if (key === 'modals') {
                if (areModalsRecordEqual(prevVal as RuntimeStoreState['modals'], nextVal as RuntimeStoreState['modals'])) {
                    current.modals = nextVal as RuntimeStoreState['modals'];
                    silentUpdates.modals = current.modals;
                    continue;
                }
            }

            if (key === 'entityModals') {
                if (areEntityModalsEqual(prevVal as RuntimeStoreState['entityModals'], nextVal as RuntimeStoreState['entityModals'])) {
                    current.entityModals = nextVal as RuntimeStoreState['entityModals'];
                    silentUpdates.entityModals = current.entityModals;
                    continue;
                }
            }

            if (key in LEGACY_KEY_TO_COLLECTION) {
                const collection =
                    LEGACY_KEY_TO_COLLECTION[key as keyof LegacyCollectionProjection];
                nextAssets = {
                    ...(nextAssets ?? current.assets),
                    [collection]: nextVal,
                };
            } else if (key === 'allRawInteractionDataShells') {
                changedDataSlice.interactionShells = nextVal as RawInteractionData[];
            } else if (key === 'allActions') {
                changedDataSlice.actions = nextVal as InterjectableActions;
            } else if (key in LEGACY_RUNNING_KEY_TO_KIND) {
                const runtimeKind = LEGACY_RUNNING_KEY_TO_KIND[key as string];
                nextModelRuntime = {
                    ...(nextModelRuntime ?? current.modelRuntime),
                    [runtimeKind]: nextVal as RunningModelStatusMap,
                };
                if (runtimeKind === 'language') {
                    serviceHooks.onRunningLanguageModelsChange?.(nextVal as RunningModelStatusMap);
                }
            }

            Object.assign(changedDataSlice, { [key]: nextVal });
            hasDataChange = true;
        }

        if (nextAssets) {
            changedDataSlice.assets = nextAssets;
            const { statePatch, sessionPatch } = reconcileActiveStrategySlice(current, nextAssets);
            Object.assign(changedDataSlice, statePatch);
            if (Object.keys(sessionPatch).length > 0) {
                changedDataSlice.session = { ...current.session, ...sessionPatch };
                void saveRawSessionData(sessionPatch);
            }
        }
        if (nextModelRuntime) {
            changedDataSlice.modelRuntime = nextModelRuntime;
        }

        if (hasDataChange) {
            set({ ...silentUpdates, ...changedDataSlice });
        }
    };

    const saveFolderAction = async (folder: EntityFolder): Promise<boolean> => {
        if (customSaveFolderOverride) {
            return customSaveFolderOverride(folder);
        }
        try {
            await get().saveAsset('entityFolders', folder);
            return true;
        } catch (e) {
            console.error('Failed to save entity folder:', e);
            return false;
        }
    };

    const deleteFolderAction = (identifier: string): void => {
        void get()
            .deleteAsset('entityFolders', identifier)
            .catch((e) => console.error('Failed to delete entity folder:', e));
    };

    return {
        // ─── Initial State ────────────────────────────────────────────────────
        assets: emptyAssets,
        ...projectLegacyCollections(emptyAssets),
        assetLoading: {},
        assetErrors: {},

        interactionData: null,
        interactionShells: [],
        allRawInteractionDataShells: [],
        session: {},
        sessionLoaded: false,

        modelRuntime: emptyModelRuntime,
        runningLanguageModels: {},
        runningTextToSpeechModels: {},
        runningSpeechToTextModels: {},
        runningImageGenerationModels: {},
        runningVideoGenerationModels: {},
        runningDecisionModels: {},

        modelUsageData: null,
        toolPermissions: {},
        actions: {},
        allActions: {},

        isLoading: false,
        isReady: false,
        loadError: null,

        localProtagonist: null,
        selectedLanguageModel: null,
        selectedTextToSpeechModel: null,
        selectedSpeechToTextModel: null,
        selectedImageGenerationModel: null,
        selectedVideoGenerationModel: null,
        selectedDecisionModel: null,
        selectedApplicationProgrammingInterfaceKeyContainer: null,

        activeLanguageModelStrategy: null,
        activeTextToSpeechModelStrategy: null,
        activeSpeechToTextModelStrategy: null,
        activeImageGenerationModelStrategy: null,
        activeVideoGenerationModelStrategy: null,
        activeDecisionModelStrategy: null,

        selectedCharacterId: null,
        selectedLanguageModelId: null,
        selectedTextToSpeechModelId: null,
        selectedSpeechToTextModelId: null,
        selectedImageGenerationModelId: null,
        selectedVideoGenerationModelId: null,
        selectedDecisionModelId: null,
        selectedApplicationProgrammingInterfaceKeyContainerId: null,
        selectedProfileId: null,

        selectedLanguageModelStrategyId: null,
        selectedTextToSpeechModelStrategyId: null,
        selectedSpeechToTextModelStrategyId: null,
        selectedImageGenerationModelStrategyId: null,
        selectedVideoGenerationModelStrategyId: null,
        selectedDecisionModelStrategyId: null,

        numberOfTokens: 0,
        sessionStartTimestamp: null,
        currentAccountId: null,
        multiplayerData: null,
        activeExtensionIds: [],
        viewMode: 'messaging application',

        modals: {} as Record<modalName, ModalController>,
        closeAllModals: noop,
        entityModals: defaultEntityModals,
        addToast: noop,

        pendingToolPermissionRequest: null,
        resolvePendingToolPermission: noop,
        saveToolPermission: async (characterId, toolName, info) => {
            const current = get().toolPermissions;
            const next: ToolPermissions = {
                ...current,
                [characterId]: {
                    ...(current[characterId] ?? {}),
                    [toolName]: info,
                },
            };
            set({ toolPermissions: next });
            await saveRawToolPermissions(next);
        },
        deleteToolPermission: async (characterId, toolName) => {
            const current = get().toolPermissions;
            const charPerms = { ...(current[characterId] ?? {}) };
            delete charPerms[toolName];
            const next: ToolPermissions = { ...current };
            if (Object.keys(charPerms).length === 0) {
                delete next[characterId];
            } else {
                next[characterId] = charPerms;
            }
            set({ toolPermissions: next });
            await saveRawToolPermissions(next);
        },
        deleteCharacterToolPermissions: async (characterId) => {
            const next: ToolPermissions = { ...get().toolPermissions };
            delete next[characterId];
            set({ toolPermissions: next });
            await saveRawToolPermissions(next);
        },

        toggleLanguageModelLoad: noop,
        toggleTextToSpeechModelLoad: noop,
        toggleSpeechToTextModelLoad: noop,
        toggleImageGenerationModelLoad: noop,
        toggleVideoGenerationModelLoad: noop,
        toggleDecisionModelLoad: noop,
        toggleApplicationProgrammingInterfaceKeyContainer: noop,

        activateLanguageModelStrategy: noop,
        activateTextToSpeechModelStrategy: noop,
        activateSpeechToTextModelStrategy: noop,
        activateImageGenerationModelStrategy: noop,
        activateVideoGenerationModelStrategy: noop,
        activateDecisionModelStrategy: noop,

        // ─── Lifecycle & Persistence Actions ──────────────────────────────────
        initialize: (options) => {
            if (initialization) return initialization;

            set({ isLoading: true, loadError: null });

            initialization = (async () => {
                try {
                    const currentExtensions = get().assets.extensions;
                    const [
                        assets,
                        session,
                        rawShells,
                        actions,
                        toolPermissions,
                        modelUsageData,
                    ] = await Promise.all([
                        loadAllAssetsFromStorage(currentExtensions),
                        loadRawSessionData(),
                        loadAllRawInteractionDataShells(),
                        loadInterjectableActions(),
                        loadRawToolPermissions(),
                        loadRawModelUsageData(),
                    ]);

                    const interactionShells = sortShellsByTimestamp(rawShells);
                    let interactionData: InteractionData | null = null;
                    let nextSession = session;

                    if (!options?.skipInteractionRestore) {
                        const savedId = session.activeChatId ?? null;
                        if (savedId) {
                            const rawLoaded = await loadRawInteractionData(
                                savedId,
                                assets.characters,
                            );
                            if (rawLoaded) {
                                interactionData = await hydrateLoadedInteraction(rawLoaded, assets);
                            }
                        }

                        const fallbackId = interactionShells[0]?.id;
                        if (!interactionData && fallbackId) {
                            const fallbackLoaded = await loadRawInteractionData(
                                fallbackId,
                                assets.characters,
                            );
                            if (fallbackLoaded) {
                                interactionData = await hydrateLoadedInteraction(
                                    fallbackLoaded,
                                    assets,
                                );
                                nextSession = { ...session, activeChatId: fallbackId };
                                await saveRawSessionData({ activeChatId: fallbackId });
                            }
                        }
                    }

                    const projectedSession = projectSessionFields(nextSession);
                    const strategySeedState = {
                        ...get(),
                        ...projectedSession,
                    } as RuntimeStoreState;
                    const {
                        statePatch: strategyStatePatch,
                        sessionPatch: strategySessionPatch,
                    } = reconcileActiveStrategySlice(strategySeedState, assets);

                    if (Object.keys(strategySessionPatch).length > 0) {
                        nextSession = { ...nextSession, ...strategySessionPatch };
                        await saveRawSessionData(strategySessionPatch);
                    }

                    serviceHooks.onPrimeMarkovSession?.(interactionData);
                    const initialProtagonist = derivePrimaryProtagonist(interactionData);

                    set({
                        assets,
                        ...projectLegacyCollections(assets),
                        session: nextSession,
                        ...projectedSession,
                        ...strategyStatePatch,
                        sessionLoaded: true,
                        interactionShells,
                        allRawInteractionDataShells: interactionShells,
                        interactionData,
                        ...(initialProtagonist ? { localProtagonist: initialProtagonist } : {}),
                        actions,
                        allActions: actions,
                        toolPermissions,
                        modelUsageData,
                        isReady: true,
                    });
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    set({ loadError: message, sessionLoaded: true });
                    throw error;
                } finally {
                    set({ isLoading: false });
                    initialization = null;
                }
            })();

            return initialization;
        },

        refreshAssets: async () => {
            set({ isLoading: true });
            try {
                const assets = await loadAllAssetsFromStorage(get().assets.extensions);
                setAssetsAndProject(assets, { assetErrors: {} });
                await reconcileActiveInteraction(assets);
            } finally {
                set({ isLoading: false });
            }
        },

        refreshAssetCollection: async <K extends RuntimeAssetCollection>(collection: K) => {
            set((state) => ({
                assetLoading: { ...state.assetLoading, [collection]: true },
                assetErrors: { ...state.assetErrors, [collection]: undefined },
            }));

            try {
                const items = await loadCollectionFromStorage(
                    collection,
                    get().assets.extensions,
                );
                const nextAssets: RuntimeAssetCatalog = {
                    ...get().assets,
                    [collection]: items,
                };
                setAssetsAndProject(nextAssets);
                await reconcileActiveInteraction(nextAssets);
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                set((state) => ({
                    assetErrors: { ...state.assetErrors, [collection]: message },
                }));
                throw error;
            } finally {
                set((state) => ({
                    assetLoading: { ...state.assetLoading, [collection]: false },
                }));
            }
        },

        refreshInteractionShells: async () => {
            const rawShells = await loadAllRawInteractionDataShells();
            const interactionShells = sortShellsByTimestamp(rawShells);
            set({
                interactionShells,
                allRawInteractionDataShells: interactionShells,
            });
        },

        refreshInteraction: async () => {
            const current = get().interactionData;
            if (!current) return;

            const assets = get().assets;
            const loaded = await loadRawInteractionData(current.id, assets.characters);
            if (!loaded) {
                throw new Error(`Active Interaction Data "${current.id}" was not found.`);
            }

            const hydrated = await hydrateLoadedInteraction(loaded, assets);
            set({ interactionData: hydrated });
        },

        openInteraction: async (id, includeMultiplayerCharacters = false) => {
            const assets = get().assets;
            const loaded = await loadRawInteractionData(
                id,
                assets.characters,
                includeMultiplayerCharacters,
            );

            if (!loaded) {
                throw new Error(`Interaction Data "${id}" was not found.`);
            }

            const interactionData = await hydrateLoadedInteraction(loaded, assets);
            const patch: Partial<SessionData> = { activeChatId: id };

            await saveRawSessionData(patch);
            serviceHooks.onPrimeMarkovSession?.(interactionData);
            const protagonist = derivePrimaryProtagonist(interactionData);

            set((state) => ({
                interactionData,
                ...(protagonist ? { localProtagonist: protagonist } : {}),
                session: { ...state.session, ...patch },
            }));

            return interactionData;
        },

        deleteInteraction: async (id) => {
            await deleteRawInteractionData(id);
            serviceHooks.onClearMarkovSession?.(id);
            await get().refreshInteractionShells();

            if (get().interactionData?.id === id) {
                await saveRawSessionData({ activeChatId: null });
                set((state) => ({
                    interactionData: null,
                    numberOfTokens: 0,
                    session: { ...state.session, activeChatId: null },
                }));
            }
        },

        setInteractionData: (update) => {
            set((state) => {
                const nextData =
                    typeof update === 'function' ? update(state.interactionData) : update;
                return {
                    interactionData: nextData,
                    ...(nextData ? {} : { numberOfTokens: 0 }),
                };
            });
        },

        saveInteraction: async () => {
            const current = get().interactionData;
            if (!current) {
                throw new Error('There is no active Interaction Data to save.');
            }
            await saveRawInteractionData(current);
            await get().refreshInteractionShells();
        },

        saveAsset: async <K extends RuntimeAssetCollection>(
            collection: K,
            asset: RuntimeAsset<K>,
        ) => {
            set((state) => ({
                assetLoading: { ...state.assetLoading, [collection]: true },
                assetErrors: { ...state.assetErrors, [collection]: undefined },
            }));

            try {
                const stampedAsset = {
                    ...asset,
                    lastUpdatedTimestamp: Date.now(),
                } as RuntimeAsset<K>;

                await saveAssetToStorage(collection, stampedAsset);

                let catalogItem: RuntimeAsset<K> = stampedAsset;
                if (collection === 'characters') {
                    const shell = await loadCharacterShell(stampedAsset.id);
                    if (shell) {
                        catalogItem = shell as unknown as RuntimeAsset<K>;
                    }
                }

                const nextAssets = upsertAsset(get().assets, collection, catalogItem);
                setAssetsAndProject(nextAssets);
                await reconcileActiveInteraction(nextAssets);
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                set((state) => ({
                    assetErrors: { ...state.assetErrors, [collection]: message },
                }));
                throw error;
            } finally {
                set((state) => ({
                    assetLoading: { ...state.assetLoading, [collection]: false },
                }));
            }
        },

        deleteAsset: async (collection, id) => {
            set((state) => ({
                assetLoading: { ...state.assetLoading, [collection]: true },
                assetErrors: { ...state.assetErrors, [collection]: undefined },
            }));

            try {
                await deleteAssetFromStorage(collection, id);
                const nextAssets = removeAsset(get().assets, collection, id);
                setAssetsAndProject(nextAssets);
                await reconcileActiveInteraction(nextAssets, { collection, id });
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                set((state) => ({
                    assetErrors: { ...state.assetErrors, [collection]: message },
                }));
                throw error;
            } finally {
                set((state) => ({
                    assetLoading: { ...state.assetLoading, [collection]: false },
                }));
            }
        },

        setExtensions: (extensions) => {
            const nextAssets: RuntimeAssetCatalog = {
                ...get().assets,
                extensions,
            };
            setAssetsAndProject(nextAssets);
        },

        saveEntity: async (type, item) => {
            if (type === 'interactionData') {
                const interaction = item as InteractionData;
                await saveRawInteractionData(interaction);
                if (get().interactionData?.id === interaction.id) {
                    set({ interactionData: interaction });
                }
                await get().refreshInteractionShells();
                return;
            }
            const collection = ENTITY_TYPE_TO_COLLECTION[type];
            await get().saveAsset(
                collection,
                item as Exclude<Entity, InteractionData>,
            );
        },

        deleteEntity: async (type, identifier, _silent) => {
            if (type === 'interactionData') {
                await get().deleteInteraction(identifier);
                return;
            }
            const collection = ENTITY_TYPE_TO_COLLECTION[type];
            await get().deleteAsset(collection, identifier);
        },

        getEntitiesByType: (type) => {
            const state = get();
            if (type === 'interactionData') {
                // Shells are stored entities too; their `Raw` type just marks every field optional.
                return state.interactionShells as EntitySummary[];
            }
            const collection = ENTITY_TYPE_TO_COLLECTION[type];
            return state.assets[collection];
        },

        loadFullCharacter: (identifier) => loadRawCharacter(identifier),

        saveEntityFolder: saveFolderAction,
        onSaveEntityFolder: saveFolderAction,
        deleteEntityFolder: deleteFolderAction,
        onDeleteEntityFolder: deleteFolderAction,
        setAllEntityFolders: (folders) => {
            const nextAssets: RuntimeAssetCatalog = {
                ...get().assets,
                entityFolders: folders,
            };
            setAssetsAndProject(nextAssets);
        },
        setSaveEntityFolder: (fn) => {
            customSaveFolderOverride = fn;
        },
        deleteMemory: (identifier) => {
            void get()
                .deleteAsset('memories', identifier)
                .catch((e) => console.error('Failed to delete memory:', e));
        },
        deleteExtension: (identifier) => {
            if (customDeleteExtensionOverride) {
                customDeleteExtensionOverride(identifier);
            }
            const nextAssets = removeAsset(get().assets, 'extensions', identifier);
            setAssetsAndProject(nextAssets);
        },

        updateSession: async (patch) => {
            set((state) => ({
                session: { ...state.session, ...patch },
                ...projectSessionFields(patch as SessionData),
            }));
            await saveRawSessionData(patch);
        },

        // ─── Model Runtime Statuses ───────────────────────────────────────────
        setModelRuntimeStatus: (kind, modelId, status) => {
            const legacyKey = RUNTIME_KIND_TO_LEGACY_KEY[kind];
            set((state) => {
                const nextKindMap = {
                    ...state.modelRuntime[kind],
                    [modelId]: status,
                };
                if (kind === 'language') {
                    serviceHooks.onRunningLanguageModelsChange?.(nextKindMap);
                }
                return {
                    modelRuntime: {
                        ...state.modelRuntime,
                        [kind]: nextKindMap,
                    },
                    [legacyKey]: nextKindMap,
                } as Partial<RuntimeStoreState>;
            });
        },

        replaceModelRuntimeStatuses: (kind, statuses) => {
            const legacyKey = RUNTIME_KIND_TO_LEGACY_KEY[kind];
            if (kind === 'language') {
                serviceHooks.onRunningLanguageModelsChange?.(statuses);
            }
            set((state) => ({
                modelRuntime: {
                    ...state.modelRuntime,
                    [kind]: statuses,
                },
                [legacyKey]: statuses,
            } as Partial<RuntimeStoreState>));
        },

        updateRunningLanguageModels: (models) =>
            get().replaceModelRuntimeStatuses('language', models),
        updateRunningTextToSpeechModels: (models) =>
            get().replaceModelRuntimeStatuses('textToSpeech', models),
        updateRunningSpeechToTextModels: (models) =>
            get().replaceModelRuntimeStatuses('speechToText', models),
        updateRunningImageGenerationModels: (models) =>
            get().replaceModelRuntimeStatuses('imageGeneration', models),
        updateRunningVideoGenerationModels: (models) =>
            get().replaceModelRuntimeStatuses('videoGeneration', models),
        updateRunningDecisionModels: (models) =>
            get().replaceModelRuntimeStatuses('decision', models),

        setModelUsageData: (modelUsageData) => set({ modelUsageData }),
        saveModelUsageData: async (data) => {
            set({ modelUsageData: data });
            await saveRawModelUsageData(data);
        },

        setToolPermissions: (toolPermissions) => set({ toolPermissions }),
        refreshToolPermissions: async () => {
            const toolPermissions = await loadRawToolPermissions();
            set({ toolPermissions });
        },

        setActions: (actions) => set({ actions, allActions: actions }),
        saveActions: async (actions) => {
            set({ actions, allActions: actions });
            await saveInterjectableActions(actions);
        },

        // ─── Selection & UI Setters ───────────────────────────────────────────
        setLocalProtagonist: setStateKey('localProtagonist'),

        setActiveLanguageModelStrategy: setStateKey('activeLanguageModelStrategy'),
        setActiveTextToSpeechModelStrategy: setStateKey('activeTextToSpeechModelStrategy'),
        setActiveSpeechToTextModelStrategy: setStateKey('activeSpeechToTextModelStrategy'),
        setActiveImageGenerationModelStrategy: setStateKey('activeImageGenerationModelStrategy'),
        setActiveVideoGenerationModelStrategy: setStateKey('activeVideoGenerationModelStrategy'),
        setActiveDecisionModelStrategy: setStateKey('activeDecisionModelStrategy'),

        setSelectedLanguageModel: setStateKey('selectedLanguageModel'),
        setSelectedTextToSpeechModel: setStateKey('selectedTextToSpeechModel'),
        setSelectedSpeechToTextModel: setStateKey('selectedSpeechToTextModel'),
        setSelectedImageGenerationModel: setStateKey('selectedImageGenerationModel'),
        setSelectedVideoGenerationModel: setStateKey('selectedVideoGenerationModel'),
        setSelectedDecisionModel: setStateKey('selectedDecisionModel'),
        setSelectedApplicationProgrammingInterfaceKeyContainer: setStateKey(
            'selectedApplicationProgrammingInterfaceKeyContainer',
        ),

        setSelectedCharacterId: setPersistedSessionKey('selectedCharacterId'),
        setSelectedLanguageModelId: setPersistedSessionKey('selectedLanguageModelId'),
        setLastSelectedModelId: setStateKey('selectedLanguageModelId'),
        setSelectedTextToSpeechModelId: setPersistedSessionKey('selectedTextToSpeechModelId'),
        setSelectedSpeechToTextModelId: setPersistedSessionKey('selectedSpeechToTextModelId'),
        setSelectedImageGenerationModelId: setPersistedSessionKey(
            'selectedImageGenerationModelId',
        ),
        setSelectedVideoGenerationModelId: setPersistedSessionKey(
            'selectedVideoGenerationModelId',
        ),
        setSelectedDecisionModelId: setPersistedSessionKey('selectedDecisionModelId'),
        setSelectedApplicationProgrammingInterfaceKeyContainerId: setPersistedSessionKey(
            'selectedApplicationProgrammingInterfaceKeyContainerId',
        ),
        setSelectedProfileId: setPersistedSessionKey('selectedProfileId'),

        setSelectedLanguageModelStrategyId: setPersistedSessionKey(
            'selectedLanguageModelStrategyId',
        ),
        setSelectedTextToSpeechModelStrategyId: setPersistedSessionKey(
            'selectedTextToSpeechModelStrategyId',
        ),
        setSelectedSpeechToTextModelStrategyId: setPersistedSessionKey(
            'selectedSpeechToTextModelStrategyId',
        ),
        setSelectedImageGenerationModelStrategyId: setPersistedSessionKey(
            'selectedImageGenerationModelStrategyId',
        ),
        setSelectedVideoGenerationModelStrategyId: setPersistedSessionKey(
            'selectedVideoGenerationModelStrategyId',
        ),
        setSelectedDecisionModelStrategyId: setPersistedSessionKey(
            'selectedDecisionModelStrategyId',
        ),

        setNumberOfTokens: setStateKey('numberOfTokens'),
        setActiveChatId: (id) => {
            void get().updateSession({ activeChatId: id });
        },
        setCurrentAccountId: setPersistedSessionKey('currentAccountId'),
        setActiveExtensionIds: setPersistedSessionKey('activeExtensionIds'),
        setViewMode: setPersistedSessionKey('viewMode'),

        // ─── Domain Actions ───────────────────────────────────────────────────
        copyToClipboard: async (text) => {
            try {
                await navigator.clipboard.writeText(text);
            } catch (e) {
                console.error('Failed to copy text', e);
            }
        },

        deleteMessage: async (id) => {
            const { interactionData } = get();
            if (!interactionData) return;
            try {
                const updated = await deleteMessageInInteractionData(interactionData, id);
                set({ interactionData: updated });
            } catch (e) {
                console.error('Failed to delete message', e);
            }
        },

        branchChat: (messageId) => forkChatAtMessage(messageId, branchMessageFromInteractionData, 'branch'),
        cloneChat: (messageId) => forkChatAtMessage(messageId, cloneChatUpToMessage, 'clone'),

        syncRuntimeBridge: (partial) => {
            if (typeof partial.deleteExtension === 'function') {
                customDeleteExtensionOverride = partial.deleteExtension;
            }
            applyBridgeSync(partial);
        },
        syncEntitiesStore: (partial) => {
            if (typeof partial.deleteExtension === 'function') {
                customDeleteExtensionOverride = partial.deleteExtension;
            }
            applyBridgeSync(partial);
        },
    };
});

export function registerRuntimeServiceHooks(hooks: RuntimeServiceHooks): void {
    serviceHooks = hooks;
    const state = useRuntimeStore.getState();
    if (Object.keys(state.runningLanguageModels).length > 0) {
        hooks.onRunningLanguageModelsChange?.(state.runningLanguageModels);
    }
    if (state.interactionData) {
        hooks.onPrimeMarkovSession?.(state.interactionData);
    }
}