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
} from '../storages/serverStorage';
import { addMessageToInteractionData } from '../utilities/interactionDataLogic';
import { createMessage } from '../utilities/messageLogic';
import { getCurrentLocationId } from '../utilities/locationLogic';
import { isLocationLocked, getReachableLocationsByCharacter } from '../utilities/securityLogic';
import { assignInitialTransportsIfNeeded } from '../utilities/transportLogic';
import { useDisplayNameCache } from '../utilities/immersionLogic';
import { getCharacterStarterMessage } from '../utilities/characterLogic';
import { sentimentAnalysisEngine } from '../services/SentimentAnalysisEngine';
import { notSafeForWorkEngine } from '../services/NotSafeForWorkEngine';
import { embeddingEngine } from '../services/EmbeddingEngine';
import { getLanguageModelEngine } from '../services/LanguageModelEngine';
import { getSpeechToTextModelEngine } from '../services/SpeechToTextModelEngine';
import { chatSessionCoordinator } from '../services/ChatSessionCoordinator';
import {
    getSpeechToTextModelStrategyEngine,
    type SpeechToTextModelStrategyEngine,
} from '../services/SpeechToTextModelStrategyEngine';
import { cloudBackends } from '../dictionaries/languageModelInformation';
import { frontCameraEngine } from '../services/FrontCameraEngine';

import type {
    Character,
    Context,
    Location,
    AudioTrack,
    Transport,
    Event,
    World,
    Profile,
    Memory,
    InteractionData,
    RawInteractionData,
    LanguageModel,
    TextToSpeechModel,
    SpeechToTextModel,
    ImageGenerationModel,
    VideoGenerationModel,
    DecisionModel,
    LanguageModelStrategy,
    TextToSpeechModelStrategy,
    SpeechToTextModelStrategy,
    ImageGenerationModelStrategy,
    VideoGenerationModelStrategy,
    DecisionModelStrategy,
    Account,
    MultiplayerData,
    ChatMessage,
    WhisperMessage,
    HistoryMessage,
    cloudBackend,
    TextMessage,
    viewMode,
    tool,
} from '../types';
import {
    useRuntimeStore,
    type RuntimeAsset,
    type RuntimeAssetCollection,
    type RuntimeStoreState,
} from '../hooks/useRuntimeStore';
import { useGenerationStore } from '../hooks/useGenerationStore';
import { useUIStore } from '../hooks/useUIStore';

// ─── Specialized & Process Lifecycle Hooks ───────────────────────────
import { useModelRuntimeManager } from '../hooks/useModelRuntimeManager';
import { useWorldManager } from '../hooks/useWorldManager';
import { useMultiplayerDataManager } from '../hooks/useMultiplayerDataManager';
import { useExtensionManager } from '../hooks/useExtensionManager';
import { useActionManager } from '../hooks/useActionManager';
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
import { DownloadModal } from './DownloadModal';
import { defaultContextLength } from '../dictionaries/defaults';
import { entityIcons } from '../dictionaries/icons';
import '../main.css';
import { assignInitialLocationsIfNeeded } from '../utilities/initialPlacementLogic';

// Workspace views have controls and content along the bottom. A hidden dock waits for the pointer to rest in
// the same zone the other auto-hiding modes use, so heading for a control does not move it out of the way.
const WORKSPACE_DOCK_REVEAL_ZONE = 110;
const WORKSPACE_DOCK_HOLD_ZONE = 165;
const WORKSPACE_DOCK_TOUCH_ZONE = 140;
const WORKSPACE_DOCK_REST_DELAY_MS = 150;
const WORKSPACE_DOCK_TAP_SLOP = 10;
const WORKSPACE_CONTROLS = 'button, select, input, a, label, [role="button"], .cv-float, .ce-statusbar';

// ─── Types & Helpers ─────────────────────────────────────────────────
interface LoadStep {
    id: string;
    label: string;
    icon: string;
    done: boolean;
}

const TAKEOVER_TOOLS: ReadonlySet<tool> = new Set<tool>(['virtual_input', 'virtual_controller']);

const TAKEOVER_TOOL_ICONS: Partial<Record<tool, string>> = {
    virtual_input: '🖱️',
    virtual_controller: '🎮',
};

function resolveActiveSttStrategyEngine(): SpeechToTextModelStrategyEngine | null {
    const activeStrategy = useRuntimeStore.getState().activeSpeechToTextModelStrategy;
    if (!activeStrategy || activeStrategy.speechToTextModelIds.length === 0) {
        return null;
    }
    try {
        return getSpeechToTextModelStrategyEngine();
    } catch (error) {
        console.debug('[App] Using the fallback in resolveActiveSttStrategyEngine() after an error:', error);
        return null;
    }
}

function formatRemainingPermissionTime(
    expirationTimestamp: number | undefined,
    now: number,
): string {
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
    if (seconds > 0 && days === 0 && hours === 0) {
        parts.push(`${seconds} ${seconds === 1 ? 'second' : 'seconds'}`);
    }

    return `${parts.join(' ')} remaining`;
}

function deriveCurrentProtagonistId(
    interactionData: InteractionData | null,
    multiplayerData: MultiplayerData | null,
    currentAccountId: string | null,
): string | null {
    if (!interactionData?.protagonistIds?.length) return null;
    if (!multiplayerData || !currentAccountId) return interactionData.protagonistIds[0] ?? null;

    const activeCharId =
        multiplayerData.multiplayerDataAccountConfigurations?.[currentAccountId]
            ?.protagonistCharacterId;
    if (activeCharId) {
        const isProtagonist = interactionData.protagonistIds.includes(activeCharId);
        const isParticipant = interactionData.participants?.some(
            (p: Character) => p.id === activeCharId,
        );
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
    } catch (error) {
        console.debug('[App] Using the fallback in dataUrlPayloadToFile() after an error:', error);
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

    // ─── Runtime Store Selectors & Setters ───────────────────────────
    const isRuntimeReady = useRuntimeStore((s) => s.isReady);
    const runtimeLoadError = useRuntimeStore((s) => s.loadError);
    const sessionLoaded = useRuntimeStore((s) => s.sessionLoaded);
    const loadFullCharacter = useRuntimeStore((s) => s.loadFullCharacter);

    const allCharacters = useRuntimeStore((s) => s.assets.characters);
    const allContexts = useRuntimeStore((s) => s.assets.contexts);
    const allLocations = useRuntimeStore((s) => s.assets.locations);
    const allAudioTracks = useRuntimeStore((s) => s.assets.audioTracks);
    const allTransports = useRuntimeStore((s) => s.assets.transports);
    const allEvents = useRuntimeStore((s) => s.assets.events);
    const allWorlds = useRuntimeStore((s) => s.assets.worlds);
    const allLanguageModels = useRuntimeStore((s) => s.assets.languageModels);
    const allApiKeyContainers = useRuntimeStore((s) => s.assets.apiKeyContainers);
    const allProfiles = useRuntimeStore((s) => s.assets.profiles);
    const allAccounts = useRuntimeStore((s) => s.assets.accounts);
    const allMultiplayerData = useRuntimeStore((s) => s.assets.multiplayerData);
    const interactionShells = useRuntimeStore((s) => s.interactionShells);
    const toolPermissionsMap = useRuntimeStore((s) => s.toolPermissions);

    const runningLanguageModels = useRuntimeStore((s) => s.runningLanguageModels);

    const selectedLanguageModelId = useRuntimeStore((s) => s.selectedLanguageModelId);
    const selectedTextToSpeechModelId = useRuntimeStore((s) => s.selectedTextToSpeechModelId);
    const selectedSpeechToTextModelId = useRuntimeStore((s) => s.selectedSpeechToTextModelId);
    const selectedImageGenerationModelId = useRuntimeStore(
        (s) => s.selectedImageGenerationModelId,
    );
    const selectedVideoGenerationModelId = useRuntimeStore(
        (s) => s.selectedVideoGenerationModelId,
    );
    const selectedDecisionModelId = useRuntimeStore((s) => s.selectedDecisionModelId);
    const selectedApiKeyContainerId = useRuntimeStore(
        (s) => s.selectedApplicationProgrammingInterfaceKeyContainerId,
    );

    const setSelectedLanguageModelId = useRuntimeStore((s) => s.setSelectedLanguageModelId);
    const setSelectedTextToSpeechModelId = useRuntimeStore(
        (s) => s.setSelectedTextToSpeechModelId,
    );
    const setSelectedSpeechToTextModelId = useRuntimeStore(
        (s) => s.setSelectedSpeechToTextModelId,
    );
    const setSelectedImageGenerationModelId = useRuntimeStore(
        (s) => s.setSelectedImageGenerationModelId,
    );
    const setSelectedVideoGenerationModelId = useRuntimeStore(
        (s) => s.setSelectedVideoGenerationModelId,
    );
    const setSelectedDecisionModelId = useRuntimeStore((s) => s.setSelectedDecisionModelId);

    const selectedLanguageModelStrategyId = useRuntimeStore(
        (s) => s.selectedLanguageModelStrategyId,
    );
    const selectedTextToSpeechModelStrategyId = useRuntimeStore(
        (s) => s.selectedTextToSpeechModelStrategyId,
    );
    const selectedSpeechToTextModelStrategyId = useRuntimeStore(
        (s) => s.selectedSpeechToTextModelStrategyId,
    );
    const selectedImageGenerationModelStrategyId = useRuntimeStore(
        (s) => s.selectedImageGenerationModelStrategyId,
    );
    const selectedVideoGenerationModelStrategyId = useRuntimeStore(
        (s) => s.selectedVideoGenerationModelStrategyId,
    );
    const selectedDecisionModelStrategyId = useRuntimeStore(
        (s) => s.selectedDecisionModelStrategyId,
    );

    const viewMode = useRuntimeStore((s) => s.viewMode);
    const setViewMode = useRuntimeStore((s) => s.setViewMode);
    const storeSetCurrentAccountId = useRuntimeStore((s) => s.setCurrentAccountId);

    const streamingText = useGenerationStore((s) => s.streamingText);
    const isNarrating = useGenerationStore((s) => s.isNarrating);

    // ─── Specialized & Process Lifecycle Managers ────────────────────
    const modelRuntime = useModelRuntimeManager();
    const worlds = useWorldManager();
    const multiplayerDatas = useMultiplayerDataManager();
    const extensions = useExtensionManager();
    const actions = useActionManager(addToast);
    const activeExtensions = useActiveExtensions(extensions.extensions);

    // Sync loaded extensions into runtime store catalog
    useEffect(() => {
        useRuntimeStore.getState().setExtensions(extensions.extensions);
    }, [extensions.extensions]);

    // Keep resolved API Key Container object synced with persisted ID & catalog
    useEffect(() => {
        const resolved = selectedApiKeyContainerId
            ? allApiKeyContainers.find((c) => c.id === selectedApiKeyContainerId) ?? null
            : null;
        if (
            useRuntimeStore.getState().selectedApplicationProgrammingInterfaceKeyContainer !==
            resolved
        ) {
            useRuntimeStore
                .getState()
                .setSelectedApplicationProgrammingInterfaceKeyContainer(resolved);
        }
    }, [selectedApiKeyContainerId, allApiKeyContainers]);

    const handleToggleApiKeyContainer = useCallback(
        (id: string) => {
            const store = useRuntimeStore.getState();
            const nextId =
                store.selectedApplicationProgrammingInterfaceKeyContainerId === id ? null : id;
            const nextContainer = nextId
                ? store.assets.apiKeyContainers.find((c) => c.id === nextId) ?? null
                : null;
            store.setSelectedApplicationProgrammingInterfaceKeyContainerId(nextId);
            store.setSelectedApplicationProgrammingInterfaceKeyContainer(nextContainer);
            addToast(
                nextContainer
                    ? `Activated API Key Container "${nextContainer.name}"`
                    : 'Deactivated API Key Container.',
                nextContainer ? 'success' : 'info',
            );
        },
        [addToast],
    );

    // ─── Store-Backed CRUD Helpers for Entity Modals & Callbacks ─────
    const saveStoreAsset = useCallback(
        async <K extends RuntimeAssetCollection>(
            collection: K,
            item: RuntimeAsset<K>,
        ): Promise<boolean> => {
            try {
                await useRuntimeStore.getState().saveAsset(collection, item);
                return true;
            } catch (e) {
                console.error(`Failed to save ${collection}:`, e);
                return false;
            }
        },
        [],
    );

    const deleteStoreAsset = useCallback(
        async (collection: RuntimeAssetCollection, id: string): Promise<boolean> => {
            try {
                await useRuntimeStore.getState().deleteAsset(collection, id);
                return true;
            } catch (e) {
                console.error(`Failed to delete from ${collection}:`, e);
                return false;
            }
        },
        [],
    );

    const handleSaveCharacter = useCallback(
        (item: Character) => saveStoreAsset('characters', item),
        [saveStoreAsset],
    );

    const saveProfile = useCallback(
        (item: Profile) => saveStoreAsset('profiles', item),
        [saveStoreAsset],
    );

    const handleSaveInteractionDataEntity = useCallback(
        async (item: InteractionData): Promise<boolean> => {
            try {
                await useRuntimeStore.getState().saveEntity('interactionData', item);
                return true;
            } catch (e) {
                console.error('Failed to save interaction data:', e);
                return false;
            }
        },
        [],
    );

    const handleDeleteChatFromList = useCallback(async (id: string): Promise<boolean> => {
        try {
            await useRuntimeStore.getState().deleteInteraction(id);
            return true;
        } catch (e) {
            console.error('Failed to delete interaction data:', e);
            return false;
        }
    }, []);

    const refreshInteractionShellsSync = useCallback(() => {
        void useRuntimeStore.getState().refreshInteractionShells();
    }, []);

    const ensureChatsLoaded = useCallback(async () => {
        const store = useRuntimeStore.getState();
        if (!store.isReady) {
            await store.initialize();
            return;
        }
        await store.refreshInteractionShells();
    }, []);

    const entityModals = useEntityModals({
        character: {
            saveFunction: handleSaveCharacter,
            deleteFunction: (id) => deleteStoreAsset('characters', id),
            entityLabel: 'Character',
        },
        context: {
            saveFunction: (item: Context) => saveStoreAsset('contexts', item),
            deleteFunction: (id) => deleteStoreAsset('contexts', id),
            entityLabel: 'Context',
        },
        location: {
            saveFunction: (item: Location) => saveStoreAsset('locations', item),
            deleteFunction: (id) => deleteStoreAsset('locations', id),
            entityLabel: 'Location',
        },
        audioTrack: {
            saveFunction: (item: AudioTrack) => saveStoreAsset('audioTracks', item),
            deleteFunction: (id) => deleteStoreAsset('audioTracks', id),
            entityLabel: 'Audio Track',
        },
        transport: {
            saveFunction: (item: Transport) => saveStoreAsset('transports', item),
            deleteFunction: (id) => deleteStoreAsset('transports', id),
            entityLabel: 'Transport',
        },
        event: {
            saveFunction: (item: Event) => saveStoreAsset('events', item),
            deleteFunction: (id) => deleteStoreAsset('events', id),
            entityLabel: 'Event',
        },
        world: {
            saveFunction: worlds.saveWorld,
            deleteFunction: worlds.deleteWorld,
            entityLabel: 'World',
        },
        interactionData: {
            saveFunction: handleSaveInteractionDataEntity,
            deleteFunction: handleDeleteChatFromList,
            entityLabel: 'Session',
        },
        promptBlock: {
            saveFunction: (item) => saveStoreAsset('promptBlocks', item),
            deleteFunction: (id) => deleteStoreAsset('promptBlocks', id),
            entityLabel: 'Prompt Block',
        },
        languageModel: {
            saveFunction: (item: LanguageModel) => modelRuntime.saveModel('language', item),
            deleteFunction: (id) => modelRuntime.deleteModel('language', id),
            entityLabel: 'Language Model',
        },
        textToSpeechModel: {
            saveFunction: (item: TextToSpeechModel) => modelRuntime.saveModel('textToSpeech', item),
            deleteFunction: (id) => modelRuntime.deleteModel('textToSpeech', id),
            entityLabel: 'Text to Speech Model',
        },
        speechToTextModel: {
            saveFunction: (item: SpeechToTextModel) => modelRuntime.saveModel('speechToText', item),
            deleteFunction: (id) => modelRuntime.deleteModel('speechToText', id),
            entityLabel: 'Speech to Text Model',
        },
        imageGenerationModel: {
            saveFunction: (item: ImageGenerationModel) =>
                modelRuntime.saveModel('imageGeneration', item),
            deleteFunction: (id) => modelRuntime.deleteModel('imageGeneration', id),
            entityLabel: 'Image Generation Model',
        },
        videoGenerationModel: {
            saveFunction: (item: VideoGenerationModel) =>
                modelRuntime.saveModel('videoGeneration', item),
            deleteFunction: (id) => modelRuntime.deleteModel('videoGeneration', id),
            entityLabel: 'Video Generation Model',
        },
        decisionModel: {
            saveFunction: (item: DecisionModel) => modelRuntime.saveModel('decision', item),
            deleteFunction: (id) => modelRuntime.deleteModel('decision', id),
            entityLabel: 'Decision Model',
        },
        tokenSampler: {
            saveFunction: (item) => saveStoreAsset('tokenSamplers', item),
            deleteFunction: (id) => deleteStoreAsset('tokenSamplers', id),
            entityLabel: 'Token Sampler',
        },
        stopPattern: {
            saveFunction: (item) => saveStoreAsset('stopPatterns', item),
            deleteFunction: (id) => deleteStoreAsset('stopPatterns', id),
            entityLabel: 'Stop Pattern',
        },
        summarizer: {
            saveFunction: (item) => saveStoreAsset('summarizers', item),
            deleteFunction: (id) => deleteStoreAsset('summarizers', id),
            entityLabel: 'Summarizer',
        },
        retrievalConfiguration: {
            saveFunction: (item) => saveStoreAsset('retrievalConfigurations', item),
            deleteFunction: (id) => deleteStoreAsset('retrievalConfigurations', id),
            entityLabel: 'Retrieval Configuration',
        },
        applicationProgrammingInterfaceKeyContainer: {
            saveFunction: (item) => saveStoreAsset('apiKeyContainers', item),
            deleteFunction: (id) => deleteStoreAsset('apiKeyContainers', id),
            entityLabel: 'API Key Container',
        },
        languageModelStrategy: {
            saveFunction: (item: LanguageModelStrategy) =>
                saveStoreAsset('languageModelStrategies', item),
            deleteFunction: (id) => deleteStoreAsset('languageModelStrategies', id),
            entityLabel: 'Language Model Strategy',
        },
        textToSpeechModelStrategy: {
            saveFunction: (item: TextToSpeechModelStrategy) =>
                saveStoreAsset('textToSpeechModelStrategies', item),
            deleteFunction: (id) => deleteStoreAsset('textToSpeechModelStrategies', id),
            entityLabel: 'Text to Speech Model Strategy',
        },
        speechToTextModelStrategy: {
            saveFunction: (item: SpeechToTextModelStrategy) =>
                saveStoreAsset('speechToTextModelStrategies', item),
            deleteFunction: (id) => deleteStoreAsset('speechToTextModelStrategies', id),
            entityLabel: 'Speech to Text Model Strategy',
        },
        imageGenerationModelStrategy: {
            saveFunction: (item: ImageGenerationModelStrategy) =>
                saveStoreAsset('imageGenerationModelStrategies', item),
            deleteFunction: (id) => deleteStoreAsset('imageGenerationModelStrategies', id),
            entityLabel: 'Image Generation Model Strategy',
        },
        videoGenerationModelStrategy: {
            saveFunction: (item: VideoGenerationModelStrategy) =>
                saveStoreAsset('videoGenerationModelStrategies', item),
            deleteFunction: (id) => deleteStoreAsset('videoGenerationModelStrategies', id),
            entityLabel: 'Video Generation Model Strategy',
        },
        decisionModelStrategy: {
            saveFunction: (item: DecisionModelStrategy) =>
                saveStoreAsset('decisionModelStrategies', item),
            deleteFunction: (id) => deleteStoreAsset('decisionModelStrategies', id),
            entityLabel: 'Decision Model Strategy',
        },
        profile: {
            saveFunction: saveProfile,
            deleteFunction: (id) => deleteStoreAsset('profiles', id),
            entityLabel: 'Profile',
        },
        account: {
            saveFunction: (item: Account) => saveStoreAsset('accounts', item),
            deleteFunction: (id) => deleteStoreAsset('accounts', id),
            entityLabel: 'Account',
        },
        multiplayerData: {
            saveFunction: multiplayerDatas.saveMultiplayerData,
            deleteFunction: multiplayerDatas.deleteMultiplayerData,
            entityLabel: 'Multiplayer Data',
        },
        entityFolder: undefined,
    });

    // ─── Multiplayer Session ─────────────────────────────────────────
    const mp = useMultiplayerSession({
        allCharacters,
        saveMultiplayerData: multiplayerDatas.saveMultiplayerData,
        addToast,
    });

    const handleBroadcastMessage = useCallback(
        (msg: HistoryMessage) => {
            mp.broadcastMessageRef.current?.(msg);
        },
        [mp.broadcastMessageRef],
    );

    const handleRequestBorrowedModel = useCallback(() => {
        return mp.requestBorrowedModelRef.current();
    }, [mp.requestBorrowedModelRef]);

    // ─── Chat Session ────────────────────────────────────────────────
    const session = useChatSession({
        onMessageBroadcast: handleBroadcastMessage,
        onStateBroadcast: (state) => {
            if (canBroadcastState) mp.multiplayerSync.broadcastStateSync?.(state);
        },
        isMultiplayerClient: mp.isMultiplayerClient,
        joinProtagonist: mp.joinProtagonist,
        requestBorrowedModel: handleRequestBorrowedModel,
        requestPeerInference: mp.multiplayerSync.requestPeerInference,
    });

    const {
        interactionData,
        setInteractionData,
        setSelectedCharacter,
        isLoading,
        currentCharacterExpression,
        sendMessage,
        stopGeneration,
        interruptSpeech,
        resumeGeneration,
        regenerateFromMessage,
        messageEndRef,
        chatHistoryRef,
        scrollToBottom,
        startNewChat,
        sendActionAndGetResponse,
        activeLanguageModelStrategy,
        activeTextToSpeechModelStrategy,
        activeSpeechToTextModelStrategy,
        activeImageGenerationModelStrategy,
        activeVideoGenerationModelStrategy,
        activeDecisionModelStrategy,
        modelUsageData,
        playVoice,
        pendingToolPermissionRequest,
        resolvePendingToolPermission,
    } = session;

    // ─── Chat Restoration ────────────────────────────────────────────
    const { activeChatRestored } = useChatRestoration({
        setSelectedCharacter,
        setSelectedLanguageModelId,
        startNewChat,
        skipRestoration: mp.isMultiplayerClient,
    });

    // Restore join protagonist after chat restoration
    useEffect(() => {
        if (!activeChatRestored || !mp.isMultiplayerClient || !mp.joinProtagonist) return;
        const stored = useRuntimeStore.getState().localProtagonist;
        if (!stored || stored.id !== mp.joinProtagonist.id) setSelectedCharacter(mp.joinProtagonist);
    }, [activeChatRestored, mp.isMultiplayerClient, mp.joinProtagonist, setSelectedCharacter]);

    // Disconnect multiplayer when chat changes
    const prevChatIdRef = useRef<string | null | undefined>(undefined);
    useEffect(() => {
        if (!activeChatRestored) return;
        const currentChatId = interactionData?.id ?? null;
        if (
            prevChatIdRef.current !== undefined &&
            prevChatIdRef.current !== null &&
            prevChatIdRef.current !== currentChatId
        ) {
            mp.multiplayerSync.disconnect();
            mp.clearJoinState();
        }
        prevChatIdRef.current = currentChatId;
    }, [interactionData?.id, mp, activeChatRestored]);

    // ─── Auto-Associate Multiplayer Room (Strict Match or Reset to Solo) ──
    useEffect(() => {
        if (!interactionData?.id || mp.joinSessionId) return;

        const currentStoreMpData = useRuntimeStore.getState().multiplayerData;
        const match =
            allMultiplayerData.find((m: MultiplayerData) =>
                m.interactionDataIds.includes(interactionData.id),
            ) ?? null;

        if (currentStoreMpData?.id !== match?.id) {
            useRuntimeStore.setState({ multiplayerData: match });
        }
    }, [interactionData?.id, allMultiplayerData, mp.joinSessionId]);

    // ─── Graceful Window Close & Host Failover ───────────────────────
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
        () =>
            localProtagonistId
                ? interactionData?.participants.find((p) => p.id === localProtagonistId) ?? null
                : null,
        [localProtagonistId, interactionData],
    );

    const currentCharacter =
        mp.isMultiplayerClient && mp.joinProtagonist ? mp.joinProtagonist : localProtagonist;

    // ─── Session Persistence & Strategy Auto-Loader Effects ──────────
    useSessionEffects({
        isMultiplayerClient: mp.isMultiplayerClient,
        selectedLanguageModelId,
        setSelectedLanguageModelId,
        loadLocalModelForLanguageModelStrategyEngine: modelRuntime.loadLanguageModelForStrategy,
        selectedTextToSpeechModelId,
        setSelectedTextToSpeechModelId,
        loadLocalModelForTextToSpeechModelStrategyEngine:
            modelRuntime.loadTextToSpeechModelForStrategy,
        selectedSpeechToTextModelId,
        setSelectedSpeechToTextModelId,
        loadLocalModelForSpeechToTextModelStrategyEngine:
            modelRuntime.loadSpeechToTextModelForStrategy,
        selectedImageGenerationModelId,
        setSelectedImageGenerationModelId,
        loadLocalModelForImageGenerationModelStrategyEngine:
            modelRuntime.loadImageGenerationModelForStrategy,
        selectedVideoGenerationModelId,
        setSelectedVideoGenerationModelId,
        loadLocalModelForVideoGenerationModelStrategyEngine:
            modelRuntime.loadVideoGenerationModelForStrategy,
        selectedDecisionModelId,
        setSelectedDecisionModelId,
        loadLocalModelForDecisionModelStrategyEngine: modelRuntime.loadDecisionModelForStrategy,
        setSelectedCharacter,
    });

    // ─── Sentiment Engine ────────────────────────────────────────────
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

    // ─── Embedding Engine (Hardware Sync) ────────────────────────────
    useEffect(() => {
        const devicePref = interactionData?.profile?.embeddingDeviceType ?? 'auto';
        embeddingEngine.setDevicePreference(devicePref);
    }, [interactionData?.profile?.embeddingDeviceType]);

    // ─── Chat Auto-Save & Multi-Device Server Sync ───────────────────
    useChatAutoSave();
    useServerSync();

    // ─── Model Readiness ─────────────────────────────────────────────
    const isModelReady = useMemo(() => {
        if (mp.isMultiplayerClient) return true;
        if (activeLanguageModelStrategy) return true;
        if (!selectedLanguageModelId) return false;
        if (selectedLanguageModelId.startsWith('borrowed-')) return true;

        const sel = allLanguageModels.find((m: LanguageModel) => m.id === selectedLanguageModelId);
        if (sel?.apiKey && sel.backend && cloudBackends.includes(sel.backend as cloudBackend)) {
            return true;
        }

        return Boolean(
            runningLanguageModels[selectedLanguageModelId]?.isRunning &&
                runningLanguageModels[selectedLanguageModelId]?.isIdle,
        );
    }, [
        allLanguageModels,
        activeLanguageModelStrategy,
        mp.isMultiplayerClient,
        selectedLanguageModelId,
        runningLanguageModels,
    ]);

    const isLanguageModelLoading = useMemo(() => {
        if (mp.isMultiplayerClient || !selectedLanguageModelId) return false;
        if (selectedLanguageModelId.startsWith('borrowed-')) return false;
        const sel = allLanguageModels.find((m: LanguageModel) => m.id === selectedLanguageModelId);
        if (sel?.apiKey && sel.backend && cloudBackends.includes(sel.backend as cloudBackend)) {
            return false;
        }
        return Boolean(
            runningLanguageModels[selectedLanguageModelId]?.isRunning &&
                runningLanguageModels[selectedLanguageModelId]?.isIdle !== true,
        );
    }, [allLanguageModels, mp.isMultiplayerClient, selectedLanguageModelId, runningLanguageModels]);

    const modelStatusMessage = mp.isMultiplayerClient
        ? ''
        : !selectedLanguageModelId
          ? 'No language model selected.'
          : isLanguageModelLoading
            ? 'Language model is warming up.'
            : '';

    // ─── Feature Hooks ───────────────────────────────────────────────
    const actionMenu = useActionMenu({
        actions,
        interactionData,
        currentCharacter,
        isLoading,
        isModelReady,
        stopGeneration,
        sendActionAndGetResponse,
        addToast,
    });

    const messageActions = useMessageActions({
        interactionData,
        isModelReady,
        isLoading,
        setInteractionData,
        regenerateFromMessage,
        addToast,
    });

    const interactionDataOperations = useInteractionDataOperations({
        interactionData,
        currentCharacter,
        setInteractionData,
        setSelectedCharacter,
        refreshChatList: refreshInteractionShellsSync,
        startNewChat,
        deleteChatFromList: handleDeleteChatFromList,
        addToast,
    });

    const entityToggles = useEntityToggles({
        interactionData,
        activeExtensionIds: activeExtensions.activeIds,
        setActiveExtensionIds: activeExtensions.setActiveIds,
        setSelectedLanguageModelId,
        unloadAllRunningLanguageModels: modelRuntime.unloadAllRunningLanguageModels,
        setSelectedTextToSpeechModelId,
        unloadAllRunningTextToSpeechModels: modelRuntime.unloadAllRunningTextToSpeechModels,
        setSelectedSpeechToTextModelId,
        unloadAllRunningSpeechToTextModels: modelRuntime.unloadAllRunningSpeechToTextModels,
        setSelectedImageGenerationModelId,
        unloadAllRunningImageGenerationModels: modelRuntime.unloadAllRunningImageGenerationModels,
        setSelectedVideoGenerationModelId,
        unloadAllRunningVideoGenerationModels: modelRuntime.unloadAllRunningVideoGenerationModels,
        setSelectedDecisionModelId,
        unloadAllRunningDecisionModels: modelRuntime.unloadAllRunningDecisionModels,
        setInteractionData,
        setSelectedCharacter,
        loadFullCharacter,
        addToast,
    });

    const { modals, closeAll: closeAllModals } = useAppModals();

    // ─── Active Takeover Control Bar State (`virtual_input`, `virtual_controller`) ───
    const [permissionClockNow, setPermissionClockNow] = useState(() => Date.now());

    const hasTimedTakeoverPermissions = useMemo(() => {
        for (const charTools of Object.values(toolPermissionsMap || {})) {
            if (!charTools) continue;
            for (const [toolKey, info] of Object.entries(charTools)) {
                if (!TAKEOVER_TOOLS.has(toolKey as tool)) continue;
                if (info && !info.isBlacklisted && info.expirationTimestamp !== undefined) {
                    return true;
                }
            }
        }
        return false;
    }, [toolPermissionsMap]);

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
        const participantIds = new Set((interactionData.participants || []).map((p) => p.id));

        for (const [charId, charTools] of Object.entries(toolPermissionsMap || {})) {
            if (!charTools || !participantIds.has(charId)) continue;
            const charObj =
                interactionData.participants.find((p) => p.id === charId) ||
                allCharacters.find((c) => c.id === charId);
            const charName = charObj?.name || charId;

            for (const [toolKey, info] of Object.entries(charTools)) {
                const t = toolKey as tool;
                if (!TAKEOVER_TOOLS.has(t) || !info || info.isBlacklisted) continue;
                if (
                    info.expirationTimestamp !== undefined &&
                    permissionClockNow > info.expirationTimestamp
                ) {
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
    }, [interactionData, toolPermissionsMap, allCharacters, permissionClockNow]);

    // ─── Sync Imperative UI & Lifecycle Callbacks into RuntimeStore ──
    useEffect(() => {
        const bridgeSlice: Partial<RuntimeStoreState> = {
            modals,
            closeAllModals,
            entityModals,
            addToast,
            pendingToolPermissionRequest,
            resolvePendingToolPermission,
            deleteExtension: extensions.deleteExtension,
            toggleLanguageModelLoad: modelRuntime.toggleLanguageModelLoad,
            toggleTextToSpeechModelLoad: modelRuntime.toggleTextToSpeechModelLoad,
            toggleSpeechToTextModelLoad: modelRuntime.toggleSpeechToTextModelLoad,
            toggleImageGenerationModelLoad: modelRuntime.toggleImageGenerationModelLoad,
            toggleVideoGenerationModelLoad: modelRuntime.toggleVideoGenerationModelLoad,
            toggleDecisionModelLoad: modelRuntime.toggleDecisionModelLoad,
            toggleApplicationProgrammingInterfaceKeyContainer: handleToggleApiKeyContainer,
            activateLanguageModelStrategy: entityToggles.handleActivateLanguageModelStrategy,
            activateTextToSpeechModelStrategy:
                entityToggles.handleActivateTextToSpeechModelStrategy,
            activateSpeechToTextModelStrategy:
                entityToggles.handleActivateSpeechToTextModelStrategy,
            activateImageGenerationModelStrategy:
                entityToggles.handleActivateImageGenerationModelStrategy,
            activateVideoGenerationModelStrategy:
                entityToggles.handleActivateVideoGenerationModelStrategy,
            activateDecisionModelStrategy: entityToggles.handleActivateDecisionModelStrategy,
        };
        useRuntimeStore.getState().syncRuntimeBridge(bridgeSlice);
    }, [
        modals,
        closeAllModals,
        entityModals,
        addToast,
        pendingToolPermissionRequest,
        resolvePendingToolPermission,
        extensions.deleteExtension,
        modelRuntime.toggleLanguageModelLoad,
        modelRuntime.toggleTextToSpeechModelLoad,
        modelRuntime.toggleSpeechToTextModelLoad,
        modelRuntime.toggleImageGenerationModelLoad,
        modelRuntime.toggleVideoGenerationModelLoad,
        modelRuntime.toggleDecisionModelLoad,
        handleToggleApiKeyContainer,
        entityToggles.handleActivateLanguageModelStrategy,
        entityToggles.handleActivateTextToSpeechModelStrategy,
        entityToggles.handleActivateSpeechToTextModelStrategy,
        entityToggles.handleActivateImageGenerationModelStrategy,
        entityToggles.handleActivateVideoGenerationModelStrategy,
        entityToggles.handleActivateDecisionModelStrategy,
    ]);

    const isMultiplayerChat =
        mp.isMultiplayerClient ||
        Boolean(
            mp.multiplayerData &&
                interactionData?.id &&
                mp.multiplayerData.interactionDataIds.includes(interactionData.id),
        );

    const canBroadcastState =
        isMultiplayerChat &&
        mp.multiplayerSync.isConnected &&
        (mp.multiplayerSync.isHost || mp.multiplayerSync.isAdministrator);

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
    const editingId = useUIStore((s) => s.editingId);
    const editDraft = useUIStore((s) => s.editDraft);
    const massDeleteId = useUIStore((s) => s.massDeleteId);
    const isTopUiHidden = useUIStore((s) => s.isTopUiHidden);
    const setIsTopUiHidden = useUIStore((s) => s.setIsTopUiHidden);
    const isBottomUiHidden = useUIStore((s) => s.isBottomUiHidden);
    const setIsBottomUiHidden = useUIStore((s) => s.setIsBottomUiHidden);
    const isCutsceneActive = useUIStore((s) => s.isCutsceneActive);
    const activeContextCategory = useUIStore((s) => s.activeContextCategory);

    const [isOverlayOpen, setIsOverlayOpen] = useState(false);

    type HeaderPanel = 'history' | 'viewMode' | 'stats' | null;
    const [activeHeaderPanel, setActiveHeaderPanel] = useState<HeaderPanel>(null);
    const isHistoryOpen = activeHeaderPanel === 'history';
    const toggleHistory = () =>
        setActiveHeaderPanel((prev) => (prev === 'history' ? null : 'history'));
    const toggleViewMode = () =>
        setActiveHeaderPanel((prev) => (prev === 'viewMode' ? null : 'viewMode'));
    const toggleStats = () =>
        setActiveHeaderPanel((prev) => (prev === 'stats' ? null : 'stats'));
    const closeHeaderPanel = () => setActiveHeaderPanel(null);

    const [inputText, setInputText] = useState('');
    // Only typed text keeps a hidden input bar up; dictated text alone does not.
    const [hasTypedDraft, setHasTypedDraft] = useState(false);
    const handleTypedText = useCallback((text: string) => {
        setHasTypedDraft(text.length > 0);
        setInputText(text);
        chatSessionCoordinator.noteDraftEdit(text.trim().length > 0);
    }, []);
    const [pendingFiles, setPendingFiles] = useState<File[]>([]);
    const [focusedMessageId, setFocusedMessageId] = useState<string | null>(null);
    const [isListening, setIsListening] = useState(false);
    const [isRecording, setIsRecording] = useState(false);
    const [isMicLoading, setIsMicLoading] = useState(false);
    const [isTranscribing, setIsTranscribing] = useState(false);
    const [isInputFocused, setIsInputFocused] = useState(false);
    const [isDockFocused, setIsDockFocused] = useState(false);

    // ─── Option B: Independent Edge-Hover (Desktop), 3s Cursor/Stage Controls Idle & Touch-Wake (Mobile) ───
    const [isHeaderHovered, setIsHeaderHovered] = useState(false);
    const [isDockHovered, setIsDockHovered] = useState(false);
    const [isTouchAwake, setIsTouchAwake] = useState(false);
    const [isCursorIdle, setIsCursorIdle] = useState(false);
    const touchIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const cursorIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const dockRevealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const dockTapStartRef = useRef<{ x: number; y: number } | null>(null);

    const manuallyStoppedAutoRef = useRef(false);

    const fileInputRef = useRef<HTMLInputElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const editTextAreaRef = useRef<HTMLTextAreaElement>(null);
    const suppressAutoScrollRef = useRef(false);

    const activeViewDef = getViewModeDefinition(viewMode);
    const autoHidesDock = Boolean(
        activeViewDef.autoHideChromeOnIdle || activeViewDef.usesWorkspaceShell,
    );

    const resetCursorIdleTimer = useCallback(
        (pauseTimer = false) => {
            setIsCursorIdle(false);
            if (cursorIdleTimerRef.current) clearTimeout(cursorIdleTimerRef.current);
            if (!pauseTimer && activeViewDef.autoHideChromeOnIdle) {
                cursorIdleTimerRef.current = setTimeout(() => {
                    setIsCursorIdle(true);
                }, 3000);
            }
        },
        [activeViewDef.autoHideChromeOnIdle],
    );

    const cancelDockReveal = useCallback(() => {
        if (dockRevealTimerRef.current) clearTimeout(dockRevealTimerRef.current);
        dockRevealTimerRef.current = null;
    }, []);

    useEffect(() => {
        setIsTopUiHidden(false);
        setIsBottomUiHidden(false);
        useUIStore.getState().setIsCutsceneActive(false);
        setIsHeaderHovered(false);
        setIsDockHovered(false);
        setIsTouchAwake(false);
        cancelDockReveal();
        resetCursorIdleTimer();
    }, [viewMode, setIsTopUiHidden, setIsBottomUiHidden, cancelDockReveal, resetCursorIdleTimer]);

    useEffect(() => {
        const handleFocusIn = (e: FocusEvent) => {
            const target = e.target as HTMLElement | null;
            if (
                target &&
                (target.tagName === 'TEXTAREA' ||
                    target.tagName === 'INPUT' ||
                    target.isContentEditable)
            ) {
                setIsInputFocused(true);
                setIsDockFocused(Boolean(target.closest('.input-wrapper, .context-bar')));
            }
        };
        const handleFocusOut = (e: FocusEvent) => {
            const target = e.target as HTMLElement | null;
            if (
                target &&
                (target.tagName === 'TEXTAREA' ||
                    target.tagName === 'INPUT' ||
                    target.isContentEditable)
            ) {
                setIsInputFocused(false);
                setIsDockFocused(false);
            }
        };
        window.addEventListener('focusin', handleFocusIn);
        window.addEventListener('focusout', handleFocusOut);
        return () => {
            window.removeEventListener('focusin', handleFocusIn);
            window.removeEventListener('focusout', handleFocusOut);
        };
    }, []);

    // ─── Option B: Safety Guards & Edge-Hover / Touch / 3s Cursor Handlers ───
    const hasModelWarningBanner = !activeLanguageModelStrategy && !isModelReady;
    const hasVideoChatWarningBanner =
        viewMode === 'video chat' &&
        (!Boolean(selectedSpeechToTextModelId || selectedSpeechToTextModelStrategyId) ||
            !Boolean(selectedTextToSpeechModelId || selectedTextToSpeechModelStrategyId) ||
            !Boolean(
                interactionData?.profile?.narrateTexts &&
                    Object.values(interactionData.profile.narrateTexts).some(Boolean),
            ));

    const isVideoChatMode = viewMode === 'video chat';
    const isCodeEditorMode = viewMode === 'code editor';

    const shouldLockHeaderVisible = Boolean(
        isCodeEditorMode ||
            !activeViewDef.autoHideChromeOnIdle ||
            activeHeaderPanel !== null ||
            interactionDataOperations.isEditingTitle ||
            isTouchAwake,
    );

    // A workspace has its own text fields (editor, terminal, address bar), so only focus in the dock counts.
    const shouldLockDockVisible = Boolean(
        !autoHidesDock ||
            (activeViewDef.usesWorkspaceShell ? isDockFocused : isInputFocused) ||
            (hasTypedDraft && inputText.trim().length > 0) ||
            pendingFiles.length > 0 ||
            activeContextCategory !== null ||
            editingId !== null ||
            massDeleteId !== null ||
            actionMenu.actionMenuTarget !== null ||
            // Editing, drawing and browsing work without a model, so the banner does not pin the dock there.
            (hasModelWarningBanner && !activeViewDef.usesWorkspaceShell) ||
            hasVideoChatWarningBanner ||
            activeControlEntries.length > 0 ||
            isTouchAwake,
    );

    const handleContainerPointerMove = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
            if (!autoHidesDock) return;
            if (e.pointerType === 'touch') return;

            const y = e.clientY;
            const vh = window.innerHeight;

            const headerThreshold = isHeaderHovered ? 90 : 64;
            const nextHeaderHovered = y <= headerThreshold;
            setIsHeaderHovered(nextHeaderHovered);

            let nextDockHovered = false;
            if (!activeViewDef.usesWorkspaceShell) {
                nextDockHovered = y >= vh - (isDockHovered ? 165 : 110);
            } else {
                cancelDockReveal();
                const container = e.currentTarget;
                if (!container.classList.contains('ui-dock-auto-hidden')) {
                    // Already up: it stays while the pointer is on it or close to the bottom.
                    const dockTop =
                        container
                            .querySelector(':scope > .context-bar, :scope > .input-wrapper')
                            ?.getBoundingClientRect().top ?? vh;
                    nextDockHovered = y >= Math.min(dockTop, vh - WORKSPACE_DOCK_HOLD_ZONE);
                } else if (
                    // A held button means a drag, such as a brush stroke or a text selection.
                    e.buttons === 0 &&
                    y >= vh - WORKSPACE_DOCK_REVEAL_ZONE &&
                    !(e.target as Element).closest(WORKSPACE_CONTROLS)
                ) {
                    dockRevealTimerRef.current = setTimeout(
                        () => setIsDockHovered(true),
                        WORKSPACE_DOCK_REST_DELAY_MS,
                    );
                }
            }
            setIsDockHovered(nextDockHovered);

            resetCursorIdleTimer(nextHeaderHovered || nextDockHovered);
        },
        [
            autoHidesDock,
            activeViewDef.usesWorkspaceShell,
            isHeaderHovered,
            isDockHovered,
            cancelDockReveal,
            resetCursorIdleTimer,
        ],
    );

    const handleContainerPointerLeave = useCallback(() => {
        setIsHeaderHovered(false);
        setIsDockHovered(false);
        setIsCursorIdle(false);
        cancelDockReveal();
        if (cursorIdleTimerRef.current) clearTimeout(cursorIdleTimerRef.current);
    }, [cancelDockReveal]);

    const wakeTouchChrome = useCallback(() => {
        setIsTouchAwake(true);
        if (touchIdleTimerRef.current) clearTimeout(touchIdleTimerRef.current);
        touchIdleTimerRef.current = setTimeout(() => {
            setIsTouchAwake(false);
        }, 3500);
    }, []);

    const handleContainerTouchStart = useCallback(
        (e: React.TouchEvent<HTMLDivElement>) => {
            if (!autoHidesDock) return;
            resetCursorIdleTimer(false);
            const touch = e.touches[0];
            if (!touch) return;
            if (activeViewDef.usesWorkspaceShell) {
                // Only a tap wakes the dock (see touch end), so a stroke or a scroll does not move the layout.
                dockTapStartRef.current = { x: touch.clientX, y: touch.clientY };
                return;
            }

            const y = touch.clientY;
            const vh = window.innerHeight;
            if (y <= 80 || y >= vh - 140) wakeTouchChrome();
        },
        [autoHidesDock, activeViewDef.usesWorkspaceShell, resetCursorIdleTimer, wakeTouchChrome],
    );

    const handleContainerTouchEnd = useCallback(
        (e: React.TouchEvent<HTMLDivElement>) => {
            const start = dockTapStartRef.current;
            dockTapStartRef.current = null;
            const end = e.changedTouches[0];
            if (!start || !end) return;
            if (Math.hypot(end.clientX - start.x, end.clientY - start.y) > WORKSPACE_DOCK_TAP_SLOP) return;

            const target = e.target as Element;
            if (target.closest('.context-bar, .input-wrapper')) {
                wakeTouchChrome();
            } else if (
                start.y >= window.innerHeight - WORKSPACE_DOCK_TOUCH_ZONE &&
                !target.closest(WORKSPACE_CONTROLS)
            ) {
                // After the tap has landed, so the layout does not move out from under it.
                setTimeout(wakeTouchChrome, 60);
            }
        },
        [wakeTouchChrome],
    );

    useEffect(() => {
        return () => {
            if (touchIdleTimerRef.current) clearTimeout(touchIdleTimerRef.current);
            if (cursorIdleTimerRef.current) clearTimeout(cursorIdleTimerRef.current);
            cancelDockReveal();
        };
    }, [cancelDockReveal]);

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
        interactionData,
        localProtagonist,
        currentCharacter,
        streamingCharacter: session.streamingCharacter,
        currentCharacterExpression,
        chatHistoryRef,
        isMultiplayerChat,
        focusedMessageId,
        suppressAutoScrollRef,
    });

    const messageToolbar = useMessageToolbar({ chatHistoryRef });
    const displayNameCache = useDisplayNameCache(interactionData, localProtagonistId);

    useEffect(() => {
        if (mp.needsCharacterSelection) {
            modals.characterList.onOpen();
            addToast(
                'Select a character from the Session or Local tab and click the ★ icon to join.',
                'info',
            );
            mp.clearNeedsCharacterSelection();
        }
    }, [mp.needsCharacterSelection, modals.characterList, addToast, mp]);

    const maxParticipantTokens = useTokenCounter({
        messages: (viewAssets.chatMessages || []).filter(
            (m): m is ChatMessage => m.messageType === 'chat',
        ),
        interactionData,
        selectedLanguageModelId,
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

    const canDelete =
        (!isMultiplayerChat || mp.multiplayerSync.isHost || mp.multiplayerSync.isAdministrator) &&
        !isLoading;
    const safeMessages = useMemo(() => viewAssets.chatMessages || [], [viewAssets.chatMessages]);

    const maxContextTokens = useMemo(() => {
        if (!interactionData?.contexts?.length) return 0;
        let total = 0;
        for (const ctx of interactionData.contexts) {
            if (ctx.text) total += Math.ceil(ctx.text.length / 4);
        }
        return total;
    }, [interactionData]);

    const maxContextLength = useMemo(() => {
        if (activeLanguageModelStrategy) {
            let max = 0;
            for (const mid of activeLanguageModelStrategy.languageModelIds || []) {
                const m = allLanguageModels.find((x: LanguageModel) => x.id === mid);
                if (m && m.contextLength > max) max = m.contextLength;
            }
            return max || defaultContextLength;
        }
        if (selectedLanguageModelId) {
            const m = allLanguageModels.find(
                (x: LanguageModel) => x.id === selectedLanguageModelId,
            );
            return m?.contextLength || defaultContextLength;
        }
        return defaultContextLength;
    }, [activeLanguageModelStrategy, allLanguageModels, selectedLanguageModelId]);

    const parentInteractionDataId = interactionData?.parentInteractionDataId;
    const parentChatName = useMemo(() => {
        if (!parentInteractionDataId) return null;
        return (
            interactionShells.find((s: RawInteractionData) => s.id === parentInteractionDataId)
                ?.name ?? null
        );
    }, [parentInteractionDataId, interactionShells]);

    const committedMessages = useMemo(() => {
        let base = safeMessages.filter(
            (m): m is TextMessage => m.messageType === 'chat' || m.messageType === 'whisper',
        );
        if (localProtagonist) {
            base = base.filter((msg) => {
                if (msg.messageType === 'whisper') {
                    const w = msg as WhisperMessage;
                    return (
                        w.character.id === localProtagonist.id ||
                        w.targetCharacterIds.includes(localProtagonist.id)
                    );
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
            activeDecisionModelStrategy,
    );

    const timeUntilResetRef = useRef<number | undefined>(undefined);
    const [timeUntilReset, setTimeUntilReset] = useState<number | undefined>(undefined);

    useEffect(() => {
        if (!modelUsageData || !hasAnyActiveStrategy || modelUsageData.resetDuration <= 0) {
            timeUntilResetRef.current = undefined;
            return;
        }
        const compute = () =>
            Math.max(
                0,
                modelUsageData.resetDuration - (Date.now() - modelUsageData.lastResetTimestamp),
            );
        timeUntilResetRef.current = compute();
        const interval = setInterval(() => {
            timeUntilResetRef.current = compute();
            setTimeUntilReset(timeUntilResetRef.current);
        }, 1000);
        const raf = requestAnimationFrame(() => setTimeUntilReset(timeUntilResetRef.current));
        return () => {
            clearInterval(interval);
            cancelAnimationFrame(raf);
        };
    }, [modelUsageData, hasAnyActiveStrategy]);

    // ─── Load Steps (Ordered by entityType in types.ts) ──────────────
    const storeBootstrapped = isRuntimeReady || Boolean(runtimeLoadError);

    const loadSteps = useMemo<LoadStep[]>(
        () => [
            { id: 'session', label: 'Session Data', icon: '⚙️', done: sessionLoaded },
            {
                id: 'actions',
                label: 'Actions',
                icon: '⚡',
                done: storeBootstrapped && !actions.actionsLoading,
            },
            {
                id: 'characters',
                label: 'Characters',
                icon: entityIcons.character,
                done: storeBootstrapped,
            },
            {
                id: 'contexts',
                label: 'Contexts',
                icon: entityIcons.context,
                done: storeBootstrapped,
            },
            {
                id: 'locations',
                label: 'Locations',
                icon: entityIcons.location,
                done: storeBootstrapped,
            },
            {
                id: 'audioTracks',
                label: 'Audio Tracks',
                icon: entityIcons.audioTrack,
                done: storeBootstrapped,
            },
            {
                id: 'transports',
                label: 'Transports',
                icon: entityIcons.transport,
                done: storeBootstrapped,
            },
            { id: 'events', label: 'Events', icon: entityIcons.event, done: storeBootstrapped },
            {
                id: 'worlds',
                label: 'Worlds',
                icon: entityIcons.world,
                done: storeBootstrapped && !worlds.isLoading,
            },
            {
                id: 'promptBlocks',
                label: 'Prompt Blocks',
                icon: entityIcons.promptBlock,
                done: storeBootstrapped,
            },
            {
                id: 'chats',
                label: 'Chat Sessions',
                icon: entityIcons.interactionData,
                done: storeBootstrapped,
            },
            {
                id: 'models',
                label: 'Language Models',
                icon: entityIcons.languageModel,
                done: storeBootstrapped,
            },
            {
                id: 'textToSpeechModels',
                label: 'TTS Models',
                icon: entityIcons.textToSpeechModel,
                done: storeBootstrapped,
            },
            {
                id: 'speechToTextModels',
                label: 'STT Models',
                icon: entityIcons.speechToTextModel,
                done: storeBootstrapped,
            },
            {
                id: 'imageGenerationModels',
                label: 'Image Models',
                icon: entityIcons.imageGenerationModel,
                done: storeBootstrapped,
            },
            {
                id: 'videoGenerationModels',
                label: 'Video Models',
                icon: entityIcons.videoGenerationModel,
                done: storeBootstrapped,
            },
            {
                id: 'decisionModels',
                label: 'Decision Models',
                icon: entityIcons.decisionModel,
                done: storeBootstrapped,
            },
            {
                id: 'tokenSamplers',
                label: 'Token Samplers',
                icon: entityIcons.tokenSampler,
                done: storeBootstrapped,
            },
            {
                id: 'stopPatterns',
                label: 'Stop Patterns',
                icon: entityIcons.stopPattern,
                done: storeBootstrapped,
            },
            {
                id: 'summarizers',
                label: 'Summarizers',
                icon: entityIcons.summarizer,
                done: storeBootstrapped,
            },
            {
                id: 'retrievalConfigurations',
                label: 'Retrieval Configurations',
                icon: entityIcons.retrievalConfiguration,
                done: storeBootstrapped,
            },
            {
                id: 'applicationProgrammingInterfaceKeyContainers',
                label: 'API Key Containers',
                icon: entityIcons.applicationProgrammingInterfaceKeyContainer,
                done: storeBootstrapped,
            },
            {
                id: 'languageModelStrategies',
                label: 'LM Strategies',
                icon: entityIcons.languageModelStrategy,
                done: storeBootstrapped,
            },
            {
                id: 'textToSpeechModelStrategies',
                label: 'TTS Strategies',
                icon: entityIcons.textToSpeechModelStrategy,
                done: storeBootstrapped,
            },
            {
                id: 'speechToTextModelStrategies',
                label: 'STT Strategies',
                icon: entityIcons.speechToTextModelStrategy,
                done: storeBootstrapped,
            },
            {
                id: 'imageGenerationModelStrategies',
                label: 'Image Strategies',
                icon: entityIcons.imageGenerationModelStrategy,
                done: storeBootstrapped,
            },
            {
                id: 'videoGenerationModelStrategies',
                label: 'Video Strategies',
                icon: entityIcons.videoGenerationModelStrategy,
                done: storeBootstrapped,
            },
            {
                id: 'decisionModelStrategies',
                label: 'Decision Strategies',
                icon: entityIcons.decisionModelStrategy,
                done: storeBootstrapped,
            },
            {
                id: 'profiles',
                label: 'Profiles',
                icon: entityIcons.profile,
                done: storeBootstrapped,
            },
            {
                id: 'accounts',
                label: 'Accounts',
                icon: entityIcons.account,
                done: storeBootstrapped,
            },
            {
                id: 'multiplayerData',
                label: 'Multiplayer Data',
                icon: entityIcons.multiplayerData,
                done: storeBootstrapped && !multiplayerDatas.isLoading,
            },
            {
                id: 'folders',
                label: 'Folders',
                icon: entityIcons.entityFolder,
                done: storeBootstrapped,
            },
            { id: 'toolPermissions', label: 'Tool Permissions', icon: '🛡️', done: storeBootstrapped },
        ],
        [
            sessionLoaded,
            storeBootstrapped,
            actions.actionsLoading,
            worlds.isLoading,
            multiplayerDatas.isLoading,
        ],
    );

    const [isInitializing, setIsInitializing] = useState(true);
    const [isFadeOut, setIsFadeOut] = useState(false);
    const loadingStartedAtRef = useRef<number | null>(null);

    useEffect(() => {
        if (!isInitializing) return;
        if (!loadSteps.every((s: LoadStep) => s.done) || !activeChatRestored || !interactionData) {
            return;
        }

        const started = loadingStartedAtRef.current ?? Date.now();
        loadingStartedAtRef.current = started;
        const remaining = Math.max(0, 900 - (Date.now() - started));

        const timer = setTimeout(() => {
            setIsFadeOut(true);
            setTimeout(() => {
                setIsInitializing(false);
                setIsFadeOut(false);
            }, 300);
        }, remaining);

        return () => clearTimeout(timer);
    }, [loadSteps, isInitializing, activeChatRestored, interactionData]);

    const wrappedSaveEdit = useCallback(async () => {
        await messageActions.handleSaveEdit();
        if (isMultiplayerChat && editingId) {
            let editedNsfwAction: string | null | undefined = undefined;
            if (notSafeForWorkEngine.getIsEnabled()) {
                const latestData = useRuntimeStore.getState().interactionData;
                for (const msgs of Object.values(latestData?.interactionHistories || {})) {
                    const found = msgs.find((m) => m.id === editingId);
                    if (found) {
                        editedNsfwAction = found.characterNotSafeForWorkAction ?? null;
                        break;
                    }
                }
            }
            mp.multiplayerSync.broadcastMessageEdit(editingId, editDraft, editedNsfwAction);
        }
    }, [messageActions, isMultiplayerChat, mp.multiplayerSync, editingId, editDraft]);

    const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files ? Array.from(e.target.files) : [];
        if (files.length > 0) {
            setPendingFiles((prev) => [...prev, ...files]);
            addToast(`${files.length} file${files.length !== 1 ? 's' : ''} attached.`);
        }
        requestAnimationFrame(() => {
            if (fileInputRef.current) fileInputRef.current.value = '';
        });
    };

    const handleInstantSendFiles = useCallback(
        (files: File[]) => {
            if (!files.length) return;
            setFocusedMessageId(null);
            void sendMessage('', files);
            requestAnimationFrame(() => {
                scrollToBottom(true);
            });
        },
        [sendMessage, scrollToBottom],
    );

    const handleSend = useCallback(
        (overrideText?: string) => {
            const textToSend = overrideText !== undefined ? overrideText : inputText;
            const filesToSend = pendingFiles;
            if (!textToSend && !filesToSend.length) return;
            setFocusedMessageId(null);
            if (overrideText === undefined) {
                setInputText('');
                setHasTypedDraft(false);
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
        },
        [inputText, pendingFiles, sendMessage, scrollToBottom],
    );

    const handleSendRef = useRef(handleSend);
    useEffect(() => {
        handleSendRef.current = handleSend;
    }, [handleSend]);

    const isSessionModalOpen = Boolean(
        modals.interactionDataList?.isOpen ||
            modals.alternateTimelines?.isOpen ||
            modals.superSearch?.isOpen ||
            pendingToolPermissionRequest,
    );

    const narrationBehaviour =
        interactionData?.profile?.textGenerationBehaviourOnNarration ?? 'wait';

    useEffect(() => {
        const sttEngine = getSpeechToTextModelEngine();
        const isAiTurnActive = Boolean(isLoading || isNarrating);
        const allowBargeIn = isAiTurnActive && narrationBehaviour !== 'continue';
        sttEngine.setBargeInMode(allowBargeIn);
        sttEngine.setPaused(isSessionModalOpen || (isAiTurnActive && !allowBargeIn));
    }, [isLoading, isNarrating, isSessionModalOpen, narrationBehaviour]);

    // Video chat has no text box, so Enter also interrupts while no control has the focus.
    useEffect(() => {
        if (isSessionModalOpen) return;
        const handleEnter = (e: KeyboardEvent) => {
            if (e.key !== 'Enter' || e.shiftKey || e.repeat || e.isComposing) return;
            if (e.target === document.body && interruptSpeech(false)) e.preventDefault();
        };
        window.addEventListener('keydown', handleEnter);
        return () => window.removeEventListener('keydown', handleEnter);
    }, [isSessionModalOpen, interruptSpeech]);

    const isAutoSpeechEnabled =
        isVideoChatMode || Boolean(interactionData?.profile?.enableAutoSpeechDetection);

    useEffect(() => {
        manuallyStoppedAutoRef.current = false;
    }, [
        isAutoSpeechEnabled,
        isVideoChatMode,
        interactionData?.profile?.id,
        selectedSpeechToTextModelId,
        selectedSpeechToTextModelStrategyId,
        session.selectedSpeechToTextModel?.id,
        activeSpeechToTextModelStrategy?.id,
    ]);

    const startAutoSpeech = useCallback(async () => {
        const profile = interactionData?.profile;
        const currentViewMode = useRuntimeStore.getState().viewMode;
        const allowAuto =
            currentViewMode === 'video chat' || Boolean(profile?.enableAutoSpeechDetection);
        if (!allowAuto) return false;

        const actThreshold = profile?.speechVolumeActivationThreshold ?? 15;
        const silThreshold = profile?.speechSilenceVolumeActivationThreshold ?? 8;
        const silenceMs = profile?.speechSilenceThresholdMs ?? 1500;
        const vadProbThreshold = profile?.voiceActivityProbabilityThreshold ?? 0.6;
        const vadDevice = profile?.voiceActivityDetectionDeviceType ?? 'auto';

        const onPartial = (partialText: string) => {
            if (useRuntimeStore.getState().viewMode !== 'video chat') {
                setInputText((prev) => prev + (prev ? ' ' : '') + partialText);
            }
        };

        const onAutoSend = (finalText: string) => {
            if (useRuntimeStore.getState().viewMode !== 'video chat') {
                setInputText('');
                setHasTypedDraft(false);
            }
            if (finalText && finalText.length > 0) {
                handleSendRef.current(finalText);
            }
        };

        const autoOptions = {
            volumeActivationThresholdPercent: actThreshold,
            silenceVolumeActivationThresholdPercent: silThreshold,
            silenceThresholdMs: silenceMs,
            voiceActivityProbabilityThreshold: vadProbThreshold,
            vadDevicePreference: vadDevice,
        };

        const strategyEngine = resolveActiveSttStrategyEngine();
        if (strategyEngine) {
            const started = await strategyEngine.startAutoListening(
                onPartial,
                onAutoSend,
                autoOptions,
            );
            if (started) return true;
            if (!getSpeechToTextModelEngine().getContext()) return false;
        }

        return getSpeechToTextModelEngine().startAutoListening(
            onPartial,
            onAutoSend,
            autoOptions,
        );
    }, [interactionData?.profile]);

    useEffect(() => {
        if (isInitializing || !activeChatRestored) return;
        const profile = interactionData?.profile;
        const stt = getSpeechToTextModelEngine();
        const hasSttConfigured = Boolean(
            session.selectedSpeechToTextModel ||
                activeSpeechToTextModelStrategy ||
                selectedSpeechToTextModelId ||
                selectedSpeechToTextModelStrategyId,
        );

        if (isAutoSpeechEnabled && (isVideoChatMode || profile) && hasSttConfigured) {
            if (stt.getIsAutoListening()) {
                const strategyEngine = resolveActiveSttStrategyEngine();
                if (strategyEngine) {
                    void strategyEngine.selectSpeechToTextModelForRequest();
                }
                stt.updateAutoOptions({
                    volumeActivationThresholdPercent: profile?.speechVolumeActivationThreshold ?? 15,
                    silenceVolumeActivationThresholdPercent:
                        profile?.speechSilenceVolumeActivationThreshold ?? 8,
                    silenceThresholdMs: profile?.speechSilenceThresholdMs ?? 1500,
                    voiceActivityProbabilityThreshold:
                        profile?.voiceActivityProbabilityThreshold ?? 0.6,
                    vadDevicePreference: profile?.voiceActivityDetectionDeviceType ?? 'auto',
                    transcribeBufferOverride: strategyEngine
                        ? (buffer) => strategyEngine.transcribeBuffer(buffer)
                        : null,
                });
                return;
            }
            const canReplaceManualRecording =
                isVideoChatMode && !stt.getIsAutoListening() && stt.getStatus() === 'recording';
            if (
                !manuallyStoppedAutoRef.current &&
                (stt.getStatus() === 'idle' || canReplaceManualRecording)
            ) {
                startAutoSpeech().then((started) => {
                    if (!started) manuallyStoppedAutoRef.current = true;
                });
            }
        } else if (stt.getIsAutoListening()) {
            const strategyEngine = resolveActiveSttStrategyEngine();
            if (strategyEngine) {
                strategyEngine.cancelRecording();
            } else {
                stt.cancelRecording();
            }
        }
    }, [
        isInitializing,
        activeChatRestored,
        isAutoSpeechEnabled,
        isVideoChatMode,
        interactionData?.profile,
        session.selectedSpeechToTextModel,
        activeSpeechToTextModelStrategy,
        selectedSpeechToTextModelId,
        selectedSpeechToTextModelStrategyId,
        startAutoSpeech,
    ]);

    const handleToggleMic = useCallback(async () => {
        if (isMicLoading || isTranscribing) return;
        const stt = getSpeechToTextModelEngine();
        const strategyEngine = resolveActiveSttStrategyEngine();

        if (isListening) {
            manuallyStoppedAutoRef.current = true;
            if (strategyEngine) {
                strategyEngine.cancelRecording();
            } else {
                stt.cancelRecording();
            }
            return;
        }

        if (isRecording) {
            const wasAuto = stt.getIsAutoListening();
            if (wasAuto) {
                manuallyStoppedAutoRef.current = true;
            }
            const finalText = strategyEngine
                ? await strategyEngine.stopRecording()
                : await stt.stopRecording();
            if (
                useRuntimeStore.getState().viewMode === 'video chat' &&
                wasAuto &&
                finalText &&
                finalText.length > 0
            ) {
                handleSendRef.current(finalText);
            }
            return;
        }

        const profile = interactionData?.profile;
        const isAuto =
            useRuntimeStore.getState().viewMode === 'video chat' ||
            (profile?.enableAutoSpeechDetection ?? false);
        if (isAuto) {
            manuallyStoppedAutoRef.current = false;
            const started = await startAutoSpeech();
            if (!started) {
                addToast('Failed to start voice activity detection.', 'error');
                return;
            }
            addToast('🎙️ Hands-free listening active...', 'info');
        } else {
            const onPartial = (text: string) => {
                if (useRuntimeStore.getState().viewMode === 'video chat') {
                    if (text && text.length > 0) {
                        handleSendRef.current(text);
                    }
                } else {
                    setInputText((prev) => prev + (prev ? ' ' : '') + text);
                }
            };

            let started = false;
            if (strategyEngine) {
                started = await strategyEngine.startRecording(onPartial);
                if (!started && stt.getContext()) {
                    started = await stt.startRecording(onPartial);
                }
            } else {
                started = await stt.startRecording(onPartial);
            }

            if (!started) {
                addToast('Failed to start voice input.', 'error');
                return;
            }
        }
    }, [
        isListening,
        isRecording,
        isMicLoading,
        isTranscribing,
        interactionData?.profile,
        startAutoSpeech,
        addToast,
    ]);

    const isRunningInTauri =
        typeof window !== 'undefined' &&
        Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__);

    const isOfficialWebDemo =
        typeof window !== 'undefined' &&
        window.location.hostname === 'aqwamcreates.github.io' &&
        /^\/LoreReactor(\/|$)/i.test(window.location.pathname);

    const [isDownloadOpen, setIsDownloadOpen] = useState(false);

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
                } catch (error) {
                    console.warn('[App] Failed to toggle fullscreen:', error);
                }
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isRunningInTauri]);

    useEffect(() => {
        if (!isRunningInTauri) return;
        WebviewWindow.getByLabel('companion-overlay')
            .then((win) => {
                if (win) {
                    win.isVisible()
                        .then((visible) => setIsOverlayOpen(visible))
                        .catch((error) => console.debug('[App] Could not read companion overlay visibility:', error));
                }
            })
            .catch((error) => console.debug('[App] Could not look up the companion overlay window:', error));
    }, [isRunningInTauri]);

    const handleToggleOverlay = async () => {
        if (!isRunningInTauri) {
            addToast(
                'Companion overlay is only available in the PC application version',
                'info',
            );
            return;
        }

        try {
            const win = await WebviewWindow.getByLabel('companion-overlay');
            if (!win) {
                setIsOverlayOpen(false);
                addToast('Overlay window was destroyed. Restart the app.', 'error');
                return;
            }
            if ((await win.isVisible()) && !(await win.isMinimized())) {
                await win.hide();
                setIsOverlayOpen(false);
                return;
            }
            await win.unminimize();
            await win.show();
            const pos = await win.outerPosition();
            const size = await win.outerSize();
            const x = pos.x + size.width / 2;
            const y = pos.y + 20;
            const reachable = (await availableMonitors()).some(
                (m) =>
                    x >= m.position.x &&
                    x < m.position.x + m.size.width &&
                    y >= m.position.y &&
                    y < m.position.y + m.size.height,
            );
            if (!reachable) await win.center();
            await win.setFocus();
            setIsOverlayOpen(true);
        } catch (err) {
            console.warn('[App] Tauri overlay toggle failed:', err);
            addToast('Could not toggle the companion overlay.', 'error');
        }
    };

    const handleChangeViewMode = useCallback(
        (newMode: viewMode) => {
            suppressAutoScrollRef.current = true;
            setViewMode(newMode);
            suppressAutoScrollRef.current = false;
        },
        [setViewMode],
    );

    const handleImportComplete = useCallback(() => {
        getLanguageModelEngine().clearTokenCache();
        void useRuntimeStore.getState().refreshInteractionShells();
    }, []);

    const handleForceFirstMessage = useCallback(
        async (char: Character) => {
            if (!interactionData || mp.isMultiplayerClient) return;
            const text = getCharacterStarterMessage(char);
            let notSafeForWorkAct: string | undefined = undefined;
            if (notSafeForWorkEngine.getIsEnabled() && text.trim()) {
                notSafeForWorkAct = (await notSafeForWorkEngine.analyze(text)) ?? undefined;
            }
            const latestData = useRuntimeStore.getState().interactionData || interactionData;
            const msg = createMessage(char, {
                text,
                characterNotSafeForWorkAction: notSafeForWorkAct,
                interactionData: latestData,
            }) as ChatMessage;
            const updated = addMessageToInteractionData(latestData, msg);
            setInteractionData(updated);
            addToast(`Sent first message as ${char.name}`, 'success');
            if (isMultiplayerChat && mp.multiplayerSync.isConnected) {
                handleBroadcastMessage({ ...msg, doNotRespond: true });
            }
        },
        [
            interactionData,
            mp.isMultiplayerClient,
            addToast,
            setInteractionData,
            isMultiplayerChat,
            mp.multiplayerSync.isConnected,
            handleBroadcastMessage,
        ],
    );

    const handleSendCustom = useCallback(
        async (char: Character, text: string) => {
            if (!interactionData || mp.isMultiplayerClient) return;
            let notSafeForWorkAct: string | undefined = undefined;
            if (notSafeForWorkEngine.getIsEnabled() && text.trim()) {
                const charLocId = getCurrentLocationId(interactionData, char) || 'global';
                const locMsgs =
                    interactionData.interactionHistories[charLocId] ||
                    interactionData.interactionHistories['global'] ||
                    [];
                const recentCoLocatedText = locMsgs
                    .filter(
                        (m): m is TextMessage =>
                            m.messageType === 'chat' || m.messageType === 'whisper',
                    )
                    .slice(-2)
                    .map((m) => m.text)
                    .filter(Boolean)
                    .join('\n');
                notSafeForWorkAct =
                    (await notSafeForWorkEngine.analyze(
                        text,
                        recentCoLocatedText || undefined,
                    )) ?? undefined;
            }
            const latestData = useRuntimeStore.getState().interactionData || interactionData;
            const msg = createMessage(char, {
                text,
                characterNotSafeForWorkAction: notSafeForWorkAct,
                interactionData: latestData,
            }) as ChatMessage;
            const updated = addMessageToInteractionData(latestData, msg);
            setInteractionData(updated);
            addToast(`Sent message as ${char.name}`, 'success');
            if (isMultiplayerChat && mp.multiplayerSync.isConnected) {
                handleBroadcastMessage(msg);
            }
        },
        [
            interactionData,
            mp.isMultiplayerClient,
            addToast,
            setInteractionData,
            isMultiplayerChat,
            mp.multiplayerSync.isConnected,
            handleBroadcastMessage,
        ],
    );

    const handleInjectCustom = useCallback(
        async (char: Character, text: string) => {
            if (!interactionData || mp.isMultiplayerClient) return;
            let notSafeForWorkAct: string | undefined = undefined;
            if (notSafeForWorkEngine.getIsEnabled() && text.trim()) {
                const charLocId = getCurrentLocationId(interactionData, char) || 'global';
                const locMsgs =
                    interactionData.interactionHistories[charLocId] ||
                    interactionData.interactionHistories['global'] ||
                    [];
                const recentCoLocatedText = locMsgs
                    .filter(
                        (m): m is TextMessage =>
                            m.messageType === 'chat' || m.messageType === 'whisper',
                    )
                    .slice(-2)
                    .map((m) => m.text)
                    .filter(Boolean)
                    .join('\n');
                notSafeForWorkAct =
                    (await notSafeForWorkEngine.analyze(
                        text,
                        recentCoLocatedText || undefined,
                    )) ?? undefined;
            }
            const latestData = useRuntimeStore.getState().interactionData || interactionData;
            const msg = createMessage(char, {
                text,
                characterNotSafeForWorkAction: notSafeForWorkAct,
                interactionData: latestData,
            }) as ChatMessage;
            const updated = addMessageToInteractionData(latestData, msg);
            setInteractionData(updated);
            addToast(`Injected message as ${char.name}`, 'success');
            if (isMultiplayerChat && mp.multiplayerSync.isConnected) {
                handleBroadcastMessage({ ...msg, doNotRespond: true });
            }
        },
        [
            interactionData,
            mp.isMultiplayerClient,
            addToast,
            setInteractionData,
            isMultiplayerChat,
            mp.multiplayerSync.isConnected,
            handleBroadcastMessage,
        ],
    );

    const handleInjectFirst = useCallback(
        async (char: Character) => {
            if (!interactionData || mp.isMultiplayerClient) return;
            const text = getCharacterStarterMessage(char);
            let notSafeForWorkAct: string | undefined = undefined;
            if (notSafeForWorkEngine.getIsEnabled() && text.trim()) {
                notSafeForWorkAct = (await notSafeForWorkEngine.analyze(text)) ?? undefined;
            }
            const latestData = useRuntimeStore.getState().interactionData || interactionData;
            const msg = createMessage(char, {
                text,
                characterNotSafeForWorkAction: notSafeForWorkAct,
                interactionData: latestData,
            }) as ChatMessage;
            const updated = addMessageToInteractionData(latestData, msg);
            setInteractionData(updated);
            addToast(`Injected first message as ${char.name}`, 'success');
            if (isMultiplayerChat && mp.multiplayerSync.isConnected) {
                handleBroadcastMessage({ ...msg, doNotRespond: true });
            }
        },
        [
            interactionData,
            mp.isMultiplayerClient,
            addToast,
            setInteractionData,
            isMultiplayerChat,
            mp.multiplayerSync.isConnected,
            handleBroadcastMessage,
        ],
    );

    const onDeleteInteractionDataForModals = useCallback(
        (id: string) => {
            void interactionDataOperations.handleDeleteInteractionData(
                { stopPropagation: () => {} } as React.MouseEvent,
                id,
            );
        },
        [interactionDataOperations],
    );

    const handleRenameInteractionData = useCallback(
        async (id: string, name: string) => {
            const store = useRuntimeStore.getState();
            const currentInteractionData = store.interactionData;
            const loaded =
                currentInteractionData?.id === id
                    ? currentInteractionData
                    : await loadRawInteractionData(id, store.assets.characters);

            if (!loaded) {
                addToast('Chat not found.', 'error');
                return;
            }

            const updated = { ...loaded, name, lastUpdatedTimestamp: Date.now() };
            await saveRawInteractionData(updated);
            await store.refreshInteractionShells();

            if (currentInteractionData?.id === id) {
                store.setInteractionData(updated);
            }
            addToast(`Renamed to "${name}"`, 'success');
        },
        [addToast],
    );

    const handleNavigateToBranchSource = useCallback(async () => {
        if (!parentInteractionDataId) return;
        await interactionDataOperations.handleSwitchInteractionData(parentInteractionDataId);
    }, [parentInteractionDataId, interactionDataOperations]);

    const handleLoadWorlds = useCallback(
        async (activeWorlds: World[]) => {
            if (!interactionData) return;

            const prevWorldIds: string[] = interactionData?.worldIds || [];
            const prevWorlds = allWorlds.filter((w: World) => prevWorldIds.includes(w.id));

            const prevWorldCharIds = new Set(prevWorlds.flatMap((w) => w.characterIds || []));
            const prevWorldCtxIds = new Set(prevWorlds.flatMap((w) => w.contextIds || []));
            const prevWorldLocIds = new Set(prevWorlds.flatMap((w) => w.locationIds || []));
            const prevWorldAudioIds = new Set(prevWorlds.flatMap((w) => w.audioTrackIds || []));
            const prevWorldTransportIds = new Set(prevWorlds.flatMap((w) => w.transportIds || []));
            const prevWorldEventIds = new Set(prevWorlds.flatMap((w) => w.eventIds || []));

            const nextWorldIds = activeWorlds.map((w) => w.id);
            const nextWorldCharIds = new Set(activeWorlds.flatMap((w) => w.characterIds || []));
            const nextWorldCtxIds = new Set(activeWorlds.flatMap((w) => w.contextIds || []));
            const nextWorldLocIds = new Set(activeWorlds.flatMap((w) => w.locationIds || []));
            const nextWorldAudioIds = new Set(activeWorlds.flatMap((w) => w.audioTrackIds || []));
            const nextWorldTransportIds = new Set(
                activeWorlds.flatMap((w) => w.transportIds || []),
            );
            const nextWorldEventIds = new Set(activeWorlds.flatMap((w) => w.eventIds || []));

            const retainedParticipants = (interactionData.participants || []).filter((p) => {
                if (prevWorldCharIds.has(p.id)) return nextWorldCharIds.has(p.id);
                return true;
            });
            const existingParticipantIds = new Set(retainedParticipants.map((p) => p.id));
            const missingWorldCharIds = Array.from(nextWorldCharIds).filter(
                (id) => !existingParticipantIds.has(id),
            );
            const newCharsToAdd = (
                await Promise.all(
                    missingWorldCharIds.map(async (id) => {
                        const shell = allCharacters.find((c) => c.id === id);
                        if (!shell) return null;
                        return (await loadFullCharacter(id)) || shell;
                    }),
                )
            ).filter((c): c is Character => Boolean(c));
            const mergedParticipants = [...retainedParticipants, ...newCharsToAdd];

            const retainedContexts = (interactionData.contexts || []).filter((c) => {
                if (prevWorldCtxIds.has(c.id)) return nextWorldCtxIds.has(c.id);
                return true;
            });
            const existingContextIds = new Set(retainedContexts.map((c) => c.id));
            const newContextsToAdd = Array.from(nextWorldCtxIds)
                .filter((id) => !existingContextIds.has(id))
                .map((id) => allContexts.find((c) => c.id === id))
                .filter((c): c is Context => Boolean(c));
            const mergedContexts = [...retainedContexts, ...newContextsToAdd];

            const retainedLocations = (interactionData.locations || []).filter((l) => {
                if (prevWorldLocIds.has(l.id)) return nextWorldLocIds.has(l.id);
                return true;
            });
            const existingLocationIds = new Set(retainedLocations.map((l) => l.id));
            const newLocsToAdd = Array.from(nextWorldLocIds)
                .filter((id) => !existingLocationIds.has(id))
                .map((id) => allLocations.find((l) => l.id === id))
                .filter((l): l is Location => Boolean(l));
            const mergedLocations = [...retainedLocations, ...newLocsToAdd];

            const retainedAudio = (interactionData.audioTracks || []).filter((t) => {
                if (prevWorldAudioIds.has(t.id)) return nextWorldAudioIds.has(t.id);
                return true;
            });
            const existingAudioIds = new Set(retainedAudio.map((t) => t.id));
            const newAudiosToAdd = Array.from(nextWorldAudioIds)
                .filter((id) => !existingAudioIds.has(id))
                .map((id) => allAudioTracks.find((t) => t.id === id))
                .filter((t): t is AudioTrack => Boolean(t));
            const mergedAudioTracks = [...retainedAudio, ...newAudiosToAdd];

            const retainedTransports = (interactionData.transports || []).filter((t) => {
                if (prevWorldTransportIds.has(t.id)) return nextWorldTransportIds.has(t.id);
                return true;
            });
            const existingTransportIds = new Set(retainedTransports.map((t) => t.id));
            const newTransportsToAdd = Array.from(nextWorldTransportIds)
                .filter((id) => !existingTransportIds.has(id))
                .map((id) => allTransports.find((t) => t.id === id))
                .filter((t): t is Transport => Boolean(t));
            const mergedTransports = [...retainedTransports, ...newTransportsToAdd];

            const retainedEvents = (interactionData.events || []).filter((e) => {
                if (prevWorldEventIds.has(e.id)) return nextWorldEventIds.has(e.id);
                return true;
            });
            const existingEventIds = new Set(retainedEvents.map((e) => e.id));
            const newEventsToAdd = Array.from(nextWorldEventIds)
                .filter((id) => !existingEventIds.has(id))
                .map((id) => allEvents.find((e) => e.id === id))
                .filter((e): e is Event => Boolean(e));
            const mergedEvents = [...retainedEvents, ...newEventsToAdd];

            let mergedProfile = interactionData.profile;
            const activeProfileId = activeWorlds.find((w) => w.profileId)?.profileId;
            if (activeProfileId) {
                mergedProfile =
                    allProfiles.find((p) => p.id === activeProfileId) || mergedProfile;
            } else if (
                prevWorlds.some((w) => w.profileId && w.profileId === interactionData.profile?.id)
            ) {
                mergedProfile = undefined;
            }

            let mergedProtagonistIds = interactionData.protagonistIds || [];
            const participantIdSet = new Set(mergedParticipants.map((p) => p.id));
            mergedProtagonistIds = mergedProtagonistIds.filter((id) => participantIdSet.has(id));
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
                mp.multiplayerSync.broadcastStateSync?.({
                    participants: updated.participants,
                    contexts: updated.contexts,
                    locations: updated.locations,
                    audioTracks: updated.audioTracks,
                    transports: updated.transports,
                    events: updated.events,
                    profile: updated.profile,
                });
            }
        },
        [
            interactionData,
            allWorlds,
            allCharacters,
            loadFullCharacter,
            allContexts,
            allLocations,
            allAudioTracks,
            allTransports,
            allEvents,
            allProfiles,
            setInteractionData,
            canBroadcastState,
            mp.multiplayerSync,
        ],
    );

    const handleMoveProtagonist = useCallback(
        async (location: Location) => {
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
            const isAdjacent = reachable.some((l) => l.id === location.id);
            if (!isAdjacent) {
                if (isLocationLocked(interactionData, location.id)) {
                    addToast(`Location "${location.name}" is locked.`, 'error');
                } else {
                    addToast(
                        `Location "${location.name}" is not adjacent to current location.`,
                        'error',
                    );
                }
                return;
            }
            modals.locationList.onClose();
            await sendMessage(`/move location_id="${location.id}"`);
        },
        [interactionData, localProtagonist, addToast, modals.locationList, sendMessage],
    );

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
    const isHeaderAutoHidden =
        activeViewDef.autoHideChromeOnIdle && !shouldLockHeaderVisible && !isHeaderHovered;
    const isDockAutoHidden = autoHidesDock && !shouldLockDockVisible && !isDockHovered;
    const isCursorAutoHidden =
        activeViewDef.autoHideChromeOnIdle &&
        isCursorIdle &&
        isHeaderAutoHidden &&
        isDockAutoHidden;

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
    ]
        .filter(Boolean)
        .join(' ');

    // ─── Companion State Snapshot (Reads Strictly from viewAssets & useRuntimeStore) ───
    const companionPortraitState = useMemo(() => {
        const protagonistId = localProtagonist?.id ?? interactionData?.protagonistIds?.[0];
        const companionChar =
            interactionData?.participants?.find((p: Character) => p.id !== protagonistId) ||
            interactionData?.participants?.find(
                (p: Character) => p.id !== currentCharacter?.id,
            ) ||
            null;

        let activeChar = companionChar;
        let isUser = false;
        let activeMsgId: string | null = null;

        if (isLoading && session.streamingCharacter) {
            activeChar = session.streamingCharacter;
            isUser = protagonistId ? session.streamingCharacter.id === protagonistId : false;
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

        let avatarUrl: string | null = null;
        if (avatarChar && avatarChar.id !== protagonistId) {
            const cache = viewAssets.portraitUrlCache;
            if (isStreamingCompanion) {
                avatarUrl =
                    viewAssets.streamingPortraitUrl ?? cache.get(`${avatarChar.id}`) ?? null;
            } else {
                avatarUrl =
                    cache.get(`${avatarChar.id}`) ??
                    (activeMsgId && !isUser ? cache.get(activeMsgId) ?? null : null);
            }
        }

        return {
            avatarUrl,
            charName: activeChar?.name || companionChar?.name || 'Companion',
            isUser,
            activeMsgId,
        };
    }, [
        localProtagonist,
        interactionData,
        currentCharacter,
        isLoading,
        session.streamingCharacter,
        viewAssets.chatMessages,
        viewAssets.portraitUrlCache,
        viewAssets.streamingPortraitUrl,
    ]);

    const getCompanionStateSnapshot = useCallback(() => {
        const { avatarUrl, charName, isUser, activeMsgId } = companionPortraitState;
        const runtimeSnapshot = useRuntimeStore.getState();

        return {
            avatarUrl,
            charName,
            isUser,
            isLoading,
            streamingText: streamingText || '',
            streamingCharacter: session.streamingCharacter || null,
            locationBackgroundUrl: avatarUrl ? viewAssets.locationBackgroundUrl : null,
            allActions: runtimeSnapshot.actions || {},
            allCharacters: runtimeSnapshot.assets.characters,
            allContexts: runtimeSnapshot.assets.contexts,
            allLocations: runtimeSnapshot.assets.locations,
            allAudioTracks: runtimeSnapshot.assets.audioTracks,
            allTransports: runtimeSnapshot.assets.transports,
            allEvents: runtimeSnapshot.assets.events,
            allWorlds: runtimeSnapshot.assets.worlds,
            allPromptBlocks: runtimeSnapshot.assets.promptBlocks,
            interactionData,
            allLanguageModels: runtimeSnapshot.assets.languageModels,
            allTextToSpeechModels: runtimeSnapshot.assets.textToSpeechModels,
            allSpeechToTextModels: runtimeSnapshot.assets.speechToTextModels,
            allImageGenerationModels: runtimeSnapshot.assets.imageGenerationModels,
            allVideoGenerationModels: runtimeSnapshot.assets.videoGenerationModels,
            allDecisionModels: runtimeSnapshot.assets.decisionModels,
            selectedModelId: selectedLanguageModelId,
            selectedLanguageModelId,
            selectedTextToSpeechModelId,
            selectedSpeechToTextModelId,
            selectedImageGenerationModelId,
            selectedVideoGenerationModelId,
            selectedDecisionModelId,
            runningDecisionModels: runtimeSnapshot.runningDecisionModels,
            runningSpeechToTextModels: runtimeSnapshot.runningSpeechToTextModels,
            modelUsageData: runtimeSnapshot.modelUsageData,
            allTokenSamplers: runtimeSnapshot.assets.tokenSamplers,
            allStopPatterns: runtimeSnapshot.assets.stopPatterns,
            allSummarizers: runtimeSnapshot.assets.summarizers,
            allRetrievalConfigurations: runtimeSnapshot.assets.retrievalConfigurations,
            allApplicationProgrammingInterfaceKeyContainers:
                runtimeSnapshot.assets.apiKeyContainers,
            selectedApplicationProgrammingInterfaceKeyContainerId: selectedApiKeyContainerId,
            allLanguageModelStrategies: runtimeSnapshot.assets.languageModelStrategies,
            allTextToSpeechModelStrategies: runtimeSnapshot.assets.textToSpeechModelStrategies,
            allSpeechToTextModelStrategies: runtimeSnapshot.assets.speechToTextModelStrategies,
            allImageGenerationModelStrategies:
                runtimeSnapshot.assets.imageGenerationModelStrategies,
            allVideoGenerationModelStrategies:
                runtimeSnapshot.assets.videoGenerationModelStrategies,
            allDecisionModelStrategies: runtimeSnapshot.assets.decisionModelStrategies,
            selectedLanguageModelStrategyId,
            selectedTextToSpeechModelStrategyId,
            selectedSpeechToTextModelStrategyId,
            selectedImageGenerationModelStrategyId,
            selectedVideoGenerationModelStrategyId,
            selectedDecisionModelStrategyId,
            allProfiles: runtimeSnapshot.assets.profiles,
            activeProfileId: interactionData?.profile?.id || null,
            allAccounts: runtimeSnapshot.assets.accounts,
            allMultiplayerData: runtimeSnapshot.assets.multiplayerData,
            localProtagonist,
            allMemories: (runtimeSnapshot.assets as { memories?: Memory[] }).memories,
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
        selectedLanguageModelId,
        selectedTextToSpeechModelId,
        selectedSpeechToTextModelId,
        selectedImageGenerationModelId,
        selectedVideoGenerationModelId,
        selectedDecisionModelId,
        selectedApiKeyContainerId,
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

    const {
        toggleLanguageModelLoad,
        toggleTextToSpeechModelLoad,
        toggleSpeechToTextModelLoad,
        toggleImageGenerationModelLoad,
        toggleVideoGenerationModelLoad,
        toggleDecisionModelLoad,
    } = modelRuntime;

    const {
        handleActivateLanguageModelStrategy,
        handleActivateTextToSpeechModelStrategy,
        handleActivateSpeechToTextModelStrategy,
        handleActivateImageGenerationModelStrategy,
        handleActivateVideoGenerationModelStrategy,
        handleActivateDecisionModelStrategy,
    } = entityToggles;

    useEffect(() => {
        const channel = new BroadcastChannel('lorereactor-companion-sync');
        companionChannelRef.current = channel;

        const modelSelectHandlers: Record<
            string,
            {
                setModelId: (id: string | null) => void;
                toggleLoad: (id: string) => void;
                deactivateStrategy: (id: string | null) => void;
            }
        > = {
            SELECT_MODEL: {
                setModelId: setSelectedLanguageModelId,
                toggleLoad: toggleLanguageModelLoad,
                deactivateStrategy: handleActivateLanguageModelStrategy,
            },
            SELECT_TEXT_TO_SPEECH_MODEL: {
                setModelId: setSelectedTextToSpeechModelId,
                toggleLoad: toggleTextToSpeechModelLoad,
                deactivateStrategy: handleActivateTextToSpeechModelStrategy,
            },
            SELECT_SPEECH_TO_TEXT_MODEL: {
                setModelId: setSelectedSpeechToTextModelId,
                toggleLoad: toggleSpeechToTextModelLoad,
                deactivateStrategy: handleActivateSpeechToTextModelStrategy,
            },
            SELECT_IMAGE_GENERATION_MODEL: {
                setModelId: setSelectedImageGenerationModelId,
                toggleLoad: toggleImageGenerationModelLoad,
                deactivateStrategy: handleActivateImageGenerationModelStrategy,
            },
            SELECT_VIDEO_GENERATION_MODEL: {
                setModelId: setSelectedVideoGenerationModelId,
                toggleLoad: toggleVideoGenerationModelLoad,
                deactivateStrategy: handleActivateVideoGenerationModelStrategy,
            },
            SELECT_DECISION_MODEL: {
                setModelId: setSelectedDecisionModelId,
                toggleLoad: toggleDecisionModelLoad,
                deactivateStrategy: handleActivateDecisionModelStrategy,
            },
        };

        const strategySelectHandlers: Record<
            string,
            {
                activateStrategy: (id: string | null) => void;
                clearModelId: (id: string | null) => void;
            }
        > = {
            SELECT_LANGUAGE_MODEL_STRATEGY: {
                activateStrategy: handleActivateLanguageModelStrategy,
                clearModelId: setSelectedLanguageModelId,
            },
            SELECT_TEXT_TO_SPEECH_MODEL_STRATEGY: {
                activateStrategy: handleActivateTextToSpeechModelStrategy,
                clearModelId: setSelectedTextToSpeechModelId,
            },
            SELECT_SPEECH_TO_TEXT_MODEL_STRATEGY: {
                activateStrategy: handleActivateSpeechToTextModelStrategy,
                clearModelId: setSelectedSpeechToTextModelId,
            },
            SELECT_IMAGE_GENERATION_MODEL_STRATEGY: {
                activateStrategy: handleActivateImageGenerationModelStrategy,
                clearModelId: setSelectedImageGenerationModelId,
            },
            SELECT_VIDEO_GENERATION_MODEL_STRATEGY: {
                activateStrategy: handleActivateVideoGenerationModelStrategy,
                clearModelId: setSelectedVideoGenerationModelId,
            },
            SELECT_DECISION_MODEL_STRATEGY: {
                activateStrategy: handleActivateDecisionModelStrategy,
                clearModelId: setSelectedDecisionModelId,
            },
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
            } else if (msgType === 'DRAFT_EDIT') {
                chatSessionCoordinator.noteDraftEdit(Boolean(e.data.hasDraft));
            } else if (msgType === 'SEND_MESSAGE' && e.data?.text !== undefined) {
                const convertedFiles = Array.isArray(e.data.files)
                    ? e.data.files
                          .map(dataUrlPayloadToFile)
                          .filter((f: File | null): f is File => f !== null)
                    : [];
                void sendMessage(e.data.text, convertedFiles);
            } else if (msgType === 'INTERJECT_ACTION' && e.data?.label) {
                const protagonistId = localProtagonist?.id ?? interactionData?.protagonistIds?.[0];
                const companionChar =
                    interactionData?.participants?.find(
                        (p: Character) => p.id !== protagonistId,
                    ) ||
                    interactionData?.participants?.find(
                        (p: Character) => p.id !== currentCharacter?.id,
                    ) ||
                    null;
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
                saveProfile(e.data.profile)
                    .then((ok) => {
                        if (ok) {
                            addToast('Profile updated from overlay.', 'success');
                        } else {
                            addToast('Failed to update profile from overlay.', 'error');
                        }
                    })
                    .catch(() => {
                        addToast('Failed to update profile from overlay.', 'error');
                    });
            } else if (msgType === 'ACTIVATE_PROFILE' && e.data?.profileId) {
                const targetProfile = allProfiles.find((p) => p.id === e.data.profileId);
                if (targetProfile && interactionData) {
                    const updatedData = {
                        ...interactionData,
                        profile: targetProfile,
                        lastUpdatedTimestamp: Date.now(),
                    };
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
                void wrappedSaveEdit();
            }
        };

        channel.addEventListener('message', handleChannelMessage);
        return () => {
            channel.removeEventListener('message', handleChannelMessage);
            channel.close();
            companionChannelRef.current = null;
        };
    }, [
        sendMessage,
        actionMenu,
        actions,
        localProtagonist,
        interactionData,
        currentCharacter,
        setSelectedLanguageModelId,
        toggleLanguageModelLoad,
        setSelectedTextToSpeechModelId,
        toggleTextToSpeechModelLoad,
        setSelectedSpeechToTextModelId,
        toggleSpeechToTextModelLoad,
        setSelectedImageGenerationModelId,
        toggleImageGenerationModelLoad,
        setSelectedVideoGenerationModelId,
        toggleVideoGenerationModelLoad,
        setSelectedDecisionModelId,
        toggleDecisionModelLoad,
        handleActivateLanguageModelStrategy,
        handleActivateTextToSpeechModelStrategy,
        handleActivateSpeechToTextModelStrategy,
        handleActivateImageGenerationModelStrategy,
        handleActivateVideoGenerationModelStrategy,
        handleActivateDecisionModelStrategy,
        saveProfile,
        setInteractionData,
        addToast,
        allProfiles,
        resumeGeneration,
        regenerateFromMessage,
        stopGeneration,
        wrappedSaveEdit,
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
                        ? ({
                              '--location-bg': `url(${viewAssets.locationBackgroundUrl})`,
                          } as React.CSSProperties)
                        : undefined
                }
                onPointerMove={handleContainerPointerMove}
                onPointerLeave={handleContainerPointerLeave}
                onPointerDownCapture={cancelDockReveal}
                onTouchStart={handleContainerTouchStart}
                onTouchEnd={handleContainerTouchEnd}
                onClick={() => {
                    actionMenu.closeActionMenu();
                    messageToolbar.deactivateToolbar();
                }}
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
                                                onChange={(e) =>
                                                    interactionDataOperations.setEditTitleValue(
                                                        e.target.value,
                                                    )
                                                }
                                                onBlur={interactionDataOperations.handleSaveTitle}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') {
                                                        void interactionDataOperations.handleSaveTitle();
                                                    }
                                                    if (e.key === 'Escape') {
                                                        interactionDataOperations.cancelEditTitle();
                                                    }
                                                }}
                                            />
                                        ) : (
                                            <>
                                                <span
                                                    className="header-title-edit-affordance"
                                                    onClick={
                                                        interactionDataOperations.handleStartEditTitle
                                                    }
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
                                    <div
                                        className="header-toolbar pp-toolbar"
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: 6,
                                            justifyContent: 'flex-end',
                                            flex: '0 1 auto',
                                            minWidth: 0,
                                            overflow: 'visible',
                                        }}
                                    >
                                        {mp.multiplayerSync.isConnected && (
                                            <div
                                                className="peer-badge"
                                                title={`${peerCount} connected peer${peerCount !== 1 ? 's' : ''}`}
                                            >
                                                <span className="peer-badge-dot" />
                                                <span className="peer-badge-count">
                                                    {peerCount}
                                                </span>
                                            </div>
                                        )}
                                        {isOfficialWebDemo && (
                                            <button
                                                type="button"
                                                className="view-mode-toggle header-icon-button"
                                                onClick={() => setIsDownloadOpen(true)}
                                                title="Download desktop app"
                                            >
                                                <span>⬇️</span>
                                                <span className="header-button-label">
                                                    Download App
                                                </span>
                                            </button>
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
                                            <span className="header-button-label">History</span>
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
                                                title={
                                                    isOverlayOpen
                                                        ? 'Close Companion Overlay'
                                                        : 'Open Companion Overlay'
                                                }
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
                                            numberOfMessages={
                                                interactionData?.numberOfMessages ??
                                                safeMessages.length
                                            }
                                            maximumNumberOfTokens={maxContextLength}
                                            maximumNumberOfTokensUsedByTheParticipantWithHighestNumberOfTokens={
                                                maxParticipantTokens
                                            }
                                            maximumNumberOfContextTokens={maxContextTokens}
                                            budgetSpent={
                                                modelUsageData?.totalLanguageModelBudgetSpent
                                            }
                                            maximumBudget={
                                                activeLanguageModelStrategy?.maximumBudget
                                            }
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
                                            <span>
                                                {TAKEOVER_TOOL_ICONS[entry.toolType] || '🛡️'}
                                            </span>
                                            <strong>{entry.characterName}</strong>
                                            <span>is controlling</span>
                                            <code className="entity-code">{entry.toolType}</code>
                                            <span className="tool-permission-takeover-remaining">
                                                (
                                                {formatRemainingPermissionTime(
                                                    entry.expirationTimestamp,
                                                    permissionClockNow,
                                                )}
                                                )
                                            </span>
                                        </span>
                                        <button
                                            type="button"
                                            className="model-usage-button model-usage-button-danger"
                                            onClick={() => {
                                                void useRuntimeStore
                                                    .getState()
                                                    .deleteToolPermission(
                                                        entry.characterId,
                                                        entry.toolType,
                                                    );
                                                if (isLoading) {
                                                    stopGeneration();
                                                }
                                                addToast(
                                                    `Revoked ${entry.toolType} access for ${entry.characterName}.`,
                                                    'info',
                                                );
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
                            inputText={inputText}
                            setInputText={handleTypedText}
                            pendingFiles={pendingFiles}
                            setPendingFiles={setPendingFiles}
                            isRecording={isRecording}
                            isListening={isListening}
                            isMicLoading={isMicLoading}
                            isTranscribing={isTranscribing}
                            isLoading={isLoading}
                            isModelReady={isModelReady}
                            isLanguageModelLoading={isLanguageModelLoading}
                            modelStatusMessage={modelStatusMessage}
                            hasSelectedSpeechToTextModel={Boolean(
                                selectedSpeechToTextModelId || selectedSpeechToTextModelStrategyId,
                            )}
                            hasSelectedTextToSpeechModel={Boolean(
                                selectedTextToSpeechModelId || selectedTextToSpeechModelStrategyId,
                            )}
                            hasEnabledNarrationTextType={Boolean(
                                interactionData?.profile?.narrateTexts &&
                                    Object.values(interactionData.profile.narrateTexts).some(
                                        Boolean,
                                    ),
                            )}
                            localProtagonist={localProtagonist}
                            activeLanguageModelStrategy={activeLanguageModelStrategy ?? undefined}
                            selectedLanguageModelId={selectedLanguageModelId}
                            interactionData={interactionData}
                            fileInputRef={fileInputRef}
                            textareaRef={textareaRef}
                            onFileSelected={handleFileSelected}
                            onInstantSendFiles={handleInstantSendFiles}
                            onToggleMicrophone={handleToggleMic}
                            onSend={() => handleSend(isVideoChatMode ? '' : undefined)}
                            onStopGeneration={stopGeneration}
                            onInterrupt={interruptSpeech}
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
                onSaveCharacter={handleSaveCharacter}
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
                        mp.multiplayerSync.broadcastStateSync?.({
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
                ensureChatsLoaded={ensureChatsLoaded}
                onSelectApplicationProgrammingInterfaceKeyContainer={handleToggleApiKeyContainer}
                onActivateProfile={mpBroadcast.handleActivateProfileAndBroadcast}
                onToggleAccount={(id: string) => {
                    const newId = mp.currentAccountId === id ? null : id;
                    storeSetCurrentAccountId(newId);
                    addToast(
                        newId
                            ? `Activated account "${allAccounts.find((a: Account) => a.id === newId)?.name || newId}"`
                            : 'Deactivated account.',
                        newId ? 'success' : 'info',
                    );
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

            {isDownloadOpen && <DownloadModal onClose={() => setIsDownloadOpen(false)} />}

            <ActionMenu
                actionMenuTarget={actionMenu.actionMenuTarget}
                interactionDataExists={Boolean(interactionData)}
                menuSearchQuery={actionMenu.menuSearchQuery}
                setMenuSearchQuery={actionMenu.setMenuSearchQuery}
                showActionFormat={actionMenu.showActionFormat}
                setShowActionFormat={actionMenu.setShowActionFormat}
                actionWrap={actionMenu.actionWrap}
                setActionWrap={actionMenu.setActionWrap}
                actionCase={actionMenu.actionCase}
                setActionCase={actionMenu.setActionCase}
                actionPunctuation={actionMenu.actionPunctuation}
                setActionPunctuation={actionMenu.setActionPunctuation}
                isAutoFormat={actionMenu.isAutoFormat}
                setIsAutoFormat={actionMenu.setIsAutoFormat}
                filteredActions={actionMenu.getFilteredActions()}
                isModelReady={isModelReady}
                localProtagonist={localProtagonist}
                onAddAction={actionMenu.handleAddAction}
                onDeleteAction={actionMenu.handleDeleteAction}
                onActionInterject={actionMenu.handleActionInterject}
            />
        </EntitiesProvider>
    );
}

export default App;