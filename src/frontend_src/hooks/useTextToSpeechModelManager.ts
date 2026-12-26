// src/frontend_src/hooks/useTextToSpeechModelManager.ts

import { useState, useEffect, useRef, useCallback } from 'react';
import type { cloudBackend, TextToSpeechModel } from '../types';
import {
    loadAllRawTextToSpeechModels,
    saveRawTextToSpeechModel,
    deleteRawTextToSpeechModel,
    loadRawSessionData,
    saveRawSessionData,
} from '../storages/serverStorage';
import { useToast } from '../contexts/ToastContext';
import { localAddress, localURL } from '../../configurations';
import { cloudBackends } from '../dictionaries/textToSpeechModelInformation';
import { buildModelLoadArguments } from '../utilities/modelLoadArguments';
import { useChatStore } from './useChatStore';

interface TextToSpeechModelState {
    isRunning: boolean;
    port?: number;
    status?: 'starting' | 'ready' | 'error';
    isIdle?: boolean;
    isLoadInFlight?: boolean;
}

interface ActiveTextToSpeechModel {
    id: string;
    port?: number;
    status?: 'starting' | 'ready' | 'error';
    backend?: string;
}

export function useTextToSpeechModelManager() {
    const [textToSpeechModels, setTextToSpeechModels] = useState<TextToSpeechModel[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [selectedTextToSpeechModelId, setSelectedTextToSpeechModelId] = useState<string | null>(null);

    const sessionLoadedRef = useRef(false);
    const runningTextToSpeechModels = useChatStore(
        (s: any) => s.runningTextToSpeechModels ?? {}
    ) as Record<string, TextToSpeechModelState>;

    const runningTextToSpeechModelsRef = useRef(runningTextToSpeechModels);

    const setRunningTextToSpeechModels = useCallback((
        update: Record<string, TextToSpeechModelState> | ((prev: Record<string, TextToSpeechModelState>) => Record<string, TextToSpeechModelState>)
    ) => {
        useChatStore.setState((prev: any) => {
            const current = (prev.runningTextToSpeechModels ?? {}) as Record<string, TextToSpeechModelState>;
            const next: Record<string, TextToSpeechModelState> = typeof update === 'function' ? update(current) : update;
            runningTextToSpeechModelsRef.current = next;
            return { runningTextToSpeechModels: next };
        });
    }, []);

    const { addToast } = useToast();
    const API_BASE = localURL;
    const idleNotifiedRef = useRef<Set<string>>(new Set());
    const loadingIdsRef = useRef<Set<string>>(new Set());
    const textToSpeechModelsRef = useRef(textToSpeechModels);
    const addToastRef = useRef(addToast);
    const selectedTextToSpeechModelIdRef = useRef(selectedTextToSpeechModelId);

    useEffect(() => { runningTextToSpeechModelsRef.current = runningTextToSpeechModels; }, [runningTextToSpeechModels]);
    useEffect(() => { textToSpeechModelsRef.current = textToSpeechModels; }, [textToSpeechModels]);
    useEffect(() => { addToastRef.current = addToast; }, [addToast]);
    useEffect(() => { selectedTextToSpeechModelIdRef.current = selectedTextToSpeechModelId; }, [selectedTextToSpeechModelId]);

    // Load selected Text to Speech model ID from server session data on mount
    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const session = await loadRawSessionData();
                if (!cancelled && session.selectedTextToSpeechModelId) {
                    setSelectedTextToSpeechModelId(session.selectedTextToSpeechModelId);
                }
            } catch (e) {
                console.warn('Failed to load session data for selected Text to Speech model:', e);
            } finally {
                if (!cancelled) sessionLoadedRef.current = true;
            }
        })();
        return () => { cancelled = true; };
    }, []);

    // Persist selected Text to Speech model ID to server session data on change
    useEffect(() => {
        if (!sessionLoadedRef.current) return;
        saveRawSessionData({ selectedTextToSpeechModelId }).catch(e =>
            console.warn('Failed to persist selected Text to Speech model ID:', e)
        );
    }, [selectedTextToSpeechModelId]);

    // Sync selected Text to Speech model and ID to session store
    useEffect(() => {
        if (selectedTextToSpeechModelId) {
            const model = textToSpeechModels.find(m => m.id === selectedTextToSpeechModelId);
            useChatStore.setState({
                selectedTextToSpeechModel: model ?? null,
                selectedTextToSpeechModelId,
            });
        } else {
            useChatStore.setState({
                selectedTextToSpeechModel: null,
                selectedTextToSpeechModelId: null,
            });
        }
    }, [selectedTextToSpeechModelId, textToSpeechModels]);

    const fetchTextToSpeechModelStatusFn = useCallback(async () => {
        const hasRunning = loadingIdsRef.current.size > 0 || Object.values(runningTextToSpeechModelsRef.current).some(m => m.isRunning);
        if (!hasRunning) return;

        try {
            const response = await fetch(`${API_BASE}/text_to_speech_models/status`);
            if (!response.ok) return;

            const data = await response.json();
            const newStatus: Record<string, TextToSpeechModelState> = {};

            for (const m of (data.activeModels || []) as ActiveTextToSpeechModel[]) {
                const prevEntry = runningTextToSpeechModelsRef.current[m.id];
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
                                addToastRef.current("Text to Speech model idle and ready", "success");
                            } else if (!isIdle && idleNotifiedRef.current.has(m.id)) {
                                idleNotifiedRef.current.delete(m.id);
                            }
                        } catch (e) {
                            const message = e instanceof Error ? e.message : "Unknown error";
                            console.error(`Failed to fetch status for Text to Speech model ${m.id}:`, e);
                            addToastRef.current(`Failed to fetch status for Text to Speech model ${m.id}: ${message}`, "error");
                        }
                    } else {
                        newStatus[m.id].isIdle = true;

                        if (!idleNotifiedRef.current.has(m.id)) {
                            idleNotifiedRef.current.add(m.id);
                            addToastRef.current("Text to Speech model idle and ready", "success");
                        }
                    }
                }
            }

            // Preserve optimistic Loading entries while their /load request is still in-flight
            for (const [existingId, existingState] of Object.entries(runningTextToSpeechModelsRef.current)) {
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

            setRunningTextToSpeechModels(newStatus);
        } catch (e) {
            const message = e instanceof Error ? e.message : "Unknown error";
            console.error("Failed to fetch Text to Speech model status", e);
            addToastRef.current(`Failed to fetch Text to Speech model status: ${message}`, "error");
        }
    }, [API_BASE, setRunningTextToSpeechModels]);

    const fetchTextToSpeechModelStatusRef = useRef(fetchTextToSpeechModelStatusFn);
    useEffect(() => { fetchTextToSpeechModelStatusRef.current = fetchTextToSpeechModelStatusFn; }, [fetchTextToSpeechModelStatusFn]);

    const loadTextToSpeechModelsFn = useCallback(async () => {
        setIsLoading(true);
        try {
            const data = await loadAllRawTextToSpeechModels();
            setTextToSpeechModels(data);
            await fetchTextToSpeechModelStatusRef.current();
        } catch (e) {
            const message = e instanceof Error ? e.message : "Unknown error";
            console.error("Failed to load Text to Speech models", e);
            addToastRef.current(`Failed to load Text to Speech models list: ${message}`, "error");
        } finally {
            setIsLoading(false);
        }
    }, []);

    const loadTextToSpeechModelsRef = useRef(loadTextToSpeechModelsFn);
    useEffect(() => { loadTextToSpeechModelsRef.current = loadTextToSpeechModelsFn; }, [loadTextToSpeechModelsFn]);

    const loadTextToSpeechModels = useCallback(async () => { await loadTextToSpeechModelsRef.current(); }, []);

    const saveTextToSpeechModel = useCallback(async (model: TextToSpeechModel) => {
        try {
            await saveRawTextToSpeechModel(model);
            await loadTextToSpeechModelsRef.current();
            return true;
        } catch {
            return false;
        }
    }, []);

    const unloadTextToSpeechModel = useCallback(async (id: string): Promise<boolean> => {
        const wasLoading = loadingIdsRef.current.has(id) || Boolean(runningTextToSpeechModelsRef.current[id]?.isLoadInFlight);
        loadingIdsRef.current.delete(id);

        try {
            const response = await fetch(`${API_BASE}/text_to_speech_models/unload`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id })
            });

            if (response.ok || wasLoading) {
                idleNotifiedRef.current.delete(id);
                setRunningTextToSpeechModels(prev => {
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
                setRunningTextToSpeechModels(prev => {
                    const next = { ...prev };
                    delete next[id];
                    return next;
                });
            }
            const message = e instanceof Error ? e.message : "Unknown error";
            console.error(`Failed to unload Text to Speech model ${id}:`, message);
            return false;
        }
    }, [API_BASE, setRunningTextToSpeechModels]);

    const getServerActiveTextToSpeechModelIds = useCallback(async (): Promise<string[]> => {
        const localKnown = Object.entries(runningTextToSpeechModelsRef.current)
            .filter(([, st]) => st.isRunning)
            .map(([rid]) => rid);
        try {
            const res = await fetch(`${API_BASE}/text_to_speech_models/status`);
            if (!res.ok) return localKnown;
            const data = await res.json();
            const serverIds = (data.activeModels || []).map((m: ActiveTextToSpeechModel) => m.id);
            return Array.from(new Set([...localKnown, ...serverIds]));
        } catch {
            return localKnown;
        }
    }, [API_BASE]);

    const unloadOtherRunningTextToSpeechModels = useCallback(async (targetId: string) => {
        const allRunningIds = await getServerActiveTextToSpeechModelIds();
        const otherRunningIds = allRunningIds.filter(rid => rid !== targetId);

        for (const otherId of otherRunningIds) {
            const otherName = textToSpeechModelsRef.current.find(m => m.id === otherId)?.name || otherId;
            addToastRef.current(`Switching Text to Speech models: Stopping ${otherName} to free resources...`, "info");
            await unloadTextToSpeechModel(otherId);
        }
    }, [getServerActiveTextToSpeechModelIds, unloadTextToSpeechModel]);

    const unloadAllRunningTextToSpeechModels = useCallback(async () => {
        const runningIds = await getServerActiveTextToSpeechModelIds();

        for (const id of runningIds) {
            const name = textToSpeechModelsRef.current.find(m => m.id === id)?.name || id;
            addToastRef.current(`Stopping Text to Speech model ${name} to free resources...`, "info");
            await unloadTextToSpeechModel(id);
        }
    }, [getServerActiveTextToSpeechModelIds, unloadTextToSpeechModel]);

    const deactivateActiveTextToSpeechModelStrategy = useCallback(() => {
        useChatStore.setState({ activeTextToSpeechModelStrategy: null, selectedTextToSpeechModelStrategyId: null });
        saveRawSessionData({ selectedTextToSpeechModelStrategyId: null }).catch(e =>
            console.warn('[useTextToSpeechModelManager] Failed to deactivate Text to Speech model strategy:', e)
        );
    }, []);

    const toggleTextToSpeechModelLoad = useCallback(async (id: string, forceUnload = false) => {
        if (loadingIdsRef.current.has(id) && !forceUnload) return;

        const model = textToSpeechModelsRef.current.find(m => m.id === id);
        if (!model) return;

        const isCloudModel = !!model.apiKey && model.backend && cloudBackends.includes(model.backend as cloudBackend);
        const isClientTransformers = model.backend === 'Transformers' && !model.apiKey;

        if (isCloudModel || isClientTransformers) {
            if (selectedTextToSpeechModelIdRef.current === id) {
                setSelectedTextToSpeechModelId(null);
                addToastRef.current(`${isClientTransformers ? 'In-browser' : 'Cloud'} Text to Speech model ${model.name} deselected`, "info");
            } else {
                await unloadOtherRunningTextToSpeechModels(id);
                setSelectedTextToSpeechModelId(id);
                deactivateActiveTextToSpeechModelStrategy();
                addToastRef.current(`${isClientTransformers ? 'In-browser' : 'Cloud'} Text to Speech model ${model.name} selected`, "success");
            }
            return;
        }

        const isCurrentlyRunning = runningTextToSpeechModelsRef.current[id]?.isRunning;

        if (isCurrentlyRunning && !forceUnload) {
            try {
                addToastRef.current("Stopping Text to Speech model...", "info");
                const success = await unloadTextToSpeechModel(id);
                if (success) {
                    addToastRef.current("Text to Speech model stopped successfully", "success");
                    setSelectedTextToSpeechModelId(prev => prev === id ? null : prev);
                }
            } catch (e: unknown) {
                const message = e instanceof Error ? e.message : "Unknown error";
                addToastRef.current(`Failed to stop Text to Speech model: ${message}`, "error");
            }
        } else if (!isCurrentlyRunning) {
            await unloadOtherRunningTextToSpeechModels(id);
            const modelPath = model.model || '';
            const args = model.backend === 'Llama.cpp' ? buildModelLoadArguments(model as any) : [];

            loadingIdsRef.current.add(id);
            idleNotifiedRef.current.delete(id);
            setRunningTextToSpeechModels(prev => ({
                ...prev,
                [id]: { isRunning: true, status: 'starting', isIdle: false, isLoadInFlight: true },
            }));
            setSelectedTextToSpeechModelId(id);
            deactivateActiveTextToSpeechModelStrategy();

            try {
                addToastRef.current(`Starting Text to Speech model ${model.name}...`, "info");
                const response = await fetch(`${API_BASE}/text_to_speech_models/load`, {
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
                        await unloadTextToSpeechModel(id);
                    }
                    return;
                }

                if (response.ok) {
                    const data = await response.json();
                    addToastRef.current(`Text to Speech model loaded on port ${data.port}`, "success");
                    setRunningTextToSpeechModels(prev => ({
                        ...prev,
                        [id]: {
                            isRunning: true,
                            port: data.port,
                            status: data.status ?? 'ready',
                            isIdle: false,
                        }
                    }));
                    setSelectedTextToSpeechModelId(id);
                    deactivateActiveTextToSpeechModelStrategy();
                    void fetchTextToSpeechModelStatusRef.current();
                } else {
                    throw new Error((await response.json()).error || "Unknown error");
                }
            } catch (e: unknown) {
                loadingIdsRef.current.delete(id);
                idleNotifiedRef.current.delete(id);
                setRunningTextToSpeechModels(prev => {
                    const next = { ...prev };
                    delete next[id];
                    return next;
                });
                setSelectedTextToSpeechModelId(prev => (prev === id ? null : prev));
                const message = e instanceof Error ? e.message : "Unknown error";
                addToastRef.current(`Failed to start Text to Speech model: ${message}`, "error");
            }
        } else if (isCurrentlyRunning) {
            await unloadOtherRunningTextToSpeechModels(id);
            setSelectedTextToSpeechModelId(id);
            deactivateActiveTextToSpeechModelStrategy();
            addToastRef.current(`Text to Speech model ${model.name} selected`, "success");
        }
    }, [API_BASE, unloadTextToSpeechModel, unloadOtherRunningTextToSpeechModels, setRunningTextToSpeechModels, deactivateActiveTextToSpeechModelStrategy]);

    const deleteTextToSpeechModel = useCallback(async (id: string) => {
        if (runningTextToSpeechModelsRef.current[id]?.isRunning || loadingIdsRef.current.has(id)) {
            await unloadTextToSpeechModel(id);
        }
        try {
            await deleteRawTextToSpeechModel(id);
            await loadTextToSpeechModelsRef.current();
            setSelectedTextToSpeechModelId(prev => prev === id ? null : prev);
            return true;
        } catch {
            return false;
        }
    }, [unloadTextToSpeechModel]);

    const hasRunningTextToSpeechModels = Object.values(runningTextToSpeechModels).some(m => m.isRunning);

    useEffect(() => {
        let cancelled = false;

        loadAllRawTextToSpeechModels()
            .then(data => {
                if (!cancelled) {
                    setTextToSpeechModels(data);
                }
            })
            .catch(e => {
                const message = e instanceof Error ? e.message : "Unknown error";
                console.error("Failed to load Text to Speech models", e);
                if (!cancelled) {
                    addToastRef.current(`Failed to load Text to Speech models list: ${message}`, "error");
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

    // Only poll status when at least one Text to Speech model is running locally
    useEffect(() => {
        if (!hasRunningTextToSpeechModels) return;
        const interval = setInterval(() => { void fetchTextToSpeechModelStatusRef.current(); }, 3000);
        return () => clearInterval(interval);
    }, [hasRunningTextToSpeechModels]);

    return {
        textToSpeechModels,
        isLoading,
        saveTextToSpeechModel,
        deleteTextToSpeechModel,
        refresh: loadTextToSpeechModels,
        runningTextToSpeechModels,
        toggleTextToSpeechModelLoad,
        unloadTextToSpeechModel,
        unloadAllRunningTextToSpeechModels,
        selectedTextToSpeechModelId,
        setSelectedTextToSpeechModelId
    };
}