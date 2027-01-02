// src/frontend_src/components/CharacterEditorModal.tsx

import type React from 'react';
import { useState, useMemo, useEffect, useRef } from 'react';
import type {
    Character, Clothing, Memory,
    TextCharacterInjection, DialoguePrompt, KnowledgePrompt, StarterPrompt,
    tool, StopPattern, Voice, memorySearchSpace, characterSuppressionType, characterStatistic
} from '../types';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { getLanguageModelEngine } from '../services/LanguageModelEngine';
import {
    uploadCharacterImage,
    getCharacterImageUrl,
    uploadCharacterVoice,
    cloneCharacterImage,
    cloneCharacterVoice,
} from '../storages/serverStorage';
import {
    getInitiativeWeightValueFromText,
    getChatProbabilityValue,
    getThinkingLevelValueFromText,
    getMaximumChatStaminaValueFromText,
    getChatStaminaRegenerationRateValueFromText,
    getNameSensitivityValueFromText,
    getChatImpatienceSensitivityValueFromText,
    getVisualSensitivityValueFromText,
    getAudioSensitivityValueFromText,
    getSkipProbabilityValueFromText,
    getMemoryRetentionWeightValueFromText,
    getContextSensitivityValueFromText,
    getMaximumActionStaminaValueFromText,
    getActionStaminaRegenerationRateValueFromText
} from '../utilities/traitDetection';
import { detectToolsFromText, type DetectedToolsResult } from '../utilities/toolDetection';
import { ToolPermissionModal } from './ToolPermissionModal';
import { v4 as uuidv4 } from 'uuid';
import { CharacterMemoryEditorModal } from './CharacterMemoryEditorModal';
import { CharacterImageEditorModal } from './CharacterImageEditorModal';
import { CharacterVoiceEditorModal, type PendingVoiceTranscription } from './CharacterVoiceEditorModal';
import { CharacterClothingEditorModal } from './CharacterClothingEditorModal';
import { CharacterTextCharacterInjectionEditorModal } from './CharacterTextCharacterInjectionEditorModal';
import { CharacterDialoguePromptEditorModal } from './CharacterDialoguePromptEditorModal';
import { CharacterKnowledgePromptEditorModal } from './CharacterKnowledgePromptEditorModal';
import { CharacterStarterPromptEditorModal } from './CharacterStarterPromptEditorModal';
import { FileDropArea } from './FileDropArea';
import { EntitySelect } from './EntitySelect';
import { EntitySelectList } from './EntitySelectList';
import { SelectDropdown, type DropdownOption } from './SelectDropdown';
import { AddDropdown } from './AddDropdown';
import { getCoLocatedParticipants, getCoLocatedProtagonists } from '../utilities/locationLogic';
import '../main.css';
import { defaultCharacterStatistics, defaultCharacterTools } from '../dictionaries/defaults';
import { characterToolDescriptions, toolLabels } from '../dictionaries/texts';
import { emotions, notSafeForWorkActions } from '../dictionaries/characterPresets';
import { useNotSafeForWorkEnabled } from '../services/NotSafeForWorkEngine';

// ─── Defaults ───────────────────────────────────────────────────────

const MAX_VOICE_FILE_SIZE = 5 * 1024 * 1024;

const SUPPRESSION_TYPES: { key: characterSuppressionType; label: string; description: string }[] = [
    { key: 'knowledge', label: 'Knowledge Suppression', description: 'Probability of suppressing knowledge base entries (0 - 1).' },
    { key: 'memory', label: 'Memory Suppression', description: 'Probability of suppressing long-term recalled memories (0 - 1).' },
    { key: 'history', label: 'History Suppression', description: "Ribot's Law amnesia strength on recent conversation history (0 - 1)." },
    { key: 'identity', label: 'Identity Suppression', description: 'Probability of suppressing system, think, and dialogue identity prompts (0 - 1).' },
];

const tokenEngine = getLanguageModelEngine();

interface TokenCounts {
    systemPrompt: number | null;
    thinkPrompt: number | null;
    appearancePrompt: number | null;
    voicePrompt: number | null;
}

type EditorTabId = 'general' | 'startup' | 'behaviour' | 'stats' | 'tools' | 'languageModel';

export interface CharacterEditorModalProps {
    onCustomClose?: () => void;
    onCustomSave?: (character: Character) => void;
    onVoiceTranscribeRequested?: (
        characterId: string,
        voiceId: string,
        file: File,
        language?: string,
        expression?: string,
    ) => void;
    isLoadingTokenSamplers?: boolean;
}

export function CharacterEditorModal({
    onCustomClose,
    onCustomSave,
    onVoiceTranscribeRequested,
    isLoadingTokenSamplers = false,
}: CharacterEditorModalProps = {}) {
    const {
        modals,
        entityModals,
        allCharacters,
        allLocations,
        allTokenSamplers,
        allStopPatterns,
        allRetrievalConfigurations,
        allLanguageModels,
        runningLanguageModels,
        allRawInteractionDataShells,
    } = useRuntimeStore();

    const {
        isReadOnly,
        onClose,
        onSave,
        selectedItem,
    } = entityModals.getModalProperties<Character>('character');

    const handleClose = onCustomClose ?? onClose;
    const handleSave = onCustomSave ?? onSave;

    const interactionData = useRuntimeStore(state => state.interactionData);
    const selectedLanguageModelId = useRuntimeStore(state => state.selectedLanguageModel?.id ?? state.selectedLanguageModelId ?? null);
    const localProtagonistId = useRuntimeStore(state => {
        if (state.localProtagonist?.id) return state.localProtagonist.id;
        const mpData = state.multiplayerData;
        const accId = state.currentAccountId;
        if (mpData && accId) {
            const configuredId = mpData.multiplayerDataAccountConfigurations?.[accId]?.protagonistCharacterId;
            if (configuredId) return configuredId;
        }
        return state.interactionData?.protagonistIds?.[0] ?? state.interactionData?.participants?.[0]?.id ?? null;
    });

    const selectedLanguageModel = useMemo(() => {
        if (!selectedLanguageModelId) return null;
        return allLanguageModels.find(model => model.id === selectedLanguageModelId) ?? null;
    }, [selectedLanguageModelId, allLanguageModels]);

    const isNsfwEnabled = useNotSafeForWorkEnabled();

    const [activeTab, setActiveTab] = useState<EditorTabId>('general');

    const [name, setName] = useState(selectedItem?.name || '');
    const [description, setDescription] = useState(selectedItem?.description || '');
    const [systemPrompt, setSystemPrompt] = useState(selectedItem?.systemPrompt || '');
    const [thinkPrompt, setThinkPrompt] = useState(selectedItem?.thinkPrompt || '');
    const [appearancePrompt, setAppearancePrompt] = useState(selectedItem?.appearancePrompt || '');
    const [voicePrompt, setVoicePrompt] = useState(selectedItem?.voicePrompt || '');
    const [imageFile, setImageFile] = useState<File | null>(null);
    const [imagePreview, setImagePreview] = useState<string | null>(() => {
        if (selectedItem) {
            const imgs = selectedItem.images ?? {};
            const neutralFilename = imgs.neutral;
            return neutralFilename ? getCharacterImageUrl(selectedItem.id, neutralFilename) : null;
        }
        return null;
    });

    // Dual TokenSampler States + Search Queries for EntitySelect
    const [selectedLanguageModelTokenSamplerId, setSelectedLanguageModelTokenSamplerId] = useState<string>(selectedItem?.languageModelTokenSampler?.id || (allTokenSamplers[0]?.id || ''));
    const [languageModelTokenSamplerSearch, setLanguageModelTokenSamplerSearch] = useState('');

    const [selectedTextToSpeechModelTokenSamplerId, setSelectedTextToSpeechModelTokenSamplerId] = useState<string>(selectedItem?.textToSpeechModelTokenSampler?.id || (allTokenSamplers[0]?.id || ''));
    const [textToSpeechModelTokenSamplerSearch, setTextToSpeechModelTokenSamplerSearch] = useState('');

    // Retrieval Configuration States + Search Queries for EntitySelect
    const [selectedDialogueRetrievalConfigurationId, setSelectedDialogueRetrievalConfigurationId] = useState<string>(selectedItem?.dialogueRetrievalConfiguration?.id || '');
    const [dialogueRetrievalSearch, setDialogueRetrievalSearch] = useState('');

    const [selectedStarterPromptRetrievalConfigurationId, setSelectedStarterPromptRetrievalConfigurationId] = useState<string>(selectedItem?.starterPromptRetrievalConfiguration?.id || '');
    const [starterPromptRetrievalSearch, setStarterPromptRetrievalSearch] = useState('');

    const [selectedKnowledgeRetrievalConfigurationId, setSelectedKnowledgeRetrievalConfigurationId] = useState<string>(selectedItem?.knowledgeRetrievalConfiguration?.id || '');
    const [knowledgeRetrievalSearch, setKnowledgeRetrievalSearch] = useState('');

    const [selectedMemoryRetrievalConfigurationId, setSelectedMemoryRetrievalConfigurationId] = useState<string>(selectedItem?.memoryRetrievalConfiguration?.id || '');
    const [memoryRetrievalSearch, setMemoryRetrievalSearch] = useState('');

    // Stop patterns on Character
    const [selectedStopPatternIds, setSelectedStopPatternIds] = useState<string[]>(selectedItem?.stopPatterns?.map(sp => sp.id) || []);
    const [stopPatternSearch, setStopPatternSearch] = useState('');

    const [isUploading, setIsUploading] = useState(false);
    const [submitError, setSubmitError] = useState<string | null>(null);

    const [characterStatisticsStr, setCharacterStatisticsStr] = useState<Record<characterStatistic, string>>(() => ({
        initiativeWeight: String(selectedItem?.characterStatistics?.initiativeWeight ?? -1),
        chatProbability: String(selectedItem?.characterStatistics?.chatProbability ?? -1),
        thinkingLevel: String(selectedItem?.characterStatistics?.thinkingLevel ?? -1),
        maximumChatStamina: String(selectedItem?.characterStatistics?.maximumChatStamina ?? -1),
        chatStaminaRegenerationRate: String(selectedItem?.characterStatistics?.chatStaminaRegenerationRate ?? -1),
        nameSensitivity: String(selectedItem?.characterStatistics?.nameSensitivity ?? -1),
        chatImpatienceSensitivity: String(selectedItem?.characterStatistics?.chatImpatienceSensitivity ?? -1),
        visualSensitivity: String(selectedItem?.characterStatistics?.visualSensitivity ?? -1),
        audioSensitivity: String(selectedItem?.characterStatistics?.audioSensitivity ?? -1),
        skipProbability: String(selectedItem?.characterStatistics?.skipProbability ?? -1),
        memoryRetentionWeight: String(selectedItem?.characterStatistics?.memoryRetentionWeight ?? -1),
        contextSensitivity: String(selectedItem?.characterStatistics?.contextSensitivity ?? -1),
        maximumActionStamina: String(selectedItem?.characterStatistics?.maximumActionStamina ?? -1),
        actionStaminaRegenerationRate: String(selectedItem?.characterStatistics?.actionStaminaRegenerationRate ?? -1),
    }));

    const handleStatisticChange = (key: characterStatistic, value: string) => {
        setCharacterStatisticsStr(prev => ({ ...prev, [key]: value }));
    };

    // Multi-Voice State
    const [voices, setVoices] = useState<Voice[]>(selectedItem?.voices ?? []);
    const [pendingVoiceTranscriptions, setPendingVoiceTranscriptions] = useState<PendingVoiceTranscription[]>([]);
    const [showVoiceEditor, setShowVoiceEditor] = useState(false);

    const [useFrontCameraImage, setUseFrontCameraImage] = useState<boolean>(selectedItem?.useFrontCameraImage ?? false);
    const [doNotInjectCharacterImage, setDoNotInjectCharacterImage] = useState<boolean>(selectedItem?.doNotInjectCharacterImage ?? false);
    const [numberOfMessagesToDisableThinkPromptStr, setNumberOfMessagesToDisableThinkPromptStr] = useState<string>(String(selectedItem?.numberOfMessagesToDisableThinkPrompt ?? 0));
    const [numberOfMessagesToDisableMetaThinkInstructionsStr, setNumberOfMessagesToDisableMetaThinkInstructionsStr] = useState<string>(String(selectedItem?.numberOfMessagesToDisableMetaThinkInstructions ?? 0));
    const [numberOfMessagesToDisableDialoguePromptStr, setNumberOfMessagesToDisableDialoguePromptStr] = useState<string>(String(selectedItem?.numberOfMessagesToDisableDialoguePrompt ?? 0));
    const [numberOfMessagesToDisableStarterPromptStr, setNumberOfMessagesToDisableStarterPromptStr] = useState<string>(String(selectedItem?.numberOfMessagesToDisableStarterPrompt ?? 0));

    const initialTools: Record<tool, boolean> = {} as Record<tool, boolean>;
    for (const key of Object.keys(defaultCharacterTools) as tool[]) {
        initialTools[key] = selectedItem?.tools?.[key] !== undefined
            ? selectedItem.tools[key]
            : defaultCharacterTools[key];
    }
    const [tools, setTools] = useState<Record<tool, boolean>>(initialTools);
    const [toolSearchQuery, setToolSearchQuery] = useState('');
    const [detectedToolsForModal, setDetectedToolsForModal] = useState<DetectedToolsResult | null>(null);
    const [showToolPermissionModal, setShowToolPermissionModal] = useState(false);

    const [memories, setMemories] = useState<Record<string, Memory[]>>(selectedItem?.memories ?? {});
    const [clothings, setClothings] = useState<Clothing[]>(selectedItem?.clothings ?? []);
    const [textCharacterInjections, setTextCharacterInjections] = useState<TextCharacterInjection[]>(selectedItem?.textCharacterInjections ?? []);
    const [dialoguePrompts, setDialoguePrompts] = useState<DialoguePrompt[]>(selectedItem?.dialoguePrompts ?? []);
    const [knowledgePrompts, setKnowledgePrompts] = useState<KnowledgePrompt[]>(selectedItem?.knowledgePrompts ?? []);

    // Starter Prompts State
    const [starterPrompts, setStarterPrompts] = useState<StarterPrompt[]>(selectedItem?.starterPrompts ?? []);
    const [showStarterPromptEditor, setShowStarterPromptEditor] = useState(false);

    // Initial Mind Control Prompts State (Start-Up)
    const [mindControlPrompts, setMindControlPrompts] = useState<Record<string, string[]>>(() => {
        if (!selectedItem?.mindControlPrompts) return {};
        return Object.fromEntries(
            Object.entries(selectedItem.mindControlPrompts)
                .filter(([, cmds]) => Array.isArray(cmds) && cmds.length > 0)
                .map(([controllerId, cmds]) => [controllerId, [...cmds]])
        );
    });
    const [selectedControllerForMindControl, setSelectedControllerForMindControl] = useState('');
    const [mindControlControllerSearch, setMindControlControllerSearch] = useState('');
    const [newMindControlCommandInput, setNewMindControlCommandInput] = useState('');

    // Initial Character Suppressions State (Start-Up)
    const [characterSuppressionsStr, setCharacterSuppressionsStr] = useState<Record<characterSuppressionType, string>>(() => ({
        knowledge: String(selectedItem?.characterSuppressions?.knowledge ?? 0),
        memory: String(selectedItem?.characterSuppressions?.memory ?? 0),
        history: String(selectedItem?.characterSuppressions?.history ?? 0),
        identity: String(selectedItem?.characterSuppressions?.identity ?? 0),
    }));

    // Embedding Opt-in States
    const [useEmbeddingModelForDialoguePrompts, setUseEmbeddingModelForDialoguePrompts] = useState(selectedItem?.useEmbeddingModelForDialoguePrompts ?? false);
    const [useEmbeddingModelForStarterPrompts, setUseEmbeddingModelForStarterPrompts] = useState(selectedItem?.useEmbeddingModelForStarterPrompts ?? false);
    const [useEmbeddingModelForKnowledgePrompts, setUseEmbeddingModelForKnowledgePrompts] = useState(selectedItem?.useEmbeddingModelForKnowledgePrompts ?? false);
    const [useEmbeddingModelForMemories, setUseEmbeddingModelForMemories] = useState(selectedItem?.useEmbeddingModelForMemories ?? false);

    // Memory Search Spaces State
    const [memorySearchSpaces, setMemorySearchSpaces] = useState<memorySearchSpace[]>(selectedItem?.memorySearchSpaces ?? ['self', 'listener', 'co-located protagonists', 'co-located non-protagonists']);

    const [memoryPrompts, setMemoryPrompts] = useState<Record<string, string>>(selectedItem?.memoryPrompts ?? {});

    const [aliases, setAliases] = useState<string[]>(selectedItem?.aliases ?? []);
    const [newAliasInput, setNewAliasInput] = useState('');

    const [knownCharacterNames, setKnownCharacterNames] = useState<Record<string, string[]>>(selectedItem?.knownCharacterNames ?? {});
    const initialKnownCharacterNamesRef = useRef<Record<string, string[]>>(selectedItem?.knownCharacterNames ?? {});
    const [selectedCharForKnownName, setSelectedCharForKnownName] = useState('');
    const [knownNameCharSearch, setKnownNameCharSearch] = useState('');

    const [showMemoryManager, setShowMemoryManager] = useState(false);
    const [showImageEditor, setShowImageEditor] = useState(false);
    const [showClothingEditor, setShowClothingEditor] = useState(false);
    const [showTextInjectionEditor, setShowTextInjectionEditor] = useState(false);
    const [showDialoguePromptEditor, setShowDialoguePromptEditor] = useState(false);
    const [showKnowledgePromptEditor, setShowKnowledgePromptEditor] = useState(false);
    const [emotionImages, setEmotionImages] = useState<Record<string, string>>(selectedItem?.images ?? {});
    const [pendingCharacterId] = useState<string | null>(selectedItem ? null : uuidv4());
    const [autoDetected, setAutoDetected] = useState<{ iw: number | null; cp: number | null; ms: number | null }>({
        iw: null, cp: null, ms: null,
    });
    const [tokenCounts, setTokenCounts] = useState<TokenCounts>({
        systemPrompt: null, thinkPrompt: null, appearancePrompt: null, voicePrompt: null,
    });
    const [countingField, setCountingField] = useState<keyof TokenCounts | null>(null);

    const fileInputRef = useRef<HTMLInputElement>(null);
    const tokenCountTimeoutsRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

    const effectiveCharacterId = selectedItem?.id || pendingCharacterId || '';

    const visibleEmotionImageCount = useMemo(() => {
        if (isNsfwEnabled) return Object.keys(emotionImages).length;
        return Object.keys(emotionImages).filter(k => !notSafeForWorkActions.some(action => action === k)).length;
    }, [emotionImages, isNsfwEnabled]);

    const handleToolToggle = (toolName: tool) => {
        if (isReadOnly) return;
        setTools(prev => ({ ...prev, [toolName]: !prev[toolName] }));
    };

    const handleSelectAllTools = () => {
        if (isReadOnly) return;
        setTools(prev => {
            const next = { ...prev };
            for (const key of Object.keys(next) as tool[]) next[key] = true;
            return next;
        });
    };

    const handleDeselectAllTools = () => {
        if (isReadOnly) return;
        setTools(prev => {
            const next = { ...prev };
            for (const key of Object.keys(next) as tool[]) next[key] = false;
            return next;
        });
    };

    const handleAutoDetectTools = () => {
        if (isReadOnly) return;
        const combinedText = `${name} ${description} ${systemPrompt}`;
        const detected = detectToolsFromText(combinedText);

        setTools(prev => {
            const next = { ...prev };
            for (const r of detected.inWorldReadonly) {
                next[r.tool] = true;
            }
            for (const r of detected.inWorldMutating) {
                next[r.tool] = true;
            }
            return next;
        });

        setDetectedToolsForModal(detected);
        setShowToolPermissionModal(true);
    };

    const effectiveCharacterIdForConfig = effectiveCharacterId;
    const [quickConfigFeedback, setQuickConfigFeedback] = useState<{
        label: string;
        addedNames: { charName: string; names: string[] }[];
    } | null>(null);

    const mergeKnownNames = (targets: Character[]) => {
        if (isReadOnly) return;
        setKnownCharacterNames(prev => {
            const next = { ...prev };
            let changed = false;
            const feedbackList: { charName: string; names: string[] }[] = [];

            for (const target of targets) {
                if (target.id === effectiveCharacterIdForConfig) continue;
                const existing = next[target.id] || [];
                const existingSet = new Set(existing);
                const candidates = [target.name, ...(target.aliases ?? [])];
                const toAdd: string[] = [];

                for (const c of candidates) {
                    if (c && !existingSet.has(c)) {
                        toAdd.push(c);
                        existingSet.add(c);
                    }
                }

                if (toAdd.length > 0) {
                    next[target.id] = [...existing, ...toAdd];
                    changed = true;
                    feedbackList.push({ charName: target.name, names: toAdd });
                }
            }

            if (changed) {
                setQuickConfigFeedback({ label: 'Names Updated', addedNames: feedbackList });
            } else {
                setQuickConfigFeedback({ label: 'No New Names', addedNames: [] });
            }

            return changed ? next : prev;
        });
    };

    const handleKnowCurrentProtagonist = () => {
        if (!localProtagonistId) return;
        const protagChar = allCharacters.find(c => c.id === localProtagonistId)
            || interactionData?.participants.find(p => p.id === localProtagonistId);
        if (protagChar) mergeKnownNames([protagChar]);
    };

    const handleKnowCoLocatedProtagonists = () => {
        if (!interactionData || !selectedItem) return;
        const coLocated = getCoLocatedProtagonists(interactionData, selectedItem);
        if (coLocated.length > 0) mergeKnownNames(coLocated);
    };

    const handleKnowAllProtagonists = () => {
        if (!interactionData?.protagonistIds?.length) return;
        const protagChars = interactionData.protagonistIds
            .map(id => interactionData.participants.find(p => p.id === id))
            .filter((c): c is Character => !!c);
        if (protagChars.length > 0) mergeKnownNames(protagChars);
    };

    const handleKnowCoLocatedParticipants = () => {
        if (!interactionData || !selectedItem) return;
        const coLocated = getCoLocatedParticipants(interactionData, selectedItem);
        if (coLocated.length > 0) mergeKnownNames(coLocated);
    };

    const handleKnowAllParticipants = () => {
        if (!interactionData?.participants?.length) return;
        mergeKnownNames(interactionData.participants);
    };

    const handleKnowAllCharacters = () => {
        if (allCharacters.length === 0) return;
        mergeKnownNames(allCharacters);
    };

    const handleRevertKnownNames = () => {
        if (isReadOnly) return;
        setKnownCharacterNames(initialKnownCharacterNamesRef.current);
        setQuickConfigFeedback({ label: 'Reverted to Original', addedNames: [] });
    };

    const handleAutoDetectStats = () => {
        if (isReadOnly) return;
        const combinedText = `${name} ${description} ${systemPrompt}`;
        const newDetected = { ...autoDetected };

        const iw = getInitiativeWeightValueFromText(combinedText);
        const cp = getChatProbabilityValue(combinedText);
        const tl = getThinkingLevelValueFromText(combinedText);
        const ms = getMaximumChatStaminaValueFromText(combinedText);
        const csrr = getChatStaminaRegenerationRateValueFromText(combinedText);
        const ns = getNameSensitivityValueFromText(combinedText);
        const cis = getChatImpatienceSensitivityValueFromText(combinedText);
        const vs = getVisualSensitivityValueFromText(combinedText);
        const as = getAudioSensitivityValueFromText(combinedText);
        const sp = getSkipProbabilityValueFromText(combinedText);
        const mrw = getMemoryRetentionWeightValueFromText(combinedText);
        const crs = getContextSensitivityValueFromText(combinedText);
        const mas = getMaximumActionStaminaValueFromText(combinedText);
        const asrr = getActionStaminaRegenerationRateValueFromText(combinedText);

        setCharacterStatisticsStr(prev => ({
            ...prev,
            initiativeWeight: String(iw),
            chatProbability: String(cp),
            thinkingLevel: String(tl),
            maximumChatStamina: String(ms),
            chatStaminaRegenerationRate: String(csrr),
            nameSensitivity: String(ns),
            chatImpatienceSensitivity: String(cis),
            visualSensitivity: String(vs),
            audioSensitivity: String(as),
            skipProbability: String(sp),
            memoryRetentionWeight: String(mrw),
            contextSensitivity: String(crs),
            maximumActionStamina: String(mas),
            actionStaminaRegenerationRate: String(asrr),
        }));

        newDetected.iw = iw;
        newDetected.cp = cp;
        newDetected.ms = ms;
        setAutoDetected(newDetected);
    };

    const handleResetStatsToDefaults = () => {
        if (isReadOnly) return;
        setCharacterStatisticsStr({
            initiativeWeight: String(defaultCharacterStatistics.initiativeWeight),
            chatProbability: String(defaultCharacterStatistics.chatProbability),
            thinkingLevel: String(defaultCharacterStatistics.thinkingLevel),
            maximumChatStamina: String(defaultCharacterStatistics.maximumChatStamina),
            chatStaminaRegenerationRate: String(defaultCharacterStatistics.chatStaminaRegenerationRate),
            nameSensitivity: String(defaultCharacterStatistics.nameSensitivity),
            chatImpatienceSensitivity: String(defaultCharacterStatistics.chatImpatienceSensitivity),
            visualSensitivity: String(defaultCharacterStatistics.visualSensitivity),
            audioSensitivity: String(defaultCharacterStatistics.audioSensitivity),
            skipProbability: String(defaultCharacterStatistics.skipProbability),
            memoryRetentionWeight: String(defaultCharacterStatistics.memoryRetentionWeight),
            contextSensitivity: String(defaultCharacterStatistics.contextSensitivity),
            maximumActionStamina: String(defaultCharacterStatistics.maximumActionStamina),
            actionStaminaRegenerationRate: String(defaultCharacterStatistics.actionStaminaRegenerationRate),
        });
        setAutoDetected({ iw: null, cp: null, ms: null });
    };

    const hasSession = !!interactionData;
    const hasLocalProtagonist = !!localProtagonistId;
    const hasProtagonists = (interactionData?.protagonistIds?.length ?? 0) > 0;
    const hasParticipants = (interactionData?.participants?.length ?? 0) > 0;
    const coLocatedProtagonistCount = useMemo(() => {
        if (!interactionData || !selectedItem) return 0;
        return getCoLocatedProtagonists(interactionData, selectedItem).length;
    }, [interactionData, selectedItem]);
    const coLocatedParticipantCount = useMemo(() => {
        if (!interactionData || !selectedItem) return 0;
        return getCoLocatedParticipants(interactionData, selectedItem).length;
    }, [interactionData, selectedItem]);

    const countFieldTokens = async (field: keyof TokenCounts, text: string) => {
        if (!text) { setTokenCounts(prev => ({ ...prev, [field]: 0 })); return; }
        const timeouts = tokenCountTimeoutsRef.current;
        if (timeouts[field]) clearTimeout(timeouts[field]);
        timeouts[field] = setTimeout(async () => {
            setCountingField(field);
            const count = await tokenEngine.countTokens(text);
            setTokenCounts(prev => ({ ...prev, [field]: count }));
            setCountingField(prev => prev === field ? null : prev);
        }, 500);
    };

    useEffect(() => {
        const timeouts = tokenCountTimeoutsRef.current;
        return () => {
            for (const timeoutId of Object.values(timeouts)) {
                clearTimeout(timeoutId);
            }
        };
    }, []);

    useEffect(() => {
        if (selectedLanguageModel) {
            tokenEngine.setRunningModels(runningLanguageModels ?? {});
            tokenEngine.setContext(selectedLanguageModel);
        }

        const rafId = requestAnimationFrame(() => {
            const fields: Array<{ key: keyof TokenCounts; text: string }> = [
                { key: 'systemPrompt', text: selectedItem?.systemPrompt || '' },
                { key: 'thinkPrompt', text: selectedItem?.thinkPrompt || '' },
                { key: 'appearancePrompt', text: selectedItem?.appearancePrompt || '' },
                { key: 'voicePrompt', text: selectedItem?.voicePrompt || '' },
            ];
            for (const { key, text } of fields) {
                if (text) {
                    tokenEngine.countTokens(text).then(count => {
                        setTokenCounts(prev => ({ ...prev, [key]: count }));
                    });
                } else {
                    setTokenCounts(prev => ({ ...prev, [key]: 0 }));
                }
            }
        });
        return () => cancelAnimationFrame(rafId);
    }, [selectedLanguageModel, runningLanguageModels, selectedItem]);

    const handleSystemPromptBlur = () => {
        if (isReadOnly) return;

        const currentIW = Number.parseFloat(characterStatisticsStr.initiativeWeight);
        const currentCP = Number.parseFloat(characterStatisticsStr.chatProbability);
        const currentTL = Number.parseFloat(characterStatisticsStr.thinkingLevel);
        const currentMS = Number.parseFloat(characterStatisticsStr.maximumChatStamina);
        const currentCSRR = Number.parseFloat(characterStatisticsStr.chatStaminaRegenerationRate);
        const currentNS = Number.parseFloat(characterStatisticsStr.nameSensitivity);
        const currentCIS = Number.parseFloat(characterStatisticsStr.chatImpatienceSensitivity);
        const currentVS = Number.parseFloat(characterStatisticsStr.visualSensitivity);
        const currentAS = Number.parseFloat(characterStatisticsStr.audioSensitivity);
        const currentSP = Number.parseFloat(characterStatisticsStr.skipProbability);
        const currentMRW = Number.parseFloat(characterStatisticsStr.memoryRetentionWeight);
        const currentCRS = Number.parseFloat(characterStatisticsStr.contextSensitivity);
        const currentMAS = Number.parseFloat(characterStatisticsStr.maximumActionStamina);
        const currentASRR = Number.parseFloat(characterStatisticsStr.actionStaminaRegenerationRate);

        const iwIsAuto = currentIW === -1;
        const cpIsAuto = currentCP === -1;
        const tlIsAuto = currentTL === -1;
        const msIsAuto = currentMS === -1;
        const csrrIsAuto = currentCSRR === -1;
        const nsIsAuto = currentNS === -1;
        const cisIsAuto = currentCIS === -1;
        const vsIsAuto = currentVS === -1;
        const asIsAuto = currentAS === -1;
        const spIsAuto = currentSP === -1;
        const mrwIsAuto = currentMRW === -1;
        const crsIsAuto = currentCRS === -1;
        const masIsAuto = currentMAS === -1;
        const asrrIsAuto = currentASRR === -1;

        if (!iwIsAuto && !cpIsAuto && !tlIsAuto && !msIsAuto && !csrrIsAuto && !nsIsAuto && !cisIsAuto && !vsIsAuto && !asIsAuto && !spIsAuto && !mrwIsAuto && !crsIsAuto && !masIsAuto && !asrrIsAuto) return;

        const combinedText = `${name} ${description} ${systemPrompt}`;
        const newDetected = { ...autoDetected };
        const updates: Partial<Record<characterStatistic, string>> = {};

        if (iwIsAuto) { const v = getInitiativeWeightValueFromText(combinedText); updates.initiativeWeight = String(v); newDetected.iw = v; }
        if (cpIsAuto) { const v = getChatProbabilityValue(combinedText); updates.chatProbability = String(v); newDetected.cp = v; }
        if (tlIsAuto) { updates.thinkingLevel = String(getThinkingLevelValueFromText(combinedText)); }
        if (msIsAuto) { const v = getMaximumChatStaminaValueFromText(combinedText); updates.maximumChatStamina = String(Math.round(v)); newDetected.ms = Math.round(v); }
        if (csrrIsAuto) { updates.chatStaminaRegenerationRate = String(getChatStaminaRegenerationRateValueFromText(combinedText)); }
        if (nsIsAuto) { updates.nameSensitivity = String(getNameSensitivityValueFromText(combinedText)); }
        if (cisIsAuto) { updates.chatImpatienceSensitivity = String(getChatImpatienceSensitivityValueFromText(combinedText)); }
        if (vsIsAuto) { updates.visualSensitivity = String(getVisualSensitivityValueFromText(combinedText)); }
        if (asIsAuto) { updates.audioSensitivity = String(getAudioSensitivityValueFromText(combinedText)); }
        if (spIsAuto) { updates.skipProbability = String(getSkipProbabilityValueFromText(combinedText)); }
        if (mrwIsAuto) { updates.memoryRetentionWeight = String(getMemoryRetentionWeightValueFromText(combinedText)); }
        if (crsIsAuto) { updates.contextSensitivity = String(getContextSensitivityValueFromText(combinedText)); }
        if (masIsAuto) { updates.maximumActionStamina = String(Math.round(getMaximumActionStaminaValueFromText(combinedText))); }
        if (asrrIsAuto) { updates.actionStaminaRegenerationRate = String(getActionStaminaRegenerationRateValueFromText(combinedText)); }

        setCharacterStatisticsStr(prev => ({ ...prev, ...updates }));
        setAutoDetected(newDetected);
    };

    const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files?.[0]) {
            setImageFile(e.target.files[0]);
            setImagePreview(URL.createObjectURL(e.target.files[0]));
        }
    };

    const handleRemoveImage = (e: React.MouseEvent) => {
        e.stopPropagation();
        setImageFile(null);
        setImagePreview(null);
        setEmotionImages(prev => {
            const next = { ...prev };
            delete next.neutral;
            return next;
        });
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const handleDropFiles = async (files: File[]) => {
        const droppedAudioFiles: File[] = [];

        for (const file of files) {
            const isImage = file.type.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp'].some(ext => file.name.toLowerCase().endsWith(ext));
            const isAudio = file.type.startsWith('audio/') || ['.wav', '.mp3', '.flac', '.ogg', '.m4a', '.aac'].some(ext => file.name.toLowerCase().endsWith(ext));

            if (isImage) {
                setImageFile(file);
                setImagePreview(URL.createObjectURL(file));
                setActiveTab('general');
            } else if (isAudio) {
                if (file.size > MAX_VOICE_FILE_SIZE) {
                    setSubmitError(`Voice file "${file.name}" too large (${(file.size / 1024 / 1024).toFixed(1)}MB). Maximum is 5MB.`);
                    continue;
                }
                droppedAudioFiles.push(file);
            }
        }

        if (droppedAudioFiles.length > 0) {
            setIsUploading(true);
            setSubmitError(null);
            try {
                const addedVoices: Voice[] = [];
                const addedTranscriptions: PendingVoiceTranscription[] = [];

                for (const audioFile of droppedAudioFiles) {
                    const storedVoiceId = await uploadCharacterVoice(effectiveCharacterId, audioFile, uuidv4());
                    addedVoices.push({ id: storedVoiceId });
                    addedTranscriptions.push({ voiceId: storedVoiceId, file: audioFile });
                }

                setVoices(prev => [...prev, ...addedVoices]);
                setPendingVoiceTranscriptions(prev => [...prev, ...addedTranscriptions]);
                setActiveTab('general');
            } catch (e) {
                console.warn('Failed to upload dropped voice file:', e);
                setSubmitError('Failed to upload dropped voice file.');
            } finally {
                setIsUploading(false);
            }
        }
    };

    // Card import has one path: the full importer, which also handles lorebook entries
    const handleOpenCardImport = () => {
        handleClose();
        modals.cardImport.onOpen();
    };

    const handleStopPatternToggle = (id: string) => {
        if (isReadOnly) return;
        setSelectedStopPatternIds(prev => prev.includes(id) ? prev.filter(sid => sid !== id) : [...prev, id]);
    };

    const handleAddAlias = () => {
        if (isReadOnly) return;
        const val = newAliasInput.trim();
        if (!val || aliases.includes(val)) return;
        setAliases(prev => [...prev, val]);
        setNewAliasInput('');
    };

    const handleRemoveAlias = (alias: string) => {
        if (isReadOnly) return;
        setAliases(prev => prev.filter(a => a !== alias));
    };

    const handleAddKnownName = (targetCharId: string, nameVariant: string) => {
        if (isReadOnly) return;
        if (!nameVariant) return;
        setKnownCharacterNames(prev => {
            const existing = prev[targetCharId] || [];
            if (existing.includes(nameVariant)) return prev;
            return { ...prev, [targetCharId]: [...existing, nameVariant] };
        });
    };

    const handleRemoveKnownName = (targetCharId: string, nameVariant: string) => {
        if (isReadOnly) return;
        setKnownCharacterNames(prev => {
            const existing = prev[targetCharId];
            if (!existing) return prev;
            const filtered = existing.filter(n => n !== nameVariant);
            if (filtered.length === 0) {
                const next = { ...prev };
                delete next[targetCharId];
                return next;
            }
            return { ...prev, [targetCharId]: filtered };
        });
    };

    const handleRemoveAllKnownName = (targetCharId: string) => {
        if (isReadOnly) return;
        setKnownCharacterNames(prev => {
            const next = { ...prev };
            delete next[targetCharId];
            return next;
        });
    };

    const handleCharacterSelectForKnownName = (charId: string) => {
        if (isReadOnly) return;
        setSelectedCharForKnownName(charId);
    };

    const handleAliasSelectForKnownName = (alias: string) => {
        if (isReadOnly) return;
        if (alias && selectedCharForKnownName) {
            handleAddKnownName(selectedCharForKnownName, alias);
        }
    };

    const handleAddMindControlPrompt = () => {
        if (isReadOnly) return;
        const controllerId = selectedControllerForMindControl;
        const cmd = newMindControlCommandInput.trim();
        if (!controllerId || !cmd) return;
        setMindControlPrompts(prev => {
            const existing = prev[controllerId] || [];
            if (existing.includes(cmd)) return prev;
            return { ...prev, [controllerId]: [...existing, cmd] };
        });
        setNewMindControlCommandInput('');
    };

    const handleRemoveMindControlPrompt = (controllerId: string, cmdIndex: number) => {
        if (isReadOnly) return;
        setMindControlPrompts(prev => {
            const existing = prev[controllerId];
            if (!existing) return prev;
            const filtered = existing.filter((_, i) => i !== cmdIndex);
            if (filtered.length === 0) {
                const next = { ...prev };
                delete next[controllerId];
                return next;
            }
            return { ...prev, [controllerId]: filtered };
        });
    };

    const handleRemoveAllMindControlPromptsForController = (controllerId: string) => {
        if (isReadOnly) return;
        setMindControlPrompts(prev => {
            const next = { ...prev };
            delete next[controllerId];
            return next;
        });
    };

    const handleSuppressionChange = (type: characterSuppressionType, val: string) => {
        if (isReadOnly) return;
        setCharacterSuppressionsStr(prev => ({ ...prev, [type]: val }));
    };

    const getStopPatternById = (id: string) => {
        const fromAll = allStopPatterns.find(sp => sp.id === id);
        if (fromAll) return fromAll;
        for (const s of allTokenSamplers) {
            const found = s.stopPatterns.find(sp => sp.id === id);
            if (found) return found;
        }
        return null;
    };

    const buildCharacterFromForm = async (isNewClone: boolean): Promise<Character | null> => {
        setSubmitError(null);
        if (!name) { setSubmitError("Name is required!"); return null; }

        const targetCharacterId = isNewClone ? uuidv4() : (selectedItem?.id || pendingCharacterId || uuidv4());
        const finalImages: Record<string, string> = { ...emotionImages };
        let finalVoices: Voice[] = voices.map(v => ({ ...v }));

        setIsUploading(true);
        try {
            if (isNewClone && selectedItem) {
                for (const [expr, filename] of Object.entries(emotionImages)) {
                    if (expr === 'neutral' && imageFile) continue;
                    const clonedFilename = await cloneCharacterImage(selectedItem.id, targetCharacterId, filename);
                    if (clonedFilename) {
                        finalImages[expr] = clonedFilename;
                    }
                }

                const clonedVoices: Voice[] = [];
                for (const v of finalVoices) {
                    const clonedVoiceFilename = await cloneCharacterVoice(
                        effectiveCharacterId,
                        targetCharacterId,
                        v.id,
                    );
                    if (clonedVoiceFilename) {
                        clonedVoices.push({
                            ...v,
                            id: clonedVoiceFilename,
                        });
                    }
                }
                finalVoices = clonedVoices;
            }

            if (imageFile) {
                try {
                    finalImages.neutral = await uploadCharacterImage(targetCharacterId, imageFile);
                } catch {
                    setSubmitError("Failed to upload image.");
                    return null;
                }
            } else if (!imagePreview) {
                delete finalImages.neutral;
            }
        } finally {
            setIsUploading(false);
        }

        if (onVoiceTranscribeRequested && pendingVoiceTranscriptions.length > 0) {
            const activeVoiceIds = new Set(finalVoices.map(v => v.id));
            for (const item of pendingVoiceTranscriptions) {
                const matchingVoice = finalVoices.find(v => v.id === item.voiceId);
                const hasManualText = Boolean(matchingVoice?.text && matchingVoice.text.trim().length > 0);
                if (activeVoiceIds.has(item.voiceId) && !hasManualText) {
                    onVoiceTranscribeRequested(
                        targetCharacterId,
                        item.voiceId,
                        item.file,
                        matchingVoice?.language ?? item.language,
                        matchingVoice?.expression ?? item.expression,
                    );
                }
            }
        }

        const rawIW = Number.parseFloat(characterStatisticsStr.initiativeWeight);
        const rawCP = Number.parseFloat(characterStatisticsStr.chatProbability);
        const rawTL = Number.parseFloat(characterStatisticsStr.thinkingLevel);
        const rawMS = Number.parseFloat(characterStatisticsStr.maximumChatStamina);
        const rawCSRR = Number.parseFloat(characterStatisticsStr.chatStaminaRegenerationRate);
        const rawNS = Number.parseFloat(characterStatisticsStr.nameSensitivity);
        const rawCIS = Number.parseFloat(characterStatisticsStr.chatImpatienceSensitivity);
        const rawVS = Number.parseFloat(characterStatisticsStr.visualSensitivity);
        const rawAS = Number.parseFloat(characterStatisticsStr.audioSensitivity);
        const rawSP = Number.parseFloat(characterStatisticsStr.skipProbability);
        const rawMRW = Number.parseFloat(characterStatisticsStr.memoryRetentionWeight);
        const rawCRS = Number.parseFloat(characterStatisticsStr.contextSensitivity);
        const rawMAS = Number.parseFloat(characterStatisticsStr.maximumActionStamina);
        const rawASRR = Number.parseFloat(characterStatisticsStr.actionStaminaRegenerationRate);
        const rawDisableThink = Number.parseInt(numberOfMessagesToDisableThinkPromptStr);
        const rawDisableMeta = Number.parseInt(numberOfMessagesToDisableMetaThinkInstructionsStr);
        const rawDisableDialogue = Number.parseInt(numberOfMessagesToDisableDialoguePromptStr);
        const rawDisableStarter = Number.parseInt(numberOfMessagesToDisableStarterPromptStr);

        const iwValid = !Number.isNaN(rawIW) && rawIW >= 0;
        const cpValid = !Number.isNaN(rawCP) && rawCP >= 0;
        const tlValid = !Number.isNaN(rawTL) && rawTL >= 0;
        const msValid = !Number.isNaN(rawMS) && rawMS >= 0;
        const csrrValid = !Number.isNaN(rawCSRR) && rawCSRR >= 0;
        const nsValid = !Number.isNaN(rawNS) && rawNS >= 0;
        const cisValid = !Number.isNaN(rawCIS) && rawCIS >= 0;
        const vsValid = !Number.isNaN(rawVS) && rawVS >= 0;
        const asValid = !Number.isNaN(rawAS) && rawAS >= 0;
        const spValid = !Number.isNaN(rawSP) && rawSP >= 0;
        const mrwValid = !Number.isNaN(rawMRW) && rawMRW >= 0;
        const crsValid = !Number.isNaN(rawCRS) && rawCRS >= 0;
        const masValid = !Number.isNaN(rawMAS) && rawMAS >= 0;
        const asrrValid = !Number.isNaN(rawASRR) && rawASRR >= 0;

        let finalIW: number;
        let finalCP: number;
        let finalTL: number;
        let finalMS: number;
        let finalCSRR: number;
        let finalNS: number;
        let finalCIS: number;
        let finalVS: number;
        let finalAS: number;
        let finalSP: number;
        let finalMRW: number;
        let finalCRS: number;
        let finalMAS: number;
        let finalASRR: number;

        if (selectedItem && !isNewClone) {
            const existingStats = selectedItem.characterStatistics;
            finalIW = iwValid ? rawIW : (existingStats?.initiativeWeight ?? -1);
            finalCP = cpValid ? rawCP : (existingStats?.chatProbability ?? -1);
            finalTL = tlValid ? Math.min(5, Math.round(rawTL)) : (existingStats?.thinkingLevel ?? defaultCharacterStatistics.thinkingLevel);
            finalMS = msValid ? Math.round(rawMS) : (existingStats?.maximumChatStamina ?? -1);
            finalCSRR = csrrValid ? rawCSRR : (existingStats?.chatStaminaRegenerationRate ?? defaultCharacterStatistics.chatStaminaRegenerationRate);
            finalNS = nsValid ? rawNS : (existingStats?.nameSensitivity ?? defaultCharacterStatistics.nameSensitivity);
            finalCIS = cisValid ? rawCIS : (existingStats?.chatImpatienceSensitivity ?? defaultCharacterStatistics.chatImpatienceSensitivity);
            finalVS = vsValid ? rawVS : (existingStats?.visualSensitivity ?? defaultCharacterStatistics.visualSensitivity);
            finalAS = asValid ? rawAS : (existingStats?.audioSensitivity ?? defaultCharacterStatistics.audioSensitivity);
            finalSP = spValid ? rawSP : (existingStats?.skipProbability ?? defaultCharacterStatistics.skipProbability);
            finalMRW = mrwValid ? rawMRW : (existingStats?.memoryRetentionWeight ?? defaultCharacterStatistics.memoryRetentionWeight);
            finalCRS = crsValid ? rawCRS : (existingStats?.contextSensitivity ?? defaultCharacterStatistics.contextSensitivity);
            finalMAS = masValid ? Math.round(rawMAS) : (existingStats?.maximumActionStamina ?? defaultCharacterStatistics.maximumActionStamina);
            finalASRR = asrrValid ? rawASRR : (existingStats?.actionStaminaRegenerationRate ?? defaultCharacterStatistics.actionStaminaRegenerationRate);
            if (finalIW === -1 && finalCP === -1 && finalMS === -1) {
                const t = `${name} ${description} ${systemPrompt}`;
                finalIW = getInitiativeWeightValueFromText(t);
                finalCP = getChatProbabilityValue(t);
                if (finalTL === -1) finalTL = getThinkingLevelValueFromText(t);
                finalMS = Math.round(getMaximumChatStaminaValueFromText(t));
                finalCSRR = getChatStaminaRegenerationRateValueFromText(t);
                finalASRR = getActionStaminaRegenerationRateValueFromText(t);
                finalVS = getVisualSensitivityValueFromText(t);
                finalAS = getAudioSensitivityValueFromText(t);
            }
        } else {
            finalIW = iwValid ? rawIW : defaultCharacterStatistics.initiativeWeight;
            finalCP = cpValid ? rawCP : defaultCharacterStatistics.chatProbability;
            finalTL = tlValid ? Math.min(5, Math.round(rawTL)) : defaultCharacterStatistics.thinkingLevel;
            finalMS = msValid ? Math.round(rawMS) : defaultCharacterStatistics.maximumChatStamina;
            finalCSRR = csrrValid ? rawCSRR : defaultCharacterStatistics.chatStaminaRegenerationRate;
            finalNS = nsValid ? rawNS : defaultCharacterStatistics.nameSensitivity;
            finalCIS = cisValid ? rawCIS : defaultCharacterStatistics.chatImpatienceSensitivity;
            finalVS = vsValid ? rawVS : defaultCharacterStatistics.visualSensitivity;
            finalAS = asValid ? rawAS : defaultCharacterStatistics.audioSensitivity;
            finalSP = spValid ? rawSP : defaultCharacterStatistics.skipProbability;
            finalMRW = mrwValid ? rawMRW : defaultCharacterStatistics.memoryRetentionWeight;
            finalCRS = crsValid ? rawCRS : defaultCharacterStatistics.contextSensitivity;
            finalMAS = masValid ? Math.round(rawMAS) : defaultCharacterStatistics.maximumActionStamina;
            finalASRR = asrrValid ? rawASRR : defaultCharacterStatistics.actionStaminaRegenerationRate;
            if (rawIW === -1 && rawCP === -1 && rawMS === -1) {
                const t = `${name} ${description} ${systemPrompt}`;
                const dIW = getInitiativeWeightValueFromText(t);
                const dCP = getChatProbabilityValue(t);
                const dMS = getMaximumChatStaminaValueFromText(t);
                const dCSRR = getChatStaminaRegenerationRateValueFromText(t);
                const dASRR = getActionStaminaRegenerationRateValueFromText(t);
                const dVS = getVisualSensitivityValueFromText(t);
                const dAS = getAudioSensitivityValueFromText(t);
                if (dIW >= 0) finalIW = dIW;
                if (dCP >= 0) finalCP = dCP;
                if (!tlValid) finalTL = getThinkingLevelValueFromText(t);
                if (dMS >= 0) finalMS = Math.round(dMS);
                if (dCSRR >= 0) finalCSRR = dCSRR;
                if (dASRR >= 0) finalASRR = dASRR;
                if (dVS >= 0) finalVS = dVS;
                if (dAS >= 0) finalAS = dAS;
            }
        }

        const baseLanguageModelTokenSampler = allTokenSamplers.find(s => s.id === selectedLanguageModelTokenSamplerId);
        const finalLanguageModelTokenSampler = baseLanguageModelTokenSampler ? { ...baseLanguageModelTokenSampler } : undefined;

        const baseTextToSpeechModelTokenSampler = allTokenSamplers.find(s => s.id === selectedTextToSpeechModelTokenSamplerId);
        const finalTextToSpeechModelTokenSampler = baseTextToSpeechModelTokenSampler ? { ...baseTextToSpeechModelTokenSampler } : undefined;

        const finalDialogueRetrievalConfiguration = allRetrievalConfigurations.find(c => c.id === selectedDialogueRetrievalConfigurationId);
        const finalStarterPromptRetrievalConfiguration = allRetrievalConfigurations.find(c => c.id === selectedStarterPromptRetrievalConfigurationId);
        const finalKnowledgeRetrievalConfiguration = allRetrievalConfigurations.find(c => c.id === selectedKnowledgeRetrievalConfigurationId);
        const finalMemoryRetrievalConfiguration = allRetrievalConfigurations.find(c => c.id === selectedMemoryRetrievalConfigurationId);

        const finalStopPatterns = selectedStopPatternIds
            .map(id => getStopPatternById(id))
            .filter((sp): sp is StopPattern => sp !== null);

        const finalMindControlPrompts: Record<string, string[]> = {};
        for (const [controllerId, cmds] of Object.entries(mindControlPrompts)) {
            const validCmds = cmds.map(c => c.trim()).filter(Boolean);
            if (validCmds.length > 0) {
                finalMindControlPrompts[controllerId] = validCmds;
            }
        }

        const finalCharacterSuppressions: Partial<Record<characterSuppressionType, number>> = {};
        for (const { key } of SUPPRESSION_TYPES) {
            const parsed = Number.parseFloat(characterSuppressionsStr[key]);
            if (!Number.isNaN(parsed) && parsed > 0) {
                finalCharacterSuppressions[key] = Math.min(1, parsed);
            }
        }

        const now = Date.now();
        return {
            id: targetCharacterId,
            name: isNewClone ? `${name} (Clone)` : name,
            description, systemPrompt,
            thinkPrompt: thinkPrompt || undefined,
            appearancePrompt: appearancePrompt || undefined,
            voicePrompt: voicePrompt || undefined,
            dialoguePrompts: dialoguePrompts.length > 0 ? dialoguePrompts : undefined,
            knowledgePrompts: knowledgePrompts.length > 0 ? knowledgePrompts : undefined,
            starterPrompts: starterPrompts.length > 0 ? starterPrompts : undefined,
            memoryPrompts: Object.keys(memoryPrompts).length > 0 ? memoryPrompts : undefined,
            aliases: aliases.length > 0 ? aliases : undefined,
            images: Object.keys(finalImages).length > 0 ? finalImages : undefined,
            voices: finalVoices.length > 0 ? finalVoices : undefined,
            useFrontCameraImage: useFrontCameraImage || undefined,
            languageModelTokenSampler: finalLanguageModelTokenSampler,
            textToSpeechModelTokenSampler: finalTextToSpeechModelTokenSampler,
            stopPatterns: finalStopPatterns.length > 0 ? finalStopPatterns : undefined,

            dialogueRetrievalConfiguration: finalDialogueRetrievalConfiguration,
            starterPromptRetrievalConfiguration: finalStarterPromptRetrievalConfiguration,
            knowledgeRetrievalConfiguration: finalKnowledgeRetrievalConfiguration,
            memoryRetrievalConfiguration: finalMemoryRetrievalConfiguration,

            characterStatistics: {
                initiativeWeight: finalIW,
                chatProbability: finalCP,
                thinkingLevel: finalTL,
                maximumChatStamina: finalMS,
                chatStaminaRegenerationRate: finalCSRR,
                nameSensitivity: finalNS,
                chatImpatienceSensitivity: finalCIS,
                visualSensitivity: finalVS,
                audioSensitivity: finalAS,
                skipProbability: finalSP,
                memoryRetentionWeight: finalMRW,
                contextSensitivity: finalCRS,
                maximumActionStamina: finalMAS,
                actionStaminaRegenerationRate: finalASRR,
            },
            ...(Object.keys(finalMindControlPrompts).length > 0 ? { mindControlPrompts: finalMindControlPrompts } : {}),
            ...(Object.keys(finalCharacterSuppressions).length > 0 ? { characterSuppressions: finalCharacterSuppressions } : {}),
            doNotInjectCharacterImage: doNotInjectCharacterImage || undefined,
            numberOfMessagesToDisableThinkPrompt: Number.isNaN(rawDisableThink) ? 0 : Math.max(0, rawDisableThink),
            numberOfMessagesToDisableMetaThinkInstructions: Number.isNaN(rawDisableMeta) ? 0 : Math.max(0, rawDisableMeta),
            numberOfMessagesToDisableDialoguePrompt: Number.isNaN(rawDisableDialogue) ? 0 : Math.max(0, rawDisableDialogue),
            numberOfMessagesToDisableStarterPrompt: Number.isNaN(rawDisableStarter) ? 0 : Math.max(0, rawDisableStarter),

            useEmbeddingModelForDialoguePrompts: useEmbeddingModelForDialoguePrompts || undefined,
            useEmbeddingModelForStarterPrompts: useEmbeddingModelForStarterPrompts || undefined,
            useEmbeddingModelForKnowledgePrompts: useEmbeddingModelForKnowledgePrompts || undefined,
            useEmbeddingModelForMemories: useEmbeddingModelForMemories || undefined,

            memorySearchSpaces: memorySearchSpaces.length > 0 ? memorySearchSpaces : undefined,

            tools: { ...tools },
            clothings,
            knownCharacterNames,
            textCharacterInjections,
            memories,
            firstCreatedTimestamp: isNewClone ? now : (selectedItem?.firstCreatedTimestamp || now),
            lastUpdatedTimestamp: now,
        };
    };

    const handleSubmit = async () => { const c = await buildCharacterFromForm(false); if (!c) return; await handleSave(c); handleClose(); };
    const handleClone = async () => { const c = await buildCharacterFromForm(true); if (!c) return; await handleSave(c); handleClose(); };

    const renderTokenCount = (field: keyof TokenCounts) => {
        const count = tokenCounts[field];
        const displayCount = count ?? 0;
        return <div className={`editor-token-count ${countingField === field ? 'counting' : ''}`}>{`~${displayCount.toLocaleString()} token(s)`}</div>;
    };

    const memoryCount = useMemo(() => {
        if (!localProtagonistId) return Object.values(memories).reduce((sum, arr) => sum + arr.length, 0);
        let count = 0;
        for (const [interactionDataId, memoryArr] of Object.entries(memories)) {
            const shell = allRawInteractionDataShells.find(s => s.id === interactionDataId);
            if (shell?.participantIds.includes(localProtagonistId)) count += memoryArr.length;
        }
        return count;
    }, [memories, localProtagonistId, allRawInteractionDataShells]);

    const [newMemoryPromptExpression, setNewMemoryPromptExpression] = useState<string>(emotions[0]);
    const [newMemoryPromptTemplate, setNewMemoryPromptTemplate] = useState('');

    const availableEmotions = useMemo(() => {
        const used = new Set(Object.keys(memoryPrompts));
        return emotions.filter(label => !used.has(label));
    }, [memoryPrompts]);

    const availableEmotionOptions = useMemo<DropdownOption<string>[]>(
        () => availableEmotions.map(label => ({ value: label, label })),
        [availableEmotions]
    );

    const handleAddMemoryPrompt = () => {
        if (isReadOnly) return;
        const expr = newMemoryPromptExpression;
        const tmpl = newMemoryPromptTemplate;
        if (!expr || !tmpl) return;
        setMemoryPrompts(prev => ({ ...prev, [expr]: tmpl }));
        setNewMemoryPromptTemplate('');
        const usedAfter = new Set([...Object.keys(memoryPrompts), expr]);
        const nextAvailable = emotions.find(l => !usedAfter.has(l));
        setNewMemoryPromptExpression(nextAvailable ?? emotions[0]);
    };

    const handleRemoveMemoryPrompt = (expr: string) => {
        if (isReadOnly) return;
        setMemoryPrompts(prev => {
            const next = { ...prev };
            delete next[expr];
            return next;
        });
    };

    const stopPatternItems = useMemo(
        () => allStopPatterns.map(sp => ({
            ...sp,
            description: sp.description ? `${sp.description} - Pattern: ${sp.pattern}` : `Pattern: ${sp.pattern}`,
        })),
        [allStopPatterns]
    );

    const otherCharacters = useMemo(
        () => allCharacters.filter(c => c.id !== (selectedItem?.id || pendingCharacterId)),
        [allCharacters, selectedItem?.id, pendingCharacterId]
    );

    const selectedCharAliases = useMemo(() => {
        if (!selectedCharForKnownName) return [];
        const targetChar = allCharacters.find(c => c.id === selectedCharForKnownName);
        if (!targetChar) return [];
        const alreadyKnown = new Set(knownCharacterNames[selectedCharForKnownName] ?? []);
        const allNames: string[] = [];
        if (targetChar.name && !alreadyKnown.has(targetChar.name)) allNames.push(targetChar.name);
        if (targetChar.aliases) {
            for (const alias of targetChar.aliases) {
                if (alias && !allNames.includes(alias) && !alreadyKnown.has(alias)) allNames.push(alias);
            }
        }
        return allNames;
    }, [selectedCharForKnownName, allCharacters, knownCharacterNames]);

    const selectedCharAliasOptions = useMemo<DropdownOption<string>[]>(
        () => selectedCharAliases.map(alias => ({ value: alias, label: alias })),
        [selectedCharAliases]
    );

    const filteredToolNames = useMemo(() => {
        const allToolNames = Object.keys(tools) as tool[];
        const q = toolSearchQuery.toLowerCase();
        if (!q) return allToolNames;
        return allToolNames.filter(toolName => {
            const label = (toolLabels[toolName] ?? toolName).toLowerCase();
            const desc = (characterToolDescriptions[toolName] ?? '').toLowerCase();
            return label.includes(q) || desc.includes(q) || toolName.toLowerCase().includes(q);
        });
    }, [tools, toolSearchQuery]);

    const editorTabs: { id: EditorTabId; label: string; icon: string }[] = [
        { id: 'general', label: 'General', icon: '📝' },
        { id: 'startup', label: 'Start-Up', icon: '🚀' },
        { id: 'behaviour', label: 'Behaviour', icon: '🧠' },
        { id: 'stats', label: 'Stats', icon: '📊' },
        { id: 'tools', label: 'Tools', icon: '🔧' },
        { id: 'languageModel', label: 'Models & Samplers', icon: '🤖' },
    ];

    return (
        <>
            <div className="modal-overlay" onClick={handleClose}>
                <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                    <FileDropArea
                        acceptedTypes={['image', 'audio']}
                        disabled={isUploading || isReadOnly}
                        onDropFiles={handleDropFiles}
                        overlayTitle="Drop Character Asset"
                        overlaySubtitle="Images set neutral avatar • Audio adds voice sample(s)"
                    >
                        <div className="modal-header">
                            <h2>{(selectedItem ? `${(isReadOnly) ? 'View' : 'Edit'} Character` : 'Create New Character')}</h2>
                            <div className="editor-modal-actions">
                                <button type="button" className="editor-button editor-button-cancel" onClick={handleClose} disabled={isUploading}>
                                    {isReadOnly ? 'Close' : 'Cancel'}
                                </button>
                                {!isReadOnly && selectedItem && <button type="button" className="editor-button editor-button-cancel" onClick={handleClone} disabled={isUploading}>Clone</button>}
                                {!isReadOnly && !selectedItem && (
                                    <button type="button" className="editor-button editor-button-import" onClick={handleOpenCardImport} disabled={isUploading}>Import</button>
                                )}
                                {!isReadOnly && <button type="button" className="editor-button editor-button-save" onClick={handleSubmit} disabled={isUploading}>{isUploading ? 'Uploading...' : 'Save'}</button>}
                            </div>
                        </div>

                        <div className="entity-tab-bar" style={{ padding: '0 20px', marginBottom: 0, borderBottom: '1px solid var(--border)', background: 'var(--social-bg)' }}>
                            {editorTabs.map(tab => (
                                <button
                                    key={tab.id}
                                    type="button"
                                    onClick={() => setActiveTab(tab.id)}
                                    className={`entity-tab-button ${activeTab === tab.id ? 'entity-tab-button-active' : ''}`}
                                >
                                    {tab.icon} {tab.label}
                                </button>
                            ))}
                        </div>

                        <div className="modal-body editor-modal-body">
                            {submitError && <div className="editor-error-message editor-error-centered">{submitError}</div>}

                            {activeTab === 'general' && (
                                <div className="editor-modal-columns">
                                    <div className="editor-left-column">
                                        <div className="editor-image-upload-container">
                                            <div className={`editor-image-square editor-image-portrait ${imagePreview ? 'active solid' : 'dashed'}`}
                                                style={{ cursor: (isUploading || isReadOnly) ? 'default' : 'pointer', opacity: isUploading ? 0.7 : 1 }}
                                                onClick={() => !(isUploading || isReadOnly) && fileInputRef.current?.click()}>
                                                {imagePreview ? (<><img src={imagePreview} alt="Character" />{!(isUploading || isReadOnly) && <div className="editor-image-hover-overlay"><button type="button" onClick={handleRemoveImage} className="editor-image-remove-button-large" title="Remove Picture">🗑️</button></div>}</>) : (<div className="editor-image-placeholder">{isUploading ? '⏳' : '📷'}</div>)}
                                            </div>
                                            <input ref={fileInputRef} type="file" accept="image/*" hidden onChange={handleImageChange} disabled={isUploading || isReadOnly} />
                                        </div>

                                        <button type="button" className="editor-button editor-button-cancel" onClick={() => setShowImageEditor(true)} disabled={isUploading} style={{ width: '100%', marginTop: '6px', fontSize: '0.75rem' }}>
                                            More Images ({visibleEmotionImageCount})
                                        </button>

                                        <div className="editor-section" style={{ marginTop: '8px' }}>
                                            <label className="editor-checkbox-label">
                                                <input type="checkbox" checked={useFrontCameraImage} onChange={(e) => setUseFrontCameraImage(e.target.checked)} className="editor-checkbox-input" disabled={isUploading || isReadOnly} />
                                                <span>Use Front Camera Image</span>
                                            </label>
                                            <div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px', marginLeft: '26px' }}>
                                                Replace stored image with live front camera snapshot when profile allows per-character control.
                                            </div>

                                            <label className="editor-checkbox-label" style={{ marginTop: '8px' }}>
                                                <input type="checkbox" checked={doNotInjectCharacterImage} onChange={(e) => setDoNotInjectCharacterImage(e.target.checked)} className="editor-checkbox-input" disabled={isUploading || isReadOnly} />
                                                <span>Do Not Inject Character Image</span>
                                            </label>
                                            <div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px', marginLeft: '26px' }}>
                                                Prevent this character's image from being sent to the model.
                                            </div>
                                        </div>

                                        <div className="editor-section editor-voice-section">
                                            <span className="editor-section-title">Voice</span>
                                            <div className="editor-voice-hint">
                                                Multiple voice lines supported for Decision Model voice cloning. Maximum 5MB per file.
                                            </div>
                                            <button
                                                type="button"
                                                className="editor-button editor-button-cancel"
                                                onClick={() => setShowVoiceEditor(true)}
                                                disabled={isUploading}
                                                style={{ width: '100%', fontSize: '0.75rem' }}
                                            >
                                                🎙️ Voices ({voices.length})
                                            </button>

                                            <div className="editor-field-wrapper" style={{ marginTop: '8px' }}>
                                                <textarea
                                                    value={voicePrompt}
                                                    readOnly={isReadOnly}
                                                    onChange={(e) => {
                                                        setVoicePrompt(e.target.value);
                                                        countFieldTokens('voicePrompt', e.target.value);
                                                    }}
                                                    className="editor-textarea editor-textarea-voice"
                                                    placeholder="Voice Prompt"
                                                    disabled={isUploading || isReadOnly}
                                                />
                                                {renderTokenCount('voicePrompt')}
                                            </div>
                                        </div>
                                    </div>

                                    <div className="editor-right-column">
                                        <textarea value={name} readOnly={isReadOnly} onChange={(e) => setName(e.target.value)} className="editor-textarea editor-textarea-name" placeholder="Name *" disabled={isUploading || isReadOnly} />

                                        <div className="editor-section" style={{ margin: '0 0 8px 0', padding: '8px 10px' }}>
                                            <div className="editor-section-title" style={{ marginBottom: '2px' }}>Aliases ({aliases.length})</div>
                                            <div style={{ fontSize: '0.55rem', opacity: 0.5, marginBottom: '6px' }}>Alternative names this character is also known by.</div>
                                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginBottom: !isReadOnly ? '6px' : 0 }}>
                                                {aliases.map(alias => (
                                                    <span key={alias} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '2px 8px', borderRadius: '12px', background: 'var(--accent-bg)', color: 'var(--accent)', border: '1px solid var(--accent)', fontSize: '0.65rem', fontWeight: 'bold' }}>
                                                        {alias}
                                                        {!isReadOnly && <button type="button" onClick={() => handleRemoveAlias(alias)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--accent)', fontSize: '0.7rem', padding: 0, lineHeight: 1, opacity: 0.6 }} onMouseEnter={e => (e.currentTarget.style.opacity = '1')} onMouseLeave={e => (e.currentTarget.style.opacity = '0.6')}>×</button>}
                                                    </span>
                                                ))}
                                                {aliases.length === 0 && (
                                                    <div style={{ fontSize: '0.6rem', opacity: 0.4, fontStyle: 'italic' }}>No aliases.</div>
                                                )}
                                            </div>
                                            {!isReadOnly && (
                                                <div style={{ display: 'flex', gap: '4px' }}>
                                                    <input type="text" value={newAliasInput} readOnly={isReadOnly} onChange={e => setNewAliasInput(e.target.value)} className="editor-input" placeholder="Add alias..." style={{ flex: 1, fontSize: '0.7rem', padding: '4px 6px' }} disabled={isUploading || isReadOnly} onKeyDown={e => { if (e.key === 'Enter') handleAddAlias(); }} />
                                                    <button type="button" onClick={handleAddAlias} className="toolbar-button" title="Add" style={{ fontSize: '0.7rem', padding: '2px 8px' }} disabled={isUploading || isReadOnly}>+</button>
                                                </div>
                                            )}
                                        </div>

                                        <textarea value={description} readOnly={isReadOnly} onChange={(e) => setDescription(e.target.value)} className="editor-textarea editor-textarea-description" placeholder="Description" disabled={isUploading || isReadOnly} />

                                        <div className="editor-field-wrapper-full">
                                            <textarea value={systemPrompt} readOnly={isReadOnly} onChange={(e) => { setSystemPrompt(e.target.value); countFieldTokens('systemPrompt', e.target.value); }} onBlur={handleSystemPromptBlur} className="editor-textarea editor-textarea-system" placeholder="System prompt" disabled={isUploading || isReadOnly} />
                                            {renderTokenCount('systemPrompt')}
                                        </div>

                                        <div className="editor-field-wrapper"><textarea value={thinkPrompt} readOnly={isReadOnly} onChange={(e) => { setThinkPrompt(e.target.value); countFieldTokens('thinkPrompt', e.target.value); }} className="editor-textarea editor-textarea-think" placeholder="Think Prompt" disabled={isUploading || isReadOnly} />{renderTokenCount('thinkPrompt')}</div>
                                        <div className="editor-field-wrapper"><textarea value={appearancePrompt} readOnly={isReadOnly} onChange={(e) => { setAppearancePrompt(e.target.value); countFieldTokens('appearancePrompt', e.target.value); }} className="editor-textarea editor-textarea-appearance" placeholder="Appearance Prompt" disabled={isUploading || isReadOnly} />{renderTokenCount('appearancePrompt')}</div>
                                    </div>
                                </div>
                            )}

                            {activeTab === 'startup' && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                    <div className="editor-section" style={{ margin: 0 }}>
                                        <div className="editor-section-title">Starter Prompts ({starterPrompts.length})</div>
                                        <div style={{ fontSize: '0.55rem', opacity: 0.5, marginBottom: '6px' }}>Weighted starter messages used when this character first enters the scene. Higher weight = more likely to be selected.</div>
                                        <button type="button" className="editor-button editor-button-cancel" onClick={() => setShowStarterPromptEditor(true)} disabled={isUploading || isReadOnly} style={{ width: '100%' }}>
                                            Edit Starter Prompts ({starterPrompts.length})
                                        </button>
                                    </div>

                                    <div className="editor-section" style={{ margin: 0 }}>
                                        <div className="editor-section-title">Initial Known Character Names ({Object.keys(knownCharacterNames).length})</div>
                                        <div style={{ fontSize: '0.55rem', opacity: 0.5, marginBottom: '6px' }}>Which other characters' names/aliases this character already knows when first introduced.{!isReadOnly && ' Select a character below or use the Knowledge Shortcuts to batch-add.'}</div>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '150px', overflowY: 'auto', marginBottom: '8px' }}>
                                            {Object.entries(knownCharacterNames).map(([charId, nameVariants]) => {
                                                const targetChar = allCharacters.find(c => c.id === charId);
                                                const displayName = targetChar?.name || charId.substring(0, 8);
                                                return (
                                                    <div key={charId} style={{ padding: '6px 8px', background: 'rgba(255,255,255,0.03)', borderRadius: '4px' }}>
                                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                                                            <span style={{ fontSize: '0.7rem', fontWeight: 'bold' }}>{displayName}</span>
                                                            {!isReadOnly && <button type="button" onClick={() => handleRemoveAllKnownName(charId)} className="toolbar-button" style={{ fontSize: '0.55rem', padding: '1px 5px', color: '#ff4444' }} title="Remove all">×</button>}
                                                        </div>
                                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '3px' }}>
                                                            {nameVariants.map(variant => (
                                                                <span key={variant} style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', padding: '1px 6px', background: 'rgba(255,255,255,0.06)', borderRadius: '3px', fontSize: '0.6rem' }}>
                                                                    {variant}
                                                                    {!isReadOnly && <button type="button" onClick={() => handleRemoveKnownName(charId, variant)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ff4444', fontSize: '0.6rem', padding: 0, lineHeight: 1 }}>×</button>}
                                                                </span>
                                                            ))}
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                            {Object.keys(knownCharacterNames).length === 0 && (
                                                <div style={{ fontSize: '0.6rem', opacity: 0.4, fontStyle: 'italic' }}>No known names configured.</div>
                                            )}
                                        </div>

                                        {!isReadOnly && (
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '10px' }}>
                                                <EntitySelect
                                                    label="Target Character"
                                                    items={otherCharacters}
                                                    selectedId={selectedCharForKnownName || null}
                                                    onSelect={handleCharacterSelectForKnownName}
                                                    searchQuery={knownNameCharSearch}
                                                    onSearchChange={setKnownNameCharSearch}
                                                    disabled={isUploading || isReadOnly || otherCharacters.length === 0}
                                                />
                                                <AddDropdown
                                                    placeholder="Select name/alias..."
                                                    options={selectedCharAliasOptions}
                                                    onAdd={handleAliasSelectForKnownName}
                                                    disabled={isUploading || isReadOnly || !selectedCharForKnownName}
                                                />
                                            </div>
                                        )}

                                        {otherCharacters.length === 0 && (
                                            <div style={{ fontSize: '0.6rem', opacity: 0.4, fontStyle: 'italic', marginBottom: '8px' }}>No other characters available.</div>
                                        )}

                                        {!isReadOnly && (
                                            <div style={{ padding: '8px', background: 'rgba(255, 255, 255, 0.02)', borderRadius: '6px', border: '1px solid var(--border)' }}>
                                                <div style={{ fontSize: '0.65rem', fontWeight: 'bold', marginBottom: '6px' }}>⚡ Knowledge Shortcuts</div>
                                                {!hasSession && (
                                                    <div style={{ fontSize: '0.6rem', opacity: 0.7, fontStyle: 'italic', marginBottom: '6px' }}>
                                                        ℹ️ Start a chat session to enable protagonist and participant shortcuts.
                                                    </div>
                                                )}
                                                {quickConfigFeedback && (
                                                    <div style={{ padding: '6px 8px', background: quickConfigFeedback.addedNames.length > 0 ? 'rgba(34, 197, 94, 0.1)' : 'rgba(255, 255, 255, 0.05)', border: `1px solid ${quickConfigFeedback.addedNames.length > 0 ? 'rgba(34, 197, 94, 0.3)' : 'rgba(255, 255, 255, 0.1)'}`, borderRadius: '4px', marginBottom: '6px' }}>
                                                        <div style={{ fontSize: '0.65rem', fontWeight: 'bold', color: quickConfigFeedback.addedNames.length > 0 ? '#22c55e' : 'var(--text-h)' }}>
                                                            {quickConfigFeedback.addedNames.length > 0 ? `✓ ${quickConfigFeedback.label}` : `ℹ️ ${quickConfigFeedback.label}`}
                                                        </div>
                                                        {quickConfigFeedback.addedNames.length > 0 && (
                                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', maxHeight: '80px', overflowY: 'auto', marginTop: '4px' }}>
                                                                {quickConfigFeedback.addedNames.map(entry => (
                                                                    <div key={entry.charName} style={{ fontSize: '0.58rem', opacity: 0.8 }}>
                                                                        <span style={{ fontWeight: 'bold' }}>{entry.charName}:</span>{' '}
                                                                        <span style={{ opacity: 0.7 }}>{entry.names.join(', ')}</span>
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        )}
                                                    </div>
                                                )}
                                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '4px' }}>
                                                    <button type="button" className="editor-button editor-button-cancel" onClick={handleRevertKnownNames} disabled={isUploading} title="Revert known names to their state before opening this editor" style={{ fontSize: '0.65rem', textAlign: 'left', padding: '5px 8px' }}>↩️ Revert to Original</button>
                                                    <button type="button" className="editor-button editor-button-cancel" onClick={handleKnowCurrentProtagonist} disabled={isUploading || !hasLocalProtagonist} title={!hasLocalProtagonist ? 'No active local protagonist' : 'Add current protagonist name + aliases'} style={{ fontSize: '0.65rem', textAlign: 'left', padding: '5px 8px' }}>🎯 Current Protagonist</button>
                                                    <button type="button" className="editor-button editor-button-cancel" onClick={handleKnowCoLocatedProtagonists} disabled={isUploading || !hasSession || coLocatedProtagonistCount === 0} title={!hasSession ? 'No active session' : coLocatedProtagonistCount === 0 ? 'No co-located protagonists' : `Add ${coLocatedProtagonistCount} co-located protagonist(s) names`} style={{ fontSize: '0.65rem', textAlign: 'left', padding: '5px 8px' }}>📍 Co-Located Protagonists {coLocatedProtagonistCount > 0 && `(${coLocatedProtagonistCount})`}</button>
                                                    <button type="button" className="editor-button editor-button-cancel" onClick={handleKnowAllProtagonists} disabled={isUploading || !hasSession || !hasProtagonists} title={!hasSession ? 'No active session' : 'Add all protagonists names + aliases'} style={{ fontSize: '0.65rem', textAlign: 'left', padding: '5px 8px' }}>👥 All Protagonists</button>
                                                    <button type="button" className="editor-button editor-button-cancel" onClick={handleKnowCoLocatedParticipants} disabled={isUploading || !hasSession || coLocatedParticipantCount === 0} title={!hasSession ? 'No active session' : coLocatedParticipantCount === 0 ? 'No co-located participants' : `Add ${coLocatedParticipantCount} co-located participant(s) names`} style={{ fontSize: '0.65rem', textAlign: 'left', padding: '5px 8px' }}>📍 Co-Located Participants {coLocatedParticipantCount > 0 && `(${coLocatedParticipantCount})`}</button>
                                                    <button type="button" className="editor-button editor-button-cancel" onClick={handleKnowAllParticipants} disabled={isUploading || !hasSession || !hasParticipants} title={!hasSession ? 'No active session' : 'Add all session participants names + aliases'} style={{ fontSize: '0.65rem', textAlign: 'left', padding: '5px 8px' }}>🎭 All Session Participants</button>
                                                    <button type="button" className="editor-button editor-button-cancel" onClick={handleKnowAllCharacters} disabled={isUploading || allCharacters.length === 0} title="Add every character in the global registry" style={{ fontSize: '0.65rem', textAlign: 'left', padding: '5px 8px' }}>🌐 All Global Characters</button>
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    <div className="editor-section" style={{ margin: 0 }}>
                                        <div className="editor-section-title">Initial Mind Control Prompts ({Object.keys(mindControlPrompts).length})</div>
                                        <div style={{ fontSize: '0.55rem', opacity: 0.5, marginBottom: '6px' }}>
                                            Starting mind control commands implanted in this character when first introduced, grouped by controller character.
                                        </div>

                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '180px', overflowY: 'auto', marginBottom: '8px' }}>
                                            {Object.entries(mindControlPrompts).map(([controllerId, commands]) => {
                                                const controllerChar = allCharacters.find(c => c.id === controllerId);
                                                const controllerName = controllerChar?.name || controllerId.substring(0, 8);
                                                return (
                                                    <div key={controllerId} style={{ padding: '6px 8px', background: 'rgba(255,255,255,0.03)', borderRadius: '4px' }}>
                                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                                                            <span style={{ fontSize: '0.7rem', fontWeight: 'bold', color: 'var(--accent)' }}>Controller: {controllerName}</span>
                                                            {!isReadOnly && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleRemoveAllMindControlPromptsForController(controllerId)}
                                                                    className="toolbar-button"
                                                                    style={{ fontSize: '0.55rem', padding: '1px 5px', color: '#ff4444' }}
                                                                    title="Remove all commands from this controller"
                                                                >
                                                                    ×
                                                                </button>
                                                            )}
                                                        </div>
                                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                                            {commands.map((cmd, idx) => (
                                                                <div key={`${controllerId}-${idx}`} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '3px 6px', background: 'rgba(255,255,255,0.05)', borderRadius: '3px', fontSize: '0.65rem' }}>
                                                                    <span style={{ flex: 1, wordBreak: 'break-word' }}>{cmd}</span>
                                                                    {!isReadOnly && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => handleRemoveMindControlPrompt(controllerId, idx)}
                                                                            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ff4444', fontSize: '0.7rem', padding: 0, lineHeight: 1 }}
                                                                            title="Remove command"
                                                                        >
                                                                            ×
                                                                        </button>
                                                                    )}
                                                                </div>
                                                            ))}
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                            {Object.keys(mindControlPrompts).length === 0 && (
                                                <div style={{ fontSize: '0.6rem', opacity: 0.4, fontStyle: 'italic' }}>No initial mind control prompts configured.</div>
                                            )}
                                        </div>

                                        {!isReadOnly && (
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                                <EntitySelect
                                                    label="Controller Character"
                                                    items={otherCharacters}
                                                    selectedId={selectedControllerForMindControl || null}
                                                    onSelect={setSelectedControllerForMindControl}
                                                    searchQuery={mindControlControllerSearch}
                                                    onSearchChange={setMindControlControllerSearch}
                                                    disabled={isUploading || isReadOnly || otherCharacters.length === 0}
                                                />
                                                <div style={{ display: 'flex', gap: '4px' }}>
                                                    <input
                                                        type="text"
                                                        value={newMindControlCommandInput}
                                                        readOnly={isReadOnly}
                                                        onChange={e => setNewMindControlCommandInput(e.target.value)}
                                                        onKeyDown={e => { if (e.key === 'Enter') handleAddMindControlPrompt(); }}
                                                        className="editor-input"
                                                        placeholder="Enter mind control command..."
                                                        style={{ flex: 1, fontSize: '0.7rem', padding: '4px 6px' }}
                                                        disabled={isUploading || isReadOnly || !selectedControllerForMindControl}
                                                    />
                                                    <button
                                                        type="button"
                                                        onClick={handleAddMindControlPrompt}
                                                        className="toolbar-button"
                                                        title="Add Command"
                                                        style={{ fontSize: '0.7rem', padding: '2px 8px' }}
                                                        disabled={isUploading || isReadOnly || !selectedControllerForMindControl || !newMindControlCommandInput.trim()}
                                                    >
                                                        +
                                                    </button>
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    <div className="editor-section" style={{ margin: 0 }}>
                                        <span className="editor-section-title">Initial Character Suppressions</span>
                                        <div style={{ fontSize: '0.55rem', opacity: 0.5, marginBottom: '10px' }}>
                                            Starting amnesia / suppression probabilities (0 = none, 1 = full suppression) applied when the character is first introduced.
                                        </div>
                                        <div className="editor-stats-grid">
                                            {SUPPRESSION_TYPES.map(({ key, label, description: desc }) => (
                                                <div key={key}>
                                                    <label className="editor-label editor-label-small">{label}</label>
                                                    <input
                                                        type="number"
                                                        step="0.05"
                                                        min="0"
                                                        max="1"
                                                        value={characterSuppressionsStr[key]}
                                                        readOnly={isReadOnly}
                                                        onChange={(e) => handleSuppressionChange(key, e.target.value)}
                                                        className="editor-input editor-stat-input"
                                                        disabled={isUploading || isReadOnly}
                                                    />
                                                    <div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px' }}>{desc}</div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            )}

                            {activeTab === 'behaviour' && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                        <button type="button" className="editor-button editor-button-cancel" onClick={() => setShowDialoguePromptEditor(true)} disabled={isUploading || isReadOnly} style={{ flex: 1 }}>Dialogue ({dialoguePrompts.length})</button>
                                        <button type="button" className="editor-button editor-button-cancel" onClick={() => setShowKnowledgePromptEditor(true)} disabled={isUploading || isReadOnly} style={{ flex: 1 }}>Knowledge ({knowledgePrompts.length})</button>
                                    </div>
                                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                        <button type="button" className="editor-button editor-button-cancel" onClick={() => setShowClothingEditor(true)} disabled={isUploading || isReadOnly} style={{ flex: 1 }}>Clothing ({clothings.length})</button>
                                        <button type="button" className="editor-button editor-button-cancel" onClick={() => setShowTextInjectionEditor(true)} disabled={isUploading || isReadOnly} style={{ flex: 1 }}>Text Injection ({textCharacterInjections.length})</button>
                                    </div>
                                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                        <button type="button" className="editor-button editor-button-cancel" onClick={() => setShowMemoryManager(true)} disabled={isUploading || isReadOnly} style={{ flex: 1 }}>Memory ({memoryCount})</button>
                                    </div>

                                    <div className="editor-section" style={{ margin: 0 }}>
                                        <div className="editor-section-title">Memory Prompts ({Object.keys(memoryPrompts).length})</div>
                                        <div style={{ fontSize: '0.55rem', opacity: 0.5, marginBottom: '6px' }}>Expression to memory template mapping. If the expression is not found, falls back to neutral, then system default.</div>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', maxHeight: '150px', overflowY: 'auto', marginBottom: !isReadOnly ? '6px' : 0 }}>
                                            {Object.entries(memoryPrompts).map(([expression, template]) => (
                                                <div key={expression} style={{ display: 'flex', gap: '4px', alignItems: 'center', background: 'rgba(255,255,255,0.03)', padding: '4px 6px', borderRadius: '4px' }}>
                                                    <span style={{ fontWeight: 'bold', fontSize: '0.65rem', color: 'var(--accent)', minWidth: '80px', textTransform: 'capitalize' }}>{expression}</span>
                                                    <span style={{ flex: 1, fontSize: '0.65rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, opacity: 0.8 }}>{template}</span>
                                                    {!isReadOnly && <button type="button" onClick={() => handleRemoveMemoryPrompt(expression)} className="toolbar-button" title="Remove" style={{ width: '18px', height: '18px', fontSize: '0.6rem', color: '#ff4444', padding: 0 }}>×</button>}
                                                </div>
                                            ))}
                                            {Object.keys(memoryPrompts).length === 0 && (
                                                <div style={{ fontSize: '0.6rem', opacity: 0.4, fontStyle: 'italic', padding: '4px 0' }}>No memory prompts.{!isReadOnly && ' Add below.'}</div>
                                            )}
                                        </div>
                                        {!isReadOnly && (
                                            <div style={{ display: 'flex', gap: '4px', flexDirection: 'column' }}>
                                                <div style={{ display: 'flex', gap: '4px' }}>
                                                    <SelectDropdown
                                                        value={availableEmotions.length === 0 ? '' : newMemoryPromptExpression}
                                                        onChange={setNewMemoryPromptExpression}
                                                        options={availableEmotionOptions}
                                                        emptyMessage="All emotions assigned"
                                                        disabled={isUploading || isReadOnly || availableEmotions.length === 0}
                                                        style={{ flex: 1, fontSize: '0.7rem', padding: '4px 6px' }}
                                                    />
                                                </div>
                                                <div style={{ display: 'flex', gap: '4px' }}>
                                                    <input type="text" value={newMemoryPromptTemplate} readOnly={isReadOnly} onChange={e => setNewMemoryPromptTemplate(e.target.value)} className="editor-input" placeholder="Memory template string..." style={{ flex: 1, fontSize: '0.7rem', padding: '4px 6px' }} disabled={isUploading || isReadOnly} />
                                                    <button type="button" onClick={handleAddMemoryPrompt} className="toolbar-button" title="Add" style={{ fontSize: '0.7rem', padding: '2px 8px' }} disabled={isUploading || isReadOnly || availableEmotions.length === 0}>+</button>
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    <div className="editor-section" style={{ margin: 0 }}>
                                        <span className="editor-section-title">Memory Search Spaces</span>
                                        <div style={{ fontSize: '0.55rem', opacity: 0.5, marginBottom: '6px' }}>
                                            Which entities' memories to recall when the character searches their memory.
                                        </div>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                            {([
                                                'self',
                                                'listener',
                                                'co-located protagonists',
                                                'non-co-located protagonists',
                                                'co-located non-protagonists',
                                                'non-co-located non-protagonists'
                                            ] as memorySearchSpace[]).map(space => (
                                                <label key={space} className="editor-checkbox-label">
                                                    <input
                                                        type="checkbox"
                                                        checked={memorySearchSpaces.includes(space)}
                                                        onChange={(e) => {
                                                            if (e.target.checked) {
                                                                setMemorySearchSpaces(prev => [...prev, space]);
                                                            } else {
                                                                setMemorySearchSpaces(prev => prev.filter(s => s !== space));
                                                            }
                                                        }}
                                                        className="editor-checkbox-input"
                                                        disabled={isUploading || isReadOnly}
                                                    />
                                                    <span style={{ textTransform: 'capitalize' }}>{space}</span>
                                                </label>
                                            ))}
                                        </div>
                                    </div>

                                    <div className="editor-section" style={{ margin: 0 }}>
                                        <span className="editor-section-title">Prompt Decay</span>
                                        <div style={{ fontSize: '0.6rem', opacity: 0.5, marginBottom: '12px' }}>
                                            Prompts are automatically removed from context after the character has sent this many messages.{!isReadOnly && ' Set to 0 to disable immediately, or leave high to keep them active longer.'}
                                        </div>
                                        <div className="editor-stats-grid">
                                            <div>
                                                <label className="editor-label editor-label-small">Think Prompt</label>
                                                <input type="number" step="1" min="0" value={numberOfMessagesToDisableThinkPromptStr} readOnly={isReadOnly} onChange={(e) => setNumberOfMessagesToDisableThinkPromptStr(e.target.value)} className="editor-input editor-stat-input" disabled={isUploading || isReadOnly} />
                                            </div>
                                            <div>
                                                <label className="editor-label editor-label-small">Meta-Think Instructions</label>
                                                <input type="number" step="1" min="0" value={numberOfMessagesToDisableMetaThinkInstructionsStr} readOnly={isReadOnly} onChange={(e) => setNumberOfMessagesToDisableMetaThinkInstructionsStr(e.target.value)} className="editor-input editor-stat-input" disabled={isUploading || isReadOnly} />
                                            </div>
                                            <div>
                                                <label className="editor-label editor-label-small">Dialogue Prompt</label>
                                                <input type="number" step="1" min="0" value={numberOfMessagesToDisableDialoguePromptStr} readOnly={isReadOnly} onChange={(e) => setNumberOfMessagesToDisableDialoguePromptStr(e.target.value)} className="editor-input editor-stat-input" disabled={isUploading || isReadOnly} />
                                            </div>
                                            <div>
                                                <label className="editor-label editor-label-small">Starter Prompt</label>
                                                <input type="number" step="1" min="0" value={numberOfMessagesToDisableStarterPromptStr} readOnly={isReadOnly} onChange={(e) => setNumberOfMessagesToDisableStarterPromptStr(e.target.value)} className="editor-input editor-stat-input" disabled={isUploading || isReadOnly} />
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}

                            {activeTab === 'stats' && (
                                <>
                                    <div className="editor-section">
                                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                            <button type="button" className="editor-button editor-button-cancel" onClick={handleAutoDetectStats} disabled={isUploading || isReadOnly} title="Re-run auto-detection on name + description + system prompt" style={{ flex: 1, fontSize: '0.75rem', padding: '8px 12px', minHeight: '36px' }}>🔍 Auto-Detect Stats from Prompts</button>
                                            <button type="button" className="editor-button editor-button-cancel" onClick={handleResetStatsToDefaults} disabled={isUploading || isReadOnly} title="Reset all stats to their default values" style={{ flex: 1, fontSize: '0.75rem', padding: '8px 12px', minHeight: '36px' }}>↩️ Reset Stats to Defaults</button>
                                        </div>
                                    </div>

                                    <div className="editor-section">
                                        <span className="editor-section-title">Turn Order & Output</span>
                                        <div className="editor-stats-grid">
                                            <div>
                                                <label className="editor-label editor-label-small">Initiative Weight</label>
                                                <input type="number" step="0.1" value={characterStatisticsStr.initiativeWeight} readOnly={isReadOnly} onChange={(e) => handleStatisticChange('initiativeWeight', e.target.value)} className="editor-input editor-stat-input" disabled={isUploading || isReadOnly} />
                                                <div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px' }}>Controls the character's initiative when determining turn order. Range: 0 - ∞.</div>
                                            </div>
                                            <div>
                                                <label className="editor-label editor-label-small">Chat Probability</label>
                                                <input type="number" step="0.05" value={characterStatisticsStr.chatProbability} readOnly={isReadOnly} onChange={(e) => handleStatisticChange('chatProbability', e.target.value)} className="editor-input editor-stat-input" disabled={isUploading || isReadOnly} />
                                                <div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px' }}>Controls the probability of the character initiating a chat message when selected. Range: 0 - 1.</div>
                                            </div>
                                            <div>
                                                <label className="editor-label editor-label-small">Thinking Level</label>
                                                <input type="number" step="1" min="0" max={5} value={characterStatisticsStr.thinkingLevel} readOnly={isReadOnly} onChange={(e) => handleStatisticChange('thinkingLevel', e.target.value)} className="editor-input editor-stat-input" disabled={isUploading || isReadOnly} />
                                                <div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px' }}>Reasoning effort of the language model. 0 = off, 1 = low, 2 = medium, 3 = high, 4 = extra high, 5 = max. Higher costs more and replies later.</div>
                                            </div>
                                            <div>
                                                <label className="editor-label editor-label-small">Maximum Chat Stamina</label>
                                                <input type="number" step="1" min="0" value={characterStatisticsStr.maximumChatStamina} readOnly={isReadOnly} onChange={(e) => handleStatisticChange('maximumChatStamina', e.target.value)} className="editor-input editor-stat-input" disabled={isUploading || isReadOnly} />
                                                <div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px' }}>Controls the number of maximum paragraphs that the character could produce. Range: 0 - ∞.</div>
                                            </div>
                                            <div>
                                                <label className="editor-label editor-label-small">Chat Stamina Regen</label>
                                                <input type="number" step="0.01" min="0" value={characterStatisticsStr.chatStaminaRegenerationRate} readOnly={isReadOnly} onChange={(e) => handleStatisticChange('chatStaminaRegenerationRate', e.target.value)} className="editor-input editor-stat-input" disabled={isUploading || isReadOnly} />
                                                <div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px' }}>Stamina regenerated per second. Default is 0.3.</div>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="editor-section">
                                        <span className="editor-section-title">Responsiveness</span>
                                        <div className="editor-stats-grid">
                                            <div>
                                                <label className="editor-label editor-label-small">Name Sensitivity</label>
                                                <input type="number" step="0.5" min="0" value={characterStatisticsStr.nameSensitivity} readOnly={isReadOnly} onChange={(e) => handleStatisticChange('nameSensitivity', e.target.value)} className="editor-input editor-stat-input" disabled={isUploading || isReadOnly} />
                                                <div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px' }}>Controls how likely the character is to be the first one to respond to the latest message. Multiplied by mention count. 0 = off.</div>
                                            </div>
                                            <div>
                                                <label className="editor-label editor-label-small">Chat Impatience</label>
                                                <input type="number" step="0.1" min="0" value={characterStatisticsStr.chatImpatienceSensitivity} readOnly={isReadOnly} onChange={(e) => handleStatisticChange('chatImpatienceSensitivity', e.target.value)} className="editor-input editor-stat-input" disabled={isUploading || isReadOnly} />
                                                <div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px' }}>Controls how impatient the character is after waiting to speak for too long. Higher = speaks sooner after being quiet. 0 = off.</div>
                                            </div>
                                            <div>
                                                <label className="editor-label editor-label-small">Visual Sensitivity</label>
                                                <input type="number" step="0.1" min="0" value={characterStatisticsStr.visualSensitivity} readOnly={isReadOnly} onChange={(e) => handleStatisticChange('visualSensitivity', e.target.value)} className="editor-input editor-stat-input" disabled={isUploading || isReadOnly} />
                                                <div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px' }}>Controls how sensitive the character is to real-time visual cues (head movement, gaze, eye closure, stretches, presented items). 0 = off. Range: 0 - ∞.</div>
                                            </div>
                                            <div>
                                                <label className="editor-label editor-label-small">Audio Sensitivity</label>
                                                <input type="number" step="0.1" min="0" value={characterStatisticsStr.audioSensitivity} readOnly={isReadOnly} onChange={(e) => handleStatisticChange('audioSensitivity', e.target.value)} className="editor-input editor-stat-input" disabled={isUploading || isReadOnly} />
                                                <div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px' }}>Controls how sensitive the character is to real-time non-verbal acoustic cues (sighs, laughs, gasps, yawns, snores). 0 = off. Range: 0 - ∞.</div>
                                            </div>
                                            <div>
                                                <label className="editor-label editor-label-small">Skip Probability</label>
                                                <input type="number" step="0.05" min="0" max="1" value={characterStatisticsStr.skipProbability} readOnly={isReadOnly} onChange={(e) => handleStatisticChange('skipProbability', e.target.value)} className="editor-input editor-stat-input" disabled={isUploading || isReadOnly} />
                                                <div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px' }}>Probability of skipping an action. Range: 0 - 1.</div>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="editor-section">
                                        <span className="editor-section-title">Awareness & Actions</span>
                                        <div className="editor-stats-grid">
                                            <div>
                                                <label className="editor-label editor-label-small">Memory Retention</label>
                                                <input type="number" step="0.1" min="0" value={characterStatisticsStr.memoryRetentionWeight} readOnly={isReadOnly} onChange={(e) => handleStatisticChange('memoryRetentionWeight', e.target.value)} className="editor-input editor-stat-input" disabled={isUploading || isReadOnly} />
                                                <div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px' }}>Controls how much of the character's memory is retained. Range: 0 - 1.</div>
                                            </div>
                                            <div>
                                                <label className="editor-label editor-label-small">Context Sensitivity</label>
                                                <input type="number" step="0.1" min="0" value={characterStatisticsStr.contextSensitivity} readOnly={isReadOnly} onChange={(e) => handleStatisticChange('contextSensitivity', e.target.value)} className="editor-input editor-stat-input" disabled={isUploading || isReadOnly} />
                                                <div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px' }}>Controls how sensitive the character is to contextual cues. Range: 0 - 1.</div>
                                            </div>
                                            <div>
                                                <label className="editor-label editor-label-small">Maximum Action Stamina</label>
                                                <input type="number" step="1" min="0" value={characterStatisticsStr.maximumActionStamina} readOnly={isReadOnly} onChange={(e) => handleStatisticChange('maximumActionStamina', e.target.value)} className="editor-input editor-stat-input" disabled={isUploading || isReadOnly} />
                                                <div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px' }}>Controls how many silent actions, movement, or non-chat interactions the character can perform before needing to rest. Range: 0 - ∞.</div>
                                            </div>
                                            <div>
                                                <label className="editor-label editor-label-small">Action Stamina Regen</label>
                                                <input type="number" step="0.01" min="0" value={characterStatisticsStr.actionStaminaRegenerationRate} readOnly={isReadOnly} onChange={(e) => handleStatisticChange('actionStaminaRegenerationRate', e.target.value)} className="editor-input editor-stat-input" disabled={isUploading || isReadOnly} />
                                                <div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px' }}>Stamina regenerated per second. Default is 0.03.</div>
                                            </div>
                                        </div>
                                    </div>
                                </>
                            )}

                            {activeTab === 'tools' && (
                                <div className="editor-section">
                                    <span className="editor-section-title">Character Tools</span>
                                    <div style={{ fontSize: '0.65rem', opacity: 0.6, marginBottom: '8px' }}>
                                        Enable runtime tool use during generation for this character. Can be overridden by profile settings.
                                    </div>
                                    {!isReadOnly && (
                                        <div style={{ display: 'flex', gap: '8px', marginBottom: '16px' }}>
                                            <button type="button" className="editor-bulk-action-button" onClick={handleSelectAllTools} disabled={isUploading}>
                                                <span style={{ fontSize: '0.9rem' }}>✓</span> Select All
                                            </button>
                                            <button type="button" className="editor-bulk-action-button" onClick={handleAutoDetectTools} disabled={isUploading} title="Scan character name, description, and system prompt for tool keywords">
                                                <span style={{ fontSize: '0.9rem' }}>🔍</span> Auto-Detect
                                            </button>
                                            <button type="button" className="editor-bulk-action-button" onClick={handleDeselectAllTools} disabled={isUploading}>
                                                <span style={{ fontSize: '0.9rem' }}>✗</span> Deselect All
                                            </button>
                                        </div>
                                    )}
                                    <input type="text" value={toolSearchQuery} readOnly={isReadOnly} onChange={e => setToolSearchQuery(e.target.value)} className="editor-input" placeholder="Search tools..." style={{ marginBottom: '12px', fontSize: '0.75rem', padding: '6px 10px' }} disabled={isUploading || isReadOnly} />
                                    {filteredToolNames.length === 0 && (
                                        <div style={{ fontSize: '0.7rem', opacity: 0.5, fontStyle: 'italic', padding: '8px 0' }}>No tools match "{toolSearchQuery}".</div>
                                    )}
                                    {filteredToolNames.map(toolName => (
                                        <div key={toolName} style={{ marginBottom: '8px' }}>
                                            <label className="editor-checkbox-label">
                                                <input type="checkbox" checked={tools[toolName]} onChange={() => handleToolToggle(toolName)} className="editor-checkbox-input" disabled={isUploading || isReadOnly} />
                                                <span>{toolLabels[toolName] ?? toolName}</span>
                                            </label>
                                            <div style={{ fontSize: '0.65rem', opacity: 0.6, marginTop: '4px', marginLeft: '26px' }}>
                                                {characterToolDescriptions[toolName] ?? 'Allow this character to use this tool.'}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}

                            {activeTab === 'languageModel' && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                    <div className="editor-section">
                                        <EntitySelect
                                            label="Text Generation Token Sampler"
                                            description="Controls the psychological profile, vocabulary choice, and text generation logic."
                                            items={allTokenSamplers}
                                            selectedId={selectedLanguageModelTokenSamplerId || null}
                                            onSelect={setSelectedLanguageModelTokenSamplerId}
                                            searchQuery={languageModelTokenSamplerSearch}
                                            onSearchChange={setLanguageModelTokenSamplerSearch}
                                            disabled={isLoadingTokenSamplers || isUploading || isReadOnly}
                                        />
                                    </div>

                                    <div className="editor-section">
                                        <EntitySelect
                                            label="Voice Generation Token Sampler"
                                            description="Controls the vocal cords, prosody, pitch, and acoustic expressiveness of the character's voice."
                                            items={allTokenSamplers}
                                            selectedId={selectedTextToSpeechModelTokenSamplerId || null}
                                            onSelect={setSelectedTextToSpeechModelTokenSamplerId}
                                            searchQuery={textToSpeechModelTokenSamplerSearch}
                                            onSearchChange={setTextToSpeechModelTokenSamplerSearch}
                                            disabled={isLoadingTokenSamplers || isUploading || isReadOnly}
                                        />
                                    </div>

                                    <div className="editor-section">
                                        <label className="editor-checkbox-label" style={{ marginBottom: '8px' }}>
                                            <input type="checkbox" checked={useEmbeddingModelForDialoguePrompts} onChange={(e) => setUseEmbeddingModelForDialoguePrompts(e.target.checked)} className="editor-checkbox-input" disabled={isUploading || isReadOnly} />
                                            <span>Use Embeddings for Dialogue Prompts</span>
                                        </label>
                                        <EntitySelect
                                            label="Dialogue Retrieval Configuration"
                                            description="Controls semantic search parameters (Top-K, Threshold, Token Budget) for dialogue prompts."
                                            items={allRetrievalConfigurations}
                                            selectedId={selectedDialogueRetrievalConfigurationId || null}
                                            onSelect={setSelectedDialogueRetrievalConfigurationId}
                                            searchQuery={dialogueRetrievalSearch}
                                            onSearchChange={setDialogueRetrievalSearch}
                                            disabled={isUploading || isReadOnly}
                                            allowNone
                                        />
                                    </div>

                                    <div className="editor-section">
                                        <label className="editor-checkbox-label" style={{ marginBottom: '8px' }}>
                                            <input type="checkbox" checked={useEmbeddingModelForStarterPrompts} onChange={(e) => setUseEmbeddingModelForStarterPrompts(e.target.checked)} className="editor-checkbox-input" disabled={isUploading || isReadOnly} />
                                            <span>Use Embeddings for Starter Prompts</span>
                                        </label>
                                        <EntitySelect
                                            label="Starter Prompt Retrieval Configuration"
                                            description="Controls semantic search parameters for starter prompts."
                                            items={allRetrievalConfigurations}
                                            selectedId={selectedStarterPromptRetrievalConfigurationId || null}
                                            onSelect={setSelectedStarterPromptRetrievalConfigurationId}
                                            searchQuery={starterPromptRetrievalSearch}
                                            onSearchChange={setStarterPromptRetrievalSearch}
                                            disabled={isUploading || isReadOnly}
                                            allowNone
                                        />
                                    </div>

                                    <div className="editor-section">
                                        <label className="editor-checkbox-label" style={{ marginBottom: '8px' }}>
                                            <input type="checkbox" checked={useEmbeddingModelForKnowledgePrompts} onChange={(e) => setUseEmbeddingModelForKnowledgePrompts(e.target.checked)} className="editor-checkbox-input" disabled={isUploading || isReadOnly} />
                                            <span>Use Embeddings for Knowledge Prompts</span>
                                        </label>
                                        <EntitySelect
                                            label="Knowledge Retrieval Configuration"
                                            description="Controls semantic search parameters for knowledge prompts."
                                            items={allRetrievalConfigurations}
                                            selectedId={selectedKnowledgeRetrievalConfigurationId || null}
                                            onSelect={setSelectedKnowledgeRetrievalConfigurationId}
                                            searchQuery={knowledgeRetrievalSearch}
                                            onSearchChange={setKnowledgeRetrievalSearch}
                                            disabled={isUploading || isReadOnly}
                                            allowNone
                                        />
                                    </div>

                                    <div className="editor-section">
                                        <label className="editor-checkbox-label" style={{ marginBottom: '8px' }}>
                                            <input type="checkbox" checked={useEmbeddingModelForMemories} onChange={(e) => setUseEmbeddingModelForMemories(e.target.checked)} className="editor-checkbox-input" disabled={isUploading || isReadOnly} />
                                            <span>Use Embeddings for Memories</span>
                                        </label>
                                        <EntitySelect
                                            label="Memory Retrieval Configuration"
                                            description="Controls semantic search parameters for memories."
                                            items={allRetrievalConfigurations}
                                            selectedId={selectedMemoryRetrievalConfigurationId || null}
                                            onSelect={setSelectedMemoryRetrievalConfigurationId}
                                            searchQuery={memoryRetrievalSearch}
                                            onSearchChange={setMemoryRetrievalSearch}
                                            disabled={isUploading || isReadOnly}
                                            allowNone
                                        />
                                    </div>

                                    <div className="editor-section">
                                        <EntitySelectList
                                            label="Character Stop Patterns"
                                            description="Specific stop sequences for this character, overrides or augments token sampler defaults."
                                            items={stopPatternItems}
                                            selectedIds={selectedStopPatternIds}
                                            onToggle={handleStopPatternToggle}
                                            searchQuery={stopPatternSearch}
                                            onSearchChange={setStopPatternSearch}
                                            disabled={isUploading || isReadOnly}
                                        />
                                    </div>
                                </div>
                            )}
                        </div>
                    </FileDropArea>
                </div>
            </div>

            {showToolPermissionModal && detectedToolsForModal && (
                <ToolPermissionModal
                    characterName={name || 'This Character'}
                    detectedTools={detectedToolsForModal}
                    onClose={() => setShowToolPermissionModal(false)}
                    onConfirm={(grantedTools) => {
                        setTools(prev => ({
                            ...prev,
                            ...grantedTools,
                        }));
                        setShowToolPermissionModal(false);
                    }}
                />
            )}

            {showImageEditor && (
                <CharacterImageEditorModal
                    onClose={() => setShowImageEditor(false)}
                    characterId={effectiveCharacterId}
                    images={emotionImages}
                    onSave={(updatedImages) => {
                        setEmotionImages(updatedImages);
                        const neutral = updatedImages.neutral;
                        if (neutral) {
                            setImagePreview(getCharacterImageUrl(effectiveCharacterId, neutral));
                            setImageFile(null);
                        } else if (!imageFile) {
                            setImagePreview(null);
                        }
                    }}
                    isReadOnly={isReadOnly}
                />
            )}

            {showVoiceEditor && (
                <CharacterVoiceEditorModal
                    onClose={() => setShowVoiceEditor(false)}
                    characterId={effectiveCharacterId}
                    voices={voices}
                    onSave={(updatedVoices, newTranscriptions) => {
                        setVoices(updatedVoices);
                        if (newTranscriptions.length > 0) {
                            setPendingVoiceTranscriptions(prev => {
                                const byId = new Map(prev.map(item => [item.voiceId, item]));
                                for (const item of newTranscriptions) {
                                    byId.set(item.voiceId, item);
                                }
                                return Array.from(byId.values());
                            });
                        }
                    }}
                    isReadOnly={isReadOnly}
                />
            )}

            {showClothingEditor && (
                <CharacterClothingEditorModal
                    onClose={() => setShowClothingEditor(false)}
                    clothings={clothings}
                    onSaveClothings={setClothings}
                    isReadOnly={isReadOnly}
                />
            )}

            {showDialoguePromptEditor && (
                <CharacterDialoguePromptEditorModal
                    onClose={() => setShowDialoguePromptEditor(false)}
                    dialoguePrompts={dialoguePrompts}
                    onSaveDialoguePrompts={setDialoguePrompts}
                    isReadOnly={isReadOnly}
                />
            )}

            {showKnowledgePromptEditor && (
                <CharacterKnowledgePromptEditorModal
                    onClose={() => setShowKnowledgePromptEditor(false)}
                    knowledgePrompts={knowledgePrompts}
                    onSaveKnowledgePrompts={setKnowledgePrompts}
                    isReadOnly={isReadOnly}
                />
            )}

            {showStarterPromptEditor && (
                <CharacterStarterPromptEditorModal
                    onClose={() => setShowStarterPromptEditor(false)}
                    starterPrompts={starterPrompts}
                    onSaveStarterPrompts={setStarterPrompts}
                    isReadOnly={isReadOnly}
                />
            )}

            {showTextInjectionEditor && (
                <CharacterTextCharacterInjectionEditorModal
                    onClose={() => setShowTextInjectionEditor(false)}
                    injections={textCharacterInjections}
                    onSaveInjections={setTextCharacterInjections}
                    isReadOnly={isReadOnly}
                />
            )}

            {showMemoryManager && selectedItem && (
                <CharacterMemoryEditorModal
                    onClose={() => setShowMemoryManager(false)}
                    character={selectedItem || null}
                    onSaveMemories={setMemories}
                    allCharacters={allCharacters}
                    allLocations={allLocations}
                    allRawInteractionDataShells={allRawInteractionDataShells}
                    localProtagonistId={localProtagonistId}
                    isReadOnly={isReadOnly}
                />
            )}
        </>
    );
}