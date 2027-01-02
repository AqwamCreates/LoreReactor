// src/frontend_src/hooks/useModelRuntimeManager.ts

import { useEffect, useRef, useCallback, useMemo } from 'react';
import type {
    cloudBackend,
    DecisionModel,
    ImageGenerationModel,
    LanguageModel,
    SpeechToTextModel,
    TextToSpeechModel,
    VideoGenerationModel,
} from '../types';
import { useToast } from '../contexts/ToastContext';
import { localAddress, localURL } from '../../configurations';
import { cloudBackends as lmCloudBackends } from '../dictionaries/languageModelInformation';
import { cloudBackends as ttsCloudBackends } from '../dictionaries/textToSpeechModelInformation';
import { cloudBackends as sttCloudBackends } from '../dictionaries/speechToTextModelInformation';
import { cloudBackends as imageCloudBackends } from '../dictionaries/imageGenerationModelInformation';
import {
    buildModelLoadArguments,
    buildImageGenerationModelLoadArguments,
} from '../utilities/modelLoadArguments';
import { isServerAvailable } from '../utilities/serverAvailability';
import {
    useRuntimeStore,
    type ModelRuntimeKind,
    type ModelRuntimeStatus,
    type RuntimeStoreState,
} from './useRuntimeStore';

// =============================================================================
// TYPES & PER-KIND CONFIGURATION
// =============================================================================

export interface RuntimeProcessStatus extends ModelRuntimeStatus {
    isLoadInFlight?: boolean;
}

interface ActiveServerModel {
    id: string;
    port?: number;
    status?: 'starting' | 'ready' | 'error';
    backend?: string;
}

interface LlamaSlot {
    busy?: boolean;
    processing?: boolean;
}

type AnyModelEntity =
    | LanguageModel
    | TextToSpeechModel
    | SpeechToTextModel
    | ImageGenerationModel
    | VideoGenerationModel
    | DecisionModel;

export interface ModelCollectionMap {
    language: LanguageModel;
    textToSpeech: TextToSpeechModel;
    speechToText: SpeechToTextModel;
    imageGeneration: ImageGenerationModel;
    videoGeneration: VideoGenerationModel;
    decision: DecisionModel;
}

type IdleProbeMode = 'llamaSlots' | 'healthEndpoint' | 'statusReady';

interface ModelKindConfig<K extends ModelRuntimeKind = ModelRuntimeKind> {
    kind: K;
    collection: {
        language: 'languageModels';
        textToSpeech: 'textToSpeechModels';
        speechToText: 'speechToTextModels';
        imageGeneration: 'imageGenerationModels';
        videoGeneration: 'videoGenerationModels';
        decision: 'decisionModels';
    }[K];
    endpoint: string;
    label: string;
    defaultBackend?: string;
    strategyDisallowedBackends?: readonly string[];
    idleProbe: IdleProbeMode;
    classifyNonLocal: (
        model: ModelCollectionMap[K],
    ) => { nonLocal: false } | { nonLocal: true; prefix: string } | { error: string };
    buildArgs: (model: ModelCollectionMap[K]) => string[];
    getCatalog: (state: RuntimeStoreState) => ModelCollectionMap[K][];
    getSelectedId: (state: RuntimeStoreState) => string | null;
    setSelectedId: (state: RuntimeStoreState, id: string | null) => void;
    deactivateStrategy: (state: RuntimeStoreState) => void;
    getStrategyModelIds: (state: RuntimeStoreState) => string[] | undefined;
}

const MODEL_KIND_ORDER: readonly ModelRuntimeKind[] = [
    'language',
    'textToSpeech',
    'speechToText',
    'imageGeneration',
    'videoGeneration',
    'decision',
] as const;

const MODEL_CONFIGS: { [K in ModelRuntimeKind]: ModelKindConfig<K> } = {
    language: {
        kind: 'language',
        collection: 'languageModels',
        endpoint: 'language_models',
        label: 'Language model',
        idleProbe: 'llamaSlots',
        classifyNonLocal: (m) => {
            const isCloud =
                Boolean(m.apiKey) &&
                Boolean(m.backend) &&
                lmCloudBackends.includes(m.backend as cloudBackend);
            return isCloud ? { nonLocal: true, prefix: 'Cloud language model' } : { nonLocal: false };
        },
        buildArgs: (m) => buildModelLoadArguments(m),
        getCatalog: (s) => s.assets.languageModels,
        getSelectedId: (s) => s.selectedLanguageModelId,
        setSelectedId: (s, id) => s.setSelectedLanguageModelId(id),
        deactivateStrategy: (s) => {
            s.setActiveLanguageModelStrategy(null);
            s.setSelectedLanguageModelStrategyId(null);
        },
        getStrategyModelIds: (s) => s.activeLanguageModelStrategy?.languageModelIds,
    },

    textToSpeech: {
        kind: 'textToSpeech',
        collection: 'textToSpeechModels',
        endpoint: 'text_to_speech_models',
        label: 'Text to Speech model',
        strategyDisallowedBackends: ['Transformers', 'Other'],
        idleProbe: 'healthEndpoint',
        classifyNonLocal: (m) => {
            const isCloud =
                Boolean(m.apiKey) &&
                Boolean(m.backend) &&
                ttsCloudBackends.includes(m.backend as cloudBackend);
            const isClientTransformers = m.backend === 'Transformers' && !m.apiKey;
            if (isClientTransformers) {
                return { nonLocal: true, prefix: 'In-browser Text to Speech model' };
            }
            if (isCloud) {
                return { nonLocal: true, prefix: 'Cloud Text to Speech model' };
            }
            return { nonLocal: false };
        },
        buildArgs: (m) => (m.backend === 'Llama.cpp' ? buildModelLoadArguments(m) : []),
        getCatalog: (s) => s.assets.textToSpeechModels,
        getSelectedId: (s) => s.selectedTextToSpeechModelId,
        setSelectedId: (s, id) => s.setSelectedTextToSpeechModelId(id),
        deactivateStrategy: (s) => {
            s.setActiveTextToSpeechModelStrategy(null);
            s.setSelectedTextToSpeechModelStrategyId(null);
        },
        getStrategyModelIds: (s) => s.activeTextToSpeechModelStrategy?.textToSpeechModelIds,
    },

    speechToText: {
        kind: 'speechToText',
        collection: 'speechToTextModels',
        endpoint: 'speech_to_text_models',
        label: 'Speech to Text model',
        strategyDisallowedBackends: ['Transformers', 'Other'],
        idleProbe: 'healthEndpoint',
        classifyNonLocal: (m) => {
            const isCloud =
                Boolean(m.apiKey) &&
                Boolean(m.backend) &&
                sttCloudBackends.includes(m.backend as cloudBackend);
            const isClientTransformers = m.backend === 'Transformers' && !m.apiKey;
            if (isClientTransformers) {
                return { nonLocal: true, prefix: 'In-browser Speech to Text model' };
            }
            if (isCloud) {
                return { nonLocal: true, prefix: 'Cloud Speech to Text model' };
            }
            return { nonLocal: false };
        },
        buildArgs: (m) => (m.backend === 'Llama.cpp' ? buildModelLoadArguments(m) : []),
        getCatalog: (s) => s.assets.speechToTextModels,
        getSelectedId: (s) => s.selectedSpeechToTextModelId,
        setSelectedId: (s, id) => s.setSelectedSpeechToTextModelId(id),
        deactivateStrategy: (s) => {
            s.setActiveSpeechToTextModelStrategy(null);
            s.setSelectedSpeechToTextModelStrategyId(null);
        },
        getStrategyModelIds: (s) => s.activeSpeechToTextModelStrategy?.speechToTextModelIds,
    },

    imageGeneration: {
        kind: 'imageGeneration',
        collection: 'imageGenerationModels',
        endpoint: 'image_generation_models',
        label: 'Image model',
        defaultBackend: 'stable-diffusion.cpp',
        idleProbe: 'statusReady',
        classifyNonLocal: (m) => {
            const isCloud =
                Boolean(m.apiKey) &&
                Boolean(m.backend) &&
                imageCloudBackends.includes(m.backend as cloudBackend);
            return isCloud ? { nonLocal: true, prefix: 'Cloud image model' } : { nonLocal: false };
        },
        buildArgs: (m) => buildImageGenerationModelLoadArguments(m),
        getCatalog: (s) => s.assets.imageGenerationModels,
        getSelectedId: (s) => s.selectedImageGenerationModelId,
        setSelectedId: (s, id) => s.setSelectedImageGenerationModelId(id),
        deactivateStrategy: (s) => {
            s.setActiveImageGenerationModelStrategy(null);
            s.setSelectedImageGenerationModelStrategyId(null);
        },
        getStrategyModelIds: (s) => s.activeImageGenerationModelStrategy?.imageGenerationModelIds,
    },

    videoGeneration: {
        kind: 'videoGeneration',
        collection: 'videoGenerationModels',
        endpoint: 'video_generation_models',
        label: 'Video model',
        idleProbe: 'statusReady',
        classifyNonLocal: (m) => {
            const isCloud =
                Boolean(m.apiKey) ||
                (Boolean(m.backend) && lmCloudBackends.includes(m.backend as cloudBackend));
            return isCloud ? { nonLocal: true, prefix: 'Cloud video model' } : { nonLocal: false };
        },
        buildArgs: () => [],
        getCatalog: (s) => s.assets.videoGenerationModels,
        getSelectedId: (s) => s.selectedVideoGenerationModelId,
        setSelectedId: (s, id) => s.setSelectedVideoGenerationModelId(id),
        deactivateStrategy: (s) => {
            s.setActiveVideoGenerationModelStrategy(null);
            s.setSelectedVideoGenerationModelStrategyId(null);
        },
        getStrategyModelIds: (s) => s.activeVideoGenerationModelStrategy?.videoGenerationModelIds,
    },

    decision: {
        kind: 'decision',
        collection: 'decisionModels',
        endpoint: 'decision_models',
        label: 'Decision model',
        strategyDisallowedBackends: ['Other'],
        idleProbe: 'llamaSlots',
        classifyNonLocal: (m) => {
            const isCloudBackend =
                Boolean(m.backend) && lmCloudBackends.includes(m.backend as cloudBackend);
            const isCloudDecision = (Boolean(m.apiKey) && isCloudBackend) || m.backend === 'Other';
            if (isCloudBackend && !isCloudDecision) {
                return { error: `Cloud decision model ${m.name} requires an API key` };
            }
            return isCloudDecision
                ? { nonLocal: true, prefix: 'Cloud decision model' }
                : { nonLocal: false };
        },
        buildArgs: (m) => (m.backend === 'Llama.cpp' ? buildModelLoadArguments(m) : []),
        getCatalog: (s) => s.assets.decisionModels,
        getSelectedId: (s) => s.selectedDecisionModelId,
        setSelectedId: (s, id) => s.setSelectedDecisionModelId(id),
        deactivateStrategy: (s) => {
            s.setActiveDecisionModelStrategy(null);
            s.setSelectedDecisionModelStrategyId(null);
        },
        getStrategyModelIds: (s) => s.activeDecisionModelStrategy?.decisionModelIds,
    },
};

// =============================================================================
// UNIFIED HOOK
// =============================================================================

export function useModelRuntimeManager() {
    const { addToast } = useToast();
    const addToastRef = useRef(addToast);
    useEffect(() => {
        addToastRef.current = addToast;
    }, [addToast]);

    // Minimal subscriptions: `useSessionEffects` owns resolving `selected*Model` + `_runtimePort`
    const isReady = useRuntimeStore((s) => s.isReady);
    const modelRuntime = useRuntimeStore((s) => s.modelRuntime);

    // Per-kind tracking refs for in-flight loads and one-time idle notifications
    const loadingIdsRef = useRef<Record<ModelRuntimeKind, Set<string>>>({
        language: new Set(),
        textToSpeech: new Set(),
        speechToText: new Set(),
        imageGeneration: new Set(),
        videoGeneration: new Set(),
        decision: new Set(),
    });

    const idleNotifiedRef = useRef<Record<ModelRuntimeKind, Set<string>>>({
        language: new Set(),
        textToSpeech: new Set(),
        speechToText: new Set(),
        imageGeneration: new Set(),
        videoGeneration: new Set(),
        decision: new Set(),
    });

    const updateKindStatuses = useCallback(
        (
            kind: ModelRuntimeKind,
            updater:
                | Record<string, RuntimeProcessStatus>
                | ((prev: Record<string, RuntimeProcessStatus>) => Record<string, RuntimeProcessStatus>),
        ) => {
            const current = (useRuntimeStore.getState().modelRuntime[kind] ?? {}) as Record<
                string,
                RuntimeProcessStatus
            >;
            const next = typeof updater === 'function' ? updater(current) : updater;
            useRuntimeStore.getState().replaceModelRuntimeStatuses(kind, next);
        },
        [],
    );

    const fetchKindStatus = useCallback(
        async (
            kind: ModelRuntimeKind,
            options?: { force?: boolean; silent?: boolean },
        ) => {
            const force = options?.force ?? false;
            const silent = options?.silent ?? false;
            const cfg = MODEL_CONFIGS[kind] as ModelKindConfig;
            const store = useRuntimeStore.getState();
            const currentMap = (store.modelRuntime[kind] ?? {}) as Record<
                string,
                RuntimeProcessStatus
            >;
            const inFlightSet = loadingIdsRef.current[kind];
            const notifiedSet = idleNotifiedRef.current[kind];

            const hasActive =
                inFlightSet.size > 0 || Object.values(currentMap).some((st) => st.isRunning);
            if (!force && !hasActive) return;

            try {
                const response = await fetch(`${localURL}/${cfg.endpoint}/status`);
                if (!response.ok) return;

                const data = await response.json();
                const catalog = cfg.getCatalog(useRuntimeStore.getState()) as AnyModelEntity[];
                const latestMap = (useRuntimeStore.getState().modelRuntime[kind] ?? {}) as Record<
                    string,
                    RuntimeProcessStatus
                >;
                const newStatus: Record<string, RuntimeProcessStatus> = {};

                for (const m of (data.activeModels || []) as ActiveServerModel[]) {
                    const prevEntry = latestMap[m.id];

                    if (cfg.idleProbe === 'statusReady') {
                        newStatus[m.id] = {
                            isRunning: true,
                            port: m.port,
                            status: m.status,
                            isIdle: m.status === 'ready',
                            ...(prevEntry?.isLoadInFlight
                                ? { isLoadInFlight: true, isLoading: true }
                                : {}),
                        };
                        continue;
                    }

                    const prevIdle = m.status === 'ready' ? (prevEntry?.isIdle ?? false) : false;
                    newStatus[m.id] = {
                        isRunning: true,
                        port: m.port,
                        status: m.status,
                        isIdle: prevIdle,
                        ...(prevEntry?.isLoadInFlight
                            ? { isLoadInFlight: true, isLoading: true }
                            : {}),
                    };

                    if (m.status !== 'ready') continue;

                    if (cfg.idleProbe === 'llamaSlots') {
                        const resolvedBackend =
                            m.backend ?? catalog.find((item) => item.id === m.id)?.backend;

                        if (resolvedBackend === 'Llama.cpp' && m.port) {
                            try {
                                const slotsRes = await fetch(
                                    `${localAddress}:${m.port}/slots`,
                                ).catch((error) => { console.debug(`[useModelRuntimeManager] Slot check failed on port ${m.port}:`, error); return null; });
                                if (!slotsRes || !slotsRes.ok) continue;

                                const slots: unknown = await slotsRes.json();
                                const allIdle =
                                    Array.isArray(slots) &&
                                    slots.length > 0 &&
                                    slots.every((s: unknown) => {
                                        if (typeof s !== 'object' || s === null) return false;
                                        const slot = s as LlamaSlot;
                                        return !slot.busy && !slot.processing;
                                    });

                                newStatus[m.id].isIdle = allIdle;

                                if (allIdle && !notifiedSet.has(m.id)) {
                                    notifiedSet.add(m.id);
                                    if (!silent) {
                                        addToastRef.current(
                                            `${cfg.label} idle and ready`,
                                            'success',
                                        );
                                    }
                                } else if (!allIdle && notifiedSet.has(m.id)) {
                                    notifiedSet.delete(m.id);
                                }
                            } catch (e) {
                                const message = e instanceof Error ? e.message : 'Unknown error';
                                console.error(
                                    `Failed to fetch status for ${cfg.label} ${m.id}:`,
                                    e,
                                );
                                if (!silent) {
                                    addToastRef.current(
                                        `Failed to fetch status for ${cfg.label.toLowerCase()} ${m.id}: ${message}`,
                                        'error',
                                    );
                                }
                            }
                        } else {
                            newStatus[m.id].isIdle = true;
                            if (!notifiedSet.has(m.id)) {
                                notifiedSet.add(m.id);
                                if (!silent) {
                                    addToastRef.current(`${cfg.label} idle and ready`, 'success');
                                }
                            }
                        }
                    } else if (cfg.idleProbe === 'healthEndpoint') {
                        if (m.port) {
                            try {
                                const healthRes = await fetch(
                                    `${localAddress}:${m.port}/health`,
                                ).catch((error) => { console.debug(`[useModelRuntimeManager] Health check failed on port ${m.port}:`, error); return null; });
                                const isIdle =
                                    healthRes !== null &&
                                    (healthRes.ok || healthRes.status === 404);
                                newStatus[m.id].isIdle = isIdle;

                                if (isIdle && !notifiedSet.has(m.id)) {
                                    notifiedSet.add(m.id);
                                    if (!silent) {
                                        addToastRef.current(
                                            `${cfg.label} idle and ready`,
                                            'success',
                                        );
                                    }
                                } else if (!isIdle && notifiedSet.has(m.id)) {
                                    notifiedSet.delete(m.id);
                                }
                            } catch (e) {
                                const message = e instanceof Error ? e.message : 'Unknown error';
                                console.error(
                                    `Failed to fetch status for ${cfg.label} ${m.id}:`,
                                    e,
                                );
                                if (!silent) {
                                    addToastRef.current(
                                        `Failed to fetch status for ${cfg.label} ${m.id}: ${message}`,
                                        'error',
                                    );
                                }
                            }
                        } else {
                            newStatus[m.id].isIdle = true;
                            if (!notifiedSet.has(m.id)) {
                                notifiedSet.add(m.id);
                                if (!silent) {
                                    addToastRef.current(`${cfg.label} idle and ready`, 'success');
                                }
                            }
                        }
                    }
                }

                // Preserve optimistic in-flight entries while their /load request is still pending
                for (const [existingId, existingState] of Object.entries(latestMap)) {
                    if (
                        (inFlightSet.has(existingId) || existingState?.isLoadInFlight) &&
                        !newStatus[existingId]
                    ) {
                        newStatus[existingId] = existingState ?? {
                            isRunning: true,
                            status: 'starting',
                            isIdle: false,
                            isLoading: true,
                            isLoadInFlight: true,
                        };
                    }
                }

                const activeIds = new Set(Object.keys(newStatus));
                for (const id of notifiedSet) {
                    if (!activeIds.has(id)) notifiedSet.delete(id);
                }

                useRuntimeStore.getState().replaceModelRuntimeStatuses(kind, newStatus);
            } catch (e) {
                const message = e instanceof Error ? e.message : 'Unknown error';
                console.error(`Failed to fetch ${cfg.label.toLowerCase()} status`, e);
                if (!silent) {
                    addToastRef.current(
                        `Failed to fetch ${cfg.label.toLowerCase()} status: ${message}`,
                        'error',
                    );
                }
            }
        },
        [],
    );

    // One-time startup probe once store catalogs are ready (safe in serverless web mode)
    const initialDiscoveryDoneRef = useRef(false);
    useEffect(() => {
        if (!isReady || initialDiscoveryDoneRef.current) return;
        initialDiscoveryDoneRef.current = true;

        let cancelled = false;
        (async () => {
            if (!(await isServerAvailable()) || cancelled) return;
            await Promise.all(
                MODEL_KIND_ORDER.map((kind) =>
                    fetchKindStatus(kind, { force: true, silent: true }),
                ),
            );
        })();

        return () => {
            cancelled = true;
        };
    }, [isReady, fetchKindStatus]);

    const getServerActiveIds = useCallback(async (kind: ModelRuntimeKind): Promise<string[]> => {
        const cfg = MODEL_CONFIGS[kind];
        const currentMap = useRuntimeStore.getState().modelRuntime[kind] ?? {};
        const localKnown = Object.entries(currentMap)
            .filter(([, st]) => st.isRunning)
            .map(([rid]) => rid);

        try {
            const res = await fetch(`${localURL}/${cfg.endpoint}/status`);
            if (!res.ok) return localKnown;
            const data = await res.json();
            const serverIds = ((data.activeModels || []) as ActiveServerModel[]).map((m) => m.id);
            return Array.from(new Set([...localKnown, ...serverIds]));
        } catch (error) {
            console.debug('[useModelRuntimeManager] Using the fallback in getServerActiveIds() after an error:', error);
            return localKnown;
        }
    }, []);

    const unloadModel = useCallback(
        async (kind: ModelRuntimeKind, id: string): Promise<boolean> => {
            const cfg = MODEL_CONFIGS[kind];
            const inFlightSet = loadingIdsRef.current[kind];
            const notifiedSet = idleNotifiedRef.current[kind];
            const currentEntry = useRuntimeStore.getState().modelRuntime[kind]?.[id] as
                | RuntimeProcessStatus
                | undefined;
            const wasLoading = inFlightSet.has(id) || Boolean(currentEntry?.isLoadInFlight);

            inFlightSet.delete(id);

            try {
                const response = await fetch(`${localURL}/${cfg.endpoint}/unload`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ id }),
                });

                if (response.ok || wasLoading) {
                    notifiedSet.delete(id);
                    updateKindStatuses(kind, (prev) => {
                        const next = { ...prev };
                        delete next[id];
                        return next;
                    });
                    return true;
                }
                return false;
            } catch (e) {
                if (wasLoading) {
                    notifiedSet.delete(id);
                    updateKindStatuses(kind, (prev) => {
                        const next = { ...prev };
                        delete next[id];
                        return next;
                    });
                }
                const message = e instanceof Error ? e.message : 'Unknown error';
                console.error(`Failed to unload ${cfg.label.toLowerCase()} ${id}:`, message);
                return false;
            }
        },
        [updateKindStatuses],
    );

    const unloadOtherRunningModels = useCallback(
        async (kind: ModelRuntimeKind, targetId: string) => {
            const cfg = MODEL_CONFIGS[kind] as ModelKindConfig;
            const catalog = cfg.getCatalog(useRuntimeStore.getState()) as AnyModelEntity[];
            const allRunningIds = await getServerActiveIds(kind);
            const otherIds = allRunningIds.filter((rid) => rid !== targetId);

            for (const otherId of otherIds) {
                const otherName = catalog.find((m) => m.id === otherId)?.name || otherId;
                addToastRef.current(
                    `Switching ${cfg.label.toLowerCase()}s: Stopping ${otherName} to free resources...`,
                    'info',
                );
                await unloadModel(kind, otherId);
            }
        },
        [getServerActiveIds, unloadModel],
    );

    const unloadAllRunningModels = useCallback(
        async (kind: ModelRuntimeKind) => {
            const cfg = MODEL_CONFIGS[kind] as ModelKindConfig;
            const catalog = cfg.getCatalog(useRuntimeStore.getState()) as AnyModelEntity[];
            const runningIds = await getServerActiveIds(kind);

            for (const id of runningIds) {
                const name = catalog.find((m) => m.id === id)?.name || id;
                addToastRef.current(
                    `Stopping ${cfg.label.toLowerCase()} ${name} to free resources...`,
                    'info',
                );
                await unloadModel(kind, id);
            }
        },
        [getServerActiveIds, unloadModel],
    );

    const toggleModelLoad = useCallback(
        async (kind: ModelRuntimeKind, id: string, forceUnload = false) => {
            const cfg = MODEL_CONFIGS[kind] as ModelKindConfig;
            const inFlightSet = loadingIdsRef.current[kind];
            const notifiedSet = idleNotifiedRef.current[kind];

            if (inFlightSet.has(id) && !forceUnload) return;

            const store = useRuntimeStore.getState();
            const catalog = cfg.getCatalog(store) as AnyModelEntity[];
            const model = catalog.find((m) => m.id === id);
            if (!model) return;

            const classification = cfg.classifyNonLocal(model);
            if ('error' in classification) {
                addToastRef.current(classification.error, 'error');
                return;
            }

            if (classification.nonLocal) {
                const currentSelectedId = cfg.getSelectedId(useRuntimeStore.getState());
                if (currentSelectedId === id) {
                    cfg.setSelectedId(useRuntimeStore.getState(), null);
                    addToastRef.current(`${classification.prefix} ${model.name} deselected`, 'info');
                } else {
                    await unloadOtherRunningModels(kind, id);
                    const latestStore = useRuntimeStore.getState();
                    cfg.setSelectedId(latestStore, id);
                    cfg.deactivateStrategy(latestStore);
                    addToastRef.current(`${classification.prefix} ${model.name} selected`, 'success');
                }
                return;
            }

            const isCurrentlyRunning = Boolean(
                useRuntimeStore.getState().modelRuntime[kind]?.[id]?.isRunning,
            );

            if (isCurrentlyRunning && !forceUnload) {
                try {
                    addToastRef.current(`Stopping ${cfg.label.toLowerCase()}...`, 'info');
                    const success = await unloadModel(kind, id);
                    if (success) {
                        addToastRef.current(`${cfg.label} stopped successfully`, 'success');
                        const latestStore = useRuntimeStore.getState();
                        if (cfg.getSelectedId(latestStore) === id) {
                            cfg.setSelectedId(latestStore, null);
                        }
                    }
                } catch (e: unknown) {
                    const message = e instanceof Error ? e.message : 'Unknown error';
                    addToastRef.current(
                        `Failed to stop ${cfg.label.toLowerCase()}: ${message}`,
                        'error',
                    );
                }
                return;
            }

            if (!isCurrentlyRunning) {
                await unloadOtherRunningModels(kind, id);
                const modelPath = (model as { model?: string }).model || '';
                const args = cfg.buildArgs(model);

                inFlightSet.add(id);
                notifiedSet.delete(id);
                updateKindStatuses(kind, (prev) => ({
                    ...prev,
                    [id]: {
                        isRunning: true,
                        status: 'starting',
                        isIdle: false,
                        isLoading: true,
                        isLoadInFlight: true,
                    },
                }));

                const preLoadStore = useRuntimeStore.getState();
                cfg.setSelectedId(preLoadStore, id);
                cfg.deactivateStrategy(preLoadStore);

                try {
                    addToastRef.current(
                        `Starting ${cfg.label.toLowerCase()} ${model.name}...`,
                        'info',
                    );
                    const response = await fetch(`${localURL}/${cfg.endpoint}/load`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            id: model.id,
                            modelPath,
                            args,
                            backend: model.backend || cfg.defaultBackend,
                            activeModelIds: [model.id],
                        }),
                    });

                    const wasCancelled = !inFlightSet.has(id);
                    inFlightSet.delete(id);
                    if (wasCancelled) {
                        if (response.ok) {
                            await unloadModel(kind, id);
                        }
                        return;
                    }

                    if (response.ok) {
                        const data = await response.json();
                        const defaultStatus =
                            cfg.idleProbe === 'statusReady' ? 'starting' : 'ready';
                        const resolvedStatus = data.status ?? defaultStatus;

                        addToastRef.current(
                            `${cfg.label} loaded on port ${data.port}`,
                            'success',
                        );
                        updateKindStatuses(kind, (prev) => ({
                            ...prev,
                            [id]: {
                                isRunning: true,
                                port: data.port,
                                status: resolvedStatus,
                                isIdle:
                                    cfg.idleProbe === 'statusReady'
                                        ? resolvedStatus === 'ready'
                                        : false,
                            },
                        }));

                        const postLoadStore = useRuntimeStore.getState();
                        cfg.setSelectedId(postLoadStore, id);
                        cfg.deactivateStrategy(postLoadStore);
                        void fetchKindStatus(kind);
                    } else {
                        throw new Error((await response.json()).error || 'Unknown error');
                    }
                } catch (e: unknown) {
                    inFlightSet.delete(id);
                    notifiedSet.delete(id);
                    updateKindStatuses(kind, (prev) => {
                        const next = { ...prev };
                        delete next[id];
                        return next;
                    });
                    const errStore = useRuntimeStore.getState();
                    if (cfg.getSelectedId(errStore) === id) {
                        cfg.setSelectedId(errStore, null);
                    }
                    const message = e instanceof Error ? e.message : 'Unknown error';
                    addToastRef.current(
                        `Failed to start ${cfg.label.toLowerCase()}: ${message}`,
                        'error',
                    );
                }
                return;
            }

            // Already running and forceUnload === true (select & stop others)
            await unloadOtherRunningModels(kind, id);
            const latestStore = useRuntimeStore.getState();
            cfg.setSelectedId(latestStore, id);
            cfg.deactivateStrategy(latestStore);
            addToastRef.current(`${cfg.label} ${model.name} selected`, 'success');
        },
        [fetchKindStatus, unloadModel, unloadOtherRunningModels, updateKindStatuses],
    );

    const loadModelForStrategy = useCallback(
        async (kind: ModelRuntimeKind, modelId: string): Promise<number | null> => {
            const cfg = MODEL_CONFIGS[kind] as ModelKindConfig;
            const store = useRuntimeStore.getState();
            const existing = store.modelRuntime[kind]?.[modelId];
            if (existing?.port) return existing.port;

            const catalog = cfg.getCatalog(store) as AnyModelEntity[];
            const target = catalog.find((m) => m.id === modelId);
            if (!target || (target.apiKey && target.backend)) return null;
            if (
                cfg.strategyDisallowedBackends &&
                target.backend &&
                cfg.strategyDisallowedBackends.includes(target.backend)
            ) {
                return null;
            }

            try {
                const args = cfg.buildArgs(target);
                const activeModelIds = cfg.getStrategyModelIds(store) || [target.id];
                const res = await fetch(`${localURL}/${cfg.endpoint}/load`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        id: target.id,
                        modelPath: (target as { model?: string }).model || '',
                        args,
                        backend: target.backend || cfg.defaultBackend,
                        activeModelIds,
                    }),
                });
                if (!res.ok) return null;
                const data = await res.json();
                const port: number | null = data.port ?? null;
                if (port !== null) {
                    const defaultStatus =
                        cfg.idleProbe === 'statusReady' ? 'starting' : 'ready';
                    const resolvedStatus = data.status ?? defaultStatus;
                    useRuntimeStore.getState().setModelRuntimeStatus(kind, target.id, {
                        isRunning: true,
                        port,
                        status: resolvedStatus,
                        isIdle:
                            cfg.idleProbe === 'statusReady'
                                ? resolvedStatus === 'ready'
                                : true,
                    });
                    void fetchKindStatus(kind, { silent: true });
                }
                return port;
            } catch (e) {
                console.warn(`Auto-load of model ${target.name} failed:`, e);
                return null;
            }
        },
        [fetchKindStatus],
    );

    const saveModel = useCallback(
        async <K extends ModelRuntimeKind>(
            kind: K,
            model: ModelCollectionMap[K],
        ): Promise<boolean> => {
            const cfg = MODEL_CONFIGS[kind];
            try {
                await useRuntimeStore.getState().saveAsset(cfg.collection, model);
                return true;
            } catch (e) {
                console.error(`Failed to save ${cfg.label.toLowerCase()}:`, e);
                return false;
            }
        },
        [],
    );

    const deleteModel = useCallback(
        async (kind: ModelRuntimeKind, id: string): Promise<boolean> => {
            const cfg = MODEL_CONFIGS[kind] as ModelKindConfig;
            const isRunning = Boolean(
                useRuntimeStore.getState().modelRuntime[kind]?.[id]?.isRunning,
            );
            const isInFlight = loadingIdsRef.current[kind].has(id);

            if (isRunning || isInFlight) {
                await unloadModel(kind, id);
            }

            try {
                await useRuntimeStore.getState().deleteAsset(cfg.collection, id);
                const latestStore = useRuntimeStore.getState();
                if (cfg.getSelectedId(latestStore) === id) {
                    cfg.setSelectedId(latestStore, null);
                }
                return true;
            } catch (e) {
                console.error(`Failed to delete ${cfg.label.toLowerCase()} ${id}:`, e);
                return false;
            }
        },
        [unloadModel],
    );

    // Single unified 3s status poller that only queries kinds with active/in-flight models
    const activeKindsKey = useMemo(() => {
        return MODEL_KIND_ORDER.filter((kind) =>
            Object.values(modelRuntime[kind] ?? {}).some((st) => st.isRunning),
        ).join(',');
    }, [modelRuntime]);

    useEffect(() => {
        if (!activeKindsKey) return;
        const kindsToPoll = activeKindsKey.split(',') as ModelRuntimeKind[];
        const interval = setInterval(() => {
            for (const kind of kindsToPoll) {
                void fetchKindStatus(kind);
            }
        }, 3000);
        return () => clearInterval(interval);
    }, [activeKindsKey, fetchKindStatus]);

    // Pre-bound convenience callbacks
    const toggleLanguageModelLoad = useCallback(
        (id: string, forceUnload?: boolean) => toggleModelLoad('language', id, forceUnload),
        [toggleModelLoad],
    );
    const toggleTextToSpeechModelLoad = useCallback(
        (id: string, forceUnload?: boolean) => toggleModelLoad('textToSpeech', id, forceUnload),
        [toggleModelLoad],
    );
    const toggleSpeechToTextModelLoad = useCallback(
        (id: string, forceUnload?: boolean) => toggleModelLoad('speechToText', id, forceUnload),
        [toggleModelLoad],
    );
    const toggleImageGenerationModelLoad = useCallback(
        (id: string, forceUnload?: boolean) => toggleModelLoad('imageGeneration', id, forceUnload),
        [toggleModelLoad],
    );
    const toggleVideoGenerationModelLoad = useCallback(
        (id: string, forceUnload?: boolean) => toggleModelLoad('videoGeneration', id, forceUnload),
        [toggleModelLoad],
    );
    const toggleDecisionModelLoad = useCallback(
        (id: string, forceUnload?: boolean) => toggleModelLoad('decision', id, forceUnload),
        [toggleModelLoad],
    );

    const unloadAllRunningLanguageModels = useCallback(
        () => unloadAllRunningModels('language'),
        [unloadAllRunningModels],
    );
    const unloadAllRunningTextToSpeechModels = useCallback(
        () => unloadAllRunningModels('textToSpeech'),
        [unloadAllRunningModels],
    );
    const unloadAllRunningSpeechToTextModels = useCallback(
        () => unloadAllRunningModels('speechToText'),
        [unloadAllRunningModels],
    );
    const unloadAllRunningImageGenerationModels = useCallback(
        () => unloadAllRunningModels('imageGeneration'),
        [unloadAllRunningModels],
    );
    const unloadAllRunningVideoGenerationModels = useCallback(
        () => unloadAllRunningModels('videoGeneration'),
        [unloadAllRunningModels],
    );
    const unloadAllRunningDecisionModels = useCallback(
        () => unloadAllRunningModels('decision'),
        [unloadAllRunningModels],
    );

    const loadLanguageModelForStrategy = useCallback(
        (id: string) => loadModelForStrategy('language', id),
        [loadModelForStrategy],
    );
    const loadTextToSpeechModelForStrategy = useCallback(
        (id: string) => loadModelForStrategy('textToSpeech', id),
        [loadModelForStrategy],
    );
    const loadSpeechToTextModelForStrategy = useCallback(
        (id: string) => loadModelForStrategy('speechToText', id),
        [loadModelForStrategy],
    );
    const loadImageGenerationModelForStrategy = useCallback(
        (id: string) => loadModelForStrategy('imageGeneration', id),
        [loadModelForStrategy],
    );
    const loadVideoGenerationModelForStrategy = useCallback(
        (id: string) => loadModelForStrategy('videoGeneration', id),
        [loadModelForStrategy],
    );
    const loadDecisionModelForStrategy = useCallback(
        (id: string) => loadModelForStrategy('decision', id),
        [loadModelForStrategy],
    );

    return {
        toggleModelLoad,
        unloadModel,
        unloadAllRunningModels,
        loadModelForStrategy,
        saveModel,
        deleteModel,

        toggleLanguageModelLoad,
        toggleTextToSpeechModelLoad,
        toggleSpeechToTextModelLoad,
        toggleImageGenerationModelLoad,
        toggleVideoGenerationModelLoad,
        toggleDecisionModelLoad,

        unloadAllRunningLanguageModels,
        unloadAllRunningTextToSpeechModels,
        unloadAllRunningSpeechToTextModels,
        unloadAllRunningImageGenerationModels,
        unloadAllRunningVideoGenerationModels,
        unloadAllRunningDecisionModels,

        loadLanguageModelForStrategy,
        loadTextToSpeechModelForStrategy,
        loadSpeechToTextModelForStrategy,
        loadImageGenerationModelForStrategy,
        loadVideoGenerationModelForStrategy,
        loadDecisionModelForStrategy,
    };
}