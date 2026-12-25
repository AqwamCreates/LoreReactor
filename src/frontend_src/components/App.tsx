// src/frontend_src/components/App.tsx

import type React from 'react';
import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { WebviewWindow } from '@tauri-apps/api/webviewWindow';
import { getCurrentWindow, availableMonitors } from '@tauri-apps/api/window';

import { useToast } from '../contexts/ToastContext';
import { EntitiesProvider } from '../contexts/EntitiesContext';
import {
    saveRawInteractionData,
    loadRawInteractionData,
    flushSaveQueue,
    getCharacterImageUrlWithFallback,
} from '../storages/serverStorage';
import { addMessageToInteractionData } from '../utilities/interactionDataLogic';
import { createMessage } from '../utilities/messageLogic';
import {
    assignInitialLocationsIfNeeded,
    getCurrentLocationId,
    getReachableLocationsByCharacter,
} from '../utilities/locationLogic';
import { isLocationLocked } from '../utilities/securityLogic';
import { assignInitialTransportsIfNeeded } from '../utilities/transportLogic';
import { useDisplayNameCache } from '../utilities/immersionLogic';
import { getCharacterStarterMessage } from '../utilities/characterLogic';
import { sentimentAnalysisEngine } from '../services/SentimentAnalysisEngine';
import { notSafeForWorkEngine, useNotSafeForWorkEnabled } from '../services/NotSafeForWorkEngine';
import { embeddingEngine } from '../services/EmbeddingEngine';
import { getLanguageModelEngine } from '../services/LanguageModelEngine';
import { getSpeechToTextModelEngine } from '../services/SpeechToTextModelEngine';
import { getSpeechToTextModelStrategyEngine } from '../services/SpeechToTextModelStrategyEngine';
import { buildModelLoadArguments, buildImageGenerationModelLoadArguments } from '../utilities/modelLoadArguments';
import { localURL } from '../../configurations';
import { cloudBackends } from '../dictionaries/languageModelInformation';
import { frontCameraEngine } from '../services/FrontCameraEngine';

import type {
    Character, Context, Location, AudioTrack, Transport, Event, World,
    InteractionData, RawInteractionData,
    LanguageModel,
    Account, MultiplayerData, ChatMessage, WhisperMessage,
    HistoryMessage, cloudBackend, TextMessage, viewMode, entityType, tool
} from '../types';

import { useChatStore } from '../hooks/useChatStore';
import { useGenerationStore } from '../hooks/useGenerationStore';
import { useUIStore } from '../hooks/useUIStore';
import { useEntitiesStore, type RunningModelStatusMap } from '../hooks/useEntitiesStore';

// ─── Manager Hooks (Ordered by entityType in types.ts) ───────────────
import { useCharacterManager } from '../hooks/useCharacterManager';
import { useContextManager } from '../hooks/useContextManager';
import { useLocationManager } from '../hooks/useLocationManager';
import { useAudioTrackManager } from '../hooks/useAudioTrackManager';
import { useTransportManager } from '../hooks/useTransportManager';
import { useEventManager } from '../hooks/useEventManager';
import { useWorldManager } from '../hooks/useWorldManager';
import { usePromptBlockManager } from '../hooks/usePromptBlockManager';
import { useInteractionDataManager } from '../hooks/useInteractionDataManager';
import { useLanguageModelManager } from '../hooks/useLanguageModelManager';
import { useTextToSpeechModelManager } from '../hooks/useTextToSpeechModelManager';
import { useSpeechToTextModelManager } from '../hooks/useSpeechToTextModelManager';
import { useImageGenerationModelManager } from '../hooks/useImageGenerationModelManager';
import { useVideoGenerationModelManager } from '../hooks/useVideoGenerationModelManager';
import { useDecisionModelManager } from '../hooks/useDecisionModelManager';
import { useTokenSamplerManager } from '../hooks/useTokenSamplerManager';
import { useStopPatternManager } from '../hooks/useStopPatternManager';
import { useSummarizerManager } from '../hooks/useSummarizerManager';
import { useRetrievalConfigurationManager } from '../hooks/useRetrievalConfigurationManager';
import { useApplicationProgrammingInterfaceKeyContainerManager } from '../hooks/useApplicationProgrammingInterfaceKeyContainerManager';
import { useLanguageModelStrategyManager } from '../hooks/useLanguageModelStrategyManager';
import { useTextToSpeechModelStrategyManager } from '../hooks/useTextToSpeechModelStrategyManager';
import { useSpeechToTextModelStrategyManager } from '../hooks/useSpeechToTextModelStrategyManager';
import { useImageGenerationModelStrategyManager } from '../hooks/useImageGenerationModelStrategyManager';
import { useVideoGenerationModelStrategyManager } from '../hooks/useVideoGenerationModelStrategyManager';
import { useDecisionModelStrategyManager } from '../hooks/useDecisionModelStrategyManager';
import { useProfileManager } from '../hooks/useProfileManager';
import { useAccountManager } from '../hooks/useAccountManager';
import { useMultiplayerDataManager } from '../hooks/useMultiplayerDataManager';
import { useEntityFolderManager } from '../hooks/useEntityFolderManager';
import { useExtensionManager } from '../hooks/useExtensionManager';
import { useMemoryManager } from '../hooks/useMemoryManager';
import { useActionManager } from '../hooks/useActionManager';
import { useToolPermissionManager } from '../hooks/useToolPermissionManager';
import { useActiveExtensions } from '../hooks/useActiveExtensions';
import { useEntityModals } from '../hooks/useEntityModals';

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
import { entityIcons } from '../dictionaries/icons';

import '../main.css';

// ─── Types & Helpers ─────────────────────────────────────────────────

interface LoadStep { id: string; label: string; icon: string; done: boolean; }

const TAKEOVER_TOOLS: ReadonlySet<tool> = new Set<tool>(['virtual_input', 'virtual_controller']);

const TAKEOVER_TOOL_ICONS: Partial<Record<tool, string>> = {
    virtual_input: '🖱️',
    virtual_controller: '🎮',
};

function isDirectPortraitUrl(value: string): boolean {
    return (
        value.startsWith('data:') ||
        value.startsWith('http://') ||
        value.startsWith('https://')
    );
}

function formatRemainingPermissionTime(expirationTimestamp: number | undefined, now: number): string {
    if (expirationTimestamp === undefined) return 'Forever';
    const remainingMs = Math.max(0, expirationTimestamp - now);
    const totalSeconds = Math.ceil(remainingMs / 1000);
    if (totalSeconds <= 0) return 'Expired';

    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    const parts: string[] = [];
    if (days > 0) parts.push(`${days} ${days === 1 ? 'day' : 'days'}`);
    if (hours > 0) parts.push(`${hours} ${hours === 1 ? 'hour' : 'hours'}`);
    if (minutes > 0 && days === 0) parts.push(`${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`);
    if (seconds > 0 && days === 0 && hours === 0) parts.push(`${seconds} ${seconds === 1 ? 'second' : 'seconds'}`);

    return `${parts.join(' ')} remaining`;
}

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

async function loadLocalModelEndpoint<T extends { id: string; name?: string; model?: string; apiKey?: string; backend?: string }>(options: {
    modelId: string;
    runningMap: RunningModelStatusMap;
    allModels: T[];
    endpoint: string;
    storeKey: string;
    activeModelIds?: string[];
    disallowedBackends?: string[];
    defaultBackend?: string;
    buildArgs: (target: T) => string[];
}): Promise<number | null> {
    const existing = options.runningMap[options.modelId];
    if (existing?.port) return existing.port;

    const target = options.allModels.find(m => m.id === options.modelId);
    if (!target || (target.apiKey && target.backend)) return null;
    if (options.disallowedBackends && target.backend && options.disallowedBackends.includes(target.backend)) return null;

    try {
        const args = options.buildArgs(target);
        const activeModelIds = options.activeModelIds || [target.id];
        const res = await fetch(`${localURL}/${options.endpoint}/load`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                id: target.id,
                modelPath: target.model || '',
                args,
                backend: target.backend || options.defaultBackend,
                activeModelIds,
            }),
        });
        if (!res.ok) return null;
        const data = await res.json();
        const port = data.port ?? null;
        if (port !== null) {
            useChatStore.setState((prev: any) => ({
                [options.storeKey]: {
                    ...(prev[options.storeKey] ?? {}),
                    [target.id]: { isRunning: true, port, status: 'ready', isIdle: true },
                },
            }));
        }
        return port;
    } catch (e) {
        console.warn(`Auto-load of model ${target.name} failed:`, e);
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

    useEffect(() => {
        return notSafeForWorkEngine.attachKeyboardShortcut((enabled) => {
            addToast(enabled ? 'NSFW Mode Enabled' : 'NSFW Mode Disabled', 'info');
        });
    }, [addToast]);

    // ─── Manager Hooks (Ordered by entityType in types.ts) ───────────
    const characters = useCharacterManager();
    const contexts = useContextManager();
    const locations = useLocationManager();
    const audioTracks = useAudioTrackManager();
    const transports = useTransportManager();
    const events = useEventManager();
    const worlds = useWorldManager();
    const promptBlocks = usePromptBlockManager();
    const interactionDatas = useInteractionDataManager();
    const languageModels = useLanguageModelManager();
    const textToSpeechModels = useTextToSpeechModelManager();
    const speechToTextModels = useSpeechToTextModelManager();
    const imageGenerationModels = useImageGenerationModelManager();
    const videoGenerationModels = useVideoGenerationModelManager();
    const decisionModels = useDecisionModelManager();
    const tokenSamplers = useTokenSamplerManager();
    const stopPatterns = useStopPatternManager();
    const summarizers = useSummarizerManager();
    const retrievalConfigurations = useRetrievalConfigurationManager();
    const applicationProgrammingInterfaceKeyContainers = useApplicationProgrammingInterfaceKeyContainerManager();
    const languageModelStrategies = useLanguageModelStrategyManager();
    const textToSpeechModelStrategies = useTextToSpeechModelStrategyManager();
    const speechToTextModelStrategies = useSpeechToTextModelStrategyManager();
    const imageGenerationModelStrategies = useImageGenerationModelStrategyManager();
    const videoGenerationModelStrategies = useVideoGenerationModelStrategyManager();
    const decisionModelStrategies = useDecisionModelStrategyManager();
    const profiles = useProfileManager();
    const accounts = useAccountManager();
    const multiplayerDatas = useMultiplayerDataManager();
    const entityFolders = useEntityFolderManager();
    const extensions = useExtensionManager();
    const memories = useMemoryManager();
    const actions = useActionManager(addToast);
    const toolPermissions = useToolPermissionManager();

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
        transport: { saveFunction: transports.saveTransport, deleteFunction: transports.deleteTransport, entityLabel: 'Transport' },
        event: { saveFunction: events.saveEvent, deleteFunction: events.deleteEvent, entityLabel: 'Event' },
        world: { saveFunction: worlds.saveWorld, deleteFunction: worlds.deleteWorld, entityLabel: 'World' },
        promptBlock: { saveFunction: promptBlocks.savePromptBlock, deleteFunction: promptBlocks.deletePromptBlock, entityLabel: 'Prompt Block' },
        interactionData: { saveFunction: interactionDatas.saveInteractionData, deleteFunction: interactionDatas.deleteInteractionData, entityLabel: 'Session' },
        languageModel: { saveFunction: languageModels.saveLanguageModel, deleteFunction: languageModels.deleteLanguageModel, entityLabel: 'Language Model' },
        textToSpeechModel: { saveFunction: textToSpeechModels.saveTextToSpeechModel, deleteFunction: textToSpeechModels.deleteTextToSpeechModel, entityLabel: 'Text to Speech Model' },
        speechToTextModel: { saveFunction: speechToTextModels.saveSpeechToTextModel, deleteFunction: speechToTextModels.deleteSpeechToTextModel, entityLabel: 'Speech to Text Model' },
        imageGenerationModel: { saveFunction: imageGenerationModels.saveImageGenerationModel, deleteFunction: imageGenerationModels.deleteImageGenerationModel, entityLabel: 'Image Generation Model' },
        videoGenerationModel: { saveFunction: videoGenerationModels.saveVideoGenerationModel, deleteFunction: videoGenerationModels.deleteVideoGenerationModel, entityLabel: 'Video Generation Model' },
        decisionModel: { saveFunction: decisionModels.saveDecisionModel, deleteFunction: decisionModels.deleteDecisionModel, entityLabel: 'Decision Model' },
        tokenSampler: { saveFunction: tokenSamplers.saveTokenSampler, deleteFunction: tokenSamplers.deleteTokenSampler, entityLabel: 'Token Sampler' },
        stopPattern: { saveFunction: stopPatterns.saveStopPattern, deleteFunction: stopPatterns.deleteStopPattern, entityLabel: 'Stop Pattern' },
        summarizer: { saveFunction: summarizers.saveSummarizer, deleteFunction: summarizers.deleteSummarizer, entityLabel: 'Summarizer' },
        retrievalConfiguration: { saveFunction: retrievalConfigurations.saveRetrievalConfiguration, deleteFunction: retrievalConfigurations.deleteRetrievalConfiguration, entityLabel: 'Retrieval Configuration' },
        applicationProgrammingInterfaceKeyContainer: {
            saveFunction: applicationProgrammingInterfaceKeyContainers.saveApplicationProgrammingInterfaceKeyContainer,
            deleteFunction: applicationProgrammingInterfaceKeyContainers.deleteApplicationProgrammingInterfaceKeyContainer,
            entityLabel: 'API Key Container',
        },
        languageModelStrategy: { saveFunction: languageModelStrategies.saveStrategy, deleteFunction: languageModelStrategies.deleteStrategy, entityLabel: 'Language Model Strategy' },
        textToSpeechModelStrategy: { saveFunction: textToSpeechModelStrategies.saveStrategy, deleteFunction: textToSpeechModelStrategies.deleteStrategy, entityLabel: 'Text to Speech Model Strategy' },
        speechToTextModelStrategy: { saveFunction: speechToTextModelStrategies.saveStrategy, deleteFunction: speechToTextModelStrategies.deleteStrategy, entityLabel: 'Speech to Text Model Strategy' },
        imageGenerationModelStrategy: { saveFunction: imageGenerationModelStrategies.saveStrategy, deleteFunction: imageGenerationModelStrategies.deleteStrategy, entityLabel: 'Image Generation Model Strategy' },
        videoGenerationModelStrategy: { saveFunction: videoGenerationModelStrategies.saveStrategy, deleteFunction: videoGenerationModelStrategies.deleteStrategy, entityLabel: 'Video Generation Model Strategy' },
        decisionModelStrategy: { saveFunction: decisionModelStrategies.saveStrategy, deleteFunction: decisionModelStrategies.deleteStrategy, entityLabel: 'Decision Model Strategy' },
        profile: { saveFunction: profiles.saveProfile, deleteFunction: profiles.deleteProfile, entityLabel: 'Profile' },
        account: { saveFunction: accounts.saveAccount, deleteFunction: accounts.deleteAccount, entityLabel: 'Account' },
        multiplayerData: { saveFunction: multiplayerDatas.saveMultiplayerData, deleteFunction: multiplayerDatas.deleteMultiplayerData, entityLabel: 'Multiplayer Data' },
        entityFolder: undefined,
    });

    // ─── Split Store Selectors & Actions ───────────────────────────
    const sessionLoaded = useChatStore((s: any) => s.sessionLoaded);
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
    const currentCharacterNotSafeForWorkAction = useGenerationStore((s: any) => s.currentCharacterNotSafeForWorkAction);
    const isNsfwEnabled = useNotSafeForWorkEnabled();
    const storeSetCurrentAccountId = useChatStore((s: any) => s.setCurrentAccountId);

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

    const getLatestToolPermissions = useCallback(() => {
        return toolPermissions.toolPermissionsRef.current;
    }, [toolPermissions.toolPermissionsRef]);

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
        getToolPermissions: getLatestToolPermissions,
    });

    const {
        interactionData, setInteractionData, setSelectedCharacter,
        isLoading, currentCharacterExpression,
        sendMessage, stopGeneration, resumeGeneration, regenerateFromMessage,
        messageEndRef, chatHistoryRef, scrollToBottom, startNewChat, sendActionAndGetResponse,
        activeLanguageModelStrategy,
        activeTextToSpeechModelStrategy,
        activeSpeechToTextModelStrategy,
        activeImageGenerationModelStrategy,
        activeVideoGenerationModelStrategy,
        activeDecisionModelStrategy,
        modelUsageData, playVoice,
        pendingToolPermissionRequest,
        resolvePendingToolPermission,
    } = session;

    // ─── Chat Restoration ────────────────────────────────────
    const { activeChatRestored } = useChatRestoration({
        sessionLoaded,
        charsLoading: characters.isLoading,
        chatsLoading: interactionDatas.isLoading,
        contextsLoading: contexts.isLoading,
        locationsLoading: locations.isLoading,
        profilesLoading: profiles.isLoading,
        loadFullCharacter: characters.loadFullCharacter,
        setInteractionData,
        setSelectedCharacter,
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
        currentCharacter,
        setInteractionData,
        setSelectedCharacter,
    });

    // ─── Session Persistence Effects (Unified Local Model Auto-Loaders) ───
    const loadLocalModelForStrategyEngine = useCallback((modelId: string) =>
        loadLocalModelEndpoint({
            modelId,
            runningMap: languageModels.runningLanguageModels,
            allModels: allLanguageModels,
            endpoint: 'language_models',
            storeKey: 'runningLanguageModels',
            activeModelIds: activeLanguageModelStrategy?.languageModelIds,
            buildArgs: (target) => buildModelLoadArguments(target),
        }), [allLanguageModels, languageModels.runningLanguageModels, activeLanguageModelStrategy]);

    const loadLocalModelForTextToSpeechStrategyEngine = useCallback((modelId: string) =>
        loadLocalModelEndpoint({
            modelId,
            runningMap: textToSpeechModels.runningTextToSpeechModels,
            allModels: allTextToSpeechModels,
            endpoint: 'text_to_speech_models',
            storeKey: 'runningTextToSpeechModels',
            activeModelIds: activeTextToSpeechModelStrategy?.textToSpeechModelIds,
            disallowedBackends: ['Transformers', 'Other'],
            buildArgs: (target) => target.backend === 'Llama.cpp' ? buildModelLoadArguments(target as any) : [],
        }), [allTextToSpeechModels, textToSpeechModels.runningTextToSpeechModels, activeTextToSpeechModelStrategy]);

    const loadLocalModelForSpeechToTextStrategyEngine = useCallback((modelId: string) =>
        loadLocalModelEndpoint({
            modelId,
            runningMap: speechToTextModels.runningSpeechToTextModels,
            allModels: allSpeechToTextModels,
            endpoint: 'speech_to_text_models',
            storeKey: 'runningSpeechToTextModels',
            activeModelIds: activeSpeechToTextModelStrategy?.speechToTextModelIds,
            disallowedBackends: ['Transformers', 'Other'],
            buildArgs: (target) => target.backend === 'Llama.cpp' ? buildModelLoadArguments(target as any) : [],
        }), [allSpeechToTextModels, speechToTextModels.runningSpeechToTextModels, activeSpeechToTextModelStrategy]);

    const loadLocalModelForImageStrategyEngine = useCallback((modelId: string) =>
        loadLocalModelEndpoint({
            modelId,
            runningMap: imageGenerationModels.runningImageGenerationModels,
            allModels: allImageGenerationModels,
            endpoint: 'image_generation_models',
            storeKey: 'runningImageGenerationModels',
            activeModelIds: activeImageGenerationModelStrategy?.imageGenerationModelIds,
            defaultBackend: 'stable-diffusion.cpp',
            buildArgs: (target) => buildImageGenerationModelLoadArguments(target),
        }), [allImageGenerationModels, imageGenerationModels.runningImageGenerationModels, activeImageGenerationModelStrategy]);

    const loadLocalModelForVideoStrategyEngine = useCallback((modelId: string) =>
        loadLocalModelEndpoint({
            modelId,
            runningMap: videoGenerationModels.runningVideoGenerationModels,
            allModels: allVideoGenerationModels,
            endpoint: 'video_generation_models',
            storeKey: 'runningVideoGenerationModels',
            activeModelIds: activeVideoGenerationModelStrategy?.videoGenerationModelIds,
            buildArgs: () => [],
        }), [allVideoGenerationModels, videoGenerationModels.runningVideoGenerationModels, activeVideoGenerationModelStrategy]);

    const loadLocalModelForDecisionStrategyEngine = useCallback((modelId: string) =>
        loadLocalModelEndpoint({
            modelId,
            runningMap: decisionModels.runningDecisionModels,
            allModels: allDecisionModels,
            endpoint: 'decision_models',
            storeKey: 'runningDecisionModels',
            activeModelIds: activeDecisionModelStrategy?.decisionModelIds,
            disallowedBackends: ['Other'],
            buildArgs: (target) => target.backend === 'Llama.cpp' ? buildModelLoadArguments(target as any) : [],
        }), [allDecisionModels, decisionModels.runningDecisionModels, activeDecisionModelStrategy]);

    useSessionEffects({
        isMultiplayerClient: mp.isMultiplayerClient,
        selectedLanguageModelId: languageModels.selectedLanguageModelId,
        setSelectedLanguageModelId: languageModels.setSelectedLanguageModelId,
        loadLocalModelForLanguageModelStrategyEngine: loadLocalModelForStrategyEngine,
        selectedTextToSpeechModelId: textToSpeechModels.selectedTextToSpeechModelId,
        setSelectedTextToSpeechModelId: textToSpeechModels.setSelectedTextToSpeechModelId,
        loadLocalModelForTextToSpeechModelStrategyEngine: loadLocalModelForTextToSpeechStrategyEngine,
        selectedSpeechToTextModelId: speechToTextModels.selectedSpeechToTextModelId,
        setSelectedSpeechToTextModelId: speechToTextModels.setSelectedSpeechToTextModelId,
        loadLocalModelForSpeechToTextModelStrategyEngine: loadLocalModelForSpeechToTextStrategyEngine,
        selectedImageGenerationModelId: imageGenerationModels.selectedImageGenerationModelId,
        setSelectedImageGenerationModelId: imageGenerationModels.setSelectedImageGenerationModelId,
        loadLocalModelForImageGenerationModelStrategyEngine: loadLocalModelForImageStrategyEngine,
        selectedVideoGenerationModelId: videoGenerationModels.selectedVideoGenerationModelId,
        setSelectedVideoGenerationModelId: videoGenerationModels.setSelectedVideoGenerationModelId,
        loadLocalModelForVideoGenerationModelStrategyEngine: loadLocalModelForVideoStrategyEngine,
        selectedDecisionModelId: decisionModels.selectedDecisionModelId,
        setSelectedDecisionModelId: decisionModels.setSelectedDecisionModelId,
        loadLocalModelForDecisionModelStrategyEngine: loadLocalModelForDecisionStrategyEngine,
        setSelectedCharacter,
    });

    // ─── Sentiment Engine ────────────────────────────────────
    useEffect(() => {
        const profile = interactionData?.profile;
        const enabled = profile?.enableCharacterExpression ?? false;
        const devicePref = profile?.sentimentalAnalysisDeviceType ?? 'auto';
        sentimentAnalysisEngine.setDevicePreference(devicePref);
        if (enabled) {
            sentimentAnalysisEngine.initialize();
        } else {
            sentimentAnalysisEngine.unload();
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

    // ─── Server Sync (Multi-Device State Updates — Ordered by entityType) ───
    useServerSync({
        refreshers: {
            characters: characters.refresh,
            contexts: contexts.refresh,
            locations: locations.refresh,
            audioTracks: audioTracks.refresh,
            transports: transports.refresh,
            events: events.refresh,
            worlds: worlds.refresh,
            promptBlocks: promptBlocks.refresh,
            chats: interactionDatas.refresh,
            models: languageModels.refresh,
            textToSpeechModels: textToSpeechModels.refresh,
            speechToTextModels: speechToTextModels.refresh,
            imageGenerationModels: imageGenerationModels.refresh,
            videoGenerationModels: videoGenerationModels.refresh,
            decisionModels: decisionModels.refresh,
            tokenSamplers: tokenSamplers.refresh,
            stopPatterns: stopPatterns.refresh,
            summarizers: summarizers.refresh,
            retrievalConfigurations: retrievalConfigurations.refresh,
            applicationProgrammingInterfaceKeyContainers: applicationProgrammingInterfaceKeyContainers.refresh,
            languageModelStrategies: languageModelStrategies.refresh,
            textToSpeechModelStrategies: textToSpeechModelStrategies.refresh,
            speechToTextModelStrategies: speechToTextModelStrategies.refresh,
            imageGenerationModelStrategies: imageGenerationModelStrategies.refresh,
            videoGenerationModelStrategies: videoGenerationModelStrategies.refresh,
            decisionModelStrategies: decisionModelStrategies.refresh,
            profiles: profiles.refresh,
            accounts: accounts.refresh,
            multiplayerData: multiplayerDatas.refresh,
            entityFolders: entityFolders.refresh,
            memories: memories.refresh,
            toolPermissions: toolPermissions.refresh,
        } as any,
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
        : (!languageModels.selectedLanguageModelId ? 'No model selected- open Language Models to load one.'
            : isModelLoading ? 'Model is warming up... please wait.' : '');

    // ─── Feature Hooks ───────────────────────────────────────────────
    const actionMenu = useActionMenu({
        actions,
        interactionData, currentCharacter, isLoading, isModelReady,
        stopGeneration, sendActionAndGetResponse, addToast,
    });

    const messageActions = useMessageActions({
        interactionData, isModelReady, isLoading,
        setInteractionData, regenerateFromMessage, addToast,
    });

    const interactionDataOperations = useInteractionDataOperations({
        interactionData, currentCharacter,
        setInteractionData, setSelectedCharacter,
        refreshChatList: interactionDatas.refresh, startNewChat,
        deleteChatFromList: interactionDatas.deleteInteractionData, addToast,
    });

    const entityToggles = useEntityToggles({
        interactionData,
        activeExtensionIds: activeExtensions.activeIds,
        setActiveExtensionIds: activeExtensions.setActiveIds,
        setSelectedLanguageModelId: languageModels.setSelectedLanguageModelId,
        unloadAllRunningLanguageModels: languageModels.unloadAllRunningLanguageModels,
        setSelectedTextToSpeechModelId: textToSpeechModels.setSelectedTextToSpeechModelId,
        unloadAllRunningTextToSpeechModels: textToSpeechModels.unloadAllRunningTextToSpeechModels,
        setSelectedSpeechToTextModelId: speechToTextModels.setSelectedSpeechToTextModelId,
        unloadAllRunningSpeechToTextModels: speechToTextModels.unloadAllRunningSpeechToTextModels,
        setSelectedImageGenerationModelId: imageGenerationModels.setSelectedImageGenerationModelId,
        unloadAllRunningImageGenerationModels: imageGenerationModels.unloadAllRunningImageGenerationModels,
        setSelectedVideoGenerationModelId: videoGenerationModels.setSelectedVideoGenerationModelId,
        unloadAllRunningVideoGenerationModels: videoGenerationModels.unloadAllRunningVideoGenerationModels,
        setSelectedDecisionModelId: decisionModels.setSelectedDecisionModelId,
        unloadAllRunningDecisionModels: decisionModels.unloadAllRunningDecisionModels,
        setInteractionData,
        setSelectedCharacter,
        loadFullCharacter: characters.loadFullCharacter,
        addToast,
    });

    const { modals, closeAll: closeAllModals } = useAppModals();

    // ─── Active Takeover Control Bar State (`virtual_input`, `virtual_controller`) ───
    const [permissionClockNow, setPermissionClockNow] = useState(() => Date.now());

    const hasTimedTakeoverPermissions = useMemo(() => {
        for (const charTools of Object.values(toolPermissions.toolPermissions || {})) {
            if (!charTools) continue;
            for (const [toolKey, info] of Object.entries(charTools)) {
                if (!TAKEOVER_TOOLS.has(toolKey as tool)) continue;
                if (info && !info.isBlacklisted && info.expirationTimestamp !== undefined) {
                    return true;
                }
            }
        }
        return false;
    }, [toolPermissions.toolPermissions]);

    useEffect(() => {
        if (!hasTimedTakeoverPermissions) return;
        setPermissionClockNow(Date.now());
        const interval = setInterval(() => {
            setPermissionClockNow(Date.now());
        }, 1000);
        return () => clearInterval(interval);
    }, [hasTimedTakeoverPermissions]);

    const activeControlEntries = useMemo(() => {
        if (!interactionData) return [];
        const entries: Array<{
            characterId: string;
            characterName: string;
            toolType: tool;
            expirationTimestamp?: number;
        }> = [];
        const participantIds = new Set((interactionData.participants || []).map(p => p.id));

        for (const [charId, charTools] of Object.entries(toolPermissions.toolPermissions || {})) {
            if (!charTools || !participantIds.has(charId)) continue;
            const charObj =
                interactionData.participants.find(p => p.id === charId) ||
                characters.characters.find(c => c.id === charId);
            const charName = charObj?.name || charId;

            for (const [toolKey, info] of Object.entries(charTools)) {
                const t = toolKey as tool;
                if (!TAKEOVER_TOOLS.has(t) || !info || info.isBlacklisted) continue;
                if (info.expirationTimestamp !== undefined && permissionClockNow > info.expirationTimestamp) {
                    continue;
                }
                entries.push({
                    characterId: charId,
                    characterName: charName,
                    toolType: t,
                    expirationTimestamp: info.expirationTimestamp,
                });
            }
        }
        return entries;
    }, [interactionData, toolPermissions.toolPermissions, characters.characters, permissionClockNow]);

    // ─── Single Source of Truth Sync into useEntitiesStore (Ordered by entityType) ───
    useEffect(() => {
        useEntitiesStore.getState().syncEntitiesStore({
            modals,
            closeAllModals,
            entityModals,
            allCharacters: characters.characters,
            allContexts: contexts.contexts,
            allLocations: locations.locations,
            allAudioTracks: audioTracks.audioTracks,
            allTransports: transports.transports,
            allEvents: events.events,
            allWorlds: worlds.worlds,
            allPromptBlocks: promptBlocks.promptBlocks,
            allRawInteractionDataShells: interactionDatas.allRawInteractionDataShells,
            allLanguageModels,
            allTextToSpeechModels,
            allSpeechToTextModels,
            allImageGenerationModels,
            allVideoGenerationModels,
            allDecisionModels,
            allTokenSamplers: tokenSamplers.tokenSamplers,
            allStopPatterns: stopPatterns.stopPatterns,
            allSummarizers: summarizers.summarizers,
            allRetrievalConfigurations: retrievalConfigurations.retrievalConfigurations,
            allApplicationProgrammingInterfaceKeyContainers: applicationProgrammingInterfaceKeyContainers.applicationProgrammingInterfaceKeyContainers,
            allLanguageModelStrategies: languageModelStrategies.strategies,
            allTextToSpeechModelStrategies: textToSpeechModelStrategies.strategies,
            allSpeechToTextModelStrategies: speechToTextModelStrategies.strategies,
            allImageGenerationModelStrategies: imageGenerationModelStrategies.strategies,
            allVideoGenerationModelStrategies: videoGenerationModelStrategies.strategies,
            allDecisionModelStrategies: decisionModelStrategies.strategies,
            allProfiles: profiles.profiles,
            allAccounts: accounts.accounts,
            allMultiplayerData: multiplayerDatas.multiplayerData,
            allEntityFolders: entityFolders.entityFolders,
            allExtensions: extensions.extensions,
            allMemories: memories.memories,
            allActions: actions.allActions,
            toolPermissions: toolPermissions.toolPermissions,
            saveToolPermission: toolPermissions.saveToolPermission,
            deleteToolPermission: toolPermissions.deleteToolPermission,
            deleteCharacterToolPermissions: toolPermissions.deleteCharacterToolPermissions,
            pendingToolPermissionRequest,
            resolvePendingToolPermission,
            runningLanguageModels: languageModels.runningLanguageModels,
            runningTextToSpeechModels: textToSpeechModels.runningTextToSpeechModels,
            runningSpeechToTextModels: speechToTextModels.runningSpeechToTextModels,
            runningImageGenerationModels: imageGenerationModels.runningImageGenerationModels,
            runningVideoGenerationModels: videoGenerationModels.runningVideoGenerationModels,
            runningDecisionModels: decisionModels.runningDecisionModels,
            saveEntity: (type: entityType, item: any) => entityModals.onSave(item, type),
            deleteEntity: (type: entityType, id: string, silent?: boolean) => entityModals.onDelete(id, type, silent),
            loadFullCharacter: characters.loadFullCharacter,
            onSaveEntityFolder: entityFolders.saveFolder,
            onDeleteEntityFolder: entityFolders.deleteFolder,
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
            toggleApplicationProgrammingInterfaceKeyContainer: applicationProgrammingInterfaceKeyContainers.toggleApplicationProgrammingInterfaceKeyContainer,
            activateLanguageModelStrategy: entityToggles.handleActivateLanguageModelStrategy,
            activateTextToSpeechModelStrategy: entityToggles.handleActivateTextToSpeechModelStrategy,
            activateSpeechToTextModelStrategy: entityToggles.handleActivateSpeechToTextModelStrategy,
            activateImageGenerationModelStrategy: entityToggles.handleActivateImageGenerationModelStrategy,
            activateVideoGenerationModelStrategy: entityToggles.handleActivateVideoGenerationModelStrategy,
            activateDecisionModelStrategy: entityToggles.handleActivateDecisionModelStrategy,
            addToast,
        } as any);
    }, [
        modals, closeAllModals, entityModals,
        characters.characters, characters.loadFullCharacter,
        contexts.contexts,
        locations.locations,
        audioTracks.audioTracks,
        transports.transports,
        events.events,
        worlds.worlds,
        promptBlocks.promptBlocks,
        interactionDatas.allRawInteractionDataShells,
        allLanguageModels,
        allTextToSpeechModels,
        allSpeechToTextModels,
        allImageGenerationModels,
        allVideoGenerationModels,
        allDecisionModels,
        tokenSamplers.tokenSamplers,
        stopPatterns.stopPatterns,
        summarizers.summarizers,
        retrievalConfigurations.retrievalConfigurations,
        applicationProgrammingInterfaceKeyContainers.applicationProgrammingInterfaceKeyContainers,
        applicationProgrammingInterfaceKeyContainers.toggleApplicationProgrammingInterfaceKeyContainer,
        languageModelStrategies.strategies,
        textToSpeechModelStrategies.strategies,
        speechToTextModelStrategies.strategies,
        imageGenerationModelStrategies.strategies,
        videoGenerationModelStrategies.strategies,
        decisionModelStrategies.strategies,
        profiles.profiles,
        accounts.accounts,
        multiplayerDatas.multiplayerData,
        entityFolders.entityFolders, entityFolders.saveFolder, entityFolders.deleteFolder,
        extensions.extensions, extensions.deleteExtension,
        memories.memories, memories.deleteMemory,
        actions.allActions,
        toolPermissions.toolPermissions,
        toolPermissions.saveToolPermission,
        toolPermissions.deleteToolPermission,
        toolPermissions.deleteCharacterToolPermissions,
        pendingToolPermissionRequest,
        resolvePendingToolPermission,
        languageModels.runningLanguageModels, languageModels.toggleLanguageModelLoad,
        textToSpeechModels.runningTextToSpeechModels, textToSpeechModels.toggleTextToSpeechModelLoad,
        speechToTextModels.runningSpeechToTextModels, speechToTextModels.toggleSpeechToTextModelLoad,
        imageGenerationModels.runningImageGenerationModels, imageGenerationModels.toggleImageGenerationModelLoad,
        videoGenerationModels.runningVideoGenerationModels, videoGenerationModels.toggleVideoGenerationModelLoad,
        decisionModels.runningDecisionModels, decisionModels.toggleDecisionModelLoad,
        entityToggles,
        addToast,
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
        handleToggleTransport: entityToggles.handleToggleTransport,
        handleToggleEvent: entityToggles.handleToggleEvent,
        handleActivateProfile: entityToggles.handleActivateProfile,
        isMultiplayerChat,
        canBroadcastState,
        multiplayerSync: mp.multiplayerSync,
        interactionData,
    });

    // ─── Local & Store UI State ──────────────────────────────────────
    const editingId = useUIStore(s => s.editingId);
    const editDraft = useUIStore(s => s.editDraft);
    const massDeleteId = useUIStore(s => s.massDeleteId);
    const isTopUiHidden = useUIStore(s => s.isTopUiHidden);
    const setIsTopUiHidden = useUIStore(s => s.setIsTopUiHidden);
    const isBottomUiHidden = useUIStore(s => s.isBottomUiHidden);
    const setIsBottomUiHidden = useUIStore(s => s.setIsBottomUiHidden);
    const isCutsceneActive = useUIStore(s => s.isCutsceneActive);
    const activeContextCategory = useUIStore(s => s.activeContextCategory);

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
    const [isInputFocused, setIsInputFocused] = useState(false);

    // ─── Option B: Independent Edge-Hover (Desktop), 3s Cursor/Stage Controls Idle & Touch-Wake (Mobile) ───
    const [isHeaderHovered, setIsHeaderHovered] = useState(false);
    const [isDockHovered, setIsDockHovered] = useState(false);
    const [isTouchAwake, setIsTouchAwake] = useState(false);
    const [isCursorIdle, setIsCursorIdle] = useState(false);
    const touchIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const cursorIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const manuallyStoppedAutoRef = useRef(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const editTextAreaRef = useRef<HTMLTextAreaElement>(null);
    const suppressAutoScrollRef = useRef(false);

    const activeViewDef = getViewModeDefinition(viewMode);

    const resetCursorIdleTimer = useCallback((pauseTimer = false) => {
        setIsCursorIdle(false);
        if (cursorIdleTimerRef.current) clearTimeout(cursorIdleTimerRef.current);
        if (!pauseTimer && activeViewDef.autoHideChromeOnIdle) {
            cursorIdleTimerRef.current = setTimeout(() => {
                setIsCursorIdle(true);
            }, 3000);
        }
    }, [activeViewDef.autoHideChromeOnIdle]);

    // Reset manual hide, cutscene, cursor & hover states when switching view modes
    useEffect(() => {
        setIsTopUiHidden(false);
        setIsBottomUiHidden(false);
        useUIStore.getState().setIsCutsceneActive(false);
        setIsHeaderHovered(false);
        setIsDockHovered(false);
        setIsTouchAwake(false);
        resetCursorIdleTimer();
    }, [viewMode, setIsTopUiHidden, setIsBottomUiHidden, resetCursorIdleTimer]);

    // Track input/textarea focus so mobile keyboards never trigger auto-hide
    useEffect(() => {
        const handleFocusIn = (e: FocusEvent) => {
            const target = e.target as HTMLElement | null;
            if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.isContentEditable)) {
                setIsInputFocused(true);
            }
        };
        const handleFocusOut = (e: FocusEvent) => {
            const target = e.target as HTMLElement | null;
            if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.isContentEditable)) {
                setIsInputFocused(false);
            }
        };
        window.addEventListener('focusin', handleFocusIn);
        window.addEventListener('focusout', handleFocusOut);
        return () => {
            window.removeEventListener('focusin', handleFocusIn);
            window.removeEventListener('focusout', handleFocusOut);
        };
    }, []);

    // ─── Option B: Safety Guards & Edge-Hover / Touch / 3s Cursor Handlers ───────
    const hasModelWarningBanner = !activeLanguageModelStrategy && !isModelReady;
    const hasVideoChatWarningBanner = viewMode === 'video chat' && (
        !Boolean(speechToTextModels.selectedSpeechToTextModelId || selectedSpeechToTextModelStrategyId) ||
        !Boolean(textToSpeechModels.selectedTextToSpeechModelId || selectedTextToSpeechModelStrategyId) ||
        !Boolean(interactionData?.profile?.narrateTexts && Object.values(interactionData.profile.narrateTexts).some(Boolean))
    );

    const isVideoChatMode = viewMode === 'video chat';
    const isCodeEditorMode = viewMode === 'code editor';

    // Independent safety locks for Top Header vs. Bottom Dock
    const shouldLockHeaderVisible = Boolean(
        isCodeEditorMode ||
        !activeViewDef.autoHideChromeOnIdle ||
        activeHeaderPanel !== null ||
        interactionDataOperations.isEditingTitle ||
        isTouchAwake
    );

    const shouldLockDockVisible = Boolean(
        isCodeEditorMode ||
        !activeViewDef.autoHideChromeOnIdle ||
        isInputFocused ||
        inputText.trim().length > 0 ||
        pendingFiles.length > 0 ||
        activeContextCategory !== null ||
        editingId !== null ||
        massDeleteId !== null ||
        actionMenu.actionMenuTarget !== null ||
        isRecording ||
        isTranscribing ||
        isMicLoading ||
        hasModelWarningBanner ||
        hasVideoChatWarningBanner ||
        activeControlEntries.length > 0 ||
        isTouchAwake
    );

    const handleContainerPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
        if (!activeViewDef.autoHideChromeOnIdle) return;
        // Ignore coarse touch pointers on move; touch uses handleContainerTouchStart
        if (e.pointerType === 'touch') return;

        const y = e.clientY;
        const vh = window.innerHeight;

        // Top trigger zone: 64px to reveal, 90px hysteresis once open so cursor doesn't slip off
        const headerThreshold = isHeaderHovered ? 90 : 64;
        const nextHeaderHovered = y <= headerThreshold;
        setIsHeaderHovered(nextHeaderHovered);

        // Bottom trigger zone: 110px to reveal, 165px hysteresis once open to cover ContextBar + ChatInput
        const dockThreshold = isDockHovered ? 165 : 110;
        const nextDockHovered = y >= vh - dockThreshold;
        setIsDockHovered(nextDockHovered);

        // Wake cursor & stage controls (nav arrows, branch pill, ▲ button) immediately on movement,
        // then fade them out after 3s (3000ms) of stillness in the stage area
        resetCursorIdleTimer(nextHeaderHovered || nextDockHovered);
    }, [activeViewDef.autoHideChromeOnIdle, isHeaderHovered, isDockHovered, resetCursorIdleTimer]);

    const handleContainerPointerLeave = useCallback(() => {
        setIsHeaderHovered(false);
        setIsDockHovered(false);
        setIsCursorIdle(false);
        if (cursorIdleTimerRef.current) clearTimeout(cursorIdleTimerRef.current);
    }, []);

    // Mobile fallback: any tap wakes stage controls (nav arrows, ▲ button) for 3s;
    // tapping near top/bottom edges also wakes Header/Bottom Dock for 3.5s
    const handleContainerTouchStart = useCallback((e: React.TouchEvent<HTMLDivElement>) => {
        if (!activeViewDef.autoHideChromeOnIdle) return;

        resetCursorIdleTimer(false);

        const touch = e.touches[0];
        if (!touch) return;
        const y = touch.clientY;
        const vh = window.innerHeight;

        // Wake Header/Dock on mobile if user taps top 80px or bottom 140px
        if (y <= 80 || y >= vh - 140) {
            setIsTouchAwake(true);
            if (touchIdleTimerRef.current) clearTimeout(touchIdleTimerRef.current);
            touchIdleTimerRef.current = setTimeout(() => {
                setIsTouchAwake(false);
            }, 3500);
        }
    }, [activeViewDef.autoHideChromeOnIdle, resetCursorIdleTimer]);

    useEffect(() => {
        return () => {
            if (touchIdleTimerRef.current) clearTimeout(touchIdleTimerRef.current);
            if (cursorIdleTimerRef.current) clearTimeout(cursorIdleTimerRef.current);
        };
    }, []);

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

    // ─── Load Steps (Ordered by entityType in types.ts) ──────────────
    const loadSteps = useMemo<LoadStep[]>(() => [
        { id: 'session', label: 'Session Data', icon: '⚙️', done: sessionLoaded },
        { id: 'actions', label: 'Actions', icon: '⚡', done: !actions.actionsLoading },
        { id: 'characters', label: 'Characters', icon: entityIcons.character, done: !characters.isLoading },
        { id: 'contexts', label: 'Contexts', icon: entityIcons.context, done: !contexts.isLoading },
        { id: 'locations', label: 'Locations', icon: entityIcons.location, done: !locations.isLoading },
        { id: 'audioTracks', label: 'Audio Tracks', icon: entityIcons.audioTrack, done: !audioTracks.isLoading },
        { id: 'transports', label: 'Transports', icon: entityIcons.transport, done: !transports.isLoading },
        { id: 'events', label: 'Events', icon: entityIcons.event, done: !events.isLoading },
        { id: 'worlds', label: 'Worlds', icon: entityIcons.world, done: !worlds.isLoading },
        { id: 'promptBlocks', label: 'Prompt Blocks', icon: entityIcons.promptBlock, done: !promptBlocks.isLoading },
        { id: 'chats', label: 'Chat Sessions', icon: entityIcons.interactionData, done: !interactionDatas.isLoading },
        { id: 'models', label: 'Language Models', icon: entityIcons.languageModel, done: !languageModels.isLoading },
        { id: 'textToSpeechModels', label: 'TTS Models', icon: entityIcons.textToSpeechModel, done: !textToSpeechModels.isLoading },
        { id: 'speechToTextModels', label: 'STT Models', icon: entityIcons.speechToTextModel, done: !speechToTextModels.isLoading },
        { id: 'imageGenerationModels', label: 'Image Models', icon: entityIcons.imageGenerationModel, done: !imageGenerationModels.isLoading },
        { id: 'videoGenerationModels', label: 'Video Models', icon: entityIcons.videoGenerationModel, done: !videoGenerationModels.isLoading },
        { id: 'decisionModels', label: 'Decision Models', icon: entityIcons.decisionModel, done: !decisionModels.isLoading },
        { id: 'tokenSamplers', label: 'Token Samplers', icon: entityIcons.tokenSampler, done: !tokenSamplers.isLoading },
        { id: 'stopPatterns', label: 'Stop Patterns', icon: entityIcons.stopPattern, done: !stopPatterns.isLoading },
        { id: 'summarizers', label: 'Summarizers', icon: entityIcons.summarizer, done: !summarizers.isLoading },
        { id: 'retrievalConfigurations', label: 'Retrieval Configurations', icon: entityIcons.retrievalConfiguration, done: !retrievalConfigurations.isLoading },
        { id: 'applicationProgrammingInterfaceKeyContainers', label: 'API Key Containers', icon: entityIcons.applicationProgrammingInterfaceKeyContainer, done: !applicationProgrammingInterfaceKeyContainers.isLoading },
        { id: 'languageModelStrategies', label: 'LM Strategies', icon: entityIcons.languageModelStrategy, done: !languageModelStrategies.isLoading },
        { id: 'textToSpeechModelStrategies', label: 'TTS Strategies', icon: entityIcons.textToSpeechModelStrategy, done: !textToSpeechModelStrategies.isLoading },
        { id: 'speechToTextModelStrategies', label: 'STT Strategies', icon: entityIcons.speechToTextModelStrategy, done: !speechToTextModelStrategies.isLoading },
        { id: 'imageGenerationModelStrategies', label: 'Image Strategies', icon: entityIcons.imageGenerationModelStrategy, done: !imageGenerationModelStrategies.isLoading },
        { id: 'videoGenerationModelStrategies', label: 'Video Strategies', icon: entityIcons.videoGenerationModelStrategy, done: !videoGenerationModelStrategies.isLoading },
        { id: 'decisionModelStrategies', label: 'Decision Strategies', icon: entityIcons.decisionModelStrategy, done: !decisionModelStrategies.isLoading },
        { id: 'profiles', label: 'Profiles', icon: entityIcons.profile, done: !profiles.isLoading },
        { id: 'accounts', label: 'Accounts', icon: entityIcons.account, done: !accounts.isLoading },
        { id: 'multiplayerData', label: 'Multiplayer Data', icon: entityIcons.multiplayerData, done: !multiplayerDatas.isLoading },
        { id: 'folders', label: 'Folders', icon: entityIcons.entityFolder, done: !entityFolders.isLoading },
        { id: 'toolPermissions', label: 'Tool Permissions', icon: '🛡️', done: !toolPermissions.isLoading },
    ], [
        sessionLoaded, actions.actionsLoading,
        characters, contexts, locations, audioTracks, transports, events, worlds,
        promptBlocks, interactionDatas,
        languageModels, textToSpeechModels, speechToTextModels, imageGenerationModels, videoGenerationModels, decisionModels,
        tokenSamplers, stopPatterns, summarizers, retrievalConfigurations, applicationProgrammingInterfaceKeyContainers,
        languageModelStrategies, textToSpeechModelStrategies, speechToTextModelStrategies, imageGenerationModelStrategies, videoGenerationModelStrategies, decisionModelStrategies,
        profiles, accounts, multiplayerDatas, entityFolders,
        toolPermissions.isLoading,
    ]);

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

    const handleInstantSendFiles = useCallback((files: File[]) => {
        if (!files.length) return;
        setFocusedMessageId(null);
        void sendMessage('', files);
        requestAnimationFrame(() => {
            scrollToBottom(true);
        });
    }, [sendMessage, scrollToBottom]);

    const handleSend = useCallback((overrideText?: string) => {
        const textToSend = overrideText !== undefined ? overrideText : inputText;
        const filesToSend = pendingFiles;

        if (!textToSend && !filesToSend.length) return;
        setFocusedMessageId(null);
        if (overrideText === undefined) {
            setInputText('');
            if (textareaRef.current) textareaRef.current.style.height = 'auto';
        }
        if (filesToSend.length > 0) {
            setPendingFiles([]);
        }
        void sendMessage(textToSend, filesToSend);
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                scrollToBottom(true);
            });
        });
    }, [inputText, pendingFiles, sendMessage, scrollToBottom]);

    const handleSendRef = useRef(handleSend);
    useEffect(() => {
        handleSendRef.current = handleSend;
    }, [handleSend]);

    const isSessionModalOpen = Boolean(
        modals.interactionDataList?.isOpen ||
        modals.alternateTimelines?.isOpen ||
        modals.superSearch?.isOpen ||
        pendingToolPermissionRequest
    );

    const narrationBehaviour = interactionData?.profile?.textGenerationBehaviourOnNarration ?? 'wait';

    // Keep hands-free VAD active in full-duplex barge-in mode during BOTH pre-text streaming (isLoading)
    // and active TTS playback (isNarrating) unless narration behaviour is 'continue'.
    useEffect(() => {
        const sttEngine = getSpeechToTextModelEngine();
        const isAiTurnActive = Boolean(isLoading || isNarrating);
        const allowBargeIn = isAiTurnActive && narrationBehaviour !== 'continue';
        sttEngine.setBargeInMode(allowBargeIn);
        sttEngine.setPaused(isSessionModalOpen || (isAiTurnActive && !allowBargeIn));
    }, [isLoading, isNarrating, isSessionModalOpen, narrationBehaviour]);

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

    // Bind F11 to toggle native fullscreen in Tauri (with browser fallback)
    useEffect(() => {
        const handleKeyDown = async (e: KeyboardEvent) => {
            if (e.key !== 'F11' || e.repeat) return;
            e.preventDefault();

            if (isRunningInTauri) {
                try {
                    const win = getCurrentWindow();
                    const isFull = await win.isFullscreen();
                    await win.setFullscreen(!isFull);
                } catch (err) {
                    console.warn('[App] Tauri F11 fullscreen toggle failed:', err);
                }
            } else {
                try {
                    if (!document.fullscreenElement) {
                        await document.documentElement.requestFullscreen();
                    } else {
                        await document.exitFullscreen();
                    }
                } catch {}
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isRunningInTauri]);

    useEffect(() => {
        if (!isRunningInTauri) return;
        WebviewWindow.getByLabel('companion-overlay').then((win) => {
            if (win) {
                win.isVisible().then((visible) => setIsOverlayOpen(visible)).catch(() => {});
            }
        }).catch(() => {});
    }, [isRunningInTauri]);

    const handleToggleOverlay = async () => {
        if (!isRunningInTauri) {
            addToast('Companion overlay is only available in the PC application version', 'info');
            return;
        }
        try {
            const win = await WebviewWindow.getByLabel('companion-overlay');
            if (!win) {
                setIsOverlayOpen(false);
                addToast('Overlay window was destroyed. Restart the app.', 'error');
                return;
            }
            if (await win.isVisible() && !(await win.isMinimized())) {
                await win.hide();
                setIsOverlayOpen(false);
                return;
            }
            await win.unminimize();
            await win.show();
            // Re-center if the drag header isn't on any monitor
            const pos = await win.outerPosition();
            const size = await win.outerSize();
            const x = pos.x + size.width / 2;
            const y = pos.y + 20;
            const reachable = (await availableMonitors()).some(m =>
                x >= m.position.x && x < m.position.x + m.size.width &&
                y >= m.position.y && y < m.position.y + m.size.height);
            if (!reachable) await win.center();
            await win.setFocus();
            setIsOverlayOpen(true);
        } catch (err) {
            console.warn('[App] Tauri overlay toggle failed:', err);
            addToast('Could not toggle the companion overlay.', 'error');
        }
    };

    const handleChangeViewMode = useCallback((newMode: viewMode) => {
        suppressAutoScrollRef.current = true;
        setViewMode(newMode);
        suppressAutoScrollRef.current = false;
    }, [setViewMode]);

    const handleImportComplete = useCallback(() => { getLanguageModelEngine().clearTokenCache(); interactionDatas.refresh(); }, [interactionDatas]);

    const handleForceFirstMessage = useCallback(async (char: Character) => {
        if (!interactionData || mp.isMultiplayerClient) return;
        const text = getCharacterStarterMessage(char);
        let notSafeForWorkAct: string | undefined = undefined;
        if (notSafeForWorkEngine.getIsEnabled() && text.trim()) {
            notSafeForWorkAct = (await notSafeForWorkEngine.analyze(text)) ?? undefined;
        }
        const latestData = useChatStore.getState().interactionData || interactionData;
        const msg = createMessage(char, {
            text: text,
            characterNotSafeForWorkAction: notSafeForWorkAct,
            interactionData: latestData,
        }) as ChatMessage;
        const updated = addMessageToInteractionData(latestData, msg);
        setInteractionData(updated);
        addToast(`Sent first message as ${char.name}`, 'success');
        if (isMultiplayerChat && mp.multiplayerSync.isConnected) {
            handleBroadcastMessage({ ...msg, doNotRespond: true });
        }
    }, [interactionData, mp.isMultiplayerClient, addToast, setInteractionData, isMultiplayerChat, mp.multiplayerSync.isConnected, handleBroadcastMessage]);

    const handleSendCustom = useCallback(async (char: Character, text: string) => {
        if (!interactionData || mp.isMultiplayerClient) return;
        let notSafeForWorkAct: string | undefined = undefined;
        if (notSafeForWorkEngine.getIsEnabled() && text.trim()) {
            const charLocId = getCurrentLocationId(interactionData, char) || 'global';
            const locMsgs = interactionData.interactionHistories[charLocId] || interactionData.interactionHistories['global'] || [];
            const recentCoLocatedText = locMsgs
                .filter((m): m is TextMessage => m.messageType === 'chat' || m.messageType === 'whisper')
                .slice(-2)
                .map(m => m.text)
                .filter(Boolean)
                .join('\n');
            notSafeForWorkAct = (await notSafeForWorkEngine.analyze(text, recentCoLocatedText || undefined)) ?? undefined;
        }
        const latestData = useChatStore.getState().interactionData || interactionData;
        const msg = createMessage(char, {
            text: text,
            characterNotSafeForWorkAction: notSafeForWorkAct,
            interactionData: latestData,
        }) as ChatMessage;
        const updated = addMessageToInteractionData(latestData, msg);
        setInteractionData(updated);
        addToast(`Sent message as ${char.name}`, 'success');
        if (isMultiplayerChat && mp.multiplayerSync.isConnected) {
            handleBroadcastMessage(msg);
        }
    }, [interactionData, mp.isMultiplayerClient, addToast, setInteractionData, isMultiplayerChat, mp.multiplayerSync.isConnected, handleBroadcastMessage]);

    const handleInjectCustom = useCallback(async (char: Character, text: string) => {
        if (!interactionData || mp.isMultiplayerClient) return;
        let notSafeForWorkAct: string | undefined = undefined;
        if (notSafeForWorkEngine.getIsEnabled() && text.trim()) {
            const charLocId = getCurrentLocationId(interactionData, char) || 'global';
            const locMsgs = interactionData.interactionHistories[charLocId] || interactionData.interactionHistories['global'] || [];
            const recentCoLocatedText = locMsgs
                .filter((m): m is TextMessage => m.messageType === 'chat' || m.messageType === 'whisper')
                .slice(-2)
                .map(m => m.text)
                .filter(Boolean)
                .join('\n');
            notSafeForWorkAct = (await notSafeForWorkEngine.analyze(text, recentCoLocatedText || undefined)) ?? undefined;
        }
        const latestData = useChatStore.getState().interactionData || interactionData;
        const msg = createMessage(char, {
            text: text,
            characterNotSafeForWorkAction: notSafeForWorkAct,
            interactionData: latestData,
        }) as ChatMessage;
        const updated = addMessageToInteractionData(latestData, msg);
        setInteractionData(updated);
        addToast(`Injected message as ${char.name}`, 'success');
        if (isMultiplayerChat && mp.multiplayerSync.isConnected) {
            handleBroadcastMessage({ ...msg, doNotRespond: true });
        }
    }, [interactionData, mp.isMultiplayerClient, addToast, setInteractionData, isMultiplayerChat, mp.multiplayerSync.isConnected, handleBroadcastMessage]);

    const handleInjectFirst = useCallback(async (char: Character) => {
        if (!interactionData || mp.isMultiplayerClient) return;
        const text = getCharacterStarterMessage(char);
        let notSafeForWorkAct: string | undefined = undefined;
        if (notSafeForWorkEngine.getIsEnabled() && text.trim()) {
            notSafeForWorkAct = (await notSafeForWorkEngine.analyze(text)) ?? undefined;
        }
        const latestData = useChatStore.getState().interactionData || interactionData;
        const msg = createMessage(char, {
            text: text,
            characterNotSafeForWorkAction: notSafeForWorkAct,
            interactionData: latestData,
        }) as ChatMessage;
        const updated = addMessageToInteractionData(latestData, msg);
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
        const prevWorldTransportIds = new Set(prevWorlds.flatMap(w => w.transportIds || []));
        const prevWorldEventIds = new Set(prevWorlds.flatMap(w => w.eventIds || []));

        const nextWorldIds = activeWorlds.map(w => w.id);
        const nextWorldCharIds = new Set(activeWorlds.flatMap(w => w.characterIds || []));
        const nextWorldCtxIds = new Set(activeWorlds.flatMap(w => w.contextIds || []));
        const nextWorldLocIds = new Set(activeWorlds.flatMap(w => w.locationIds || []));
        const nextWorldAudioIds = new Set(activeWorlds.flatMap(w => w.audioTrackIds || []));
        const nextWorldTransportIds = new Set(activeWorlds.flatMap(w => w.transportIds || []));
        const nextWorldEventIds = new Set(activeWorlds.flatMap(w => w.eventIds || []));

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

        const retainedTransports = (interactionData.transports || []).filter(t => {
            if (prevWorldTransportIds.has(t.id)) return nextWorldTransportIds.has(t.id);
            return true;
        });
        const existingTransportIds = new Set(retainedTransports.map(t => t.id));
        const newTransportsToAdd = Array.from(nextWorldTransportIds)
            .filter(id => !existingTransportIds.has(id))
            .map(id => transports.transports.find(t => t.id === id))
            .filter((t): t is Transport => !!t);
        const mergedTransports = [...retainedTransports, ...newTransportsToAdd];

        const retainedEvents = (interactionData.events || []).filter(e => {
            if (prevWorldEventIds.has(e.id)) return nextWorldEventIds.has(e.id);
            return true;
        });
        const existingEventIds = new Set(retainedEvents.map(e => e.id));
        const newEventsToAdd = Array.from(nextWorldEventIds)
            .filter(id => !existingEventIds.has(id))
            .map(id => events.events.find(e => e.id === id))
            .filter((e): e is Event => !!e);
        const mergedEvents = [...retainedEvents, ...newEventsToAdd];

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
            transports: mergedTransports,
            events: mergedEvents,
            profile: mergedProfile,
            worldIds: nextWorldIds,
            lastUpdatedTimestamp: Date.now(),
        };

        updated = assignInitialLocationsIfNeeded(updated);
        updated = assignInitialTransportsIfNeeded(updated);
        setInteractionData(updated);

        if (canBroadcastState) {
            (mp.multiplayerSync as any).broadcastStateSync?.({
                participants: updated.participants,
                contexts: updated.contexts,
                locations: updated.locations,
                audioTracks: updated.audioTracks,
                transports: updated.transports,
                events: updated.events,
                profile: updated.profile,
            });
        }
    }, [
        interactionData, worlds.worlds, characters.characters, characters.loadFullCharacter, contexts.contexts,
        locations.locations, audioTracks.audioTracks, transports.transports, events.events, profiles.profiles,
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
            if (isLocationLocked(interactionData, location.id)) {
                addToast(`Location "${location.name}" is locked.`, 'error');
            } else {
                addToast(`Location "${location.name}" is not adjacent to current location.`, 'error');
            }
            return;
        }
        modals.locationList.onClose();
        await sendMessage(`/move location_id="${location.id}"`);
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
        onStopGeneration: stopGeneration,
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
        pendingFiles,
        setPendingFiles,
    };

    const isTopManualHidden = activeViewDef.supportsManualChromeHide && isTopUiHidden;
    const isBottomManualHidden = activeViewDef.supportsManualChromeHide && isBottomUiHidden;

    const isHeaderAutoHidden = activeViewDef.autoHideChromeOnIdle && !shouldLockHeaderVisible && !isHeaderHovered;
    const isDockAutoHidden = activeViewDef.autoHideChromeOnIdle && !shouldLockDockVisible && !isDockHovered;
    const isCursorAutoHidden = activeViewDef.autoHideChromeOnIdle && isCursorIdle && isHeaderAutoHidden && isDockAutoHidden;

    const containerClass = [
        'chat-container',
        activeViewDef.containerClass,
        viewAssets.locationBackgroundUrl ? 'has-location-bg' : '',
        isTopManualHidden ? 'ui-top-manual-hidden' : '',
        isBottomManualHidden ? 'ui-bottom-manual-hidden' : '',
        isHeaderAutoHidden ? 'ui-header-auto-hidden' : '',
        isDockAutoHidden ? 'ui-dock-auto-hidden' : '',
        isCutsceneActive ? 'ui-cutscene-active' : '',
        isCursorAutoHidden ? 'ui-cursor-hidden' : '',
    ].filter(Boolean).join(' ');

    // ─── Companion State Snapshot (Ordered by entityType in types.ts) ───
    const [companionFallbackUrls, setCompanionFallbackUrls] = useState<Map<string, string | null>>(
        () => new Map(),
    );
    const inFlightCompanionLookupsRef = useRef<Map<string, Promise<string | null>>>(new Map());

    useEffect(() => {
        setCompanionFallbackUrls(new Map());
        inFlightCompanionLookupsRef.current.clear();
    }, [interactionData?.id]);

    const companionPortraitState = useMemo(() => {
        const protagonistId = localProtagonist?.id ?? interactionData?.protagonistIds?.[0];
        const companionChar =
            interactionData?.participants?.find((p: Character) => p.id !== protagonistId) ||
            interactionData?.participants?.find((p: Character) => p.id !== currentCharacter?.id) ||
            null;

        let activeChar = companionChar;
        let activeAppearanceChar: Character | null = null;
        let isUser = false;
        let activeMsgId: string | null = null;
        let activeMsgExpression: string | undefined = undefined;
        let activeMsgNsfwAction: string | undefined = undefined;

        if (isLoading && session.streamingCharacter) {
            activeChar = session.streamingCharacter;
            isUser = false;
        } else if (viewAssets.chatMessages && viewAssets.chatMessages.length > 0) {
            for (let i = viewAssets.chatMessages.length - 1; i >= 0; i--) {
                const msg = viewAssets.chatMessages[i];
                if (msg.messageType === 'chat' || msg.messageType === 'whisper') {
                    activeChar = msg.character;
                    activeAppearanceChar = msg.characterAppearance ?? null;
                    isUser = protagonistId ? msg.character.id === protagonistId : false;
                    activeMsgId = msg.id;
                    activeMsgExpression = msg.characterExpression;
                    activeMsgNsfwAction = msg.characterNotSafeForWorkAction;
                    break;
                }
            }
        }

        const isStreamingCompanion = Boolean(
            isLoading &&
            session.streamingCharacter &&
            session.streamingCharacter.id !== protagonistId,
        );

        const avatarChar = isStreamingCompanion
            ? session.streamingCharacter
            : !isUser && activeChar && activeChar.id !== protagonistId
              ? activeChar
              : companionChar;

        const appearanceChar =
            !isStreamingCompanion && activeAppearanceChar && avatarChar?.id === activeChar?.id
                ? activeAppearanceChar
                : avatarChar;

        let avatarUrl: string | null = null;
        let pendingLookup: { lookupKey: string; characterId: string; candidates: string[] } | null = null;

        if (avatarChar && avatarChar.id !== protagonistId && appearanceChar) {
            const cache = viewAssets.portraitUrlCache;
            const fromMsgCache = activeMsgId && !isUser ? cache.get(activeMsgId) ?? null : null;
            const fromCharCache = cache.get(`${avatarChar.id}`) ?? null;

            if (fromMsgCache) {
                avatarUrl = fromMsgCache;
            } else if (fromCharCache) {
                avatarUrl = fromCharCache;
            } else {
                const notSafeForWorkAct = isNsfwEnabled
                    ? avatarChar.id === session.streamingCharacter?.id
                        ? currentCharacterNotSafeForWorkAction
                        : activeMsgNsfwAction ?? null
                    : null;
                const expr =
                    (avatarChar.id === session.streamingCharacter?.id
                        ? currentCharacterExpression
                        : activeMsgExpression) || 'neutral';

                const images = appearanceChar.images;
                const candidates: string[] = [];
                const pushCandidate = (val?: string) => {
                    if (val && !candidates.includes(val)) candidates.push(val);
                };

                if (notSafeForWorkAct) {
                    pushCandidate(images?.[notSafeForWorkAct]);
                }
                pushCandidate(images?.[expr]);
                pushCandidate(images?.neutral);
                if (images) {
                    pushCandidate(Object.values(images)[0]);
                }
                pushCandidate(expr);
                pushCandidate('neutral');

                const directCandidate = candidates.find(isDirectPortraitUrl);
                if (directCandidate) {
                    avatarUrl = directCandidate;
                } else {
                    const lookupKey = `${appearanceChar.id}\u0000${appearanceChar.lastUpdatedTimestamp ?? 0}\u0000${candidates.join('\u0000')}`;
                    if (companionFallbackUrls.has(lookupKey)) {
                        avatarUrl = companionFallbackUrls.get(lookupKey) ?? null;
                    } else if (candidates.length > 0) {
                        pendingLookup = {
                            lookupKey,
                            characterId: appearanceChar.id,
                            candidates,
                        };
                    }
                }
            }
        }

        return {
            avatarUrl,
            charName: activeChar?.name || companionChar?.name || 'Companion',
            isUser,
            activeMsgId,
            pendingLookup,
        };
    }, [
        localProtagonist,
        interactionData,
        currentCharacter,
        isLoading,
        session.streamingCharacter,
        viewAssets.chatMessages,
        viewAssets.portraitUrlCache,
        isNsfwEnabled,
        currentCharacterNotSafeForWorkAction,
        currentCharacterExpression,
        companionFallbackUrls,
    ]);

    useEffect(() => {
        const pending = companionPortraitState.pendingLookup;
        if (!pending || companionFallbackUrls.has(pending.lookupKey)) return;

        let cancelled = false;
        let promise = inFlightCompanionLookupsRef.current.get(pending.lookupKey);

        if (!promise) {
            promise = (async () => {
                for (const candidate of pending.candidates) {
                    if (isDirectPortraitUrl(candidate)) return candidate;
                    try {
                        const resolved = await getCharacterImageUrlWithFallback(
                            pending.characterId,
                            candidate,
                        );
                        if (resolved) return resolved;
                    } catch {
                        // Try next candidate
                    }
                }
                return null;
            })().finally(() => {
                inFlightCompanionLookupsRef.current.delete(pending.lookupKey);
            });
            inFlightCompanionLookupsRef.current.set(pending.lookupKey, promise);
        }

        void promise.then((resolvedUrl) => {
            if (cancelled) return;
            setCompanionFallbackUrls((prev) => {
                if (prev.has(pending.lookupKey) && prev.get(pending.lookupKey) === resolvedUrl) {
                    return prev;
                }
                const next = new Map(prev);
                next.set(pending.lookupKey, resolvedUrl);
                return next;
            });
        });

        return () => {
            cancelled = true;
        };
    }, [companionPortraitState.pendingLookup, companionFallbackUrls]);

    const getCompanionStateSnapshot = useCallback(() => {
        const { avatarUrl, charName, isUser, activeMsgId } = companionPortraitState;
        const entitiesSnapshot = useEntitiesStore.getState();

        return {
            avatarUrl,
            charName,
            isUser,
            isLoading,
            streamingText: streamingText || '',
            streamingCharacter: session.streamingCharacter || null,
            locationBackgroundUrl: avatarUrl ? viewAssets.locationBackgroundUrl : null,
            allActions: entitiesSnapshot.allActions || {},
            allCharacters: entitiesSnapshot.allCharacters,
            allContexts: entitiesSnapshot.allContexts,
            allLocations: entitiesSnapshot.allLocations,
            allAudioTracks: entitiesSnapshot.allAudioTracks,
            allTransports: entitiesSnapshot.allTransports,
            allEvents: entitiesSnapshot.allEvents,
            allWorlds: entitiesSnapshot.allWorlds,
            allPromptBlocks: entitiesSnapshot.allPromptBlocks,
            interactionData,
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
            allTokenSamplers: entitiesSnapshot.allTokenSamplers,
            allStopPatterns: entitiesSnapshot.allStopPatterns,
            allSummarizers: entitiesSnapshot.allSummarizers,
            allRetrievalConfigurations: entitiesSnapshot.allRetrievalConfigurations,
            allApplicationProgrammingInterfaceKeyContainers: entitiesSnapshot.allApplicationProgrammingInterfaceKeyContainers,
            selectedApplicationProgrammingInterfaceKeyContainerId: applicationProgrammingInterfaceKeyContainers.selectedApplicationProgrammingInterfaceKeyContainerId,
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
            allAccounts: entitiesSnapshot.allAccounts,
            allMultiplayerData: entitiesSnapshot.allMultiplayerData,
            localProtagonist,
            allMemories: entitiesSnapshot.allMemories,
            lastMessageId: activeMsgId,
        };
    }, [
        companionPortraitState,
        isLoading,
        streamingText,
        session.streamingCharacter,
        viewAssets.locationBackgroundUrl,
        interactionData,
        localProtagonist,
        languageModels.selectedLanguageModelId,
        textToSpeechModels.selectedTextToSpeechModelId,
        speechToTextModels.selectedSpeechToTextModelId,
        imageGenerationModels.selectedImageGenerationModelId,
        videoGenerationModels.selectedVideoGenerationModelId,
        decisionModels.selectedDecisionModelId,
        applicationProgrammingInterfaceKeyContainers.selectedApplicationProgrammingInterfaceKeyContainerId,
        selectedLanguageModelStrategyId,
        selectedTextToSpeechModelStrategyId,
        selectedSpeechToTextModelStrategyId,
        selectedImageGenerationModelStrategyId,
        selectedVideoGenerationModelStrategyId,
        selectedDecisionModelStrategyId,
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

        const modelSelectHandlers: Record<string, {
            setModelId: (id: string | null) => void;
            toggleLoad: (id: string) => void;
            deactivateStrategy: (id: string | null) => void;
        }> = {
            SELECT_MODEL: { setModelId: setGlobalModelId, toggleLoad: toggleLanguageModelLoad, deactivateStrategy: handleActivateLanguageModelStrategy },
            SELECT_TEXT_TO_SPEECH_MODEL: { setModelId: setGlobalTextToSpeechModelId, toggleLoad: toggleTextToSpeechModelLoad, deactivateStrategy: handleActivateTextToSpeechModelStrategy },
            SELECT_SPEECH_TO_TEXT_MODEL: { setModelId: setGlobalSpeechToTextModelId, toggleLoad: toggleSpeechToTextModelLoad, deactivateStrategy: handleActivateSpeechToTextModelStrategy },
            SELECT_IMAGE_GENERATION_MODEL: { setModelId: setGlobalImageModelId, toggleLoad: toggleImageGenerationModelLoad, deactivateStrategy: handleActivateImageGenerationModelStrategy },
            SELECT_VIDEO_GENERATION_MODEL: { setModelId: setGlobalVideoModelId, toggleLoad: toggleVideoGenerationModelLoad, deactivateStrategy: handleActivateVideoGenerationModelStrategy },
            SELECT_DECISION_MODEL: { setModelId: setGlobalDecisionModelId, toggleLoad: toggleDecisionModelLoad, deactivateStrategy: handleActivateDecisionModelStrategy },
        };

        const strategySelectHandlers: Record<string, {
            activateStrategy: (id: string | null) => void;
            clearModelId: (id: string | null) => void;
        }> = {
            SELECT_LANGUAGE_MODEL_STRATEGY: { activateStrategy: handleActivateLanguageModelStrategy, clearModelId: setGlobalModelId },
            SELECT_TEXT_TO_SPEECH_MODEL_STRATEGY: { activateStrategy: handleActivateTextToSpeechModelStrategy, clearModelId: setGlobalTextToSpeechModelId },
            SELECT_SPEECH_TO_TEXT_MODEL_STRATEGY: { activateStrategy: handleActivateSpeechToTextModelStrategy, clearModelId: setGlobalSpeechToTextModelId },
            SELECT_IMAGE_GENERATION_MODEL_STRATEGY: { activateStrategy: handleActivateImageGenerationModelStrategy, clearModelId: setGlobalImageModelId },
            SELECT_VIDEO_GENERATION_MODEL_STRATEGY: { activateStrategy: handleActivateVideoGenerationModelStrategy, clearModelId: setGlobalVideoModelId },
            SELECT_DECISION_MODEL_STRATEGY: { activateStrategy: handleActivateDecisionModelStrategy, clearModelId: setGlobalDecisionModelId },
        };

        const handleChannelMessage = (e: MessageEvent) => {
            const msgType = e.data?.type as string | undefined;
            if (!msgType) return;

            if (msgType === 'REQUEST_STATE') {
                channel.postMessage({
                    type: 'STATE_UPDATE',
                    data: getCompanionStateSnapshotRef.current(),
                });
            } else if (msgType === 'OVERLAY_CLOSED') {
                setIsOverlayOpen(false);
            } else if (msgType === 'OVERLAY_OPENED') {
                setIsOverlayOpen(true);
            } else if (msgType === 'SEND_MESSAGE' && e.data?.text !== undefined) {
                const convertedFiles = Array.isArray(e.data.files)
                    ? e.data.files.map(dataUrlPayloadToFile).filter((f: File | null): f is File => f !== null)
                    : [];
                void sendMessage(e.data.text, convertedFiles);
            } else if (msgType === 'INTERJECT_ACTION' && e.data?.label) {
                const protagonistId = localProtagonist?.id ?? interactionData?.protagonistIds?.[0];
                const companionChar = interactionData?.participants?.find((p: Character) => p.id !== protagonistId)
                    || interactionData?.participants?.find((p: Character) => p.id !== currentCharacter?.id)
                    || null;
                if (companionChar && localProtagonist) {
                    actionMenu.handleActionInterject(e.data.label, companionChar, localProtagonist);
                }
            } else if (msgType === 'ADD_ACTION' && e.data?.label) {
                actions.handleAddAction(e.data.label);
            } else if (msgType === 'DELETE_ACTION' && e.data?.label) {
                actions.handleDeleteAction(e.data.label);
            } else if (modelSelectHandlers[msgType] && e.data?.modelId !== undefined) {
                const targetModelId = e.data.modelId || null;
                const handler = modelSelectHandlers[msgType];
                handler.setModelId(targetModelId);
                if (targetModelId) {
                    handler.toggleLoad(targetModelId);
                    handler.deactivateStrategy(null);
                }
            } else if (strategySelectHandlers[msgType] && e.data?.strategyId !== undefined) {
                const targetStrategyId = e.data.strategyId || null;
                const handler = strategySelectHandlers[msgType];
                handler.activateStrategy(targetStrategyId);
                if (targetStrategyId) {
                    handler.clearModelId(null);
                }
            } else if (msgType === 'UPDATE_PROFILE' && e.data?.profile) {
                saveProfile(e.data.profile).then(() => {
                    if (interactionData?.profile?.id === e.data.profile.id && interactionData) {
                        const updatedData = { ...interactionData, profile: e.data.profile, lastUpdatedTimestamp: Date.now() };
                        setInteractionData(updatedData);
                    }
                    addToast('Profile updated from overlay.', 'success');
                }).catch(() => {
                    addToast('Failed to update profile from overlay.', 'error');
                });
            } else if (msgType === 'ACTIVATE_PROFILE' && e.data?.profileId) {
                const targetProfile = profiles.profiles.find(p => p.id === e.data.profileId);
                if (targetProfile && interactionData) {
                    const updatedData = { ...interactionData, profile: targetProfile, lastUpdatedTimestamp: Date.now() };
                    setInteractionData(updatedData);
                    addToast(`Activated profile "${targetProfile.name}"`, 'success');
                }
            } else if (msgType === 'RESUME_GENERATION' && e.data?.messageId) {
                resumeGeneration(e.data.messageId);
            } else if (msgType === 'RESTART_GENERATION' && e.data?.messageId) {
                regenerateFromMessage(e.data.messageId, interactionData?.protagonistIds || []);
            } else if (msgType === 'STOP_GENERATION') {
                stopGeneration();
            } else if (msgType === 'SAVE_EDIT' && e.data?.messageId && e.data?.text !== undefined) {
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

    return (
        <EntitiesProvider>
            {isInitializing && <LoadingScreen steps={loadSteps} isFadeOut={isFadeOut} />}

            <div
                className={containerClass}
                style={
                    viewAssets.locationBackgroundUrl && !activeViewDef.managesOwnBackground
                        ? ({ '--location-bg': `url(${viewAssets.locationBackgroundUrl})` } as React.CSSProperties)
                        : undefined
                }
                onPointerMove={handleContainerPointerMove}
                onPointerLeave={handleContainerPointerLeave}
                onTouchStart={handleContainerTouchStart}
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
                                            onClick={modals.settings.onOpen}
                                            title="Settings"
                                        >
                                            <span>⚙️</span>
                                        </button>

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

                        {isBottomManualHidden && (
                            <button
                                type="button"
                                className="visual-novel-show-dialogue-btn"
                                onClick={() => setIsBottomUiHidden(false)}
                                title="Show dialogue box"
                            >
                                ▲
                            </button>
                        )}

                        {activeControlEntries.length > 0 && (
                            <div className="editor-section tool-permission-takeover-bar">
                                {activeControlEntries.map((entry) => (
                                    <div
                                        key={`${entry.characterId}:${entry.toolType}`}
                                        className="tool-permission-takeover-entry"
                                    >
                                        <span className="tool-permission-takeover-label">
                                            <span>{TAKEOVER_TOOL_ICONS[entry.toolType] || '🛡️'}</span>
                                            <strong>{entry.characterName}</strong>
                                            <span>is controlling</span>
                                            <code className="entity-code">{entry.toolType}</code>
                                            <span className="tool-permission-takeover-remaining">
                                                ({formatRemainingPermissionTime(entry.expirationTimestamp, permissionClockNow)})
                                            </span>
                                        </span>
                                        <button
                                            type="button"
                                            className="model-usage-button model-usage-button-danger"
                                            onClick={() => {
                                                void toolPermissions.deleteToolPermission(entry.characterId, entry.toolType);
                                                if (isLoading) {
                                                    stopGeneration();
                                                }
                                                addToast(`Revoked ${entry.toolType} access for ${entry.characterName}.`, 'info');
                                            }}
                                        >
                                            Stop
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}

                        <ContextBar viewMode={viewMode} />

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
                onToggleParticipant={mpBroadcast.handleToggleParticipantAndBroadcast}
                onSetProtagonist={mpBroadcast.handleSetProtagonistAndBroadcast}
                onSaveCharacter={characters.saveCharacter}
                onToggleContext={mpBroadcast.handleToggleContextAndBroadcast}
                onToggleLocation={mpBroadcast.handleToggleLocationAndBroadcast}
                onMoveProtagonist={handleMoveProtagonist}
                onToggleAudioTrack={mpBroadcast.handleToggleAudioTrackAndBroadcast}
                onToggleTransport={mpBroadcast.handleToggleTransportAndBroadcast}
                onToggleEvent={mpBroadcast.handleToggleEventAndBroadcast}
                onToggleWorlds={handleLoadWorlds}
                onSwitchChat={interactionDataOperations.handleSwitchInteractionData}
                onDeleteInteractionData={onDeleteInteractionDataForModals}
                onNewInteractionData={interactionDataOperations.handleNewInteractionData}
                onRenameInteractionData={handleRenameInteractionData}
                onUpdateInteractionData={(data: InteractionData) => {
                    let assigned = assignInitialLocationsIfNeeded(data);
                    assigned = assignInitialTransportsIfNeeded(assigned);
                    setInteractionData(assigned);
                    if (canBroadcastState) {
                        (mp.multiplayerSync as any).broadcastStateSync?.({
                            participants: assigned.participants,
                            contexts: assigned.contexts,
                            locations: assigned.locations,
                            audioTracks: assigned.audioTracks,
                            transports: assigned.transports,
                            events: assigned.events,
                            profile: assigned.profile,
                        });
                    }
                }}
                ensureChatsLoaded={interactionDatas.load}
                onSelectApplicationProgrammingInterfaceKeyContainer={applicationProgrammingInterfaceKeyContainers.toggleApplicationProgrammingInterfaceKeyContainer}
                onActivateProfile={mpBroadcast.handleActivateProfileAndBroadcast}
                onToggleAccount={(id: string) => {
                    const newId = mp.currentAccountId === id ? null : id;
                    storeSetCurrentAccountId(newId);
                    addToast(newId ? `Activated account "${accounts.accounts.find((a: Account) => a.id === newId)?.name || newId}"` : 'Deactivated account.', newId ? 'success' : 'info');
                }}
                onJoinSession={mp.handleJoinSession}
                pendingJoinRequests={mp.multiplayerSync.pendingJoinRequests}
                onAcceptJoinRequest={mp.multiplayerSync.acceptJoinRequest}
                onRejectJoinRequest={mp.multiplayerSync.rejectJoinRequest}
                onToggleExtension={entityToggles.handleToggleExtension}
                onForceFirstMessage={handleForceFirstMessage}
                onSendCustomMessage={handleSendCustom}
                onInjectCustomMessage={handleInjectCustom}
                onInjectFirstMessage={handleInjectFirst}
                onImportComplete={handleImportComplete}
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
                localProtagonist={localProtagonist}
                onAddAction={actionMenu.handleAddAction} onDeleteAction={actionMenu.handleDeleteAction} onActionInterject={actionMenu.handleActionInterject}
            />
        </EntitiesProvider>
    );
}

export default App;