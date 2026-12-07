// src/frontend_src/hooks/useEntitiesStore.ts

import { create } from 'zustand';
import type {
    Character, Context, Location, TokenSampler, StopPattern, RetrievalConfiguration,
    LanguageModel, TextToSpeechModel, SpeechToTextModel, ImageGenerationModel, VideoGenerationModel, DecisionModel,
    LanguageModelStrategy, TextToSpeechModelStrategy, SpeechToTextModelStrategy, ImageGenerationModelStrategy, VideoGenerationModelStrategy, DecisionModelStrategy,
    Profile, Extension, World, AudioTrack, PromptBlock,
    RawInteractionData, Memory, MultiplayerData, Account, EntityFolder, entityType, Entity, InterjectableActions
} from '../types';
import type { RunningModelStatusMap } from '../contexts/EntitiesContext';

export interface EntityCollectionsState {
    allRawInteractionDataShells: RawInteractionData[];
    allCharacters: Character[];
    allContexts: Context[];
    allLocations: Location[];
    allAudioTracks: AudioTrack[];
    allPromptBlocks: PromptBlock[];
    allWorlds: World[];
    allLanguageModels: LanguageModel[];
    allTextToSpeechModels: TextToSpeechModel[];
    allSpeechToTextModels: SpeechToTextModel[];
    allImageGenerationModels: ImageGenerationModel[];
    allVideoGenerationModels: VideoGenerationModel[];
    allDecisionModels: DecisionModel[];
    allTokenSamplers: TokenSampler[];
    allStopPatterns: StopPattern[];
    allRetrievalConfigurations: RetrievalConfiguration[];
    allLanguageModelStrategies: LanguageModelStrategy[];
    allTextToSpeechModelStrategies: TextToSpeechModelStrategy[];
    allSpeechToTextModelStrategies: SpeechToTextModelStrategy[];
    allImageGenerationModelStrategies: ImageGenerationModelStrategy[];
    allVideoGenerationModelStrategies: VideoGenerationModelStrategy[];
    allDecisionModelStrategies: DecisionModelStrategy[];
    allProfiles: Profile[];
    allExtensions: Extension[];
    allMemories: Memory[];
    allAccounts: Account[];
    allMultiplayerData: MultiplayerData[];
    allEntityFolders: EntityFolder[];
    allActions: InterjectableActions;

    runningLanguageModels: RunningModelStatusMap;
    runningTextToSpeechModels: RunningModelStatusMap;
    runningSpeechToTextModels: RunningModelStatusMap;
    runningImageGenerationModels: RunningModelStatusMap;
    runningVideoGenerationModels: RunningModelStatusMap;
    runningDecisionModels: RunningModelStatusMap;
}

export interface EntityMutationsState {
    saveEntity: (entityType: entityType, item: Entity) => Promise<void>;
    deleteEntity: (entityType: entityType, identifier: string, silent?: boolean) => Promise<void>;
    loadFullCharacter: (identifier: string) => Promise<Character | null>;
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
}

export interface EntitiesStoreState extends EntityCollectionsState, EntityMutationsState {
    syncEntitiesStore: (partial: Partial<EntitiesStoreState>) => void;
    getEntitiesByType: (type: entityType) => any[];
}

const noopAsync = async () => {};
const noopAsyncBool = async () => false;
const noopAsyncNull = async () => null;
const noop = () => {};

export const useEntitiesStore = create<EntitiesStoreState>((set, get) => ({
    allRawInteractionDataShells: [],
    allCharacters: [],
    allContexts: [],
    allLocations: [],
    allAudioTracks: [],
    allPromptBlocks: [],
    allWorlds: [],
    allLanguageModels: [],
    allTextToSpeechModels: [],
    allSpeechToTextModels: [],
    allImageGenerationModels: [],
    allVideoGenerationModels: [],
    allDecisionModels: [],
    allTokenSamplers: [],
    allStopPatterns: [],
    allRetrievalConfigurations: [],
    allLanguageModelStrategies: [],
    allTextToSpeechModelStrategies: [],
    allSpeechToTextModelStrategies: [],
    allImageGenerationModelStrategies: [],
    allVideoGenerationModelStrategies: [],
    allDecisionModelStrategies: [],
    allProfiles: [],
    allExtensions: [],
    allMemories: [],
    allAccounts: [],
    allMultiplayerData: [],
    allEntityFolders: [],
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

    syncEntitiesStore: (partial) => set(partial),

    getEntitiesByType: (type: entityType): any[] => {
        const s = get();
        switch (type) {
            case 'character': return s.allCharacters;
            case 'context': return s.allContexts;
            case 'location': return s.allLocations;
            case 'audioTrack': return s.allAudioTracks;
            case 'world': return s.allWorlds;
            case 'interactionData': return s.allRawInteractionDataShells;
            case 'languageModel': return s.allLanguageModels;
            case 'textToSpeechModel': return s.allTextToSpeechModels;
            case 'speechToTextModel': return s.allSpeechToTextModels;
            case 'imageGenerationModel': return s.allImageGenerationModels;
            case 'videoGenerationModel': return s.allVideoGenerationModels;
            case 'decisionModel': return s.allDecisionModels;
            case 'tokenSampler': return s.allTokenSamplers;
            case 'promptBlock': return s.allPromptBlocks;
            case 'stopPattern': return s.allStopPatterns;
            case 'retrievalConfiguration': return s.allRetrievalConfigurations;
            case 'languageModelStrategy': return s.allLanguageModelStrategies;
            case 'textToSpeechModelStrategy': return s.allTextToSpeechModelStrategies;
            case 'speechToTextModelStrategy': return s.allSpeechToTextModelStrategies;
            case 'imageGenerationModelStrategy': return s.allImageGenerationModelStrategies;
            case 'videoGenerationModelStrategy': return s.allVideoGenerationModelStrategies;
            case 'decisionModelStrategy': return s.allDecisionModelStrategies;
            case 'profile': return s.allProfiles;
            case 'account': return s.allAccounts;
            case 'multiplayerData': return s.allMultiplayerData;
            case 'entityFolder': return s.allEntityFolders;
            default: return [];
        }
    },
}));