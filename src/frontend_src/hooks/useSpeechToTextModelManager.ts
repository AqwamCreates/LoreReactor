// src/frontend_src/hooks/useSpeechToTextModelManager.ts

import { useState, useEffect, useRef, useCallback } from 'react';
import type { cloudBackend, SpeechToTextModel } from '../types';
import {
    loadAllRawSpeechToTextModels,
    saveRawSpeechToTextModel,
    deleteRawSpeechToTextModel,
    loadRawSessionData,
    saveRawSessionData,
} from '../storages/serverStorage';
import { useToast } from '../contexts/ToastContext';
import { localAddress, localURL } from '../../configurations';
import { cloudBackends } from '../dictionaries/speechToTextModelInformation';
import { buildModelLoadArguments } from '../utilities/modelLoadArguments';
import { useChatStore } from './useChatStore';

interface SpeechToTextModelState {
    isRunning: boolean;
    port?: number;
    status?: 'starting' | 'ready' | 'error';
    isIdle?: boolean;
    isLoadInFlight?: boolean;
}

interface ActiveSpeechToTextModel {
    id: string;
    port?: number;
    status?: 'starting' | 'ready' | 'error';
    backend?: string;
}

export function useSpeechToTextModelManager() {
    const [speechToTextModels, setSpeechToTextModels] = useState<SpeechToTextModel[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [selectedSpeechToTextModelId, setSelectedSpeechToTextModelId] = useState<string | null>(null);

    const sessionLoadedRef = useRef(false);
    const runningSpeechToTextModels = useChatStore(
        (s: any) => s.runningSpeechToTextModels ?? {}
    ) as Record<string, SpeechToTextModelState>;

    const runningSpeechToTextModelsRef = useRef(runningSpeechToTextModels);

    const setRunningSpeechToTextModels = useCallback((
        update: Record<string, SpeechToTextModelState> | ((prev: Record<string, SpeechToTextModelState>) => Record<string, SpeechToTextModelState>)
    ) => {
        useChatStore.setState((prev: any) => {
            const current = (prev.runningSpeechToTextModels ?? {}) as Record<string, SpeechToTextModelState>;
            const next: Record<string, SpeechToTextModelState> = typeof update === 'function' ? update(current) : update;
            runningSpeechToTextModelsRef.current = next;
            return { runningSpeechToTextModels: next };
        });
    }, []);

    const { addToast } = useToast();
    const API_BASE = localURL;
    const idleNotifiedRef = useRef<Set<string>>(new Set());
    const loadingIdsRef = useRef<Set<string>>(new Set());
    const speechToTextModelsRef = useRef(speechToTextModels);
    const addToastRef = useRef(addToast);
    const selectedSpeechToTextModelIdRef = useRef(selectedSpeechToTextModelId);

    useEffect(() => { runningSpeechToTextModelsRef.current = runningSpeechToTextModels; }, [runningSpeechToTextModels]);
    useEffect(() => { speechToTextModelsRef.current = speechToTextModels; }, [speechToTextModels]);
    useEffect(() => { addToastRef.current = addToast; }, [addToast]);
    useEffect(() => { selectedSpeechToTextModelIdRef.current = selectedSpeechToTextModelId; }, [selectedSpeechToTextModelId]);

    // Load selected Speech to Text model ID from server session data on mount
    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const session = await loadRawSessionData();
                if (!cancelled && session.selectedSpeechToTextModelId) {
                    setSelectedSpeechToTextModelId(session.selectedSpeechToTextModelId);
                }
            } catch (e) {
                console.warn('Failed to load session data for selected Speech to Text model:', e);
            } finally {
                if (!cancelled) sessionLoadedRef.current = true;
            }
        })();
        return () => { cancelled = true; };
    }, []);

    // Persist selected Speech to Text model ID to server session data on change
    useEffect(() => {
        if (!sessionLoadedRef.current) return;
        saveRawSessionData({ selectedSpeechToTextModelId }).catch(e =>
            console.warn('Failed to persist selected Speech to Text model ID:', e)
        );
    }, [selectedSpeechToTextModelId]);

    // Sync selected Speech to Text model and ID to session store
    useEffect(() => {
        if (selectedSpeechToTextModelId) {
            const model = speechToTextModels.find(m => m.id === selectedSpeechToTextModelId);
            useChatStore.setState({
                selectedSpeechToTextModel: model ?? null,
                selectedSpeechToTextModelId,
            });
        } else {
            useChatStore.setState({
                selectedSpeechToTextModel: null,
                selectedSpeechToTextModelId: null,
            });
        }
    }, [selectedSpeechToTextModelId, speechToTextModels]);

    const fetchSpeechToTextModelStatusFn = useCallback(async () => {
        const hasRunning = loadingIdsRef.current.size > 0 || Object.values(runningSpeechToTextModelsRef.current).some(m => m.isRunning);
        if (!hasRunning) return;

        try {
            const response = await fetch(`${API_BASE}/speech_to_text_models/status`);
            if (!response.ok) return;

            const data = await response.json();
            const newStatus: Record<string, SpeechToTextModelState> = {};

            for (const m of (data.activeModels || []) as ActiveSpeechToTextModel[]) {
                const prevEntry = runningSpeechToTextModelsRef.current[m.id];
                const prevIdle = m.status === 'ready' ? (prevEntry?.isIdle ?? false) : false;

                newStatus[m.id] = {
                    isRunning: true,
                    port: m.port,
                    status: m.status,
                    isIdle: prevIdle,
                    ...(prevEntry?.isLoadInFlight ? { isLoadInFlight: true } : {}),
                };

                if (m.status === 'ready') {
                    if (m.port) {
                        try {
                            const healthRes = await fetch(`${localAddress}:${m.port}/health`).catch(() => null);
                            const isIdle = healthRes !== null && (healthRes.ok || healthRes.status === 404);

                            newStatus[m.id].isIdle = isIdle;

                            if (isIdle && !idleNotifiedRef.current.has(m.id)) {
                                idleNotifiedRef.current.add(m.id);
                                addToastRef.current("Speech to Text model idle and ready", "success");
                            } else if (!isIdle && idleNotifiedRef.current.has(m.id)) {
                                idleNotifiedRef.current.delete(m.id);
                            }
                        } catch (e) {
                            const message = e instanceof Error ? e.message : "Unknown error";
                            console.error(`Failed to fetch status for Speech to Text model ${m.id}:`, e);
                            addToastRef.current(`Failed to fetch status for Speech to Text model ${m.id}: ${message}`, "error");
                        }
                    } else {
                        newStatus[m.id].isIdle = true;

                        if (!idleNotifiedRef.current.has(m.id)) {
                            idleNotifiedRef.current.add(m.id);
                            addToastRef.current("Speech to Text model idle and ready", "success");
                        }
                    }
                }
            }

            // Preserve optimistic Loading entries while their /load request is still in-flight
            for (const [existingId, existingState] of Object.entries(runningSpeechToTextModelsRef.current)) {
                if ((loadingIdsRef.current.has(existingId) || existingState?.isLoadInFlight) && !newStatus[existingId]) {
                    newStatus[existingId] = existingState ?? {
                        isRunning: true,
                        status: 'starting',
                        isIdle: false,
                        isLoadInFlight: true,
                    };
                }
            }

            const activeIds = new Set(Object.keys(newStatus));
            for (const id of idleNotifiedRef.current) {
                if (!activeIds.has(id)) idleNotifiedRef.current.delete(id);
            }

            setRunningSpeechToTextModels(newStatus);
        } catch (e) {
            const message = e instanceof Error ? e.message : "Unknown error";
            console.error("Failed to fetch Speech to Text model status", e);
            addToastRef.current(`Failed to fetch Speech to Text model status: ${message}`, "error");
        }
    }, [API_BASE, setRunningSpeechToTextModels]);

    const fetchSpeechToTextModelStatusRef = useRef(fetchSpeechToTextModelStatusFn);
    useEffect(() => { fetchSpeechToTextModelStatusRef.current = fetchSpeechToTextModelStatusFn; }, [fetchSpeechToTextModelStatusFn]);

    const loadSpeechToTextModelsFn = useCallback(async () => {
        setIsLoading(true);
        try {
            const data = await loadAllRawSpeechToTextModels();
            setSpeechToTextModels(data);
            await fetchSpeechToTextModelStatusRef.current();
        } catch (e) {
            const message = e instanceof Error ? e.message : "Unknown error";
            console.error("Failed to load Speech to Text models", e);
            addToastRef.current(`Failed to load Speech to Text models list: ${message}`, "error");
        } finally {
            setIsLoading(false);
        }
    }, []);

    const loadSpeechToTextModelsRef = useRef(loadSpeechToTextModelsFn);
    useEffect(() => { loadSpeechToTextModelsRef.current = loadSpeechToTextModelsFn; }, [loadSpeechToTextModelsFn]);

    const loadSpeechToTextModels = useCallback(async () => { await loadSpeechToTextModelsRef.current(); }, []);

    const saveSpeechToTextModel = useCallback(async (model: SpeechToTextModel) => {
        try {
            await saveRawSpeechToTextModel(model);
            await loadSpeechToTextModelsRef.current();
            return true;
        } catch {
            return false;
        }
    }, []);

    const unloadSpeechToTextModel = useCallback(async (id: string): Promise<boolean> => {
        const wasLoading = loadingIdsRef.current.has(id) || Boolean(runningSpeechToTextModelsRef.current[id]?.isLoadInFlight);
        loadingIdsRef.current.delete(id);

        try {
            const response = await fetch(`${API_BASE}/speech_to_text_models/unload`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id })
            });

            if (response.ok || wasLoading) {
                idleNotifiedRef.current.delete(id);
                setRunningSpeechToTextModels(prev => {
                    const next = { ...prev };
                    delete next[id];
                    return next;
                });
                return true;
            }
            return false;
        } catch (e) {
            if (wasLoading) {
                idleNotifiedRef.current.delete(id);
                setRunningSpeechToTextModels(prev => {
                    const next = { ...prev };
                    delete next[id];
                    return next;
                });
            }
            const message = e instanceof Error ? e.message : "Unknown error";
            console.error(`Failed to unload Speech to Text model ${id}:`, message);
            return false;
        }
    }, [API_BASE, setRunningSpeechToTextModels]);

    const getServerActiveSpeechToTextModelIds = useCallback(async (): Promise<string[]> => {
        const localKnown = Object.entries(runningSpeechToTextModelsRef.current)
            .filter(([, st]) => st.isRunning)
            .map(([rid]) => rid);
        try {
            const res = await fetch(`${API_BASE}/speech_to_text_models/status`);
            if (!res.ok) return localKnown;
            const data = await res.json();
            const serverIds = (data.activeModels || []).map((m: ActiveSpeechToTextModel) => m.id);
            return Array.from(new Set([...localKnown, ...serverIds]));
        } catch {
            return localKnown;
        }
    }, [API_BASE]);

    const unloadOtherRunningSpeechToTextModels = useCallback(async (targetId: string) => {
        const allRunningIds = await getServerActiveSpeechToTextModelIds();
        const otherRunningIds = allRunningIds.filter(rid => rid !== targetId);

        for (const otherId of otherRunningIds) {
            const otherName = speechToTextModelsRef.current.find(m => m.id === otherId)?.name || otherId;
            addToastRef.current(`Switching Speech to Text models: Stopping ${otherName} to free resources...`, "info");
            await unloadSpeechToTextModel(otherId);
        }
    }, [getServerActiveSpeechToTextModelIds, unloadSpeechToTextModel]);

    const unloadAllRunningSpeechToTextModels = useCallback(async () => {
        const runningIds = await getServerActiveSpeechToTextModelIds();

        for (const id of runningIds) {
            const name = speechToTextModelsRef.current.find(m => m.id === id)?.name || id;
            addToastRef.current(`Stopping Speech to Text model ${name} to free resources...`, "info");
            await unloadSpeechToTextModel(id);
        }
    }, [getServerActiveSpeechToTextModelIds, unloadSpeechToTextModel]);

    const deactivateActiveSpeechToTextModelStrategy = useCallback(() => {
        useChatStore.setState({ activeSpeechToTextModelStrategy: null, selectedSpeechToTextModelStrategyId: null });
        saveRawSessionData({ selectedSpeechToTextModelStrategyId: null }).catch(e =>
            console.warn('[useSpeechToTextModelManager] Failed to deactivate Speech to Text model strategy:', e)
        );
    }, []);

    const toggleSpeechToTextModelLoad = useCallback(async (id: string, forceUnload = false) => {
        if (loadingIdsRef.current.has(id) && !forceUnload) return;

        const model = speechToTextModelsRef.current.find(m => m.id === id);
        if (!model) return;

        const isCloudModel = !!model.apiKey && model.backend && cloudBackends.includes(model.backend as cloudBackend);
        const isClientTransformers = model.backend === 'Transformers' && !model.apiKey;

        if (isCloudModel || isClientTransformers) {
            if (selectedSpeechToTextModelIdRef.current === id) {
                setSelectedSpeechToTextModelId(null);
                addToastRef.current(`${isClientTransformers ? 'In-browser' : 'Cloud'} Speech to Text model ${model.name} deselected`, "info");
            } else {
                await unloadOtherRunningSpeechToTextModels(id);
                setSelectedSpeechToTextModelId(id);
                deactivateActiveSpeechToTextModelStrategy();
                addToastRef.current(`${isClientTransformers ? 'In-browser' : 'Cloud'} Speech to Text model ${model.name} selected`, "success");
            }
            return;
        }

        const isCurrentlyRunning = runningSpeechToTextModelsRef.current[id]?.isRunning;

        if (isCurrentlyRunning && !forceUnload) {
            try {
                addToastRef.current("Stopping Speech to Text model...", "info");
                const success = await unloadSpeechToTextModel(id);
                if (success) {
                    addToastRef.current("Speech to Text model stopped successfully", "success");
                    setSelectedSpeechToTextModelId(prev => prev === id ? null : prev);
                }
            } catch (e: unknown) {
                const message = e instanceof Error ? e.message : "Unknown error";
                addToastRef.current(`Failed to stop Speech to Text model: ${message}`, "error");
            }
        } else if (!isCurrentlyRunning) {
            await unloadOtherRunningSpeechToTextModels(id);
            const modelPath = model.model || '';
            const args = model.backend === 'Llama.cpp' ? buildModelLoadArguments(model as any) : [];

            loadingIdsRef.current.add(id);
            idleNotifiedRef.current.delete(id);
            setRunningSpeechToTextModels(prev => ({
                ...prev,
                [id]: { isRunning: true, status: 'starting', isIdle: false, isLoadInFlight: true },
            }));
            setSelectedSpeechToTextModelId(id);
            deactivateActiveSpeechToTextModelStrategy();

            try {
                addToastRef.current(`Starting Speech to Text model ${model.name}...`, "info");
                const response = await fetch(`${API_BASE}/speech_to_text_models/load`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        id: model.id,
                        modelPath,
                        args,
                        backend: model.backend,
                        activeModelIds: [model.id],
                    })
                });

                const wasCancelled = !loadingIdsRef.current.has(id);
                loadingIdsRef.current.delete(id);
                if (wasCancelled) {
                    if (response.ok) {
                        await unloadSpeechToTextModel(id);
                    }
                    return;
                }

                if (response.ok) {
                    const data = await response.json();
                    addToastRef.current(`Speech to Text model loaded on port ${data.port}`, "success");
                    setRunningSpeechToTextModels(prev => ({
                        ...prev,
                        [id]: {
                            isRunning: true,
                            port: data.port,
                            status: data.status ?? 'ready',
                            isIdle: false,
                        }
                    }));
                    setSelectedSpeechToTextModelId(id);
                    deactivateActiveSpeechToTextModelStrategy();
                    void fetchSpeechToTextModelStatusRef.current();
                } else {
                    throw new Error((await response.json()).error || "Unknown error");
                }
            } catch (e: unknown) {
                loadingIdsRef.current.delete(id);
                idleNotifiedRef.current.delete(id);
                setRunningSpeechToTextModels(prev => {
                    const next = { ...prev };
                    delete next[id];
                    return next;
                });
                setSelectedSpeechToTextModelId(prev => (prev === id ? null : prev));
                const message = e instanceof Error ? e.message : "Unknown error";
                addToastRef.current(`Failed to start Speech to Text model: ${message}`, "error");
            }
        } else if (isCurrentlyRunning) {
            await unloadOtherRunningSpeechToTextModels(id);
            setSelectedSpeechToTextModelId(id);
            deactivateActiveSpeechToTextModelStrategy();
            addToastRef.current(`Speech to Text model ${model.name} selected`, "success");
        }
    }, [API_BASE, unloadSpeechToTextModel, unloadOtherRunningSpeechToTextModels, setRunningSpeechToTextModels, deactivateActiveSpeechToTextModelStrategy]);

    const deleteSpeechToTextModel = useCallback(async (id: string) => {
        if (runningSpeechToTextModelsRef.current[id]?.isRunning || loadingIdsRef.current.has(id)) {
            await unloadSpeechToTextModel(id);
        }
        try {
            await deleteRawSpeechToTextModel(id);
            await loadSpeechToTextModelsRef.current();
            setSelectedSpeechToTextModelId(prev => prev === id ? null : prev);
            return true;
        } catch {
            return false;
        }
    }, [unloadSpeechToTextModel]);

    const hasRunningSpeechToTextModels = Object.values(runningSpeechToTextModels).some(m => m.isRunning);

    useEffect(() => {
        let cancelled = false;

        loadAllRawSpeechToTextModels()
            .then(data => {
                if (!cancelled) {
                    setSpeechToTextModels(data);
                }
            })
            .catch(e => {
                const message = e instanceof Error ? e.message : "Unknown error";
                console.error("Failed to load Speech to Text models", e);
                if (!cancelled) {
                    addToastRef.current(`Failed to load Speech to Text models list: ${message}`, "error");
                }
            })
            .finally(() => {
                if (!cancelled) {
                    setIsLoading(false);
                }
            });

        return () => {
            cancelled = true;
        };
    }, []);

    // Only poll status when at least one Speech to Text model is running locally
    useEffect(() => {
        if (!hasRunningSpeechToTextModels) return;
        const interval = setInterval(() => { void fetchSpeechToTextModelStatusRef.current(); }, 3000);
        return () => clearInterval(interval);
    }, [hasRunningSpeechToTextModels]);

    return {
        speechToTextModels,
        isLoading,
        saveSpeechToTextModel,
        deleteSpeechToTextModel,
        refresh: loadSpeechToTextModels,
        runningSpeechToTextModels,
        toggleSpeechToTextModelLoad,
        unloadSpeechToTextModel,
        unloadAllRunningSpeechToTextModels,
        selectedSpeechToTextModelId,
        setSelectedSpeechToTextModelId
    };
}