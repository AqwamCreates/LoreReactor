// src/frontend_src/hooks/useChatStore.ts

import { create } from 'zustand';
import type {
    Character,
    LanguageModel,
    TextToSpeechModel,
    SpeechToTextModel,
    ImageGenerationModel,
    VideoGenerationModel,
    DecisionModel,
    ApplicationProgrammingInterfaceKeyContainer,
    LanguageModelStrategy,
    TextToSpeechModelStrategy,
    SpeechToTextModelStrategy,
    ImageGenerationModelStrategy,
    VideoGenerationModelStrategy,
    DecisionModelStrategy,
    MultiplayerData,
    EntityFolder,
    InteractionData,
    ModelUsageData,
    SessionData,
    viewMode,
} from '../types';
import { loadRawSessionData, saveRawSessionData, saveRawInteractionData } from '../storages/serverStorage';
import { getLanguageModelEngine } from '../services/LanguageModelEngine';
import { chatSessionCoordinator } from '../services/ChatSessionCoordinator';
import { deleteMessage, branchMessage, cloneChatUpToMessage } from '../utilities/messageLogic';
import { speculativeMarkovEngine } from '../services/SpeculativeMarkovEngine';

const engine = getLanguageModelEngine();

export type RunningModelStateMap = Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>;

type PersistedSessionStateKey = Extract<keyof ChatState, keyof SessionData>;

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

interface ChatState {
    interactionData: InteractionData | null;
    localProtagonist: Character | null;
    selectedLanguageModel: LanguageModel | null;
    selectedTextToSpeechModel: TextToSpeechModel | null;
    selectedSpeechToTextModel: SpeechToTextModel | null;
    selectedImageGenerationModel: ImageGenerationModel | null;
    selectedVideoGenerationModel: VideoGenerationModel | null;
    selectedDecisionModel: DecisionModel | null;
    selectedApplicationProgrammingInterfaceKeyContainer: ApplicationProgrammingInterfaceKeyContainer | null;

    runningLanguageModels: RunningModelStateMap;
    runningTextToSpeechModels: RunningModelStateMap;
    runningSpeechToTextModels: RunningModelStateMap;
    runningImageGenerationModels: RunningModelStateMap;
    runningVideoGenerationModels: RunningModelStateMap;
    runningDecisionModels: RunningModelStateMap;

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

    modelUsageData: ModelUsageData | null;
    numberOfTokens: number;
    sessionStartTimestamp: number | null;
    currentAccountId: string | null;
    multiplayerData: MultiplayerData | null;
    activeExtensionIds: string[];
    viewMode: viewMode;
    allEntityFolders: EntityFolder[];
    saveEntityFolder: ((folder: EntityFolder) => Promise<boolean>) | null;
    sessionLoaded: boolean;

    setInteractionData: (data: InteractionData | null | ((prev: InteractionData | null) => InteractionData | null)) => void;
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
    setSelectedApplicationProgrammingInterfaceKeyContainer: (container: ApplicationProgrammingInterfaceKeyContainer | null) => void;

    updateRunningLanguageModels: (models: RunningModelStateMap) => void;
    updateRunningTextToSpeechModels: (models: RunningModelStateMap) => void;
    updateRunningSpeechToTextModels: (models: RunningModelStateMap) => void;
    updateRunningImageGenerationModels: (models: RunningModelStateMap) => void;
    updateRunningVideoGenerationModels: (models: RunningModelStateMap) => void;
    updateRunningDecisionModels: (models: RunningModelStateMap) => void;

    setModelUsageData: (data: ModelUsageData | null) => void;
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
    setAllEntityFolders: (folders: EntityFolder[]) => void;
    setSaveEntityFolder: (fn: ((folder: EntityFolder) => Promise<boolean>) | null) => void;
    setActiveChatId: (id: string | null) => void;
    setCurrentAccountId: (id: string | null) => void;
    setActiveExtensionIds: (ids: string[]) => void;
    setViewMode: (mode: viewMode) => void;

    // Domain Actions
    copyToClipboard: (text: string) => Promise<void>;
    deleteMessage: (id: string) => Promise<void>;
    branchChat: (messageId: string) => Promise<void>;
    cloneChat: (messageId: string) => Promise<void>;
}

export const useChatStore = create<ChatState>()((set, get) => {
    loadRawSessionData()
        .then((session) => {
            const updates: Partial<ChatState> = { sessionLoaded: true };
            for (const key of PERSISTED_SESSION_KEYS) {
                if (session[key] !== undefined) {
                    (updates as Record<string, unknown>)[key] = session[key];
                }
            }
            set(updates);
        })
        .catch((e) => {
            console.warn('[useChatStore] Failed to load session data:', e);
            set({ sessionLoaded: true });
        });

    const setStateKey = <K extends keyof ChatState>(key: K, sideEffect?: (val: ChatState[K]) => void) =>
        (val: ChatState[K]) => {
            set({ [key]: val } as Pick<ChatState, K>);
            sideEffect?.(val);
        };

    const setPersistedSessionKey = <K extends PersistedSessionStateKey>(key: K) =>
        (val: ChatState[K]) => {
            set({ [key]: val } as Pick<ChatState, K>);
            saveRawSessionData({ [key]: val } as Partial<SessionData>);
        };

    const forkChatAtMessage = async (
        messageId: string,
        forkFn: (data: InteractionData, msgId: string) => Promise<InteractionData>,
        errorLabel: string,
    ) => {
        chatSessionCoordinator.prepareForSessionSwitch();
        const { interactionData, allEntityFolders, saveEntityFolder } = get();
        if (!interactionData) return;
        try {
            const forkedChat = await forkFn(interactionData, messageId);
            await saveRawInteractionData(forkedChat);
            await saveRawSessionData({ activeChatId: forkedChat.id });
            if (saveEntityFolder) {
                const parentFolder = allEntityFolders.find(
                    f => f.entityType === 'interactionData' && f.itemIds.includes(interactionData.id)
                );
                if (parentFolder) {
                    await saveEntityFolder({
                        ...parentFolder,
                        itemIds: [...parentFolder.itemIds, forkedChat.id],
                        lastUpdatedTimestamp: Date.now(),
                    });
                }
            }
            chatSessionCoordinator.prepareForSessionSwitch();
            set({ interactionData: forkedChat });
            speculativeMarkovEngine.clearSession(forkedChat.id);
        } catch (e) {
            console.error(`Failed to ${errorLabel} chat`, e);
        }
    };

    return {
        interactionData: null,
        localProtagonist: null,
        selectedLanguageModel: null,
        selectedTextToSpeechModel: null,
        selectedSpeechToTextModel: null,
        selectedImageGenerationModel: null,
        selectedVideoGenerationModel: null,
        selectedDecisionModel: null,
        selectedApplicationProgrammingInterfaceKeyContainer: null,

        runningLanguageModels: {},
        runningTextToSpeechModels: {},
        runningSpeechToTextModels: {},
        runningImageGenerationModels: {},
        runningVideoGenerationModels: {},
        runningDecisionModels: {},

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

        modelUsageData: null,
        numberOfTokens: 0,
        sessionStartTimestamp: null,
        currentAccountId: null,
        multiplayerData: null,
        activeExtensionIds: [],
        viewMode: 'ladder',
        allEntityFolders: [],
        saveEntityFolder: null,
        sessionLoaded: false,

        setInteractionData: (data) => {
            set((state) => {
                const nextData = typeof data === 'function' ? data(state.interactionData) : data;
                return { interactionData: nextData, ...(nextData ? {} : { numberOfTokens: 0 }) };
            });
        },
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
        setSelectedApplicationProgrammingInterfaceKeyContainer: setStateKey('selectedApplicationProgrammingInterfaceKeyContainer'),

        updateRunningLanguageModels: setStateKey('runningLanguageModels', (models) => engine.setRunningModels(models)),
        updateRunningTextToSpeechModels: setStateKey('runningTextToSpeechModels'),
        updateRunningSpeechToTextModels: setStateKey('runningSpeechToTextModels'),
        updateRunningImageGenerationModels: setStateKey('runningImageGenerationModels'),
        updateRunningVideoGenerationModels: setStateKey('runningVideoGenerationModels'),
        updateRunningDecisionModels: setStateKey('runningDecisionModels'),

        setModelUsageData: setStateKey('modelUsageData'),
        setSelectedCharacterId: setPersistedSessionKey('selectedCharacterId'),
        setSelectedLanguageModelId: setPersistedSessionKey('selectedLanguageModelId'),
        setLastSelectedModelId: setStateKey('selectedLanguageModelId'),
        setSelectedTextToSpeechModelId: setPersistedSessionKey('selectedTextToSpeechModelId'),
        setSelectedSpeechToTextModelId: setPersistedSessionKey('selectedSpeechToTextModelId'),
        setSelectedImageGenerationModelId: setPersistedSessionKey('selectedImageGenerationModelId'),
        setSelectedVideoGenerationModelId: setPersistedSessionKey('selectedVideoGenerationModelId'),
        setSelectedDecisionModelId: setPersistedSessionKey('selectedDecisionModelId'),
        setSelectedApplicationProgrammingInterfaceKeyContainerId: setPersistedSessionKey('selectedApplicationProgrammingInterfaceKeyContainerId'),
        setSelectedProfileId: setPersistedSessionKey('selectedProfileId'),

        setSelectedLanguageModelStrategyId: setPersistedSessionKey('selectedLanguageModelStrategyId'),
        setSelectedTextToSpeechModelStrategyId: setPersistedSessionKey('selectedTextToSpeechModelStrategyId'),
        setSelectedSpeechToTextModelStrategyId: setPersistedSessionKey('selectedSpeechToTextModelStrategyId'),
        setSelectedImageGenerationModelStrategyId: setPersistedSessionKey('selectedImageGenerationModelStrategyId'),
        setSelectedVideoGenerationModelStrategyId: setPersistedSessionKey('selectedVideoGenerationModelStrategyId'),
        setSelectedDecisionModelStrategyId: setPersistedSessionKey('selectedDecisionModelStrategyId'),

        setNumberOfTokens: setStateKey('numberOfTokens'),
        setAllEntityFolders: setStateKey('allEntityFolders'),
        setSaveEntityFolder: setStateKey('saveEntityFolder'),
        setActiveChatId: (id) => {
            saveRawSessionData({ activeChatId: id });
        },
        setCurrentAccountId: setPersistedSessionKey('currentAccountId'),
        setActiveExtensionIds: setPersistedSessionKey('activeExtensionIds'),
        setViewMode: setPersistedSessionKey('viewMode'),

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
                const updated = await deleteMessage(interactionData, id);
                set({ interactionData: updated });
            } catch (e) {
                console.error('Failed to delete message', e);
            }
        },
        branchChat: (messageId) => forkChatAtMessage(messageId, branchMessage, 'branch'),
        cloneChat: (messageId) => forkChatAtMessage(messageId, cloneChatUpToMessage, 'clone'),
    };
});