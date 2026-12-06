// src/frontend_src/components/AppModals.tsx

import { useMemo, useState, useEffect, useCallback } from 'react';
import type {
    Character, Context, Location, TokenSampler, StopPattern, RetrievalConfiguration,
    LanguageModel, TextToSpeechModel, SpeechToTextModel, ImageGenerationModel, VideoGenerationModel, DecisionModel,
    LanguageModelStrategy, TextToSpeechModelStrategy, SpeechToTextModelStrategy, ImageGenerationModelStrategy, VideoGenerationModelStrategy, DecisionModelStrategy,
    Profile, Extension, InteractionData, World, AudioTrack, PromptBlock,
    RawInteractionData, MultiplayerData, Account,
    cloudBackend, entityType
} from '../types';
import type { PendingJoinRequest } from '../hooks/useMultiplayerSync';
import type { ModalController } from '../hooks/useAppModals';
import type { EntityModalController } from '../hooks/useEntityModals';
import { useEntities } from '../contexts/EntitiesContext';
import { loadRawInteractionData } from '../storages/serverStorage';
import { isChatSaveable } from '../utilities/chatSaveHelper';

import { ManagerModal } from './ManagerModal';
import {
    renderLanguageModelSubtext,
    renderTextToSpeechModelSubtext,
    renderSpeechToTextModelSubtext,
    renderImageGenerationModelSubtext,
    renderVideoGenerationModelSubtext,
    renderDecisionModelSubtext,
    renderLanguageModelStrategySubtext,
    renderTextToSpeechModelStrategySubtext,
    renderSpeechToTextModelStrategySubtext,
    renderImageGenerationModelStrategySubtext,
    renderVideoGenerationModelStrategySubtext,
    renderDecisionModelStrategySubtext,
    renderProfileSubtext,
    renderInteractionDataSubtext,
    renderContextSubtext,
    renderLocationSubtext,
    renderExtensionSubtext,
} from './renderHelpers';

import { cloudBackends } from '../dictionaries/languageModelInformation';
import { useChatStore } from '../hooks/useChatStore';

import { CharacterEditorModal } from './CharacterEditorModal';
import { LanguageModelEditorModal } from './LanguageModelEditorModal';
import { TextToSpeechModelEditorModal } from './TextToSpeechModelEditorModal';
import { SpeechToTextModelEditorModal } from './SpeechToTextModelEditorModal';
import { ImageGenerationModelEditorModal } from './ImageGenerationModelEditorModal';
import { VideoGenerationModelEditorModal } from './VideoGenerationModelEditorModal';
import { DecisionModelEditorModal } from './DecisionModelEditorModal';
import { TokenSamplerEditorModal } from './TokenSamplerEditorModal';
import { PromptBlockEditorModal } from './PromptBlockEditorModal';
import { ContextEditorModal } from './ContextEditorModal';
import { LocationEditorModal } from './LocationEditorModal';
import { AudioTrackEditorModal } from './AudioTrackEditorModal';
import { StopPatternEditorModal } from './StopPatternEditorModal';
import { RetrievalConfigurationEditorModal } from './RetrievalConfigurationEditorModal';
import { LanguageModelStrategyEditorModal } from './LanguageModelStrategyEditorModal';
import { TextToSpeechModelStrategyEditorModal } from './TextToSpeechModelStrategyEditorModal';
import { SpeechToTextModelStrategyEditorModal } from './SpeechToTextModelStrategyEditorModal';
import { ImageGenerationModelStrategyEditorModal } from './ImageGenerationModelStrategyEditorModal';
import { VideoGenerationModelStrategyEditorModal } from './VideoGenerationModelStrategyEditorModal';
import { DecisionModelStrategyEditorModal } from './DecisionModelStrategyEditorModal';
import { ProfileEditorModal } from './ProfileEditorModal';
import { AccountEditorModal } from './AccountEditorModal';
import { MultiplayerEditorModal } from './MultiplayerEditorModal';
import { SettingsModal } from './SettingsModal';
import { JoinSessionModal } from './JoinSessionModal';
import { ModelUsageControlModal } from './ModelUsageControlModal';
import { GpuMonitorModal } from './GpuMonitorModal';
import { WorldEditorModal } from './WorldEditorModal';
import { ParticipantControlModal } from './ParticipantControlModal';
import { PromptGuideModal } from './PromptGuideModal';
import { AIRecommendationModal } from './AIRecommendationModal';
import { VoiceGenerationModal } from './VoiceGenerationModal';
import { RestrictionReductionModal } from './RestrictionReductionModal';
import { CharacterCardImportModal } from './CharacterCardImportModal';
import { DataImportModal } from './DataImportModal';
import { DataExportModal } from './DataExportModal';
import { DataManagerModal } from './DataManagerModal';
import { AlternateTimelinesModal } from './AlternateTimelinesModal';
import { InteractionDataInspectionModal } from './InteractionDataInspectionModal';
import { SuperSearchModal } from './SuperSearchModal';
import { ModelInferenceManagerModal } from './ModelInferenceManager';
import { voiceTranscriptionEngine } from '../services/VoiceTranscriptionEngine';
import { embeddingQueue } from '../services/EmbeddingQueue';

import { getCurrentLocationId, getReachableLocationsByCharacter } from '../utilities/locationLogic';

interface ApplicationModalsProperties {
    isMultiplayerClient?: boolean;
    modals?: Record<string, ModalController>;
    entityModals?: {
        getModalProperties: <T = any>(entityType: entityType) => EntityModalController<T>;
    };
    onSwitchChat: (identifier: string) => void;
    onDeleteInteractionData: (identifier: string) => void;
    onNewInteractionData: () => void;
    onRenameInteractionData: (identifier: string, name: string) => void;
    onDeleteCharacter: (identifier: string) => void;
    onLoadFullCharacter: (identifier: string) => Promise<Character | null>;
    onToggleParticipant: (identifier: string) => void;
    onSetProtagonist: (identifier: string) => void;
    onSaveCharacter: (character: Character) => void;
    onDeleteContext: (identifier: string) => void;
    onToggleContext: (identifier: string) => void;
    onSaveContext: (context: Context) => void;
    onDeleteLocation: (identifier: string) => void;
    onToggleLocation: (identifier: string) => void;
    onSaveLocation: (location: Location) => void;
    onMoveProtagonist?: (location: Location) => void;
    onDeleteAudioTrack: (identifier: string) => void;
    onToggleAudioTrack: (identifier: string) => void;
    onSaveAudioTrack: (audioTrack: AudioTrack) => void;
    onDeletePromptBlock: (identifier: string) => void;
    onDeleteModel: (identifier: string) => void;
    onToggleModelLoad: (identifier: string) => void;
    onDeleteTextToSpeechModel?: (identifier: string) => void;
    onToggleTextToSpeechModelLoad?: (identifier: string) => void;
    onDeleteSpeechToTextModel?: (identifier: string) => void;
    onToggleSpeechToTextModelLoad?: (identifier: string) => void;
    onDeleteImageGenerationModel: (identifier: string) => void;
    onToggleImageGenerationModelLoad: (identifier: string) => void;
    onDeleteVideoGenerationModel?: (identifier: string) => void;
    onToggleVideoGenerationModelLoad?: (identifier: string) => void;
    onDeleteDecisionModel?: (identifier: string) => void;
    onToggleDecisionModelLoad?: (identifier: string) => void;
    onDeleteTokenSampler: (identifier: string) => void;
    onDeleteStopPattern: (identifier: string) => void;
    onDeleteRetrievalConfiguration: (identifier: string) => void;
    onDeleteLanguageModelStrategy: (identifier: string) => void;
    onDeleteTextToSpeechModelStrategy?: (identifier: string) => void;
    onDeleteSpeechToTextModelStrategy?: (identifier: string) => void;
    onDeleteImageGenerationModelStrategy?: (identifier: string) => void;
    onDeleteVideoGenerationModelStrategy?: (identifier: string) => void;
    onDeleteDecisionModelStrategy?: (identifier: string) => void;
    onActivateLanguageModelStrategy: (identifier: string) => void;
    onActivateTextToSpeechModelStrategy?: (identifier: string) => void;
    onActivateSpeechToTextModelStrategy?: (identifier: string) => void;
    onActivateImageGenerationModelStrategy?: (identifier: string) => void;
    onActivateVideoGenerationModelStrategy?: (identifier: string) => void;
    onActivateDecisionModelStrategy?: (identifier: string) => void;
    onDeleteProfile: (identifier: string) => void;
    onActivateProfile: (identifier: string) => void;
    onSaveProfile: (profile: Profile) => void;
    onDeleteExtension: (identifier: string) => void;
    onToggleExtension: (identifier: string) => void;
    onSaveWorld: (world: World) => void;
    onToggleWorlds?: (worlds: World[]) => void;
    onDeleteWorld: (identifier: string) => void;
    onDeleteMemory: (identifier: string) => void;
    onDeleteAccount: (identifier: string) => void;
    onToggleAccount: (identifier: string) => void;
    onDeleteMultiplayerData: (identifier: string) => void;
    onJoinSession: (sessionId: string, password: string, requestedCharacterIdentifier: string | null, requestedCharacterData: Character | null) => void;
    onUpdateInteractionData: (data: InteractionData) => void;
    onForceFirstMessage: (character: Character) => void;
    onSendCustomMessage: (character: Character, text: string) => void;
    onInjectCustomMessage: (character: Character, text: string) => void;
    onInjectFirstMessage: (character: Character) => void;
    onImportComplete: () => void;
    ensureChatsLoaded: () => void;
    pendingJoinRequests?: PendingJoinRequest[];
    onAcceptJoinRequest?: (accountId: string) => void;
    onRejectJoinRequest?: (accountId: string) => void;
}

type ChatShellWithIdentifier = RawInteractionData & { id: string };

function deriveLocalProtagonistId(
    interactionData: InteractionData | null,
    multiplayerData: MultiplayerData | null,
    currentAccountId: string | null,
): string | null {
    if (!interactionData) return null;
    if (multiplayerData && currentAccountId) {
        const protagonistCharacterIdentifier = multiplayerData.multiplayerDataAccountConfigurations?.[currentAccountId]?.protagonistCharacterId;
        if (protagonistCharacterIdentifier) {
            const isProtagonist = interactionData.protagonistIds?.includes(protagonistCharacterIdentifier);
            const isParticipant = interactionData.participants?.some(p => p.id === protagonistCharacterIdentifier);
            if (isProtagonist || isParticipant) return protagonistCharacterIdentifier;
        }
    }
    if (interactionData.protagonistIds && interactionData.protagonistIds.length > 0) {
        return interactionData.protagonistIds[0];
    }
    return interactionData.participants?.[0]?.id ?? null;
}

export function AppModals({
    isMultiplayerClient = false,
    onSwitchChat,
    onDeleteInteractionData,
    onNewInteractionData,
    onRenameInteractionData,
    onDeleteCharacter,
    onLoadFullCharacter,
    onToggleParticipant,
    onSetProtagonist,
    onSaveCharacter,
    onDeleteContext,
    onToggleContext,
    onSaveContext,
    onDeleteLocation,
    onToggleLocation,
    onSaveLocation,
    onMoveProtagonist,
    onDeleteAudioTrack,
    onToggleAudioTrack,
    onSaveAudioTrack,
    onDeletePromptBlock,
    onDeleteModel,
    onToggleModelLoad,
    onDeleteTextToSpeechModel,
    onToggleTextToSpeechModelLoad,
    onDeleteSpeechToTextModel,
    onToggleSpeechToTextModelLoad,
    onDeleteImageGenerationModel,
    onToggleImageGenerationModelLoad,
    onDeleteVideoGenerationModel,
    onToggleVideoGenerationModelLoad,
    onDeleteDecisionModel,
    onToggleDecisionModelLoad,
    onDeleteTokenSampler,
    onDeleteStopPattern,
    onDeleteRetrievalConfiguration,
    onDeleteLanguageModelStrategy,
    onDeleteTextToSpeechModelStrategy,
    onDeleteSpeechToTextModelStrategy,
    onDeleteImageGenerationModelStrategy,
    onDeleteVideoGenerationModelStrategy,
    onDeleteDecisionModelStrategy,
    onActivateLanguageModelStrategy,
    onActivateTextToSpeechModelStrategy,
    onActivateSpeechToTextModelStrategy,
    onActivateImageGenerationModelStrategy,
    onActivateVideoGenerationModelStrategy,
    onActivateDecisionModelStrategy,
    onDeleteProfile,
    onActivateProfile,
    onSaveProfile,
    onDeleteExtension,
    onToggleExtension,
    onSaveWorld,
    onToggleWorlds,
    onDeleteWorld,
    onDeleteMemory,
    onDeleteAccount,
    onToggleAccount,
    onDeleteMultiplayerData,
    onJoinSession,
    onUpdateInteractionData,
    onForceFirstMessage,
    onSendCustomMessage,
    onInjectCustomMessage,
    onInjectFirstMessage,
    onImportComplete,
    ensureChatsLoaded,
    pendingJoinRequests,
    onAcceptJoinRequest,
    onRejectJoinRequest,
}: ApplicationModalsProperties) {
    const {
        modals,
        entityModals,
        allRawInteractionDataShells,
        allCharacters,
        allContexts,
        allLocations,
        allAudioTracks,
        allPromptBlocks,
        allWorlds,
        allLanguageModels,
        allTextToSpeechModels,
        allSpeechToTextModels,
        allImageGenerationModels,
        allVideoGenerationModels,
        allDecisionModels,
        allTokenSamplers,
        allStopPatterns,
        allRetrievalConfigurations,
        allLanguageModelStrategies,
        allTextToSpeechModelStrategies,
        allSpeechToTextModelStrategies,
        allImageGenerationModelStrategies,
        allVideoGenerationModelStrategies,
        allDecisionModelStrategies,
        allProfiles,
        allExtensions,
        allMemories,
        allAccounts,
        allMultiplayerData,
        runningLanguageModels,
        runningTextToSpeechModels,
        runningSpeechToTextModels,
        runningImageGenerationModels,
        runningVideoGenerationModels,
        runningDecisionModels,
        allEntityFolders,
        onSaveEntityFolder,
        onDeleteEntityFolder,
        addToast,
    } = useEntities();

    const interactionData = useChatStore(state => state.interactionData);
    const activeLanguageModelStrategy = useChatStore(state => (state as any).activeLanguageModelStrategy ?? null) as LanguageModelStrategy | null;
    const activeTextToSpeechModelStrategy = useChatStore(state => (state as any).activeTextToSpeechModelStrategy ?? null) as TextToSpeechModelStrategy | null;
    const activeSpeechToTextModelStrategy = useChatStore(state => (state as any).activeSpeechToTextModelStrategy ?? null) as SpeechToTextModelStrategy | null;
    const activeImageGenerationModelStrategy = useChatStore(state => (state as any).activeImageGenerationModelStrategy ?? null) as ImageGenerationModelStrategy | null;
    const activeVideoGenerationModelStrategy = useChatStore(state => (state as any).activeVideoGenerationModelStrategy ?? null) as VideoGenerationModelStrategy | null;
    const activeDecisionModelStrategy = useChatStore(state => (state as any).activeDecisionModelStrategy ?? null) as DecisionModelStrategy | null;

    const selectedLanguageModelId = useChatStore(state => state.selectedLanguageModel?.id ?? state.selectedLanguageModelId ?? null);
    const selectedTextToSpeechModelId = useChatStore(state => (state as any).selectedTextToSpeechModel?.id ?? (state as any).selectedTextToSpeechModelId ?? null);
    const selectedSpeechToTextModelId = useChatStore(state => (state as any).selectedSpeechToTextModel?.id ?? (state as any).selectedSpeechToTextModelId ?? null);
    const selectedImageGenerationModelId = useChatStore(state => state.selectedImageGenerationModel?.id ?? state.selectedImageGenerationModelId ?? null);
    const selectedVideoGenerationModelId = useChatStore(state => (state as any).selectedVideoGenerationModel?.id ?? (state as any).selectedVideoGenerationModelId ?? null);
    const selectedDecisionModelId = useChatStore(state => (state as any).selectedDecisionModel?.id ?? (state as any).selectedDecisionModelId ?? null);

    const selectedLanguageModelStrategyId = useChatStore(state => (state as any).selectedLanguageModelStrategyId ?? activeLanguageModelStrategy?.id ?? null) as string | null;
    const selectedTextToSpeechModelStrategyId = useChatStore(state => (state as any).selectedTextToSpeechModelStrategyId ?? activeTextToSpeechModelStrategy?.id ?? null) as string | null;
    const selectedSpeechToTextModelStrategyId = useChatStore(state => (state as any).selectedSpeechToTextModelStrategyId ?? activeSpeechToTextModelStrategy?.id ?? null) as string | null;
    const selectedImageGenerationModelStrategyId = useChatStore(state => (state as any).selectedImageGenerationModelStrategyId ?? activeImageGenerationModelStrategy?.id ?? null) as string | null;
    const selectedVideoGenerationModelStrategyId = useChatStore(state => (state as any).selectedVideoGenerationModelStrategyId ?? activeVideoGenerationModelStrategy?.id ?? null) as string | null;
    const selectedDecisionModelStrategyId = useChatStore(state => (state as any).selectedDecisionModelStrategyId ?? activeDecisionModelStrategy?.id ?? null) as string | null;

    const currentAccountId = useChatStore(state => state.currentAccountId);
    const multiplayerData = useChatStore(state => state.multiplayerData);

    const characterModalProperties = entityModals.getModalProperties<Character>('character');
    const contextModalProperties = entityModals.getModalProperties<Context>('context');
    const locationModalProperties = entityModals.getModalProperties<Location>('location');
    const audioTrackModalProperties = entityModals.getModalProperties<AudioTrack>('audioTrack');
    const worldModalProperties = entityModals.getModalProperties<World>('world');
    const languageModelModalProperties = entityModals.getModalProperties<LanguageModel>('languageModel');
    const textToSpeechModelModalProperties = entityModals.getModalProperties<TextToSpeechModel>('textToSpeechModel');
    const speechToTextModelModalProperties = entityModals.getModalProperties<SpeechToTextModel>('speechToTextModel');
    const imageGenerationModelModalProperties = entityModals.getModalProperties<ImageGenerationModel>('imageGenerationModel');
    const videoGenerationModelModalProperties = entityModals.getModalProperties<VideoGenerationModel>('videoGenerationModel');
    const decisionModelModalProperties = entityModals.getModalProperties<DecisionModel>('decisionModel');
    const tokenSamplerModalProperties = entityModals.getModalProperties<TokenSampler>('tokenSampler');
    const promptBlockModalProperties = entityModals.getModalProperties<PromptBlock>('promptBlock');
    const stopPatternModalProperties = entityModals.getModalProperties<StopPattern>('stopPattern');
    const retrievalConfigurationModalProperties = entityModals.getModalProperties<RetrievalConfiguration>('retrievalConfiguration');
    const languageModelStrategyModalProperties = entityModals.getModalProperties<LanguageModelStrategy>('languageModelStrategy');
    const textToSpeechModelStrategyModalProperties = entityModals.getModalProperties<TextToSpeechModelStrategy>('textToSpeechModelStrategy');
    const speechToTextModelStrategyModalProperties = entityModals.getModalProperties<SpeechToTextModelStrategy>('speechToTextModelStrategy');
    const imageGenerationModelStrategyModalProperties = entityModals.getModalProperties<ImageGenerationModelStrategy>('imageGenerationModelStrategy');
    const videoGenerationModelStrategyModalProperties = entityModals.getModalProperties<VideoGenerationModelStrategy>('videoGenerationModelStrategy');
    const decisionModelStrategyModalProperties = entityModals.getModalProperties<DecisionModelStrategy>('decisionModelStrategy');
    const profileModalProperties = entityModals.getModalProperties<Profile>('profile');
    const accountModalProperties = entityModals.getModalProperties<Account>('account');
    const multiplayerDataModalProperties = entityModals.getModalProperties<MultiplayerData>('multiplayerData');

    const localProtagonistId = useMemo(
        () => deriveLocalProtagonistId(interactionData, multiplayerData, currentAccountId),
        [interactionData, multiplayerData, currentAccountId],
    );

    const localProtagonist = useMemo(() => {
        if (!interactionData || !localProtagonistId) return null;
        return interactionData.participants?.find(p => p.id === localProtagonistId)
            ?? allCharacters.find(c => c.id === localProtagonistId)
            ?? null;
    }, [interactionData, localProtagonistId, allCharacters]);

    const localProtagonistLocationId = useMemo(() => {
        if (!interactionData || !localProtagonist) return undefined;
        return getCurrentLocationId(interactionData, localProtagonist);
    }, [interactionData, localProtagonist]);

    const reachableLocationIds = useMemo(() => {
        if (!interactionData || !localProtagonist) return undefined;
        const reachable = getReachableLocationsByCharacter(interactionData, localProtagonist);
        return new Set(reachable.map(l => l.id));
    }, [interactionData, localProtagonist]);

    const [aiCharacterSaveRedirect, setAiCharacterSaveRedirect] = useState<((character: Character) => void) | null>(null);
    const [aiPromptBlockSaveRedirect, setAiPromptBlockSaveRedirect] = useState<((promptBlock: PromptBlock) => void) | null>(null);
    const [aiProfileSaveRedirect, setAiProfileSaveRedirect] = useState<((profile: Profile) => void) | null>(null);
    const [inspectionStack, setInspectionStack] = useState<InteractionData[]>([]);

    const handleSaveCharacterWithEmbeddings = useCallback(async (character: Character) => {
        await onSaveCharacter(character);
        
        const tasks: Array<{ type: 'knowledge' | 'dialogue' | 'starter' | 'memory', id: string, text: string, chatId?: string }> = [];
        
        if (character.useEmbeddingModelForKnowledgePrompts && character.knowledgePrompts) {
            for (const kp of character.knowledgePrompts) {
                if (kp.textContent && !kp.embedding) tasks.push({ type: 'knowledge', id: kp.id, text: kp.textContent });
            }
        }
        if (character.useEmbeddingModelForDialoguePrompts && character.dialoguePrompts) {
            for (const dp of character.dialoguePrompts) {
                if (dp.textContent && !dp.embedding) tasks.push({ type: 'dialogue', id: dp.id, text: dp.textContent });
            }
        }
        if (character.useEmbeddingModelForStarterPrompts && character.starterPrompts) {
            for (const sp of character.starterPrompts) {
                if (sp.textContent && !sp.embedding) tasks.push({ type: 'starter', id: sp.id, text: sp.textContent });
            }
        }
        if (character.useEmbeddingModelForMemories && character.memories) {
            for (const [chatId, mems] of Object.entries(character.memories)) {
                for (const mem of mems) {
                    if (mem.textContent && !mem.embedding) tasks.push({ type: 'memory', id: mem.id, text: mem.textContent, chatId });
                }
            }
        }
        
        if (tasks.length === 0) return;
        
        addToast(`🧠 Generating ${tasks.length} embeddings in background...`, 'info');
        
        const updatedCharacter = JSON.parse(JSON.stringify(character)) as Character;
        let completed = 0;
        
        for (const task of tasks) {
            const embedding = await embeddingQueue.enqueue(task.id, task.text);
            if (embedding) {
                if (task.type === 'knowledge' && updatedCharacter.knowledgePrompts) {
                    updatedCharacter.knowledgePrompts = updatedCharacter.knowledgePrompts.map(kp => 
                        kp.id === task.id ? { ...kp, embedding } : kp
                    );
                } else if (task.type === 'dialogue' && updatedCharacter.dialoguePrompts) {
                    updatedCharacter.dialoguePrompts = updatedCharacter.dialoguePrompts.map(dp => 
                        dp.id === task.id ? { ...dp, embedding } : dp
                    );
                } else if (task.type === 'starter' && updatedCharacter.starterPrompts) {
                    updatedCharacter.starterPrompts = updatedCharacter.starterPrompts.map(sp => 
                        sp.id === task.id ? { ...sp, embedding } : sp
                    );
                } else if (task.type === 'memory' && updatedCharacter.memories && task.chatId) {
                    updatedCharacter.memories[task.chatId] = updatedCharacter.memories[task.chatId].map(mem => 
                        mem.id === task.id ? { ...mem, embedding } : mem
                    );
                }
                completed++;
            }
        }
        
        if (completed > 0) {
            await onSaveCharacter(updatedCharacter);
            addToast(`✅ Generated ${completed} embeddings for ${character.name}`, 'success');
        }
    }, [onSaveCharacter, addToast]);

    const handleBackgroundVoiceTranscribe = useCallback((characterId: string, file: File, language?: string) => {
        addToast("Transcribing voice in background...", 'info');
        
        voiceTranscriptionEngine.enqueueTranscription(characterId, file, language)
            .then(result => {
                if (result.success && result.voiceFilename) {
                    const character = allCharacters.find(c => c.id === characterId);
                    if (character) {
                        const updatedCharacter: Character = {
                            ...character,
                            voice: {
                                voiceFilename: result.voiceFilename,
                                textContent: result.transcript || '',
                                language: result.language
                            }
                        };
                        onSaveCharacter(updatedCharacter); 
                    }
                    addToast('✅ Voice transcribed and saved!', 'success');
                } else {
                    addToast('❌ Voice transcription failed.', 'error');
                }
            })
            .catch(err => {
                console.error('[AppModals] Background voice transcribe failed:', err);
                addToast(`❌ Transcription error: ${err.message}`, 'error');
            });
    }, [addToast, allCharacters, onSaveCharacter]);

    const currentWorldIds = useMemo(() => {
        return interactionData?.worldIds || [];
    }, [interactionData]);

    const handleToggleWorld = useCallback((worldId: string) => {
        const isCurrentlyActive = currentWorldIds.includes(worldId);
        const nextWorldIds: string[] = isCurrentlyActive
            ? currentWorldIds.filter((id: string) => id !== worldId)
            : [...currentWorldIds, worldId];

        const nextWorlds = allWorlds.filter(w => nextWorldIds.includes(w.id));
        onToggleWorlds?.(nextWorlds);

        if (isCurrentlyActive) {
            addToast('Removed world contents from session.', 'info');
        } else {
            const added = allWorlds.find(w => w.id === worldId);
            addToast(`Loaded world "${added?.name || 'Untitled'}" into session.`, 'success');
        }
    }, [currentWorldIds, allWorlds, onToggleWorlds, addToast]);

    const chatShellsWithIdentifiers = useMemo(() => {
        const list = allRawInteractionDataShells.filter((shell): shell is ChatShellWithIdentifier => !!shell.id);
        if (isChatSaveable(interactionData) && interactionData?.id && !list.some(shell => shell.id === interactionData.id)) {
            list.unshift({
                id: interactionData.id,
                name: interactionData.name || 'Untitled Session',
                firstCreatedTimestamp: interactionData.firstCreatedTimestamp,
                lastUpdatedTimestamp: interactionData.lastUpdatedTimestamp,
                numberOfMessages: interactionData.numberOfMessages ?? 0,
                parentInteractionDataId: interactionData.parentInteractionDataId ?? null,
                parentMessageId: interactionData.parentMessageId ?? null,
                protagonistIds: interactionData.protagonistIds ?? [],
                participantIds: interactionData.participants?.map(p => p.id) ?? [],
                contextIds: interactionData.contexts?.map(c => c.id) ?? [],
                locationIds: interactionData.locations?.map(l => l.id) ?? [],
                audioTrackIds: interactionData.audioTracks?.map(a => a.id) ?? [],
                currentWorldIds: interactionData.worldIds ?? [],
                profileId: interactionData.profile?.id,
            } as unknown as ChatShellWithIdentifier);
        }
        return list;
    }, [allRawInteractionDataShells, interactionData]);

    const strategyModelIds = useMemo(() => {
        const set = new Set<string>();
        if (activeLanguageModelStrategy) {
            for (const modelId of (activeLanguageModelStrategy.languageModelIds || [])) {
                set.add(modelId);
            }
        }
        return set;
    }, [activeLanguageModelStrategy]);

    const textToSpeechStrategyModelIds = useMemo(() => {
        const set = new Set<string>();
        if (activeTextToSpeechModelStrategy) {
            for (const modelId of (activeTextToSpeechModelStrategy.textToSpeechModelIds || [])) {
                set.add(modelId);
            }
        }
        return set;
    }, [activeTextToSpeechModelStrategy]);

    const speechToTextStrategyModelIds = useMemo(() => {
        const set = new Set<string>();
        if (activeSpeechToTextModelStrategy) {
            for (const modelId of (activeSpeechToTextModelStrategy.speechToTextModelIds || [])) {
                set.add(modelId);
            }
        }
        return set;
    }, [activeSpeechToTextModelStrategy]);

    const imageStrategyModelIds = useMemo(() => {
        const set = new Set<string>();
        if (activeImageGenerationModelStrategy) {
            for (const modelId of (activeImageGenerationModelStrategy.imageGenerationModelIds || [])) {
                set.add(modelId);
            }
        }
        return set;
    }, [activeImageGenerationModelStrategy]);

    const videoStrategyModelIds = useMemo(() => {
        const set = new Set<string>();
        if (activeVideoGenerationModelStrategy) {
            for (const modelId of (activeVideoGenerationModelStrategy.videoGenerationModelIds || [])) {
                set.add(modelId);
            }
        }
        return set;
    }, [activeVideoGenerationModelStrategy]);

    const decisionStrategyModelIds = useMemo(() => {
        const set = new Set<string>();
        if (activeDecisionModelStrategy) {
            for (const modelId of (activeDecisionModelStrategy.decisionModelIds || [])) {
                set.add(modelId);
            }
        }
        return set;
    }, [activeDecisionModelStrategy]);

    const isAdministrator = useMemo(() => {
        if (!multiplayerData || !currentAccountId) return false;
        return multiplayerData.multiplayerDataAccountConfigurations?.[currentAccountId]?.isAdministrator;
    }, [multiplayerData, currentAccountId]);

    const hosterOwnedCharacters = useMemo(() => {
        if (!isMultiplayerClient || !interactionData) return undefined;
        const seen = new Set<string>();
        const res: Character[] = [];
        for (const p of (interactionData.participants || [])) {
            if (p?.id && !seen.has(p.id)) {
                seen.add(p.id);
                res.push(p);
            }
        }
        return res;
    }, [isMultiplayerClient, interactionData]);

    const hosterOwnedContexts = useMemo(() => isMultiplayerClient ? interactionData?.contexts : undefined, [isMultiplayerClient, interactionData]);
    const hosterOwnedLocations = useMemo(() => isMultiplayerClient ? interactionData?.locations : undefined, [isMultiplayerClient, interactionData]);
    const hosterOwnedAudioTracks = useMemo(() => isMultiplayerClient ? interactionData?.audioTracks : undefined, [isMultiplayerClient, interactionData]);

    useEffect(() => {
        if (modals.interactionDataList.isOpen) {
            ensureChatsLoaded();
        }
    }, [modals.interactionDataList.isOpen, ensureChatsLoaded]);

    const handleOpenInteractionDataInspectionModal = useCallback(async (chatId: string) => {
        if (interactionData && interactionData.id === chatId) {
            setInspectionStack([interactionData]);
            modals.chatInspection?.onOpen();
            return;
        }

        const loaded = await loadRawInteractionData(chatId, allCharacters);
        if (!loaded) { 
            addToast('Failed to load session for inspection.', 'error'); 
            return; 
        }
        setInspectionStack([loaded]);
        modals.chatInspection?.onOpen();
    }, [interactionData, allCharacters, addToast, modals.chatInspection]);

    const handleInspectParentInteractionData = useCallback(async (parentId: string): Promise<InteractionData> => {
        if (interactionData && interactionData.id === parentId) {
            return interactionData;
        }
        const loaded = await loadRawInteractionData(parentId, allCharacters);
        if (!loaded) throw new Error(`Failed to load parent session ${parentId}`);
        return loaded;
    }, [interactionData, allCharacters]);

    return (
        <>
            {/* ─── Tool / Utility Modals ─── */}
            {modals.settings.isOpen && (
                <SettingsModal
                    onClose={modals.settings.onClose}
                    onOpenModelUsageControl={modals.modelUsageControl.onOpen}
                    onOpenParticipantControl={modals.participantControl.onOpen}
                    onOpenAlternateTimelines={modals.alternateTimelines.onOpen}
                    onOpenPromptGuide={modals.promptGuide.onOpen}
                    onOpenAIRecommendation={modals.aiRecommendation.onOpen}
                    onOpenVoiceGeneration={modals.voiceGeneration.onOpen}
                    onOpenRestrictionReduction={modals.restrictionReduction.onOpen}
                    onOpenImportCharacterCard={modals.cardImport.onOpen}
                    onOpenImportData={modals.importData.onOpen}
                    onOpenExportData={modals.exportData.onOpen}
                    onOpenDataManager={modals.dataManager.onOpen}
                    onOpenMultiplayerData={modals.multiplayerDataList.onOpen}
                    onOpenJoinSession={modals.joinSession.onOpen}
                    onOpenAccountData={modals.accountList.onOpen}
                    onOpenSuperSearch={modals.superSearch.onOpen}
                    onOpenGpuMonitor={modals.gpuMonitor.onOpen}
                    onOpenModelInferenceManager={modals.modelInferenceManager.onOpen}
                />
            )}

            {modals.interactionDataList.isOpen && (
                <ManagerModal
                    title="Sessions"
                    entityType={'interactionData' as entityType}
                    localLibraryItems={chatShellsWithIdentifiers}
                    onClose={modals.interactionDataList.onClose}
                    onSelect={(data) => handleOpenInteractionDataInspectionModal(data.id)}
                    onSelectItem={(data) => { onSwitchChat(data.id); modals.interactionDataList.onClose(); }}
                    onDelete={onDeleteInteractionData}
                    onCreateNew={onNewInteractionData}
                    renderSubtext={renderInteractionDataSubtext}
                    emptyMessage="No sessions found."
                    actionLabel="Delete"
                    activeItemId={interactionData?.id ?? null}
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.characterList.isOpen && (
                <ManagerModal
                    title="Characters"
                    entityType={'character' as entityType}
                    localLibraryItems={allCharacters}
                    hosterOwnedItems={hosterOwnedCharacters}
                    isAdministrator={isAdministrator}
                    onClose={modals.characterList.onClose}
                    onSelect={async (character: Character, isHosterItem: boolean) => { 
                        const isLocal = allCharacters.some(c => c.id === character.id);
                        const fullCharacter = (isLocal && character.languageModelTokenSampler) ? character : (isLocal ? await onLoadFullCharacter(character.id) : character);
                        characterModalProperties.onOpen(fullCharacter || character, isHosterItem); 
                    }}
                    onDelete={onDeleteCharacter}
                    onCreateNew={() => characterModalProperties.onOpen()}
                    renderSubtext={(character: Character) => character.description || 'No description'}
                    emptyMessage="No characters found."
                    actionLabel="Delete"
                    orderedListMode={true}
                    currentOrderIds={interactionData?.participants.map(participant => participant.id) || []}
                    onToggleOrder={onToggleParticipant}
                    onSelectItem={(character: Character) => onSetProtagonist(character.id)}
                    specialActionTooltip={(character: Character) => `set ${character.name} as the protagonist`}
                    selectedId={localProtagonistId ?? undefined}
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.contextList.isOpen && (
                <ManagerModal 
                    title="Contexts" 
                    entityType={'context' as entityType}
                    localLibraryItems={allContexts}
                    hosterOwnedItems={hosterOwnedContexts}
                    isAdministrator={isAdministrator}
                    onClose={modals.contextList.onClose}
                    onSelect={(context: Context, isHosterItem: boolean) => contextModalProperties.onOpen(context, isHosterItem)} 
                    onDelete={onDeleteContext} 
                    onCreateNew={() => contextModalProperties.onOpen()}
                    renderSubtext={renderContextSubtext} 
                    emptyMessage="No contexts found." 
                    actionLabel="Delete"
                    orderedListMode={true} 
                    currentOrderIds={interactionData?.contexts?.map(context => context.id) || []} 
                    onToggleOrder={onToggleContext} 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.locationList.isOpen && (
                <ManagerModal 
                    title="Locations" 
                    entityType={'location' as entityType}
                    localLibraryItems={allLocations}
                    hosterOwnedItems={hosterOwnedLocations}
                    isAdministrator={isAdministrator}
                    onClose={modals.locationList.onClose}
                    onSelect={(location: Location, isHosterItem: boolean) => locationModalProperties.onOpen(location, isHosterItem)} 
                    onDelete={onDeleteLocation} 
                    onCreateNew={() => locationModalProperties.onOpen()}
                    renderSubtext={renderLocationSubtext}
                    emptyMessage="No locations found." 
                    actionLabel="Delete" 
                    orderedListMode={true}
                    currentOrderIds={interactionData?.locations?.map(location => location.id) || []} 
                    onToggleOrder={onToggleLocation} 
                    selectedId={localProtagonistLocationId}
                    secondaryActiveIds={reachableLocationIds}
                    onSelectItem={onMoveProtagonist ? (location: Location) => onMoveProtagonist(location) : undefined}
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.audioTrackList.isOpen && (
                <ManagerModal 
                    title="Audio Tracks" 
                    entityType={'audioTrack' as entityType}
                    localLibraryItems={allAudioTracks}
                    hosterOwnedItems={hosterOwnedAudioTracks}
                    isAdministrator={isAdministrator}
                    onClose={modals.audioTrackList.onClose}
                    onSelect={(audioTrack: AudioTrack, isHosterItem: boolean) => audioTrackModalProperties.onOpen(audioTrack, isHosterItem)} 
                    onDelete={onDeleteAudioTrack} 
                    onCreateNew={() => audioTrackModalProperties.onOpen()}
                    renderSubtext={(audioTrack: AudioTrack) => `${audioTrack.audioCategory === 'ambient' ? '🌿' : audioTrack.audioCategory === 'music' ? '🎵' : '💥'} ${audioTrack.loop ? '🔁' : '▶️'} Vol: ${Math.round(audioTrack.volume * 100)}%${audioTrack.priority > 0 ? ` • ⬆${audioTrack.priority}` : ''}${audioTrack.locationBindings.length > 0 ? ` • 📍${audioTrack.locationBindings.length}` : ''}${audioTrack.contextBindings.length > 0 ? ` • 📜${audioTrack.contextBindings.length}` : ''}${audioTrack.characterBindings.length > 0 ? ` • 🎭${audioTrack.characterBindings.length}` : ''}`}
                    emptyMessage="No audio tracks found." 
                    actionLabel="Delete" 
                    orderedListMode={true} 
                    currentOrderIds={interactionData?.audioTracks?.map(track => track.id) || []} 
                    onToggleOrder={onToggleAudioTrack} 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.worldList.isOpen && (
                <ManagerModal 
                    title="Worlds" 
                    entityType={'world' as entityType}
                    localLibraryItems={allWorlds} 
                    onClose={modals.worldList.onClose}
                    onSelect={(world: World) => worldModalProperties.onOpen(world)} 
                    onDelete={onDeleteWorld} 
                    onCreateNew={() => worldModalProperties.onOpen()}
                    renderSubtext={(world: World) => {
                        const parts = [
                            world.characterIds.length > 0 ? `${world.characterIds.length} characters` : null,
                            world.contextIds.length > 0 ? `${world.contextIds.length} contexts` : null,
                            world.locationIds.length > 0 ? `${world.locationIds.length} locations` : null,
                            world.audioTrackIds?.length > 0 ? `${world.audioTrackIds.length} audios` : null,
                            world.profileId ? 'Has profile' : null,
                            world.description ? `— ${world.description}` : null,
                        ].filter(Boolean);
                        return parts.join(' • ');
                    }}
                    emptyMessage="No worlds saved yet." 
                    actionLabel="Delete"
                    orderedListMode={true}
                    currentOrderIds={currentWorldIds}
                    onToggleOrder={handleToggleWorld}
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.promptBlockList.isOpen && (
                <ManagerModal 
                    title="Prompt Blocks" 
                    entityType={'promptBlock' as entityType}
                    localLibraryItems={allPromptBlocks} 
                    onClose={modals.promptBlockList.onClose}
                    onSelect={(promptBlock: PromptBlock) => promptBlockModalProperties.onOpen(promptBlock)} 
                    onDelete={promptBlockModalProperties.onDelete} 
                    onCreateNew={() => promptBlockModalProperties.onOpen()}
                    renderSubtext={(promptBlock: PromptBlock) => `${promptBlock.textContent ? `📝 ${promptBlock.textContent.length} characters` : ''}${promptBlock.images.length > 0 ? ` • 🖼️ ${promptBlock.images.length}` : ''}${promptBlock.characterBindings.length > 0 ? ` • 🎭${promptBlock.characterBindings.length}` : ''}${promptBlock.contextBindings.length > 0 ? ` • 📜${promptBlock.contextBindings.length}` : ''}${promptBlock.locationBindings.length > 0 ? ` • 📍${promptBlock.locationBindings.length}` : ''}`}
                    emptyMessage="No prompt blocks found." 
                    actionLabel="Delete" 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.languageModelList.isOpen && (
                <ManagerModal 
                    title="Language Models" 
                    entityType={'languageModel' as entityType}
                    localLibraryItems={allLanguageModels} 
                    onClose={modals.languageModelList.onClose}
                    onSelect={(model: LanguageModel) => languageModelModalProperties.onOpen(model)} 
                    onDelete={onDeleteModel} 
                    onCreateNew={() => languageModelModalProperties.onOpen()}
                    renderSubtext={(model: LanguageModel) => renderLanguageModelSubtext(model, runningLanguageModels, selectedLanguageModelId)}
                    emptyMessage="No models available." 
                    actionLabel="Delete" 
                    orderedListMode={false}
                    selectedId={selectedLanguageModelId || undefined} 
                    secondaryActiveIds={strategyModelIds}
                    onSelectItem={(model: LanguageModel) => onToggleModelLoad(model.id)}
                    specialActionTooltip={(model: LanguageModel) => {
                        const modelStatus = runningLanguageModels[model.id];
                        const isCloud = !!model.apiKey && !!model.backend && cloudBackends.includes(model.backend as cloudBackend);
                        const inStrategy = strategyModelIds.has(model.id);
                        if (inStrategy && activeLanguageModelStrategy && selectedLanguageModelId !== model.id) return `★ In strategy "${activeLanguageModelStrategy.name}" — Click to select & override strategy`;
                        if (isCloud && selectedLanguageModelId === model.id) return '☁️ Cloud Model — Click to Deselect';
                        if (isCloud) return '☁️ Cloud Model — Click to Select (Overrides Strategy)';
                        if (modelStatus?.isRunning && modelStatus?.isIdle && selectedLanguageModelId === model.id) return '⏹ Stop & Deselect';
                        if (modelStatus?.isRunning && modelStatus?.isIdle) return '⏹ Stop Model';
                        if (modelStatus?.isRunning && !modelStatus?.isIdle) return '⏳ Loading...';
                        if (selectedLanguageModelId === model.id) return '✓ Already Selected — Click to Load';
                        return '▶ Load & Select Model (Overrides Strategy)';
                    }} 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.textToSpeechModelList?.isOpen && (
                <ManagerModal 
                    title="Text-To-Speech Models" 
                    entityType={'textToSpeechModel' as entityType}
                    localLibraryItems={allTextToSpeechModels} 
                    onClose={modals.textToSpeechModelList.onClose}
                    onSelect={(model: TextToSpeechModel) => textToSpeechModelModalProperties.onOpen(model)} 
                    onDelete={onDeleteTextToSpeechModel || (() => {})} 
                    onCreateNew={() => textToSpeechModelModalProperties.onOpen()}
                    renderSubtext={(model: TextToSpeechModel) => renderTextToSpeechModelSubtext(model, runningTextToSpeechModels ?? {}, selectedTextToSpeechModelId)}
                    emptyMessage="No text-to-speech models available." 
                    actionLabel="Delete" 
                    orderedListMode={false}
                    selectedId={selectedTextToSpeechModelId || undefined} 
                    secondaryActiveIds={textToSpeechStrategyModelIds}
                    onSelectItem={(model: TextToSpeechModel) => onToggleTextToSpeechModelLoad?.(model.id)}
                    specialActionTooltip={(model: TextToSpeechModel) => {
                        const modelStatus = runningTextToSpeechModels?.[model.id];
                        const isCloud = !!model.apiKey || (!!model.backend && cloudBackends.includes(model.backend as cloudBackend));
                        const inStrategy = textToSpeechStrategyModelIds.has(model.id);
                        if (inStrategy && activeTextToSpeechModelStrategy && selectedTextToSpeechModelId !== model.id) return `★ In strategy "${activeTextToSpeechModelStrategy.name}" — Click to select & override strategy`;
                        if (isCloud && selectedTextToSpeechModelId === model.id) return '☁️ Cloud Model — Click to Deselect';
                        if (isCloud) return '☁️ Cloud Model — Click to Select (Overrides Strategy)';
                        if (modelStatus?.isRunning && modelStatus?.isIdle && selectedTextToSpeechModelId === model.id) return '⏹ Stop & Deselect';
                        if (modelStatus?.isRunning && modelStatus?.isIdle) return '⏹ Stop Model';
                        if (modelStatus?.isRunning && !modelStatus?.isIdle) return '⏳ Loading...';
                        if (selectedTextToSpeechModelId === model.id) return '✓ Already Selected — Click to Load';
                        return '▶ Load & Select Model (Overrides Strategy)';
                    }} 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.speechToTextModelList?.isOpen && (
                <ManagerModal 
                    title="Speech-To-Text Models" 
                    entityType={'speechToTextModel' as entityType}
                    localLibraryItems={allSpeechToTextModels} 
                    onClose={modals.speechToTextModelList.onClose}
                    onSelect={(model: SpeechToTextModel) => speechToTextModelModalProperties.onOpen(model)} 
                    onDelete={onDeleteSpeechToTextModel || (() => {})} 
                    onCreateNew={() => speechToTextModelModalProperties.onOpen()}
                    renderSubtext={(model: SpeechToTextModel) => renderSpeechToTextModelSubtext(model, runningSpeechToTextModels ?? {}, selectedSpeechToTextModelId)}
                    emptyMessage="No speech-to-text models available." 
                    actionLabel="Delete" 
                    orderedListMode={false}
                    selectedId={selectedSpeechToTextModelId || undefined} 
                    secondaryActiveIds={speechToTextStrategyModelIds}
                    onSelectItem={(model: SpeechToTextModel) => onToggleSpeechToTextModelLoad?.(model.id)}
                    specialActionTooltip={(model: SpeechToTextModel) => {
                        const modelStatus = runningSpeechToTextModels?.[model.id];
                        const isCloud = !!model.apiKey || (!!model.backend && cloudBackends.includes(model.backend as cloudBackend));
                        const inStrategy = speechToTextStrategyModelIds.has(model.id);
                        if (inStrategy && activeSpeechToTextModelStrategy && selectedSpeechToTextModelId !== model.id) return `★ In strategy "${activeSpeechToTextModelStrategy.name}" — Click to select & override strategy`;
                        if (isCloud && selectedSpeechToTextModelId === model.id) return '☁️ Cloud Model — Click to Deselect';
                        if (isCloud) return '☁️ Cloud Model — Click to Select (Overrides Strategy)';
                        if (modelStatus?.isRunning && modelStatus?.isIdle && selectedSpeechToTextModelId === model.id) return '⏹ Stop & Deselect';
                        if (modelStatus?.isRunning && modelStatus?.isIdle) return '⏹ Stop Model';
                        if (modelStatus?.isRunning && !modelStatus?.isIdle) return '⏳ Loading...';
                        if (selectedSpeechToTextModelId === model.id) return '✓ Already Selected — Click to Load';
                        return '▶ Load & Select Model (Overrides Strategy)';
                    }} 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.imageGenerationModelList.isOpen && (
                <ManagerModal 
                    title="Image Models" 
                    entityType={'imageGenerationModel' as entityType}
                    localLibraryItems={allImageGenerationModels} 
                    onClose={modals.imageGenerationModelList.onClose}
                    onSelect={(model: ImageGenerationModel) => imageGenerationModelModalProperties.onOpen(model)} 
                    onDelete={onDeleteImageGenerationModel} 
                    onCreateNew={() => imageGenerationModelModalProperties.onOpen()}
                    renderSubtext={(model: ImageGenerationModel) => renderImageGenerationModelSubtext(model, runningImageGenerationModels, selectedImageGenerationModelId)}
                    emptyMessage="No models available." 
                    actionLabel="Delete" 
                    orderedListMode={false}
                    selectedId={selectedImageGenerationModelId || undefined} 
                    secondaryActiveIds={imageStrategyModelIds}
                    onSelectItem={(model: ImageGenerationModel) => onToggleImageGenerationModelLoad(model.id)}
                    specialActionTooltip={(model: ImageGenerationModel) => {
                        const modelStatus = runningImageGenerationModels[model.id];
                        const isCloud = !!model.apiKey && !!model.backend && cloudBackends.includes(model.backend as cloudBackend);
                        const inStrategy = imageStrategyModelIds.has(model.id);
                        if (inStrategy && activeImageGenerationModelStrategy && selectedImageGenerationModelId !== model.id) return `★ In strategy "${activeImageGenerationModelStrategy.name}" — Click to select & override strategy`;
                        if (isCloud && selectedImageGenerationModelId === model.id) return '☁️ Cloud Model — Click to Deselect';
                        if (isCloud) return '☁️ Cloud Model — Click to Select (Overrides Strategy)';
                        if (modelStatus?.isRunning && modelStatus?.isIdle && selectedImageGenerationModelId === model.id) return '⏹ Stop & Deselect';
                        if (modelStatus?.isRunning && modelStatus?.isIdle) return '⏹ Stop Model';
                        if (modelStatus?.isRunning && !modelStatus?.isIdle) return '⏳ Loading...';
                        if (selectedImageGenerationModelId === model.id) return '✓ Already Selected — Click to Load';
                        return '▶ Load & Select Model (Overrides Strategy)';
                    }} 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.videoGenerationModelList?.isOpen && (
                <ManagerModal 
                    title="Video Models" 
                    entityType={'videoGenerationModel' as entityType}
                    localLibraryItems={allVideoGenerationModels} 
                    onClose={modals.videoGenerationModelList.onClose}
                    onSelect={(model: VideoGenerationModel) => videoGenerationModelModalProperties.onOpen(model)} 
                    onDelete={onDeleteVideoGenerationModel || (() => {})} 
                    onCreateNew={() => videoGenerationModelModalProperties.onOpen()}
                    renderSubtext={(model: VideoGenerationModel) => renderVideoGenerationModelSubtext(model, runningVideoGenerationModels ?? {}, selectedVideoGenerationModelId)}
                    emptyMessage="No video models available." 
                    actionLabel="Delete" 
                    orderedListMode={false}
                    selectedId={selectedVideoGenerationModelId || undefined} 
                    secondaryActiveIds={videoStrategyModelIds}
                    onSelectItem={(model: VideoGenerationModel) => onToggleVideoGenerationModelLoad?.(model.id)}
                    specialActionTooltip={(model: VideoGenerationModel) => {
                        const modelStatus = runningVideoGenerationModels?.[model.id];
                        const isCloud = !!model.apiKey || (!!model.backend && cloudBackends.includes(model.backend as cloudBackend));
                        const inStrategy = videoStrategyModelIds.has(model.id);
                        if (inStrategy && activeVideoGenerationModelStrategy && selectedVideoGenerationModelId !== model.id) return `★ In strategy "${activeVideoGenerationModelStrategy.name}" — Click to select & override strategy`;
                        if (isCloud && selectedVideoGenerationModelId === model.id) return '☁️ Cloud Model — Click to Deselect';
                        if (isCloud) return '☁️ Cloud Model — Click to Select (Overrides Strategy)';
                        if (modelStatus?.isRunning && modelStatus?.isIdle && selectedVideoGenerationModelId === model.id) return '⏹ Stop & Deselect';
                        if (modelStatus?.isRunning && modelStatus?.isIdle) return '⏹ Stop Model';
                        if (modelStatus?.isRunning && !modelStatus?.isIdle) return '⏳ Loading...';
                        if (selectedVideoGenerationModelId === model.id) return '✓ Already Selected — Click to Load';
                        return '▶ Load & Select Model (Overrides Strategy)';
                    }} 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.decisionModelList?.isOpen && (
                <ManagerModal 
                    title="Decision Models" 
                    entityType={'decisionModel' as entityType}
                    localLibraryItems={allDecisionModels} 
                    onClose={modals.decisionModelList.onClose}
                    onSelect={(model: DecisionModel) => decisionModelModalProperties.onOpen(model)} 
                    onDelete={onDeleteDecisionModel || (() => {})} 
                    onCreateNew={() => decisionModelModalProperties.onOpen()}
                    renderSubtext={(model: DecisionModel) => renderDecisionModelSubtext(model, runningDecisionModels ?? {}, selectedDecisionModelId)}
                    emptyMessage="No decision models available." 
                    actionLabel="Delete" 
                    orderedListMode={false}
                    selectedId={selectedDecisionModelId || undefined} 
                    secondaryActiveIds={decisionStrategyModelIds}
                    onSelectItem={(model: DecisionModel) => onToggleDecisionModelLoad?.(model.id)}
                    specialActionTooltip={(model: DecisionModel) => {
                        const modelStatus = runningDecisionModels?.[model.id];
                        const isCloud = !!model.apiKey || (!!model.backend && cloudBackends.includes(model.backend as cloudBackend));
                        const inStrategy = decisionStrategyModelIds.has(model.id);
                        if (inStrategy && activeDecisionModelStrategy && selectedDecisionModelId !== model.id) return `★ In strategy "${activeDecisionModelStrategy.name}" — Click to select & override strategy`;
                        if (isCloud && selectedDecisionModelId === model.id) return '☁️ Cloud Model — Click to Deselect';
                        if (isCloud) return '☁️ Cloud Model — Click to Select (Overrides Strategy)';
                        if (modelStatus?.isRunning && modelStatus?.isIdle && selectedDecisionModelId === model.id) return '⏹ Stop & Deselect';
                        if (modelStatus?.isRunning && modelStatus?.isIdle) return '⏹ Stop Model';
                        if (modelStatus?.isRunning && !modelStatus?.isIdle) return '⏳ Loading...';
                        if (selectedDecisionModelId === model.id) return '✓ Already Selected — Click to Load';
                        return '▶ Load & Select Model (Overrides Strategy)';
                    }} 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.tokenSamplerList.isOpen && (
                <ManagerModal 
                    title="Token Samplers" 
                    entityType={'tokenSampler' as entityType}
                    localLibraryItems={allTokenSamplers} 
                    onClose={modals.tokenSamplerList.onClose}
                    onSelect={(tokenSampler: TokenSampler) => tokenSamplerModalProperties.onOpen(tokenSampler)} 
                    onDelete={onDeleteTokenSampler} 
                    onCreateNew={() => tokenSamplerModalProperties.onOpen()}
                    renderSubtext={(tokenSampler: TokenSampler) => `Temp: ${tokenSampler?.parameters?.temperature}, TopP: ${tokenSampler?.parameters?.top_p}, Tokens: ${tokenSampler?.maximumNumberOfTokens}`}
                    emptyMessage="No Token Samplers found." 
                    actionLabel="Delete" 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.stopPatternList.isOpen && (
                <ManagerModal 
                    title="Stop Patterns" 
                    entityType={'stopPattern' as entityType}
                    localLibraryItems={allStopPatterns} 
                    onClose={modals.stopPatternList.onClose}
                    onSelect={(stopPattern: StopPattern) => stopPatternModalProperties.onOpen(stopPattern)} 
                    onDelete={onDeleteStopPattern} 
                    onCreateNew={() => stopPatternModalProperties.onOpen()}
                    renderSubtext={(stopPattern: StopPattern) => {
                        const hasActivationTriggers = (stopPattern.regularExpressionActivationTriggers?.length ?? 0) > 0;
                        return (<span style={{ fontFamily: 'monospace', whiteSpace: 'pre-wrap', wordBreak: 'break-all', display: 'block' }}>{hasActivationTriggers ? '⚡' : '📌'} Pattern: {stopPattern.pattern}</span>);
                    }}
                    emptyMessage="No stop patterns found." 
                    actionLabel="Delete" 
                    orderedListMode={false} 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.retrievalConfigurationList.isOpen && (
                <ManagerModal 
                    title="Retrieval Configurations" 
                    entityType={'retrievalConfiguration' as entityType}
                    localLibraryItems={allRetrievalConfigurations} 
                    onClose={modals.retrievalConfigurationList.onClose}
                    onSelect={(config: RetrievalConfiguration) => retrievalConfigurationModalProperties.onOpen(config)} 
                    onDelete={onDeleteRetrievalConfiguration} 
                    onCreateNew={() => retrievalConfigurationModalProperties.onOpen()}
                    renderSubtext={(config: RetrievalConfiguration) => `Strategy: ${config.retrievalStrategy} • Top-K: ${config.topK} • Threshold: ${config.similarityThreshold} • Budget: ${config.tokenBudget}`}
                    emptyMessage="No retrieval configurations found." 
                    actionLabel="Delete" 
                    orderedListMode={false} 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.languageModelStrategyList?.isOpen && (
                <ManagerModal 
                    title="Language Model Strategies" 
                    entityType={'languageModelStrategy' as entityType}
                    localLibraryItems={allLanguageModelStrategies} 
                    onClose={modals.languageModelStrategyList.onClose}
                    onSelect={(strategy: LanguageModelStrategy) => languageModelStrategyModalProperties.onOpen(strategy)} 
                    onDelete={onDeleteLanguageModelStrategy} 
                    onCreateNew={() => languageModelStrategyModalProperties.onOpen()}
                    renderSubtext={renderLanguageModelStrategySubtext} 
                    emptyMessage="No language model strategies found." 
                    actionLabel="Delete" 
                    orderedListMode={false}
                    selectedId={selectedLanguageModelStrategyId || undefined} 
                    onSelectItem={(strategy: LanguageModelStrategy) => onActivateLanguageModelStrategy(strategy.id)}
                    specialActionTooltip={(strategy: LanguageModelStrategy) => selectedLanguageModelStrategyId === strategy.id ? `Deactivate ${strategy.name}` : `Activate ${strategy.name} (Deselects Direct Model)`} 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.textToSpeechModelStrategyList?.isOpen && (
                <ManagerModal 
                    title="Text-To-Speech Model Strategies" 
                    entityType={'textToSpeechModelStrategy' as entityType}
                    localLibraryItems={allTextToSpeechModelStrategies} 
                    onClose={modals.textToSpeechModelStrategyList.onClose}
                    onSelect={(strategy: TextToSpeechModelStrategy) => textToSpeechModelStrategyModalProperties.onOpen(strategy)} 
                    onDelete={onDeleteTextToSpeechModelStrategy || (() => {})} 
                    onCreateNew={() => textToSpeechModelStrategyModalProperties.onOpen()}
                    renderSubtext={renderTextToSpeechModelStrategySubtext} 
                    emptyMessage="No text-to-speech model strategies found." 
                    actionLabel="Delete" 
                    orderedListMode={false}
                    selectedId={selectedTextToSpeechModelStrategyId || undefined} 
                    onSelectItem={onActivateTextToSpeechModelStrategy ? (strategy: TextToSpeechModelStrategy) => onActivateTextToSpeechModelStrategy(strategy.id) : undefined}
                    specialActionTooltip={(strategy: TextToSpeechModelStrategy) => selectedTextToSpeechModelStrategyId === strategy.id ? `Deactivate ${strategy.name}` : `Activate ${strategy.name} (Deselects Direct Model)`} 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.speechToTextModelStrategyList?.isOpen && (
                <ManagerModal 
                    title="Speech-To-Text Model Strategies" 
                    entityType={'speechToTextModelStrategy' as entityType}
                    localLibraryItems={allSpeechToTextModelStrategies} 
                    onClose={modals.speechToTextModelStrategyList.onClose}
                    onSelect={(strategy: SpeechToTextModelStrategy) => speechToTextModelStrategyModalProperties.onOpen(strategy)} 
                    onDelete={onDeleteSpeechToTextModelStrategy || (() => {})} 
                    onCreateNew={() => speechToTextModelStrategyModalProperties.onOpen()}
                    renderSubtext={renderSpeechToTextModelStrategySubtext} 
                    emptyMessage="No speech-to-text model strategies found." 
                    actionLabel="Delete" 
                    orderedListMode={false}
                    selectedId={selectedSpeechToTextModelStrategyId || undefined} 
                    onSelectItem={onActivateSpeechToTextModelStrategy ? (strategy: SpeechToTextModelStrategy) => onActivateSpeechToTextModelStrategy(strategy.id) : undefined}
                    specialActionTooltip={(strategy: SpeechToTextModelStrategy) => selectedSpeechToTextModelStrategyId === strategy.id ? `Deactivate ${strategy.name}` : `Activate ${strategy.name} (Deselects Direct Model)`} 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.imageGenerationModelStrategyList?.isOpen && (
                <ManagerModal 
                    title="Image Model Strategies" 
                    entityType={'imageGenerationModelStrategy' as entityType}
                    localLibraryItems={allImageGenerationModelStrategies} 
                    onClose={modals.imageGenerationModelStrategyList.onClose}
                    onSelect={(strategy: ImageGenerationModelStrategy) => imageGenerationModelStrategyModalProperties.onOpen(strategy)} 
                    onDelete={onDeleteImageGenerationModelStrategy || (() => {})} 
                    onCreateNew={() => imageGenerationModelStrategyModalProperties.onOpen()}
                    renderSubtext={renderImageGenerationModelStrategySubtext} 
                    emptyMessage="No image model strategies found." 
                    actionLabel="Delete" 
                    orderedListMode={false}
                    selectedId={selectedImageGenerationModelStrategyId || undefined} 
                    onSelectItem={onActivateImageGenerationModelStrategy ? (strategy: ImageGenerationModelStrategy) => onActivateImageGenerationModelStrategy(strategy.id) : undefined}
                    specialActionTooltip={(strategy: ImageGenerationModelStrategy) => selectedImageGenerationModelStrategyId === strategy.id ? `Deactivate ${strategy.name}` : `Activate ${strategy.name} (Deselects Direct Model)`} 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.videoGenerationModelStrategyList?.isOpen && (
                <ManagerModal 
                    title="Video Model Strategies" 
                    entityType={'videoGenerationModelStrategy' as entityType}
                    localLibraryItems={allVideoGenerationModelStrategies} 
                    onClose={modals.videoGenerationModelStrategyList.onClose}
                    onSelect={(strategy: VideoGenerationModelStrategy) => videoGenerationModelStrategyModalProperties.onOpen(strategy)} 
                    onDelete={onDeleteVideoGenerationModelStrategy || (() => {})} 
                    onCreateNew={() => videoGenerationModelStrategyModalProperties.onOpen()}
                    renderSubtext={renderVideoGenerationModelStrategySubtext} 
                    emptyMessage="No video model strategies found." 
                    actionLabel="Delete" 
                    orderedListMode={false}
                    selectedId={selectedVideoGenerationModelStrategyId || undefined} 
                    onSelectItem={onActivateVideoGenerationModelStrategy ? (strategy: VideoGenerationModelStrategy) => onActivateVideoGenerationModelStrategy(strategy.id) : undefined}
                    specialActionTooltip={(strategy: VideoGenerationModelStrategy) => selectedVideoGenerationModelStrategyId === strategy.id ? `Deactivate ${strategy.name}` : `Activate ${strategy.name} (Deselects Direct Model)`} 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.decisionModelStrategyList?.isOpen && (
                <ManagerModal 
                    title="Decision Model Strategies" 
                    entityType={'decisionModelStrategy' as entityType}
                    localLibraryItems={allDecisionModelStrategies} 
                    onClose={modals.decisionModelStrategyList.onClose}
                    onSelect={(strategy: DecisionModelStrategy) => decisionModelStrategyModalProperties.onOpen(strategy)} 
                    onDelete={onDeleteDecisionModelStrategy || (() => {})} 
                    onCreateNew={() => decisionModelStrategyModalProperties.onOpen()}
                    renderSubtext={renderDecisionModelStrategySubtext} 
                    emptyMessage="No decision model strategies found." 
                    actionLabel="Delete" 
                    orderedListMode={false}
                    selectedId={selectedDecisionModelStrategyId || undefined} 
                    onSelectItem={onActivateDecisionModelStrategy ? (strategy: DecisionModelStrategy) => onActivateDecisionModelStrategy(strategy.id) : undefined}
                    specialActionTooltip={(strategy: DecisionModelStrategy) => selectedDecisionModelStrategyId === strategy.id ? `Deactivate ${strategy.name}` : `Activate ${strategy.name} (Deselects Direct Model)`} 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.profileList.isOpen && (
                <ManagerModal 
                    title="Profiles" 
                    entityType={'profile' as entityType}
                    localLibraryItems={allProfiles} 
                    onClose={modals.profileList.onClose}
                    onSelect={(profile: Profile) => profileModalProperties.onOpen(profile)} 
                    onDelete={onDeleteProfile} 
                    onCreateNew={() => profileModalProperties.onOpen()}
                    renderSubtext={renderProfileSubtext} 
                    emptyMessage="No profiles found." 
                    actionLabel="Delete" 
                    orderedListMode={false}
                    selectedId={interactionData?.profile?.id || undefined} 
                    onSelectItem={(profile: Profile) => onActivateProfile(profile.id)}
                    specialActionTooltip={(profile: Profile) => interactionData?.profile?.id === profile.id ? `Deactivate ${profile.name}` : `Activate ${profile.name}`} 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.extensionList.isOpen && (
                <ManagerModal 
                    title="Extensions" 
                    entityType={'extension' as entityType}
                    localLibraryItems={allExtensions} 
                    onClose={modals.extensionList.onClose}
                    onSelect={undefined} 
                    onDelete={onDeleteExtension} 
                    onCreateNew={() => addToast('Create Extension Modal coming soon!', 'info')}
                    renderSubtext={(extension: Extension) => renderExtensionSubtext({ extensionType: extension.extensionType, description: extension.description ?? '' })}
                    emptyMessage="No extensions available." 
                    actionLabel="Delete" 
                    orderedListMode={true} 
                    onToggleOrder={onToggleExtension} 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.accountList.isOpen && (
                <ManagerModal 
                    title="Accounts" 
                    entityType={'account' as entityType}
                    localLibraryItems={allAccounts} 
                    onClose={modals.accountList.onClose}
                    onSelect={(account: Account) => accountModalProperties.onOpen(account)} 
                    onDelete={onDeleteAccount || accountModalProperties.onDelete} 
                    onCreateNew={() => accountModalProperties.onOpen()}
                    renderSubtext={(account: Account) => `👤 ${account.username}${account.url ? ` • 🔗 ${account.url}` : ''}`}
                    emptyMessage="No accounts found." 
                    actionLabel="Delete"
                    onSelectItem={(account: Account) => onToggleAccount(account.id)}
                    specialActionTooltip={(account: Account) => currentAccountId === account.id ? `Deactivate ${account.name}` : `Activate ${account.name}`}
                    selectedId={currentAccountId || undefined} 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.multiplayerDataList.isOpen && (
                <ManagerModal 
                    title="Multiplayer Data" 
                    entityType={'multiplayerData' as entityType}
                    localLibraryItems={allMultiplayerData} 
                    onClose={modals.multiplayerDataList.onClose}
                    onSelect={(multiplayerDataEntry: MultiplayerData) => multiplayerDataModalProperties.onOpen(multiplayerDataEntry)} 
                    onDelete={onDeleteMultiplayerData} 
                    onCreateNew={() => multiplayerDataModalProperties.onOpen()}
                    renderSubtext={(multiplayerDataEntry: MultiplayerData) => `${multiplayerDataEntry.password ? '🔒' : '🔓'} ${Object.keys(multiplayerDataEntry.multiplayerDataAccountConfigurations || {}).length} accounts • ${multiplayerDataEntry.interactionDataIds.length} sessions`}
                    emptyMessage="No multiplayer data found." 
                    actionLabel="Delete" 
                    allEntityFolders={allEntityFolders}
                    onSaveEntityFolder={onSaveEntityFolder}
                    onDeleteEntityFolder={onDeleteEntityFolder}
                    addToast={addToast}
                />
            )}

            {modals.modelUsageControl.isOpen && (
                <ModelUsageControlModal
                    onClose={modals.modelUsageControl.onClose}
                    allLanguageModels={allLanguageModels}
                    allTextToSpeechModels={allTextToSpeechModels}
                    allSpeechToTextModels={allSpeechToTextModels}
                    allImageGenerationModels={allImageGenerationModels}
                    allVideoGenerationModels={allVideoGenerationModels}
                    allDecisionModels={allDecisionModels}
                    activeLanguageModelStrategy={activeLanguageModelStrategy}
                    activeTextToSpeechModelStrategy={activeTextToSpeechModelStrategy}
                    activeSpeechToTextModelStrategy={activeSpeechToTextModelStrategy}
                    activeImageGenerationModelStrategy={activeImageGenerationModelStrategy}
                    activeVideoGenerationModelStrategy={activeVideoGenerationModelStrategy}
                    activeDecisionModelStrategy={activeDecisionModelStrategy}
                />
            )}

            {modals.participantControl.isOpen && interactionData && (!isMultiplayerClient || isAdministrator) && (
                <ParticipantControlModal 
                    onClose={modals.participantControl.onClose}
                    interactionData={interactionData}
                    isMultiplayerClient={isMultiplayerClient}
                    isAdministrator={isAdministrator}
                    onUpdateInteractionData={onUpdateInteractionData}
                    onForceFirstMessage={onForceFirstMessage} 
                    onSendCustomMessage={onSendCustomMessage} 
                    onInjectCustomMessage={onInjectCustomMessage}
                    onInjectFirstMessage={onInjectFirstMessage}
                />
            )}

            {/* 1. Prompt Guide Modal (Strictly at the top of AI Recommendation) */}
            {modals.promptGuide.isOpen && (
                <PromptGuideModal onClose={modals.promptGuide.onClose} />
            )}

            {/* 2. AI Recommendation Modal */}
            {modals.aiRecommendation.isOpen && (
                <AIRecommendationModal 
                    onClose={modals.aiRecommendation.onClose}
                    onSaveCharacter={async (character: Character) => { onSaveCharacter(character); return true; }}
                    onSaveContext={async (context: Context) => { onSaveContext(context); return true; }}
                    onSaveLocation={async (location: Location) => { onSaveLocation(location); return true; }}
                    onSaveAudioTrack={async (audioTrack: AudioTrack) => { onSaveAudioTrack(audioTrack); return true; }}
                    onSaveProfile={async (profile: Profile) => { onSaveProfile(profile); return true; }}
                    onSaveWorld={async (world: World) => { onSaveWorld(world); return true; }}
                    onSavePromptBlock={async (promptBlock: PromptBlock) => { await promptBlockModalProperties.onSave(promptBlock); return true; }}
                    onOpenCharacterEditor={(character, onApplyToRecommendation) => {
                        setAiCharacterSaveRedirect(() => onApplyToRecommendation);
                        characterModalProperties.onOpen(character ?? undefined, false, onApplyToRecommendation);
                    }}
                    onOpenContextEditor={(context, onApplyToRecommendation) => {
                        contextModalProperties.onOpen(context ?? undefined, false, onApplyToRecommendation);
                    }}
                    onOpenLocationEditor={(location, onApplyToRecommendation) => {
                        locationModalProperties.onOpen(location ?? undefined, false, onApplyToRecommendation);
                    }}
                    onOpenAudioTrackEditor={(audioTrack, onApplyToRecommendation) => {
                        audioTrackModalProperties.onOpen(audioTrack ?? undefined, false, onApplyToRecommendation);
                    }}
                    onOpenPromptBlockEditor={(promptBlock, onApplyToRecommendation) => {
                        setAiPromptBlockSaveRedirect(() => onApplyToRecommendation);
                        promptBlockModalProperties.onOpen(promptBlock ?? undefined, false, onApplyToRecommendation);
                    }}
                    onOpenProfileEditor={(profile, onApplyToRecommendation) => {
                        setAiProfileSaveRedirect(() => onApplyToRecommendation);
                        profileModalProperties.onOpen(profile ?? undefined, false, onApplyToRecommendation);
                    }}
                    allTokenSamplers={allTokenSamplers} allCharacters={allCharacters} allContexts={allContexts} allLocations={allLocations}
                    allAudioTracks={allAudioTracks} allPromptBlocks={allPromptBlocks} allEntityFolders={allEntityFolders}
                    allLanguageModels={allLanguageModels}
                    runningLanguageModels={runningLanguageModels}
                />
            )}

            {/* 3. Voice Generation Modal (Strictly below AI Recommendation) */}
            {modals.voiceGeneration?.isOpen && (
                <VoiceGenerationModal
                    onClose={modals.voiceGeneration.onClose}
                    allCharacters={allCharacters}
                    onSaveCharacter={onSaveCharacter}
                    addToast={addToast}
                />
            )}

            {/* 4. Restriction Reduction Modal */}
            {modals.restrictionReduction.isOpen && (
                <RestrictionReductionModal 
                    onClose={modals.restrictionReduction.onClose}
                    onSaveCharacter={async (character: Character) => { onSaveCharacter(character); return true; }}
                    allCharacters={allCharacters} allProfiles={allProfiles} 
                    allLanguageModels={allLanguageModels}
                    allTokenSamplers={allTokenSamplers}
                    runningLanguageModels={runningLanguageModels} 
                />
            )}

            {modals.alternateTimelines.isOpen && (
                <AlternateTimelinesModal 
                    onClose={modals.alternateTimelines.onClose}
                    currentInteractionId={interactionData?.id ?? ''} 
                    allRawInteractionDataShells={chatShellsWithIdentifiers}
                    onSwitchChat={onSwitchChat} 
                    onDeleteInteractionData={onDeleteInteractionData} 
                    onInspectChat={handleOpenInteractionDataInspectionModal} 
                    onRenameInteractionData={onRenameInteractionData} 
                />
            )}

            {modals.cardImport.isOpen && (
                <CharacterCardImportModal 
                    onClose={modals.cardImport.onClose}
                    onSaveCharacter={async (character: Character) => { onSaveCharacter(character); return true; }}
                    onSaveContext={async (context: Context) => { onSaveContext(context); return true; }} 
                    allTokenSamplers={allTokenSamplers} 
                />
            )}

            {modals.importData.isOpen && (
                <DataImportModal onClose={modals.importData.onClose} onImportComplete={onImportComplete} />
            )}

            {modals.exportData.isOpen && (
                <DataExportModal
                    onClose={modals.exportData.onClose}
                    allCharacters={allCharacters} allContexts={allContexts} allLocations={allLocations} allAudioTracks={allAudioTracks}
                    allWorlds={allWorlds}
                    allLanguageModels={allLanguageModels}
                    allTextToSpeechModels={allTextToSpeechModels}
                    allSpeechToTextModels={allSpeechToTextModels}
                    allImageGenerationModels={allImageGenerationModels}
                    allVideoGenerationModels={allVideoGenerationModels}
                    allDecisionModels={allDecisionModels}
                    allTokenSamplers={allTokenSamplers} allPromptBlocks={allPromptBlocks}
                    allStopPatterns={allStopPatterns} allRetrievalConfigurations={allRetrievalConfigurations} 
                    allLanguageModelStrategies={allLanguageModelStrategies}
                    allTextToSpeechModelStrategies={allTextToSpeechModelStrategies}
                    allSpeechToTextModelStrategies={allSpeechToTextModelStrategies}
                    allImageGenerationModelStrategies={allImageGenerationModelStrategies}
                    allVideoGenerationModelStrategies={allVideoGenerationModelStrategies}
                    allDecisionModelStrategies={allDecisionModelStrategies}
                    allProfiles={allProfiles}
                    allMemories={allMemories} allAccounts={allAccounts} allMultiplayerData={allMultiplayerData}
                    allRawInteractionDataShells={chatShellsWithIdentifiers}
                    allEntityFolders={allEntityFolders}
                />
            )}

            {modals.dataManager.isOpen && (
                <DataManagerModal 
                    onClose={modals.dataManager.onClose}
                    allRawInteractionDataShells={chatShellsWithIdentifiers}
                    onDeleteCharacter={onDeleteCharacter} 
                    onDeleteContext={onDeleteContext} 
                    onDeleteLocation={onDeleteLocation}
                    onDeleteAudioTrack={onDeleteAudioTrack} 
                    onDeleteWorld={onDeleteWorld} 
                    onDeleteModel={onDeleteModel}
                    onDeleteTextToSpeechModel={onDeleteTextToSpeechModel}
                    onDeleteSpeechToTextModel={onDeleteSpeechToTextModel}
                    onDeleteImageGenerationModel={onDeleteImageGenerationModel}
                    onDeleteVideoGenerationModel={onDeleteVideoGenerationModel}
                    onDeleteDecisionModel={onDeleteDecisionModel}
                    onDeleteTokenSampler={onDeleteTokenSampler} 
                    onDeletePromptBlock={onDeletePromptBlock} 
                    onDeleteStopPattern={onDeleteStopPattern}
                    onDeleteRetrievalConfiguration={onDeleteRetrievalConfiguration}
                    onDeleteLanguageModelStrategy={onDeleteLanguageModelStrategy}
                    onDeleteTextToSpeechModelStrategy={onDeleteTextToSpeechModelStrategy}
                    onDeleteSpeechToTextModelStrategy={onDeleteSpeechToTextModelStrategy}
                    onDeleteImageGenerationModelStrategy={onDeleteImageGenerationModelStrategy}
                    onDeleteVideoGenerationModelStrategy={onDeleteVideoGenerationModelStrategy}
                    onDeleteDecisionModelStrategy={onDeleteDecisionModelStrategy}
                    onDeleteProfile={onDeleteProfile} 
                    onDeleteMemory={onDeleteMemory}
                    onDeleteAccount={onDeleteAccount} 
                    onDeleteMultiplayerData={onDeleteMultiplayerData} 
                    onDeleteInteractionData={onDeleteInteractionData}
                />
            )}

            {modals.superSearch?.isOpen && (
                <SuperSearchModal
                    onClose={modals.superSearch.onClose}
                    isMultiplayerClient={isMultiplayerClient}
                    allRawInteractionDataShells={chatShellsWithIdentifiers}
                    onSelectEntity={(tabId, entity, parentEntity, isReadOnly = false) => {
                        switch (tabId) {
                            case 'character': characterModalProperties.onOpen(entity as Character, isReadOnly); break;
                            case 'context': contextModalProperties.onOpen(entity as Context, isReadOnly); break;
                            case 'location': locationModalProperties.onOpen(entity as Location, isReadOnly); break;
                            case 'audioTrack': audioTrackModalProperties.onOpen(entity as AudioTrack, isReadOnly); break;
                            case 'world': worldModalProperties.onOpen(entity as World, isReadOnly); break;
                            case 'promptBlock': promptBlockModalProperties.onOpen(entity as PromptBlock, isReadOnly); break;
                            case 'languageModel': languageModelModalProperties.onOpen(entity as LanguageModel, isReadOnly); break;
                            case 'textToSpeechModel': textToSpeechModelModalProperties.onOpen(entity as TextToSpeechModel, isReadOnly); break;
                            case 'speechToTextModel': speechToTextModelModalProperties.onOpen(entity as SpeechToTextModel, isReadOnly); break;
                            case 'imageGenerationModel': imageGenerationModelModalProperties.onOpen(entity as ImageGenerationModel, isReadOnly); break;
                            case 'videoGenerationModel': videoGenerationModelModalProperties.onOpen(entity as VideoGenerationModel, isReadOnly); break;
                            case 'decisionModel': decisionModelModalProperties.onOpen(entity as DecisionModel, isReadOnly); break;
                            case 'tokenSampler': tokenSamplerModalProperties.onOpen(entity as TokenSampler, isReadOnly); break;
                            case 'stopPattern': stopPatternModalProperties.onOpen(entity as StopPattern, isReadOnly); break;
                            case 'retrievalConfiguration': retrievalConfigurationModalProperties.onOpen(entity as RetrievalConfiguration, isReadOnly); break;
                            case 'languageModelStrategy': languageModelStrategyModalProperties.onOpen(entity as LanguageModelStrategy, isReadOnly); break;
                            case 'textToSpeechModelStrategy': textToSpeechModelStrategyModalProperties.onOpen(entity as TextToSpeechModelStrategy, isReadOnly); break;
                            case 'speechToTextModelStrategy': speechToTextModelStrategyModalProperties.onOpen(entity as SpeechToTextModelStrategy, isReadOnly); break;
                            case 'imageGenerationModelStrategy': imageGenerationModelStrategyModalProperties.onOpen(entity as ImageGenerationModelStrategy, isReadOnly); break;
                            case 'videoGenerationModelStrategy': videoGenerationModelStrategyModalProperties.onOpen(entity as VideoGenerationModelStrategy, isReadOnly); break;
                            case 'decisionModelStrategy': decisionModelStrategyModalProperties.onOpen(entity as DecisionModelStrategy, isReadOnly); break;
                            case 'profile': profileModalProperties.onOpen(entity as Profile, isReadOnly); break;
                            case 'account': accountModalProperties.onOpen(entity as Account, isReadOnly); break;
                            case 'multiplayerData': multiplayerDataModalProperties.onOpen(entity as MultiplayerData, isReadOnly); break;
                            case 'interactionData': onSwitchChat(entity.id); break;
                            case 'entityFolder':
                                addToast(`Folder selected: ${entity.name}`, 'info');
                                break;
                            case 'memory':
                                addToast('Memories are managed inside Character settings.', 'info');
                                characterModalProperties.onOpen(parentEntity as Character, isReadOnly);
                                break;
                            case 'message':
                                if (interactionData?.id !== parentEntity?.id && parentEntity) {
                                    onSwitchChat(parentEntity.id);
                                }
                                if (entity.id) {
                                    const targetId = entity.id;
                                    const observer = new MutationObserver(() => {
                                        const el = document.querySelector(`[data-message-id="${targetId}"]`);
                                        if (el) {
                                            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                            observer.disconnect();
                                        }
                                    });
                                    observer.observe(document.body, { childList: true, subtree: true });
                                    setTimeout(() => observer.disconnect(), 3000); 
                                }
                                break;
                            default:
                                entityModals.getModalProperties(tabId as any)?.onOpen(entity, isReadOnly);
                                break;
                        }
                    }}
                />
            )}

            {modals.gpuMonitor.isOpen && (
                <GpuMonitorModal onClose={modals.gpuMonitor.onClose} />
            )}

            {modals.modelInferenceManager.isOpen && (
                <ModelInferenceManagerModal
                    onClose={modals.modelInferenceManager.onClose}
                    addToast={addToast}
                />
            )}

            {/* ─── Editor Modals ─── */}
            {characterModalProperties.isOpen && (
                <CharacterEditorModal 
                    onClose={() => { setAiCharacterSaveRedirect(null); characterModalProperties.onClose(); }}
                    onSave={(character: Character) => { 
                        if (aiCharacterSaveRedirect) { 
                            aiCharacterSaveRedirect(character); 
                            addToast('Applied character changes to AI recommendation.', 'success'); 
                        } else { 
                            handleSaveCharacterWithEmbeddings(character); 
                        } 
                    }}
                    onVoiceTranscribeRequested={handleBackgroundVoiceTranscribe}
                />
            )}

            {contextModalProperties.isOpen && (
                <ContextEditorModal />
            )}

            {locationModalProperties.isOpen && (
                <LocationEditorModal 
                    isReadOnly={locationModalProperties.isReadOnly}
                    onClose={locationModalProperties.onClose}
                    onSave={locationModalProperties.onSave}
                    existingLocation={locationModalProperties.selectedItem} 
                />
            )}

            {audioTrackModalProperties.isOpen && (
                <AudioTrackEditorModal 
                    isReadOnly={audioTrackModalProperties.isReadOnly}
                    onClose={audioTrackModalProperties.onClose}
                    onSave={audioTrackModalProperties.onSave}
                    existingTrack={audioTrackModalProperties.selectedItem} 
                />
            )}

            {worldModalProperties.isOpen && (
                <WorldEditorModal 
                    isReadOnly={worldModalProperties.isReadOnly}
                    onClose={worldModalProperties.onClose} 
                    onSave={worldModalProperties.onSave} 
                    existingWorld={worldModalProperties.selectedItem} 
                />
            )}

            {languageModelModalProperties.isOpen && (
                <LanguageModelEditorModal 
                    onClose={languageModelModalProperties.onClose} 
                    onSave={languageModelModalProperties.onSave}
                    existingModel={languageModelModalProperties.selectedItem} 
                    allStopPatterns={allStopPatterns} 
                />
            )}

            {textToSpeechModelModalProperties.isOpen && (
                <TextToSpeechModelEditorModal 
                    onClose={textToSpeechModelModalProperties.onClose} 
                    onSave={textToSpeechModelModalProperties.onSave}
                    existingModel={textToSpeechModelModalProperties.selectedItem} 
                />
            )}

            {speechToTextModelModalProperties.isOpen && (
                <SpeechToTextModelEditorModal 
                    onClose={speechToTextModelModalProperties.onClose} 
                    onSave={speechToTextModelModalProperties.onSave}
                    existingModel={speechToTextModelModalProperties.selectedItem} 
                />
            )}

            {imageGenerationModelModalProperties.isOpen && (
                <ImageGenerationModelEditorModal 
                    onClose={imageGenerationModelModalProperties.onClose} 
                    onSave={imageGenerationModelModalProperties.onSave}
                    existingModel={imageGenerationModelModalProperties.selectedItem} 
                    allStopPatterns={allStopPatterns} 
                />
            )}

            {videoGenerationModelModalProperties.isOpen && (
                <VideoGenerationModelEditorModal 
                    onClose={videoGenerationModelModalProperties.onClose} 
                    onSave={videoGenerationModelModalProperties.onSave}
                    existingModel={videoGenerationModelModalProperties.selectedItem} 
                />
            )}

            {decisionModelModalProperties.isOpen && (
                <DecisionModelEditorModal 
                    onClose={decisionModelModalProperties.onClose} 
                    onSave={decisionModelModalProperties.onSave}
                    existingModel={decisionModelModalProperties.selectedItem} 
                />
            )}

            {tokenSamplerModalProperties.isOpen && (
                <TokenSamplerEditorModal 
                    onClose={tokenSamplerModalProperties.onClose} 
                    onSave={tokenSamplerModalProperties.onSave}
                    existingTokenSampler={tokenSamplerModalProperties.selectedItem} 
                    allStopPatterns={allStopPatterns} 
                />
            )}

            {promptBlockModalProperties.isOpen && (
                <PromptBlockEditorModal 
                    onClose={() => { setAiPromptBlockSaveRedirect(null); promptBlockModalProperties.onClose(); }}
                    onSave={(promptBlock: PromptBlock) => { 
                        if (aiPromptBlockSaveRedirect) { 
                            aiPromptBlockSaveRedirect(promptBlock); 
                            addToast('Applied prompt block changes to AI recommendation.', 'success'); 
                        } else { 
                            promptBlockModalProperties.onSave(promptBlock); 
                        } 
                    }}
                    existingBlock={promptBlockModalProperties.selectedItem} 
                    allCharacters={allCharacters} 
                    allContexts={allContexts} 
                    allLocations={allLocations} 
                />
            )}

            {stopPatternModalProperties.isOpen && (
                <StopPatternEditorModal 
                    onClose={stopPatternModalProperties.onClose} 
                    onSave={stopPatternModalProperties.onSave}
                    existingStopPattern={stopPatternModalProperties.selectedItem} 
                />
            )}

            {retrievalConfigurationModalProperties.isOpen && (
                <RetrievalConfigurationEditorModal 
                    onClose={retrievalConfigurationModalProperties.onClose} 
                    onSave={retrievalConfigurationModalProperties.onSave}
                    existingConfiguration={retrievalConfigurationModalProperties.selectedItem} 
                />
            )}

            {languageModelStrategyModalProperties.isOpen && (
                <LanguageModelStrategyEditorModal 
                    onClose={languageModelStrategyModalProperties.onClose} 
                    onSave={languageModelStrategyModalProperties.onSave}
                    existingStrategy={languageModelStrategyModalProperties.selectedItem} 
                    allLanguageModels={allLanguageModels} 
                />
            )}

            {textToSpeechModelStrategyModalProperties.isOpen && (
                <TextToSpeechModelStrategyEditorModal 
                    onClose={textToSpeechModelStrategyModalProperties.onClose} 
                    onSave={textToSpeechModelStrategyModalProperties.onSave}
                    existingStrategy={textToSpeechModelStrategyModalProperties.selectedItem} 
                    allTextToSpeechModels={allTextToSpeechModels} 
                />
            )}

            {speechToTextModelStrategyModalProperties.isOpen && (
                <SpeechToTextModelStrategyEditorModal 
                    onClose={speechToTextModelStrategyModalProperties.onClose} 
                    onSave={speechToTextModelStrategyModalProperties.onSave}
                    existingStrategy={speechToTextModelStrategyModalProperties.selectedItem} 
                    allSpeechToTextModels={allSpeechToTextModels} 
                />
            )}

            {imageGenerationModelStrategyModalProperties.isOpen && (
                <ImageGenerationModelStrategyEditorModal 
                    onClose={imageGenerationModelStrategyModalProperties.onClose} 
                    onSave={imageGenerationModelStrategyModalProperties.onSave}
                    existingStrategy={imageGenerationModelStrategyModalProperties.selectedItem} 
                    allImageGenerationModels={allImageGenerationModels} 
                />
            )}

            {videoGenerationModelStrategyModalProperties.isOpen && (
                <VideoGenerationModelStrategyEditorModal 
                    onClose={videoGenerationModelStrategyModalProperties.onClose} 
                    onSave={videoGenerationModelStrategyModalProperties.onSave}
                    existingStrategy={videoGenerationModelStrategyModalProperties.selectedItem} 
                    allVideoGenerationModels={allVideoGenerationModels} 
                />
            )}

            {decisionModelStrategyModalProperties.isOpen && (
                <DecisionModelStrategyEditorModal 
                    onClose={decisionModelStrategyModalProperties.onClose} 
                    onSave={decisionModelStrategyModalProperties.onSave}
                    existingStrategy={decisionModelStrategyModalProperties.selectedItem} 
                    allDecisionModels={allDecisionModels} 
                />
            )}

            {profileModalProperties.isOpen && (
                <ProfileEditorModal 
                    onClose={() => { setAiProfileSaveRedirect(null); profileModalProperties.onClose(); }}
                    onSave={(profile: Profile) => { 
                        if (aiProfileSaveRedirect) { 
                            aiProfileSaveRedirect(profile); 
                            addToast('Applied profile changes to AI recommendation.', 'success'); 
                        } else { 
                            profileModalProperties.onSave(profile); 
                        } 
                    }}
                    existingProfile={profileModalProperties.selectedItem}
                    allCharacters={allCharacters}
                    allPromptBlocks={allPromptBlocks}
                    allTokenSamplers={allTokenSamplers} 
                    allStopPatterns={allStopPatterns}
                    allRetrievalConfigurations={allRetrievalConfigurations}
                />
            )}

            {accountModalProperties.isOpen && (
                <AccountEditorModal 
                    onClose={accountModalProperties.onClose} 
                    onSave={accountModalProperties.onSave}
                    existingAccount={accountModalProperties.selectedItem}
                    allCharacters={allCharacters}
                    allLanguageModels={allLanguageModels}
                />
            )}

            {multiplayerDataModalProperties.isOpen && (
                <MultiplayerEditorModal
                    onClose={multiplayerDataModalProperties.onClose}
                    onSave={multiplayerDataModalProperties.onSave}
                    existingMultiplayerData={multiplayerDataModalProperties.selectedItem}
                    allCharacters={allCharacters}
                    allRawInteractionDataShells={chatShellsWithIdentifiers}
                    pendingJoinRequests={pendingJoinRequests}
                    onAcceptJoinRequest={onAcceptJoinRequest}
                    onRejectJoinRequest={onRejectJoinRequest}
                />
            )}

            {/* ─── Join Session Modal ─── */}
            {modals.joinSession.isOpen && (
                <JoinSessionModal
                    onClose={modals.joinSession.onClose}
                    onJoin={onJoinSession}
                />
            )}

            {/* ─── Chat Inspection Modal ─── */}
            {modals.chatInspection?.isOpen && (
                <InteractionDataInspectionModal
                    onClose={() => { 
                        modals.chatInspection.onClose(); 
                        setInspectionStack([]); 
                    }}
                    inspectionStack={inspectionStack}
                    onInspectingParentInteractionData={handleInspectParentInteractionData}
                    onSaveInteractionData={onUpdateInteractionData}
                />
            )}
        </>
    );
}

export default AppModals;