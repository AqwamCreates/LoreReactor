// src/frontend_src/components/App.tsx

import type React from 'react';
import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { useToast } from '../contexts/ToastContext';
import { EntitiesProvider, type EntitiesContextValue } from '../contexts/EntitiesContext';
import { saveRawInteractionData, loadRawInteractionData, flushSaveQueue, getCharacterImageUrl } from '../storages/serverStorage';
import { addMessageToInteractionData } from '../utilities/interactionDataLogic';
import { createMessage } from '../utilities/messageLogic';
import { 
    assignInitialLocationsIfNeeded,
    getCurrentLocationId, 
    getReachableLocationsByCharacter, 
    isCharacterLockedFromLocation 
} from '../utilities/locationLogic';
import { useDisplayNameCache } from '../utilities/immersionLogic';
import { getCharacterStarterMessage, getEffectiveUseFrontCameraImage } from '../utilities/characterLogic';
import { sentimentEngine } from '../services/SentimentAnalysisEngine';
import { embeddingEngine } from '../services/EmbeddingEngine';
import { getLanguageModelEngine } from '../services/LanguageModelEngine';
import { getSpeechToTextModelEngine } from '../services/SpeechToTextModelEngine';
import { getSpeechToTextModelStrategyEngine } from '../services/SpeechToTextModelStrategyEngine';
import { buildModelLoadArguments, buildImageGenerationModelLoadArguments } from '../utilities/modelLoadArguments';
import { localURL } from '../../configurations';
import { cloudBackends } from '../dictionaries/languageModelInformation';
import { frontCameraEngine } from '../services/FrontCameraEngine';
import type {
    Character, Context, Location, AudioTrack, World,
    LanguageModel, TextToSpeechModel, SpeechToTextModel,
    Account, MultiplayerData, InteractionData, ChatMessage, WhisperMessage,
    HistoryMessage, RawInteractionData, cloudBackend, TextMessage, viewMode, entityType, Entity
} from '../types';
import { useChatStore } from '../hooks/useChatStore';
import { useGenerationStore } from '../hooks/useGenerationStore';
import { useUIStore } from '../hooks/useUIStore';
import { useEntitiesStore } from '../hooks/useEntitiesStore';

// ─── Manager Hooks ──────────────────────────────────────────────────
import { useInteractionDataManager } from '../hooks/useInteractionDataManager';
import { useEntityFolderManager } from '../hooks/useEntityFolderManager';
import { useCharacterManager } from '../hooks/useCharacterManager';
import { useActionManager } from '../hooks/useActionManager';
import { useContextManager } from '../hooks/useContextManager';
import { useLocationManager } from '../hooks/useLocationManager';
import { useAudioTrackManager } from '../hooks/useAudioTrackManager';
import { useLanguageModelManager } from '../hooks/useLanguageModelManager';
import { useTextToSpeechModelManager } from '../hooks/useTextToSpeechModelManager';
import { useSpeechToTextModelManager } from '../hooks/useSpeechToTextModelManager';
import { useImageGenerationModelManager } from '../hooks/useImageGenerationModelManager';
import { useVideoGenerationModelManager } from '../hooks/useVideoGenerationModelManager';
import { useDecisionModelManager } from '../hooks/useDecisionModelManager';
import { useTokenSamplerManager } from '../hooks/useTokenSamplerManager';
import { usePromptBlockManager } from '../hooks/usePromptBlockManager';
import { useStopPatternManager } from '../hooks/useStopPatternManager';
import { useRetrievalConfigurationManager } from '../hooks/useRetrievalConfigurationManager';
import { useLanguageModelStrategyManager } from '../hooks/useLanguageModelStrategyManager';
import { useTextToSpeechModelStrategyManager } from '../hooks/useTextToSpeechModelStrategyManager';
import { useSpeechToTextModelStrategyManager } from '../hooks/useSpeechToTextModelStrategyManager';
import { useImageGenerationModelStrategyManager } from '../hooks/useImageGenerationModelStrategyManager';
import { useVideoGenerationModelStrategyManager } from '../hooks/useVideoGenerationModelStrategyManager';
import { useDecisionModelStrategyManager } from '../hooks/useDecisionModelStrategyManager';
import { useProfileManager } from '../hooks/useProfileManager';
import { useExtensionManager } from '../hooks/useExtensionManager';
import { useMemoryManager } from '../hooks/useMemoryManager';
import { useAccountManager } from '../hooks/useAccountManager';
import { useMultiplayerDataManager } from '../hooks/useMultiplayerDataManager';
import { useActiveExtensions } from '../hooks/useActiveExtensions';
import { useEntityModals } from '../hooks/useEntityModals';
import { useWorldManager } from '../hooks/useWorldManager';

// ─── Extracted Hooks ─────────────────────────────────────────────────
import { useMultiplayerSession } from '../hooks/useMultiplayerSession';
import { useSessionEffects } from '../hooks/useSessionEffects';
import { useChatAutoSave } from '../hooks/useChatAutoSave';
import { useTokenCounter } from '../hooks/useTokenCounter';
import { useMultiplayerBroadcast } from '../hooks/useMultiplayerBroadcast';
import { useServerSync } from '../hooks/useServerSync';

// ─── Feature Hooks ───────────────────────────────────────────────────
import { useChatSession } from '../hooks/useChatSession';
import { useChatRestoration } from '../hooks/useChatRestoration';
import { useEntitySync } from '../hooks/useEntitySync';
import { useActionMenu } from '../hooks/useActionMenu';
import { useInteractionDataOperations } from '../hooks/useInteractionDataOperations';
import { useEntityToggles } from '../hooks/useEntityToggles';
import { useViewAssets } from '../hooks/useViewAssets';
import { useMessageToolbar } from '../hooks/useMessageToolbar';
import { useAppModals } from '../hooks/useAppModals';
import { useMessageActions } from '../hooks/useMessageActions';

// ─── Components ──────────────────────────────────────────────────────
import { ActionMenu } from './ActionMenu';
import AppModals from './AppModals';
import { ChatInput } from './ChatInput';
import { ContextBar } from './ContextBar';
import { LoadingScreen } from './LoadingScreen';
import { ChatStatisticsBar } from './ChatStatisticsBar';
import { ChatHistoryPanel } from './ChatHistoryPanel';
import { ChatViewArea } from './views/ChatViewArea';
import type { ViewModeProps } from './views/types';
import { getViewModeDefinition } from './views/viewRegistry';
import { ViewModeDropdown } from './ViewModeDropdown';
import { defaultContextLength } from '../dictionaries/defaults';
import '../main.css';

// ─── Types & Helpers ─────────────────────────────────────────────────
interface LoadStep { id: string; label: string; icon: string; done: boolean; }

function deriveCurrentProtagonistId(
    interactionData: InteractionData | null,
    multiplayerData: MultiplayerData | null,
    currentAccountId: string | null,
): string | null {
    if (!interactionData?.protagonistIds?.length) return null;
    if (!multiplayerData || !currentAccountId) return interactionData.protagonistIds[0] ?? null;
    
    const activeCharId = multiplayerData.multiplayerDataAccountConfigurations?.[currentAccountId]?.protagonistCharacterId;
    if (activeCharId) {
        const isProtagonist = interactionData.protagonistIds.includes(activeCharId);
        const isParticipant = interactionData.participants?.some((p: Character) => p.id === activeCharId);
        if (isProtagonist || isParticipant) return activeCharId;
    }
    return interactionData.protagonistIds[0] ?? null;
}

function dataUrlPayloadToFile(item: File | { name?: string; base64?: string }): File | null {
    if (item instanceof File) return item;
    if (!item || typeof item.base64 !== 'string') return null;
    try {
        const parts = item.base64.split(',');
        if (parts.length < 2) return null;
        const mimeMatch = parts[0].match(/:(.*?);/);
        const mimeType = mimeMatch?.[1] || 'application/octet-stream';
        const byteString = atob(parts[1]);
        const bytes = new Uint8Array(byteString.length);
        for (let i = 0; i < byteString.length; i++) {
            bytes[i] = byteString.charCodeAt(i);
        }
        return new File([bytes], item.name || 'attachment', { type: mimeType });
    } catch {
        return null;
    }
}

// ─── App Component ───────────────────────────────────────────────────
function App() {
    const { addToast } = useToast();

    useEffect(() => {
        return frontCameraEngine.onError(addToast);
    }, [addToast]);

    useEffect(() => {
        return () => frontCameraEngine.stop();
    }, []);

    // ─── Manager Hooks ───────────────────────────────────────────────
    const interactionDatas = useInteractionDataManager();
    const entityFolders = useEntityFolderManager(); 
    const characters = useCharacterManager();
    const actions = useActionManager(addToast);
    const contexts = useContextManager();
    const locations = useLocationManager();
    const audioTracks = useAudioTrackManager();
    const worlds = useWorldManager();
    const languageModels = useLanguageModelManager();
    const textToSpeechModels = useTextToSpeechModelManager();
    const speechToTextModels = useSpeechToTextModelManager();
    const imageGenerationModels = useImageGenerationModelManager();
    const videoGenerationModels = useVideoGenerationModelManager();
    const decisionModels = useDecisionModelManager();
    const tokenSamplers = useTokenSamplerManager();
    const promptBlocks = usePromptBlockManager();
    const stopPatterns = useStopPatternManager();
    const retrievalConfigurations = useRetrievalConfigurationManager();
    const languageModelStrategies = useLanguageModelStrategyManager();
    const textToSpeechModelStrategies = useTextToSpeechModelStrategyManager();
    const speechToTextModelStrategies = useSpeechToTextModelStrategyManager();
    const imageGenerationModelStrategies = useImageGenerationModelStrategyManager();
    const videoGenerationModelStrategies = useVideoGenerationModelStrategyManager();
    const decisionModelStrategies = useDecisionModelStrategyManager();
    const profiles = useProfileManager();
    const extensions = useExtensionManager();
    const memories = useMemoryManager();
    const accounts = useAccountManager();
    const multiplayerDatas = useMultiplayerDataManager();
    const activeExtensions = useActiveExtensions(extensions.extensions);

    const allLanguageModels = languageModels.languageModels;
    const allTextToSpeechModels = textToSpeechModels.textToSpeechModels;
    const allSpeechToTextModels = speechToTextModels.speechToTextModels;
    const allImageGenerationModels = imageGenerationModels.imageGenerationModels;
    const allVideoGenerationModels = videoGenerationModels.videoGenerationModels;
    const allDecisionModels = decisionModels.decisionModels;

    const entityModals = useEntityModals({
        character: { saveFunction: characters.saveCharacter, deleteFunction: characters.deleteCharacter, entityLabel: 'Character' },
        context: { saveFunction: contexts.saveContext, deleteFunction: contexts.deleteContext, entityLabel: 'Context' },
        location: { saveFunction: locations.saveLocation, deleteFunction: locations.deleteLocation, entityLabel: 'Location' },
        audioTrack: { saveFunction: audioTracks.saveAudioTrack, deleteFunction: audioTracks.deleteAudioTrack, entityLabel: 'Audio Track' },
        world: { saveFunction: worlds.saveWorld, deleteFunction: worlds.deleteWorld, entityLabel: 'World' },
        languageModel: { saveFunction: languageModels.saveLanguageModel, deleteFunction: languageModels.deleteLanguageModel, entityLabel: 'Language Model' },
        textToSpeechModel: { saveFunction: textToSpeechModels.saveTextToSpeechModel, deleteFunction: textToSpeechModels.deleteTextToSpeechModel, entityLabel: 'Text to Speech Model' },
        speechToTextModel: { saveFunction: speechToTextModels.saveSpeechToTextModel, deleteFunction: speechToTextModels.deleteSpeechToTextModel, entityLabel: 'Speech to Text Model' },
        imageGenerationModel: { saveFunction: imageGenerationModels.saveImageGenerationModel, deleteFunction: imageGenerationModels.deleteImageGenerationModel, entityLabel: 'Image Generation Model' },
        videoGenerationModel: { saveFunction: videoGenerationModels.saveVideoGenerationModel, deleteFunction: videoGenerationModels.deleteVideoGenerationModel, entityLabel: 'Video Generation Model' },
        decisionModel: { saveFunction: decisionModels.saveDecisionModel, deleteFunction: decisionModels.deleteDecisionModel, entityLabel: 'Decision Model' },
        tokenSampler: { saveFunction: tokenSamplers.saveTokenSampler, deleteFunction: tokenSamplers.deleteTokenSampler, entityLabel: 'Token Sampler' },
        promptBlock: { saveFunction: promptBlocks.savePromptBlock, deleteFunction: promptBlocks.deletePromptBlock, entityLabel: 'Prompt Block' },
        stopPattern: { saveFunction: stopPatterns.saveStopPattern, deleteFunction: stopPatterns.deleteStopPattern, entityLabel: 'Stop Pattern' },
        retrievalConfiguration: { saveFunction: retrievalConfigurations.saveRetrievalConfiguration, deleteFunction: retrievalConfigurations.deleteRetrievalConfiguration, entityLabel: 'Retrieval Configuration' },
        languageModelStrategy: { saveFunction: languageModelStrategies.saveStrategy, deleteFunction: languageModelStrategies.deleteStrategy, entityLabel: 'Language Model Strategy' },
        textToSpeechModelStrategy: { saveFunction: textToSpeechModelStrategies.saveStrategy, deleteFunction: textToSpeechModelStrategies.deleteStrategy, entityLabel: 'Text to Speech Model Strategy' },
        speechToTextModelStrategy: { saveFunction: speechToTextModelStrategies.saveStrategy, deleteFunction: speechToTextModelStrategies.deleteStrategy, entityLabel: 'Speech to Text Model Strategy' },
        imageGenerationModelStrategy: { saveFunction: imageGenerationModelStrategies.saveStrategy, deleteFunction: imageGenerationModelStrategies.deleteStrategy, entityLabel: 'Image Generation Model Strategy' },
        videoGenerationModelStrategy: { saveFunction: videoGenerationModelStrategies.saveStrategy, deleteFunction: videoGenerationModelStrategies.deleteStrategy, entityLabel: 'Video Generation Model Strategy' },
        decisionModelStrategy: { saveFunction: decisionModelStrategies.saveStrategy, deleteFunction: decisionModelStrategies.deleteStrategy, entityLabel: 'Decision Model Strategy' },
        profile: { saveFunction: profiles.saveProfile, deleteFunction: profiles.deleteProfile, entityLabel: 'Profile' },
        account: { saveFunction: accounts.saveAccount, deleteFunction: accounts.deleteAccount, entityLabel: 'Account' },
        multiplayerData: { saveFunction: multiplayerDatas.saveMultiplayerData, deleteFunction: multiplayerDatas.deleteMultiplayerData, entityLabel: 'Multiplayer Data' },
        interactionData: { saveFunction: interactionDatas.saveInteractionData, deleteFunction: interactionDatas.deleteInteractionData, entityLabel: 'Session' },
        entityFolder: undefined,
    });

    // ─── Split Store Selectors & Actions ───────────────────────────
    const sessionLoaded = useChatStore((s: any) => s.sessionLoaded);
    const selectedCharacterId = useChatStore((s: any) => s.selectedCharacterId);
    const selectedLanguageModelStrategyId = useChatStore((s: any) => s.selectedLanguageModelStrategyId);
    const selectedTextToSpeechModelStrategyId = useChatStore((s: any) => s.selectedTextToSpeechModelStrategyId);
    const selectedSpeechToTextModelStrategyId = useChatStore((s: any) => s.selectedSpeechToTextModelStrategyId);
    const selectedImageGenerationModelStrategyId = useChatStore((s: any) => s.selectedImageGenerationModelStrategyId);
    const selectedVideoGenerationModelStrategyId = useChatStore((s: any) => s.selectedVideoGenerationModelStrategyId);
    const selectedDecisionModelStrategyId = useChatStore((s: any) => s.selectedDecisionModelStrategyId);
    const viewMode = useChatStore((s) => s.viewMode);
    const setViewMode = useChatStore((s) => s.setViewMode);

    const streamingText = useGenerationStore((s: any) => s.streamingText);
    const isNarrating = useGenerationStore((s: any) => s.isNarrating);

    const storeSetCurrentAccountId = useChatStore((s: any) => s.setCurrentAccountId);
    const storeSetSelectedCharacterId = useChatStore((s: any) => s.setSelectedCharacterId);
    const storeSetSelectedLanguageModelStrategyId = useChatStore((s: any) => s.setSelectedLanguageModelStrategyId);
    const storeSetSelectedTextToSpeechModelStrategyId = useChatStore((s: any) => s.setSelectedTextToSpeechModelStrategyId);
    const storeSetSelectedSpeechToTextModelStrategyId = useChatStore((s: any) => s.setSelectedSpeechToTextModelStrategyId);
    const storeSetSelectedImageGenerationModelStrategyId = useChatStore((s: any) => s.setSelectedImageGenerationModelStrategyId);
    const storeSetSelectedVideoGenerationModelStrategyId = useChatStore((s: any) => s.setSelectedVideoGenerationModelStrategyId);
    const storeSetSelectedDecisionModelStrategyId = useChatStore((s: any) => s.setSelectedDecisionModelStrategyId);

    // ─── Multiplayer Session ─────────────────────────────────────────
    const mp = useMultiplayerSession({
        allCharacters: characters.characters,
        saveMultiplayerData: multiplayerDatas.saveMultiplayerData,
        addToast,
    });

    const handleBroadcastMessage = useCallback((msg: HistoryMessage) => {
        mp.broadcastMessageRef.current?.(msg);
    }, [mp.broadcastMessageRef]);

    const handleRequestBorrowedModel = useCallback(() => {
        return mp.requestBorrowedModelRef.current();
    }, [mp.requestBorrowedModelRef]);

    // ─── Chat Session ────────────────────────────────────────────────
    const session = useChatSession({
        onMessageBroadcast: handleBroadcastMessage,
        onStateBroadcast: (state) => {
            if (canBroadcastState) mp.multiplayerSync.broadcastStateSync?.(state as any);
        },
        isMultiplayerClient: mp.isMultiplayerClient,
        joinProtagonist: mp.joinProtagonist,
        requestBorrowedModel: handleRequestBorrowedModel,
        requestPeerInference: mp.multiplayerSync.requestPeerInference,
    });

    const {
        interactionData, setInteractionData, setSelectedCharacter,
        isLoading, currentCharacterExpression,
        sendMessage, stopGeneration, resumeGeneration, regenerateFromMessage,
        messageEndRef, chatHistoryRef, scrollToBottom, startNewChat, sendActionAndGetResponse,
        setActiveLanguageModelStrategy, setSelectedGlobalModel,
        setActiveTextToSpeechModelStrategy, setSelectedGlobalTextToSpeechModel,
        setActiveSpeechToTextModelStrategy, setSelectedGlobalSpeechToTextModel,
        setActiveImageGenerationModelStrategy, setSelectedGlobalImageGenerationModel,
        setActiveVideoGenerationModelStrategy, setSelectedGlobalVideoGenerationModel,
        setActiveDecisionModelStrategy, setSelectedGlobalDecisionModel,
        activeLanguageModelStrategy,
        activeTextToSpeechModelStrategy,
        activeSpeechToTextModelStrategy,
        activeImageGenerationModelStrategy,
        activeVideoGenerationModelStrategy,
        activeDecisionModelStrategy,
        modelUsageData, playVoice,
    } = session;

    // ─── Chat Restoration ────────────────────────────────────
    const { activeChatRestored } = useChatRestoration({
        sessionLoaded,
        charsLoading: characters.isLoading,
        chatsLoading: interactionDatas.isLoading,
        contextsLoading: contexts.isLoading,
        locationsLoading: locations.isLoading,
        profilesLoading: profiles.isLoading,
        allCharacters: characters.characters,
        allRawInteractionDataShells: interactionDatas.allRawInteractionDataShells,
        loadFullCharacter: characters.loadFullCharacter,
        setInteractionData, setSelectedCharacter,
        setSelectedLanguageModelId: languageModels.setSelectedLanguageModelId,
        startNewChat,
        skipRestoration: mp.isMultiplayerClient,
    });

    // Restore join protagonist after chat restoration
    useEffect(() => {
        if (!activeChatRestored || !mp.isMultiplayerClient || !mp.joinProtagonist) return;
        const stored = useChatStore.getState().localProtagonist;
        if (!stored || stored.id !== mp.joinProtagonist.id) setSelectedCharacter(mp.joinProtagonist);
    }, [activeChatRestored, mp.isMultiplayerClient, mp.joinProtagonist, setSelectedCharacter]);

    // Disconnect multiplayer when chat changes
    const prevChatIdRef = useRef<string | null | undefined>(undefined);
    useEffect(() => {
        if (!activeChatRestored) return;
        const currentChatId = interactionData?.id ?? null;
        if (prevChatIdRef.current !== undefined && prevChatIdRef.current !== null && prevChatIdRef.current !== currentChatId) {
            mp.multiplayerSync.disconnect();
            mp.clearJoinState();
        }
        prevChatIdRef.current = currentChatId;
    }, [interactionData?.id, mp, activeChatRestored]);

    // ─── Auto-Associate Multiplayer Room (Strict Match or Reset to Solo) ──
    useEffect(() => {
        if (!interactionData?.id || mp.joinSessionId) return;
        const currentStoreMpData = useChatStore.getState().multiplayerData;
        const match = multiplayerDatas.multiplayerData.find(
            (m: MultiplayerData) => m.interactionDataIds.includes(interactionData.id!)
        ) ?? null;

        if (currentStoreMpData?.id !== match?.id) {
            useChatStore.setState({ multiplayerData: match });
        }
    }, [interactionData?.id, multiplayerDatas.multiplayerData, mp.joinSessionId]);

    // ─── Graceful Window Close & Host Failover ────────────────────────
    const mpSyncRef = useRef(mp.multiplayerSync);
    useEffect(() => {
        mpSyncRef.current = mp.multiplayerSync;
    }, [mp.multiplayerSync]);

    useEffect(() => {
        const handleBeforeUnload = () => {
            flushSaveQueue();
            const sync = mpSyncRef.current;
            if (sync?.isConnected) {
                if (sync.isHost && sync.connectedPeers.length > 0) {
                    sync.initiateBranch();
                } else {
                    sync.disconnect();
                }
            }
        };
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => window.removeEventListener('beforeunload', handleBeforeUnload);
    }, []);

    // ─── Derived Protagonist ─────────────────────────────────────────
    const localProtagonistId = useMemo(
        () => deriveCurrentProtagonistId(interactionData, mp.multiplayerData, mp.currentAccountId),
        [interactionData, mp.multiplayerData, mp.currentAccountId],
    );

    const localProtagonist = useMemo(
        () => localProtagonistId ? interactionData?.participants.find(p => p.id === localProtagonistId) ?? null : null,
        [localProtagonistId, interactionData]
    );

    const currentCharacter = mp.isMultiplayerClient && mp.joinProtagonist ? mp.joinProtagonist : localProtagonist;

    // ─── Entity Sync ─────────────────────────────────────────────────
    useEntitySync({
        activeChatRestored,
        allCharacters: characters.characters,
        loadFullCharacter: characters.loadFullCharacter,
        allContexts: contexts.contexts,
        allLocations: locations.locations,
        allAudioTracks: audioTracks.audioTracks,
        allTokenSamplers: tokenSamplers.tokenSamplers,
        allStopPatterns: stopPatterns.stopPatterns,
        allRetrievalConfigurations: retrievalConfigurations.retrievalConfigurations,
        allProfiles: profiles.profiles,
        currentCharacter,
        setInteractionData,
        setSelectedCharacter,
    });

    // ─── Session Persistence Effects ─────────────────────────────────
    const loadLocalModelForStrategyEngine = useCallback(async (modelId: string): Promise<number | null> => {
        const existing = languageModels.runningLanguageModels[modelId];
        if (existing?.port) return existing.port;
        const target = allLanguageModels.find((m: LanguageModel) => m.id === modelId);
        if (!target || (target.apiKey && target.backend)) return null;
        try {
            const args = buildModelLoadArguments(target);
            const activeModelIds = activeLanguageModelStrategy?.languageModelIds || [target.id];
            const res = await fetch(`${localURL}/language_models/load`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: target.id, modelPath: target.model || '', args, backend: target.backend, activeModelIds }),
            });
            if (!res.ok) return null;
            const data = await res.json();
            const port = data.port ?? null;
            if (port !== null) {
                useChatStore.setState((prev: any) => ({
                    runningLanguageModels: {
                        ...(prev.runningLanguageModels ?? {}),
                        [target.id]: { isRunning: true, port, status: 'ready', isIdle: true },
                    },
                }));
            }
            return port;
        } catch (e) { console.warn(`Auto-load of model ${target.name} failed:`, e); return null; }
    }, [allLanguageModels, languageModels, activeLanguageModelStrategy]);

    const loadLocalModelForTextToSpeechStrategyEngine = useCallback(async (modelId: string): Promise<number | null> => {
        const existing = textToSpeechModels.runningTextToSpeechModels[modelId];
        if (existing?.port) return existing.port;
        const target = allTextToSpeechModels.find((m: TextToSpeechModel) => m.id === modelId);
        if (!target || (target.apiKey && target.backend) || target.backend === 'Transformers' || target.backend === 'Other') return null;
        try {
            const args = target.backend === 'Llama.cpp' ? buildModelLoadArguments(target as any) : [];
            const activeModelIds = activeTextToSpeechModelStrategy?.textToSpeechModelIds || [target.id];
            const res = await fetch(`${localURL}/text_to_speech_models/load`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    id: target.id,
                    modelPath: target.model || '',
                    args,
                    backend: target.backend,
                    activeModelIds,
                }),
            });
            if (!res.ok) return null;
            const data = await res.json();
            const port = data.port ?? null;
            if (port !== null) {
                useChatStore.setState((prev: any) => ({
                    runningTextToSpeechModels: {
                        ...(prev.runningTextToSpeechModels ?? {}),
                        [target.id]: { isRunning: true, port, status: 'ready', isIdle: true },
                    },
                }));
            }
            return port;
        } catch (e) { console.warn(`Auto-load of text to speech model ${target.name} failed:`, e); return null; }
    }, [allTextToSpeechModels, textToSpeechModels, activeTextToSpeechModelStrategy]);

    const loadLocalModelForSpeechToTextStrategyEngine = useCallback(async (modelId: string): Promise<number | null> => {
        const existing = speechToTextModels.runningSpeechToTextModels[modelId];
        if (existing?.port) return existing.port;
        const target = allSpeechToTextModels.find((m: SpeechToTextModel) => m.id === modelId);
        if (!target || (target.apiKey && target.backend) || target.backend === 'Transformers' || target.backend === 'Other') return null;
        try {
            const args = target.backend === 'Llama.cpp' ? buildModelLoadArguments(target as any) : [];
            const activeModelIds = activeSpeechToTextModelStrategy?.speechToTextModelIds || [target.id];
            const res = await fetch(`${localURL}/speech_to_text_models/load`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    id: target.id,
                    modelPath: target.model || '',
                    args,
                    backend: target.backend,
                    activeModelIds,
                }),
            });
            if (!res.ok) return null;
            const data = await res.json();
            const port = data.port ?? null;
            if (port !== null) {
                useChatStore.setState((prev: any) => ({
                    runningSpeechToTextModels: {
                        ...(prev.runningSpeechToTextModels ?? {}),
                        [target.id]: { isRunning: true, port, status: 'ready', isIdle: true },
                    },
                }));
            }
            return port;
        } catch (e) { console.warn(`Auto-load of speech to text model ${target.name} failed:`, e); return null; }
    }, [allSpeechToTextModels, speechToTextModels, activeSpeechToTextModelStrategy]);

    const loadLocalModelForImageStrategyEngine = useCallback(async (modelId: string): Promise<number | null> => {
        const existing = imageGenerationModels.runningImageGenerationModels[modelId];
        if (existing?.port) return existing.port;
        const target = allImageGenerationModels.find(m => m.id === modelId);
        if (!target || (target.apiKey && target.backend)) return null;
        try {
            const args = buildImageGenerationModelLoadArguments(target);
            const activeModelIds = activeImageGenerationModelStrategy?.imageGenerationModelIds || [target.id];
            const res = await fetch(`${localURL}/image_generation_models/load`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    id: target.id,
                    modelPath: target.model || '',
                    args,
                    backend: target.backend || 'stable-diffusion.cpp',
                    activeModelIds,
                }),
            });
            if (!res.ok) return null;
            const data = await res.json();
            const port = data.port ?? null;
            if (port !== null) {
                useChatStore.setState((prev: any) => ({
                    runningImageGenerationModels: {
                        ...(prev.runningImageGenerationModels ?? {}),
                        [target.id]: { isRunning: true, port, status: 'ready', isIdle: true },
                    },
                }));
            }
            return port;
        } catch (e) { console.warn(`Auto-load of image model ${target.name} failed:`, e); return null; }
    }, [allImageGenerationModels, imageGenerationModels, activeImageGenerationModelStrategy]);

    const loadLocalModelForVideoStrategyEngine = useCallback(async (modelId: string): Promise<number | null> => {
        const existing = videoGenerationModels.runningVideoGenerationModels[modelId];
        if (existing?.port) return existing.port;
        const target = allVideoGenerationModels.find(m => m.id === modelId);
        if (!target || (target.apiKey && target.backend)) return null;
        try {
            const activeModelIds = activeVideoGenerationModelStrategy?.videoGenerationModelIds || [target.id];
            const res = await fetch(`${localURL}/video_generation_models/load`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    id: target.id,
                    modelPath: target.model || '',
                    args: [],
                    backend: target.backend,
                    activeModelIds,
                }),
            });
            if (!res.ok) return null;
            const data = await res.json();
            const port = data.port ?? null;
            if (port !== null) {
                useChatStore.setState((prev: any) => ({
                    runningVideoGenerationModels: {
                        ...(prev.runningVideoGenerationModels ?? {}),
                        [target.id]: { isRunning: true, port, status: 'ready', isIdle: true },
                    },
                }));
            }
            return port;
        } catch (e) { console.warn(`Auto-load of video model ${target.name} failed:`, e); return null; }
    }, [allVideoGenerationModels, videoGenerationModels, activeVideoGenerationModelStrategy]);

    const loadLocalModelForDecisionStrategyEngine = useCallback(async (modelId: string): Promise<number | null> => {
        const existing = decisionModels.runningDecisionModels[modelId];
        if (existing?.port) return existing.port;
        const target = allDecisionModels.find(m => m.id === modelId);
        if (!target || (target.apiKey && target.backend) || target.backend === 'Other') return null;
        try {
            const args = target.backend === 'Llama.cpp' ? buildModelLoadArguments(target as any) : [];
            const activeModelIds = activeDecisionModelStrategy?.decisionModelIds || [target.id];
            const res = await fetch(`${localURL}/decision_models/load`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    id: target.id,
                    modelPath: target.model || '',
                    args,
                    backend: target.backend,
                    activeModelIds,
                }),
            });
            if (!res.ok) return null;
            const data = await res.json();
            const port = data.port ?? null;
            if (port !== null) {
                useChatStore.setState((prev: any) => ({
                    runningDecisionModels: {
                        ...(prev.runningDecisionModels ?? {}),
                        [target.id]: { isRunning: true, port, status: 'ready', isIdle: true },
                    },
                }));
            }
            return port;
        } catch (e) { console.warn(`Auto-load of decision model ${target.name} failed:`, e); return null; }
    }, [allDecisionModels, decisionModels, activeDecisionModelStrategy]);

    useSessionEffects({
        interactionDataId: interactionData?.id,
        isMultiplayerClient: mp.isMultiplayerClient,

        selectedLanguageModelId: languageModels.selectedLanguageModelId,
        setSelectedLanguageModelId: languageModels.setSelectedLanguageModelId,
        selectedLanguageModelStrategyId,
        allLanguageModelStrategies: languageModelStrategies.strategies,
        setActiveLanguageModelStrategy,
        allLanguageModels,
        runningLanguageModels: languageModels.runningLanguageModels,
        setSelectedGlobalModel,
        activeLanguageModelStrategy,
        loadLocalModelForLanguageModelStrategyEngine: loadLocalModelForStrategyEngine,

        selectedTextToSpeechModelId: textToSpeechModels.selectedTextToSpeechModelId,
        setSelectedTextToSpeechModelId: textToSpeechModels.setSelectedTextToSpeechModelId,
        selectedTextToSpeechModelStrategyId,
        allTextToSpeechModelStrategies: textToSpeechModelStrategies.strategies,
        setActiveTextToSpeechModelStrategy,
        allTextToSpeechModels,
        runningTextToSpeechModels: textToSpeechModels.runningTextToSpeechModels,
        setSelectedGlobalTextToSpeechModel,
        activeTextToSpeechModelStrategy,
        loadLocalModelForTextToSpeechModelStrategyEngine: loadLocalModelForTextToSpeechStrategyEngine,

        selectedSpeechToTextModelId: speechToTextModels.selectedSpeechToTextModelId,
        setSelectedSpeechToTextModelId: speechToTextModels.setSelectedSpeechToTextModelId,
        selectedSpeechToTextModelStrategyId,
        allSpeechToTextModelStrategies: speechToTextModelStrategies.strategies,
        setActiveSpeechToTextModelStrategy,
        allSpeechToTextModels,
        runningSpeechToTextModels: speechToTextModels.runningSpeechToTextModels,
        setSelectedGlobalSpeechToTextModel,
        activeSpeechToTextModelStrategy,
        loadLocalModelForSpeechToTextModelStrategyEngine: loadLocalModelForSpeechToTextStrategyEngine,

        selectedImageGenerationModelId: imageGenerationModels.selectedImageGenerationModelId,
        setSelectedImageGenerationModelId: imageGenerationModels.setSelectedImageGenerationModelId,
        selectedImageGenerationModelStrategyId,
        allImageGenerationModelStrategies: imageGenerationModelStrategies.strategies,
        setActiveImageGenerationModelStrategy,
        allImageGenerationModels,
        runningImageGenerationModels: imageGenerationModels.runningImageGenerationModels,
        setSelectedGlobalImageGenerationModel,
        activeImageGenerationModelStrategy,
        loadLocalModelForImageGenerationModelStrategyEngine: loadLocalModelForImageStrategyEngine,

        selectedVideoGenerationModelId: videoGenerationModels.selectedVideoGenerationModelId,
        setSelectedVideoGenerationModelId: videoGenerationModels.setSelectedVideoGenerationModelId,
        selectedVideoGenerationModelStrategyId,
        allVideoGenerationModelStrategies: videoGenerationModelStrategies.strategies,
        setActiveVideoGenerationModelStrategy,
        allVideoGenerationModels,
        runningVideoGenerationModels: videoGenerationModels.runningVideoGenerationModels,
        setSelectedGlobalVideoGenerationModel,
        activeVideoGenerationModelStrategy,
        loadLocalModelForVideoGenerationModelStrategyEngine: loadLocalModelForVideoStrategyEngine,

        selectedDecisionModelId: decisionModels.selectedDecisionModelId,
        setSelectedDecisionModelId: decisionModels.setSelectedDecisionModelId,
        selectedDecisionModelStrategyId,
        allDecisionModelStrategies: decisionModelStrategies.strategies,
        setActiveDecisionModelStrategy,
        allDecisionModels,
        runningDecisionModels: decisionModels.runningDecisionModels,
        setSelectedGlobalDecisionModel,
        activeDecisionModelStrategy,
        loadLocalModelForDecisionModelStrategyEngine: loadLocalModelForDecisionStrategyEngine,

        selectedCharacterId,
        allCharacters: characters.characters,
        selectedProfileId: interactionData?.profile?.id,
        setSelectedCharacter,
        modelUsageData,
    });

    // ─── Sentiment Engine ────────────────────────────────────
    useEffect(() => {
        const profile = interactionData?.profile;
        const enabled = profile?.enableCharacterExpression ?? false;
        const devicePref = profile?.sentimentalAnalysisDeviceType ?? 'auto';
        
        sentimentEngine.setDevicePreference(devicePref);
        if (enabled) {
            sentimentEngine.initialize();
        } else {
            sentimentEngine.unload();
        }
    }, [interactionData]);

    // ─── Embedding Engine (Hardware Sync) ────────────────────
    useEffect(() => {
        const devicePref = interactionData?.profile?.embeddingDeviceType ?? 'auto';
        embeddingEngine.setDevicePreference(devicePref);
    }, [interactionData?.profile?.embeddingDeviceType]);

    // ─── Chat Auto-Save ──────────────────────────────────────────────
    useChatAutoSave({
        interactionData,
        allRawInteractionDataShells: interactionDatas.allRawInteractionDataShells,
        refreshChatList: interactionDatas.refresh,
    });

    // ─── Sync Folders to Zustand for Branch/Clone Inheritance ─────────
    useEffect(() => {
        useChatStore.getState().setAllEntityFolders(entityFolders.entityFolders);
        useChatStore.getState().setSaveEntityFolder(entityFolders.saveFolder);
    }, [entityFolders.entityFolders, entityFolders.saveFolder]);

    // ─── Server Sync (Multi-Device State Updates) ────────────────────
    useServerSync({
        refreshers: {
            characters: characters.refresh,
            chats: interactionDatas.refresh,
            entityFolders: entityFolders.refresh,
            contexts: contexts.refresh,
            locations: locations.refresh,
            models: languageModels.refresh,
            textToSpeechModels: textToSpeechModels.refresh,
            speechToTextModels: speechToTextModels.refresh,
            imageGenerationModels: imageGenerationModels.refresh,
            videoGenerationModels: videoGenerationModels.refresh,
            decisionModels: decisionModels.refresh,
            tokenSamplers: tokenSamplers.refresh,
            worlds: worlds.refresh,
            profiles: profiles.refresh,
            promptBlocks: promptBlocks.refresh,
            audioTracks: audioTracks.refresh,
            languageModelStrategies: languageModelStrategies.refresh,
            textToSpeechModelStrategies: textToSpeechModelStrategies.refresh,
            speechToTextModelStrategies: speechToTextModelStrategies.refresh,
            imageGenerationModelStrategies: imageGenerationModelStrategies.refresh,
            videoGenerationModelStrategies: videoGenerationModelStrategies.refresh,
            decisionModelStrategies: decisionModelStrategies.refresh,
            stopPatterns: stopPatterns.refresh,
            retrievalConfigurations: retrievalConfigurations.refresh,
            memories: memories.refresh,
            accounts: accounts.refresh,
            multiplayerData: multiplayerDatas.refresh,
        },
    });

    // ─── Model Readiness ─────────────────────────────────────────────
    const isModelReady = useMemo(() => {
        if (mp.isMultiplayerClient) return true;
        if (activeLanguageModelStrategy) return true;
        if (!languageModels.selectedLanguageModelId) return false;
        if (languageModels.selectedLanguageModelId.startsWith('borrowed-')) return true;
        const sel = allLanguageModels.find((m: LanguageModel) => m.id === languageModels.selectedLanguageModelId);
        if (sel?.apiKey && sel.backend && cloudBackends.includes(sel.backend as cloudBackend)) return true;
        return languageModels.runningLanguageModels[languageModels.selectedLanguageModelId]?.isRunning
            && languageModels.runningLanguageModels[languageModels.selectedLanguageModelId]?.isIdle;
    }, [allLanguageModels, activeLanguageModelStrategy, mp.isMultiplayerClient, languageModels]);

    const isModelLoading = useMemo(() => {
        if (mp.isMultiplayerClient || !languageModels.selectedLanguageModelId) return false;
        if (languageModels.selectedLanguageModelId.startsWith('borrowed-')) return false;
        const sel = allLanguageModels.find((m: LanguageModel) => m.id === languageModels.selectedLanguageModelId);
        if (sel?.apiKey && sel.backend && cloudBackends.includes(sel.backend as cloudBackend)) return false;
        return languageModels.runningLanguageModels[languageModels.selectedLanguageModelId]?.isRunning
            && languageModels.runningLanguageModels[languageModels.selectedLanguageModelId]?.isIdle !== true;
    }, [allLanguageModels, mp.isMultiplayerClient, languageModels]);

    const modelStatusMessage = mp.isMultiplayerClient ? ''
        : (!languageModels.selectedLanguageModelId ? 'No model selected — open Language Models to load one.'
            : isModelLoading ? 'Model is warming up... please wait.' : '');

    // ─── Feature Hooks ───────────────────────────────────────────────
    const actionMenu = useActionMenu({
        actions,
        interactionData, currentCharacter, isLoading, isModelReady,
        allCharacters: characters.characters, stopGeneration, sendActionAndGetResponse, addToast,
    });

    const messageActions = useMessageActions({
        interactionData, isModelReady, isLoading,
        setInteractionData, regenerateFromMessage, addToast,
    });

    const interactionDataOperations = useInteractionDataOperations({
        interactionData, currentCharacter, localProtagonistId, selectedCharacterId,
        allCharacters: characters.characters, allRawInteractionDataShells: interactionDatas.allRawInteractionDataShells,
        loadFullCharacter: characters.loadFullCharacter,
        setInteractionData, setSelectedCharacter,
        refreshChatList: interactionDatas.refresh, startNewChat,
        deleteChatFromList: interactionDatas.deleteInteractionData, addToast,
    });

    const entityToggles = useEntityToggles({
        interactionData,
        allCharacters: characters.characters,
        activeExtensionIds: activeExtensions.activeIds,
        setActiveExtensionIds: activeExtensions.setActiveIds,
        allProfiles: profiles.profiles,

        allLanguageModelStrategies: languageModelStrategies.strategies,
        selectedLanguageModelStrategyId,
        setActiveLanguageModelStrategy,
        setSelectedLanguageModelStrategyId: storeSetSelectedLanguageModelStrategyId,
        setSelectedLanguageModelId: languageModels.setSelectedLanguageModelId,
        unloadAllRunningLanguageModels: languageModels.unloadAllRunningLanguageModels,

        allTextToSpeechModelStrategies: textToSpeechModelStrategies.strategies,
        selectedTextToSpeechModelStrategyId,
        setActiveTextToSpeechModelStrategy,
        setSelectedTextToSpeechModelStrategyId: storeSetSelectedTextToSpeechModelStrategyId,
        setSelectedTextToSpeechModelId: textToSpeechModels.setSelectedTextToSpeechModelId,
        unloadAllRunningTextToSpeechModels: textToSpeechModels.unloadAllRunningTextToSpeechModels,

        allSpeechToTextModelStrategies: speechToTextModelStrategies.strategies,
        selectedSpeechToTextModelStrategyId,
        setActiveSpeechToTextModelStrategy,
        setSelectedSpeechToTextModelStrategyId: storeSetSelectedSpeechToTextModelStrategyId,
        setSelectedSpeechToTextModelId: speechToTextModels.setSelectedSpeechToTextModelId,
        unloadAllRunningSpeechToTextModels: speechToTextModels.unloadAllRunningSpeechToTextModels,

        allImageGenerationModelStrategies: imageGenerationModelStrategies.strategies,
        selectedImageGenerationModelStrategyId,
        setActiveImageGenerationModelStrategy,
        setSelectedImageGenerationModelStrategyId: storeSetSelectedImageGenerationModelStrategyId,
        setSelectedImageGenerationModelId: imageGenerationModels.setSelectedImageGenerationModelId,
        unloadAllRunningImageGenerationModels: imageGenerationModels.unloadAllRunningImageGenerationModels,

        allVideoGenerationModelStrategies: videoGenerationModelStrategies.strategies,
        selectedVideoGenerationModelStrategyId,
        setActiveVideoGenerationModelStrategy,
        setSelectedVideoGenerationModelStrategyId: storeSetSelectedVideoGenerationModelStrategyId,
        setSelectedVideoGenerationModelId: videoGenerationModels.setSelectedVideoGenerationModelId,
        unloadAllRunningVideoGenerationModels: videoGenerationModels.unloadAllRunningVideoGenerationModels,

        allDecisionModelStrategies: decisionModelStrategies.strategies,
        selectedDecisionModelStrategyId,
        setActiveDecisionModelStrategy,
        setSelectedDecisionModelStrategyId: storeSetSelectedDecisionModelStrategyId,
        setSelectedDecisionModelId: decisionModels.setSelectedDecisionModelId,
        unloadAllRunningDecisionModels: decisionModels.unloadAllRunningDecisionModels,

        setInteractionData,
        setSelectedCharacter,
        setSelectedCharacterId: storeSetSelectedCharacterId,
        loadFullCharacter: characters.loadFullCharacter,
        addToast,
    });

    // ─── Sync Entities & CRUD Actions to useEntitiesStore ────────────
    useEffect(() => {
        useEntitiesStore.getState().syncEntitiesStore({
            allRawInteractionDataShells: interactionDatas.allRawInteractionDataShells,
            allCharacters: characters.characters,
            allContexts: contexts.contexts,
            allLocations: locations.locations,
            allAudioTracks: audioTracks.audioTracks,
            allPromptBlocks: promptBlocks.promptBlocks,
            allWorlds: worlds.worlds,
            allLanguageModels,
            allTextToSpeechModels,
            allSpeechToTextModels,
            allImageGenerationModels,
            allVideoGenerationModels,
            allDecisionModels,
            allTokenSamplers: tokenSamplers.tokenSamplers,
            allStopPatterns: stopPatterns.stopPatterns,
            allRetrievalConfigurations: retrievalConfigurations.retrievalConfigurations,
            allLanguageModelStrategies: languageModelStrategies.strategies,
            allTextToSpeechModelStrategies: textToSpeechModelStrategies.strategies,
            allSpeechToTextModelStrategies: speechToTextModelStrategies.strategies,
            allImageGenerationModelStrategies: imageGenerationModelStrategies.strategies,
            allVideoGenerationModelStrategies: videoGenerationModelStrategies.strategies,
            allDecisionModelStrategies: decisionModelStrategies.strategies,
            allProfiles: profiles.profiles,
            allExtensions: extensions.extensions,
            allMemories: memories.memories,
            allAccounts: accounts.accounts,
            allMultiplayerData: multiplayerDatas.multiplayerData,
            allEntityFolders: entityFolders.entityFolders,
            allActions: actions.allActions,

            runningLanguageModels: languageModels.runningLanguageModels,
            runningTextToSpeechModels: textToSpeechModels.runningTextToSpeechModels,
            runningSpeechToTextModels: speechToTextModels.runningSpeechToTextModels,
            runningImageGenerationModels: imageGenerationModels.runningImageGenerationModels,
            runningVideoGenerationModels: videoGenerationModels.runningVideoGenerationModels,
            runningDecisionModels: decisionModels.runningDecisionModels,

            saveEntity: (type: entityType, item: Entity) => entityModals.onSave(item, type),
            deleteEntity: (type: entityType, id: string, silent?: boolean) => entityModals.onDelete(id, type, silent),
            loadFullCharacter: characters.loadFullCharacter,
            saveEntityFolder: entityFolders.saveFolder,
            deleteEntityFolder: entityFolders.deleteFolder,
            deleteMemory: memories.deleteMemory,
            deleteExtension: extensions.deleteExtension,
            toggleLanguageModelLoad: languageModels.toggleLanguageModelLoad,
            toggleTextToSpeechModelLoad: textToSpeechModels.toggleTextToSpeechModelLoad,
            toggleSpeechToTextModelLoad: speechToTextModels.toggleSpeechToTextModelLoad,
            toggleImageGenerationModelLoad: imageGenerationModels.toggleImageGenerationModelLoad,
            toggleVideoGenerationModelLoad: videoGenerationModels.toggleVideoGenerationModelLoad,
            toggleDecisionModelLoad: decisionModels.toggleDecisionModelLoad,
            activateLanguageModelStrategy: entityToggles.handleActivateLanguageModelStrategy,
            activateTextToSpeechModelStrategy: entityToggles.handleActivateTextToSpeechModelStrategy,
            activateSpeechToTextModelStrategy: entityToggles.handleActivateSpeechToTextModelStrategy,
            activateImageGenerationModelStrategy: entityToggles.handleActivateImageGenerationModelStrategy,
            activateVideoGenerationModelStrategy: entityToggles.handleActivateVideoGenerationModelStrategy,
            activateDecisionModelStrategy: entityToggles.handleActivateDecisionModelStrategy,
        });
    }, [
        interactionDatas.allRawInteractionDataShells,
        characters.characters, characters.loadFullCharacter,
        contexts.contexts,
        locations.locations,
        audioTracks.audioTracks,
        promptBlocks.promptBlocks,
        worlds.worlds,
        allLanguageModels,
        allTextToSpeechModels,
        allSpeechToTextModels,
        allImageGenerationModels,
        allVideoGenerationModels,
        allDecisionModels,
        tokenSamplers.tokenSamplers,
        stopPatterns.stopPatterns,
        retrievalConfigurations.retrievalConfigurations,
        languageModelStrategies.strategies,
        textToSpeechModelStrategies.strategies,
        speechToTextModelStrategies.strategies,
        imageGenerationModelStrategies.strategies,
        videoGenerationModelStrategies.strategies,
        decisionModelStrategies.strategies,
        profiles.profiles,
        extensions.extensions, extensions.deleteExtension,
        memories.memories, memories.deleteMemory,
        accounts.accounts,
        multiplayerDatas.multiplayerData,
        entityFolders.entityFolders, entityFolders.saveFolder, entityFolders.deleteFolder,
        actions.allActions,
        languageModels.runningLanguageModels, languageModels.toggleLanguageModelLoad,
        textToSpeechModels.runningTextToSpeechModels, textToSpeechModels.toggleTextToSpeechModelLoad,
        speechToTextModels.runningSpeechToTextModels, speechToTextModels.toggleSpeechToTextModelLoad,
        imageGenerationModels.runningImageGenerationModels, imageGenerationModels.toggleImageGenerationModelLoad,
        videoGenerationModels.runningVideoGenerationModels, videoGenerationModels.toggleVideoGenerationModelLoad,
        decisionModels.runningDecisionModels, decisionModels.toggleDecisionModelLoad,
        entityModals,
        entityToggles,
    ]);

    const isMultiplayerChat = mp.isMultiplayerClient || !!(mp.multiplayerData && interactionData?.id && mp.multiplayerData.interactionDataIds.includes(interactionData.id));
    const canBroadcastState = isMultiplayerChat && mp.multiplayerSync.isConnected && (mp.multiplayerSync.isHost || mp.multiplayerSync.isAdministrator);

    // ─── Multiplayer Broadcast Handlers ──────────────────────────────
    const mpBroadcast = useMultiplayerBroadcast({
        handleSetChatProtagonist: entityToggles.handleSetChatProtagonist,
        handleToggleParticipant: entityToggles.handleToggleParticipant,
        handleToggleContext: entityToggles.handleToggleContext,
        handleToggleLocation: entityToggles.handleToggleLocation,
        handleToggleAudioTrack: entityToggles.handleToggleAudioTrack,
        handleActivateProfile: entityToggles.handleActivateProfile,
        isMultiplayerChat,
        canBroadcastState,
        multiplayerSync: mp.multiplayerSync,
        interactionData,
        allCharacters: characters.characters,
        allContexts: contexts.contexts,
        allLocations: locations.locations,
        allAudioTracks: audioTracks.audioTracks,
        allProfiles: profiles.profiles,
    });

    // ─── Local UI State ──────────────────────────────────────────────
    const editingId = useUIStore(s => s.editingId);
    const editDraft = useUIStore(s => s.editDraft);
    const [isOverlayOpen, setIsOverlayOpen] = useState(false);
    
    type HeaderPanel = 'history' | 'viewMode' | 'stats' | null;
    const [activeHeaderPanel, setActiveHeaderPanel] = useState<HeaderPanel>(null);

    const isHistoryOpen = activeHeaderPanel === 'history';
    const toggleHistory = () => setActiveHeaderPanel(prev => prev === 'history' ? null : 'history');
    const toggleViewMode = () => setActiveHeaderPanel(prev => prev === 'viewMode' ? null : 'viewMode');
    const toggleStats = () => setActiveHeaderPanel(prev => prev === 'stats' ? null : 'stats');
    const closeHeaderPanel = () => setActiveHeaderPanel(null);

    const [inputText, setInputText] = useState('');
    const [pendingFiles, setPendingFiles] = useState<File[]>([]);
    const [focusedMessageId, setFocusedMessageId] = useState<string | null>(null);
    const [isListening, setIsListening] = useState(false);
    const [isRecording, setIsRecording] = useState(false);
    const [isMicLoading, setIsMicLoading] = useState(false);
    const [isTranscribing, setIsTranscribing] = useState(false);
    const manuallyStoppedAutoRef = useRef(false);

    const fileInputRef = useRef<HTMLInputElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const editTextAreaRef = useRef<HTMLTextAreaElement>(null);
    const suppressAutoScrollRef = useRef(false);

    useEffect(() => {
        return getSpeechToTextModelEngine().onStatusChange((status) => {
            setIsMicLoading(status === 'loading');
            setIsListening(status === 'listening');
            setIsRecording(status === 'recording');
            setIsTranscribing(status === 'transcribing');
        });
    }, []);

    const viewAssets = useViewAssets({
        viewMode,
        interactionData, localProtagonist, currentCharacter,
        streamingCharacter: session.streamingCharacter, currentCharacterExpression, chatHistoryRef,
        isMultiplayerChat,
        focusedMessageId,
        suppressAutoScrollRef,
    });

    const messageToolbar = useMessageToolbar({ chatHistoryRef });
    const displayNameCache = useDisplayNameCache(interactionData, localProtagonistId);
    const { modals, closeAll: closeAllModals } = useAppModals();

    useEffect(() => {
        if (mp.needsCharacterSelection) {
            modals.characterList.onOpen();
            addToast('Select a character from the Session or Local tab and click the ★ icon to join.', 'info');
            mp.clearNeedsCharacterSelection();
        }
    }, [mp.needsCharacterSelection, modals.characterList, addToast, mp]);

    const maxParticipantTokens = useTokenCounter({
        messages: (viewAssets.chatMessages || []).filter((m): m is ChatMessage => m.messageType === 'chat'),
        interactionData,
        selectedLanguageModelId: languageModels.selectedLanguageModelId,
        allLanguageModels,
        runningLanguageModels: languageModels.runningLanguageModels,
        activeLanguageModelStrategy,
    });

    useEffect(() => { 
        if (!textareaRef.current) return; 
        textareaRef.current.style.height = 'auto'; 
        textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, window.innerHeight * 0.3)}px`; 
    }, []);

    useEffect(() => { 
        if (!editTextAreaRef.current || !editingId) return; 
        editTextAreaRef.current.style.height = 'auto'; 
        editTextAreaRef.current.style.height = `${editTextAreaRef.current.scrollHeight}px`; 
    }, [editingId]);

    const canDelete = (!isMultiplayerChat || mp.multiplayerSync.isHost || mp.multiplayerSync.isAdministrator) && !isLoading;
    const safeMessages = useMemo(() => viewAssets.chatMessages || [], [viewAssets.chatMessages]);

    const maxContextTokens = useMemo(() => {
        if (!interactionData?.contexts?.length) return 0;
        let total = 0;
        for (const ctx of interactionData.contexts) { if (ctx.text) total += Math.ceil(ctx.text.length / 4); }
        return total;
    }, [interactionData]);

    const maxContextLength = useMemo(() => {
        if (activeLanguageModelStrategy) {
            let max = 0;
            for (const mid of (activeLanguageModelStrategy.languageModelIds || [])) {
                const m = allLanguageModels.find((x: LanguageModel) => x.id === mid);
                if (m && m.contextLength > max) max = m.contextLength;
            }
            return max || defaultContextLength;
        }
        if (languageModels.selectedLanguageModelId) {
            const m = allLanguageModels.find((x: LanguageModel) => x.id === languageModels.selectedLanguageModelId);
            return m?.contextLength || defaultContextLength;
        }
        return defaultContextLength;
    }, [activeLanguageModelStrategy, allLanguageModels, languageModels]);

    const parentInteractionDataId = interactionData?.parentInteractionDataId;
    const parentChatName = useMemo(() => {
        if (!parentInteractionDataId) return null;
        return interactionDatas.allRawInteractionDataShells.find((s: RawInteractionData) => s.id === parentInteractionDataId)?.name ?? null;
    }, [parentInteractionDataId, interactionDatas.allRawInteractionDataShells]);

    const committedMessages = useMemo(() => {
        let base = safeMessages.filter((m): m is TextMessage => m.messageType === 'chat' || m.messageType === 'whisper');
        if (localProtagonist) {
            base = base.filter((msg) => {
                if (msg.messageType === 'whisper') {
                    const w = msg as WhisperMessage;
                    return w.character.id === localProtagonist.id || w.targetCharacterIds.includes(localProtagonist.id);
                }
                return true;
            });
        }
        return base;
    }, [safeMessages, localProtagonist]);

    const hasAnyActiveStrategy = Boolean(
        activeLanguageModelStrategy ||
        activeTextToSpeechModelStrategy ||
        activeSpeechToTextModelStrategy ||
        activeImageGenerationModelStrategy ||
        activeVideoGenerationModelStrategy ||
        activeDecisionModelStrategy
    );

    const timeUntilResetRef = useRef<number | undefined>(undefined);
    const [timeUntilReset, setTimeUntilReset] = useState<number | undefined>(undefined);

    useEffect(() => {
        if (!modelUsageData || !hasAnyActiveStrategy || modelUsageData.resetDuration <= 0) {
            timeUntilResetRef.current = undefined;
            return;
        }
        const compute = () => Math.max(0, modelUsageData.resetDuration - (Date.now() - modelUsageData.lastResetTimestamp));
        timeUntilResetRef.current = compute();
        const interval = setInterval(() => { timeUntilResetRef.current = compute(); setTimeUntilReset(timeUntilResetRef.current); }, 1000);
        const raf = requestAnimationFrame(() => setTimeUntilReset(timeUntilResetRef.current));
        return () => { clearInterval(interval); cancelAnimationFrame(raf); };
    }, [modelUsageData, hasAnyActiveStrategy]);

    const loadSteps = useMemo<LoadStep[]>(() => [
        { id: 'session', label: 'Session Data', icon: '⚙️', done: sessionLoaded },
        { id: 'chats', label: 'Chat Sessions', icon: '💬', done: !interactionDatas.isLoading },
        { id: 'folders', label: 'Folders', icon: '📁', done: !entityFolders.isLoading }, 
        { id: 'characters', label: 'Characters', icon: '🎭', done: !characters.isLoading },
        { id: 'actions', label: 'Actions', icon: '⚡', done: !actions.actionsLoading },
        { id: 'contexts', label: 'Contexts', icon: '📜', done: !contexts.isLoading },
        { id: 'locations', label: 'Locations', icon: '📍', done: !locations.isLoading },
        { id: 'audioTracks', label: 'Audio Tracks', icon: '🔊', done: !audioTracks.isLoading },
        { id: 'worlds', label: 'Worlds', icon: '🌍', done: !worlds.isLoading },
        { id: 'promptBlocks', label: 'Prompt Blocks', icon: '🧱', done: !promptBlocks.isLoading },
        { id: 'models', label: 'Language Models', icon: '🤖', done: !languageModels.isLoading },
        { id: 'textToSpeechModels', label: 'TTS Models', icon: '🗣️', done: !textToSpeechModels.isLoading },
        { id: 'speechToTextModels', label: 'STT Models', icon: '🎙️', done: !speechToTextModels.isLoading },
        { id: 'imageGenerationModels', label: 'Image Models', icon: '🎨', done: !imageGenerationModels.isLoading },
        { id: 'videoGenerationModels', label: 'Video Models', icon: '🎬', done: !videoGenerationModels.isLoading },
        { id: 'decisionModels', label: 'Decision Models', icon: '⚖️', done: !decisionModels.isLoading },
        { id: 'tokenSamplers', label: 'Token Samplers', icon: '🎚️', done: !tokenSamplers.isLoading },
        { id: 'stopPatterns', label: 'Stop Patterns', icon: '🛑', done: !stopPatterns.isLoading },
        { id: 'retrievalConfigurations', label: 'Retrieval Configurations', icon: '🧭', done: !retrievalConfigurations.isLoading },
        { id: 'languageModelStrategies', label: 'LM Strategies', icon: '🧠', done: !languageModelStrategies.isLoading },
        { id: 'textToSpeechModelStrategies', label: 'TTS Strategies', icon: '🗣️', done: !textToSpeechModelStrategies.isLoading },
        { id: 'speechToTextModelStrategies', label: 'STT Strategies', icon: '🎙️', done: !speechToTextModelStrategies.isLoading },
        { id: 'imageGenerationModelStrategies', label: 'Image Strategies', icon: '🎨', done: !imageGenerationModelStrategies.isLoading },
        { id: 'videoGenerationModelStrategies', label: 'Video Strategies', icon: '🎬', done: !videoGenerationModelStrategies.isLoading },
        { id: 'decisionModelStrategies', label: 'Decision Strategies', icon: '⚖️', done: !decisionModelStrategies.isLoading },
        { id: 'profiles', label: 'Profiles', icon: '👤', done: !profiles.isLoading },
        { id: 'accounts', label: 'Accounts', icon: '🔑', done: !accounts.isLoading },
        { id: 'multiplayerData', label: 'Multiplayer Data', icon: '👥', done: !multiplayerDatas.isLoading },
    ], [sessionLoaded, interactionDatas, entityFolders, characters, actions.actionsLoading, contexts, locations, audioTracks, worlds, promptBlocks, languageModels, textToSpeechModels, speechToTextModels, imageGenerationModels, videoGenerationModels, decisionModels, tokenSamplers, stopPatterns, retrievalConfigurations, languageModelStrategies, textToSpeechModelStrategies, speechToTextModelStrategies, imageGenerationModelStrategies, videoGenerationModelStrategies, decisionModelStrategies, profiles, accounts, multiplayerDatas]);

    const [isInitializing, setIsInitializing] = useState(true);
    const [isFadeOut, setIsFadeOut] = useState(false);
    const loadingStartedAtRef = useRef<number | null>(null);

    useEffect(() => {
        if (!isInitializing) return;
        if (!loadSteps.every((s: LoadStep) => s.done) || !activeChatRestored || !interactionData) return;

        const started = loadingStartedAtRef.current ?? Date.now();
        loadingStartedAtRef.current = started;
        const remaining = Math.max(0, 900 - (Date.now() - started));

        const timer = setTimeout(() => {
            setIsFadeOut(true);
            setTimeout(() => { setIsInitializing(false); setIsFadeOut(false); }, 300);
        }, remaining);

        return () => clearTimeout(timer);
    }, [loadSteps, isInitializing, activeChatRestored, interactionData]);

    const ensureChatsLoaded = interactionDatas.load;
    useEffect(() => { 
        if (!isInitializing && activeChatRestored) {
            ensureChatsLoaded(); 
        } 
    }, [isInitializing, activeChatRestored, ensureChatsLoaded]);

    const wrappedSaveEdit = useCallback(async () => {
        await messageActions.handleSaveEdit();
        if (isMultiplayerChat && editingId) mp.multiplayerSync.broadcastMessageEdit(editingId, editDraft);
    }, [messageActions, isMultiplayerChat, mp.multiplayerSync, editingId, editDraft]);

    const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files ? Array.from(e.target.files) : [];
        if (files.length > 0) { setPendingFiles(prev => [...prev, ...files]); addToast(`${files.length} file${files.length !== 1 ? 's' : ''} attached.`); }
        requestAnimationFrame(() => { if (fileInputRef.current) fileInputRef.current.value = ''; });
    };

    const handleInstantSendFiles = useCallback(async (files: File[]) => {
        if (!files.length) return;
        setFocusedMessageId(null);

        let frontCam: string | undefined;
        if (currentCharacter && getEffectiveUseFrontCameraImage(currentCharacter, interactionData?.profile)) {
            const img = await frontCameraEngine.captureImage();
            if (img) frontCam = img;
        }

        sendMessage('', files, frontCam);
        requestAnimationFrame(() => {
            scrollToBottom(true);
        });
    }, [currentCharacter, interactionData?.profile, sendMessage, scrollToBottom]);

    const handleSend = useCallback(async (overrideText?: string) => {
        const textToSend = overrideText !== undefined ? overrideText : inputText;
        if (!textToSend && !pendingFiles.length) return;
        setFocusedMessageId(null);

        let frontCam: string | undefined;
        if (currentCharacter && getEffectiveUseFrontCameraImage(currentCharacter, interactionData?.profile)) {
            const img = await frontCameraEngine.captureImage();
            if (img) frontCam = img;
        }

        sendMessage(textToSend, pendingFiles, frontCam);
        if (overrideText === undefined) {
            setInputText('');
            if (textareaRef.current) textareaRef.current.style.height = 'auto';
        }
        setPendingFiles([]);
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                scrollToBottom(true);
            });
        });
    }, [inputText, pendingFiles, sendMessage, interactionData, currentCharacter, scrollToBottom]);

    const handleSendRef = useRef(handleSend);
    useEffect(() => {
        handleSendRef.current = handleSend;
    }, [handleSend]);

    // Pause hands-free voice activation while the AI is generating or playing TTS audio
    useEffect(() => {
        getSpeechToTextModelEngine().setPaused(isLoading || Boolean(isNarrating));
    }, [isLoading, isNarrating]);

    const isVideoChatMode = viewMode === 'video chat';
    const isAutoSpeechEnabled = isVideoChatMode || Boolean(interactionData?.profile?.enableAutoSpeechDetection);

    useEffect(() => {
        manuallyStoppedAutoRef.current = false;
    }, [
        isAutoSpeechEnabled,
        isVideoChatMode,
        interactionData?.profile?.id,
        speechToTextModels.selectedSpeechToTextModelId,
        selectedSpeechToTextModelStrategyId,
        session.selectedSpeechToTextModel?.id,
        activeSpeechToTextModelStrategy?.id,
    ]);

    const startAutoSpeech = useCallback(async () => {
        const profile = interactionData?.profile;
        const currentViewMode = useChatStore.getState().viewMode;
        const allowAuto = currentViewMode === 'video chat' || Boolean(profile?.enableAutoSpeechDetection);
        if (!allowAuto) return false;

        // Ensure candidate model from active strategy is selected & loaded
        if (useChatStore.getState().activeSpeechToTextModelStrategy) {
            await getSpeechToTextModelStrategyEngine().selectSpeechToTextModelForRequest();
        }

        const actThreshold = profile?.speechVolumeActivationThreshold ?? 15;
        const silThreshold = profile?.speechSilenceVolumeActivationThreshold ?? 8;
        const silenceMs = profile?.speechSilenceThresholdMs ?? 1500;
        const vadProbThreshold = profile?.voiceActivityProbabilityThreshold ?? 0.6;
        const vadDevice = profile?.voiceActivityDetectionDeviceType ?? 'auto';

        return getSpeechToTextModelEngine().startAutoListening(
            (partialText: string) => {
                if (useChatStore.getState().viewMode !== 'video chat') {
                    setInputText(prev => prev + (prev ? ' ' : '') + partialText);
                }
            },
            (finalText: string) => {
                if (useChatStore.getState().viewMode !== 'video chat') {
                    setInputText('');
                }
                if (finalText && finalText.length > 0) {
                    handleSendRef.current(finalText);
                }
            },
            {
                volumeActivationThresholdPercent: actThreshold,
                silenceVolumeActivationThresholdPercent: silThreshold,
                silenceThresholdMs: silenceMs,
                voiceActivityProbabilityThreshold: vadProbThreshold,
                vadDevicePreference: vadDevice
            }
        );
    }, [interactionData?.profile]);

    // Sync live threshold edits when already in hands-free mode, and auto-arm when enabled or entering Video Chat
    useEffect(() => {
        if (isInitializing || !activeChatRestored) return;

        const profile = interactionData?.profile;
        const stt = getSpeechToTextModelEngine();
        const hasSttConfigured = Boolean(
            session.selectedSpeechToTextModel ||
            activeSpeechToTextModelStrategy ||
            speechToTextModels.selectedSpeechToTextModelId ||
            selectedSpeechToTextModelStrategyId
        );

        if (isAutoSpeechEnabled && (isVideoChatMode || profile) && hasSttConfigured) {
            if (stt.getIsAutoListening()) {
                stt.updateAutoOptions({
                    volumeActivationThresholdPercent: profile?.speechVolumeActivationThreshold ?? 15,
                    silenceVolumeActivationThresholdPercent: profile?.speechSilenceVolumeActivationThreshold ?? 8,
                    silenceThresholdMs: profile?.speechSilenceThresholdMs ?? 1500,
                    voiceActivityProbabilityThreshold: profile?.voiceActivityProbabilityThreshold ?? 0.6,
                    vadDevicePreference: profile?.voiceActivityDetectionDeviceType ?? 'auto',
                });
                return;
            }
            const canReplaceManualRecording = isVideoChatMode && !stt.getIsAutoListening() && stt.getStatus() === 'recording';
            if (!manuallyStoppedAutoRef.current && (stt.getStatus() === 'idle' || canReplaceManualRecording)) {
                startAutoSpeech().then((started) => {
                    if (!started) manuallyStoppedAutoRef.current = true;
                });
            }
        } else if (stt.getIsAutoListening()) {
            stt.cancelRecording();
        }
    }, [
        isInitializing,
        activeChatRestored,
        isAutoSpeechEnabled,
        isVideoChatMode,
        interactionData?.profile,
        session.selectedSpeechToTextModel,
        activeSpeechToTextModelStrategy,
        speechToTextModels.selectedSpeechToTextModelId,
        selectedSpeechToTextModelStrategyId,
        startAutoSpeech,
    ]);

    const handleToggleMic = useCallback(async () => {
        if (isMicLoading || isTranscribing) return;
        const stt = getSpeechToTextModelEngine();

        if (isListening) {
            manuallyStoppedAutoRef.current = true;
            stt.cancelRecording();
            return;
        }

        if (isRecording) {
            const wasAuto = stt.getIsAutoListening();
            if (wasAuto) {
                manuallyStoppedAutoRef.current = true;
            }
            const finalText = await stt.stopRecording();
            if (useChatStore.getState().viewMode === 'video chat' && wasAuto && finalText && finalText.length > 0) {
                handleSendRef.current(finalText);
            }
            return;
        }

        // If an active strategy is present, ensure a candidate model is selected & loaded
        if (useChatStore.getState().activeSpeechToTextModelStrategy) {
            await getSpeechToTextModelStrategyEngine().selectSpeechToTextModelForRequest();
        }

        const profile = interactionData?.profile;
        const isAuto = useChatStore.getState().viewMode === 'video chat' || (profile?.enableAutoSpeechDetection ?? false);

        if (isAuto) {
            manuallyStoppedAutoRef.current = false;
            const started = await startAutoSpeech();
            if (!started) {
                addToast('Failed to start voice activity detection.', 'error');
                return;
            }
            addToast('🎙️ Hands-free listening active...', 'info');
        } else {
            const started = await stt.startRecording(
                (text: string) => {
                    if (useChatStore.getState().viewMode === 'video chat') {
                        if (text && text.length > 0) {
                            handleSendRef.current(text);
                        }
                    } else {
                        setInputText(prev => prev + (prev ? ' ' : '') + text);
                    }
                }
            );
            if (!started) {
                addToast('Failed to start voice input.', 'error');
                return;
            }
        }
    }, [isListening, isRecording, isMicLoading, isTranscribing, interactionData?.profile, startAutoSpeech, addToast]);

    const isRunningInTauri = typeof window !== 'undefined' && Boolean(
        (window as any).__TAURI_INTERNALS__ || (window as any).__TAURI__
    );

    // Sync initial overlay visibility if running in Tauri
    useEffect(() => {
        if (!isRunningInTauri) return;
        import('@tauri-apps/api/webviewWindow').then(({ WebviewWindow }) => {
            WebviewWindow.getByLabel('companion-overlay').then((win) => {
                if (win) {
                    win.isVisible().then((visible) => setIsOverlayOpen(visible)).catch(() => {});
                }
            }).catch(() => {});
        }).catch(() => {});
    }, [isRunningInTauri]);

    const handleToggleOverlay = async () => {
        if (!isRunningInTauri) {
            addToast('Companion overlay is only available in the PC application version', 'info');
            return;
        }

        try {
            const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
            const { LogicalSize } = await import('@tauri-apps/api/dpi');
            let overlayWin = await WebviewWindow.getByLabel('companion-overlay');

            if (overlayWin) {
                const isVisible = await overlayWin.isVisible();
                if (isVisible) {
                    await overlayWin.hide();
                    setIsOverlayOpen(false);
                } else {
                    try {
                        await overlayWin.setSize(new LogicalSize(340, 540));
                    } catch {}
                    await overlayWin.show();
                    try {
                        await overlayWin.setFocus();
                    } catch {}
                    setIsOverlayOpen(true);
                }
            } else {
                overlayWin = new WebviewWindow('companion-overlay', {
                    url: 'index.html',
                    title: 'LoreReactor Companion',
                    width: 340,
                    height: 540,
                    transparent: true,
                    decorations: false,
                    alwaysOnTop: true,
                    shadow: false,     
                    resizable: false,  
                });
                setIsOverlayOpen(true);
            }
        } catch (err) {
            console.warn('[App] Tauri overlay toggle failed:', err);
            addToast('Companion overlay is only available in the PC application version', 'info');
            setIsOverlayOpen(false);
        }
    };

    const handleChangeViewMode = useCallback((newMode: viewMode) => {
        suppressAutoScrollRef.current = true;
        setViewMode(newMode);
        suppressAutoScrollRef.current = false;
    }, [setViewMode]);

    const handleImportComplete = useCallback(() => { getLanguageModelEngine().clearTokenCache(); interactionDatas.refresh(); }, [interactionDatas]);

    const handleForceFirstMessage = useCallback((char: Character) => {
        if (!interactionData || mp.isMultiplayerClient) return;
        const text = getCharacterStarterMessage(char);
        const msg = createMessage(char, {
            textContent: text,
            interactionData,
        }) as ChatMessage;
        
        const updated = addMessageToInteractionData(interactionData, msg);
        setInteractionData(updated);
        addToast(`Sent first message as ${char.name}`, 'success');
        if (isMultiplayerChat && mp.multiplayerSync.isConnected) {
            handleBroadcastMessage({ ...msg, doNotRespond: true });
        }
    }, [interactionData, mp.isMultiplayerClient, addToast, setInteractionData, isMultiplayerChat, mp.multiplayerSync.isConnected, handleBroadcastMessage]);

    const handleSendCustom = useCallback((char: Character, text: string) => {
        if (!interactionData || mp.isMultiplayerClient) return;
        const msg = createMessage(char, {
            textContent: text,
            interactionData,
        }) as ChatMessage;
        
        const updated = addMessageToInteractionData(interactionData, msg);
        setInteractionData(updated);
        addToast(`Sent message as ${char.name}`, 'success');
        if (isMultiplayerChat && mp.multiplayerSync.isConnected) {
            handleBroadcastMessage(msg);
        }
    }, [interactionData, mp.isMultiplayerClient, addToast, setInteractionData, isMultiplayerChat, mp.multiplayerSync.isConnected, handleBroadcastMessage]);

    const handleInjectCustom = useCallback((char: Character, text: string) => {
        if (!interactionData || mp.isMultiplayerClient) return;
        const msg = createMessage(char, {
            textContent: text,
            interactionData,
        }) as ChatMessage;
        
        const updated = addMessageToInteractionData(interactionData, msg);
        setInteractionData(updated);
        addToast(`Injected message as ${char.name}`, 'success');
        if (isMultiplayerChat && mp.multiplayerSync.isConnected) {
            handleBroadcastMessage({ ...msg, doNotRespond: true });
        }
    }, [interactionData, mp.isMultiplayerClient, addToast, setInteractionData, isMultiplayerChat, mp.multiplayerSync.isConnected, handleBroadcastMessage]);

    const handleInjectFirst = useCallback((char: Character) => {
        if (!interactionData || mp.isMultiplayerClient) return;
        const text = getCharacterStarterMessage(char);
        const msg = createMessage(char, {
            textContent: text,
            interactionData,
        }) as ChatMessage;
        
        const updated = addMessageToInteractionData(interactionData, msg);
        setInteractionData(updated);
        addToast(`Injected first message as ${char.name}`, 'success');
        if (isMultiplayerChat && mp.multiplayerSync.isConnected) {
            handleBroadcastMessage({ ...msg, doNotRespond: true });
        }
    }, [interactionData, mp.isMultiplayerClient, addToast, setInteractionData, isMultiplayerChat, mp.multiplayerSync.isConnected, handleBroadcastMessage]);

    const onDeleteInteractionDataForModals = useCallback((id: string) => {
        interactionDataOperations.handleDeleteInteractionData({ stopPropagation: () => {} } as React.MouseEvent, id);
    }, [interactionDataOperations]);

    const handleRenameInteractionData = useCallback(async (id: string, name: string) => {
        const currentInteractionData = useChatStore.getState().interactionData;
        
        const loaded = (currentInteractionData?.id === id)
            ? currentInteractionData
            : await loadRawInteractionData(id);

        if (!loaded) { addToast('Chat not found.', 'error'); return; }
        const updated = { ...loaded, name, lastUpdatedTimestamp: Date.now() };
        await saveRawInteractionData(updated);
        interactionDatas.refresh();
        if (currentInteractionData?.id === id) {
            useChatStore.getState().setInteractionData(updated);
        }
        addToast(`Renamed to "${name}"`, 'success');
    }, [interactionDatas, addToast]);

    const handleNavigateToBranchSource = useCallback(async () => {
        if (!parentInteractionDataId) return;
        await interactionDataOperations.handleSwitchInteractionData(parentInteractionDataId);
    }, [parentInteractionDataId, interactionDataOperations]);

    const handleLoadWorlds = useCallback(async (activeWorlds: World[]) => {
        if (!interactionData) return;

        const prevWorldIds: string[] = interactionData?.worldIds || [];
        const prevWorlds = worlds.worlds.filter((w: World) => prevWorldIds.includes(w.id));
        const prevWorldCharIds = new Set(prevWorlds.flatMap(w => w.characterIds || []));
        const prevWorldCtxIds = new Set(prevWorlds.flatMap(w => w.contextIds || []));
        const prevWorldLocIds = new Set(prevWorlds.flatMap(w => w.locationIds || []));
        const prevWorldAudioIds = new Set(prevWorlds.flatMap(w => w.audioTrackIds || []));

        const nextWorldIds = activeWorlds.map(w => w.id);
        const nextWorldCharIds = new Set(activeWorlds.flatMap(w => w.characterIds || []));
        const nextWorldCtxIds = new Set(activeWorlds.flatMap(w => w.contextIds || []));
        const nextWorldLocIds = new Set(activeWorlds.flatMap(w => w.locationIds || []));
        const nextWorldAudioIds = new Set(activeWorlds.flatMap(w => w.audioTrackIds || []));

        const retainedParticipants = (interactionData.participants || []).filter(p => {
            if (prevWorldCharIds.has(p.id)) return nextWorldCharIds.has(p.id);
            return true;
        });
        const existingParticipantIds = new Set(retainedParticipants.map(p => p.id));

        const missingWorldCharIds = Array.from(nextWorldCharIds)
            .filter(id => !existingParticipantIds.has(id));

        const newCharsToAdd = (await Promise.all(
            missingWorldCharIds.map(async id => {
                const shell = characters.characters.find(c => c.id === id);
                if (!shell) return null;
                return (await characters.loadFullCharacter(id)) || shell;
            })
        )).filter((c): c is Character => !!c);

        const mergedParticipants = [...retainedParticipants, ...newCharsToAdd];

        const retainedContexts = (interactionData.contexts || []).filter(c => {
            if (prevWorldCtxIds.has(c.id)) return nextWorldCtxIds.has(c.id);
            return true;
        });
        const existingContextIds = new Set(retainedContexts.map(c => c.id));
        const newContextsToAdd = Array.from(nextWorldCtxIds)
            .filter(id => !existingContextIds.has(id))
            .map(id => contexts.contexts.find(c => c.id === id))
            .filter((c): c is Context => !!c);
        const mergedContexts = [...retainedContexts, ...newContextsToAdd];

        const retainedLocations = (interactionData.locations || []).filter(l => {
            if (prevWorldLocIds.has(l.id)) return nextWorldLocIds.has(l.id);
            return true;
        });
        const existingLocationIds = new Set(retainedLocations.map(l => l.id));
        const newLocsToAdd = Array.from(nextWorldLocIds)
            .filter(id => !existingLocationIds.has(id))
            .map(id => locations.locations.find(l => l.id === id))
            .filter((l): l is Location => !!l);
        const mergedLocations = [...retainedLocations, ...newLocsToAdd];

        const retainedAudio = (interactionData.audioTracks || []).filter(t => {
            if (prevWorldAudioIds.has(t.id)) return nextWorldAudioIds.has(t.id);
            return true;
        });
        const existingAudioIds = new Set(retainedAudio.map(t => t.id));
        const newAudiosToAdd = Array.from(nextWorldAudioIds)
            .filter(id => !existingAudioIds.has(id))
            .map(id => audioTracks.audioTracks.find(t => t.id === id))
            .filter((t): t is AudioTrack => !!t);
        const mergedAudioTracks = [...retainedAudio, ...newAudiosToAdd];

        let mergedProfile = interactionData.profile;
        const activeProfileId = activeWorlds.find(w => w.profileId)?.profileId;
        if (activeProfileId) {
            mergedProfile = profiles.profiles.find(p => p.id === activeProfileId) || mergedProfile;
        } else if (prevWorlds.some(w => w.profileId && w.profileId === interactionData.profile?.id)) {
            mergedProfile = undefined;
        }

        let mergedProtagonistIds = interactionData.protagonistIds || [];
        const participantIdSet = new Set(mergedParticipants.map(p => p.id));
        mergedProtagonistIds = mergedProtagonistIds.filter(id => participantIdSet.has(id));
        if (mergedProtagonistIds.length === 0 && mergedParticipants.length > 0) {
            mergedProtagonistIds = [mergedParticipants[0].id];
        }

        let updated: InteractionData = {
            ...interactionData,
            participants: mergedParticipants,
            protagonistIds: mergedProtagonistIds,
            contexts: mergedContexts,
            locations: mergedLocations,
            audioTracks: mergedAudioTracks,
            profile: mergedProfile,
            worldIds: nextWorldIds,
            lastUpdatedTimestamp: Date.now(),
        };

        updated = assignInitialLocationsIfNeeded(updated);
        setInteractionData(updated);

        if (canBroadcastState) {
            (mp.multiplayerSync as any).broadcastStateSync?.({
                participants: updated.participants,
                protagonistIds: updated.protagonistIds,
                contexts: updated.contexts,
                locations: updated.locations,
                audioTracks: updated.audioTracks,
                profile: updated.profile,
            });
        }
    }, [
        interactionData, worlds.worlds, characters.characters, characters.loadFullCharacter, contexts.contexts,
        locations.locations, audioTracks.audioTracks, profiles.profiles,
        setInteractionData, canBroadcastState, mp.multiplayerSync
    ]);

    const handleMoveProtagonist = useCallback(async (location: Location) => {
        if (!interactionData) return;
        if (!localProtagonist) {
            addToast('No local protagonist selected to move.', 'error');
            return;
        }

        const currentLocId = getCurrentLocationId(interactionData, localProtagonist);
        if (currentLocId === location.id) {
            addToast(`Already at "${location.name}".`, 'info');
            return;
        }

        const reachable = getReachableLocationsByCharacter(interactionData, localProtagonist);
        const isAdjacent = reachable.some(l => l.id === location.id);

        if (!isAdjacent) {
            if (isCharacterLockedFromLocation(interactionData, localProtagonist.id, location.id)) {
                addToast(`Location "${location.name}" is locked.`, 'error');
            } else {
                addToast(`Location "${location.name}" is not adjacent to current location.`, 'error');
            }
            return;
        }

        modals.locationList.onClose();

        let frontCam: string | undefined;
        if (getEffectiveUseFrontCameraImage(localProtagonist, interactionData?.profile)) {
            const img = await frontCameraEngine.captureImage();
            if (img) frontCam = img;
        }

        await sendMessage(`/move location_id="${location.id}"`, undefined, frontCam);
    }, [interactionData, localProtagonist, addToast, modals.locationList, sendMessage]);

    const baseViewProps: ViewModeProps = {
        displayMessages: committedMessages as TextMessage[],
        portraitUrlCache: viewAssets.portraitUrlCache, 
        displayNameCache,
        streamingText, 
        centerAvatar: viewAssets.centerAvatar,
        locationBackgroundUrl: viewAssets.locationBackgroundUrl,
        parentMessageId: interactionData?.parentMessageId ?? null,
        parentInteractionDataName: parentChatName,
        chatHistoryRef, 
        messageEndRef,
        editTextAreaRef, 
        focusedMessageId, 
        setFocusedMessageId,
        onAvatarClick: actionMenu.handleAvatarClick,
        onResumeGeneration: resumeGeneration, 
        onRegenerateFromMessage: regenerateFromMessage,
        onRegenerateFromEdit: messageActions.handleRegenerateFromEdit,
        onPlayVoice: playVoice,
        onSaveEdit: wrappedSaveEdit,
        onMassDeleteConfirm: messageActions.handleConfirmMassDelete,
        onTouchStart: messageToolbar.handleBubbleTouchStart,
        onTouchEnd: messageToolbar.handleBubbleTouchEnd,
        onTouchMove: messageToolbar.handleBubbleTouchMove,
        suppressNextClickRef: messageToolbar.suppressNextClickRef,
        onNavigateToBranchSource: handleNavigateToBranchSource,
        canDelete,
    };

    const activeViewDef = getViewModeDefinition(viewMode);
    const containerClass = [
        'chat-container',
        activeViewDef.containerClass,
        viewAssets.locationBackgroundUrl ? 'has-location-bg' : '',
    ].filter(Boolean).join(' ');

    const getCompanionStateSnapshot = useCallback(() => {
        const protagonistId = localProtagonist?.id ?? interactionData?.protagonistIds?.[0];
        
        const companionChar = interactionData?.participants?.find((p: Character) => p.id !== protagonistId) 
            || interactionData?.participants?.find((p: Character) => p.id !== currentCharacter?.id)
            || null;
        
        let activeChar = companionChar;
        let isUser = false;
        let activeMsgId: string | null = null;

        if (isLoading && session.streamingCharacter) {
            activeChar = session.streamingCharacter;
            isUser = false;
        } else if (viewAssets.chatMessages && viewAssets.chatMessages.length > 0) {
            for (let i = viewAssets.chatMessages.length - 1; i >= 0; i--) {
                const msg = viewAssets.chatMessages[i];
                if (msg.messageType === 'chat' || msg.messageType === 'whisper') {
                    activeChar = msg.character;
                    isUser = protagonistId ? msg.character.id === protagonistId : false;
                    activeMsgId = msg.id;
                    break;
                }
            }
        }

        const avatarChar = (isLoading && session.streamingCharacter && session.streamingCharacter.id !== protagonistId)
            ? session.streamingCharacter
            : (!isUser && activeChar && activeChar.id !== protagonistId)
            ? activeChar
            : companionChar;

        let avatarUrl: string | null = null;
        if (avatarChar && avatarChar.id !== protagonistId) {
            const cache = viewAssets.portraitUrlCache;
            if (activeMsgId && !isUser && cache.get(activeMsgId)) {
                avatarUrl = cache.get(activeMsgId) ?? null;
            } else if (cache.get(`${avatarChar.id}`)) {
                avatarUrl = cache.get(`${avatarChar.id}`) ?? null;
            } else if (avatarChar.images) {
                const expr = (avatarChar.id === session.streamingCharacter?.id ? currentCharacterExpression : undefined) || 'neutral';
                const filename = avatarChar.images[expr] || avatarChar.images['neutral'] || Object.values(avatarChar.images)[0];
                if (filename) {
                    avatarUrl = filename.startsWith('data:') || filename.startsWith('http')
                        ? filename
                        : getCharacterImageUrl(avatarChar.id, filename);
                }
            }
        }

        const entitiesSnapshot = useEntitiesStore.getState();

        return {
            avatarUrl,
            charName: activeChar?.name || companionChar?.name || 'Companion',
            isUser,
            isLoading,
            streamingText: streamingText || '',
            streamingCharacter: session.streamingCharacter || null,
            locationBackgroundUrl: avatarUrl ? viewAssets.locationBackgroundUrl : null,
            allActions: entitiesSnapshot.allActions || {},
            allCharacters: entitiesSnapshot.allCharacters,
            allLocations: entitiesSnapshot.allLocations,
            allContexts: entitiesSnapshot.allContexts,
            allAudioTracks: entitiesSnapshot.allAudioTracks,
            allAccounts: entitiesSnapshot.allAccounts,
            allMultiplayerData: entitiesSnapshot.allMultiplayerData,
            interactionData,
            localProtagonist,
            allLanguageModels: entitiesSnapshot.allLanguageModels,
            allTextToSpeechModels: entitiesSnapshot.allTextToSpeechModels,
            allSpeechToTextModels: entitiesSnapshot.allSpeechToTextModels,
            allImageGenerationModels: entitiesSnapshot.allImageGenerationModels,
            allVideoGenerationModels: entitiesSnapshot.allVideoGenerationModels,
            allDecisionModels: entitiesSnapshot.allDecisionModels,
            selectedModelId: languageModels.selectedLanguageModelId,
            selectedTextToSpeechModelId: textToSpeechModels.selectedTextToSpeechModelId,
            selectedSpeechToTextModelId: speechToTextModels.selectedSpeechToTextModelId,
            selectedImageGenerationModelId: imageGenerationModels.selectedImageGenerationModelId,
            selectedVideoGenerationModelId: videoGenerationModels.selectedVideoGenerationModelId,
            selectedDecisionModelId: decisionModels.selectedDecisionModelId,
            allLanguageModelStrategies: entitiesSnapshot.allLanguageModelStrategies,
            allTextToSpeechModelStrategies: entitiesSnapshot.allTextToSpeechModelStrategies,
            allSpeechToTextModelStrategies: entitiesSnapshot.allSpeechToTextModelStrategies,
            allImageGenerationModelStrategies: entitiesSnapshot.allImageGenerationModelStrategies,
            allVideoGenerationModelStrategies: entitiesSnapshot.allVideoGenerationModelStrategies,
            allDecisionModelStrategies: entitiesSnapshot.allDecisionModelStrategies,
            selectedLanguageModelStrategyId,
            selectedTextToSpeechModelStrategyId,
            selectedSpeechToTextModelStrategyId,
            selectedImageGenerationModelStrategyId,
            selectedVideoGenerationModelStrategyId,
            selectedDecisionModelStrategyId,
            allProfiles: entitiesSnapshot.allProfiles,
            activeProfileId: interactionData?.profile?.id || null,
            allWorlds: entitiesSnapshot.allWorlds,
            allTokenSamplers: entitiesSnapshot.allTokenSamplers,
            allStopPatterns: entitiesSnapshot.allStopPatterns,
            allRetrievalConfigurations: entitiesSnapshot.allRetrievalConfigurations,
            allPromptBlocks: entitiesSnapshot.allPromptBlocks,
            allMemories: entitiesSnapshot.allMemories,
            lastMessageId: activeMsgId,
        };
    }, [
        isLoading, session.streamingCharacter, streamingText, currentCharacterExpression, 
        interactionData, localProtagonist, currentCharacter, viewAssets.chatMessages, 
        viewAssets.portraitUrlCache, viewAssets.locationBackgroundUrl,
        languageModels.selectedLanguageModelId, 
        textToSpeechModels.selectedTextToSpeechModelId,
        speechToTextModels.selectedSpeechToTextModelId,
        selectedLanguageModelStrategyId, selectedTextToSpeechModelStrategyId, selectedSpeechToTextModelStrategyId,
        selectedImageGenerationModelStrategyId, selectedVideoGenerationModelStrategyId, selectedDecisionModelStrategyId,
        imageGenerationModels.selectedImageGenerationModelId,
        videoGenerationModels.selectedVideoGenerationModelId,
        decisionModels.selectedDecisionModelId,
    ]);

    const companionChannelRef = useRef<BroadcastChannel | null>(null);
    const getCompanionStateSnapshotRef = useRef(getCompanionStateSnapshot);
    useEffect(() => {
        getCompanionStateSnapshotRef.current = getCompanionStateSnapshot;
    }, [getCompanionStateSnapshot]);

    const { setSelectedLanguageModelId: setGlobalModelId, toggleLanguageModelLoad } = languageModels;
    const { setSelectedTextToSpeechModelId: setGlobalTextToSpeechModelId, toggleTextToSpeechModelLoad } = textToSpeechModels;
    const { setSelectedSpeechToTextModelId: setGlobalSpeechToTextModelId, toggleSpeechToTextModelLoad } = speechToTextModels;
    const { setSelectedImageGenerationModelId: setGlobalImageModelId, toggleImageGenerationModelLoad } = imageGenerationModels;
    const { setSelectedVideoGenerationModelId: setGlobalVideoModelId, toggleVideoGenerationModelLoad } = videoGenerationModels;
    const { setSelectedDecisionModelId: setGlobalDecisionModelId, toggleDecisionModelLoad } = decisionModels;
    const {
        handleActivateLanguageModelStrategy,
        handleActivateTextToSpeechModelStrategy,
        handleActivateSpeechToTextModelStrategy,
        handleActivateImageGenerationModelStrategy,
        handleActivateVideoGenerationModelStrategy,
        handleActivateDecisionModelStrategy,
    } = entityToggles;
    const { saveProfile } = profiles;

    useEffect(() => {
        const channel = new BroadcastChannel('lorereactor-companion-sync');
        companionChannelRef.current = channel;

        const handleChannelMessage = async (e: MessageEvent) => {
            if (e.data?.type === 'REQUEST_STATE') {
                channel.postMessage({
                    type: 'STATE_UPDATE',
                    data: getCompanionStateSnapshotRef.current(),
                });
            } else if (e.data?.type === 'OVERLAY_CLOSED') {
                setIsOverlayOpen(false);
            } else if (e.data?.type === 'OVERLAY_OPENED') {
                setIsOverlayOpen(true);
            } else if (e.data?.type === 'SEND_MESSAGE' && e.data?.text !== undefined) {
                const convertedFiles = Array.isArray(e.data.files)
                    ? e.data.files.map(dataUrlPayloadToFile).filter((f: File | null): f is File => f !== null)
                    : [];

                let frontCam: string | undefined;
                if (currentCharacter && getEffectiveUseFrontCameraImage(currentCharacter, interactionData?.profile)) {
                    const img = await frontCameraEngine.captureImage();
                    if (img) frontCam = img;
                }

                sendMessage(e.data.text, convertedFiles, frontCam);
            } else if (e.data?.type === 'INTERJECT_ACTION' && e.data?.label) {
                const protagonistId = localProtagonist?.id ?? interactionData?.protagonistIds?.[0];
                const companionChar = interactionData?.participants?.find((p: Character) => p.id !== protagonistId) 
                    || interactionData?.participants?.find((p: Character) => p.id !== currentCharacter?.id)
                    || null;
                if (companionChar && localProtagonist) {
                    actionMenu.handleActionInterject(e.data.label, companionChar, localProtagonist);
                }
            } else if (e.data?.type === 'ADD_ACTION' && e.data?.label) {
                actions.handleAddAction(e.data.label);
            } else if (e.data?.type === 'DELETE_ACTION' && e.data?.label) {
                actions.handleDeleteAction(e.data.label);
            } else if (e.data?.type === 'SELECT_MODEL' && e.data?.modelId !== undefined) {
                const targetModelId = e.data.modelId || null;
                setGlobalModelId(targetModelId);
                if (targetModelId) {
                    toggleLanguageModelLoad(targetModelId);
                    handleActivateLanguageModelStrategy(null);
                }
            } else if (e.data?.type === 'SELECT_TEXT_TO_SPEECH_MODEL' && e.data?.modelId !== undefined) {
                const targetModelId = e.data.modelId || null;
                setGlobalTextToSpeechModelId(targetModelId);
                if (targetModelId) {
                    toggleTextToSpeechModelLoad(targetModelId);
                    handleActivateTextToSpeechModelStrategy?.(null);
                }
            } else if (e.data?.type === 'SELECT_SPEECH_TO_TEXT_MODEL' && e.data?.modelId !== undefined) {
                const targetModelId = e.data.modelId || null;
                setGlobalSpeechToTextModelId(targetModelId);
                if (targetModelId) {
                    toggleSpeechToTextModelLoad(targetModelId);
                    handleActivateSpeechToTextModelStrategy?.(null);
                }
            } else if (e.data?.type === 'SELECT_IMAGE_GENERATION_MODEL' && e.data?.modelId !== undefined) {
                const targetModelId = e.data.modelId || null;
                setGlobalImageModelId(targetModelId);
                if (targetModelId) {
                    toggleImageGenerationModelLoad(targetModelId);
                    handleActivateImageGenerationModelStrategy(null);
                }
            } else if (e.data?.type === 'SELECT_VIDEO_GENERATION_MODEL' && e.data?.modelId !== undefined) {
                const targetModelId = e.data.modelId || null;
                setGlobalVideoModelId(targetModelId);
                if (targetModelId) {
                    toggleVideoGenerationModelLoad(targetModelId);
                    handleActivateVideoGenerationModelStrategy(null);
                }
            } else if (e.data?.type === 'SELECT_DECISION_MODEL' && e.data?.modelId !== undefined) {
                const targetModelId = e.data.modelId || null;
                setGlobalDecisionModelId(targetModelId);
                if (targetModelId) {
                    toggleDecisionModelLoad(targetModelId);
                    handleActivateDecisionModelStrategy(null);
                }
            } else if (e.data?.type === 'SELECT_LANGUAGE_MODEL_STRATEGY' && e.data?.strategyId !== undefined) {
                const targetStrategyId = e.data.strategyId || null;
                handleActivateLanguageModelStrategy(targetStrategyId);
                if (targetStrategyId) {
                    setGlobalModelId(null);
                }
            } else if (e.data?.type === 'SELECT_TEXT_TO_SPEECH_MODEL_STRATEGY' && e.data?.strategyId !== undefined) {
                const targetStrategyId = e.data.strategyId || null;
                handleActivateTextToSpeechModelStrategy?.(targetStrategyId);
                if (targetStrategyId) {
                    setGlobalTextToSpeechModelId(null);
                }
            } else if (e.data?.type === 'SELECT_SPEECH_TO_TEXT_MODEL_STRATEGY' && e.data?.strategyId !== undefined) {
                const targetStrategyId = e.data.strategyId || null;
                handleActivateSpeechToTextModelStrategy?.(targetStrategyId);
                if (targetStrategyId) {
                    setGlobalSpeechToTextModelId(null);
                }
            } else if (e.data?.type === 'SELECT_IMAGE_GENERATION_MODEL_STRATEGY' && e.data?.strategyId !== undefined) {
                const targetStrategyId = e.data.strategyId || null;
                handleActivateImageGenerationModelStrategy(targetStrategyId);
                if (targetStrategyId) {
                    setGlobalImageModelId(null);
                }
            } else if (e.data?.type === 'SELECT_VIDEO_GENERATION_MODEL_STRATEGY' && e.data?.strategyId !== undefined) {
                const targetStrategyId = e.data.strategyId || null;
                handleActivateVideoGenerationModelStrategy(targetStrategyId);
                if (targetStrategyId) {
                    setGlobalVideoModelId(null);
                }
            } else if (e.data?.type === 'SELECT_DECISION_MODEL_STRATEGY' && e.data?.strategyId !== undefined) {
                const targetStrategyId = e.data.strategyId || null;
                handleActivateDecisionModelStrategy(targetStrategyId);
                if (targetStrategyId) {
                    setGlobalDecisionModelId(null);
                }
            } else if (e.data?.type === 'UPDATE_PROFILE' && e.data?.profile) {
                saveProfile(e.data.profile).then(() => {
                    if (interactionData?.profile?.id === e.data.profile.id && interactionData) {
                        const updatedData = { ...interactionData, profile: e.data.profile, lastUpdatedTimestamp: Date.now() };
                        setInteractionData(updatedData);
                    }
                    addToast('Profile updated from overlay.', 'success');
                }).catch(() => {
                    addToast('Failed to update profile from overlay.', 'error');
                });
            } else if (e.data?.type === 'ACTIVATE_PROFILE' && e.data?.profileId) {
                const targetProfile = profiles.profiles.find(p => p.id === e.data.profileId);
                if (targetProfile && interactionData) {
                    const updatedData = { ...interactionData, profile: targetProfile, lastUpdatedTimestamp: Date.now() };
                    setInteractionData(updatedData);
                    addToast(`Activated profile "${targetProfile.name}"`, 'success');
                }
            } else if (e.data?.type === 'RESUME_GENERATION' && e.data?.messageId) {
                resumeGeneration(e.data.messageId);
            } else if (e.data?.type === 'RESTART_GENERATION' && e.data?.messageId) {
                regenerateFromMessage(e.data.messageId, interactionData?.protagonistIds || []);
            } else if (e.data?.type === 'STOP_GENERATION') {
                stopGeneration();
            } else if (e.data?.type === 'SAVE_EDIT' && e.data?.messageId && e.data?.text !== undefined) {
                useUIStore.getState().setEditingState(e.data.messageId, e.data.text);
                wrappedSaveEdit();
            }
        };

        channel.addEventListener('message', handleChannelMessage);
        return () => {
            channel.removeEventListener('message', handleChannelMessage);
            channel.close();
            companionChannelRef.current = null;
        };
    }, [
        sendMessage, actionMenu, actions, localProtagonist, 
        interactionData, currentCharacter,
        setGlobalModelId, toggleLanguageModelLoad,
        setGlobalTextToSpeechModelId, toggleTextToSpeechModelLoad,
        setGlobalSpeechToTextModelId, toggleSpeechToTextModelLoad,
        setGlobalImageModelId, toggleImageGenerationModelLoad,
        setGlobalVideoModelId, toggleVideoGenerationModelLoad,
        setGlobalDecisionModelId, toggleDecisionModelLoad,
        handleActivateLanguageModelStrategy,
        handleActivateTextToSpeechModelStrategy,
        handleActivateSpeechToTextModelStrategy,
        handleActivateImageGenerationModelStrategy,
        handleActivateVideoGenerationModelStrategy,
        handleActivateDecisionModelStrategy,
        saveProfile, setInteractionData, addToast, 
        profiles.profiles, resumeGeneration, regenerateFromMessage, stopGeneration, 
        wrappedSaveEdit
    ]);

    useEffect(() => {
        if (companionChannelRef.current) {
            companionChannelRef.current.postMessage({
                type: 'STATE_UPDATE',
                data: getCompanionStateSnapshot(),
            });
        }
    }, [getCompanionStateSnapshot]);

    useEffect(() => {
        if (viewMode === 'video chat' && interactionData) scrollToBottom(true);
    }, [viewMode, interactionData, scrollToBottom]);

    const peerCount = mp.multiplayerSync.connectedPeers.length;

    const entitiesContextValue = useMemo<EntitiesContextValue>(() => ({
        modals,
        closeAllModals,
        entityModals,
        allRawInteractionDataShells: interactionDatas.allRawInteractionDataShells,
        allCharacters: characters.characters,
        allContexts: contexts.contexts,
        allLocations: locations.locations,
        allAudioTracks: audioTracks.audioTracks,
        allPromptBlocks: promptBlocks.promptBlocks,
        allWorlds: worlds.worlds,
        allLanguageModels,
        allTextToSpeechModels,
        allSpeechToTextModels,
        allImageGenerationModels,
        allVideoGenerationModels,
        allDecisionModels,
        allTokenSamplers: tokenSamplers.tokenSamplers,
        allStopPatterns: stopPatterns.stopPatterns,
        allRetrievalConfigurations: retrievalConfigurations.retrievalConfigurations,
        allLanguageModelStrategies: languageModelStrategies.strategies,
        allTextToSpeechModelStrategies: textToSpeechModelStrategies.strategies,
        allSpeechToTextModelStrategies: speechToTextModelStrategies.strategies,
        allImageGenerationModelStrategies: imageGenerationModelStrategies.strategies,
        allVideoGenerationModelStrategies: videoGenerationModelStrategies.strategies,
        allDecisionModelStrategies: decisionModelStrategies.strategies,
        allProfiles: profiles.profiles,
        allExtensions: extensions.extensions,
        allMemories: memories.memories,
        allAccounts: accounts.accounts,
        allMultiplayerData: multiplayerDatas.multiplayerData,
        runningLanguageModels: languageModels.runningLanguageModels,
        runningTextToSpeechModels: textToSpeechModels.runningTextToSpeechModels,
        runningSpeechToTextModels: speechToTextModels.runningSpeechToTextModels,
        runningImageGenerationModels: imageGenerationModels.runningImageGenerationModels,
        runningVideoGenerationModels: videoGenerationModels.runningVideoGenerationModels,
        runningDecisionModels: decisionModels.runningDecisionModels,
        allEntityFolders: entityFolders.entityFolders,
        onSaveEntityFolder: entityFolders.saveFolder,
        onDeleteEntityFolder: entityFolders.deleteFolder,
        addToast,
    }), [
        modals,
        closeAllModals,
        entityModals,
        interactionDatas.allRawInteractionDataShells,
        characters.characters,
        contexts.contexts,
        locations.locations,
        audioTracks.audioTracks,
        promptBlocks.promptBlocks,
        worlds.worlds,
        allLanguageModels,
        allTextToSpeechModels,
        allSpeechToTextModels,
        allImageGenerationModels,
        allVideoGenerationModels,
        allDecisionModels,
        tokenSamplers.tokenSamplers,
        stopPatterns.stopPatterns,
        retrievalConfigurations.retrievalConfigurations,
        languageModelStrategies.strategies,
        textToSpeechModelStrategies.strategies,
        speechToTextModelStrategies.strategies,
        imageGenerationModelStrategies.strategies,
        videoGenerationModelStrategies.strategies,
        decisionModelStrategies.strategies,
        profiles.profiles,
        extensions.extensions,
        memories.memories,
        accounts.accounts,
        multiplayerDatas.multiplayerData,
        languageModels.runningLanguageModels,
        textToSpeechModels.runningTextToSpeechModels,
        speechToTextModels.runningSpeechToTextModels,
        imageGenerationModels.runningImageGenerationModels,
        videoGenerationModels.runningVideoGenerationModels,
        decisionModels.runningDecisionModels,
        entityFolders.entityFolders,
        entityFolders.saveFolder,
        entityFolders.deleteFolder,
        addToast,
    ]);

    return (
        <EntitiesProvider value={entitiesContextValue}>
            {isInitializing && <LoadingScreen steps={loadSteps} isFadeOut={isFadeOut} />}

            <div
                className={containerClass}
                style={
                    viewAssets.locationBackgroundUrl && !activeViewDef.managesOwnBackground
                        ? ({ '--location-bg': `url(${viewAssets.locationBackgroundUrl})` } as React.CSSProperties)
                        : undefined
                }
                onClick={() => { actionMenu.closeActionMenu(); messageToolbar.deactivateToolbar(); }}
            >
                {interactionData && (
                    <>
                        <header className="app-header">
                            <div className="header-content" style={{ position: 'relative' }}>
                                <div className="header-top">
                                    <div className="header-title-block">
                                        {interactionDataOperations.isEditingTitle ? (
                                            <input
                                                ref={(el) => el?.focus()}
                                                type="text"
                                                className="header-title-input"
                                                value={interactionDataOperations.editTitleValue}
                                                onChange={(e) => interactionDataOperations.setEditTitleValue(e.target.value)}
                                                onBlur={interactionDataOperations.handleSaveTitle}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') interactionDataOperations.handleSaveTitle();
                                                    if (e.key === 'Escape') interactionDataOperations.cancelEditTitle();
                                                }}
                                            />
                                        ) : (
                                            <>
                                                <span
                                                    className="header-title-edit-affordance"
                                                    onClick={interactionDataOperations.handleStartEditTitle}
                                                    title="Edit Title"
                                                >
                                                    ✎
                                                </span>
                                                <div className="header-title">
                                                    {interactionData?.name || 'Untitled Session'}
                                                </div>
                                            </>
                                        )}
                                    </div>

                                    <div className="header-toolbar pp-toolbar" style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'flex-end', flex: '0 1 auto', minWidth: 0, overflow: 'visible' }}>
                                        {mp.multiplayerSync.isConnected && (
                                            <div className="peer-badge" title={`${peerCount} connected peer${peerCount !== 1 ? 's' : ''}`}>
                                                <span className="peer-badge-dot" />
                                                <span className="peer-badge-count">{peerCount}</span>
                                            </div>
                                        )}

                                        <button
                                            type="button"
                                            className={`view-mode-toggle header-icon-button ${isHistoryOpen ? 'active' : ''}`}
                                            onMouseDown={(e) => e.stopPropagation()}
                                            onTouchStart={(e) => e.stopPropagation()}
                                            onClick={toggleHistory}
                                            title="Chat History & Search"
                                        >
                                            <span>🔍</span>
                                            <span className="view-mode-label">History</span>
                                        </button>

                                        <ViewModeDropdown
                                            currentMode={viewMode}
                                            onSelectMode={handleChangeViewMode}
                                            isOpen={activeHeaderPanel === 'viewMode'}
                                            onToggle={toggleViewMode}
                                            onClose={closeHeaderPanel}
                                        />

                                        <button
                                            type="button"
                                            className="view-mode-toggle header-icon-button"
                                            onClick={modals.settings.onOpen}
                                            title="Settings"
                                        >
                                            <span>⚙️</span>
                                        </button>

                                        {isRunningInTauri && (
                                            <button
                                                type="button"
                                                className={`view-mode-toggle header-icon-button ${isOverlayOpen ? 'active' : ''}`}
                                                onClick={handleToggleOverlay}
                                                title={isOverlayOpen ? 'Close Companion Overlay' : 'Open Companion Overlay'}
                                            >
                                                <span>🪟</span>
                                            </button>
                                        )}

                                        <button
                                            type="button"
                                            className="view-mode-toggle header-icon-button"
                                            onClick={() => modals.extensionList.onOpen()}
                                            title="Extensions"
                                        >
                                            <span>🧩</span>
                                        </button>

                                        <ChatStatisticsBar
                                            numberOfMessages={interactionData?.numberOfMessages ?? safeMessages.length}
                                            maximumNumberOfTokens={maxContextLength}
                                            maximumNumberOfTokensUsedByTheParticipantWithHighestNumberOfTokens={maxParticipantTokens}
                                            maximumNumberOfContextTokens={maxContextTokens}
                                            budgetSpent={modelUsageData?.totalLanguageModelBudgetSpent}
                                            maximumBudget={activeLanguageModelStrategy?.maximumBudget}
                                            timeUntilReset={timeUntilReset}
                                            isOpen={activeHeaderPanel === 'stats'}
                                            onToggle={toggleStats}
                                            onClose={closeHeaderPanel}
                                        />
                                    </div>
                                </div>

                                <ChatHistoryPanel
                                    displayNameCache={displayNameCache}
                                    containerRef={chatHistoryRef}
                                    selectedCharacterId={currentCharacter?.id}
                                    isOpen={isHistoryOpen}
                                    onClose={closeHeaderPanel}
                                    onJumpToMessage={(msgId) => {
                                        suppressAutoScrollRef.current = true;
                                        setFocusedMessageId(msgId);
                                        suppressAutoScrollRef.current = false;
                                    }}
                                />
                            </div>
                        </header>

                        <ChatViewArea
                            viewMode={viewMode}
                            baseProps={baseViewProps}
                            safeMessages={committedMessages}
                            displayNameCache={displayNameCache}
                            isMultiplayerChat={isMultiplayerChat}
                        />

                        <ContextBar
                            viewMode={viewMode}
                            onOpenInteractionDataList={modals.interactionDataList.onOpen} onOpenCharacters={modals.characterList.onOpen}
                            onOpenContexts={modals.contextList.onOpen} onOpenLocations={modals.locationList.onOpen}
                            onOpenAudioTracks={modals.audioTrackList.onOpen} onOpenWorlds={modals.worldList.onOpen}
                            onOpenPromptBlocks={modals.promptBlockList.onOpen}
                            onOpenLanguageModels={modals.languageModelList.onOpen}
                            onOpenTextToSpeechModels={modals.textToSpeechModelList.onOpen}
                            onOpenSpeechToTextModels={modals.speechToTextModelList.onOpen}
                            onOpenImageGenerationModels={modals.imageGenerationModelList.onOpen}
                            onOpenVideoGenerationModels={modals.videoGenerationModelList.onOpen}
                            onOpenDecisionModels={modals.decisionModelList.onOpen}
                            onOpenTokenSamplers={modals.tokenSamplerList.onOpen} onOpenStopPatterns={modals.stopPatternList.onOpen}
                            onOpenRetrievalConfigurations={modals.retrievalConfigurationList.onOpen}
                            onOpenLanguageModelStrategies={modals.languageModelStrategyList.onOpen}
                            onOpenTextToSpeechModelStrategies={modals.textToSpeechModelStrategyList.onOpen}
                            onOpenSpeechToTextModelStrategies={modals.textToSpeechModelStrategyList.onOpen}
                            onOpenImageGenerationModelStrategies={modals.imageGenerationModelStrategyList.onOpen}
                            onOpenVideoGenerationModelStrategies={modals.videoGenerationModelStrategyList.onOpen}
                            onOpenDecisionModelStrategies={modals.decisionModelStrategyList.onOpen}
                            onOpenProfiles={modals.profileList.onOpen}
                        />

                        <ChatInput
                            viewMode={viewMode}
                            inputText={inputText} setInputText={setInputText}
                            pendingFiles={pendingFiles} setPendingFiles={setPendingFiles}
                            isRecording={isRecording} isListening={isListening} isMicLoading={isMicLoading} isTranscribing={isTranscribing}
                            isLoading={isLoading} isModelReady={isModelReady}
                            isModelLoading={isModelLoading} modelStatusMessage={modelStatusMessage}
                            hasSelectedSpeechToTextModel={Boolean(speechToTextModels.selectedSpeechToTextModelId || selectedSpeechToTextModelStrategyId)}
                            hasSelectedTextToSpeechModel={Boolean(textToSpeechModels.selectedTextToSpeechModelId || selectedTextToSpeechModelStrategyId)}
                            hasEnabledNarrationTextType={Boolean(interactionData?.profile?.narrateTexts && Object.values(interactionData.profile.narrateTexts).some(Boolean))}
                            localProtagonist={localProtagonist} activeLanguageModelStrategy={activeLanguageModelStrategy ?? undefined}
                            selectedLanguageModelId={languageModels.selectedLanguageModelId} interactionData={interactionData}
                            fileInputRef={fileInputRef} textareaRef={textareaRef} onFileSelected={handleFileSelected}
                            onInstantSendFiles={handleInstantSendFiles}
                            onToggleMicrophone={handleToggleMic}
                            onSend={() => handleSend(isVideoChatMode ? '' : undefined)}
                            onStopGeneration={stopGeneration}
                            onOpenLanguageModels={modals.languageModelList.onOpen}
                            onOpenSpeechToTextModels={modals.speechToTextModelList.onOpen}
                            onOpenTextToSpeechModels={modals.textToSpeechModelList.onOpen}
                            onOpenProfiles={modals.profileList.onOpen}
                        />
                    </>
                )}
            </div>

            <AppModals
                isMultiplayerClient={mp.isMultiplayerClient}
                modals={modals}
                entityModals={entityModals}
                onSwitchChat={interactionDataOperations.handleSwitchInteractionData} 
                onDeleteInteractionData={onDeleteInteractionDataForModals}
                onNewInteractionData={interactionDataOperations.handleNewInteractionData}
                onRenameInteractionData={handleRenameInteractionData}
                onDeleteCharacter={entityModals.getModalProperties('character').onDelete}
                onLoadFullCharacter={characters.loadFullCharacter} 
                onToggleParticipant={mpBroadcast.handleToggleParticipantAndBroadcast}
                onSetProtagonist={mpBroadcast.handleSetProtagonistAndBroadcast} 
                onSaveCharacter={characters.saveCharacter}
                onDeleteContext={entityModals.getModalProperties('context').onDelete} 
                onToggleContext={mpBroadcast.handleToggleContextAndBroadcast} 
                onSaveContext={contexts.saveContext}
                onDeleteLocation={entityModals.getModalProperties('location').onDelete} 
                onToggleLocation={mpBroadcast.handleToggleLocationAndBroadcast} 
                onSaveLocation={locations.saveLocation}
                onMoveProtagonist={handleMoveProtagonist}
                onDeleteAudioTrack={entityModals.getModalProperties('audioTrack').onDelete} 
                onToggleAudioTrack={mpBroadcast.handleToggleAudioTrackAndBroadcast} 
                onSaveAudioTrack={audioTracks.saveAudioTrack}
                onSaveWorld={worlds.saveWorld} 
                onToggleWorlds={handleLoadWorlds} 
                onDeleteWorld={entityModals.getModalProperties('world').onDelete}
                onDeleteModel={entityModals.getModalProperties('languageModel').onDelete} 
                onToggleModelLoad={languageModels.toggleLanguageModelLoad}
                onDeleteTextToSpeechModel={entityModals.getModalProperties('textToSpeechModel').onDelete}
                onToggleTextToSpeechModelLoad={textToSpeechModels.toggleTextToSpeechModelLoad}
                onDeleteSpeechToTextModel={entityModals.getModalProperties('speechToTextModel').onDelete}
                onToggleSpeechToTextModelLoad={speechToTextModels.toggleSpeechToTextModelLoad}
                onDeleteImageGenerationModel={entityModals.getModalProperties('imageGenerationModel').onDelete} 
                onToggleImageGenerationModelLoad={imageGenerationModels.toggleImageGenerationModelLoad}
                onDeleteVideoGenerationModel={entityModals.getModalProperties('videoGenerationModel').onDelete}
                onToggleVideoGenerationModelLoad={videoGenerationModels.toggleVideoGenerationModelLoad}
                onDeleteDecisionModel={entityModals.getModalProperties('decisionModel').onDelete}
                onToggleDecisionModelLoad={decisionModels.toggleDecisionModelLoad}
                onDeleteTokenSampler={entityModals.getModalProperties('tokenSampler').onDelete} 
                onDeletePromptBlock={entityModals.getModalProperties('promptBlock').onDelete}
                onDeleteStopPattern={entityModals.getModalProperties('stopPattern').onDelete} 
                onDeleteRetrievalConfiguration={entityModals.getModalProperties('retrievalConfiguration').onDelete}
                onDeleteLanguageModelStrategy={entityModals.getModalProperties('languageModelStrategy').onDelete}
                onDeleteTextToSpeechModelStrategy={entityModals.getModalProperties('textToSpeechModelStrategy').onDelete}
                onDeleteSpeechToTextModelStrategy={entityModals.getModalProperties('speechToTextModelStrategy').onDelete}
                onDeleteImageGenerationModelStrategy={entityModals.getModalProperties('imageGenerationModelStrategy').onDelete}
                onDeleteVideoGenerationModelStrategy={entityModals.getModalProperties('videoGenerationModelStrategy').onDelete}
                onDeleteDecisionModelStrategy={entityModals.getModalProperties('decisionModelStrategy').onDelete}
                onActivateLanguageModelStrategy={entityToggles.handleActivateLanguageModelStrategy}
                onActivateTextToSpeechModelStrategy={entityToggles.handleActivateTextToSpeechModelStrategy}
                onActivateSpeechToTextModelStrategy={entityToggles.handleActivateSpeechToTextModelStrategy}
                onActivateImageGenerationModelStrategy={entityToggles.handleActivateImageGenerationModelStrategy}
                onActivateVideoGenerationModelStrategy={entityToggles.handleActivateVideoGenerationModelStrategy}
                onActivateDecisionModelStrategy={entityToggles.handleActivateDecisionModelStrategy}
                onDeleteProfile={entityModals.getModalProperties('profile').onDelete}
                onActivateProfile={mpBroadcast.handleActivateProfileAndBroadcast} 
                onSaveProfile={profiles.saveProfile}
                onDeleteExtension={extensions.deleteExtension} 
                onToggleExtension={entityToggles.handleToggleExtension}
                onDeleteMemory={memories.deleteMemory} 
                onDeleteAccount={entityModals.getModalProperties('account').onDelete}
                onToggleAccount={(id: string) => {
                    const newId = mp.currentAccountId === id ? null : id;
                    storeSetCurrentAccountId(newId);
                    addToast(newId ? `Activated account "${accounts.accounts.find((a: Account) => a.id === newId)?.name || newId}"` : 'Deactivated account.', newId ? 'success' : 'info');
                }}
                onDeleteMultiplayerData={entityModals.getModalProperties('multiplayerData').onDelete}
                onJoinSession={mp.handleJoinSession}
                onUpdateInteractionData={(data: InteractionData) => { 
                    const assigned = assignInitialLocationsIfNeeded(data);
                    setInteractionData(assigned);
                    if (canBroadcastState) {
                        (mp.multiplayerSync as any).broadcastStateSync?.({
                            participants: assigned.participants,
                            contexts: assigned.contexts,
                            locations: assigned.locations,
                            audioTracks: assigned.audioTracks,
                            profile: assigned.profile,
                        });
                    }
                }}
                onForceFirstMessage={handleForceFirstMessage} 
                onSendCustomMessage={handleSendCustom}
                onInjectCustomMessage={handleInjectCustom} 
                onInjectFirstMessage={handleInjectFirst}
                onImportComplete={handleImportComplete} 
                ensureChatsLoaded={interactionDatas.load}
                pendingJoinRequests={mp.multiplayerSync.pendingJoinRequests}
                onAcceptJoinRequest={mp.multiplayerSync.acceptJoinRequest}
                onRejectJoinRequest={mp.multiplayerSync.rejectJoinRequest}
            />

            <ActionMenu
                actionMenuTarget={actionMenu.actionMenuTarget} interactionDataExists={!!interactionData}
                menuSearchQuery={actionMenu.menuSearchQuery} setMenuSearchQuery={actionMenu.setMenuSearchQuery}
                showActionFormat={actionMenu.showActionFormat} setShowActionFormat={actionMenu.setShowActionFormat}
                actionWrap={actionMenu.actionWrap} setActionWrap={actionMenu.setActionWrap}
                actionCase={actionMenu.actionCase} setActionCase={actionMenu.setActionCase}
                actionPunctuation={actionMenu.actionPunctuation} setActionPunctuation={actionMenu.setActionPunctuation}
                isAutoFormat={actionMenu.isAutoFormat} setIsAutoFormat={actionMenu.setIsAutoFormat}
                filteredActions={actionMenu.getFilteredActions()} isModelReady={isModelReady}
                allCharacters={characters.characters} localProtagonist={localProtagonist}
                onAddAction={actionMenu.handleAddAction} onDeleteAction={actionMenu.handleDeleteAction} onActionInterject={actionMenu.handleActionInterject}
            />
        </EntitiesProvider>
    );
}

export default App;