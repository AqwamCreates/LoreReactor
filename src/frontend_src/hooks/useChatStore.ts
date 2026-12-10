// src/frontend_src/hooks/useChatStore.ts
import { create } from 'zustand';
import type { 
    Character, 
    InteractionData, 
    LanguageModelStrategy, 
    TextToSpeechModelStrategy,
    SpeechToTextModelStrategy,
    ImageGenerationModelStrategy, 
    VideoGenerationModelStrategy, 
    DecisionModelStrategy, 
    LanguageModel, 
    TextToSpeechModel,
    SpeechToTextModel,
    ImageGenerationModel, 
    VideoGenerationModel, 
    DecisionModel, 
    ModelUsageData, 
    MultiplayerData, 
    EntityFolder, 
    viewMode
} from '../types';
import { loadRawSessionData, saveRawSessionData, saveRawInteractionData } from '../storages/serverStorage';
import { getLanguageModelEngine } from '../services/LanguageModelEngine';
import { chatSessionCoordinator } from '../services/ChatSessionCoordinator';
import { deleteMessage, branchMessage, cloneChatUpToMessage } from '../utilities/messageLogic';
import { speculativeMarkovEngine } from '../services/SpeculativeMarkovEngine';

const engine = getLanguageModelEngine();

interface ChatState {
    interactionData: InteractionData | null;
    localProtagonist: Character | null;
    selectedLanguageModel: LanguageModel | null;
    selectedTextToSpeechModel: TextToSpeechModel | null;
    selectedSpeechToTextModel: SpeechToTextModel | null;
    selectedImageGenerationModel: ImageGenerationModel | null;
    selectedVideoGenerationModel: VideoGenerationModel | null;
    selectedDecisionModel: DecisionModel | null;

    runningLanguageModels: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>;
    runningTextToSpeechModels: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>;
    runningSpeechToTextModels: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>;
    runningImageGenerationModels: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>;
    runningVideoGenerationModels: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>;
    runningDecisionModels: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>;
    
    activeLanguageModelStrategy: LanguageModelStrategy | null;
    activeTextToSpeechModelStrategy: TextToSpeechModelStrategy | null;
    activeSpeechToTextModelStrategy: SpeechToTextModelStrategy | null;
    activeImageGenerationModelStrategy: ImageGenerationModelStrategy | null;
    activeVideoGenerationModelStrategy: VideoGenerationModelStrategy | null;
    activeDecisionModelStrategy: DecisionModelStrategy | null;

    selectedLanguageModelId: string | null;
    selectedTextToSpeechModelId: string | null;
    selectedSpeechToTextModelId: string | null;
    selectedImageGenerationModelId: string | null;
    selectedVideoGenerationModelId: string | null;
    selectedDecisionModelId: string | null;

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
    selectedCharacterId: string | null;
    selectedProfileId: string | null;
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
    
    updateRunningLanguageModels: (models: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>) => void;
    updateRunningTextToSpeechModels: (models: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>) => void;
    updateRunningSpeechToTextModels: (models: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>) => void;
    updateRunningImageGenerationModels: (models: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>) => void;
    updateRunningVideoGenerationModels: (models: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>) => void;
    updateRunningDecisionModels: (models: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>) => void;
    
    setModelUsageData: (data: ModelUsageData | null) => void;
    setLastSelectedModelId: (id: string | null) => void;
    setSelectedTextToSpeechModelId: (id: string | null) => void;
    setSelectedSpeechToTextModelId: (id: string | null) => void;
    setSelectedImageGenerationModelId: (id: string | null) => void;
    setSelectedVideoGenerationModelId: (id: string | null) => void;
    setSelectedDecisionModelId: (id: string | null) => void;

    setSelectedLanguageModelStrategyId: (id: string | null) => void;
    setSelectedTextToSpeechModelStrategyId: (id: string | null) => void;
    setSelectedSpeechToTextModelStrategyId: (id: string | null) => void;
    setSelectedImageGenerationModelStrategyId: (id: string | null) => void;
    setSelectedVideoGenerationModelStrategyId: (id: string | null) => void;
    setSelectedDecisionModelStrategyId: (id: string | null) => void;

    setNumberOfTokens: (count: number) => void;
    setAllEntityFolders: (folders: EntityFolder[]) => void;
    setSaveEntityFolder: (fn: ((folder: EntityFolder) => Promise<boolean>) | null) => void;
    setSelectedCharacterId: (id: string | null) => void;
    setSelectedLanguageModelId: (id: string | null) => void;
    setSelectedProfileId: (id: string | null) => void;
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
            if (session.selectedLanguageModelId !== undefined) updates.selectedLanguageModelId = session.selectedLanguageModelId;
            if (session.selectedTextToSpeechModelId !== undefined) updates.selectedTextToSpeechModelId = session.selectedTextToSpeechModelId;
            if (session.selectedSpeechToTextModelId !== undefined) updates.selectedSpeechToTextModelId = session.selectedSpeechToTextModelId;
            if (session.selectedImageGenerationModelId !== undefined) updates.selectedImageGenerationModelId = session.selectedImageGenerationModelId;
            if (session.selectedVideoGenerationModelId !== undefined) updates.selectedVideoGenerationModelId = session.selectedVideoGenerationModelId;
            if (session.selectedDecisionModelId !== undefined) updates.selectedDecisionModelId = session.selectedDecisionModelId;
            if (session.selectedLanguageModelStrategyId !== undefined) updates.selectedLanguageModelStrategyId = session.selectedLanguageModelStrategyId;
            if (session.selectedTextToSpeechModelStrategyId !== undefined) updates.selectedTextToSpeechModelStrategyId = session.selectedTextToSpeechModelStrategyId;
            if (session.selectedSpeechToTextModelStrategyId !== undefined) updates.selectedSpeechToTextModelStrategyId = session.selectedSpeechToTextModelStrategyId;
            if (session.selectedImageGenerationModelStrategyId !== undefined) updates.selectedImageGenerationModelStrategyId = session.selectedImageGenerationModelStrategyId;
            if (session.selectedVideoGenerationModelStrategyId !== undefined) updates.selectedVideoGenerationModelStrategyId = session.selectedVideoGenerationModelStrategyId;
            if (session.selectedDecisionModelStrategyId !== undefined) updates.selectedDecisionModelStrategyId = session.selectedDecisionModelStrategyId;
            if (session.selectedCharacterId !== undefined) updates.selectedCharacterId = session.selectedCharacterId;
            if (session.selectedProfileId !== undefined) updates.selectedProfileId = session.selectedProfileId;
            if (session.currentAccountId !== undefined) updates.currentAccountId = session.currentAccountId;
            if (session.activeExtensionIds !== undefined) updates.activeExtensionIds = session.activeExtensionIds;
            if (session.viewMode !== undefined) updates.viewMode = session.viewMode;
            set(updates);
        })
        .catch((e) => {
            console.warn('[useChatStore] Failed to load session data:', e);
            set({ sessionLoaded: true });
        });

    return {
        interactionData: null, 
        localProtagonist: null, 
        selectedLanguageModel: null, 
        selectedTextToSpeechModel: null,
        selectedSpeechToTextModel: null,
        selectedImageGenerationModel: null, 
        selectedVideoGenerationModel: null, 
        selectedDecisionModel: null,
        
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

        selectedLanguageModelId: null, 
        selectedTextToSpeechModelId: null,
        selectedSpeechToTextModelId: null,
        selectedImageGenerationModelId: null, 
        selectedVideoGenerationModelId: null, 
        selectedDecisionModelId: null, 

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
        selectedCharacterId: null, 
        selectedProfileId: null,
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
        setLocalProtagonist: (character) => set({ localProtagonist: character }),
        
        setActiveLanguageModelStrategy: (strategy) => set({ activeLanguageModelStrategy: strategy }),
        setActiveTextToSpeechModelStrategy: (strategy) => set({ activeTextToSpeechModelStrategy: strategy }),
        setActiveSpeechToTextModelStrategy: (strategy) => set({ activeSpeechToTextModelStrategy: strategy }),
        setActiveImageGenerationModelStrategy: (strategy) => set({ activeImageGenerationModelStrategy: strategy }),
        setActiveVideoGenerationModelStrategy: (strategy) => set({ activeVideoGenerationModelStrategy: strategy }),
        setActiveDecisionModelStrategy: (strategy) => set({ activeDecisionModelStrategy: strategy }),

        setSelectedLanguageModel: (model) => set({ selectedLanguageModel: model }),
        setSelectedTextToSpeechModel: (model) => set({ selectedTextToSpeechModel: model }),
        setSelectedSpeechToTextModel: (model) => set({ selectedSpeechToTextModel: model }),
        setSelectedImageGenerationModel: (model) => set({ selectedImageGenerationModel: model }),
        setSelectedVideoGenerationModel: (model) => set({ selectedVideoGenerationModel: model }),
        setSelectedDecisionModel: (model) => set({ selectedDecisionModel: model }),
        
        updateRunningLanguageModels: (models) => {
            set({ runningLanguageModels: models });
            engine.setRunningModels(models);
        },
        updateRunningTextToSpeechModels: (models) => {
            set({ runningTextToSpeechModels: models });
        },
        updateRunningSpeechToTextModels: (models) => {
            set({ runningSpeechToTextModels: models });
        },
        updateRunningImageGenerationModels: (models) => {
            set({ runningImageGenerationModels: models });
        },
        updateRunningVideoGenerationModels: (models) => {
            set({ runningVideoGenerationModels: models });
        },
        updateRunningDecisionModels: (models) => {
            set({ runningDecisionModels: models });
        },
        
        setModelUsageData: (data) => set({ modelUsageData: data }),
        setLastSelectedModelId: (id) => set({ selectedLanguageModelId: id }),
        setSelectedTextToSpeechModelId: (id) => {
            set({ selectedTextToSpeechModelId: id });
            saveRawSessionData({ selectedTextToSpeechModelId: id });
        },
        setSelectedSpeechToTextModelId: (id) => {
            set({ selectedSpeechToTextModelId: id });
            saveRawSessionData({ selectedSpeechToTextModelId: id });
        },
        setSelectedImageGenerationModelId: (id) => { 
            set({ selectedImageGenerationModelId: id }); 
            saveRawSessionData({ selectedImageGenerationModelId: id }); 
        },
        setSelectedVideoGenerationModelId: (id) => { 
            set({ selectedVideoGenerationModelId: id }); 
            saveRawSessionData({ selectedVideoGenerationModelId: id }); 
        },
        setSelectedDecisionModelId: (id) => { 
            set({ selectedDecisionModelId: id }); 
            saveRawSessionData({ selectedDecisionModelId: id }); 
        },

        setSelectedLanguageModelStrategyId: (id) => { 
            set({ selectedLanguageModelStrategyId: id }); 
            saveRawSessionData({ selectedLanguageModelStrategyId: id }); 
        },
        setSelectedTextToSpeechModelStrategyId: (id) => {
            set({ selectedTextToSpeechModelStrategyId: id });
            saveRawSessionData({ selectedTextToSpeechModelStrategyId: id });
        },
        setSelectedSpeechToTextModelStrategyId: (id) => {
            set({ selectedSpeechToTextModelStrategyId: id });
            saveRawSessionData({ selectedSpeechToTextModelStrategyId: id });
        },
        setSelectedImageGenerationModelStrategyId: (id) => { 
            set({ selectedImageGenerationModelStrategyId: id }); 
            saveRawSessionData({ selectedImageGenerationModelStrategyId: id }); 
        },
        setSelectedVideoGenerationModelStrategyId: (id) => { 
            set({ selectedVideoGenerationModelStrategyId: id }); 
            saveRawSessionData({ selectedVideoGenerationModelStrategyId: id }); 
        },
        setSelectedDecisionModelStrategyId: (id) => { 
            set({ selectedDecisionModelStrategyId: id }); 
            saveRawSessionData({ selectedDecisionModelStrategyId: id }); 
        },

        setNumberOfTokens: (count) => set({ numberOfTokens: count }),
        setAllEntityFolders: (folders) => set({ allEntityFolders: folders }),
        setSaveEntityFolder: (fn) => set({ saveEntityFolder: fn }),
        setSelectedCharacterId: (id) => { 
            set({ selectedCharacterId: id }); 
            saveRawSessionData({ selectedCharacterId: id }); 
        },
        setSelectedLanguageModelId: (id) => { 
            set({ selectedLanguageModelId: id }); 
            saveRawSessionData({ selectedLanguageModelId: id }); 
        },
        setSelectedProfileId: (id) => { 
            set({ selectedProfileId: id }); 
            saveRawSessionData({ selectedProfileId: id }); 
        },
        setActiveChatId: (id) => { 
            saveRawSessionData({ activeChatId: id }); 
        },
        setCurrentAccountId: (id) => { 
            set({ currentAccountId: id }); 
            saveRawSessionData({ currentAccountId: id }); 
        },
        setActiveExtensionIds: (ids) => { 
            set({ activeExtensionIds: ids }); 
            saveRawSessionData({ activeExtensionIds: ids }); 
        },
        setViewMode: (mode) => {
            set({ viewMode: mode });
            saveRawSessionData({ viewMode: mode });
        },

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
        branchChat: async (messageId) => {
            chatSessionCoordinator.prepareForSessionSwitch();
            const { interactionData, allEntityFolders, saveEntityFolder } = get();
            if (!interactionData) return;
            try {
                const branchedChat = await branchMessage(interactionData, messageId);
                await saveRawInteractionData(branchedChat);
                await saveRawSessionData({ activeChatId: branchedChat.id });
                if (saveEntityFolder) {
                    const parentFolder = allEntityFolders.find(f => f.entityType === 'interactionData' && f.itemIds.includes(interactionData.id));
                    if (parentFolder) {
                        await saveEntityFolder({ ...parentFolder, itemIds: [...parentFolder.itemIds, branchedChat.id], lastUpdatedTimestamp: Date.now() });
                    }
                }
                chatSessionCoordinator.prepareForSessionSwitch();
                set({ interactionData: branchedChat });
                speculativeMarkovEngine.clearSession(branchedChat.id);
            } catch (e) { 
                console.error('Failed to branch chat', e); 
            }
        },
        cloneChat: async (messageId) => {
            chatSessionCoordinator.prepareForSessionSwitch();
            const { interactionData, allEntityFolders, saveEntityFolder } = get();
            if (!interactionData) return;
            try {
                const clonedChat = await cloneChatUpToMessage(interactionData, messageId);
                await saveRawInteractionData(clonedChat);
                await saveRawSessionData({ activeChatId: clonedChat.id });
                if (saveEntityFolder) {
                    const parentFolder = allEntityFolders.find(f => f.entityType === 'interactionData' && f.itemIds.includes(interactionData.id));
                    if (parentFolder) {
                        await saveEntityFolder({ ...parentFolder, itemIds: [...parentFolder.itemIds, clonedChat.id], lastUpdatedTimestamp: Date.now() });
                    }
                }
                chatSessionCoordinator.prepareForSessionSwitch();
                set({ interactionData: clonedChat });
                speculativeMarkovEngine.clearSession(clonedChat.id);
            } catch (e) { 
                console.error('Failed to clone chat', e); 
            }
        },
    };
});