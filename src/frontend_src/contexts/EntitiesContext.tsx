// src/frontend_src/contexts/EntitiesContext.tsx

import type React from 'react';
import { createContext, useContext, useMemo } from 'react';
import type {
    Character, Context, Location, TokenSampler, StopPattern, RetrievalConfiguration,
    LanguageModel, TextToSpeechModel, SpeechToTextModel, ImageGenerationModel, VideoGenerationModel, DecisionModel,
    LanguageModelStrategy, TextToSpeechModelStrategy, SpeechToTextModelStrategy, ImageGenerationModelStrategy, VideoGenerationModelStrategy, DecisionModelStrategy,
    Profile, Extension, World, AudioTrack, PromptBlock,
    RawInteractionData, Memory, MultiplayerData, Account, EntityFolder, entityType, Entity
} from '../types';
import type { modalName, ModalController } from '../hooks/useAppModals';
import type { EntityModalController } from '../hooks/useEntityModals';

export type RunningModelStatusMap = Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>;

export interface EntitiesContextValue {
    // ─── Modal Orchestration ───
    modals: Record<modalName, ModalController>;
    closeAllModals?: () => void;
    entityModals: {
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
    };

    // ─── Read-Only Entity Collections ───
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

    // ─── Running Model Status Maps ───
    runningLanguageModels: RunningModelStatusMap;
    runningTextToSpeechModels: RunningModelStatusMap;
    runningSpeechToTextModels: RunningModelStatusMap;
    runningImageGenerationModels: RunningModelStatusMap;
    runningVideoGenerationModels: RunningModelStatusMap;
    runningDecisionModels: RunningModelStatusMap;

    // ─── Folders & Toast ───
    allEntityFolders: EntityFolder[];
    onSaveEntityFolder: (folder: EntityFolder) => Promise<boolean>;
    onDeleteEntityFolder: (identifier: string) => void;
    addToast: (message: string, type: 'success' | 'error' | 'info') => void;
}

const EntitiesContext = createContext<EntitiesContextValue | null>(null);

export function EntitiesProvider({
    value,
    children,
}: {
    value: EntitiesContextValue;
    children: React.ReactNode;
}) {
    const memoizedValue = useMemo(() => value, [value]);

    return (
        <EntitiesContext.Provider value={memoizedValue}>
            {children}
        </EntitiesContext.Provider>
    );
}

export function useEntities(): EntitiesContextValue {
    const ctx = useContext(EntitiesContext);
    if (!ctx) {
        throw new Error('useEntities must be used within an <EntitiesProvider>');
    }
    return ctx;
}