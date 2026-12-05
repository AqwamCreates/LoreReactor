// src/frontend_src/hooks/useSessionEffects.ts
import { useEffect, useRef } from 'react';
import type {
    ModelUsageData,
    LanguageModelStrategy,
    TextToSpeechModelStrategy,
    SpeechToTextModelStrategy,
    ImageGenerationModelStrategy,
    VideoGenerationModelStrategy,
    DecisionModelStrategy,
    Character,
    LanguageModel,
    TextToSpeechModel,
    SpeechToTextModel,
    ImageGenerationModel,
    VideoGenerationModel,
    DecisionModel,
} from '../types';
import { loadRawCharacter, saveRawSessionData } from '../storages/serverStorage';
import { getTextToSpeechModelEngine } from '../services/TextToSpeechModelEngine';
import { getSpeechToTextModelEngine } from '../services/SpeechToTextModelEngine';
import { getLanguageModelStrategyEngine, initializeLanguageModelStrategyEngine } from '../services/LanguageModelStrategyEngine';
import { getTextToSpeechModelStrategyEngine, initializeTextToSpeechModelStrategyEngine } from '../services/TextToSpeechModelStrategyEngine';
import { getSpeechToTextModelStrategyEngine, initializeSpeechToTextModelStrategyEngine } from '../services/SpeechToTextModelStrategyEngine';
import { getImageGenerationModelStrategyEngine, initializeImageGenerationModelStrategyEngine } from '../services/ImageGenerationModelStrategyEngine';
import { getVideoGenerationModelStrategyEngine, initializeVideoGenerationModelStrategyEngine } from '../services/VideoGenerationModelStrategyEngine';
import { getDecisionModelStrategyEngine, initializeDecisionModelStrategyEngine } from '../services/DecisionModelStrategyEngine';
import { useChatStore } from './useChatStore';
import { localURL } from '../../configurations';
import { isServerAvailable } from '../utilities/serverAvailability';

interface UseSessionEffectsOptions {
    interactionDataId: string | null | undefined;
    isMultiplayerClient: boolean;

    selectedLanguageModelId: string | null;
    setSelectedLanguageModelId: (id: string | null) => void;
    selectedLanguageModelStrategyId: string | null;
    allLanguageModelStrategies: LanguageModelStrategy[];
    setActiveLanguageModelStrategy: (strategy: LanguageModelStrategy | null) => void;
    allLanguageModels: LanguageModel[];
    runningLanguageModels: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>;
    setSelectedGlobalModel: (model: LanguageModel | null) => void;
    activeLanguageModelStrategy: LanguageModelStrategy | null;
    loadLocalModelForLanguageModelStrategyEngine: (languageModelId: string) => Promise<number | null>;

    selectedTextToSpeechModelId?: string | null;
    setSelectedTextToSpeechModelId?: (id: string | null) => void;
    selectedTextToSpeechModelStrategyId?: string | null;
    allTextToSpeechModelStrategies?: TextToSpeechModelStrategy[];
    setActiveTextToSpeechModelStrategy?: (strategy: TextToSpeechModelStrategy | null) => void;
    allTextToSpeechModels?: TextToSpeechModel[];
    runningTextToSpeechModels?: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number; status?: string }>;
    setSelectedGlobalTextToSpeechModel?: (model: TextToSpeechModel | null) => void;
    activeTextToSpeechModelStrategy?: TextToSpeechModelStrategy | null;
    loadLocalModelForTextToSpeechModelStrategyEngine?: (textToSpeechModelId: string) => Promise<number | null>;

    selectedSpeechToTextModelId?: string | null;
    setSelectedSpeechToTextModelId?: (id: string | null) => void;
    selectedSpeechToTextModelStrategyId?: string | null;
    allSpeechToTextModelStrategies?: SpeechToTextModelStrategy[];
    setActiveSpeechToTextModelStrategy?: (strategy: SpeechToTextModelStrategy | null) => void;
    allSpeechToTextModels?: SpeechToTextModel[];
    runningSpeechToTextModels?: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number; status?: string }>;
    setSelectedGlobalSpeechToTextModel?: (model: SpeechToTextModel | null) => void;
    activeSpeechToTextModelStrategy?: SpeechToTextModelStrategy | null;
    loadLocalModelForSpeechToTextModelStrategyEngine?: (speechToTextModelId: string) => Promise<number | null>;

    selectedImageGenerationModelId?: string | null;
    setSelectedImageGenerationModelId?: (id: string | null) => void;
    selectedImageGenerationModelStrategyId?: string | null;
    allImageGenerationModelStrategies?: ImageGenerationModelStrategy[];
    setActiveImageGenerationModelStrategy?: (strategy: ImageGenerationModelStrategy | null) => void;
    allImageGenerationModels?: ImageGenerationModel[];
    runningImageGenerationModels?: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>;
    setSelectedGlobalImageGenerationModel?: (model: ImageGenerationModel | null) => void;
    activeImageGenerationModelStrategy?: ImageGenerationModelStrategy | null;
    loadLocalModelForImageGenerationModelStrategyEngine?: (imageGenerationModelId: string) => Promise<number | null>;

    selectedVideoGenerationModelId?: string | null;
    setSelectedVideoGenerationModelId?: (id: string | null) => void;
    selectedVideoGenerationModelStrategyId?: string | null;
    allVideoGenerationModelStrategies?: VideoGenerationModelStrategy[];
    setActiveVideoGenerationModelStrategy?: (strategy: VideoGenerationModelStrategy | null) => void;
    allVideoGenerationModels?: VideoGenerationModel[];
    runningVideoGenerationModels?: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number }>;
    setSelectedGlobalVideoGenerationModel?: (model: VideoGenerationModel | null) => void;
    activeVideoGenerationModelStrategy?: VideoGenerationModelStrategy | null;
    loadLocalModelForVideoGenerationModelStrategyEngine?: (videoGenerationModelId: string) => Promise<number | null>;

    selectedDecisionModelId?: string | null;
    setSelectedDecisionModelId?: (id: string | null) => void;
    selectedDecisionModelStrategyId?: string | null;
    allDecisionModelStrategies?: DecisionModelStrategy[];
    setActiveDecisionModelStrategy?: (strategy: DecisionModelStrategy | null) => void;
    allDecisionModels?: DecisionModel[];
    runningDecisionModels?: Record<string, { isRunning: boolean; isIdle?: boolean; port?: number; status?: string }>;
    setSelectedGlobalDecisionModel?: (model: DecisionModel | null) => void;
    activeDecisionModelStrategy?: DecisionModelStrategy | null;
    loadLocalModelForDecisionModelStrategyEngine?: (decisionModelId: string) => Promise<number | null>;

    selectedCharacterId: string | null;
    selectedProfileId: string | null | undefined;
    allCharacters: Character[];
    setSelectedCharacter: (char: Character | null) => void;
    modelUsageData: ModelUsageData | null;
}

/**
 * Reconciles running server models for a specific route against the set of allowed model IDs.
 * - If a running model on the server IS in `allowedIds` (e.g. on page refresh with same model/strategy), it stays warm in VRAM.
 * - If a running model on the server is NOT in `allowedIds` (e.g. after switching models, switching strategies, or deactivating), it is unloaded.
 */
async function reconcileCategoryServerModels(
    routePrefix: string,
    storeRunningKey: string,
    allowedIds: Set<string>,
): Promise<void> {
    if (!(await isServerAvailable())) return;
    try {
        const res = await fetch(`${localURL}/${routePrefix}/status`);
        if (!res.ok) return;
        const data = await res.json();
        const activeModels: Array<{ id: string; port?: number; status?: string; backend?: string }> = data.activeModels || [];

        const unloadedIds = new Set<string>();
        for (const instance of activeModels) {
            if (!allowedIds.has(instance.id)) {
                try {
                    const unloadRes = await fetch(`${localURL}/${routePrefix}/unload`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ id: instance.id }),
                    });
                    if (unloadRes.ok) {
                        unloadedIds.add(instance.id);
                    }
                } catch (e) {
                    console.warn(`[VRAM Reconciler] Failed to unload ${routePrefix} model ${instance.id}:`, e);
                }
            }
        }

        if (unloadedIds.size > 0) {
            useChatStore.setState((prev: any) => {
                const currentMap = { ...(prev[storeRunningKey] ?? {}) };
                for (const id of unloadedIds) {
                    delete currentMap[id];
                }
                return { [storeRunningKey]: currentMap };
            });
        }
    } catch (e) {
        console.warn(`[VRAM Reconciler] Status check failed for ${routePrefix}:`, e);
    }
}

export function useSessionEffects(options: UseSessionEffectsOptions) {
    const {
        interactionDataId,
        isMultiplayerClient,

        selectedLanguageModelId,
        setSelectedLanguageModelId,
        selectedLanguageModelStrategyId,
        allLanguageModelStrategies,
        setActiveLanguageModelStrategy,
        allLanguageModels,
        runningLanguageModels,
        setSelectedGlobalModel,
        activeLanguageModelStrategy,
        loadLocalModelForLanguageModelStrategyEngine,

        selectedTextToSpeechModelId = null,
        setSelectedTextToSpeechModelId,
        selectedTextToSpeechModelStrategyId = null,
        allTextToSpeechModelStrategies = [],
        setActiveTextToSpeechModelStrategy,
        allTextToSpeechModels = [],
        runningTextToSpeechModels = {},
        setSelectedGlobalTextToSpeechModel,
        activeTextToSpeechModelStrategy = null,
        loadLocalModelForTextToSpeechModelStrategyEngine,

        selectedSpeechToTextModelId = null,
        setSelectedSpeechToTextModelId,
        selectedSpeechToTextModelStrategyId = null,
        allSpeechToTextModelStrategies = [],
        setActiveSpeechToTextModelStrategy,
        allSpeechToTextModels = [],
        runningSpeechToTextModels = {},
        setSelectedGlobalSpeechToTextModel,
        activeSpeechToTextModelStrategy = null,
        loadLocalModelForSpeechToTextModelStrategyEngine,

        selectedImageGenerationModelId = null,
        setSelectedImageGenerationModelId,
        selectedImageGenerationModelStrategyId = null,
        allImageGenerationModelStrategies = [],
        setActiveImageGenerationModelStrategy,
        allImageGenerationModels = [],
        runningImageGenerationModels = {},
        setSelectedGlobalImageGenerationModel,
        activeImageGenerationModelStrategy = null,
        loadLocalModelForImageGenerationModelStrategyEngine,

        selectedVideoGenerationModelId = null,
        setSelectedVideoGenerationModelId,
        selectedVideoGenerationModelStrategyId = null,
        allVideoGenerationModelStrategies = [],
        setActiveVideoGenerationModelStrategy,
        allVideoGenerationModels = [],
        runningVideoGenerationModels = {},
        setSelectedGlobalVideoGenerationModel,
        activeVideoGenerationModelStrategy = null,
        loadLocalModelForVideoGenerationModelStrategyEngine,

        selectedDecisionModelId = null,
        setSelectedDecisionModelId,
        selectedDecisionModelStrategyId = null,
        allDecisionModelStrategies = [],
        setActiveDecisionModelStrategy,
        allDecisionModels = [],
        runningDecisionModels = {},
        setSelectedGlobalDecisionModel,
        activeDecisionModelStrategy = null,
        loadLocalModelForDecisionModelStrategyEngine,

        selectedCharacterId,
        selectedProfileId,
        allCharacters,
        setSelectedCharacter,
        modelUsageData,
    } = options;

    const sessionLoaded = useChatStore((s: any) => Boolean(s.sessionLoaded));

    const isInitialLanguageModelMount = useRef(true);
    const isInitialTextToSpeechModelMount = useRef(true);
    const isInitialSpeechToTextModelMount = useRef(true);
    const isInitialImageModelMount = useRef(true);
    const isInitialVideoModelMount = useRef(true);
    const isInitialDecisionModelMount = useRef(true);

    // Persist active chat ID
    useEffect(() => {
        if (isMultiplayerClient) return;
        if (interactionDataId) {
            saveRawSessionData({ activeChatId: interactionDataId });
        }
    }, [interactionDataId, isMultiplayerClient]);

    // Persist active profile ID
    useEffect(() => {
        if (isMultiplayerClient) return;
        if (selectedProfileId) {
            saveRawSessionData({ selectedProfileId });
        }
    }, [selectedProfileId, isMultiplayerClient]);

    // Persist selected language model ID
    useEffect(() => {
        if (isInitialLanguageModelMount.current) {
            isInitialLanguageModelMount.current = false;
            if (selectedLanguageModelId) {
                saveRawSessionData({ selectedLanguageModelId });
            }
            return;
        }
        saveRawSessionData({ selectedLanguageModelId: selectedLanguageModelId ?? null });
    }, [selectedLanguageModelId]);

    // Persist selected text to speech model ID
    useEffect(() => {
        if (isInitialTextToSpeechModelMount.current) {
            isInitialTextToSpeechModelMount.current = false;
            if (selectedTextToSpeechModelId) {
                saveRawSessionData({ selectedTextToSpeechModelId });
            }
            return;
        }
        saveRawSessionData({ selectedTextToSpeechModelId: selectedTextToSpeechModelId ?? null });
    }, [selectedTextToSpeechModelId]);

    // Persist selected speech to text model ID
    useEffect(() => {
        if (isInitialSpeechToTextModelMount.current) {
            isInitialSpeechToTextModelMount.current = false;
            if (selectedSpeechToTextModelId) {
                saveRawSessionData({ selectedSpeechToTextModelId });
            }
            return;
        }
        saveRawSessionData({ selectedSpeechToTextModelId: selectedSpeechToTextModelId ?? null });
    }, [selectedSpeechToTextModelId]);

    // Persist selected image generation model ID
    useEffect(() => {
        if (isInitialImageModelMount.current) {
            isInitialImageModelMount.current = false;
            if (selectedImageGenerationModelId) {
                saveRawSessionData({ selectedImageGenerationModelId });
            }
            return;
        }
        saveRawSessionData({ selectedImageGenerationModelId: selectedImageGenerationModelId ?? null });
    }, [selectedImageGenerationModelId]);

    // Persist selected video generation model ID
    useEffect(() => {
        if (isInitialVideoModelMount.current) {
            isInitialVideoModelMount.current = false;
            if (selectedVideoGenerationModelId) {
                saveRawSessionData({ selectedVideoGenerationModelId });
            }
            return;
        }
        saveRawSessionData({ selectedVideoGenerationModelId: selectedVideoGenerationModelId ?? null });
    }, [selectedVideoGenerationModelId]);

    // Persist selected decision model ID
    useEffect(() => {
        if (isInitialDecisionModelMount.current) {
            isInitialDecisionModelMount.current = false;
            if (selectedDecisionModelId) {
                saveRawSessionData({ selectedDecisionModelId });
            }
            return;
        }
        saveRawSessionData({ selectedDecisionModelId: selectedDecisionModelId ?? null });
    }, [selectedDecisionModelId]);

    // Synchronize activeLanguageModelStrategy state when selectedLanguageModelStrategyId becomes null or updates
    useEffect(() => {
        if (!selectedLanguageModelStrategyId) {
            if (activeLanguageModelStrategy !== null) {
                setActiveLanguageModelStrategy(null);
            }
            return;
        }
        if (allLanguageModelStrategies.length === 0) return;
        const strategy = allLanguageModelStrategies.find(s => s.id === selectedLanguageModelStrategyId);
        if (!strategy) {
            saveRawSessionData({ selectedLanguageModelStrategyId: null });
            setActiveLanguageModelStrategy(null);
            return;
        }
        setActiveLanguageModelStrategy(strategy);
    }, [selectedLanguageModelStrategyId, allLanguageModelStrategies, setActiveLanguageModelStrategy, activeLanguageModelStrategy]);

    // Synchronize activeTextToSpeechModelStrategy state when selectedTextToSpeechModelStrategyId becomes null or updates
    useEffect(() => {
        if (!setActiveTextToSpeechModelStrategy) return;
        if (!selectedTextToSpeechModelStrategyId) {
            if (activeTextToSpeechModelStrategy !== null) {
                setActiveTextToSpeechModelStrategy(null);
            }
            return;
        }
        if (allTextToSpeechModelStrategies.length === 0) return;
        const strategy = allTextToSpeechModelStrategies.find(s => s.id === selectedTextToSpeechModelStrategyId);
        if (!strategy) {
            saveRawSessionData({ selectedTextToSpeechModelStrategyId: null });
            setActiveTextToSpeechModelStrategy(null);
            return;
        }
        setActiveTextToSpeechModelStrategy(strategy);
    }, [selectedTextToSpeechModelStrategyId, allTextToSpeechModelStrategies, setActiveTextToSpeechModelStrategy, activeTextToSpeechModelStrategy]);

    // Synchronize activeSpeechToTextModelStrategy state when selectedSpeechToTextModelStrategyId becomes null or updates
    useEffect(() => {
        if (!setActiveSpeechToTextModelStrategy) return;
        if (!selectedSpeechToTextModelStrategyId) {
            if (activeSpeechToTextModelStrategy !== null) {
                setActiveSpeechToTextModelStrategy(null);
            }
            return;
        }
        if (allSpeechToTextModelStrategies.length === 0) return;
        const strategy = allSpeechToTextModelStrategies.find(s => s.id === selectedSpeechToTextModelStrategyId);
        if (!strategy) {
            saveRawSessionData({ selectedSpeechToTextModelStrategyId: null });
            setActiveSpeechToTextModelStrategy(null);
            return;
        }
        setActiveSpeechToTextModelStrategy(strategy);
    }, [selectedSpeechToTextModelStrategyId, allSpeechToTextModelStrategies, setActiveSpeechToTextModelStrategy, activeSpeechToTextModelStrategy]);

    // Synchronize activeImageGenerationModelStrategy state when selectedImageGenerationModelStrategyId becomes null or updates
    useEffect(() => {
        if (!setActiveImageGenerationModelStrategy) return;
        if (!selectedImageGenerationModelStrategyId) {
            if (activeImageGenerationModelStrategy !== null) {
                setActiveImageGenerationModelStrategy(null);
            }
            return;
        }
        if (allImageGenerationModelStrategies.length === 0) return;
        const strategy = allImageGenerationModelStrategies.find(s => s.id === selectedImageGenerationModelStrategyId);
        if (!strategy) {
            saveRawSessionData({ selectedImageGenerationModelStrategyId: null });
            setActiveImageGenerationModelStrategy(null);
            return;
        }
        setActiveImageGenerationModelStrategy(strategy);
    }, [selectedImageGenerationModelStrategyId, allImageGenerationModelStrategies, setActiveImageGenerationModelStrategy, activeImageGenerationModelStrategy]);

    // Synchronize activeVideoGenerationModelStrategy state when selectedVideoGenerationModelStrategyId becomes null or updates
    useEffect(() => {
        if (!setActiveVideoGenerationModelStrategy) return;
        if (!selectedVideoGenerationModelStrategyId) {
            if (activeVideoGenerationModelStrategy !== null) {
                setActiveVideoGenerationModelStrategy(null);
            }
            return;
        }
        if (allVideoGenerationModelStrategies.length === 0) return;
        const strategy = allVideoGenerationModelStrategies.find(s => s.id === selectedVideoGenerationModelStrategyId);
        if (!strategy) {
            saveRawSessionData({ selectedVideoGenerationModelStrategyId: null });
            setActiveVideoGenerationModelStrategy(null);
            return;
        }
        setActiveVideoGenerationModelStrategy(strategy);
    }, [selectedVideoGenerationModelStrategyId, allVideoGenerationModelStrategies, setActiveVideoGenerationModelStrategy, activeVideoGenerationModelStrategy]);

    // Synchronize activeDecisionModelStrategy state when selectedDecisionModelStrategyId becomes null or updates
    useEffect(() => {
        if (!setActiveDecisionModelStrategy) return;
        if (!selectedDecisionModelStrategyId) {
            if (activeDecisionModelStrategy !== null) {
                setActiveDecisionModelStrategy(null);
            }
            return;
        }
        if (allDecisionModelStrategies.length === 0) return;
        const strategy = allDecisionModelStrategies.find(s => s.id === selectedDecisionModelStrategyId);
        if (!strategy) {
            saveRawSessionData({ selectedDecisionModelStrategyId: null });
            setActiveDecisionModelStrategy(null);
            return;
        }
        setActiveDecisionModelStrategy(strategy);
    }, [selectedDecisionModelStrategyId, allDecisionModelStrategies, setActiveDecisionModelStrategy, activeDecisionModelStrategy]);

    // ─── VRAM Reconciler: Keep active model or strategy models across refresh; unload everything else on change ───

    // 1. Language Models VRAM Reconciler
    useEffect(() => {
        if (!sessionLoaded || isMultiplayerClient) return;
        if (selectedLanguageModelStrategyId && allLanguageModelStrategies.length === 0) return;
        const allowed = new Set<string>();
        if (selectedLanguageModelStrategyId) {
            const strat = allLanguageModelStrategies.find(s => s.id === selectedLanguageModelStrategyId);
            for (const id of strat?.languageModelIds || []) allowed.add(id);
        } else if (selectedLanguageModelId) {
            allowed.add(selectedLanguageModelId);
        }
        void reconcileCategoryServerModels('language_models', 'runningLanguageModels', allowed);
    }, [sessionLoaded, isMultiplayerClient, selectedLanguageModelId, selectedLanguageModelStrategyId, allLanguageModelStrategies]);

    // 2. Text-to-Speech Models VRAM Reconciler
    useEffect(() => {
        if (!sessionLoaded || isMultiplayerClient) return;
        if (selectedTextToSpeechModelStrategyId && allTextToSpeechModelStrategies.length === 0) return;
        const allowed = new Set<string>();
        if (selectedTextToSpeechModelStrategyId) {
            const strat = allTextToSpeechModelStrategies.find(s => s.id === selectedTextToSpeechModelStrategyId);
            for (const id of strat?.textToSpeechModelIds || []) allowed.add(id);
        } else if (selectedTextToSpeechModelId) {
            allowed.add(selectedTextToSpeechModelId);
        }
        void reconcileCategoryServerModels('text_to_speech_models', 'runningTextToSpeechModels', allowed);
    }, [sessionLoaded, isMultiplayerClient, selectedTextToSpeechModelId, selectedTextToSpeechModelStrategyId, allTextToSpeechModelStrategies]);

    // 3. Speech-to-Text Models VRAM Reconciler
    useEffect(() => {
        if (!sessionLoaded || isMultiplayerClient) return;
        if (selectedSpeechToTextModelStrategyId && allSpeechToTextModelStrategies.length === 0) return;
        const allowed = new Set<string>();
        if (selectedSpeechToTextModelStrategyId) {
            const strat = allSpeechToTextModelStrategies.find(s => s.id === selectedSpeechToTextModelStrategyId);
            for (const id of strat?.speechToTextModelIds || []) allowed.add(id);
        } else if (selectedSpeechToTextModelId) {
            allowed.add(selectedSpeechToTextModelId);
        }
        void reconcileCategoryServerModels('speech_to_text_models', 'runningSpeechToTextModels', allowed);
    }, [sessionLoaded, isMultiplayerClient, selectedSpeechToTextModelId, selectedSpeechToTextModelStrategyId, allSpeechToTextModelStrategies]);

    // 4. Image Generation Models VRAM Reconciler
    useEffect(() => {
        if (!sessionLoaded || isMultiplayerClient) return;
        if (selectedImageGenerationModelStrategyId && allImageGenerationModelStrategies.length === 0) return;
        const allowed = new Set<string>();
        if (selectedImageGenerationModelStrategyId) {
            const strat = allImageGenerationModelStrategies.find(s => s.id === selectedImageGenerationModelStrategyId);
            for (const id of strat?.imageGenerationModelIds || []) allowed.add(id);
        } else if (selectedImageGenerationModelId) {
            allowed.add(selectedImageGenerationModelId);
        }
        void reconcileCategoryServerModels('image_generation_models', 'runningImageGenerationModels', allowed);
    }, [sessionLoaded, isMultiplayerClient, selectedImageGenerationModelId, selectedImageGenerationModelStrategyId, allImageGenerationModelStrategies]);

    // 5. Decision Models VRAM Reconciler
    useEffect(() => {
        if (!sessionLoaded || isMultiplayerClient) return;
        if (selectedDecisionModelStrategyId && allDecisionModelStrategies.length === 0) return;
        const allowed = new Set<string>();
        if (selectedDecisionModelStrategyId) {
            const strat = allDecisionModelStrategies.find(s => s.id === selectedDecisionModelStrategyId);
            for (const id of strat?.decisionModelIds || []) allowed.add(id);
        } else if (selectedDecisionModelId) {
            allowed.add(selectedDecisionModelId);
        }
        void reconcileCategoryServerModels('decision_models', 'runningDecisionModels', allowed);
    }, [sessionLoaded, isMultiplayerClient, selectedDecisionModelId, selectedDecisionModelStrategyId, allDecisionModelStrategies]);

    // Clear selected language model if it's no longer running (local models only)
    useEffect(() => {
        if (!selectedLanguageModelId || allLanguageModels.length === 0) return;
        const selectedLanguageModel = allLanguageModels.find(m => m.id === selectedLanguageModelId);
        if (!selectedLanguageModel) {
            setSelectedLanguageModelId(null);
            return;
        }
        const isCloudModel = !!(selectedLanguageModel.apiKey && selectedLanguageModel.backend);
        if (isCloudModel) return;

        if (!runningLanguageModels[selectedLanguageModelId]?.isRunning) {
            setSelectedLanguageModelId(null);
        }
    }, [selectedLanguageModelId, allLanguageModels, runningLanguageModels, setSelectedLanguageModelId]);

    // Clear selected text to speech model if it's no longer running (local server models only)
    useEffect(() => {
        if (!setSelectedTextToSpeechModelId || !selectedTextToSpeechModelId || allTextToSpeechModels.length === 0) return;
        const selectedTextToSpeechModel = allTextToSpeechModels.find(m => m.id === selectedTextToSpeechModelId);
        if (!selectedTextToSpeechModel) {
            setSelectedTextToSpeechModelId(null);
            return;
        }
        const isCloudOrClientModel =
            (!!selectedTextToSpeechModel.apiKey && !!selectedTextToSpeechModel.backend) ||
            (selectedTextToSpeechModel.backend === 'Transformers' && !selectedTextToSpeechModel.apiKey) ||
            selectedTextToSpeechModel.backend === 'Other';
        if (isCloudOrClientModel) return;

        if (!runningTextToSpeechModels[selectedTextToSpeechModelId]?.isRunning) {
            setSelectedTextToSpeechModelId(null);
        }
    }, [selectedTextToSpeechModelId, allTextToSpeechModels, runningTextToSpeechModels, setSelectedTextToSpeechModelId]);

    // Clear selected speech to text model if it's no longer running (local server models only)
    useEffect(() => {
        if (!setSelectedSpeechToTextModelId || !selectedSpeechToTextModelId || allSpeechToTextModels.length === 0) return;
        const selectedSpeechToTextModel = allSpeechToTextModels.find(m => m.id === selectedSpeechToTextModelId);
        if (!selectedSpeechToTextModel) {
            setSelectedSpeechToTextModelId(null);
            return;
        }
        const isCloudOrClientModel =
            (!!selectedSpeechToTextModel.apiKey && !!selectedSpeechToTextModel.backend) ||
            (selectedSpeechToTextModel.backend === 'Transformers' && !selectedSpeechToTextModel.apiKey) ||
            selectedSpeechToTextModel.backend === 'Other';
        if (isCloudOrClientModel) return;

        if (!runningSpeechToTextModels[selectedSpeechToTextModelId]?.isRunning) {
            setSelectedSpeechToTextModelId(null);
        }
    }, [selectedSpeechToTextModelId, allSpeechToTextModels, runningSpeechToTextModels, setSelectedSpeechToTextModelId]);

    // Clear selected image generation model if it's no longer running (local models only)
    useEffect(() => {
        if (!setSelectedImageGenerationModelId || !selectedImageGenerationModelId || allImageGenerationModels.length === 0) return;
        const selectedImageGenerationModel = allImageGenerationModels.find(m => m.id === selectedImageGenerationModelId);
        if (!selectedImageGenerationModel) {
            setSelectedImageGenerationModelId(null);
            return;
        }
        const isCloudModel = !!(selectedImageGenerationModel.apiKey && selectedImageGenerationModel.backend);
        if (isCloudModel) return;

        if (!runningImageGenerationModels[selectedImageGenerationModelId]?.isRunning) {
            setSelectedImageGenerationModelId(null);
        }
    }, [selectedImageGenerationModelId, allImageGenerationModels, runningImageGenerationModels, setSelectedImageGenerationModelId]);

    // Clear selected video generation model if it's no longer running (local models only)
    useEffect(() => {
        if (!setSelectedVideoGenerationModelId || !selectedVideoGenerationModelId || allVideoGenerationModels.length === 0) return;
        const selectedVideoGenerationModel = allVideoGenerationModels.find(m => m.id === selectedVideoGenerationModelId);
        if (!selectedVideoGenerationModel) {
            setSelectedVideoGenerationModelId(null);
            return;
        }
        const isCloudModel = !!(selectedVideoGenerationModel.apiKey && selectedVideoGenerationModel.backend);
        if (isCloudModel) return;

        if (!runningVideoGenerationModels[selectedVideoGenerationModelId]?.isRunning) {
            setSelectedVideoGenerationModelId(null);
        }
    }, [selectedVideoGenerationModelId, allVideoGenerationModels, runningVideoGenerationModels, setSelectedVideoGenerationModelId]);

    // Clear selected decision model if it's no longer running (local models only)
    useEffect(() => {
        if (!setSelectedDecisionModelId || !selectedDecisionModelId || allDecisionModels.length === 0) return;
        const selectedDecisionModel = allDecisionModels.find(m => m.id === selectedDecisionModelId);
        if (!selectedDecisionModel) {
            setSelectedDecisionModelId(null);
            return;
        }
        const isCloudModel = (!!selectedDecisionModel.apiKey && !!selectedDecisionModel.backend) || selectedDecisionModel.backend === 'Other';
        if (isCloudModel) return;

        if (!runningDecisionModels[selectedDecisionModelId]?.isRunning) {
            setSelectedDecisionModelId(null);
        }
    }, [selectedDecisionModelId, allDecisionModels, runningDecisionModels, setSelectedDecisionModelId]);

    // Apply default character (without overwriting an already-hydrated character with a shell)
    useEffect(() => {
        if (isMultiplayerClient) return;
        if (!selectedCharacterId || allCharacters.length === 0) return;

        const defaultChar = allCharacters.find(c => c.id === selectedCharacterId);
        if (!defaultChar) return;

        const store = useChatStore.getState();
        const existingProtagonist = store.localProtagonist;
        const activeParticipant = store.interactionData?.participants.find(p => p.id === selectedCharacterId);

        // If the active chat already owns this participant, useEntitySync / restoration handles hydrating & syncing it
        if (activeParticipant) {
            if (existingProtagonist?.id !== selectedCharacterId) {
                setSelectedCharacter(activeParticipant);
            }
            return;
        }

        // If localProtagonist is already hydrated at the same timestamp, do not overwrite with a shell
        if (
            existingProtagonist?.id === selectedCharacterId &&
            existingProtagonist.lastUpdatedTimestamp === defaultChar.lastUpdatedTimestamp
        ) {
            return;
        }

        let cancelled = false;
        (async () => {
            const fullChar = await loadRawCharacter(selectedCharacterId);
            if (!cancelled) {
                setSelectedCharacter(fullChar || defaultChar);
            }
        })();

        return () => { cancelled = true; };
    }, [selectedCharacterId, allCharacters, setSelectedCharacter, isMultiplayerClient]);

    // Sync selected language model to global model
    useEffect(() => {
        if (selectedLanguageModelId && runningLanguageModels[selectedLanguageModelId]?.isRunning) {
            const foundModel = allLanguageModels.find(m => m.id === selectedLanguageModelId);
            const portNumber = runningLanguageModels[selectedLanguageModelId].port;
            if (foundModel && portNumber) {
                setSelectedGlobalModel({ ...foundModel, parameters: { ...foundModel.parameters, _runtimePort: portNumber } });
            }
        } else if (selectedLanguageModelId) {
            setSelectedGlobalModel(allLanguageModels.find(m => m.id === selectedLanguageModelId) || null);
        } else {
            setSelectedGlobalModel(null);
        }
    }, [selectedLanguageModelId, runningLanguageModels, allLanguageModels, setSelectedGlobalModel]);

    // Sync selected text to speech model to global model & engine
    useEffect(() => {
        const ttsEngine = getTextToSpeechModelEngine();
        ttsEngine.setRunningModels(runningTextToSpeechModels);
        if (selectedTextToSpeechModelId && runningTextToSpeechModels[selectedTextToSpeechModelId]?.isRunning) {
            const foundModel = allTextToSpeechModels.find(m => m.id === selectedTextToSpeechModelId) || null;
            const portNumber = runningTextToSpeechModels[selectedTextToSpeechModelId].port;
            ttsEngine.setContext(foundModel, portNumber);
            setSelectedGlobalTextToSpeechModel?.(
                foundModel && portNumber
                    ? { ...foundModel, parameters: { ...foundModel.parameters, _runtimePort: portNumber } }
                    : (foundModel ? { ...foundModel } : null)
            );
        } else if (selectedTextToSpeechModelId) {
            const foundModel = allTextToSpeechModels.find(m => m.id === selectedTextToSpeechModelId) || null;
            ttsEngine.setContext(foundModel);
            setSelectedGlobalTextToSpeechModel?.(foundModel);
        } else {
            if (!activeTextToSpeechModelStrategy) {
                ttsEngine.setContext(null);
            }
            setSelectedGlobalTextToSpeechModel?.(null);
        }
    }, [selectedTextToSpeechModelId, activeTextToSpeechModelStrategy, runningTextToSpeechModels, allTextToSpeechModels, setSelectedGlobalTextToSpeechModel]);

    // Sync selected speech to text model to global model & engine
    useEffect(() => {
        const sttEngine = getSpeechToTextModelEngine();
        sttEngine.setRunningModels(runningSpeechToTextModels);
        if (selectedSpeechToTextModelId && runningSpeechToTextModels[selectedSpeechToTextModelId]?.isRunning) {
            const foundModel = allSpeechToTextModels.find(m => m.id === selectedSpeechToTextModelId) || null;
            const portNumber = runningSpeechToTextModels[selectedSpeechToTextModelId].port;
            sttEngine.setContext(foundModel, portNumber);
            setSelectedGlobalSpeechToTextModel?.(
                foundModel && portNumber
                    ? { ...foundModel, parameters: { ...foundModel.parameters, _runtimePort: portNumber } }
                    : (foundModel ? { ...foundModel } : null)
            );
        } else if (selectedSpeechToTextModelId) {
            const foundModel = allSpeechToTextModels.find(m => m.id === selectedSpeechToTextModelId) || null;
            sttEngine.setContext(foundModel);
            setSelectedGlobalSpeechToTextModel?.(foundModel);
        } else {
            if (!activeSpeechToTextModelStrategy) {
                sttEngine.setContext(null);
            }
            setSelectedGlobalSpeechToTextModel?.(null);
        }
    }, [selectedSpeechToTextModelId, activeSpeechToTextModelStrategy, runningSpeechToTextModels, allSpeechToTextModels, setSelectedGlobalSpeechToTextModel]);

    // Sync selected image generation model to global image generation model
    useEffect(() => {
        if (!setSelectedGlobalImageGenerationModel) return;
        if (selectedImageGenerationModelId && runningImageGenerationModels[selectedImageGenerationModelId]?.isRunning) {
            const foundModel = allImageGenerationModels.find(m => m.id === selectedImageGenerationModelId);
            const portNumber = runningImageGenerationModels[selectedImageGenerationModelId].port;
            if (foundModel && portNumber) {
                setSelectedGlobalImageGenerationModel({ ...foundModel, parameters: { ...foundModel.parameters, _runtimePort: portNumber } });
            }
        } else if (selectedImageGenerationModelId) {
            setSelectedGlobalImageGenerationModel(allImageGenerationModels.find(m => m.id === selectedImageGenerationModelId) || null);
        } else {
            setSelectedGlobalImageGenerationModel(null);
        }
    }, [selectedImageGenerationModelId, runningImageGenerationModels, allImageGenerationModels, setSelectedGlobalImageGenerationModel]);

    // Sync selected video generation model to global video generation model
    useEffect(() => {
        if (!setSelectedGlobalVideoGenerationModel) return;
        if (selectedVideoGenerationModelId && runningVideoGenerationModels[selectedVideoGenerationModelId]?.isRunning) {
            const foundModel = allVideoGenerationModels.find(m => m.id === selectedVideoGenerationModelId);
            if (foundModel) {
                setSelectedGlobalVideoGenerationModel({ ...foundModel });
            }
        } else if (selectedVideoGenerationModelId) {
            setSelectedGlobalVideoGenerationModel(allVideoGenerationModels.find(m => m.id === selectedVideoGenerationModelId) || null);
        } else {
            setSelectedGlobalVideoGenerationModel(null);
        }
    }, [selectedVideoGenerationModelId, runningVideoGenerationModels, allVideoGenerationModels, setSelectedGlobalVideoGenerationModel]);

    // Sync selected decision model to global decision model
    useEffect(() => {
        if (!setSelectedGlobalDecisionModel) return;
        if (selectedDecisionModelId && runningDecisionModels[selectedDecisionModelId]?.isRunning) {
            const foundModel = allDecisionModels.find(m => m.id === selectedDecisionModelId);
            if (foundModel) {
                setSelectedGlobalDecisionModel({ ...foundModel });
            }
        } else if (selectedDecisionModelId) {
            setSelectedGlobalDecisionModel(allDecisionModels.find(m => m.id === selectedDecisionModelId) || null);
        } else {
            setSelectedGlobalDecisionModel(null);
        }
    }, [selectedDecisionModelId, runningDecisionModels, allDecisionModels, setSelectedGlobalDecisionModel]);

    // Initialize/update language model strategy engine
    useEffect(() => {
        if (!activeLanguageModelStrategy || !modelUsageData) return;

        try {
            const engine = getLanguageModelStrategyEngine();
            engine.setStrategy(activeLanguageModelStrategy);
            engine.setModelUsageData(modelUsageData);
            engine.setRunningLanguageModels(runningLanguageModels);
            engine.setAllLanguageModels(allLanguageModels);
            engine.setLoadLocalModel(loadLocalModelForLanguageModelStrategyEngine);
        } catch {
            initializeLanguageModelStrategyEngine(
                activeLanguageModelStrategy,
                modelUsageData,
                runningLanguageModels,
                allLanguageModels,
                loadLocalModelForLanguageModelStrategyEngine
            );
        }
    }, [activeLanguageModelStrategy, modelUsageData, allLanguageModels, runningLanguageModels, loadLocalModelForLanguageModelStrategyEngine]);

    // Initialize/update text to speech model strategy engine
    useEffect(() => {
        if (!activeTextToSpeechModelStrategy || !modelUsageData) return;

        try {
            const engine = getTextToSpeechModelStrategyEngine();
            engine.setStrategy(activeTextToSpeechModelStrategy);
            engine.setModelUsageData(modelUsageData);
            engine.setRunningTextToSpeechModels(runningTextToSpeechModels);
            engine.setAllTextToSpeechModels(allTextToSpeechModels);
            if (loadLocalModelForTextToSpeechModelStrategyEngine) {
                engine.setLoadLocalModel(loadLocalModelForTextToSpeechModelStrategyEngine);
            }
        } catch {
            initializeTextToSpeechModelStrategyEngine(
                activeTextToSpeechModelStrategy,
                modelUsageData,
                runningTextToSpeechModels,
                allTextToSpeechModels,
                loadLocalModelForTextToSpeechModelStrategyEngine
            );
        }
    }, [activeTextToSpeechModelStrategy, modelUsageData, allTextToSpeechModels, runningTextToSpeechModels, loadLocalModelForTextToSpeechModelStrategyEngine]);

    // Initialize/update speech to text model strategy engine
    useEffect(() => {
        if (!activeSpeechToTextModelStrategy || !modelUsageData) return;

        try {
            const engine = getSpeechToTextModelStrategyEngine();
            engine.setStrategy(activeSpeechToTextModelStrategy);
            engine.setModelUsageData(modelUsageData);
            engine.setRunningSpeechToTextModels(runningSpeechToTextModels);
            engine.setAllSpeechToTextModels(allSpeechToTextModels);
            if (loadLocalModelForSpeechToTextModelStrategyEngine) {
                engine.setLoadLocalModel(loadLocalModelForSpeechToTextModelStrategyEngine);
            }
        } catch {
            initializeSpeechToTextModelStrategyEngine(
                activeSpeechToTextModelStrategy,
                modelUsageData,
                runningSpeechToTextModels,
                allSpeechToTextModels,
                loadLocalModelForSpeechToTextModelStrategyEngine
            );
        }
    }, [activeSpeechToTextModelStrategy, modelUsageData, allSpeechToTextModels, runningSpeechToTextModels, loadLocalModelForSpeechToTextModelStrategyEngine]);

    // Initialize/update image generation model strategy engine
    useEffect(() => {
        if (!activeImageGenerationModelStrategy || !modelUsageData) return;

        try {
            const engine = getImageGenerationModelStrategyEngine();
            engine.setStrategy(activeImageGenerationModelStrategy);
            engine.setModelUsageData(modelUsageData);
            engine.setRunningImageGenerationModels(runningImageGenerationModels);
            engine.setAllImageGenerationModels(allImageGenerationModels);
            if (loadLocalModelForImageGenerationModelStrategyEngine) {
                engine.setLoadLocalModel(loadLocalModelForImageGenerationModelStrategyEngine);
            }
        } catch {
            initializeImageGenerationModelStrategyEngine(
                activeImageGenerationModelStrategy,
                modelUsageData,
                runningImageGenerationModels,
                allImageGenerationModels,
                loadLocalModelForImageGenerationModelStrategyEngine
            );
        }
    }, [activeImageGenerationModelStrategy, modelUsageData, allImageGenerationModels, runningImageGenerationModels, loadLocalModelForImageGenerationModelStrategyEngine]);

    // Initialize/update video generation model strategy engine
    useEffect(() => {
        if (!activeVideoGenerationModelStrategy || !modelUsageData) return;

        try {
            const engine = getVideoGenerationModelStrategyEngine();
            engine.setStrategy(activeVideoGenerationModelStrategy);
            engine.setModelUsageData(modelUsageData);
            engine.setRunningVideoGenerationModels(runningVideoGenerationModels);
            engine.setAllVideoGenerationModels(allVideoGenerationModels);
            if (loadLocalModelForVideoGenerationModelStrategyEngine) {
                engine.setLoadLocalModel(loadLocalModelForVideoGenerationModelStrategyEngine);
            }
        } catch {
            initializeVideoGenerationModelStrategyEngine(
                activeVideoGenerationModelStrategy,
                modelUsageData,
                runningVideoGenerationModels,
                allVideoGenerationModels,
                loadLocalModelForVideoGenerationModelStrategyEngine
            );
        }
    }, [activeVideoGenerationModelStrategy, modelUsageData, allVideoGenerationModels, runningVideoGenerationModels, loadLocalModelForVideoGenerationModelStrategyEngine]);

    // Initialize/update decision model strategy engine
    useEffect(() => {
        if (!activeDecisionModelStrategy || !modelUsageData) return;

        try {
            const engine = getDecisionModelStrategyEngine();
            engine.setStrategy(activeDecisionModelStrategy);
            engine.setModelUsageData(modelUsageData);
            engine.setRunningDecisionModels(runningDecisionModels);
            engine.setAllDecisionModels(allDecisionModels);
            if (loadLocalModelForDecisionModelStrategyEngine) {
                engine.setLoadLocalModel(loadLocalModelForDecisionModelStrategyEngine);
            }
        } catch {
            initializeDecisionModelStrategyEngine(
                activeDecisionModelStrategy,
                modelUsageData,
                runningDecisionModels,
                allDecisionModels,
                loadLocalModelForDecisionModelStrategyEngine
            );
        }
    }, [activeDecisionModelStrategy, modelUsageData, allDecisionModels, runningDecisionModels, loadLocalModelForDecisionModelStrategyEngine]);
}