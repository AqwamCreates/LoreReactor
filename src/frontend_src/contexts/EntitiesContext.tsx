// src/frontend_src/contexts/EntitiesContext.tsx

import React, { createContext, useContext, useMemo } from 'react';
import type {
    Character, Context, Location, TokenSampler, StopPattern, RetrievalConfiguration,
    LanguageModel, TextToSpeechModel, SpeechToTextModel, ImageGenerationModel, VideoGenerationModel, DecisionModel,
    LanguageModelStrategy, TextToSpeechModelStrategy, SpeechToTextModelStrategy, ImageGenerationModelStrategy, VideoGenerationModelStrategy, DecisionModelStrategy,
    Profile, Extension, World, AudioTrack, PromptBlock,
    RawInteractionData, Memory, MultiplayerData, Account, EntityFolder
} from '../types';

export type RunningModelStatusMap = Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>;

export interface EntitiesContextValue {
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

    runningLanguageModels: RunningModelStatusMap;
    runningTextToSpeechModels: RunningModelStatusMap;
    runningSpeechToTextModels: RunningModelStatusMap;
    runningImageGenerationModels: RunningModelStatusMap;
    runningVideoGenerationModels: RunningModelStatusMap;
    runningDecisionModels: RunningModelStatusMap;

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
    const memoizedValue = useMemo(() => value, [
        value.allRawInteractionDataShells,
        value.allCharacters,
        value.allContexts,
        value.allLocations,
        value.allAudioTracks,
        value.allPromptBlocks,
        value.allWorlds,
        value.allLanguageModels,
        value.allTextToSpeechModels,
        value.allSpeechToTextModels,
        value.allImageGenerationModels,
        value.allVideoGenerationModels,
        value.allDecisionModels,
        value.allTokenSamplers,
        value.allStopPatterns,
        value.allRetrievalConfigurations,
        value.allLanguageModelStrategies,
        value.allTextToSpeechModelStrategies,
        value.allSpeechToTextModelStrategies,
        value.allImageGenerationModelStrategies,
        value.allVideoGenerationModelStrategies,
        value.allDecisionModelStrategies,
        value.allProfiles,
        value.allExtensions,
        value.allMemories,
        value.allAccounts,
        value.allMultiplayerData,
        value.runningLanguageModels,
        value.runningTextToSpeechModels,
        value.runningSpeechToTextModels,
        value.runningImageGenerationModels,
        value.runningVideoGenerationModels,
        value.runningDecisionModels,
        value.allEntityFolders,
        value.onSaveEntityFolder,
        value.onDeleteEntityFolder,
        value.addToast,
    ]);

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