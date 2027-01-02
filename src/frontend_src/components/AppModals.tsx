// src/frontend_src/components/AppModals.tsx

import { useMemo, useState, useEffect, useCallback } from 'react';
import type {
    Character, Context, Location, AudioTrack, Transport, Event, World, PromptBlock, InteractionData, RawInteractionData,
    LanguageModel, TextToSpeechModel, SpeechToTextModel, ImageGenerationModel, VideoGenerationModel, DecisionModel,
    TokenSampler, StopPattern, Summarizer, RetrievalConfiguration, ApplicationProgrammingInterfaceKeyContainer,
    LanguageModelStrategy, TextToSpeechModelStrategy, SpeechToTextModelStrategy, ImageGenerationModelStrategy, VideoGenerationModelStrategy, DecisionModelStrategy,
    Profile, Account, MultiplayerData, Extension, Voice,
    cloudBackend, entityType, tool, ToolPermissions, ToolPermissionInformation
} from '../types';
import type { PendingJoinRequest } from '../hooks/useMultiplayerSync';
import type { PendingToolPermissionRequest } from '../hooks/useChatSession';
import { loadRawInteractionData, loadRawCharacter } from '../storages/serverStorage';
import { isChatSaveable } from '../utilities/chatSaveHelper';
import { ManagerModal } from './ManagerModal';
import {
    renderContextSubtext,
    renderLocationSubtext,
    renderInteractionDataSubtext,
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
    renderExtensionSubtext,
} from './renderHelpers';
import { cloudBackends } from '../dictionaries/languageModelInformation';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { CharacterEditorModal } from './CharacterEditorModal';
import { ContextEditorModal } from './ContextEditorModal';
import { LocationEditorModal } from './LocationEditorModal';
import { AudioTrackEditorModal } from './AudioTrackEditorModal';
import { TransportEditorModal } from './TransportEditorModal';
import { EventEditorModal } from './EventEditorModal';
import { WorldEditorModal } from './WorldEditorModal';
import { PromptBlockEditorModal } from './PromptBlockEditorModal';
import { LanguageModelEditorModal } from './LanguageModelEditorModal';
import { TextToSpeechModelEditorModal } from './TextToSpeechModelEditorModal';
import { SpeechToTextModelEditorModal } from './SpeechToTextModelEditorModal';
import { ImageGenerationModelEditorModal } from './ImageGenerationModelEditorModal';
import { VideoGenerationModelEditorModal } from './VideoGenerationModelEditorModal';
import { DecisionModelEditorModal } from './DecisionModelEditorModal';
import { TokenSamplerEditorModal } from './TokenSamplerEditorModal';
import { StopPatternEditorModal } from './StopPatternEditorModal';
import { SummarizerEditorModal } from './SummarizerEditorModal';
import { RetrievalConfigurationEditorModal } from './RetrievalConfigurationEditorModal';
import { ApplicationProgrammingInterfaceKeyContainerEditorModal } from './ApplicationProgrammingInterfaceKeyContainerEditorModal';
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
import { SecurityModal } from './SecurityModal';
import { JoinSessionModal } from './JoinSessionModal';
import { ModelUsageControlModal } from './ModelUsageControlModal';
import { GpuMonitorModal } from './GpuMonitorModal';
import { ParticipantControlModal } from './ParticipantControlModal';
import { PromptGuideModal } from './PromptGuideModal';
import { AIRecommendationModal } from './AIRecommendationModal';
import { VoiceGenerationModal } from './VoiceGenerationModal';
import { RestrictionReductionModal } from './RestrictionReductionModal';
import { CharacterCardImporterModal } from './CharacterCardImporterModal';
import { DataImporterModal } from './DataImporterModal';
import { DataExporterModal } from './DataExporterModal';
import { DataManagerModal } from './DataManagerModal';
import { AlternateTimelinesModal } from './AlternateTimelinesModal';
import { InteractionDataInspectionModal } from './InteractionDataInspectionModal';
import { SuperSearchModal } from './SuperSearchModal';
import { ModelInferenceManagerModal } from './ModelInferenceManager';
import { ToolPermissionRequestModal } from './ToolPermissionRequestModal';
import { ToolPermissionsManagerModal } from './ToolPermissionsManagerModal';
import { voiceTranscriptionEngine } from '../services/VoiceTranscriptionEngine';
import { embeddingQueue } from '../services/EmbeddingQueue';
import { EMBEDDING_DIMENSIONS } from '../services/EmbeddingEngine';
import { getCurrentLocationId } from '../utilities/locationLogic';
import { getReachableLocationsByCharacter } from '../utilities/securityLogic';

interface ApplicationModalsProperties {
    isMultiplayerClient?: boolean;
    onSwitchChat: (identifier: string) => void;
    onDeleteInteractionData: (identifier: string) => void;
    onNewInteractionData: () => void;
    onRenameInteractionData: (identifier: string, name: string) => void;
    onToggleParticipant: (identifier: string) => void;
    onSetProtagonist: (identifier: string) => void;
    onSaveCharacter: (character: Character) => void;
    onToggleContext: (identifier: string) => void;
    onToggleLocation: (identifier: string) => void;
    onMoveProtagonist?: (location: Location) => void;
    onToggleAudioTrack: (identifier: string) => void;
    onToggleTransport?: (identifier: string) => void;
    onToggleEvent?: (identifier: string) => void;
    onToggleWorlds?: (worlds: World[]) => void;
    onSelectApplicationProgrammingInterfaceKeyContainer?: (identifier: string) => void;
    onActivateProfile: (identifier: string) => void;
    onToggleExtension: (identifier: string) => void;
    onToggleAccount: (identifier: string) => void;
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
    onToggleParticipant,
    onSetProtagonist,
    onSaveCharacter,
    onToggleContext,
    onToggleLocation,
    onMoveProtagonist,
    onToggleAudioTrack,
    onToggleTransport,
    onToggleEvent,
    onToggleWorlds,
    onSelectApplicationProgrammingInterfaceKeyContainer,
    onActivateProfile,
    onToggleExtension,
    onToggleAccount,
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
    const entitiesStore = useRuntimeStore();
    const {
        modals,
        entityModals,
        allCharacters,
        allContexts,
        allLocations,
        allAudioTracks,
        allTransports,
        allEvents,
        allWorlds,
        allPromptBlocks,
        allRawInteractionDataShells,
        allLanguageModels,
        allTextToSpeechModels,
        allSpeechToTextModels,
        allImageGenerationModels,
        allVideoGenerationModels,
        allDecisionModels,
        allTokenSamplers,
        allStopPatterns,
        allSummarizers,
        allRetrievalConfigurations,
        allApplicationProgrammingInterfaceKeyContainers,
        allLanguageModelStrategies,
        allTextToSpeechModelStrategies,
        allSpeechToTextModelStrategies,
        allImageGenerationModelStrategies,
        allVideoGenerationModelStrategies,
        allDecisionModelStrategies,
        allProfiles,
        allAccounts,
        allMultiplayerData,
        allExtensions,
        runningLanguageModels,
        runningTextToSpeechModels,
        runningSpeechToTextModels,
        runningImageGenerationModels,
        runningVideoGenerationModels,
        runningDecisionModels,
        loadFullCharacter,
        deleteMemory,
        deleteExtension,
        toggleLanguageModelLoad,
        toggleTextToSpeechModelLoad,
        toggleSpeechToTextModelLoad,
        toggleImageGenerationModelLoad,
        toggleVideoGenerationModelLoad,
        toggleDecisionModelLoad,
        activateLanguageModelStrategy,
        activateTextToSpeechModelStrategy,
        activateSpeechToTextModelStrategy,
        activateImageGenerationModelStrategy,
        activateVideoGenerationModelStrategy,
        activateDecisionModelStrategy,
        addToast,
    } = useRuntimeStore();

    const toolPermissions = (entitiesStore.toolPermissions ?? {}) as ToolPermissions;
    const saveToolPermission = entitiesStore.saveToolPermission as ((characterId: string, toolType: tool, info: ToolPermissionInformation) => Promise<void>) | undefined;
    const deleteToolPermission = entitiesStore.deleteToolPermission as ((characterId: string, toolType: tool) => Promise<void>) | undefined;
    const deleteCharacterToolPermissions = entitiesStore.deleteCharacterToolPermissions as ((characterId: string) => Promise<void>) | undefined;
    const pendingToolPermissionRequest = (entitiesStore.pendingToolPermissionRequest ?? null) as PendingToolPermissionRequest | null;
    const resolvePendingToolPermission = entitiesStore.resolvePendingToolPermission as ((approved: boolean) => void) | undefined;
    const toggleApplicationProgrammingInterfaceKeyContainer = onSelectApplicationProgrammingInterfaceKeyContainer ?? (entitiesStore.toggleApplicationProgrammingInterfaceKeyContainer as ((identifier: string) => void) | undefined);

    const interactionData = useRuntimeStore(state => state.interactionData);
    const activeLanguageModelStrategy = useRuntimeStore(state => state.activeLanguageModelStrategy ?? null) as LanguageModelStrategy | null;
    const activeTextToSpeechModelStrategy = useRuntimeStore(state => state.activeTextToSpeechModelStrategy ?? null) as TextToSpeechModelStrategy | null;
    const activeSpeechToTextModelStrategy = useRuntimeStore(state => state.activeSpeechToTextModelStrategy ?? null) as SpeechToTextModelStrategy | null;
    const activeImageGenerationModelStrategy = useRuntimeStore(state => state.activeImageGenerationModelStrategy ?? null) as ImageGenerationModelStrategy | null;
    const activeVideoGenerationModelStrategy = useRuntimeStore(state => state.activeVideoGenerationModelStrategy ?? null) as VideoGenerationModelStrategy | null;
    const activeDecisionModelStrategy = useRuntimeStore(state => state.activeDecisionModelStrategy ?? null) as DecisionModelStrategy | null;

    const selectedLanguageModelId = useRuntimeStore(state => state.selectedLanguageModel?.id ?? state.selectedLanguageModelId ?? null);
    const selectedTextToSpeechModelId = useRuntimeStore(state => state.selectedTextToSpeechModel?.id ?? state.selectedTextToSpeechModelId ?? null);
    const selectedSpeechToTextModelId = useRuntimeStore(state => state.selectedSpeechToTextModel?.id ?? state.selectedSpeechToTextModelId ?? null);
    const selectedImageGenerationModelId = useRuntimeStore(state => state.selectedImageGenerationModel?.id ?? state.selectedImageGenerationModelId ?? null);
    const selectedVideoGenerationModelId = useRuntimeStore(state => state.selectedVideoGenerationModel?.id ?? state.selectedVideoGenerationModelId ?? null);
    const selectedDecisionModelId = useRuntimeStore(state => state.selectedDecisionModel?.id ?? state.selectedDecisionModelId ?? null);
    const selectedApplicationProgrammingInterfaceKeyContainerId = useRuntimeStore(
        state => state.selectedApplicationProgrammingInterfaceKeyContainer?.id ?? state.selectedApplicationProgrammingInterfaceKeyContainerId ?? null
    ) as string | null;

    const selectedLanguageModelStrategyId = useRuntimeStore(state => state.selectedLanguageModelStrategyId ?? activeLanguageModelStrategy?.id ?? null) as string | null;
    const selectedTextToSpeechModelStrategyId = useRuntimeStore(state => state.selectedTextToSpeechModelStrategyId ?? activeTextToSpeechModelStrategy?.id ?? null) as string | null;
    const selectedSpeechToTextModelStrategyId = useRuntimeStore(state => state.selectedSpeechToTextModelStrategyId ?? activeSpeechToTextModelStrategy?.id ?? null) as string | null;
    const selectedImageGenerationModelStrategyId = useRuntimeStore(state => state.selectedImageGenerationModelStrategyId ?? activeImageGenerationModelStrategy?.id ?? null) as string | null;
    const selectedVideoGenerationModelStrategyId = useRuntimeStore(state => state.selectedVideoGenerationModelStrategyId ?? activeVideoGenerationModelStrategy?.id ?? null) as string | null;
    const selectedDecisionModelStrategyId = useRuntimeStore(state => state.selectedDecisionModelStrategyId ?? activeDecisionModelStrategy?.id ?? null) as string | null;

    const currentAccountId = useRuntimeStore(state => state.currentAccountId);
    const multiplayerData = useRuntimeStore(state => state.multiplayerData);

    const characterModalProperties = entityModals.getModalProperties<Character>('character');
    const contextModalProperties = entityModals.getModalProperties<Context>('context');
    const locationModalProperties = entityModals.getModalProperties<Location>('location');
    const audioTrackModalProperties = entityModals.getModalProperties<AudioTrack>('audioTrack');
    const transportModalProperties = entityModals.getModalProperties<Transport>('transport');
    const eventModalProperties = entityModals.getModalProperties<Event>('event');
    const worldModalProperties = entityModals.getModalProperties<World>('world');
    const promptBlockModalProperties = entityModals.getModalProperties<PromptBlock>('promptBlock');
    const languageModelModalProperties = entityModals.getModalProperties<LanguageModel>('languageModel');
    const textToSpeechModelModalProperties = entityModals.getModalProperties<TextToSpeechModel>('textToSpeechModel');
    const speechToTextModelModalProperties = entityModals.getModalProperties<SpeechToTextModel>('speechToTextModel');
    const imageGenerationModelModalProperties = entityModals.getModalProperties<ImageGenerationModel>('imageGenerationModel');
    const videoGenerationModelModalProperties = entityModals.getModalProperties<VideoGenerationModel>('videoGenerationModel');
    const decisionModelModalProperties = entityModals.getModalProperties<DecisionModel>('decisionModel');
    const tokenSamplerModalProperties = entityModals.getModalProperties<TokenSampler>('tokenSampler');
    const stopPatternModalProperties = entityModals.getModalProperties<StopPattern>('stopPattern');
    const summarizerModalProperties = entityModals.getModalProperties<Summarizer>('summarizer');
    const retrievalConfigurationModalProperties = entityModals.getModalProperties<RetrievalConfiguration>('retrievalConfiguration');
    const applicationProgrammingInterfaceKeyContainerModalProperties = entityModals.getModalProperties<ApplicationProgrammingInterfaceKeyContainer>('applicationProgrammingInterfaceKeyContainer');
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

    const [inspectionStack, setInspectionStack] = useState<InteractionData[]>([]);

    const handleSaveCharacterWithEmbeddings = useCallback(async (character: Character) => {
        await onSaveCharacter(character);
        const tasks: Array<{ type: 'knowledge' | 'dialogue' | 'starter' | 'memory'; id: string; text: string; chatId?: string }> = [];
        if (character.useEmbeddingModelForKnowledgePrompts && character.knowledgePrompts) {
            for (const kp of character.knowledgePrompts) {
                if (kp.text && kp.embedding?.length !== EMBEDDING_DIMENSIONS) tasks.push({ type: 'knowledge', id: kp.id, text: kp.text });
            }
        }
        if (character.useEmbeddingModelForDialoguePrompts && character.dialoguePrompts) {
            for (const dp of character.dialoguePrompts) {
                if (dp.text && dp.embedding?.length !== EMBEDDING_DIMENSIONS) tasks.push({ type: 'dialogue', id: dp.id, text: dp.text });
            }
        }
        if (character.useEmbeddingModelForStarterPrompts && character.starterPrompts) {
            for (const sp of character.starterPrompts) {
                if (sp.text && sp.embedding?.length !== EMBEDDING_DIMENSIONS) tasks.push({ type: 'starter', id: sp.id, text: sp.text });
            }
        }
        if (character.useEmbeddingModelForMemories && character.memories) {
            for (const [chatId, mems] of Object.entries(character.memories)) {
                for (const mem of mems) {
                    if (mem.text && mem.embedding?.length !== EMBEDDING_DIMENSIONS) tasks.push({ type: 'memory', id: mem.id, text: mem.text, chatId });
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

    const handleBackgroundVoiceTranscribe = useCallback((
        characterId: string,
        voiceId: string,
        file: File,
        language?: string,
        expression?: string,
    ) => {
        addToast('Transcribing voice line in background...', 'info');
        voiceTranscriptionEngine.enqueueTranscription(characterId, voiceId, file, language, expression, true)
            .then(async (result) => {
                if (result.success && result.voiceId) {
                    const latestCharacters = useRuntimeStore.getState().allCharacters;
                    let character = latestCharacters.find(c => c.id === characterId) ?? null;
                    if (!character) {
                        character = await loadRawCharacter(characterId);
                    }
                    if (character) {
                        const existingVoices: Voice[] = character.voices ? [...character.voices] : [];
                        const targetIdx = existingVoices.findIndex(v => v.id === result.voiceId);
                        if (targetIdx !== -1) {
                            existingVoices[targetIdx] = {
                                ...existingVoices[targetIdx],
                                text: existingVoices[targetIdx].text || result.transcript || '',
                                ...(result.language || existingVoices[targetIdx].language
                                    ? { language: existingVoices[targetIdx].language || result.language }
                                    : {}),
                                ...(result.expression || existingVoices[targetIdx].expression
                                    ? { expression: existingVoices[targetIdx].expression || result.expression }
                                    : {}),
                            };
                        } else {
                            existingVoices.push({
                                id: result.voiceId,
                                text: result.transcript || '',
                                ...(result.language ? { language: result.language } : {}),
                                ...(result.expression ? { expression: result.expression } : {}),
                            });
                        }
                        const updatedCharacter: Character = {
                            ...character,
                            voices: existingVoices,
                        };
                        onSaveCharacter(updatedCharacter);
                    }
                    addToast('✅ Voice line transcribed and saved!', 'success');
                } else {
                    addToast('❌ Voice transcription failed.', 'error');
                }
            })
            .catch(err => {
                console.error('[AppModals] Background voice transcribe failed:', err);
                addToast(`❌ Transcription error: ${err.message}`, 'error');
            });
    }, [addToast, onSaveCharacter]);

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
                transportIds: interactionData.transports?.map(t => t.id) ?? [],
                eventIds: interactionData.events?.map(e => e.id) ?? [],
                interactionHistories: {},
                transportHistory: [],
                scenes: interactionData.scenes ?? {},
                worldIds: interactionData.worldIds ?? [],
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
    const hosterOwnedTransports = useMemo(() => isMultiplayerClient ? interactionData?.transports : undefined, [isMultiplayerClient, interactionData]);
    const hosterOwnedEvents = useMemo(() => isMultiplayerClient ? interactionData?.events : undefined, [isMultiplayerClient, interactionData]);

    useEffect(() => {
        if (modals.interactionDataList?.isOpen) {
            ensureChatsLoaded();
        }
    }, [modals.interactionDataList?.isOpen, ensureChatsLoaded]);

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

    if (!modals || !modals.settings) return null;

    return (
        <>
            {/* ─── Tool / Utility Modals ─── */}
            {modals.settings.isOpen && (
                <SettingsModal
                    onClose={modals.settings.onClose}
                    onOpenModelUsageControl={modals.modelUsageControl.onOpen}
                    onOpenParticipantControl={modals.participantControl.onOpen}
                    onOpenAlternateTimelines={modals.alternateTimelines.onOpen}
                    onOpenToolPermissions={modals.toolPermissions?.onOpen}
                    onOpenDeviceSecurity={modals.deviceSecurity.onOpen}
                    onOpenPromptGuide={modals.promptGuide.onOpen}
                    onOpenAIRecommendation={modals.aiRecommendation.onOpen}
                    onOpenVoiceGeneration={modals.voiceGeneration.onOpen}
                    onOpenRestrictionReduction={modals.restrictionReduction.onOpen}
                    onOpenCharacterCardImporter={modals.cardImport.onOpen}
                    onOpenDataImporter={modals.importData.onOpen}
                    onOpenDataExporter={modals.exportData.onOpen}
                    onOpenDataManager={modals.dataManager.onOpen}
                    onOpenSuperSearch={modals.superSearch.onOpen}
                    onOpenGpuMonitor={modals.gpuMonitor.onOpen}
                    onOpenModelInferenceManager={modals.modelInferenceManager.onOpen}
                />
            )}

            {/* ─── Manager Modals (Ordered by entityType in types.ts) ─── */}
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
                        const fullCharacter = (isLocal && character.languageModelTokenSampler) ? character : (isLocal ? await loadFullCharacter(character.id) : character);
                        characterModalProperties.onOpen(fullCharacter || character, isHosterItem);
                    }}
                    onDelete={characterModalProperties.onDelete}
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
                    onDelete={contextModalProperties.onDelete}
                    onCreateNew={() => contextModalProperties.onOpen()}
                    renderSubtext={renderContextSubtext}
                    emptyMessage="No contexts found."
                    actionLabel="Delete"
                    orderedListMode={true}
                    currentOrderIds={interactionData?.contexts?.map(context => context.id) || []}
                    onToggleOrder={onToggleContext}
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
                    onDelete={locationModalProperties.onDelete}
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
                    onDelete={audioTrackModalProperties.onDelete}
                    onCreateNew={() => audioTrackModalProperties.onOpen()}
                    renderSubtext={(audioTrack: AudioTrack) => `${audioTrack.audioCategory === 'ambient' ? '🌿' : audioTrack.audioCategory === 'music' ? '🎵' : '💥'} ${audioTrack.loop ? '🔁' : '▶️'} Vol: ${Math.round(audioTrack.volume * 100)}%${audioTrack.priority > 0 ? ` • ⬆${audioTrack.priority}` : ''}${(audioTrack.locationIdBindings?.length ?? 0) > 0 ? ` • 📍${audioTrack.locationIdBindings!.length}` : ''}${(audioTrack.eventIdBindings?.length ?? 0) > 0 ? ` • 📅${audioTrack.eventIdBindings!.length}` : ''}${(audioTrack.transportIdBindings?.length ?? 0) > 0 ? ` • 🛞${audioTrack.transportIdBindings!.length}` : ''}${(audioTrack.contextIdBindings?.length ?? 0) > 0 ? ` • 📜${audioTrack.contextIdBindings!.length}` : ''}${(audioTrack.characterIdBindings?.length ?? 0) > 0 ? ` • 🎭${audioTrack.characterIdBindings!.length}` : ''}`}
                    emptyMessage="No audio tracks found."
                    actionLabel="Delete"
                    orderedListMode={true}
                    currentOrderIds={interactionData?.audioTracks?.map(track => track.id) || []}
                    onToggleOrder={onToggleAudioTrack}
                />
            )}
            {modals.transportList?.isOpen && (
                <ManagerModal
                    title="Transports"
                    entityType={'transport' as entityType}
                    localLibraryItems={allTransports}
                    hosterOwnedItems={hosterOwnedTransports}
                    isAdministrator={isAdministrator}
                    onClose={modals.transportList.onClose}
                    onSelect={(transport: Transport, isHosterItem: boolean) => transportModalProperties.onOpen(transport, isHosterItem)}
                    onDelete={transportModalProperties.onDelete}
                    onCreateNew={() => transportModalProperties.onOpen()}
                    renderSubtext={(transport: Transport) => `Cap: ${transport.capacity} • Energy: ${transport.maximumEnergy} (${transport.energyConsumptionPerKilometer}/km)${(transport.images?.length ?? 0) > 0 ? ` • 🖼️${transport.images!.length}` : ''}${transport.ownerIdBindings?.length ? ` • 🔑${transport.ownerIdBindings.length}` : ''}${transport.description ? `- ${transport.description}` : ''}`}
                    emptyMessage="No transports found."
                    actionLabel="Delete"
                    orderedListMode={true}
                    currentOrderIds={interactionData?.transports?.map(transport => transport.id) || []}
                    onToggleOrder={onToggleTransport}
                />
            )}
            {modals.eventList?.isOpen && (
                <ManagerModal
                    title="Events"
                    entityType={'event' as entityType}
                    localLibraryItems={allEvents}
                    hosterOwnedItems={hosterOwnedEvents}
                    isAdministrator={isAdministrator}
                    onClose={modals.eventList.onClose}
                    onSelect={(eventItem: Event, isHosterItem: boolean) => eventModalProperties.onOpen(eventItem, isHosterItem)}
                    onDelete={eventModalProperties.onDelete}
                    onCreateNew={() => eventModalProperties.onOpen()}
                    renderSubtext={(eventItem: Event) => `${eventItem.text ? `📝 ${eventItem.text.length} chars` : 'No text'}${(eventItem.images?.length ?? 0) > 0 ? ` • 🖼️${eventItem.images!.length}` : ''}${eventItem.characterIdBindings?.length ? ` • 🎭${eventItem.characterIdBindings.length}` : ''}${eventItem.locationIdBindings?.length ? ` • 📍${eventItem.locationIdBindings.length}` : ''}${eventItem.eventIdBindings?.length ? ` • 🔗${eventItem.eventIdBindings.length}` : ''}`}
                    emptyMessage="No events found."
                    actionLabel="Delete"
                    orderedListMode={true}
                    currentOrderIds={interactionData?.events?.map(eventItem => eventItem.id) || []}
                    onToggleOrder={onToggleEvent}
                />
            )}
            {modals.worldList.isOpen && (
                <ManagerModal
                    title="Worlds"
                    entityType={'world' as entityType}
                    localLibraryItems={allWorlds}
                    onClose={modals.worldList.onClose}
                    onSelect={(world: World) => worldModalProperties.onOpen(world)}
                    onDelete={worldModalProperties.onDelete}
                    onCreateNew={() => worldModalProperties.onOpen()}
                    renderSubtext={(world: World) => {
                        const parts = [
                            world.characterIds.length > 0 ? `${world.characterIds.length} characters` : null,
                            world.contextIds.length > 0 ? `${world.contextIds.length} contexts` : null,
                            world.locationIds.length > 0 ? `${world.locationIds.length} locations` : null,
                            world.audioTrackIds?.length > 0 ? `${world.audioTrackIds.length} audios` : null,
                            world.transportIds?.length > 0 ? `${world.transportIds.length} transports` : null,
                            world.eventIds?.length > 0 ? `${world.eventIds.length} events` : null,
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
                    renderSubtext={(promptBlock: PromptBlock) => `${promptBlock.text ? `📝 ${promptBlock.text.length} characters` : ''}${(promptBlock.images?.length ?? 0) > 0 ? ` • 🖼️ ${promptBlock.images!.length}` : ''}${(promptBlock.characterIdBindings?.length ?? 0) > 0 ? ` • 🎭${promptBlock.characterIdBindings!.length}` : ''}${(promptBlock.contextIdBindings?.length ?? 0) > 0 ? ` • 📜${promptBlock.contextIdBindings!.length}` : ''}${(promptBlock.locationIdBindings?.length ?? 0) > 0 ? ` • 📍${promptBlock.locationIdBindings!.length}` : ''}${(promptBlock.transportIdBindings?.length ?? 0) > 0 ? ` • 🛞${promptBlock.transportIdBindings!.length}` : ''}${(promptBlock.eventIdBindings?.length ?? 0) > 0 ? ` • 📅${promptBlock.eventIdBindings!.length}` : ''}`}
                    emptyMessage="No prompt blocks found."
                    actionLabel="Delete"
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
                />
            )}
            {modals.languageModelList.isOpen && (
                <ManagerModal
                    title="Language Models"
                    entityType={'languageModel' as entityType}
                    localLibraryItems={allLanguageModels}
                    onClose={modals.languageModelList.onClose}
                    onSelect={(model: LanguageModel) => languageModelModalProperties.onOpen(model)}
                    onDelete={languageModelModalProperties.onDelete}
                    onCreateNew={() => languageModelModalProperties.onOpen()}
                    renderSubtext={(model: LanguageModel) => renderLanguageModelSubtext(model, runningLanguageModels, selectedLanguageModelId)}
                    emptyMessage="No models available."
                    actionLabel="Delete"
                    orderedListMode={false}
                    selectedId={selectedLanguageModelId || undefined}
                    secondaryActiveIds={strategyModelIds}
                    onSelectItem={(model: LanguageModel) => toggleLanguageModelLoad(model.id)}
                    specialActionTooltip={(model: LanguageModel) => {
                        const modelStatus = runningLanguageModels[model.id];
                        const isCloud = !!model.apiKey && !!model.backend && cloudBackends.includes(model.backend as cloudBackend);
                        const inStrategy = strategyModelIds.has(model.id);
                        if (inStrategy && activeLanguageModelStrategy && selectedLanguageModelId !== model.id) return `★ In strategy "${activeLanguageModelStrategy.name}"- Click to select & override strategy`;
                        if (isCloud && selectedLanguageModelId === model.id) return '☁️ Cloud Model- Click to Deselect';
                        if (isCloud) return '☁️ Cloud Model- Click to Select (Overrides Strategy)';
                        if (modelStatus?.isRunning && modelStatus?.isIdle && selectedLanguageModelId === model.id) return '⏹ Stop & Deselect';
                        if (modelStatus?.isRunning && modelStatus?.isIdle) return '⏹ Stop Model';
                        if (modelStatus?.isRunning && !modelStatus?.isIdle) return '⏳ Loading...';
                        if (selectedLanguageModelId === model.id) return '✓ Already Selected- Click to Load';
                        return '▶ Load & Select Model (Overrides Strategy)';
                    }}
                />
            )}
            {modals.textToSpeechModelList?.isOpen && (
                <ManagerModal
                    title="Text-To-Speech Models"
                    entityType={'textToSpeechModel' as entityType}
                    localLibraryItems={allTextToSpeechModels}
                    onClose={modals.textToSpeechModelList.onClose}
                    onSelect={(model: TextToSpeechModel) => textToSpeechModelModalProperties.onOpen(model)}
                    onDelete={textToSpeechModelModalProperties.onDelete}
                    onCreateNew={() => textToSpeechModelModalProperties.onOpen()}
                    renderSubtext={(model: TextToSpeechModel) => renderTextToSpeechModelSubtext(model, runningTextToSpeechModels ?? {}, selectedTextToSpeechModelId)}
                    emptyMessage="No text-to-speech models available."
                    actionLabel="Delete"
                    orderedListMode={false}
                    selectedId={selectedTextToSpeechModelId || undefined}
                    secondaryActiveIds={textToSpeechStrategyModelIds}
                    onSelectItem={(model: TextToSpeechModel) => toggleTextToSpeechModelLoad(model.id)}
                    specialActionTooltip={(model: TextToSpeechModel) => {
                        const modelStatus = runningTextToSpeechModels?.[model.id];
                        const isCloud = !!model.apiKey || (!!model.backend && cloudBackends.includes(model.backend as cloudBackend));
                        const inStrategy = textToSpeechStrategyModelIds.has(model.id);
                        if (inStrategy && activeTextToSpeechModelStrategy && selectedTextToSpeechModelId !== model.id) return `★ In strategy "${activeTextToSpeechModelStrategy.name}"- Click to select & override strategy`;
                        if (isCloud && selectedTextToSpeechModelId === model.id) return '☁️ Cloud Model- Click to Deselect';
                        if (isCloud) return '☁️ Cloud Model- Click to Select (Overrides Strategy)';
                        if (modelStatus?.isRunning && modelStatus?.isIdle && selectedTextToSpeechModelId === model.id) return '⏹ Stop & Deselect';
                        if (modelStatus?.isRunning && modelStatus?.isIdle) return '⏹ Stop Model';
                        if (modelStatus?.isRunning && !modelStatus?.isIdle) return '⏳ Loading...';
                        if (selectedTextToSpeechModelId === model.id) return '✓ Already Selected- Click to Load';
                        return '▶ Load & Select Model (Overrides Strategy)';
                    }}
                />
            )}
            {modals.speechToTextModelList?.isOpen && (
                <ManagerModal
                    title="Speech-To-Text Models"
                    entityType={'speechToTextModel' as entityType}
                    localLibraryItems={allSpeechToTextModels}
                    onClose={modals.speechToTextModelList.onClose}
                    onSelect={(model: SpeechToTextModel) => speechToTextModelModalProperties.onOpen(model)}
                    onDelete={speechToTextModelModalProperties.onDelete}
                    onCreateNew={() => speechToTextModelModalProperties.onOpen()}
                    renderSubtext={(model: SpeechToTextModel) => renderSpeechToTextModelSubtext(model, runningSpeechToTextModels ?? {}, selectedSpeechToTextModelId)}
                    emptyMessage="No speech-to-text models available."
                    actionLabel="Delete"
                    orderedListMode={false}
                    selectedId={selectedSpeechToTextModelId || undefined}
                    secondaryActiveIds={speechToTextStrategyModelIds}
                    onSelectItem={(model: SpeechToTextModel) => toggleSpeechToTextModelLoad(model.id)}
                    specialActionTooltip={(model: SpeechToTextModel) => {
                        const modelStatus = runningSpeechToTextModels?.[model.id];
                        const isCloud = !!model.apiKey || (!!model.backend && cloudBackends.includes(model.backend as cloudBackend));
                        const inStrategy = speechToTextStrategyModelIds.has(model.id);
                        if (inStrategy && activeSpeechToTextModelStrategy && selectedSpeechToTextModelId !== model.id) return `★ In strategy "${activeSpeechToTextModelStrategy.name}"- Click to select & override strategy`;
                        if (isCloud && selectedSpeechToTextModelId === model.id) return '☁️ Cloud Model- Click to Deselect';
                        if (isCloud) return '☁️ Cloud Model- Click to Select (Overrides Strategy)';
                        if (modelStatus?.isRunning && modelStatus?.isIdle && selectedSpeechToTextModelId === model.id) return '⏹ Stop & Deselect';
                        if (modelStatus?.isRunning && modelStatus?.isIdle) return '⏹ Stop Model';
                        if (modelStatus?.isRunning && !modelStatus?.isIdle) return '⏳ Loading...';
                        if (selectedSpeechToTextModelId === model.id) return '✓ Already Selected- Click to Load';
                        return '▶ Load & Select Model (Overrides Strategy)';
                    }}
                />
            )}
            {modals.imageGenerationModelList.isOpen && (
                <ManagerModal
                    title="Image Models"
                    entityType={'imageGenerationModel' as entityType}
                    localLibraryItems={allImageGenerationModels}
                    onClose={modals.imageGenerationModelList.onClose}
                    onSelect={(model: ImageGenerationModel) => imageGenerationModelModalProperties.onOpen(model)}
                    onDelete={imageGenerationModelModalProperties.onDelete}
                    onCreateNew={() => imageGenerationModelModalProperties.onOpen()}
                    renderSubtext={(model: ImageGenerationModel) => renderImageGenerationModelSubtext(model, runningImageGenerationModels, selectedImageGenerationModelId)}
                    emptyMessage="No models available."
                    actionLabel="Delete"
                    orderedListMode={false}
                    selectedId={selectedImageGenerationModelId || undefined}
                    secondaryActiveIds={imageStrategyModelIds}
                    onSelectItem={(model: ImageGenerationModel) => toggleImageGenerationModelLoad(model.id)}
                    specialActionTooltip={(model: ImageGenerationModel) => {
                        const modelStatus = runningImageGenerationModels[model.id];
                        const isCloud = !!model.apiKey && !!model.backend && cloudBackends.includes(model.backend as cloudBackend);
                        const inStrategy = imageStrategyModelIds.has(model.id);
                        if (inStrategy && activeImageGenerationModelStrategy && selectedImageGenerationModelId !== model.id) return `★ In strategy "${activeImageGenerationModelStrategy.name}"- Click to select & override strategy`;
                        if (isCloud && selectedImageGenerationModelId === model.id) return '☁️ Cloud Model- Click to Deselect';
                        if (isCloud) return '☁️ Cloud Model- Click to Select (Overrides Strategy)';
                        if (modelStatus?.isRunning && modelStatus?.isIdle && selectedImageGenerationModelId === model.id) return '⏹ Stop & Deselect';
                        if (modelStatus?.isRunning && modelStatus?.isIdle) return '⏹ Stop Model';
                        if (modelStatus?.isRunning && !modelStatus?.isIdle) return '⏳ Loading...';
                        if (selectedImageGenerationModelId === model.id) return '✓ Already Selected- Click to Load';
                        return '▶ Load & Select Model (Overrides Strategy)';
                    }}
                />
            )}
            {modals.videoGenerationModelList?.isOpen && (
                <ManagerModal
                    title="Video Models"
                    entityType={'videoGenerationModel' as entityType}
                    localLibraryItems={allVideoGenerationModels}
                    onClose={modals.videoGenerationModelList.onClose}
                    onSelect={(model: VideoGenerationModel) => videoGenerationModelModalProperties.onOpen(model)}
                    onDelete={videoGenerationModelModalProperties.onDelete}
                    onCreateNew={() => videoGenerationModelModalProperties.onOpen()}
                    renderSubtext={(model: VideoGenerationModel) => renderVideoGenerationModelSubtext(model, runningVideoGenerationModels ?? {}, selectedVideoGenerationModelId)}
                    emptyMessage="No video models available."
                    actionLabel="Delete"
                    orderedListMode={false}
                    selectedId={selectedVideoGenerationModelId || undefined}
                    secondaryActiveIds={videoStrategyModelIds}
                    onSelectItem={(model: VideoGenerationModel) => toggleVideoGenerationModelLoad(model.id)}
                    specialActionTooltip={(model: VideoGenerationModel) => {
                        const modelStatus = runningVideoGenerationModels?.[model.id];
                        const isCloud = !!model.apiKey || (!!model.backend && cloudBackends.includes(model.backend as cloudBackend));
                        const inStrategy = videoStrategyModelIds.has(model.id);
                        if (inStrategy && activeVideoGenerationModelStrategy && selectedVideoGenerationModelId !== model.id) return `★ In strategy "${activeVideoGenerationModelStrategy.name}"- Click to select & override strategy`;
                        if (isCloud && selectedVideoGenerationModelId === model.id) return '☁️ Cloud Model- Click to Deselect';
                        if (isCloud) return '☁️ Cloud Model- Click to Select (Overrides Strategy)';
                        if (modelStatus?.isRunning && modelStatus?.isIdle && selectedVideoGenerationModelId === model.id) return '⏹ Stop & Deselect';
                        if (modelStatus?.isRunning && modelStatus?.isIdle) return '⏹ Stop Model';
                        if (modelStatus?.isRunning && !modelStatus?.isIdle) return '⏳ Loading...';
                        if (selectedVideoGenerationModelId === model.id) return '✓ Already Selected- Click to Load';
                        return '▶ Load & Select Model (Overrides Strategy)';
                    }}
                />
            )}
            {modals.decisionModelList?.isOpen && (
                <ManagerModal
                    title="Decision Models"
                    entityType={'decisionModel' as entityType}
                    localLibraryItems={allDecisionModels}
                    onClose={modals.decisionModelList.onClose}
                    onSelect={(model: DecisionModel) => decisionModelModalProperties.onOpen(model)}
                    onDelete={decisionModelModalProperties.onDelete}
                    onCreateNew={() => decisionModelModalProperties.onOpen()}
                    renderSubtext={(model: DecisionModel) => renderDecisionModelSubtext(model, runningDecisionModels ?? {}, selectedDecisionModelId)}
                    emptyMessage="No decision models available."
                    actionLabel="Delete"
                    orderedListMode={false}
                    selectedId={selectedDecisionModelId || undefined}
                    secondaryActiveIds={decisionStrategyModelIds}
                    onSelectItem={(model: DecisionModel) => toggleDecisionModelLoad(model.id)}
                    specialActionTooltip={(model: DecisionModel) => {
                        const modelStatus = runningDecisionModels?.[model.id];
                        const isCloud = !!model.apiKey || (!!model.backend && cloudBackends.includes(model.backend as cloudBackend));
                        const inStrategy = decisionStrategyModelIds.has(model.id);
                        if (inStrategy && activeDecisionModelStrategy && selectedDecisionModelId !== model.id) return `★ In strategy "${activeDecisionModelStrategy.name}"- Click to select & override strategy`;
                        if (isCloud && selectedDecisionModelId === model.id) return '☁️ Cloud Model- Click to Deselect';
                        if (isCloud) return '☁️ Cloud Model- Click to Select (Overrides Strategy)';
                        if (modelStatus?.isRunning && modelStatus?.isIdle && selectedDecisionModelId === model.id) return '⏹ Stop & Deselect';
                        if (modelStatus?.isRunning && modelStatus?.isIdle) return '⏹ Stop Model';
                        if (modelStatus?.isRunning && !modelStatus?.isIdle) return '⏳ Loading...';
                        if (selectedDecisionModelId === model.id) return '✓ Already Selected- Click to Load';
                        return '▶ Load & Select Model (Overrides Strategy)';
                    }}
                />
            )}
            {modals.tokenSamplerList.isOpen && (
                <ManagerModal
                    title="Token Samplers"
                    entityType={'tokenSampler' as entityType}
                    localLibraryItems={allTokenSamplers}
                    onClose={modals.tokenSamplerList.onClose}
                    onSelect={(tokenSampler: TokenSampler) => tokenSamplerModalProperties.onOpen(tokenSampler)}
                    onDelete={tokenSamplerModalProperties.onDelete}
                    onCreateNew={() => tokenSamplerModalProperties.onOpen()}
                    renderSubtext={(tokenSampler: TokenSampler) => `Temp: ${tokenSampler?.parameters?.temperature}, TopP: ${tokenSampler?.parameters?.top_p}, Tokens: ${tokenSampler?.maximumNumberOfTokens}`}
                    emptyMessage="No Token Samplers found."
                    actionLabel="Delete"
                />
            )}
            {modals.stopPatternList.isOpen && (
                <ManagerModal
                    title="Stop Patterns"
                    entityType={'stopPattern' as entityType}
                    localLibraryItems={allStopPatterns}
                    onClose={modals.stopPatternList.onClose}
                    onSelect={(stopPattern: StopPattern) => stopPatternModalProperties.onOpen(stopPattern)}
                    onDelete={stopPatternModalProperties.onDelete}
                    onCreateNew={() => stopPatternModalProperties.onOpen()}
                    renderSubtext={(stopPattern: StopPattern) => {
                        const hasActivationTriggers = (stopPattern.regularExpressionActivationTriggers?.length ?? 0) > 0;
                        return (<span style={{ fontFamily: 'monospace', whiteSpace: 'pre-wrap', wordBreak: 'break-all', display: 'block' }}>{hasActivationTriggers ? '⚡' : '📌'} Pattern: {stopPattern.pattern}</span>);
                    }}
                    emptyMessage="No stop patterns found."
                    actionLabel="Delete"
                    orderedListMode={false}
                />
            )}
            {modals.summarizerList?.isOpen && (
                <ManagerModal
                    title="Summarizers"
                    entityType={'summarizer' as entityType}
                    localLibraryItems={allSummarizers}
                    onClose={modals.summarizerList.onClose}
                    onSelect={(summarizer: Summarizer) => summarizerModalProperties.onOpen(summarizer)}
                    onDelete={summarizerModalProperties.onDelete}
                    onCreateNew={() => summarizerModalProperties.onOpen()}
                    renderSubtext={(summarizer: Summarizer) => {
                        const details: string[] = [`Strategy: ${summarizer.strategyType}`];
                        if (summarizer.strategyType === 'Sliding Window Replace') {
                            details.push(`Window: ${summarizer.slidingWindowSize ?? 10}`);
                        } else if (summarizer.strategyType === 'Periodic Compression') {
                            details.push(`Interval: ${summarizer.periodicCompressionInterval ?? 20}`, `Chunk: ${summarizer.periodicCompressionChunkSize ?? 10}`);
                        } else if (summarizer.strategyType === 'Recursive Summary') {
                            details.push(`Chunk: ${summarizer.recursiveSummaryChunkSize ?? 10}`, `Depth: ${summarizer.recursiveSummaryMaximumDepth ?? 3}`);
                        } else if (summarizer.strategyType === 'Observation Masking') {
                            details.push(`Threshold: ${summarizer.maskingRelevanceThreshold ?? 0.3}`, `Weight: ${summarizer.maskingKeywordWeight ?? 0.7}`);
                        } else if (summarizer.strategyType === 'Entropy Pruning') {
                            details.push(`Chunk: ${summarizer.entropyPruningChunkSize ?? 3}`, `Threshold: ${summarizer.entropyPruningThreshold ?? 0.35}`, `Raw Budget: ${summarizer.entropyPruningTokenBudget ?? 2000}`);
                        }
                        if (summarizer.summaryTokenBudget) details.push(`Budget: ${summarizer.summaryTokenBudget}`);
                        if (summarizer.triggerTokenThreshold && summarizer.triggerTokenThreshold > 0) details.push(`Trigger: ${summarizer.triggerTokenThreshold}`);
                        return details.join(' • ');
                    }}
                    emptyMessage="No summarizers found."
                    actionLabel="Delete"
                    orderedListMode={false}
                />
            )}
            {modals.retrievalConfigurationList.isOpen && (
                <ManagerModal
                    title="Retrieval Configurations"
                    entityType={'retrievalConfiguration' as entityType}
                    localLibraryItems={allRetrievalConfigurations}
                    onClose={modals.retrievalConfigurationList.onClose}
                    onSelect={(config: RetrievalConfiguration) => retrievalConfigurationModalProperties.onOpen(config)}
                    onDelete={retrievalConfigurationModalProperties.onDelete}
                    onCreateNew={() => retrievalConfigurationModalProperties.onOpen()}
                    renderSubtext={(config: RetrievalConfiguration) => `Strategy: ${config.retrievalStrategy} • Top-K: ${config.topK} • Threshold: ${config.similarityThreshold} • Budget: ${config.tokenBudget}`}
                    emptyMessage="No retrieval configurations found."
                    actionLabel="Delete"
                    orderedListMode={false}
                />
            )}
            {modals.applicationProgrammingInterfaceKeyContainerList?.isOpen && (
                <ManagerModal
                    title="API Key Containers"
                    entityType={'applicationProgrammingInterfaceKeyContainer' as entityType}
                    localLibraryItems={allApplicationProgrammingInterfaceKeyContainers}
                    onClose={modals.applicationProgrammingInterfaceKeyContainerList.onClose}
                    onSelect={(container: ApplicationProgrammingInterfaceKeyContainer) => applicationProgrammingInterfaceKeyContainerModalProperties.onOpen(container)}
                    onDelete={applicationProgrammingInterfaceKeyContainerModalProperties.onDelete}
                    onCreateNew={() => applicationProgrammingInterfaceKeyContainerModalProperties.onOpen()}
                    renderSubtext={(container: ApplicationProgrammingInterfaceKeyContainer) => {
                        const keysMap = container.applicationProgrammingInterfaceKeys || {};
                        const openWeatherCount = keysMap['Open-Meteo']?.length ?? 0;
                        const openWebNinjaCount = keysMap['OpenWeb Ninja']?.length ?? 0;
                        const serpApiCount = keysMap['SerpApi']?.length ?? 0;
                        const totalKeys = openWeatherCount + openWebNinjaCount + serpApiCount;
                        const parts = [
                            `🔑 ${totalKeys} key${totalKeys === 1 ? '' : 's'}`,
                            openWeatherCount > 0 ? `OpenWeather: ${openWeatherCount}` : null,
                            openWebNinjaCount > 0 ? `OpenWeb Ninja: ${openWebNinjaCount}` : null,
                            serpApiCount > 0 ? `SerpApi: ${serpApiCount}` : null,
                            container.description ? `— ${container.description}` : null,
                        ].filter(Boolean);
                        return parts.join(' • ');
                    }}
                    emptyMessage="No API key containers found."
                    actionLabel="Delete"
                    orderedListMode={false}
                    selectedId={selectedApplicationProgrammingInterfaceKeyContainerId || undefined}
                    onSelectItem={
                        toggleApplicationProgrammingInterfaceKeyContainer
                            ? (container: ApplicationProgrammingInterfaceKeyContainer) => toggleApplicationProgrammingInterfaceKeyContainer(container.id)
                            : undefined
                    }
                    specialActionTooltip={
                        toggleApplicationProgrammingInterfaceKeyContainer
                            ? (container: ApplicationProgrammingInterfaceKeyContainer) =>
                                selectedApplicationProgrammingInterfaceKeyContainerId === container.id
                                    ? `Deactivate ${container.name}`
                                    : `Activate ${container.name}`
                            : undefined
                    }
                />
            )}
            {modals.languageModelStrategyList?.isOpen && (
                <ManagerModal
                    title="Language Model Strategies"
                    entityType={'languageModelStrategy' as entityType}
                    localLibraryItems={allLanguageModelStrategies}
                    onClose={modals.languageModelStrategyList.onClose}
                    onSelect={(strategy: LanguageModelStrategy) => languageModelStrategyModalProperties.onOpen(strategy)}
                    onDelete={languageModelStrategyModalProperties.onDelete}
                    onCreateNew={() => languageModelStrategyModalProperties.onOpen()}
                    renderSubtext={renderLanguageModelStrategySubtext}
                    emptyMessage="No language model strategies found."
                    actionLabel="Delete"
                    orderedListMode={false}
                    selectedId={selectedLanguageModelStrategyId || undefined}
                    onSelectItem={(strategy: LanguageModelStrategy) => activateLanguageModelStrategy(strategy.id)}
                    specialActionTooltip={(strategy: LanguageModelStrategy) => selectedLanguageModelStrategyId === strategy.id ? `Deactivate ${strategy.name}` : `Activate ${strategy.name} (Deselects Direct Model)`}
                />
            )}
            {modals.textToSpeechModelStrategyList?.isOpen && (
                <ManagerModal
                    title="Text-To-Speech Model Strategies"
                    entityType={'textToSpeechModelStrategy' as entityType}
                    localLibraryItems={allTextToSpeechModelStrategies}
                    onClose={modals.textToSpeechModelStrategyList.onClose}
                    onSelect={(strategy: TextToSpeechModelStrategy) => textToSpeechModelStrategyModalProperties.onOpen(strategy)}
                    onDelete={textToSpeechModelStrategyModalProperties.onDelete}
                    onCreateNew={() => textToSpeechModelStrategyModalProperties.onOpen()}
                    renderSubtext={renderTextToSpeechModelStrategySubtext}
                    emptyMessage="No text-to-speech model strategies found."
                    actionLabel="Delete"
                    orderedListMode={false}
                    selectedId={selectedTextToSpeechModelStrategyId || undefined}
                    onSelectItem={(strategy: TextToSpeechModelStrategy) => activateTextToSpeechModelStrategy(strategy.id)}
                    specialActionTooltip={(strategy: TextToSpeechModelStrategy) => selectedTextToSpeechModelStrategyId === strategy.id ? `Deactivate ${strategy.name}` : `Activate ${strategy.name} (Deselects Direct Model)`}
                />
            )}
            {modals.speechToTextModelStrategyList?.isOpen && (
                <ManagerModal
                    title="Speech-To-Text Model Strategies"
                    entityType={'speechToTextModelStrategy' as entityType}
                    localLibraryItems={allSpeechToTextModelStrategies}
                    onClose={modals.speechToTextModelStrategyList.onClose}
                    onSelect={(strategy: SpeechToTextModelStrategy) => speechToTextModelStrategyModalProperties.onOpen(strategy)}
                    onDelete={speechToTextModelStrategyModalProperties.onDelete}
                    onCreateNew={() => speechToTextModelStrategyModalProperties.onOpen()}
                    renderSubtext={renderSpeechToTextModelStrategySubtext}
                    emptyMessage="No speech-to-text model strategies found."
                    actionLabel="Delete"
                    orderedListMode={false}
                    selectedId={selectedSpeechToTextModelStrategyId || undefined}
                    onSelectItem={(strategy: SpeechToTextModelStrategy) => activateSpeechToTextModelStrategy(strategy.id)}
                    specialActionTooltip={(strategy: SpeechToTextModelStrategy) => selectedSpeechToTextModelStrategyId === strategy.id ? `Deactivate ${strategy.name}` : `Activate ${strategy.name} (Deselects Direct Model)`}
                />
            )}
            {modals.imageGenerationModelStrategyList?.isOpen && (
                <ManagerModal
                    title="Image Model Strategies"
                    entityType={'imageGenerationModelStrategy' as entityType}
                    localLibraryItems={allImageGenerationModelStrategies}
                    onClose={modals.imageGenerationModelStrategyList.onClose}
                    onSelect={(strategy: ImageGenerationModelStrategy) => imageGenerationModelStrategyModalProperties.onOpen(strategy)}
                    onDelete={imageGenerationModelStrategyModalProperties.onDelete}
                    onCreateNew={() => imageGenerationModelStrategyModalProperties.onOpen()}
                    renderSubtext={renderImageGenerationModelStrategySubtext}
                    emptyMessage="No image model strategies found."
                    actionLabel="Delete"
                    orderedListMode={false}
                    selectedId={selectedImageGenerationModelStrategyId || undefined}
                    onSelectItem={(strategy: ImageGenerationModelStrategy) => activateImageGenerationModelStrategy(strategy.id)}
                    specialActionTooltip={(strategy: ImageGenerationModelStrategy) => selectedImageGenerationModelStrategyId === strategy.id ? `Deactivate ${strategy.name}` : `Activate ${strategy.name} (Deselects Direct Model)`}
                />
            )}
            {modals.videoGenerationModelStrategyList?.isOpen && (
                <ManagerModal
                    title="Video Model Strategies"
                    entityType={'videoGenerationModelStrategy' as entityType}
                    localLibraryItems={allVideoGenerationModelStrategies}
                    onClose={modals.videoGenerationModelStrategyList.onClose}
                    onSelect={(strategy: VideoGenerationModelStrategy) => videoGenerationModelStrategyModalProperties.onOpen(strategy)}
                    onDelete={videoGenerationModelStrategyModalProperties.onDelete}
                    onCreateNew={() => videoGenerationModelStrategyModalProperties.onOpen()}
                    renderSubtext={renderVideoGenerationModelStrategySubtext}
                    emptyMessage="No video model strategies found."
                    actionLabel="Delete"
                    orderedListMode={false}
                    selectedId={selectedVideoGenerationModelStrategyId || undefined}
                    onSelectItem={(strategy: VideoGenerationModelStrategy) => activateVideoGenerationModelStrategy(strategy.id)}
                    specialActionTooltip={(strategy: VideoGenerationModelStrategy) => selectedVideoGenerationModelStrategyId === strategy.id ? `Deactivate ${strategy.name}` : `Activate ${strategy.name} (Deselects Direct Model)`}
                />
            )}
            {modals.decisionModelStrategyList?.isOpen && (
                <ManagerModal
                    title="Decision Model Strategies"
                    entityType={'decisionModelStrategy' as entityType}
                    localLibraryItems={allDecisionModelStrategies}
                    onClose={modals.decisionModelStrategyList.onClose}
                    onSelect={(strategy: DecisionModelStrategy) => decisionModelStrategyModalProperties.onOpen(strategy)}
                    onDelete={decisionModelStrategyModalProperties.onDelete}
                    onCreateNew={() => decisionModelStrategyModalProperties.onOpen()}
                    renderSubtext={renderDecisionModelStrategySubtext}
                    emptyMessage="No decision model strategies found."
                    actionLabel="Delete"
                    orderedListMode={false}
                    selectedId={selectedDecisionModelStrategyId || undefined}
                    onSelectItem={(strategy: DecisionModelStrategy) => activateDecisionModelStrategy(strategy.id)}
                    specialActionTooltip={(strategy: DecisionModelStrategy) => selectedDecisionModelStrategyId === strategy.id ? `Deactivate ${strategy.name}` : `Activate ${strategy.name} (Deselects Direct Model)`}
                />
            )}
            {modals.profileList.isOpen && (
                <ManagerModal
                    title="Profiles"
                    entityType={'profile' as entityType}
                    localLibraryItems={allProfiles}
                    onClose={modals.profileList.onClose}
                    onSelect={(profile: Profile) => profileModalProperties.onOpen(profile)}
                    onDelete={profileModalProperties.onDelete}
                    onCreateNew={() => profileModalProperties.onOpen()}
                    renderSubtext={renderProfileSubtext}
                    emptyMessage="No profiles found."
                    actionLabel="Delete"
                    orderedListMode={false}
                    selectedId={interactionData?.profile?.id || undefined}
                    onSelectItem={(profile: Profile) => onActivateProfile(profile.id)}
                    specialActionTooltip={(profile: Profile) => interactionData?.profile?.id === profile.id ? `Deactivate ${profile.name}` : `Activate ${profile.name}`}
                />
            )}
            {modals.accountList.isOpen && (
                <ManagerModal
                    title="Accounts"
                    entityType={'account' as entityType}
                    localLibraryItems={allAccounts}
                    onClose={modals.accountList.onClose}
                    onSelect={(account: Account) => accountModalProperties.onOpen(account)}
                    onDelete={accountModalProperties.onDelete}
                    onCreateNew={() => accountModalProperties.onOpen()}
                    renderSubtext={(account: Account) => `👤 ${account.username}${account.url ? ` • 🔗 ${account.url}` : ''}`}
                    emptyMessage="No accounts found."
                    actionLabel="Delete"
                    onSelectItem={(account: Account) => onToggleAccount(account.id)}
                    specialActionTooltip={(account: Account) => currentAccountId === account.id ? `Deactivate ${account.name}` : `Activate ${account.name}`}
                    selectedId={currentAccountId || undefined}
                />
            )}
            {modals.multiplayerDataList.isOpen && (
                <ManagerModal
                    title="Multiplayer Data"
                    entityType={'multiplayerData' as entityType}
                    localLibraryItems={allMultiplayerData}
                    onClose={modals.multiplayerDataList.onClose}
                    onSelect={(multiplayerDataEntry: MultiplayerData) => multiplayerDataModalProperties.onOpen(multiplayerDataEntry)}
                    onDelete={multiplayerDataModalProperties.onDelete}
                    onCreateNew={() => multiplayerDataModalProperties.onOpen()}
                    renderSubtext={(multiplayerDataEntry: MultiplayerData) => `${multiplayerDataEntry.password ? '🔒' : '🔓'} ${Object.keys(multiplayerDataEntry.multiplayerDataAccountConfigurations || {}).length} accounts • ${multiplayerDataEntry.interactionDataIds.length} sessions`}
                    emptyMessage="No multiplayer data found."
                    actionLabel="Delete"
                />
            )}
            {modals.extensionList.isOpen && (
                <ManagerModal
                    title="Extensions"
                    entityType={'extension' as entityType}
                    localLibraryItems={allExtensions}
                    onClose={modals.extensionList.onClose}
                    onSelect={undefined}
                    onDelete={deleteExtension}
                    onCreateNew={() => addToast('Create Extension Modal coming soon!', 'info')}
                    renderSubtext={(extension: Extension) => renderExtensionSubtext({ extensionType: extension.extensionType, description: extension.description ?? '' })}
                    emptyMessage="No extensions available."
                    actionLabel="Delete"
                    orderedListMode={true}
                    onToggleOrder={onToggleExtension}
                />
            )}

            {/* ─── Feature & Control Modals ─── */}
            {modals.modelUsageControl.isOpen && <ModelUsageControlModal />}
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
            {modals.promptGuide.isOpen && (
                <PromptGuideModal onClose={modals.promptGuide.onClose} />
            )}
            {modals.aiRecommendation.isOpen && <AIRecommendationModal />}
            {modals.voiceGeneration?.isOpen && <VoiceGenerationModal />}
            {modals.restrictionReduction.isOpen && <RestrictionReductionModal />}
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
            {modals.cardImport.isOpen && <CharacterCardImporterModal />}
            {modals.importData.isOpen && (
                <DataImporterModal onClose={modals.importData.onClose} onImportComplete={onImportComplete} />
            )}
            {modals.exportData.isOpen && <DataExporterModal />}
            {modals.dataManager.isOpen && (
                <DataManagerModal
                    onDeleteMemory={deleteMemory}
                />
            )}
            {modals.superSearch?.isOpen && (
                <SuperSearchModal
                    isMultiplayerClient={isMultiplayerClient}
                    onSwitchChat={onSwitchChat}
                />
            )}
            {modals.deviceSecurity.isOpen && (
                <SecurityModal onClose={modals.deviceSecurity.onClose} />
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

            {/* ─── Editor Modals (Ordered by Entity / entityType in types.ts) ─── */}
            {characterModalProperties.isOpen && (
                <CharacterEditorModal
                    onCustomClose={() => { characterModalProperties.onClose(); }}
                    onCustomSave={(character: Character) => {
                        if (entityModals.activeModal?.onSaveRedirect) {
                            entityModals.activeModal.onSaveRedirect(character);
                            addToast('Applied character changes to AI recommendation.', 'success');
                        } else {
                            handleSaveCharacterWithEmbeddings(character);
                        }
                    }}
                    onVoiceTranscribeRequested={handleBackgroundVoiceTranscribe}
                />
            )}
            {contextModalProperties.isOpen && <ContextEditorModal />}
            {locationModalProperties.isOpen && <LocationEditorModal />}
            {audioTrackModalProperties.isOpen && <AudioTrackEditorModal />}
            {transportModalProperties.isOpen && <TransportEditorModal />}
            {eventModalProperties.isOpen && <EventEditorModal />}
            {worldModalProperties.isOpen && <WorldEditorModal />}
            {promptBlockModalProperties.isOpen && <PromptBlockEditorModal />}
            {languageModelModalProperties.isOpen && <LanguageModelEditorModal />}
            {textToSpeechModelModalProperties.isOpen && <TextToSpeechModelEditorModal />}
            {speechToTextModelModalProperties.isOpen && <SpeechToTextModelEditorModal />}
            {imageGenerationModelModalProperties.isOpen && <ImageGenerationModelEditorModal />}
            {videoGenerationModelModalProperties.isOpen && <VideoGenerationModelEditorModal />}
            {decisionModelModalProperties.isOpen && <DecisionModelEditorModal />}
            {tokenSamplerModalProperties.isOpen && <TokenSamplerEditorModal />}
            {stopPatternModalProperties.isOpen && <StopPatternEditorModal />}
            {summarizerModalProperties.isOpen && <SummarizerEditorModal />}
            {retrievalConfigurationModalProperties.isOpen && <RetrievalConfigurationEditorModal />}
            {applicationProgrammingInterfaceKeyContainerModalProperties.isOpen && <ApplicationProgrammingInterfaceKeyContainerEditorModal />}
            {languageModelStrategyModalProperties.isOpen && <LanguageModelStrategyEditorModal />}
            {textToSpeechModelStrategyModalProperties.isOpen && <TextToSpeechModelStrategyEditorModal />}
            {speechToTextModelStrategyModalProperties.isOpen && <SpeechToTextModelStrategyEditorModal />}
            {imageGenerationModelStrategyModalProperties.isOpen && <ImageGenerationModelStrategyEditorModal />}
            {videoGenerationModelStrategyModalProperties.isOpen && <VideoGenerationModelStrategyEditorModal />}
            {decisionModelStrategyModalProperties.isOpen && <DecisionModelStrategyEditorModal />}
            {profileModalProperties.isOpen && <ProfileEditorModal />}
            {accountModalProperties.isOpen && <AccountEditorModal />}
            {multiplayerDataModalProperties.isOpen && (
                <MultiplayerEditorModal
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

            {/* ─── User-Side Tool Permissions Manager Modal ─── */}
            {modals.toolPermissions?.isOpen && (
                <ToolPermissionsManagerModal
                    onClose={modals.toolPermissions.onClose}
                    allCharacters={allCharacters}
                    toolPermissions={toolPermissions}
                    onSavePermission={saveToolPermission}
                    onDeletePermission={deleteToolPermission}
                    onClearCharacterPermissions={deleteCharacterToolPermissions}
                />
            )}

            {/* ─── Runtime Tool Permission Prompt Modal ─── */}
            {pendingToolPermissionRequest && (
                <ToolPermissionRequestModal
                    request={pendingToolPermissionRequest}
                    onSavePermission={saveToolPermission}
                    onResolve={resolvePendingToolPermission}
                />
            )}
        </>
    );
}

export default AppModals;