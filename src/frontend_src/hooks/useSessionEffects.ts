// src/frontend_src/hooks/useSessionEffects.ts

import { useEffect, useRef, useState } from 'react';
import type { Character, cloudBackend } from '../types';
import { getTextToSpeechModelEngine } from '../services/TextToSpeechModelEngine';
import { getSpeechToTextModelEngine } from '../services/SpeechToTextModelEngine';
import {
    getLanguageModelStrategyEngine,
    initializeLanguageModelStrategyEngine,
} from '../services/LanguageModelStrategyEngine';
import {
    getTextToSpeechModelStrategyEngine,
    initializeTextToSpeechModelStrategyEngine,
} from '../services/TextToSpeechModelStrategyEngine';
import {
    getSpeechToTextModelStrategyEngine,
    initializeSpeechToTextModelStrategyEngine,
} from '../services/SpeechToTextModelStrategyEngine';
import {
    getImageGenerationModelStrategyEngine,
    initializeImageGenerationModelStrategyEngine,
} from '../services/ImageGenerationModelStrategyEngine';
import {
    getVideoGenerationModelStrategyEngine,
    initializeVideoGenerationModelStrategyEngine,
} from '../services/VideoGenerationModelStrategyEngine';
import { getDecisionModelStrategyEngine, initializeDecisionModelStrategyEngine } from '../services/DecisionModelStrategyEngine';
import { cloudBackends as lmCloudBackends } from '../dictionaries/languageModelInformation';
import { cloudBackends as ttsCloudBackends } from '../dictionaries/textToSpeechModelInformation';
import { cloudBackends as sttCloudBackends } from '../dictionaries/speechToTextModelInformation';
import { cloudBackends as imageCloudBackends } from '../dictionaries/imageGenerationModelInformation';
import {
    useRuntimeStore,
    type ModelRuntimeKind,
    type ModelRuntimeStatus,
} from './useRuntimeStore';
import { localURL } from '../../configurations';
import { isServerAvailable } from '../utilities/serverAvailability';

interface UseSessionEffectsOptions {
    isMultiplayerClient: boolean;

    selectedLanguageModelId: string | null;
    setSelectedLanguageModelId: (id: string | null) => void;
    loadLocalModelForLanguageModelStrategyEngine: (languageModelId: string) => Promise<number | null>;

    selectedTextToSpeechModelId?: string | null;
    setSelectedTextToSpeechModelId?: (id: string | null) => void;
    loadLocalModelForTextToSpeechModelStrategyEngine?: (textToSpeechModelId: string) => Promise<number | null>;

    selectedSpeechToTextModelId?: string | null;
    setSelectedSpeechToTextModelId?: (id: string | null) => void;
    loadLocalModelForSpeechToTextModelStrategyEngine?: (speechToTextModelId: string) => Promise<number | null>;

    selectedImageGenerationModelId?: string | null;
    setSelectedImageGenerationModelId?: (id: string | null) => void;
    loadLocalModelForImageGenerationModelStrategyEngine?: (imageGenerationModelId: string) => Promise<number | null>;

    selectedVideoGenerationModelId?: string | null;
    setSelectedVideoGenerationModelId?: (id: string | null) => void;
    loadLocalModelForVideoGenerationModelStrategyEngine?: (videoGenerationModelId: string) => Promise<number | null>;

    selectedDecisionModelId?: string | null;
    setSelectedDecisionModelId?: (id: string | null) => void;
    loadLocalModelForDecisionModelStrategyEngine?: (decisionModelId: string) => Promise<number | null>;

    setSelectedCharacter: (char: Character | null) => void;
}

type ReconciledStatusEntry = ModelRuntimeStatus & { isLoadInFlight?: boolean };

async function reconcileCategoryServerModels(
    routePrefix: string,
    kind: ModelRuntimeKind,
    allowedIds: string[],
): Promise<void> {
    if (!(await isServerAvailable())) return;
    try {
        const res = await fetch(`${localURL}/${routePrefix}/reconcile`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ activeModelIds: allowedIds }),
        });
        if (!res.ok) return;

        const data = await res.json();
        const remainingModels: Array<{
            id: string;
            port?: number;
            status?: string;
            backend?: string;
        }> = data.activeModels || [];

        const store = useRuntimeStore.getState();
        const existingMap = (store.modelRuntime[kind] ?? {}) as Record<
            string,
            ReconciledStatusEntry
        >;
        const syncedMap: Record<string, ReconciledStatusEntry> = {};

        for (const m of remainingModels) {
            const prevEntry = existingMap[m.id];
            syncedMap[m.id] = {
                isRunning: true,
                port: m.port,
                status: m.status,
                isIdle: m.status === 'ready' ? (prevEntry?.isIdle ?? true) : false,
                ...(prevEntry?.isLoadInFlight ? { isLoadInFlight: true, isLoading: true } : {}),
            };
        }

        // Preserve any allowed model whose /load request or startup is currently in-flight
        for (const allowedId of allowedIds) {
            if (!syncedMap[allowedId]) {
                const prevEntry = existingMap[allowedId];
                if (
                    prevEntry?.isRunning &&
                    (prevEntry.status === 'starting' || prevEntry.isLoadInFlight)
                ) {
                    syncedMap[allowedId] = prevEntry;
                }
            }
        }

        store.replaceModelRuntimeStatuses(kind, syncedMap);
    } catch (e) {
        console.warn(`[VRAM Reconciler] Reconcile failed for ${routePrefix}:`, e);
    }
}

export function useSessionEffects(options: UseSessionEffectsOptions) {
    const {
        isMultiplayerClient,

        selectedLanguageModelId,
        setSelectedLanguageModelId,
        loadLocalModelForLanguageModelStrategyEngine,

        selectedTextToSpeechModelId = null,
        setSelectedTextToSpeechModelId,
        loadLocalModelForTextToSpeechModelStrategyEngine,

        selectedSpeechToTextModelId = null,
        setSelectedSpeechToTextModelId,
        loadLocalModelForSpeechToTextModelStrategyEngine,

        selectedImageGenerationModelId = null,
        setSelectedImageGenerationModelId,
        loadLocalModelForImageGenerationModelStrategyEngine,

        selectedVideoGenerationModelId = null,
        setSelectedVideoGenerationModelId,
        loadLocalModelForVideoGenerationModelStrategyEngine,

        selectedDecisionModelId = null,
        setSelectedDecisionModelId,
        loadLocalModelForDecisionModelStrategyEngine,

        setSelectedCharacter,
    } = options;

    // ─── Read Catalogs & Runtime Maps from useRuntimeStore ───
    const isReady = useRuntimeStore((s) => s.isReady);
    const sessionLoaded = useRuntimeStore((s) => s.sessionLoaded);
    const loadFullCharacter = useRuntimeStore((s) => s.loadFullCharacter);

    const allCharacters = useRuntimeStore((s) => s.assets.characters);
    const allLanguageModels = useRuntimeStore((s) => s.assets.languageModels);
    const allTextToSpeechModels = useRuntimeStore((s) => s.assets.textToSpeechModels);
    const allSpeechToTextModels = useRuntimeStore((s) => s.assets.speechToTextModels);
    const allImageGenerationModels = useRuntimeStore((s) => s.assets.imageGenerationModels);
    const allVideoGenerationModels = useRuntimeStore((s) => s.assets.videoGenerationModels);
    const allDecisionModels = useRuntimeStore((s) => s.assets.decisionModels);

    const allLanguageModelStrategies = useRuntimeStore((s) => s.assets.languageModelStrategies);
    const allTextToSpeechModelStrategies = useRuntimeStore((s) => s.assets.textToSpeechModelStrategies);
    const allSpeechToTextModelStrategies = useRuntimeStore((s) => s.assets.speechToTextModelStrategies);
    const allImageGenerationModelStrategies = useRuntimeStore((s) => s.assets.imageGenerationModelStrategies);
    const allVideoGenerationModelStrategies = useRuntimeStore((s) => s.assets.videoGenerationModelStrategies);
    const allDecisionModelStrategies = useRuntimeStore((s) => s.assets.decisionModelStrategies);

    const runningLanguageModels = useRuntimeStore((s) => s.runningLanguageModels);
    const runningTextToSpeechModels = useRuntimeStore((s) => s.runningTextToSpeechModels);
    const runningSpeechToTextModels = useRuntimeStore((s) => s.runningSpeechToTextModels);
    const runningImageGenerationModels = useRuntimeStore((s) => s.runningImageGenerationModels);
    const runningVideoGenerationModels = useRuntimeStore((s) => s.runningVideoGenerationModels);
    const runningDecisionModels = useRuntimeStore((s) => s.runningDecisionModels);

    const interactionDataId = useRuntimeStore((s) => s.interactionData?.id);
    const activeInteractionProfileId = useRuntimeStore((s) => s.interactionData?.profile?.id);
    const selectedCharacterId = useRuntimeStore((s) => s.selectedCharacterId);
    const modelUsageData = useRuntimeStore((s) => s.modelUsageData);

    const selectedLanguageModelStrategyId = useRuntimeStore((s) => s.selectedLanguageModelStrategyId);
    const selectedTextToSpeechModelStrategyId = useRuntimeStore((s) => s.selectedTextToSpeechModelStrategyId);
    const selectedSpeechToTextModelStrategyId = useRuntimeStore((s) => s.selectedSpeechToTextModelStrategyId);
    const selectedImageGenerationModelStrategyId = useRuntimeStore((s) => s.selectedImageGenerationModelStrategyId);
    const selectedVideoGenerationModelStrategyId = useRuntimeStore((s) => s.selectedVideoGenerationModelStrategyId);
    const selectedDecisionModelStrategyId = useRuntimeStore((s) => s.selectedDecisionModelStrategyId);

    const activeLanguageModelStrategy = useRuntimeStore((s) => s.activeLanguageModelStrategy);
    const activeTextToSpeechModelStrategy = useRuntimeStore((s) => s.activeTextToSpeechModelStrategy);
    const activeSpeechToTextModelStrategy = useRuntimeStore((s) => s.activeSpeechToTextModelStrategy);
    const activeImageGenerationModelStrategy = useRuntimeStore((s) => s.activeImageGenerationModelStrategy);
    const activeVideoGenerationModelStrategy = useRuntimeStore((s) => s.activeVideoGenerationModelStrategy);
    const activeDecisionModelStrategy = useRuntimeStore((s) => s.activeDecisionModelStrategy);

    const setActiveLanguageModelStrategy = useRuntimeStore((s) => s.setActiveLanguageModelStrategy);
    const setActiveTextToSpeechModelStrategy = useRuntimeStore((s) => s.setActiveTextToSpeechModelStrategy);
    const setActiveSpeechToTextModelStrategy = useRuntimeStore((s) => s.setActiveSpeechToTextModelStrategy);
    const setActiveImageGenerationModelStrategy = useRuntimeStore((s) => s.setActiveImageGenerationModelStrategy);
    const setActiveVideoGenerationModelStrategy = useRuntimeStore((s) => s.setActiveVideoGenerationModelStrategy);
    const setActiveDecisionModelStrategy = useRuntimeStore((s) => s.setActiveDecisionModelStrategy);

    const setSelectedGlobalModel = useRuntimeStore((s) => s.setSelectedLanguageModel);
    const setSelectedGlobalTextToSpeechModel = useRuntimeStore((s) => s.setSelectedTextToSpeechModel);
    const setSelectedGlobalSpeechToTextModel = useRuntimeStore((s) => s.setSelectedSpeechToTextModel);
    const setSelectedGlobalImageGenerationModel = useRuntimeStore((s) => s.setSelectedImageGenerationModel);
    const setSelectedGlobalVideoGenerationModel = useRuntimeStore((s) => s.setSelectedVideoGenerationModel);
    const setSelectedGlobalDecisionModel = useRuntimeStore((s) => s.setSelectedDecisionModel);

    // Reconcile comparison keys to prevent repeated server requests on unchanged active IDs
    const prevLanguageReconcileKey = useRef<string | null>(null);
    const prevTtsReconcileKey = useRef<string | null>(null);
    const prevSttReconcileKey = useRef<string | null>(null);
    const prevImageReconcileKey = useRef<string | null>(null);
    const prevVideoReconcileKey = useRef<string | null>(null);
    const prevDecisionReconcileKey = useRef<string | null>(null);

    const [lmReconciled, setLmReconciled] = useState(false);
    const [ttsReconciled, setTtsReconciled] = useState(false);
    const [sttReconciled, setSttReconciled] = useState(false);
    const [imgReconciled, setImgReconciled] = useState(false);
    const [vidReconciled, setVidReconciled] = useState(false);
    const [decReconciled, setDecReconciled] = useState(false);

    // Sync activeChatId & active profile ID into persisted session when changed
    useEffect(() => {
        if (isMultiplayerClient || !interactionDataId) return;
        const store = useRuntimeStore.getState();
        if (store.session.activeChatId !== interactionDataId) {
            void store.updateSession({ activeChatId: interactionDataId });
        }
    }, [interactionDataId, isMultiplayerClient]);

    useEffect(() => {
        if (isMultiplayerClient || !activeInteractionProfileId) return;
        const store = useRuntimeStore.getState();
        if (store.session.selectedProfileId !== activeInteractionProfileId) {
            void store.updateSession({ selectedProfileId: activeInteractionProfileId });
        }
    }, [activeInteractionProfileId, isMultiplayerClient]);

    // ─── Synchronize Active Strategy Objects from Selected Strategy IDs ───
    useEffect(() => {
        if (!selectedLanguageModelStrategyId) {
            if (activeLanguageModelStrategy !== null) setActiveLanguageModelStrategy(null);
            return;
        }
        if (!isReady) return;
        const strategy = allLanguageModelStrategies.find((s) => s.id === selectedLanguageModelStrategyId);
        if (!strategy) {
            void useRuntimeStore.getState().updateSession({ selectedLanguageModelStrategyId: null });
            setActiveLanguageModelStrategy(null);
            return;
        }
        if (activeLanguageModelStrategy !== strategy) {
            setActiveLanguageModelStrategy(strategy);
        }
    }, [isReady, selectedLanguageModelStrategyId, allLanguageModelStrategies, activeLanguageModelStrategy, setActiveLanguageModelStrategy]);

    useEffect(() => {
        if (!selectedTextToSpeechModelStrategyId) {
            if (activeTextToSpeechModelStrategy !== null) setActiveTextToSpeechModelStrategy(null);
            return;
        }
        if (!isReady) return;
        const strategy = allTextToSpeechModelStrategies.find((s) => s.id === selectedTextToSpeechModelStrategyId);
        if (!strategy) {
            void useRuntimeStore.getState().updateSession({ selectedTextToSpeechModelStrategyId: null });
            setActiveTextToSpeechModelStrategy(null);
            return;
        }
        if (activeTextToSpeechModelStrategy !== strategy) {
            setActiveTextToSpeechModelStrategy(strategy);
        }
    }, [isReady, selectedTextToSpeechModelStrategyId, allTextToSpeechModelStrategies, activeTextToSpeechModelStrategy, setActiveTextToSpeechModelStrategy]);

    useEffect(() => {
        if (!selectedSpeechToTextModelStrategyId) {
            if (activeSpeechToTextModelStrategy !== null) setActiveSpeechToTextModelStrategy(null);
            return;
        }
        if (!isReady) return;
        const strategy = allSpeechToTextModelStrategies.find((s) => s.id === selectedSpeechToTextModelStrategyId);
        if (!strategy) {
            void useRuntimeStore.getState().updateSession({ selectedSpeechToTextModelStrategyId: null });
            setActiveSpeechToTextModelStrategy(null);
            return;
        }
        if (activeSpeechToTextModelStrategy !== strategy) {
            setActiveSpeechToTextModelStrategy(strategy);
        }
    }, [isReady, selectedSpeechToTextModelStrategyId, allSpeechToTextModelStrategies, activeSpeechToTextModelStrategy, setActiveSpeechToTextModelStrategy]);

    useEffect(() => {
        if (!selectedImageGenerationModelStrategyId) {
            if (activeImageGenerationModelStrategy !== null) setActiveImageGenerationModelStrategy(null);
            return;
        }
        if (!isReady) return;
        const strategy = allImageGenerationModelStrategies.find((s) => s.id === selectedImageGenerationModelStrategyId);
        if (!strategy) {
            void useRuntimeStore.getState().updateSession({ selectedImageGenerationModelStrategyId: null });
            setActiveImageGenerationModelStrategy(null);
            return;
        }
        if (activeImageGenerationModelStrategy !== strategy) {
            setActiveImageGenerationModelStrategy(strategy);
        }
    }, [isReady, selectedImageGenerationModelStrategyId, allImageGenerationModelStrategies, activeImageGenerationModelStrategy, setActiveImageGenerationModelStrategy]);

    useEffect(() => {
        if (!selectedVideoGenerationModelStrategyId) {
            if (activeVideoGenerationModelStrategy !== null) setActiveVideoGenerationModelStrategy(null);
            return;
        }
        if (!isReady) return;
        const strategy = allVideoGenerationModelStrategies.find((s) => s.id === selectedVideoGenerationModelStrategyId);
        if (!strategy) {
            void useRuntimeStore.getState().updateSession({ selectedVideoGenerationModelStrategyId: null });
            setActiveVideoGenerationModelStrategy(null);
            return;
        }
        if (activeVideoGenerationModelStrategy !== strategy) {
            setActiveVideoGenerationModelStrategy(strategy);
        }
    }, [isReady, selectedVideoGenerationModelStrategyId, allVideoGenerationModelStrategies, activeVideoGenerationModelStrategy, setActiveVideoGenerationModelStrategy]);

    useEffect(() => {
        if (!selectedDecisionModelStrategyId) {
            if (activeDecisionModelStrategy !== null) setActiveDecisionModelStrategy(null);
            return;
        }
        if (!isReady) return;
        const strategy = allDecisionModelStrategies.find((s) => s.id === selectedDecisionModelStrategyId);
        if (!strategy) {
            void useRuntimeStore.getState().updateSession({ selectedDecisionModelStrategyId: null });
            setActiveDecisionModelStrategy(null);
            return;
        }
        if (activeDecisionModelStrategy !== strategy) {
            setActiveDecisionModelStrategy(strategy);
        }
    }, [isReady, selectedDecisionModelStrategyId, allDecisionModelStrategies, activeDecisionModelStrategy, setActiveDecisionModelStrategy]);

    // ─── VRAM Reconciler Across All 6 Modalities ───
    useEffect(() => {
        if (!sessionLoaded || !isReady || isMultiplayerClient) return;
        const allowedIds = selectedLanguageModelStrategyId
            ? allLanguageModelStrategies.find((s) => s.id === selectedLanguageModelStrategyId)?.languageModelIds || []
            : selectedLanguageModelId
              ? [selectedLanguageModelId]
              : [];
        const key = allowedIds.slice().sort().join(',');
        if (prevLanguageReconcileKey.current === key) return;
        prevLanguageReconcileKey.current = key;
        void reconcileCategoryServerModels('language_models', 'language', allowedIds).finally(() => {
            setLmReconciled(true);
        });
    }, [sessionLoaded, isReady, isMultiplayerClient, selectedLanguageModelId, selectedLanguageModelStrategyId, allLanguageModelStrategies]);

    useEffect(() => {
        if (!sessionLoaded || !isReady || isMultiplayerClient) return;
        const allowedIds = selectedTextToSpeechModelStrategyId
            ? allTextToSpeechModelStrategies.find((s) => s.id === selectedTextToSpeechModelStrategyId)?.textToSpeechModelIds || []
            : selectedTextToSpeechModelId
              ? [selectedTextToSpeechModelId]
              : [];
        const key = allowedIds.slice().sort().join(',');
        if (prevTtsReconcileKey.current === key) return;
        prevTtsReconcileKey.current = key;
        void reconcileCategoryServerModels('text_to_speech_models', 'textToSpeech', allowedIds).finally(() => {
            setTtsReconciled(true);
        });
    }, [sessionLoaded, isReady, isMultiplayerClient, selectedTextToSpeechModelId, selectedTextToSpeechModelStrategyId, allTextToSpeechModelStrategies]);

    useEffect(() => {
        if (!sessionLoaded || !isReady || isMultiplayerClient) return;
        const allowedIds = selectedSpeechToTextModelStrategyId
            ? allSpeechToTextModelStrategies.find((s) => s.id === selectedSpeechToTextModelStrategyId)?.speechToTextModelIds || []
            : selectedSpeechToTextModelId
              ? [selectedSpeechToTextModelId]
              : [];
        const key = allowedIds.slice().sort().join(',');
        if (prevSttReconcileKey.current === key) return;
        prevSttReconcileKey.current = key;
        void reconcileCategoryServerModels('speech_to_text_models', 'speechToText', allowedIds).finally(() => {
            setSttReconciled(true);
        });
    }, [sessionLoaded, isReady, isMultiplayerClient, selectedSpeechToTextModelId, selectedSpeechToTextModelStrategyId, allSpeechToTextModelStrategies]);

    useEffect(() => {
        if (!sessionLoaded || !isReady || isMultiplayerClient) return;
        const allowedIds = selectedImageGenerationModelStrategyId
            ? allImageGenerationModelStrategies.find((s) => s.id === selectedImageGenerationModelStrategyId)?.imageGenerationModelIds || []
            : selectedImageGenerationModelId
              ? [selectedImageGenerationModelId]
              : [];
        const key = allowedIds.slice().sort().join(',');
        if (prevImageReconcileKey.current === key) return;
        prevImageReconcileKey.current = key;
        void reconcileCategoryServerModels('image_generation_models', 'imageGeneration', allowedIds).finally(() => {
            setImgReconciled(true);
        });
    }, [sessionLoaded, isReady, isMultiplayerClient, selectedImageGenerationModelId, selectedImageGenerationModelStrategyId, allImageGenerationModelStrategies]);

    useEffect(() => {
        if (!sessionLoaded || !isReady || isMultiplayerClient) return;
        const allowedIds = selectedVideoGenerationModelStrategyId
            ? allVideoGenerationModelStrategies.find((s) => s.id === selectedVideoGenerationModelStrategyId)?.videoGenerationModelIds || []
            : selectedVideoGenerationModelId
              ? [selectedVideoGenerationModelId]
              : [];
        const key = allowedIds.slice().sort().join(',');
        if (prevVideoReconcileKey.current === key) return;
        prevVideoReconcileKey.current = key;
        void reconcileCategoryServerModels('video_generation_models', 'videoGeneration', allowedIds).finally(() => {
            setVidReconciled(true);
        });
    }, [sessionLoaded, isReady, isMultiplayerClient, selectedVideoGenerationModelId, selectedVideoGenerationModelStrategyId, allVideoGenerationModelStrategies]);

    useEffect(() => {
        if (!sessionLoaded || !isReady || isMultiplayerClient) return;
        const allowedIds = selectedDecisionModelStrategyId
            ? allDecisionModelStrategies.find((s) => s.id === selectedDecisionModelStrategyId)?.decisionModelIds || []
            : selectedDecisionModelId
              ? [selectedDecisionModelId]
              : [];
        const key = allowedIds.slice().sort().join(',');
        if (prevDecisionReconcileKey.current === key) return;
        prevDecisionReconcileKey.current = key;
        void reconcileCategoryServerModels('decision_models', 'decision', allowedIds).finally(() => {
            setDecReconciled(true);
        });
    }, [sessionLoaded, isReady, isMultiplayerClient, selectedDecisionModelId, selectedDecisionModelStrategyId, allDecisionModelStrategies]);

    // ─── Clear Stopped Local Models Only After Initial Reconcile ───
    useEffect(() => {
        if (!lmReconciled || !isReady || !selectedLanguageModelId) return;
        if (selectedLanguageModelId.startsWith('borrowed-')) return;
        const model = allLanguageModels.find((m) => m.id === selectedLanguageModelId);
        if (!model) {
            setSelectedLanguageModelId(null);
            return;
        }
        const isCloud = Boolean(model.apiKey) && Boolean(model.backend) && lmCloudBackends.includes(model.backend as cloudBackend);
        if (!isCloud && !runningLanguageModels[selectedLanguageModelId]?.isRunning) {
            setSelectedLanguageModelId(null);
        }
    }, [lmReconciled, isReady, selectedLanguageModelId, allLanguageModels, runningLanguageModels, setSelectedLanguageModelId]);

    useEffect(() => {
        if (!ttsReconciled || !isReady || !setSelectedTextToSpeechModelId || !selectedTextToSpeechModelId) return;
        const model = allTextToSpeechModels.find((m) => m.id === selectedTextToSpeechModelId);
        if (!model) {
            setSelectedTextToSpeechModelId(null);
            return;
        }
        const isCloudOrClient =
            (Boolean(model.apiKey) && Boolean(model.backend) && ttsCloudBackends.includes(model.backend as cloudBackend)) ||
            (model.backend === 'Transformers' && !model.apiKey) ||
            model.backend === 'Other';
        if (!isCloudOrClient && !runningTextToSpeechModels[selectedTextToSpeechModelId]?.isRunning) {
            setSelectedTextToSpeechModelId(null);
        }
    }, [ttsReconciled, isReady, selectedTextToSpeechModelId, allTextToSpeechModels, runningTextToSpeechModels, setSelectedTextToSpeechModelId]);

    useEffect(() => {
        if (!sttReconciled || !isReady || !setSelectedSpeechToTextModelId || !selectedSpeechToTextModelId) return;
        const model = allSpeechToTextModels.find((m) => m.id === selectedSpeechToTextModelId);
        if (!model) {
            setSelectedSpeechToTextModelId(null);
            return;
        }
        const isCloudOrClient =
            (Boolean(model.apiKey) && Boolean(model.backend) && sttCloudBackends.includes(model.backend as cloudBackend)) ||
            (model.backend === 'Transformers' && !model.apiKey) ||
            model.backend === 'Other';
        if (!isCloudOrClient && !runningSpeechToTextModels[selectedSpeechToTextModelId]?.isRunning) {
            setSelectedSpeechToTextModelId(null);
        }
    }, [sttReconciled, isReady, selectedSpeechToTextModelId, allSpeechToTextModels, runningSpeechToTextModels, setSelectedSpeechToTextModelId]);

    useEffect(() => {
        if (!imgReconciled || !isReady || !setSelectedImageGenerationModelId || !selectedImageGenerationModelId) return;
        const model = allImageGenerationModels.find((m) => m.id === selectedImageGenerationModelId);
        if (!model) {
            setSelectedImageGenerationModelId(null);
            return;
        }
        const isCloud = Boolean(model.apiKey) && Boolean(model.backend) && imageCloudBackends.includes(model.backend as cloudBackend);
        if (!isCloud && !runningImageGenerationModels[selectedImageGenerationModelId]?.isRunning) {
            setSelectedImageGenerationModelId(null);
        }
    }, [imgReconciled, isReady, selectedImageGenerationModelId, allImageGenerationModels, runningImageGenerationModels, setSelectedImageGenerationModelId]);

    useEffect(() => {
        if (!vidReconciled || !isReady || !setSelectedVideoGenerationModelId || !selectedVideoGenerationModelId) return;
        const model = allVideoGenerationModels.find((m) => m.id === selectedVideoGenerationModelId);
        if (!model) {
            setSelectedVideoGenerationModelId(null);
            return;
        }
        const isCloud =
            Boolean(model.apiKey) ||
            (Boolean(model.backend) && lmCloudBackends.includes(model.backend as cloudBackend));
        if (!isCloud && !runningVideoGenerationModels[selectedVideoGenerationModelId]?.isRunning) {
            setSelectedVideoGenerationModelId(null);
        }
    }, [vidReconciled, isReady, selectedVideoGenerationModelId, allVideoGenerationModels, runningVideoGenerationModels, setSelectedVideoGenerationModelId]);

    useEffect(() => {
        if (!decReconciled || !isReady || !setSelectedDecisionModelId || !selectedDecisionModelId) return;
        const model = allDecisionModels.find((m) => m.id === selectedDecisionModelId);
        if (!model) {
            setSelectedDecisionModelId(null);
            return;
        }
        const isCloud =
            (Boolean(model.apiKey) && Boolean(model.backend) && lmCloudBackends.includes(model.backend as cloudBackend)) ||
            model.backend === 'Other';
        if (!isCloud && !runningDecisionModels[selectedDecisionModelId]?.isRunning) {
            setSelectedDecisionModelId(null);
        }
    }, [decReconciled, isReady, selectedDecisionModelId, allDecisionModels, runningDecisionModels, setSelectedDecisionModelId]);

    // ─── Apply Default Selected Character ───
    useEffect(() => {
        if (isMultiplayerClient || !selectedCharacterId || allCharacters.length === 0) return;

        const defaultChar = allCharacters.find((c) => c.id === selectedCharacterId);
        if (!defaultChar) return;

        const store = useRuntimeStore.getState();
        const existingProtagonist = store.localProtagonist;
        const activeParticipant = store.interactionData?.participants.find((p) => p.id === selectedCharacterId);

        if (activeParticipant) {
            if (existingProtagonist?.id !== selectedCharacterId) {
                setSelectedCharacter(activeParticipant);
            }
            return;
        }

        if (
            existingProtagonist &&
            existingProtagonist.id === selectedCharacterId &&
            existingProtagonist.lastUpdatedTimestamp === defaultChar.lastUpdatedTimestamp
        ) {
            return;
        }

        let cancelled = false;
        (async () => {
            const fullChar = await loadFullCharacter(selectedCharacterId);
            if (!cancelled) {
                setSelectedCharacter(fullChar || defaultChar);
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [selectedCharacterId, allCharacters, loadFullCharacter, setSelectedCharacter, isMultiplayerClient]);

    // ─── Resolve Selected Model Objects (Injecting `_runtimePort` for Local Models) ───
    useEffect(() => {
        const currentStored = useRuntimeStore.getState().selectedLanguageModel;
        if (selectedLanguageModelId && runningLanguageModels[selectedLanguageModelId]?.isRunning) {
            const foundModel = allLanguageModels.find((m) => m.id === selectedLanguageModelId);
            const portNumber = runningLanguageModels[selectedLanguageModelId].port;
            if (foundModel && portNumber) {
                if (
                    currentStored?.id === foundModel.id &&
                    (currentStored.parameters as Record<string, unknown> | undefined)?._runtimePort === portNumber
                ) {
                    return;
                }
                setSelectedGlobalModel({
                    ...foundModel,
                    parameters: { ...foundModel.parameters, _runtimePort: portNumber },
                });
                return;
            }
        } else if (selectedLanguageModelId) {
            const foundModel = allLanguageModels.find((m) => m.id === selectedLanguageModelId) || null;
            if (currentStored?.id === foundModel?.id) return;
            setSelectedGlobalModel(foundModel);
            return;
        }
        if (currentStored !== null && !selectedLanguageModelId) {
            setSelectedGlobalModel(null);
        }
    }, [selectedLanguageModelId, runningLanguageModels, allLanguageModels, setSelectedGlobalModel]);

    useEffect(() => {
        const ttsEngine = getTextToSpeechModelEngine();
        ttsEngine.setRunningModels(runningTextToSpeechModels);
        const currentStored = useRuntimeStore.getState().selectedTextToSpeechModel;

        if (selectedTextToSpeechModelId && runningTextToSpeechModels[selectedTextToSpeechModelId]?.isRunning) {
            const foundModel = allTextToSpeechModels.find((m) => m.id === selectedTextToSpeechModelId) || null;
            const portNumber = runningTextToSpeechModels[selectedTextToSpeechModelId].port;
            ttsEngine.setContext(foundModel, portNumber);
            if (
                currentStored?.id === foundModel?.id &&
                (currentStored?.parameters as Record<string, unknown> | undefined)?._runtimePort === portNumber
            ) {
                return;
            }
            setSelectedGlobalTextToSpeechModel(
                foundModel && portNumber
                    ? { ...foundModel, parameters: { ...foundModel.parameters, _runtimePort: portNumber } }
                    : foundModel
                      ? { ...foundModel }
                      : null,
            );
        } else if (selectedTextToSpeechModelId) {
            const foundModel = allTextToSpeechModels.find((m) => m.id === selectedTextToSpeechModelId) || null;
            ttsEngine.setContext(foundModel);
            if (currentStored?.id === foundModel?.id) return;
            setSelectedGlobalTextToSpeechModel(foundModel);
        } else {
            if (!activeTextToSpeechModelStrategy) {
                ttsEngine.setContext(null);
            }
            if (currentStored !== null) {
                setSelectedGlobalTextToSpeechModel(null);
            }
        }
    }, [selectedTextToSpeechModelId, activeTextToSpeechModelStrategy, runningTextToSpeechModels, allTextToSpeechModels, setSelectedGlobalTextToSpeechModel]);

    useEffect(() => {
        const sttEngine = getSpeechToTextModelEngine();
        sttEngine.setRunningModels(runningSpeechToTextModels);
        const currentStored = useRuntimeStore.getState().selectedSpeechToTextModel;

        if (selectedSpeechToTextModelId && runningSpeechToTextModels[selectedSpeechToTextModelId]?.isRunning) {
            const foundModel = allSpeechToTextModels.find((m) => m.id === selectedSpeechToTextModelId) || null;
            const portNumber = runningSpeechToTextModels[selectedSpeechToTextModelId].port;
            sttEngine.setContext(foundModel, portNumber);
            if (
                currentStored?.id === foundModel?.id &&
                (currentStored?.parameters as Record<string, unknown> | undefined)?._runtimePort === portNumber
            ) {
                return;
            }
            setSelectedGlobalSpeechToTextModel(
                foundModel && portNumber
                    ? { ...foundModel, parameters: { ...foundModel.parameters, _runtimePort: portNumber } }
                    : foundModel
                      ? { ...foundModel }
                      : null,
            );
        } else if (selectedSpeechToTextModelId) {
            const foundModel = allSpeechToTextModels.find((m) => m.id === selectedSpeechToTextModelId) || null;
            sttEngine.setContext(foundModel);
            if (currentStored?.id === foundModel?.id) return;
            setSelectedGlobalSpeechToTextModel(foundModel);
        } else {
            if (!activeSpeechToTextModelStrategy) {
                sttEngine.setContext(null);
            }
            if (currentStored !== null) {
                setSelectedGlobalSpeechToTextModel(null);
            }
        }
    }, [selectedSpeechToTextModelId, activeSpeechToTextModelStrategy, runningSpeechToTextModels, allSpeechToTextModels, setSelectedGlobalSpeechToTextModel]);

    useEffect(() => {
        const currentStored = useRuntimeStore.getState().selectedImageGenerationModel;

        if (selectedImageGenerationModelId && runningImageGenerationModels[selectedImageGenerationModelId]?.isRunning) {
            const foundModel = allImageGenerationModels.find((m) => m.id === selectedImageGenerationModelId);
            const portNumber = runningImageGenerationModels[selectedImageGenerationModelId].port;
            if (foundModel && portNumber) {
                if (
                    currentStored?.id === foundModel.id &&
                    (currentStored?.parameters as Record<string, unknown> | undefined)?._runtimePort === portNumber
                ) {
                    return;
                }
                setSelectedGlobalImageGenerationModel({
                    ...foundModel,
                    parameters: { ...foundModel.parameters, _runtimePort: portNumber },
                });
                return;
            }
        } else if (selectedImageGenerationModelId) {
            const found = allImageGenerationModels.find((m) => m.id === selectedImageGenerationModelId) || null;
            if (currentStored?.id === found?.id) return;
            setSelectedGlobalImageGenerationModel(found);
            return;
        }

        if (currentStored !== null && !selectedImageGenerationModelId) {
            setSelectedGlobalImageGenerationModel(null);
        }
    }, [selectedImageGenerationModelId, runningImageGenerationModels, allImageGenerationModels, setSelectedGlobalImageGenerationModel]);

    useEffect(() => {
        const currentStored = useRuntimeStore.getState().selectedVideoGenerationModel;

        if (selectedVideoGenerationModelId && runningVideoGenerationModels[selectedVideoGenerationModelId]?.isRunning) {
            const foundModel = allVideoGenerationModels.find((m) => m.id === selectedVideoGenerationModelId);
            if (foundModel) {
                if (currentStored?.id === foundModel.id) return;
                setSelectedGlobalVideoGenerationModel({ ...foundModel });
                return;
            }
        } else if (selectedVideoGenerationModelId) {
            const found = allVideoGenerationModels.find((m) => m.id === selectedVideoGenerationModelId) || null;
            if (currentStored?.id === found?.id) return;
            setSelectedGlobalVideoGenerationModel(found);
            return;
        }

        if (currentStored !== null && !selectedVideoGenerationModelId) {
            setSelectedGlobalVideoGenerationModel(null);
        }
    }, [selectedVideoGenerationModelId, runningVideoGenerationModels, allVideoGenerationModels, setSelectedGlobalVideoGenerationModel]);

    useEffect(() => {
        const currentStored = useRuntimeStore.getState().selectedDecisionModel;

        if (selectedDecisionModelId && runningDecisionModels[selectedDecisionModelId]?.isRunning) {
            const foundModel = allDecisionModels.find((m) => m.id === selectedDecisionModelId);
            if (foundModel) {
                if (currentStored?.id === foundModel.id) return;
                setSelectedGlobalDecisionModel({ ...foundModel });
                return;
            }
        } else if (selectedDecisionModelId) {
            const found = allDecisionModels.find((m) => m.id === selectedDecisionModelId) || null;
            if (currentStored?.id === found?.id) return;
            setSelectedGlobalDecisionModel(found);
            return;
        }

        if (currentStored !== null && !selectedDecisionModelId) {
            setSelectedGlobalDecisionModel(null);
        }
    }, [selectedDecisionModelId, runningDecisionModels, allDecisionModels, setSelectedGlobalDecisionModel]);

    // ─── Initialize / Update All 6 Strategy Engines ───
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
                loadLocalModelForLanguageModelStrategyEngine,
            );
        }
    }, [activeLanguageModelStrategy, modelUsageData, allLanguageModels, runningLanguageModels, loadLocalModelForLanguageModelStrategyEngine]);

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
                loadLocalModelForTextToSpeechModelStrategyEngine,
            );
        }
    }, [activeTextToSpeechModelStrategy, modelUsageData, allTextToSpeechModels, runningTextToSpeechModels, loadLocalModelForTextToSpeechModelStrategyEngine]);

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
                loadLocalModelForSpeechToTextModelStrategyEngine,
            );
        }
    }, [activeSpeechToTextModelStrategy, modelUsageData, allSpeechToTextModels, runningSpeechToTextModels, loadLocalModelForSpeechToTextModelStrategyEngine]);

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
                loadLocalModelForImageGenerationModelStrategyEngine,
            );
        }
    }, [activeImageGenerationModelStrategy, modelUsageData, allImageGenerationModels, runningImageGenerationModels, loadLocalModelForImageGenerationModelStrategyEngine]);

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
                loadLocalModelForVideoGenerationModelStrategyEngine,
            );
        }
    }, [activeVideoGenerationModelStrategy, modelUsageData, allVideoGenerationModels, runningVideoGenerationModels, loadLocalModelForVideoGenerationModelStrategyEngine]);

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
                loadLocalModelForDecisionModelStrategyEngine,
            );
        }
    }, [activeDecisionModelStrategy, modelUsageData, allDecisionModels, runningDecisionModels, loadLocalModelForDecisionModelStrategyEngine]);
}