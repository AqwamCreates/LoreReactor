// src/frontend_src/hooks/useEntitiesStore.ts

import { create } from 'zustand';
import type {
    Character, Context, Location, AudioTrack, Transport, Event, World,
    LanguageModel, TextToSpeechModel, SpeechToTextModel, ImageGenerationModel, VideoGenerationModel, DecisionModel,
    PromptBlock, TokenSampler, StopPattern, Summarizer, RetrievalConfiguration, ApplicationProgrammingInterfaceKeyContainer,
    Profile, LanguageModelStrategy, TextToSpeechModelStrategy, SpeechToTextModelStrategy, ImageGenerationModelStrategy, VideoGenerationModelStrategy, DecisionModelStrategy,
    Account, MultiplayerData, EntityFolder,
    RawInteractionData, Extension, Memory, entityType, Entity, InterjectableActions
} from '../types';
import type { modalName, ModalController } from './useAppModals';
import type { EntityModalController } from './useEntityModals';

export type RunningModelStatusMap = Record<string, { isRunning: boolean; isIdle?: boolean; port?: number; status?: string }>;

export interface EntityModalsOrchestrator {
    activeModal: {
        entityType: entityType;
        selectedItem: Entity | null;
        isReadOnly: boolean;
        onSaveRedirect?: (item: any) => void;
    } | null;
    onOpenModal: (entityType: entityType, selectedItem?: Entity, isReadOnly?: boolean, onSaveRedirect?: (item: any) => void) => void;
    onCloseModal: () => void;
    onSave: (item: Entity, entityTypeOverride?: entityType) => Promise<void>;
    onDelete: (identifier: string, entityTypeOverride?: entityType, silent?: boolean) => Promise<void>;
    getModalProperties: <T = any>(entityType: entityType) => EntityModalController<T>;
}

export interface EntityCollectionsState {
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

    allRawInteractionDataShells: RawInteractionData[];
    allExtensions: Extension[];
    allMemories: Memory[];
    allActions: InterjectableActions;

    runningLanguageModels: RunningModelStatusMap;
    runningTextToSpeechModels: RunningModelStatusMap;
    runningSpeechToTextModels: RunningModelStatusMap;
    runningImageGenerationModels: RunningModelStatusMap;
    runningVideoGenerationModels: RunningModelStatusMap;
    runningDecisionModels: RunningModelStatusMap;
}

export interface EntityMutationsState {
    modals: Record<modalName, ModalController>;
    closeAllModals: () => void;
    entityModals: EntityModalsOrchestrator;

    saveEntity: (entityType: entityType, item: Entity) => Promise<void>;
    deleteEntity: (entityType: entityType, identifier: string, silent?: boolean) => Promise<void>;
    loadFullCharacter: (identifier: string) => Promise<Character | null>;
    onSaveEntityFolder: (folder: EntityFolder) => Promise<boolean>;
    onDeleteEntityFolder: (identifier: string) => void;
    saveEntityFolder: (folder: EntityFolder) => Promise<boolean>;
    deleteEntityFolder: (identifier: string) => void;
    deleteMemory: (identifier: string) => void;
    deleteExtension: (identifier: string) => void;
    toggleLanguageModelLoad: (identifier: string) => void;
    toggleTextToSpeechModelLoad: (identifier: string) => void;
    toggleSpeechToTextModelLoad: (identifier: string) => void;
    toggleImageGenerationModelLoad: (identifier: string) => void;
    toggleVideoGenerationModelLoad: (identifier: string) => void;
    toggleDecisionModelLoad: (identifier: string) => void;
    activateLanguageModelStrategy: (identifier: string | null) => void;
    activateTextToSpeechModelStrategy: (identifier: string | null) => void;
    activateSpeechToTextModelStrategy: (identifier: string | null) => void;
    activateImageGenerationModelStrategy: (identifier: string | null) => void;
    activateVideoGenerationModelStrategy: (identifier: string | null) => void;
    activateDecisionModelStrategy: (identifier: string | null) => void;
    addToast: (message: string, type: 'success' | 'error' | 'info') => void;
}

export interface EntitiesStoreState extends EntityCollectionsState, EntityMutationsState {
    syncEntitiesStore: (partial: Partial<EntitiesStoreState>) => void;
    getEntitiesByType: (type: entityType) => any[];
}

const noopAsync = async () => {};
const noopAsyncBool = async () => false;
const noopAsyncNull = async () => null;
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

export const useEntitiesStore = create<EntitiesStoreState>((set, get) => ({
    modals: {} as Record<modalName, ModalController>,
    closeAllModals: noop,
    entityModals: defaultEntityModals,

    allCharacters: [],
    allContexts: [],
    allLocations: [],
    allAudioTracks: [],
    allTransports: [],
    allEvents: [],
    allWorlds: [],
    allLanguageModels: [],
    allTextToSpeechModels: [],
    allSpeechToTextModels: [],
    allImageGenerationModels: [],
    allVideoGenerationModels: [],
    allDecisionModels: [],
    allPromptBlocks: [],
    allTokenSamplers: [],
    allStopPatterns: [],
    allSummarizers: [],
    allRetrievalConfigurations: [],
    allApplicationProgrammingInterfaceKeyContainers: [],
    allProfiles: [],
    allLanguageModelStrategies: [],
    allTextToSpeechModelStrategies: [],
    allSpeechToTextModelStrategies: [],
    allImageGenerationModelStrategies: [],
    allVideoGenerationModelStrategies: [],
    allDecisionModelStrategies: [],
    allAccounts: [],
    allMultiplayerData: [],
    allEntityFolders: [],

    allRawInteractionDataShells: [],
    allExtensions: [],
    allMemories: [],
    allActions: {},

    runningLanguageModels: {},
    runningTextToSpeechModels: {},
    runningSpeechToTextModels: {},
    runningImageGenerationModels: {},
    runningVideoGenerationModels: {},
    runningDecisionModels: {},

    saveEntity: noopAsync,
    deleteEntity: noopAsync,
    loadFullCharacter: noopAsyncNull,
    onSaveEntityFolder: noopAsyncBool,
    onDeleteEntityFolder: noop,
    saveEntityFolder: noopAsyncBool,
    deleteEntityFolder: noop,
    deleteMemory: noop,
    deleteExtension: noop,
    toggleLanguageModelLoad: noop,
    toggleTextToSpeechModelLoad: noop,
    toggleSpeechToTextModelLoad: noop,
    toggleImageGenerationModelLoad: noop,
    toggleVideoGenerationModelLoad: noop,
    toggleDecisionModelLoad: noop,
    activateLanguageModelStrategy: noop,
    activateTextToSpeechModelStrategy: noop,
    activateSpeechToTextModelStrategy: noop,
    activateImageGenerationModelStrategy: noop,
    activateVideoGenerationModelStrategy: noop,
    activateDecisionModelStrategy: noop,
    addToast: noop,

    syncEntitiesStore: (partial) => {
        const current = get();
        const changedDataSlice: Partial<EntitiesStoreState> = {};
        const silentUpdates: Partial<EntitiesStoreState> = {};
        let hasDataChange = false;

        for (const key of Object.keys(partial) as Array<keyof EntitiesStoreState>) {
            const nextVal = partial[key];
            const prevVal = current[key];

            if (Object.is(prevVal, nextVal)) continue;

            // Keep function references fresh in-place without triggering subscriber re-render loops
            if (typeof nextVal === 'function') {
                (current as any)[key] = nextVal;
                (silentUpdates as any)[key] = nextVal;
                continue;
            }

            if (key === 'modals') {
                if (areModalsRecordEqual(prevVal as any, nextVal as any)) {
                    (current as any).modals = nextVal;
                    silentUpdates.modals = nextVal as any;
                    continue;
                }
            }

            if (key === 'entityModals') {
                if (areEntityModalsEqual(prevVal as any, nextVal as any)) {
                    (current as any).entityModals = nextVal;
                    silentUpdates.entityModals = nextVal as any;
                    continue;
                }
            }

            (changedDataSlice as any)[key] = nextVal;
            hasDataChange = true;
        }

        if (hasDataChange) {
            set({ ...silentUpdates, ...changedDataSlice });
        }
    },

    getEntitiesByType: (type: entityType): any[] => {
        const s = get();
        switch (type) {
            case 'character': return s.allCharacters;
            case 'context': return s.allContexts;
            case 'location': return s.allLocations;
            case 'audioTrack': return s.allAudioTracks;
            case 'transport': return s.allTransports;
            case 'event': return s.allEvents;
            case 'world': return s.allWorlds;
            case 'languageModel': return s.allLanguageModels;
            case 'textToSpeechModel': return s.allTextToSpeechModels;
            case 'speechToTextModel': return s.allSpeechToTextModels;
            case 'imageGenerationModel': return s.allImageGenerationModels;
            case 'videoGenerationModel': return s.allVideoGenerationModels;
            case 'decisionModel': return s.allDecisionModels;
            case 'promptBlock': return s.allPromptBlocks;
            case 'tokenSampler': return s.allTokenSamplers;
            case 'stopPattern': return s.allStopPatterns;
            case 'summarizer': return s.allSummarizers;
            case 'retrievalConfiguration': return s.allRetrievalConfigurations;
            case 'applicationProgrammingInterfaceKeyContainer': return s.allApplicationProgrammingInterfaceKeyContainers;
            case 'profile': return s.allProfiles;
            case 'languageModelStrategy': return s.allLanguageModelStrategies;
            case 'textToSpeechModelStrategy': return s.allTextToSpeechModelStrategies;
            case 'speechToTextModelStrategy': return s.allSpeechToTextModelStrategies;
            case 'imageGenerationModelStrategy': return s.allImageGenerationModelStrategies;
            case 'videoGenerationModelStrategy': return s.allVideoGenerationModelStrategies;
            case 'decisionModelStrategy': return s.allDecisionModelStrategies;
            case 'account': return s.allAccounts;
            case 'multiplayerData': return s.allMultiplayerData;
            case 'entityFolder': return s.allEntityFolders;
            case 'interactionData': return s.allRawInteractionDataShells;
            default: return [];
        }
    },
}));