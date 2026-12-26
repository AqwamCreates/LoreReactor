// src/frontend_src/hooks/useVideoGenerationModelManager.ts

import { useState, useEffect, useRef, useCallback } from 'react';
import type { cloudBackend, VideoGenerationModel } from '../types';
import { loadAllRawVideoGenerationModels, saveRawVideoGenerationModel, deleteRawVideoGenerationModel, loadRawSessionData, saveRawSessionData } from '../storages/serverStorage';
import { useToast } from '../contexts/ToastContext';
import { localURL } from '../../configurations';
import { cloudBackends } from '../dictionaries/languageModelInformation';
import { useChatStore } from './useChatStore';

interface VideoGenerationModelState {
    isRunning: boolean;
    port?: number;
    status?: 'starting' | 'ready' | 'error';
    isIdle?: boolean;
    isLoadInFlight?: boolean;
}

interface ActiveVideoGenerationModel {
    id: string;
    port?: number;
    status?: 'starting' | 'ready' | 'error';
}

export function useVideoGenerationModelManager() {
    const [videoGenerationModels, setVideoGenerationModels] = useState<VideoGenerationModel[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [selectedVideoGenerationModelId, setSelectedVideoGenerationModelId] = useState<string | null>(null);

    const sessionLoadedRef = useRef(false);
    const runningVideoGenerationModels = useChatStore(s => (s as any).runningVideoGenerationModels ?? {}) as Record<string, VideoGenerationModelState>;

    const runningVideoGenerationModelsRef = useRef(runningVideoGenerationModels);

    const setRunningVideoGenerationModels = useCallback((update: Record<string, VideoGenerationModelState> | ((prev: Record<string, VideoGenerationModelState>) => Record<string, VideoGenerationModelState>)) => {
        useChatStore.setState((prev: any) => {
            const current = (prev.runningVideoGenerationModels ?? {}) as Record<string, VideoGenerationModelState>;
            const next: Record<string, VideoGenerationModelState> = typeof update === 'function' ? update(current) : update;
            runningVideoGenerationModelsRef.current = next;
            return { runningVideoGenerationModels: next };
        });
    }, []);

    const { addToast } = useToast();
    const API_BASE = localURL;

    const loadingIdsRef = useRef<Set<string>>(new Set());
    const videoGenerationModelsRef = useRef(videoGenerationModels);
    const addToastRef = useRef(addToast);
    const selectedVideoGenerationModelIdRef = useRef(selectedVideoGenerationModelId);

    useEffect(() => { runningVideoGenerationModelsRef.current = runningVideoGenerationModels; }, [runningVideoGenerationModels]);
    useEffect(() => { videoGenerationModelsRef.current = videoGenerationModels; }, [videoGenerationModels]);
    useEffect(() => { addToastRef.current = addToast; }, [addToast]);
    useEffect(() => { selectedVideoGenerationModelIdRef.current = selectedVideoGenerationModelId; }, [selectedVideoGenerationModelId]);

    // Load selected video model ID from server session data on mount
    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const session = await loadRawSessionData();
                if (!cancelled && session.selectedVideoGenerationModelId) {
                    setSelectedVideoGenerationModelId(session.selectedVideoGenerationModelId);
                }
            } catch (e) {
                console.warn('Failed to load session data for selected video model:', e);
            } finally {
                if (!cancelled) sessionLoadedRef.current = true;
            }
        })();
        return () => { cancelled = true; };
    }, []);

    // Persist selected video model ID to server session data on change
    useEffect(() => {
        if (!sessionLoadedRef.current) return;
        saveRawSessionData({ selectedVideoGenerationModelId }).catch(e =>
            console.warn('Failed to persist selected video model ID:', e)
        );
    }, [selectedVideoGenerationModelId]);

    // Sync selected video model and ID to session store
    useEffect(() => {
        if (selectedVideoGenerationModelId) {
            const videoGenerationModel = videoGenerationModels.find(m => m.id === selectedVideoGenerationModelId);
            useChatStore.setState({
                selectedVideoGenerationModel: videoGenerationModel ?? null,
                selectedVideoGenerationModelId,
            });
        } else {
            useChatStore.setState({
                selectedVideoGenerationModel: null,
                selectedVideoGenerationModelId,
            });
        }
    }, [selectedVideoGenerationModelId, videoGenerationModels]);

    const fetchVideoGenerationModelStatusFn = useCallback(async () => {
        const hasRunning = loadingIdsRef.current.size > 0 || Object.values(runningVideoGenerationModelsRef.current).some(m => m.isRunning);
        if (!hasRunning) return;

        try {
            const response = await fetch(`${API_BASE}/video_generation_models/status`);
            if (!response.ok) return;

            const data = await response.json();
            const newStatus: Record<string, VideoGenerationModelState> = {};

            for (const m of (data.activeModels || []) as ActiveVideoGenerationModel[]) {
                const prevEntry = runningVideoGenerationModelsRef.current[m.id];
                newStatus[m.id] = {
                    isRunning: true,
                    port: m.port,
                    status: m.status,
                    isIdle: m.status === 'ready',
                    ...(prevEntry?.isLoadInFlight ? { isLoadInFlight: true } : {}),
                };
            }

            // Preserve optimistic Loading entries while their /load request is still in-flight
            for (const [existingId, existingState] of Object.entries(runningVideoGenerationModelsRef.current)) {
                if ((loadingIdsRef.current.has(existingId) || existingState?.isLoadInFlight) && !newStatus[existingId]) {
                    newStatus[existingId] = existingState ?? {
                        isRunning: true,
                        status: 'starting',
                        isIdle: false,
                        isLoadInFlight: true,
                    };
                }
            }

            setRunningVideoGenerationModels(newStatus);
        } catch (e) {
            const message = e instanceof Error ? e.message : "Unknown error";
            console.error("Failed to fetch video model status", e);
            addToastRef.current(`Failed to fetch video model status: ${message}`, "error");
        }
    }, [API_BASE, setRunningVideoGenerationModels]);

    const fetchVideoGenerationModelStatusRef = useRef(fetchVideoGenerationModelStatusFn);
    useEffect(() => { fetchVideoGenerationModelStatusRef.current = fetchVideoGenerationModelStatusFn; }, [fetchVideoGenerationModelStatusFn]);

    const loadVideoGenerationModelsFn = useCallback(async () => {
        setIsLoading(true);
        try {
            const data = await loadAllRawVideoGenerationModels();
            setVideoGenerationModels(data);
            await fetchVideoGenerationModelStatusRef.current();
        } catch (e) {
            const message = e instanceof Error ? e.message : "Unknown error";
            console.error("Failed to load video models", e);
            addToastRef.current(`Failed to load video models list: ${message}`, "error");
        } finally {
            setIsLoading(false);
        }
    }, []);

    const loadVideoGenerationModelsRef = useRef(loadVideoGenerationModelsFn);
    useEffect(() => { loadVideoGenerationModelsRef.current = loadVideoGenerationModelsFn; }, [loadVideoGenerationModelsFn]);

    const loadVideoGenerationModels = useCallback(async () => { await loadVideoGenerationModelsRef.current(); }, []);

    const saveVideoGenerationModel = useCallback(async (videoGenerationModel: VideoGenerationModel) => {
        try {
            await saveRawVideoGenerationModel(videoGenerationModel);
            await loadVideoGenerationModelsRef.current();
            return true;
        } catch {
            return false;
        }
    }, []);

    const unloadVideoGenerationModel = useCallback(async (id: string): Promise<boolean> => {
        const wasLoading = loadingIdsRef.current.has(id) || Boolean(runningVideoGenerationModelsRef.current[id]?.isLoadInFlight);
        loadingIdsRef.current.delete(id);

        try {
            const response = await fetch(`${API_BASE}/video_generation_models/unload`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id })
            });

            if (response.ok || wasLoading) {
                setRunningVideoGenerationModels(prev => {
                    const next = { ...prev };
                    delete next[id];
                    return next;
                });
                return true;
            }
            return false;
        } catch (e) {
            if (wasLoading) {
                setRunningVideoGenerationModels(prev => {
                    const next = { ...prev };
                    delete next[id];
                    return next;
                });
            }
            const message = e instanceof Error ? e.message : "Unknown error";
            console.error(`Failed to unload video model ${id}:`, message);
            return false;
        }
    }, [API_BASE, setRunningVideoGenerationModels]);

    const getServerActiveVideoGenerationModelIds = useCallback(async (): Promise<string[]> => {
        const localKnown = Object.entries(runningVideoGenerationModelsRef.current)
            .filter(([, st]) => st.isRunning)
            .map(([rid]) => rid);
        try {
            const res = await fetch(`${API_BASE}/video_generation_models/status`);
            if (!res.ok) return localKnown;
            const data = await res.json();
            const serverIds = (data.activeModels || []).map((m: ActiveVideoGenerationModel) => m.id);
            return Array.from(new Set([...localKnown, ...serverIds]));
        } catch {
            return localKnown;
        }
    }, [API_BASE]);

    const unloadOtherRunningVideoGenerationModels = useCallback(async (targetId: string) => {
        const allRunningIds = await getServerActiveVideoGenerationModelIds();
        const otherRunningIds = allRunningIds.filter(rid => rid !== targetId);

        for (const otherId of otherRunningIds) {
            const otherName = videoGenerationModelsRef.current.find(m => m.id === otherId)?.name || otherId;
            addToastRef.current(`Switching video models: Stopping ${otherName} to free resources...`, "info");
            await unloadVideoGenerationModel(otherId);
        }
    }, [getServerActiveVideoGenerationModelIds, unloadVideoGenerationModel]);

    const unloadAllRunningVideoGenerationModels = useCallback(async () => {
        const runningIds = await getServerActiveVideoGenerationModelIds();

        for (const id of runningIds) {
            const name = videoGenerationModelsRef.current.find(m => m.id === id)?.name || id;
            addToastRef.current(`Stopping video model ${name} to free resources for video generation model strategy...`, "info");
            await unloadVideoGenerationModel(id);
        }
    }, [getServerActiveVideoGenerationModelIds, unloadVideoGenerationModel]);

    const deactivateActiveVideoGenerationModelStrategy = useCallback(() => {
        useChatStore.setState({ activeVideoGenerationModelStrategy: null, selectedVideoGenerationModelStrategyId: null });
        saveRawSessionData({ selectedVideoGenerationModelStrategyId: null }).catch(e =>
            console.warn('[useVideoGenerationModelManager] Failed to deactivate video generation model strategy:', e)
        );
    }, []);

    const toggleVideoGenerationModelLoad = useCallback(async (id: string, forceUnload = false) => {
        if (loadingIdsRef.current.has(id) && !forceUnload) return;

        const videoGenerationModel = videoGenerationModelsRef.current.find(m => m.id === id);
        if (!videoGenerationModel) return;

        const isCloudVideoGenerationModel = !!videoGenerationModel.apiKey || (videoGenerationModel.backend && cloudBackends.includes(videoGenerationModel.backend as cloudBackend));

        if (isCloudVideoGenerationModel) {
            if (selectedVideoGenerationModelIdRef.current === id) {
                setSelectedVideoGenerationModelId(null);
                addToastRef.current(`Cloud video model ${videoGenerationModel.name} deselected`, "info");
            } else {
                await unloadOtherRunningVideoGenerationModels(id);
                setSelectedVideoGenerationModelId(id);
                deactivateActiveVideoGenerationModelStrategy();
                addToastRef.current(`Cloud video model ${videoGenerationModel.name} selected`, "success");
            }
            return;
        }

        const isCurrentlyRunning = runningVideoGenerationModelsRef.current[id]?.isRunning;

        if (isCurrentlyRunning && !forceUnload) {
            try {
                addToastRef.current("Stopping video model...", "info");
                const success = await unloadVideoGenerationModel(id);
                if (success) {
                    addToastRef.current("Video model stopped successfully", "success");
                    setSelectedVideoGenerationModelId(prev => prev === id ? null : prev);
                }
            } catch (e: unknown) {
                const message = e instanceof Error ? e.message : "Unknown error";
                addToastRef.current(`Failed to stop video model: ${message}`, "error");
            }
        }
        else if (!isCurrentlyRunning) {
            await unloadOtherRunningVideoGenerationModels(id);
            const modelPath = videoGenerationModel.model || '';

            loadingIdsRef.current.add(id);
            setRunningVideoGenerationModels(prev => ({
                ...prev,
                [id]: { isRunning: true, status: 'starting', isIdle: false, isLoadInFlight: true },
            }));
            setSelectedVideoGenerationModelId(id);
            deactivateActiveVideoGenerationModelStrategy();

            try {
                addToastRef.current(`Starting video model ${videoGenerationModel.name}...`, "info");
                const response = await fetch(`${API_BASE}/video_generation_models/load`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        id: videoGenerationModel.id,
                        modelPath,
                        args: [],
                        backend: videoGenerationModel.backend,
                        activeModelIds: [videoGenerationModel.id],
                    })
                });

                const wasCancelled = !loadingIdsRef.current.has(id);
                loadingIdsRef.current.delete(id);
                if (wasCancelled) {
                    if (response.ok) {
                        await unloadVideoGenerationModel(id);
                    }
                    return;
                }

                if (response.ok) {
                    const data = await response.json();
                    addToastRef.current(`Video model loaded on port ${data.port}`, "success");
                    setRunningVideoGenerationModels(prev => ({
                        ...prev,
                        [id]: {
                            isRunning: true,
                            port: data.port,
                            status: data.status ?? 'starting',
                            isIdle: data.status === 'ready',
                        },
                    }));
                    setSelectedVideoGenerationModelId(id);
                    deactivateActiveVideoGenerationModelStrategy();
                    void fetchVideoGenerationModelStatusRef.current();
                } else {
                    throw new Error((await response.json()).error || "Unknown error");
                }
            } catch (e: unknown) {
                loadingIdsRef.current.delete(id);
                setRunningVideoGenerationModels(prev => {
                    const next = { ...prev };
                    delete next[id];
                    return next;
                });
                setSelectedVideoGenerationModelId(prev => (prev === id ? null : prev));
                const message = e instanceof Error ? e.message : "Unknown error";
                addToastRef.current(`Failed to start video model: ${message}`, "error");
            }
        }
        else if (isCurrentlyRunning) {
            await unloadOtherRunningVideoGenerationModels(id);
            setSelectedVideoGenerationModelId(id);
            deactivateActiveVideoGenerationModelStrategy();
            addToastRef.current(`Video model ${videoGenerationModel.name} selected`, "success");
        }
    }, [API_BASE, unloadVideoGenerationModel, unloadOtherRunningVideoGenerationModels, setRunningVideoGenerationModels, deactivateActiveVideoGenerationModelStrategy]);

    const deleteVideoGenerationModel = useCallback(async (id: string) => {
        if (runningVideoGenerationModelsRef.current[id]?.isRunning || loadingIdsRef.current.has(id)) {
            await unloadVideoGenerationModel(id);
        }
        try {
            await deleteRawVideoGenerationModel(id);
            await loadVideoGenerationModelsRef.current();
            setSelectedVideoGenerationModelId(prev => prev === id ? null : prev);
            return true;
        } catch {
            return false;
        }
    }, [unloadVideoGenerationModel]);

    const hasRunningVideoGenerationModels = Object.values(runningVideoGenerationModels).some(m => m.isRunning);

    useEffect(() => {
        let cancelled = false;

        loadAllRawVideoGenerationModels()
            .then(data => {
                if (!cancelled) {
                    setVideoGenerationModels(data);
                }
            })
            .catch(e => {
                const message = e instanceof Error ? e.message : "Unknown error";
                console.error("Failed to load video models", e);
                if (!cancelled) {
                    addToastRef.current(`Failed to load video models list: ${message}`, "error");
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

    // Only poll status when at least one video model is actually running
    useEffect(() => {
        if (!hasRunningVideoGenerationModels) return;
        const interval = setInterval(() => { void fetchVideoGenerationModelStatusRef.current(); }, 3000);
        return () => clearInterval(interval);
    }, [hasRunningVideoGenerationModels]);

    return {
        videoGenerationModels,
        isLoading,
        saveVideoGenerationModel,
        deleteVideoGenerationModel,
        refresh: loadVideoGenerationModels,
        runningVideoGenerationModels,
        toggleVideoGenerationModelLoad,
        unloadVideoGenerationModel,
        unloadAllRunningVideoGenerationModels,
        selectedVideoGenerationModelId,
        setSelectedVideoGenerationModelId
    };
}