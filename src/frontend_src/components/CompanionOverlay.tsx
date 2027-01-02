// src/frontend_src/components/CompanionOverlay.tsx

import type React from 'react';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { formatDisplayMessageText } from '../utilities/textDisplayFormatter';
import { compileMessageDisplayText } from '../utilities/textDisplayCompiler';
import { getPerspectiveMessageHistory } from '../utilities/timelineLogic';
import { useDisplayNameCache, resolveDelayedDisplayNameFromCache } from '../utilities/immersionLogic';
import { useSlashAutocomplete } from '../hooks/useSlashAutocomplete';
import { SlashAutocompleteMenu } from './SlashAutocompleteMenu';
import {
    detectFormatSegments,
    buildCategoryConversionsWithLearning,
    applyConversions,
    reformatTextPerSentenceAsync,
} from '../utilities/textDisplayReformatter';
import { getDecisionModelEngine } from '../services/DecisionModelEngine';
import { getSpeechToTextModelEngine } from '../services/SpeechToTextModelEngine';
import {
    getSpeechToTextModelStrategyEngine,
    initializeSpeechToTextModelStrategyEngine,
    resetSpeechToTextModelStrategyEngine,
} from '../services/SpeechToTextModelStrategyEngine';
import { buildModelLoadArguments } from '../utilities/modelLoadArguments';
import { localURL } from '../../configurations';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { CompanionOverlayProfileEditor } from './CompanionOverlayProfileEditor';
import type {
    InteractionData,
    Character,
    Context,
    Location,
    AudioTrack,
    Transport,
    Event,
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
    Profile,
    World,
    TokenSampler,
    StopPattern,
    PromptBlock,
    Memory,
    Account,
    MultiplayerData,
    ChatMessage,
    ModelUsageData,
    TextMessage,
    InterjectableActions,
    RetrievalConfiguration,
    textType,
} from '../types';
import { ActionMenu } from './ActionMenu';
import { defaultCharacter, defaultModelUsageData } from '../dictionaries/defaults';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';
import { entityIcons } from '../dictionaries/icons';

type ActionWrap = '*' | '()' | 'none';
type ActionCase = 'first' | 'pascal' | 'lower';
type ActionPunctuation = '.' | '-' | 'none';

type ActiveSettingsModal =
    | 'profile-list'
    | 'profile-edit'
    | 'languageModel'
    | 'textToSpeechModel'
    | 'speechToTextModel'
    | 'decisionModel'
    | 'languageModelStrategy'
    | 'textToSpeechModelStrategy'
    | 'speechToTextModelStrategy'
    | 'decisionModelStrategy'
    | null;

interface CompanionState {
    avatarUrl: string | null;
    charName: string;
    isUser: boolean;
    isLoading: boolean;
    streamingText: string;
    locationBackgroundUrl: string | null;
    allActions: InterjectableActions;
    interactionData: InteractionData | null;
    localProtagonist: Character | null;
    selectedModelId?: string | null;
    selectedLanguageModelId?: string | null;
    selectedTextToSpeechModelId?: string | null;
    selectedSpeechToTextModelId?: string | null;
    selectedImageGenerationModelId?: string | null;
    selectedVideoGenerationModelId?: string | null;
    selectedDecisionModelId?: string | null;
    runningDecisionModels?: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>;
    runningSpeechToTextModels?: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>;
    modelUsageData?: ModelUsageData | null;
    selectedLanguageModelStrategyId?: string | null;
    selectedTextToSpeechModelStrategyId?: string | null;
    selectedSpeechToTextModelStrategyId?: string | null;
    selectedImageGenerationModelStrategyId?: string | null;
    selectedVideoGenerationModelStrategyId?: string | null;
    selectedDecisionModelStrategyId?: string | null;
    activeProfileId?: string | null;
    lastMessageId?: string | null;
    allCharacters?: Character[];
    allContexts?: Context[];
    allLocations?: Location[];
    allAudioTracks?: AudioTrack[];
    allTransports?: Transport[];
    allEvents?: Event[];
    allWorlds?: World[];
    allProfiles?: Profile[];
    allPromptBlocks?: PromptBlock[];
    allLanguageModels?: LanguageModel[];
    allTextToSpeechModels?: TextToSpeechModel[];
    allSpeechToTextModels?: SpeechToTextModel[];
    allImageGenerationModels?: ImageGenerationModel[];
    allVideoGenerationModels?: VideoGenerationModel[];
    allDecisionModels?: DecisionModel[];
    allTokenSamplers?: TokenSampler[];
    allStopPatterns?: StopPattern[];
    allRetrievalConfigurations?: RetrievalConfiguration[];
    allLanguageModelStrategies?: LanguageModelStrategy[];
    allTextToSpeechModelStrategies?: TextToSpeechModelStrategy[];
    allSpeechToTextModelStrategies?: SpeechToTextModelStrategy[];
    allImageGenerationModelStrategies?: ImageGenerationModelStrategy[];
    allVideoGenerationModelStrategies?: VideoGenerationModelStrategy[];
    allDecisionModelStrategies?: DecisionModelStrategy[];
    allMemories?: Memory[];
    allAccounts?: Account[];
    allMultiplayerData?: MultiplayerData[];
    streamingCharacter?: Character | null;
}

export function CompanionOverlay() {
    const containerRef = useRef<HTMLDivElement>(null);
    const hitCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const [state, setState] = useState<CompanionState>({
        avatarUrl: null,
        charName: 'Companion',
        isUser: false,
        isLoading: false,
        streamingText: '',
        locationBackgroundUrl: null,
        allActions: {},
        interactionData: null,
        localProtagonist: null,
        streamingCharacter: null,
    });

    const [inputText, setInputText] = useState('');
    const [isInputFocused, setIsInputFocused] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);

    const [showSettingsMenu, setShowSettingsMenu] = useState(false);
    const [showDialogueBox, setShowDialogueBox] = useState(true);
    const [activeSettingsModal, setActiveSettingsModal] = useState<ActiveSettingsModal>(null);
    const [editingProfile, setEditingProfile] = useState<Profile | null>(null);
    const [modalSearchQuery, setModalSearchQuery] = useState('');
    const settingsMenuRef = useRef<HTMLDivElement>(null);
    const settingsBtnRef = useRef<HTMLButtonElement>(null);

    const [pendingFiles, setPendingFiles] = useState<{ name: string; base64: string }[]>([]);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const [isRecording, setIsRecording] = useState(false);
    const [isMicLoading, setIsMicLoading] = useState(false);
    const [isTranscribing, setIsTranscribing] = useState(false);

    const [isEditing, setIsEditing] = useState(false);
    const [editDraft, setEditDraft] = useState('');
    const editTextareaRef = useRef<HTMLTextAreaElement>(null);

    const [isReformatToggled, setIsReformatToggled] = useState(false);
    const [dmReformattedText, setDmReformattedText] = useState<string | null>(null);

    useEffect(() => {
        const channel = new BroadcastChannel('lorereactor-companion-sync');
        channel.onmessage = (e: MessageEvent) => {
            if (e.data?.type === 'STATE_UPDATE' && e.data?.data) {
                const incoming = e.data.data as CompanionState;
                setState((prev) => ({ ...prev, ...incoming }));

                useRuntimeStore.getState().syncEntitiesStore({
                    ...(incoming.allCharacters ? { allCharacters: incoming.allCharacters } : {}),
                    ...(incoming.allContexts ? { allContexts: incoming.allContexts } : {}),
                    ...(incoming.allLocations ? { allLocations: incoming.allLocations } : {}),
                    ...(incoming.allAudioTracks ? { allAudioTracks: incoming.allAudioTracks } : {}),
                    ...(incoming.allTransports ? { allTransports: incoming.allTransports } : {}),
                    ...(incoming.allEvents ? { allEvents: incoming.allEvents } : {}),
                    ...(incoming.allWorlds ? { allWorlds: incoming.allWorlds } : {}),
                    ...(incoming.allProfiles ? { allProfiles: incoming.allProfiles } : {}),
                    ...(incoming.allPromptBlocks ? { allPromptBlocks: incoming.allPromptBlocks } : {}),
                    ...(incoming.allLanguageModels ? { allLanguageModels: incoming.allLanguageModels } : {}),
                    ...(incoming.allTextToSpeechModels ? { allTextToSpeechModels: incoming.allTextToSpeechModels } : {}),
                    ...(incoming.allSpeechToTextModels ? { allSpeechToTextModels: incoming.allSpeechToTextModels } : {}),
                    ...(incoming.allImageGenerationModels ? { allImageGenerationModels: incoming.allImageGenerationModels } : {}),
                    ...(incoming.allVideoGenerationModels ? { allVideoGenerationModels: incoming.allVideoGenerationModels } : {}),
                    ...(incoming.allDecisionModels ? { allDecisionModels: incoming.allDecisionModels } : {}),
                    ...(incoming.allTokenSamplers ? { allTokenSamplers: incoming.allTokenSamplers } : {}),
                    ...(incoming.allStopPatterns ? { allStopPatterns: incoming.allStopPatterns } : {}),
                    ...(incoming.allRetrievalConfigurations ? { allRetrievalConfigurations: incoming.allRetrievalConfigurations } : {}),
                    ...(incoming.allLanguageModelStrategies ? { allLanguageModelStrategies: incoming.allLanguageModelStrategies } : {}),
                    ...(incoming.allTextToSpeechModelStrategies ? { allTextToSpeechModelStrategies: incoming.allTextToSpeechModelStrategies } : {}),
                    ...(incoming.allSpeechToTextModelStrategies ? { allSpeechToTextModelStrategies: incoming.allSpeechToTextModelStrategies } : {}),
                    ...(incoming.allImageGenerationModelStrategies ? { allImageGenerationModelStrategies: incoming.allImageGenerationModelStrategies } : {}),
                    ...(incoming.allVideoGenerationModelStrategies ? { allVideoGenerationModelStrategies: incoming.allVideoGenerationModelStrategies } : {}),
                    ...(incoming.allDecisionModelStrategies ? { allDecisionModelStrategies: incoming.allDecisionModelStrategies } : {}),
                    ...(incoming.allMemories ? { allMemories: incoming.allMemories } : {}),
                    ...(incoming.allAccounts ? { allAccounts: incoming.allAccounts } : {}),
                    ...(incoming.allMultiplayerData ? { allMultiplayerData: incoming.allMultiplayerData } : {}),
                    ...(incoming.allActions ? { allActions: incoming.allActions } : {}),
                });

                useRuntimeStore.setState({
                    ...(incoming.interactionData !== undefined ? { interactionData: incoming.interactionData } : {}),
                    ...(incoming.localProtagonist !== undefined ? { localProtagonist: incoming.localProtagonist } : {}),
                    ...(incoming.activeProfileId !== undefined ? { selectedProfileId: incoming.activeProfileId } : {}),
                });
            }
        };
        channel.postMessage({ type: 'REQUEST_STATE' });
        return () => {
            channel.close();
        };
    }, []);

    // Sync DecisionModelEngine
    useEffect(() => {
        const dmEngine = getDecisionModelEngine();
        dmEngine.setRunningModels(state.runningDecisionModels || {});
        const activeDecision = state.selectedDecisionModelId
            ? (state.allDecisionModels || []).find((m) => m.id === state.selectedDecisionModelId) ?? null
            : null;
        dmEngine.setContext(activeDecision);
    }, [state.selectedDecisionModelId, state.allDecisionModels, state.runningDecisionModels]);

    // Subscribe to STT engine status
    useEffect(() => {
        return getSpeechToTextModelEngine().onStatusChange((status) => {
            setIsMicLoading(status === 'loading');
            setIsRecording(status === 'recording');
            setIsTranscribing(status === 'transcribing');
        });
    }, []);

    const loadLocalSttModelForOverlay = useCallback(
        async (modelId: string): Promise<number | null> => {
            const existing =
                state.runningSpeechToTextModels?.[modelId] ??
                useRuntimeStore.getState().runningSpeechToTextModels?.[modelId];
            if (existing?.port) return existing.port;

            const target = (state.allSpeechToTextModels || []).find((m) => m.id === modelId);
            if (
                !target ||
                (target.apiKey && target.backend) ||
                target.backend === 'Transformers' ||
                target.backend === 'Other'
            ) {
                return null;
            }

            try {
                const args = target.backend === 'Llama.cpp' ? buildModelLoadArguments(target) : [];
                const res = await fetch(`${localURL}/speech_to_text_models/load`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        id: target.id,
                        modelPath: target.model || '',
                        args,
                        backend: target.backend,
                    }),
                });
                if (res.status === 409) {
                    const body = await res.json().catch((error) => { console.warn('[CompanionOverlay] Could not read the port from a 409 reply:', error); return null; });
                    return body?.port ?? null;
                }
                if (!res.ok) return null;
                return (await res.json()).port ?? null;
            } catch (e) {
                console.warn(
                    `[CompanionOverlay] Auto-load of speech-to-text model ${target.name} failed:`,
                    e,
                );
                return null;
            }
        },
        [state.allSpeechToTextModels, state.runningSpeechToTextModels],
    );

    // Keep STT engine and strategy synced with main window
    useEffect(() => {
        const sttEngine = getSpeechToTextModelEngine();
        const runningStt = state.runningSpeechToTextModels || {};
        const allSttModels = state.allSpeechToTextModels || [];
        const allSttStrategies = state.allSpeechToTextModelStrategies || [];

        sttEngine.setRunningModels(runningStt);

        const activeSttModel = state.selectedSpeechToTextModelId
            ? allSttModels.find((m) => m.id === state.selectedSpeechToTextModelId) ?? null
            : null;
        const sttPort = state.selectedSpeechToTextModelId
            ? runningStt[state.selectedSpeechToTextModelId]?.port
            : undefined;
        const hydratedSttModel =
            activeSttModel && sttPort
                ? {
                      ...activeSttModel,
                      parameters: { ...activeSttModel.parameters, _runtimePort: sttPort },
                  }
                : activeSttModel;

        sttEngine.setContext(hydratedSttModel, sttPort);

        const activeSttStrategy = state.selectedSpeechToTextModelStrategyId
            ? allSttStrategies.find((s) => s.id === state.selectedSpeechToTextModelStrategyId) ?? null
            : null;

        const existingUsage = state.modelUsageData ?? useRuntimeStore.getState().modelUsageData;
        const effectiveUsageData: ModelUsageData = existingUsage ?? {
            ...defaultModelUsageData,
            lastResetTimestamp: Date.now(),
            firstCreatedTimestamp: Date.now(),
            lastUpdatedTimestamp: Date.now(),
        };

        useRuntimeStore.setState({
            selectedSpeechToTextModel: hydratedSttModel,
            selectedSpeechToTextModelId: state.selectedSpeechToTextModelId ?? null,
            activeSpeechToTextModelStrategy: activeSttStrategy,
            selectedSpeechToTextModelStrategyId: state.selectedSpeechToTextModelStrategyId ?? null,
            runningSpeechToTextModels: runningStt,
            ...(activeSttStrategy || state.modelUsageData
                ? { modelUsageData: effectiveUsageData }
                : {}),
        });

        if (activeSttStrategy) {
            try {
                const sttStrategyEngine = getSpeechToTextModelStrategyEngine();
                sttStrategyEngine.setStrategy(activeSttStrategy);
                sttStrategyEngine.setModelUsageData(effectiveUsageData);
                sttStrategyEngine.setRunningSpeechToTextModels(runningStt);
                sttStrategyEngine.setAllSpeechToTextModels(allSttModels);
                sttStrategyEngine.setLoadLocalModel(loadLocalSttModelForOverlay);
            } catch {
                initializeSpeechToTextModelStrategyEngine(
                    activeSttStrategy,
                    effectiveUsageData,
                    runningStt,
                    allSttModels,
                    loadLocalSttModelForOverlay,
                );
            }
        } else {
            resetSpeechToTextModelStrategyEngine();
        }
    }, [
        state.selectedSpeechToTextModelId,
        state.selectedSpeechToTextModelStrategyId,
        state.allSpeechToTextModels,
        state.allSpeechToTextModelStrategies,
        state.runningSpeechToTextModels,
        state.modelUsageData,
        loadLocalSttModelForOverlay,
    ]);

    const localProtagonistId =
        state.localProtagonist?.id ?? state.interactionData?.protagonistIds?.[0] ?? null;

    const displayNameCache = useDisplayNameCache(state.interactionData, localProtagonistId);

    const chatMessages = useMemo(() => {
        if (!state.interactionData) return [];
        const targetChar = state.localProtagonist || state.interactionData.participants?.[0];
        if (!targetChar) return [];
        // Uses perspective history so the overlay only shows messages the protagonist actually perceived
        return getPerspectiveMessageHistory(
            state.interactionData,
            targetChar,
            characterExternalTextMessageTypes,
        ) as TextMessage[];
    }, [state.interactionData, state.localProtagonist]);

    const displayedMessage = chatMessages.length > 0 ? chatMessages[chatMessages.length - 1] : null;

    const activeSpeaker: Character = useMemo(() => {
        if (state.isLoading) {
            if (state.streamingCharacter) return state.streamingCharacter;
            const found =
                state.interactionData?.participants?.find((p) => p.name === state.charName) ||
                state.allCharacters?.find((c) => c.name === state.charName);
            if (found) return found;
            const companionChar = state.interactionData?.participants?.find(
                (p) => p.id !== localProtagonistId,
            );
            if (companionChar) return companionChar;
        }
        if (displayedMessage) return displayedMessage.character;
        if (state.localProtagonist) return state.localProtagonist;
        if (state.interactionData?.participants?.[0]) return state.interactionData.participants[0];

        const placeholderCharacter = { ...defaultCharacter };
        placeholderCharacter.id = 'companion';
        placeholderCharacter.name = state.charName;
        return placeholderCharacter;
    }, [
        displayedMessage,
        state.localProtagonist,
        state.interactionData,
        state.charName,
        state.isLoading,
        state.streamingCharacter,
        state.allCharacters,
        localProtagonistId,
    ]);

    const currentMessage: TextMessage | null = useMemo(() => {
        if (state.isLoading) {
            const streamingMsg: ChatMessage = {
                id: state.lastMessageId || 'streaming',
                character: activeSpeaker,
                text: state.streamingText,
                messageType: 'chat',
                characterClothingWearingStatuses: {},
                currentTools: activeSpeaker.tools ? { ...activeSpeaker.tools } : {},
                modelTextSummaries: {},
                modelInteractionTextSummaries: {},
                kvCacheTextPaths: {},
                kvCacheTextSummaryPaths: {},
                kvCacheInteractionTextSummaries: {},
                firstCreatedTimestamp: Date.now(),
                lastUpdatedTimestamp: Date.now(),
            };
            return streamingMsg;
        }
        return displayedMessage;
    }, [state.isLoading, state.streamingText, state.lastMessageId, activeSpeaker, displayedMessage]);

    const compiledDialogueText = useMemo(() => {
        if (!currentMessage) return '';
        return compileMessageDisplayText(currentMessage);
    }, [
        currentMessage,
        state.interactionData,
        state.localProtagonist,
        state.activeProfileId,
        state.allProfiles,
    ]);

    const targetMessageId = currentMessage?.id || state.lastMessageId || null;

    useEffect(() => {
        setIsReformatToggled(false);
        setDmReformattedText(null);
        setIsEditing(false);
    }, [targetMessageId]);

    const isDecisionModelReady = useMemo(() => {
        void state.selectedDecisionModelId;
        void state.runningDecisionModels;
        void state.allDecisionModels;
        return getDecisionModelEngine().isReady();
    }, [state.selectedDecisionModelId, state.runningDecisionModels, state.allDecisionModels]);

    useEffect(() => {
        if (!isReformatToggled || state.isLoading || !compiledDialogueText || !isDecisionModelReady) {
            if (!isReformatToggled) setDmReformattedText(null);
            return;
        }
        const ctrl = new AbortController();
        reformatTextPerSentenceAsync(compiledDialogueText, { signal: ctrl.signal })
            .then((res) => {
                if (!ctrl.signal.aborted) {
                    setDmReformattedText(res.reformattedText);
                }
            })
            .catch((error) => console.debug('[CompanionOverlay] Dialogue reformat failed:', error));
        return () => ctrl.abort();
    }, [isReformatToggled, state.isLoading, compiledDialogueText, isDecisionModelReady]);

    const handleStartEdit = useCallback(() => {
        if (!currentMessage) return;
        const textToEdit = 'text' in currentMessage ? currentMessage.text : '';
        setEditDraft(textToEdit);
        setIsEditing(true);
    }, [currentMessage]);

    const handleCancelEdit = useCallback(() => {
        setIsEditing(false);
        setEditDraft('');
    }, []);

    const handleSaveEdit = useCallback(() => {
        if (!targetMessageId) return;
        const channel = new BroadcastChannel('lorereactor-companion-sync');
        channel.postMessage({ type: 'SAVE_EDIT', messageId: targetMessageId, text: editDraft });
        channel.close();
        setIsEditing(false);
    }, [targetMessageId, editDraft]);

    useEffect(() => {
        if (isEditing && editTextareaRef.current) {
            editTextareaRef.current.focus();
            editTextareaRef.current.setSelectionRange(editDraft.length, editDraft.length);
        }
    }, [isEditing, editDraft.length]);

    const { rawDisplay, reformattedDisplay, hasFormats } = useMemo(() => {
        if (!compiledDialogueText) {
            return { rawDisplay: null, reformattedDisplay: null, hasFormats: false };
        }
        const rawDisplay = formatDisplayMessageText(compiledDialogueText);
        if (dmReformattedText !== null) {
            return {
                rawDisplay,
                reformattedDisplay: formatDisplayMessageText(dmReformattedText),
                hasFormats: true,
            };
        }
        const segments = detectFormatSegments(compiledDialogueText);
        const hasSegments = segments.some((s) => s.category !== 'normal');
        const conversions = buildCategoryConversionsWithLearning(compiledDialogueText, segments);
        const conversionMap = {} as Record<textType, textType>;
        for (const c of conversions) conversionMap[c.detected] = c.target;
        const reformattedText = applyConversions(compiledDialogueText, conversionMap);
        const actuallyChangesText = reformattedText !== compiledDialogueText;
        return {
            rawDisplay,
            reformattedDisplay: formatDisplayMessageText(reformattedText),
            hasFormats: isDecisionModelReady || (hasSegments && actuallyChangesText),
        };
    }, [compiledDialogueText, dmReformattedText, isDecisionModelReady]);

    const displayedText = isReformatToggled && hasFormats ? reformattedDisplay : rawDisplay;

    // Resolve speaker name using the shared immersion & timeline display name logic
    const displayedSpeakerName = useMemo(() => {
        const speakerChar = state.isLoading
            ? state.streamingCharacter || activeSpeaker
            : currentMessage?.character || activeSpeaker;

        if (!speakerChar?.id || speakerChar.id === 'companion') {
            return speakerChar?.name || state.charName;
        }

        const msgIdx = currentMessage
            ? Math.max(
                  0,
                  chatMessages.findIndex((m) => m.id === currentMessage.id),
              )
            : Math.max(0, chatMessages.length - 1);

        return displayNameCache
            ? resolveDelayedDisplayNameFromCache(
                  displayNameCache,
                  msgIdx,
                  speakerChar.id,
                  currentMessage?.timelineId,
              )
            : 'Unknown Character';
    }, [
        state.isLoading,
        state.streamingCharacter,
        activeSpeaker,
        currentMessage,
        state.charName,
        chatMessages,
        displayNameCache,
    ]);

    const displayedAvatarUrl = state.isLoading
        ? state.avatarUrl || activeSpeaker.images?.default || null
        : state.avatarUrl || currentMessage?.character.images?.default || null;

    const isMessageFromUser = useMemo(() => {
        if (state.isLoading) return false;
        if (currentMessage && state.localProtagonist) {
            return currentMessage.character.id === state.localProtagonist.id;
        }
        return state.isUser;
    }, [state.isLoading, currentMessage, state.localProtagonist, state.isUser]);

    const dialogueTextRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (dialogueTextRef.current && !isEditing) {
            dialogueTextRef.current.scrollTop = dialogueTextRef.current.scrollHeight;
        }
    }, [isEditing]);

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            const target = event.target as Node;
            if (
                settingsMenuRef.current &&
                !settingsMenuRef.current.contains(target) &&
                settingsBtnRef.current &&
                !settingsBtnRef.current.contains(target)
            ) {
                setShowSettingsMenu(false);
            }
        };
        if (showSettingsMenu) document.addEventListener('mousedown', handleClickOutside);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [showSettingsMenu]);

    const filteredProfiles = useMemo(() => {
        const q = modalSearchQuery.toLowerCase();
        if (!q) return state.allProfiles || [];
        return (state.allProfiles || []).filter(
            (p) =>
                p.name.toLowerCase().includes(q) || p.description?.toLowerCase().includes(q),
        );
    }, [state.allProfiles, modalSearchQuery]);

    const filteredModels = useMemo(() => {
        const q = modalSearchQuery.toLowerCase();
        if (!q) return state.allLanguageModels || [];
        return (state.allLanguageModels || []).filter(
            (m) => m.name.toLowerCase().includes(q) || m.backend?.toLowerCase().includes(q),
        );
    }, [state.allLanguageModels, modalSearchQuery]);

    const filteredTextToSpeechModels = useMemo(() => {
        const q = modalSearchQuery.toLowerCase();
        if (!q) return state.allTextToSpeechModels || [];
        return (state.allTextToSpeechModels || []).filter(
            (m) => m.name.toLowerCase().includes(q) || m.backend?.toLowerCase().includes(q),
        );
    }, [state.allTextToSpeechModels, modalSearchQuery]);

    const filteredSpeechToTextModels = useMemo(() => {
        const q = modalSearchQuery.toLowerCase();
        if (!q) return state.allSpeechToTextModels || [];
        return (state.allSpeechToTextModels || []).filter(
            (m) => m.name.toLowerCase().includes(q) || m.backend?.toLowerCase().includes(q),
        );
    }, [state.allSpeechToTextModels, modalSearchQuery]);

    const filteredDecisionModels = useMemo(() => {
        const q = modalSearchQuery.toLowerCase();
        if (!q) return state.allDecisionModels || [];
        return (state.allDecisionModels || []).filter(
            (m) => m.name.toLowerCase().includes(q) || m.backend?.toLowerCase().includes(q),
        );
    }, [state.allDecisionModels, modalSearchQuery]);

    const filteredLanguageModelStrategies = useMemo(() => {
        const q = modalSearchQuery.toLowerCase();
        if (!q) return state.allLanguageModelStrategies || [];
        return (state.allLanguageModelStrategies || []).filter((b) =>
            b.name.toLowerCase().includes(q),
        );
    }, [state.allLanguageModelStrategies, modalSearchQuery]);

    const filteredTextToSpeechModelStrategies = useMemo(() => {
        const q = modalSearchQuery.toLowerCase();
        if (!q) return state.allTextToSpeechModelStrategies || [];
        return (state.allTextToSpeechModelStrategies || []).filter((b) =>
            b.name.toLowerCase().includes(q),
        );
    }, [state.allTextToSpeechModelStrategies, modalSearchQuery]);

    const filteredSpeechToTextModelStrategies = useMemo(() => {
        const q = modalSearchQuery.toLowerCase();
        if (!q) return state.allSpeechToTextModelStrategies || [];
        return (state.allSpeechToTextModelStrategies || []).filter((b) =>
            b.name.toLowerCase().includes(q),
        );
    }, [state.allSpeechToTextModelStrategies, modalSearchQuery]);

    const filteredDecisionModelStrategies = useMemo(() => {
        const q = modalSearchQuery.toLowerCase();
        if (!q) return state.allDecisionModelStrategies || [];
        return (state.allDecisionModelStrategies || []).filter((b) =>
            b.name.toLowerCase().includes(q),
        );
    }, [state.allDecisionModelStrategies, modalSearchQuery]);

    const [actionMenuTarget, setActionMenuTarget] = useState<{ x: number; y: number } | null>(
        null,
    );
    const [menuSearchQuery, setMenuSearchQuery] = useState('');
    const [showActionFormat, setShowActionFormat] = useState(false);
    const [actionWrap, setActionWrap] = useState<ActionWrap>('*');
    const [actionCase, setActionCase] = useState<ActionCase>('first');
    const [actionPunctuation, setActionPunctuation] = useState<ActionPunctuation>('.');
    const [isAutoFormat, setIsAutoFormat] = useState(false);

    const isPointOnCharacter = useCallback(
        (img: HTMLImageElement, clientX: number, clientY: number): boolean => {
            if (!img.naturalWidth || !img.naturalHeight) return true;

            const rect = img.getBoundingClientRect();
            const clickX = clientX - rect.left;
            const clickY = clientY - rect.top;

            const elemWidth = rect.width;
            const elemHeight = rect.height;
            const imgRatio = img.naturalWidth / img.naturalHeight;
            const elemRatio = elemWidth / elemHeight;

            let renderWidth: number;
            let renderHeight: number;
            let renderLeft: number;
            let renderTop: number;

            if (elemRatio > imgRatio) {
                renderHeight = elemHeight;
                renderWidth = elemHeight * imgRatio;
                renderLeft = (elemWidth - renderWidth) / 2;
                renderTop = 0;
            } else {
                renderWidth = elemWidth;
                renderHeight = elemWidth / imgRatio;
                renderLeft = 0;
                renderTop = elemHeight - renderHeight;
            }

            if (
                clickX < renderLeft ||
                clickX > renderLeft + renderWidth ||
                clickY < renderTop ||
                clickY > renderTop + renderHeight
            ) {
                return false;
            }

            try {
                if (!hitCanvasRef.current) {
                    hitCanvasRef.current = document.createElement('canvas');
                    hitCanvasRef.current.width = 1;
                    hitCanvasRef.current.height = 1;
                }
                const ctx = hitCanvasRef.current.getContext('2d', { willReadFrequently: true });
                if (ctx) {
                    const normalizedX = (clickX - renderLeft) / renderWidth;
                    const normalizedY = (clickY - renderTop) / renderHeight;
                    const naturalX = Math.floor(normalizedX * img.naturalWidth);
                    const naturalY = Math.floor(normalizedY * img.naturalHeight);
                    ctx.clearRect(0, 0, 1, 1);
                    ctx.drawImage(img, naturalX, naturalY, 1, 1, 0, 0, 1, 1);
                    const pixel = ctx.getImageData(0, 0, 1, 1).data;
                    if (pixel[3] < 30) {
                        return false;
                    }
                }
            } catch (error) {
                // Geometric fallback
                console.debug('[CompanionOverlay] Canvas hit test failed, using geometric fallback:', error);
            }

            return true;
        },
        [],
    );

    const handleAvatarClick = useCallback(
        (e: React.MouseEvent<HTMLImageElement>) => {
            if (!isPointOnCharacter(e.currentTarget, e.clientX, e.clientY)) {
                return;
            }
            e.stopPropagation();
            setActionMenuTarget((prev) => (prev ? null : { x: e.clientX, y: e.clientY }));
        },
        [isPointOnCharacter],
    );

    const handleAvatarMouseMove = useCallback(
        (e: React.MouseEvent<HTMLImageElement>) => {
            const onChar = isPointOnCharacter(e.currentTarget, e.clientX, e.clientY);
            e.currentTarget.style.cursor = onChar ? 'pointer' : 'default';
        },
        [isPointOnCharacter],
    );

    const handleClose = useCallback(async () => {
        try {
            const channel = new BroadcastChannel('lorereactor-companion-sync');
            channel.postMessage({ type: 'OVERLAY_CLOSED' });
            channel.close();
            await getCurrentWebviewWindow().hide();
        } catch (error) {
            console.warn('[CompanionOverlay] Failed to close the companion overlay cleanly:', error);
        }
    }, []);

    useEffect(() => {
        let unlisten: (() => void) | undefined;
        try {
            getCurrentWebviewWindow()
                .onCloseRequested((event) => {
                    event.preventDefault();
                    handleClose();
                })
                .then((fn) => {
                    unlisten = fn;
                })
                .catch((error) => console.debug('[CompanionOverlay] Could not register the overlay close handler:', error));
        } catch (error) {
            console.debug('[CompanionOverlay] Overlay close handler unavailable:', error);
        }
        return () => {
            if (unlisten) unlisten();
        };
    }, [handleClose]);

    useEffect(() => {
        const handleBeforeUnload = () => {
            try {
                const channel = new BroadcastChannel('lorereactor-companion-sync');
                channel.postMessage({ type: 'OVERLAY_CLOSED' });
                channel.close();
            } catch (error) {
                console.debug('[CompanionOverlay] Could not announce that the overlay closed:', error);
            }
        };
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => window.removeEventListener('beforeunload', handleBeforeUnload);
    }, []);

    const handleActivateProfile = useCallback((profileId: string) => {
        const channel = new BroadcastChannel('lorereactor-companion-sync');
        channel.postMessage({ type: 'ACTIVATE_PROFILE', profileId });
        channel.close();
    }, []);

    const handleEditProfile = useCallback((profile: Profile) => {
        setEditingProfile(profile);
        setActiveSettingsModal('profile-edit');
    }, []);

    const handleSaveProfile = useCallback((updatedProfile: Profile) => {
        const channel = new BroadcastChannel('lorereactor-companion-sync');
        channel.postMessage({ type: 'UPDATE_PROFILE', profile: updatedProfile });
        channel.close();
        setActiveSettingsModal('profile-list');
        setEditingProfile(null);
    }, []);

    const handleToggleMic = useCallback(async () => {
        if (isMicLoading || isTranscribing) return;
        const stt = getSpeechToTextModelEngine();
        const activeStrategy = useRuntimeStore.getState().activeSpeechToTextModelStrategy;
        const useStrategy = Boolean(
            state.selectedSpeechToTextModelStrategyId &&
                activeStrategy &&
                activeStrategy.speechToTextModelIds.length > 0,
        );

        const appendTranscript = (text: string) =>
            setInputText((prev) => prev + (prev ? ' ' : '') + text);

        if (isRecording) {
            if (useStrategy) {
                try {
                    await getSpeechToTextModelStrategyEngine().stopRecording();
                    return;
                } catch (error) {
                    // Fall through to direct engine
                    console.warn('[CompanionOverlay] Could not stop the speech-to-text strategy engine, using the direct engine:', error);
                }
            }
            await stt.stopRecording();
            return;
        }

        if (useStrategy) {
            let started = false;
            try {
                started =
                    await getSpeechToTextModelStrategyEngine().startRecording(appendTranscript);
            } catch {
                started = false;
            }
            if (started) return;
            if (!stt.getContext()) return;
        }

        await stt.startRecording(appendTranscript);
    }, [isMicLoading, isTranscribing, isRecording, state.selectedSpeechToTextModelStrategyId]);

    const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files ? Array.from(e.target.files) : [];
        for (const file of files) {
            const reader = new FileReader();
            reader.onload = () => {
                setPendingFiles((prev) => [
                    ...prev,
                    { name: file.name, base64: reader.result as string },
                ]);
            };
            reader.readAsDataURL(file);
        }
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const removeFile = (index: number) => {
        setPendingFiles((prev) => prev.filter((_, i) => i !== index));
    };

    const handleSend = useCallback(() => {
        const trimmed = inputText;
        if (!trimmed && pendingFiles.length === 0) return;
        if (state.isLoading) return;
        const channel = new BroadcastChannel('lorereactor-companion-sync');
        channel.postMessage({ type: 'SEND_MESSAGE', text: trimmed, files: pendingFiles });
        channel.close();
        setInputText('');
        setPendingFiles([]);
        setIsInputFocused(false);
        inputRef.current?.blur();
    }, [inputText, pendingFiles, state.isLoading]);

    const slash = useSlashAutocomplete({
        inputText,
        setInputText,
        interactionData: state.interactionData,
        localProtagonist: state.localProtagonist,
        focusInput: () => inputRef.current?.focus(),
        canSubmit: true,
        onSubmit: handleSend,
    });

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (slash.handleKeyDown(e)) return;
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
        if (e.key === 'Escape') {
            inputRef.current?.blur();
            setIsInputFocused(false);
        }
    };

    const handleInterject = useCallback(
        (label: string) => {
            if (state.isLoading) return;
            const channel = new BroadcastChannel('lorereactor-companion-sync');
            channel.postMessage({
                type: 'INTERJECT_ACTION',
                label,
                format: isAutoFormat
                    ? undefined
                    : { wrap: actionWrap, casing: actionCase, punctuation: actionPunctuation },
            });
            channel.close();
            setActionMenuTarget(null);
        },
        [state.isLoading, isAutoFormat, actionWrap, actionCase, actionPunctuation],
    );

    const onAddAction = useCallback((label: string) => {
        const trimmed = label.trim();
        if (!trimmed) return;
        setState((prev) => {
            if (trimmed in prev.allActions) {
                return prev;
            }
            return {
                ...prev,
                allActions: { ...prev.allActions, [trimmed]: 0 },
            };
        });
        const channel = new BroadcastChannel('lorereactor-companion-sync');
        channel.postMessage({ type: 'ADD_ACTION', label: trimmed });
        channel.close();
    }, []);

    const onDeleteAction = useCallback((label: string) => {
        setState((prev) => {
            const { [label]: _, ...rest } = prev.allActions;
            return { ...prev, allActions: rest };
        });
        const channel = new BroadcastChannel('lorereactor-companion-sync');
        channel.postMessage({ type: 'DELETE_ACTION', label });
        channel.close();
    }, []);

    const filteredActions = useMemo((): [string, number][] => {
        const query = menuSearchQuery.toLowerCase();
        const entries = Object.entries(state.allActions || {});
        const filtered = query
            ? entries.filter(([label]) => label.toLowerCase().includes(query))
            : entries;
        return filtered.sort(([labelA, countA], [labelB, countB]) =>
            countB !== countA ? countB - countA : labelA.localeCompare(labelB),
        );
    }, [state.allActions, menuSearchQuery]);

    const activeProfileId = state.activeProfileId || null;
    const selectedLanguageModelId =
        state.selectedModelId ?? state.selectedLanguageModelId ?? null;
    const isLive = selectedLanguageModelId || state.selectedLanguageModelStrategyId;
    const statusLabel = state.isLoading ? 'Responding' : isLive ? 'Live' : 'Idle';
    const statusColorClass = state.isLoading ? 'active' : isLive ? '' : 'idle';

    return (
        <div
            ref={containerRef}
            className="pip-overlay-container"
            onClick={() => setActionMenuTarget(null)}
        >
            <div className="pip-header" data-tauri-drag-region>
                <div className="pip-header-title" data-tauri-drag-region>
                    LoreReactor™
                </div>
                <div className="pip-header-actions">
                    <div className="pip-status-indicator">
                        <div className={`pip-status-dot ${statusColorClass}`} />
                        <span>{statusLabel}</span>
                    </div>
                    <button
                        ref={settingsBtnRef}
                        type="button"
                        className="pip-inapp-close pip-settings-btn"
                        onClick={() => setShowSettingsMenu((prev) => !prev)}
                        title="Settings"
                    >
                        ⚙️
                    </button>
                    <button
                        type="button"
                        className="pip-inapp-close pip-close-btn"
                        onClick={handleClose}
                        title="Close Overlay"
                    >
                        ✕
                    </button>
                </div>
            </div>

            {showSettingsMenu && (
                <div ref={settingsMenuRef} className="pip-settings-menu">
                    <div
                        className="pip-settings-menu-item"
                        onClick={() => {
                            setActiveSettingsModal('profile-list');
                            setShowSettingsMenu(false);
                            setModalSearchQuery('');
                        }}
                    >
                        <span>{entityIcons.profile}</span> Profile
                    </div>
                    <div
                        className="pip-settings-menu-item"
                        onClick={() => {
                            setActiveSettingsModal('languageModel');
                            setShowSettingsMenu(false);
                            setModalSearchQuery('');
                        }}
                    >
                        <span>{entityIcons.languageModel}</span> Language Model
                    </div>
                    <div
                        className="pip-settings-menu-item"
                        onClick={() => {
                            setActiveSettingsModal('textToSpeechModel');
                            setShowSettingsMenu(false);
                            setModalSearchQuery('');
                        }}
                    >
                        <span>{entityIcons.textToSpeechModel}</span> Text-To-Speech Model
                    </div>
                    <div
                        className="pip-settings-menu-item"
                        onClick={() => {
                            setActiveSettingsModal('speechToTextModel');
                            setShowSettingsMenu(false);
                            setModalSearchQuery('');
                        }}
                    >
                        <span>{entityIcons.speechToTextModel}</span> Speech-To-Text Model
                    </div>
                    <div
                        className="pip-settings-menu-item"
                        onClick={() => {
                            setActiveSettingsModal('decisionModel');
                            setShowSettingsMenu(false);
                            setModalSearchQuery('');
                        }}
                    >
                        <span>{entityIcons.decisionModel}</span> Decision Model
                    </div>
                    <div
                        className="pip-settings-menu-item"
                        onClick={() => {
                            setActiveSettingsModal('languageModelStrategy');
                            setShowSettingsMenu(false);
                            setModalSearchQuery('');
                        }}
                    >
                        <span>{entityIcons.languageModelStrategy}</span> Language Model Strategy
                    </div>
                    <div
                        className="pip-settings-menu-item"
                        onClick={() => {
                            setActiveSettingsModal('textToSpeechModelStrategy');
                            setShowSettingsMenu(false);
                            setModalSearchQuery('');
                        }}
                    >
                        <span>{entityIcons.textToSpeechModelStrategy}</span> Text-To-Speech Strategy
                    </div>
                    <div
                        className="pip-settings-menu-item"
                        onClick={() => {
                            setActiveSettingsModal('speechToTextModelStrategy');
                            setShowSettingsMenu(false);
                            setModalSearchQuery('');
                        }}
                    >
                        <span>{entityIcons.speechToTextModelStrategy}</span> Speech-To-Text Strategy
                    </div>
                    <div
                        className="pip-settings-menu-item"
                        onClick={() => {
                            setActiveSettingsModal('decisionModelStrategy');
                            setShowSettingsMenu(false);
                            setModalSearchQuery('');
                        }}
                    >
                        <span>{entityIcons.decisionModelStrategy}</span> Decision Strategy
                    </div>
                    <div
                        className="pip-settings-menu-item"
                        onClick={() => {
                            setShowDialogueBox((prev) => !prev);
                            setShowSettingsMenu(false);
                        }}
                    >
                        <span>{showDialogueBox ? '💬' : '🗨️'}</span>{' '}
                        {showDialogueBox ? 'Hide Dialogue' : 'Show Dialogue'}
                    </div>
                </div>
            )}

            <div className="pip-avatar-stage">
                {displayedAvatarUrl && state.locationBackgroundUrl && (
                    <>
                        <div
                            className="pip-location-bg"
                            style={{ backgroundImage: `url(${state.locationBackgroundUrl})` }}
                        />
                        <div className="pip-location-vignette" />
                    </>
                )}

                {displayedAvatarUrl ? (
                    <img
                        src={displayedAvatarUrl}
                        alt={displayedSpeakerName}
                        title="Click to interact"
                        crossOrigin="use-credentials"
                        className={`pip-avatar-img ${state.isLoading ? 'speaking' : ''}`}
                        onClick={handleAvatarClick}
                        onMouseMove={handleAvatarMouseMove}
                    />
                ) : (
                    <div
                        className={`pip-anonymous-fullscreen ${state.isLoading ? 'speaking' : ''}`}
                        onClick={(e) => {
                            e.stopPropagation();
                            setActionMenuTarget((prev) =>
                                prev ? null : { x: e.clientX, y: e.clientY },
                            );
                        }}
                        title="Click to interact"
                    >
                        <div className="pip-anonymous-dots">
                            <span />
                            <span />
                            <span />
                        </div>
                    </div>
                )}
            </div>

            {actionMenuTarget && (
                <ActionMenu
                    actionMenuTarget={actionMenuTarget}
                    interactionDataExists={!!state.interactionData}
                    menuSearchQuery={menuSearchQuery}
                    setMenuSearchQuery={setMenuSearchQuery}
                    showActionFormat={showActionFormat}
                    setShowActionFormat={setShowActionFormat}
                    actionWrap={actionWrap}
                    setActionWrap={setActionWrap}
                    actionCase={actionCase}
                    setActionCase={setActionCase}
                    actionPunctuation={actionPunctuation}
                    setActionPunctuation={setActionPunctuation}
                    isAutoFormat={isAutoFormat}
                    setIsAutoFormat={setIsAutoFormat}
                    filteredActions={filteredActions}
                    isModelReady={true}
                    localProtagonist={state.localProtagonist}
                    onAddAction={onAddAction}
                    onDeleteAction={onDeleteAction}
                    onActionInterject={handleInterject}
                />
            )}

            <div className="pip-content-spacer" />

            {showDialogueBox && (
                <div className="pip-dialogue-box">
                    <div className={`pip-dialogue-name ${isMessageFromUser ? 'user' : ''}`}>
                        {displayedSpeakerName}
                    </div>
                    <div className="pip-dialogue-actions">
                        {isEditing ? (
                            <>
                                <button
                                    type="button"
                                    className="pip-dialogue-action-btn"
                                    onClick={handleCancelEdit}
                                    title="Cancel Edit"
                                >
                                    ✕
                                </button>
                                <button
                                    type="button"
                                    className="pip-dialogue-action-btn pip-dialogue-action-btn-save"
                                    onClick={handleSaveEdit}
                                    title="Save Edit"
                                >
                                    💾
                                </button>
                            </>
                        ) : (
                            <>
                                {!state.isLoading && (
                                    <button
                                        className={`pip-dialogue-action-btn ${isReformatToggled ? 'pip-dialogue-action-btn-active' : ''}`}
                                        onClick={() => setIsReformatToggled((prev) => !prev)}
                                        title={
                                            isReformatToggled
                                                ? 'Revert to Raw Text'
                                                : 'Apply Auto-Reformat'
                                        }
                                        disabled={!hasFormats}
                                    >
                                        ✨
                                    </button>
                                )}
                                {state.isLoading ? (
                                    <button
                                        className="pip-dialogue-action-btn pip-dialogue-action-btn-stop"
                                        onClick={() => {
                                            const c = new BroadcastChannel(
                                                'lorereactor-companion-sync',
                                            );
                                            c.postMessage({ type: 'STOP_GENERATION' });
                                            c.close();
                                        }}
                                        title="Stop Generation"
                                    >
                                        ⏹
                                    </button>
                                ) : (
                                    <button
                                        className="pip-dialogue-action-btn"
                                        onClick={() => {
                                            if (!targetMessageId) return;
                                            const c = new BroadcastChannel(
                                                'lorereactor-companion-sync',
                                            );
                                            c.postMessage({
                                                type: 'RESUME_GENERATION',
                                                messageId: targetMessageId,
                                            });
                                            c.close();
                                        }}
                                        title="Resume Generation"
                                        disabled={!targetMessageId}
                                    >
                                        ▶
                                    </button>
                                )}
                                {!state.isLoading && (
                                    <button
                                        className="pip-dialogue-action-btn"
                                        onClick={() => {
                                            if (!targetMessageId) return;
                                            const c = new BroadcastChannel(
                                                'lorereactor-companion-sync',
                                            );
                                            c.postMessage({
                                                type: 'RESTART_GENERATION',
                                                messageId: targetMessageId,
                                            });
                                            c.close();
                                        }}
                                        title="Regenerate Response"
                                        disabled={!targetMessageId}
                                    >
                                        ↻
                                    </button>
                                )}
                                {!state.isLoading && (
                                    <button
                                        className="pip-dialogue-action-btn"
                                        onClick={handleStartEdit}
                                        title="Edit Message"
                                        disabled={!targetMessageId}
                                    >
                                        ✎
                                    </button>
                                )}
                            </>
                        )}
                    </div>
                    <div
                        className={`pip-dialogue-text ${isEditing ? 'pip-dialogue-text-editing' : ''}`}
                        ref={dialogueTextRef}
                    >
                        {state.isLoading && !state.streamingText ? (
                            <div className="pip-thinking-dots">
                                <span></span>
                                <span></span>
                                <span></span>
                            </div>
                        ) : isEditing ? (
                            <textarea
                                ref={editTextareaRef}
                                value={editDraft}
                                onChange={(e) => setEditDraft(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Escape') {
                                        e.preventDefault();
                                        handleCancelEdit();
                                    }
                                }}
                                className="pip-edit-textarea"
                            />
                        ) : displayedText ? (
                            displayedText
                        ) : (
                            <div className="pip-empty-state">Awaiting interaction...</div>
                        )}
                    </div>
                </div>
            )}

            {!isEditing && (
                <>
                    {pendingFiles.length > 0 && (
                        <div className="pip-file-chips-container">
                            {pendingFiles.map((file, i) => (
                                <div key={i} className="pip-file-chip">
                                    <span className="pip-file-chip-name">📎 {file.name}</span>
                                    <button
                                        onClick={() => removeFile(i)}
                                        className="pip-file-chip-remove"
                                    >
                                        ×
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}
                    <div className="pip-input-trigger-zone" />
                    <div
                        className={`pip-stealth-input-wrapper ${isInputFocused || slash.isOpen || pendingFiles.length > 0 || isRecording || isMicLoading || isTranscribing ? 'focused has-autocomplete' : ''}`}
                    >
                        {slash.isOpen && <SlashAutocompleteMenu {...slash.menuProps} />}
                        <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="pip-input-icon-btn"
                            title="Attach File"
                            disabled={state.isLoading}
                        >
                            📎
                        </button>
                        <input
                            type="file"
                            ref={fileInputRef}
                            className="pip-hidden-file-input"
                            onChange={handleFileSelected}
                            multiple
                        />
                        <input
                            ref={inputRef}
                            type="text"
                            className="pip-stealth-input"
                            placeholder="Say something or type / for commands"
                            value={inputText}
                            onChange={(e) => {
                                setInputText(e.target.value);
                                // The chat window runs the timers, so it has to hear of the draft.
                                const channel = new BroadcastChannel('lorereactor-companion-sync');
                                channel.postMessage({
                                    type: 'DRAFT_EDIT',
                                    hasDraft: e.target.value.trim().length > 0,
                                });
                                channel.close();
                            }}
                            onKeyDown={handleKeyDown}
                            {...slash.inputAriaProps}
                            onFocus={() => setIsInputFocused(true)}
                            onBlur={() => setIsInputFocused(false)}
                            autoComplete="off"
                            disabled={state.isLoading}
                        />
                        <button
                            type="button"
                            onClick={handleToggleMic}
                            className={`pip-input-icon-btn ${isRecording ? 'recording' : ''}`}
                            title={
                                isMicLoading
                                    ? 'Loading STT...'
                                    : isTranscribing
                                      ? 'Transcribing...'
                                      : isRecording
                                        ? 'Stop Recording'
                                        : 'Record Audio'
                            }
                            disabled={state.isLoading || isMicLoading || isTranscribing}
                        >
                            {isMicLoading || isTranscribing
                                ? '⏳'
                                : entityIcons.speechToTextModel}
                        </button>
                    </div>
                </>
            )}

            {activeSettingsModal === 'profile-list' && (
                <div
                    className="modal-overlay pip-modal-overlay"
                    onClick={() => setActiveSettingsModal(null)}
                >
                    <div
                        className="modal-content pip-modal-content"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-header pip-modal-header">
                            <h2 className="pip-modal-title">Select Profile</h2>
                            <button
                                className="close-button pip-modal-close"
                                onClick={() => setActiveSettingsModal(null)}
                            >
                                ×
                            </button>
                        </div>
                        <div className="pip-modal-search-wrapper">
                            <input
                                type="text"
                                className="pip-settings-search"
                                placeholder="Search profiles..."
                                value={modalSearchQuery}
                                onChange={(e) => setModalSearchQuery(e.target.value)}
                                autoFocus
                            />
                        </div>
                        <div className="pip-settings-list pip-settings-list-wrapper">
                            {filteredProfiles.map((profile) => (
                                <div
                                    key={profile.id}
                                    className={`pip-settings-item ${activeProfileId === profile.id ? 'selected' : ''}`}
                                    onClick={() => handleActivateProfile(profile.id)}
                                >
                                    <div className="pip-settings-item-info">
                                        <div className="pip-settings-item-title">
                                            {profile.name}
                                        </div>
                                        {profile.description && (
                                            <div className="pip-settings-item-sub">
                                                {profile.description}
                                            </div>
                                        )}
                                    </div>
                                    <div className="pip-settings-item-actions">
                                        <button
                                            className="pip-settings-item-btn"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                handleEditProfile(profile);
                                            }}
                                            title="Edit Profile (General)"
                                        >
                                            ✎
                                        </button>
                                    </div>
                                </div>
                            ))}
                            {filteredProfiles.length === 0 && (
                                <div className="pip-modal-empty">No profiles found.</div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {activeSettingsModal === 'profile-edit' && editingProfile && (
                <CompanionOverlayProfileEditor
                    profile={editingProfile}
                    onClose={() => {
                        setActiveSettingsModal('profile-list');
                        setEditingProfile(null);
                    }}
                    onSave={handleSaveProfile}
                    allCharacters={state.allCharacters || []}
                />
            )}

            {activeSettingsModal === 'languageModel' && (
                <div
                    className="modal-overlay pip-modal-overlay"
                    onClick={() => setActiveSettingsModal(null)}
                >
                    <div
                        className="modal-content pip-modal-content"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-header pip-modal-header">
                            <h2 className="pip-modal-title">Select Language Model</h2>
                            <button
                                className="close-button pip-modal-close"
                                onClick={() => setActiveSettingsModal(null)}
                            >
                                ×
                            </button>
                        </div>
                        <div className="pip-modal-search-wrapper">
                            <input
                                type="text"
                                className="pip-settings-search"
                                placeholder="Search models..."
                                value={modalSearchQuery}
                                onChange={(e) => setModalSearchQuery(e.target.value)}
                                autoFocus
                            />
                        </div>
                        <div className="pip-settings-list pip-settings-list-wrapper">
                            {filteredModels.map((m) => (
                                <div
                                    key={m.id}
                                    className={`pip-settings-item ${selectedLanguageModelId === m.id ? 'selected' : ''}`}
                                    onClick={() => {
                                        const c = new BroadcastChannel(
                                            'lorereactor-companion-sync',
                                        );
                                        const newId = selectedLanguageModelId === m.id ? '' : m.id;
                                        c.postMessage({ type: 'SELECT_MODEL', modelId: newId });
                                        c.close();
                                    }}
                                >
                                    <div className="pip-settings-item-info">
                                        <div className="pip-settings-item-title">{m.name}</div>
                                        {m.backend && (
                                            <div className="pip-settings-item-sub">{m.backend}</div>
                                        )}
                                    </div>
                                </div>
                            ))}
                            {filteredModels.length === 0 && (
                                <div className="pip-modal-empty">No models found.</div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {activeSettingsModal === 'textToSpeechModel' && (
                <div
                    className="modal-overlay pip-modal-overlay"
                    onClick={() => setActiveSettingsModal(null)}
                >
                    <div
                        className="modal-content pip-modal-content"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-header pip-modal-header">
                            <h2 className="pip-modal-title">Select Text-To-Speech Model</h2>
                            <button
                                className="close-button pip-modal-close"
                                onClick={() => setActiveSettingsModal(null)}
                            >
                                ×
                            </button>
                        </div>
                        <div className="pip-modal-search-wrapper">
                            <input
                                type="text"
                                className="pip-settings-search"
                                placeholder="Search text-to-speech models..."
                                value={modalSearchQuery}
                                onChange={(e) => setModalSearchQuery(e.target.value)}
                                autoFocus
                            />
                        </div>
                        <div className="pip-settings-list pip-settings-list-wrapper">
                            {filteredTextToSpeechModels.map((m) => (
                                <div
                                    key={m.id}
                                    className={`pip-settings-item ${state.selectedTextToSpeechModelId === m.id ? 'selected' : ''}`}
                                    onClick={() => {
                                        const c = new BroadcastChannel(
                                            'lorereactor-companion-sync',
                                        );
                                        const newId =
                                            state.selectedTextToSpeechModelId === m.id ? '' : m.id;
                                        c.postMessage({
                                            type: 'SELECT_TEXT_TO_SPEECH_MODEL',
                                            modelId: newId,
                                        });
                                        c.close();
                                    }}
                                >
                                    <div className="pip-settings-item-info">
                                        <div className="pip-settings-item-title">{m.name}</div>
                                        {m.backend && (
                                            <div className="pip-settings-item-sub">{m.backend}</div>
                                        )}
                                    </div>
                                </div>
                            ))}
                            {filteredTextToSpeechModels.length === 0 && (
                                <div className="pip-modal-empty">
                                    No text-to-speech models found.
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {activeSettingsModal === 'speechToTextModel' && (
                <div
                    className="modal-overlay pip-modal-overlay"
                    onClick={() => setActiveSettingsModal(null)}
                >
                    <div
                        className="modal-content pip-modal-content"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-header pip-modal-header">
                            <h2 className="pip-modal-title">Select Speech-To-Text Model</h2>
                            <button
                                className="close-button pip-modal-close"
                                onClick={() => setActiveSettingsModal(null)}
                            >
                                ×
                            </button>
                        </div>
                        <div className="pip-modal-search-wrapper">
                            <input
                                type="text"
                                className="pip-settings-search"
                                placeholder="Search speech-to-text models..."
                                value={modalSearchQuery}
                                onChange={(e) => setModalSearchQuery(e.target.value)}
                                autoFocus
                            />
                        </div>
                        <div className="pip-settings-list pip-settings-list-wrapper">
                            {filteredSpeechToTextModels.map((m) => (
                                <div
                                    key={m.id}
                                    className={`pip-settings-item ${state.selectedSpeechToTextModelId === m.id ? 'selected' : ''}`}
                                    onClick={() => {
                                        const c = new BroadcastChannel(
                                            'lorereactor-companion-sync',
                                        );
                                        const newId =
                                            state.selectedSpeechToTextModelId === m.id ? '' : m.id;
                                        c.postMessage({
                                            type: 'SELECT_SPEECH_TO_TEXT_MODEL',
                                            modelId: newId,
                                        });
                                        c.close();
                                    }}
                                >
                                    <div className="pip-settings-item-info">
                                        <div className="pip-settings-item-title">{m.name}</div>
                                        {m.backend && (
                                            <div className="pip-settings-item-sub">{m.backend}</div>
                                        )}
                                    </div>
                                </div>
                            ))}
                            {filteredSpeechToTextModels.length === 0 && (
                                <div className="pip-modal-empty">
                                    No speech-to-text models found.
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {activeSettingsModal === 'decisionModel' && (
                <div
                    className="modal-overlay pip-modal-overlay"
                    onClick={() => setActiveSettingsModal(null)}
                >
                    <div
                        className="modal-content pip-modal-content"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-header pip-modal-header">
                            <h2 className="pip-modal-title">Select Decision Model</h2>
                            <button
                                className="close-button pip-modal-close"
                                onClick={() => setActiveSettingsModal(null)}
                            >
                                ×
                            </button>
                        </div>
                        <div className="pip-modal-search-wrapper">
                            <input
                                type="text"
                                className="pip-settings-search"
                                placeholder="Search decision models..."
                                value={modalSearchQuery}
                                onChange={(e) => setModalSearchQuery(e.target.value)}
                                autoFocus
                            />
                        </div>
                        <div className="pip-settings-list pip-settings-list-wrapper">
                            {filteredDecisionModels.map((m) => (
                                <div
                                    key={m.id}
                                    className={`pip-settings-item ${state.selectedDecisionModelId === m.id ? 'selected' : ''}`}
                                    onClick={() => {
                                        const c = new BroadcastChannel(
                                            'lorereactor-companion-sync',
                                        );
                                        const newId =
                                            state.selectedDecisionModelId === m.id ? '' : m.id;
                                        c.postMessage({
                                            type: 'SELECT_DECISION_MODEL',
                                            modelId: newId,
                                        });
                                        c.close();
                                    }}
                                >
                                    <div className="pip-settings-item-info">
                                        <div className="pip-settings-item-title">{m.name}</div>
                                        {m.backend && (
                                            <div className="pip-settings-item-sub">{m.backend}</div>
                                        )}
                                    </div>
                                </div>
                            ))}
                            {filteredDecisionModels.length === 0 && (
                                <div className="pip-modal-empty">No decision models found.</div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {activeSettingsModal === 'languageModelStrategy' && (
                <div
                    className="modal-overlay pip-modal-overlay"
                    onClick={() => setActiveSettingsModal(null)}
                >
                    <div
                        className="modal-content pip-modal-content"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-header pip-modal-header">
                            <h2 className="pip-modal-title">Select Language Model Strategy</h2>
                            <button
                                className="close-button pip-modal-close"
                                onClick={() => setActiveSettingsModal(null)}
                            >
                                ×
                            </button>
                        </div>
                        <div className="pip-modal-search-wrapper">
                            <input
                                type="text"
                                className="pip-settings-search"
                                placeholder="Search language model strategies..."
                                value={modalSearchQuery}
                                onChange={(e) => setModalSearchQuery(e.target.value)}
                                autoFocus
                            />
                        </div>
                        <div className="pip-settings-list pip-settings-list-wrapper">
                            {filteredLanguageModelStrategies.map((b) => (
                                <div
                                    key={b.id}
                                    className={`pip-settings-item ${state.selectedLanguageModelStrategyId === b.id ? 'selected' : ''}`}
                                    onClick={() => {
                                        const c = new BroadcastChannel(
                                            'lorereactor-companion-sync',
                                        );
                                        const newId =
                                            state.selectedLanguageModelStrategyId === b.id
                                                ? ''
                                                : b.id;
                                        c.postMessage({
                                            type: 'SELECT_LANGUAGE_MODEL_STRATEGY',
                                            strategyId: newId,
                                        });
                                        c.close();
                                    }}
                                >
                                    <div className="pip-settings-item-info">
                                        <div className="pip-settings-item-title">{b.name}</div>
                                    </div>
                                </div>
                            ))}
                            {filteredLanguageModelStrategies.length === 0 && (
                                <div className="pip-modal-empty">
                                    No language model strategies found.
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {activeSettingsModal === 'textToSpeechModelStrategy' && (
                <div
                    className="modal-overlay pip-modal-overlay"
                    onClick={() => setActiveSettingsModal(null)}
                >
                    <div
                        className="modal-content pip-modal-content"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-header pip-modal-header">
                            <h2 className="pip-modal-title">Select Text-To-Speech Strategy</h2>
                            <button
                                className="close-button pip-modal-close"
                                onClick={() => setActiveSettingsModal(null)}
                            >
                                ×
                            </button>
                        </div>
                        <div className="pip-modal-search-wrapper">
                            <input
                                type="text"
                                className="pip-settings-search"
                                placeholder="Search text-to-speech strategies..."
                                value={modalSearchQuery}
                                onChange={(e) => setModalSearchQuery(e.target.value)}
                                autoFocus
                            />
                        </div>
                        <div className="pip-settings-list pip-settings-list-wrapper">
                            {filteredTextToSpeechModelStrategies.map((b) => (
                                <div
                                    key={b.id}
                                    className={`pip-settings-item ${state.selectedTextToSpeechModelStrategyId === b.id ? 'selected' : ''}`}
                                    onClick={() => {
                                        const c = new BroadcastChannel(
                                            'lorereactor-companion-sync',
                                        );
                                        const newId =
                                            state.selectedTextToSpeechModelStrategyId === b.id
                                                ? ''
                                                : b.id;
                                        c.postMessage({
                                            type: 'SELECT_TEXT_TO_SPEECH_MODEL_STRATEGY',
                                            strategyId: newId,
                                        });
                                        c.close();
                                    }}
                                >
                                    <div className="pip-settings-item-info">
                                        <div className="pip-settings-item-title">{b.name}</div>
                                    </div>
                                </div>
                            ))}
                            {filteredTextToSpeechModelStrategies.length === 0 && (
                                <div className="pip-modal-empty">
                                    No text-to-speech strategies found.
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {activeSettingsModal === 'speechToTextModelStrategy' && (
                <div
                    className="modal-overlay pip-modal-overlay"
                    onClick={() => setActiveSettingsModal(null)}
                >
                    <div
                        className="modal-content pip-modal-content"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-header pip-modal-header">
                            <h2 className="pip-modal-title">Select Speech-To-Text Strategy</h2>
                            <button
                                className="close-button pip-modal-close"
                                onClick={() => setActiveSettingsModal(null)}
                            >
                                ×
                            </button>
                        </div>
                        <div className="pip-modal-search-wrapper">
                            <input
                                type="text"
                                className="pip-settings-search"
                                placeholder="Search speech-to-text strategies..."
                                value={modalSearchQuery}
                                onChange={(e) => setModalSearchQuery(e.target.value)}
                                autoFocus
                            />
                        </div>
                        <div className="pip-settings-list pip-settings-list-wrapper">
                            {filteredSpeechToTextModelStrategies.map((b) => (
                                <div
                                    key={b.id}
                                    className={`pip-settings-item ${state.selectedSpeechToTextModelStrategyId === b.id ? 'selected' : ''}`}
                                    onClick={() => {
                                        const c = new BroadcastChannel(
                                            'lorereactor-companion-sync',
                                        );
                                        const newId =
                                            state.selectedSpeechToTextModelStrategyId === b.id
                                                ? ''
                                                : b.id;
                                        c.postMessage({
                                            type: 'SELECT_SPEECH_TO_TEXT_MODEL_STRATEGY',
                                            strategyId: newId,
                                        });
                                        c.close();
                                    }}
                                >
                                    <div className="pip-settings-item-info">
                                        <div className="pip-settings-item-title">{b.name}</div>
                                    </div>
                                </div>
                            ))}
                            {filteredSpeechToTextModelStrategies.length === 0 && (
                                <div className="pip-modal-empty">
                                    No speech-to-text strategies found.
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {activeSettingsModal === 'decisionModelStrategy' && (
                <div
                    className="modal-overlay pip-modal-overlay"
                    onClick={() => setActiveSettingsModal(null)}
                >
                    <div
                        className="modal-content pip-modal-content"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-header pip-modal-header">
                            <h2 className="pip-modal-title">Select Decision Strategy</h2>
                            <button
                                className="close-button pip-modal-close"
                                onClick={() => setActiveSettingsModal(null)}
                            >
                                ×
                            </button>
                        </div>
                        <div className="pip-modal-search-wrapper">
                            <input
                                type="text"
                                className="pip-settings-search"
                                placeholder="Search decision strategies..."
                                value={modalSearchQuery}
                                onChange={(e) => setModalSearchQuery(e.target.value)}
                                autoFocus
                            />
                        </div>
                        <div className="pip-settings-list pip-settings-list-wrapper">
                            {filteredDecisionModelStrategies.map((b) => (
                                <div
                                    key={b.id}
                                    className={`pip-settings-item ${state.selectedDecisionModelStrategyId === b.id ? 'selected' : ''}`}
                                    onClick={() => {
                                        const c = new BroadcastChannel(
                                            'lorereactor-companion-sync',
                                        );
                                        const newId =
                                            state.selectedDecisionModelStrategyId === b.id
                                                ? ''
                                                : b.id;
                                        c.postMessage({
                                            type: 'SELECT_DECISION_MODEL_STRATEGY',
                                            strategyId: newId,
                                        });
                                        c.close();
                                    }}
                                >
                                    <div className="pip-settings-item-info">
                                        <div className="pip-settings-item-title">{b.name}</div>
                                    </div>
                                </div>
                            ))}
                            {filteredDecisionModelStrategies.length === 0 && (
                                <div className="pip-modal-empty">No decision strategies found.</div>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}