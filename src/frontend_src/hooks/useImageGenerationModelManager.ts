// src/frontend_src/hooks/useImageGenerationModelManager.ts

import { useState, useEffect, useRef, useCallback } from 'react';
import type { cloudBackend, ImageGenerationModel } from '../types';
import { loadAllRawImageGenerationModels, saveRawImageGenerationModel, deleteRawImageGenerationModel, loadRawSessionData, saveRawSessionData } from '../storages/serverStorage';
import { useToast } from '../contexts/ToastContext';
import { localURL } from '../../configurations';
import { cloudBackends } from '../dictionaries/imageGenerationModelInformation';
import { buildImageGenerationModelLoadArguments } from '../utilities/modelLoadArguments';
import { useChatStore } from './useChatStore';

interface ImageGenerationModelState {
    isRunning: boolean;
    port?: number;
    status?: 'starting' | 'ready' | 'error';
    isIdle?: boolean;
    isLoadInFlight?: boolean;
}

interface ActiveImageGenerationModel {
    id: string;
    port?: number;
    status?: 'starting' | 'ready' | 'error';
}

export function useImageGenerationModelManager() {
    const [imageGenerationModels, setImageGenerationModels] = useState<ImageGenerationModel[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [selectedImageGenerationModelId, setSelectedImageGenerationModelId] = useState<string | null>(null);

    const sessionLoadedRef = useRef(false);
    const runningImageGenerationModels = useChatStore(s => s.runningImageGenerationModels) as Record<string, ImageGenerationModelState>;

    const runningImageGenerationModelsRef = useRef(runningImageGenerationModels);

    const setRunningImageGenerationModels = useCallback((update: Record<string, ImageGenerationModelState> | ((prev: Record<string, ImageGenerationModelState>) => Record<string, ImageGenerationModelState>)) => {
        useChatStore.setState(prev => {
            const current = (prev.runningImageGenerationModels ?? {}) as Record<string, ImageGenerationModelState>;
            const next: Record<string, ImageGenerationModelState> = typeof update === 'function' ? update(current) : update;
            runningImageGenerationModelsRef.current = next;
            return { runningImageGenerationModels: next };
        });
    }, []);

    const { addToast } = useToast();
    const API_BASE = localURL;

    const loadingIdsRef = useRef<Set<string>>(new Set());
    const imageGenerationModelsRef = useRef(imageGenerationModels);
    const addToastRef = useRef(addToast);
    const selectedImageGenerationModelIdRef = useRef(selectedImageGenerationModelId);

    useEffect(() => { runningImageGenerationModelsRef.current = runningImageGenerationModels; }, [runningImageGenerationModels]);
    useEffect(() => { imageGenerationModelsRef.current = imageGenerationModels; }, [imageGenerationModels]);
    useEffect(() => { addToastRef.current = addToast; }, [addToast]);
    useEffect(() => { selectedImageGenerationModelIdRef.current = selectedImageGenerationModelId; }, [selectedImageGenerationModelId]);

    // Load selected image model ID from server session data on mount
    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const session = await loadRawSessionData();
                if (!cancelled && session.selectedImageGenerationModelId) {
                    setSelectedImageGenerationModelId(session.selectedImageGenerationModelId);
                }
            } catch (e) {
                console.warn('Failed to load session data for selected image model:', e);
            } finally {
                if (!cancelled) sessionLoadedRef.current = true;
            }
        })();
        return () => { cancelled = true; };
    }, []);

    // Persist selected image model ID to server session data on change
    useEffect(() => {
        if (!sessionLoadedRef.current) return;
        saveRawSessionData({ selectedImageGenerationModelId }).catch(e =>
            console.warn('Failed to persist selected image model ID:', e)
        );
    }, [selectedImageGenerationModelId]);

    // Sync selected image model and ID to session store
    useEffect(() => {
        if (selectedImageGenerationModelId) {
            const imageGenerationModel = imageGenerationModels.find(m => m.id === selectedImageGenerationModelId);
            useChatStore.setState({
                selectedImageGenerationModel: imageGenerationModel ?? null,
                selectedImageGenerationModelId,
            });
        } else {
            useChatStore.setState({
                selectedImageGenerationModel: null,
                selectedImageGenerationModelId,
            });
        }
    }, [selectedImageGenerationModelId, imageGenerationModels]);

    const fetchImageGenerationModelStatusFn = useCallback(async () => {
        const hasRunning = loadingIdsRef.current.size > 0 || Object.values(runningImageGenerationModelsRef.current).some(m => m.isRunning);
        if (!hasRunning) return;

        try {
            const response = await fetch(`${API_BASE}/image_generation_models/status`);
            if (!response.ok) return;

            const data = await response.json();
            const newStatus: Record<string, ImageGenerationModelState> = {};

            for (const m of (data.activeModels || []) as ActiveImageGenerationModel[]) {
                const prevEntry = runningImageGenerationModelsRef.current[m.id];
                newStatus[m.id] = {
                    isRunning: true,
                    port: m.port,
                    status: m.status,
                    isIdle: m.status === 'ready',
                    ...(prevEntry?.isLoadInFlight ? { isLoadInFlight: true } : {}),
                };
            }

            // Preserve optimistic Loading entries while their /load request is still in-flight
            for (const [existingId, existingState] of Object.entries(runningImageGenerationModelsRef.current)) {
                if ((loadingIdsRef.current.has(existingId) || existingState?.isLoadInFlight) && !newStatus[existingId]) {
                    newStatus[existingId] = existingState ?? {
                        isRunning: true,
                        status: 'starting',
                        isIdle: false,
                        isLoadInFlight: true,
                    };
                }
            }

            setRunningImageGenerationModels(newStatus);
        } catch (e) {
            const message = e instanceof Error ? e.message : "Unknown error";
            console.error("Failed to fetch image model status", e);
            addToastRef.current(`Failed to fetch image model status: ${message}`, "error");
        }
    }, [API_BASE, setRunningImageGenerationModels]);

    const fetchImageGenerationModelStatusRef = useRef(fetchImageGenerationModelStatusFn);
    useEffect(() => { fetchImageGenerationModelStatusRef.current = fetchImageGenerationModelStatusFn; }, [fetchImageGenerationModelStatusFn]);

    const loadImageGenerationModelsFn = useCallback(async () => {
        setIsLoading(true);
        try {
            const data = await loadAllRawImageGenerationModels();
            setImageGenerationModels(data);
            await fetchImageGenerationModelStatusRef.current();
        } catch (e) {
            const message = e instanceof Error ? e.message : "Unknown error";
            console.error("Failed to load image models", e);
            addToastRef.current(`Failed to load image models list: ${message}`, "error");
        } finally {
            setIsLoading(false);
        }
    }, []);

    const loadImageGenerationModelsRef = useRef(loadImageGenerationModelsFn);
    useEffect(() => { loadImageGenerationModelsRef.current = loadImageGenerationModelsFn; }, [loadImageGenerationModelsFn]);

    const loadImageGenerationModels = useCallback(async () => { await loadImageGenerationModelsRef.current(); }, []);

    const saveImageGenerationModel = useCallback(async (imageGenerationModel: ImageGenerationModel) => {
        try {
            await saveRawImageGenerationModel(imageGenerationModel);
            await loadImageGenerationModelsRef.current();
            return true;
        } catch {
            return false;
        }
    }, []);

    const unloadImageGenerationModel = useCallback(async (id: string): Promise<boolean> => {
        const wasLoading = loadingIdsRef.current.has(id) || Boolean(runningImageGenerationModelsRef.current[id]?.isLoadInFlight);
        loadingIdsRef.current.delete(id);

        try {
            const response = await fetch(`${API_BASE}/image_generation_models/unload`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id })
            });

            if (response.ok || wasLoading) {
                setRunningImageGenerationModels(prev => {
                    const next = { ...prev };
                    delete next[id];
                    return next;
                });
                return true;
            }
            return false;
        } catch (e) {
            if (wasLoading) {
                setRunningImageGenerationModels(prev => {
                    const next = { ...prev };
                    delete next[id];
                    return next;
                });
            }
            const message = e instanceof Error ? e.message : "Unknown error";
            console.error(`Failed to unload image model ${id}:`, message);
            return false;
        }
    }, [API_BASE, setRunningImageGenerationModels]);

    const getServerActiveImageGenerationModelIds = useCallback(async (): Promise<string[]> => {
        const localKnown = Object.entries(runningImageGenerationModelsRef.current)
            .filter(([, st]) => st.isRunning)
            .map(([rid]) => rid);
        try {
            const res = await fetch(`${API_BASE}/image_generation_models/status`);
            if (!res.ok) return localKnown;
            const data = await res.json();
            const serverIds = (data.activeModels || []).map((m: ActiveImageGenerationModel) => m.id);
            return Array.from(new Set([...localKnown, ...serverIds]));
        } catch {
            return localKnown;
        }
    }, [API_BASE]);

    const unloadOtherRunningImageGenerationModels = useCallback(async (targetId: string) => {
        const allRunningIds = await getServerActiveImageGenerationModelIds();
        const otherRunningIds = allRunningIds.filter(rid => rid !== targetId);

        for (const otherId of otherRunningIds) {
            const otherName = imageGenerationModelsRef.current.find(m => m.id === otherId)?.name || otherId;
            addToastRef.current(`Switching image models: Stopping ${otherName} to free resources...`, "info");
            await unloadImageGenerationModel(otherId);
        }
    }, [getServerActiveImageGenerationModelIds, unloadImageGenerationModel]);

    const unloadAllRunningImageGenerationModels = useCallback(async () => {
        const runningIds = await getServerActiveImageGenerationModelIds();

        for (const id of runningIds) {
            const name = imageGenerationModelsRef.current.find(m => m.id === id)?.name || id;
            addToastRef.current(`Stopping image model ${name} to free resources for image generation model strategy...`, "info");
            await unloadImageGenerationModel(id);
        }
    }, [getServerActiveImageGenerationModelIds, unloadImageGenerationModel]);

    const deactivateActiveImageGenerationModelStrategy = useCallback(() => {
        useChatStore.setState({ activeImageGenerationModelStrategy: null, selectedImageGenerationModelStrategyId: null });
        saveRawSessionData({ selectedImageGenerationModelStrategyId: null }).catch(e =>
            console.warn('[useImageGenerationModelManager] Failed to deactivate image generation model strategy:', e)
        );
    }, []);

    const toggleImageGenerationModelLoad = useCallback(async (id: string, forceUnload = false) => {
        if (loadingIdsRef.current.has(id) && !forceUnload) return;

        const imageGenerationModel = imageGenerationModelsRef.current.find(m => m.id === id);
        if (!imageGenerationModel) return;

        const isCloudImageGenerationModel = !!imageGenerationModel.apiKey && imageGenerationModel.backend && cloudBackends.includes(imageGenerationModel.backend as cloudBackend);

        if (isCloudImageGenerationModel) {
            if (selectedImageGenerationModelIdRef.current === id) {
                setSelectedImageGenerationModelId(null);
                addToastRef.current(`Cloud image model ${imageGenerationModel.name} deselected`, "info");
            } else {
                await unloadOtherRunningImageGenerationModels(id);
                setSelectedImageGenerationModelId(id);
                deactivateActiveImageGenerationModelStrategy();
                addToastRef.current(`Cloud image model ${imageGenerationModel.name} selected`, "success");
            }
            return;
        }

        const isCurrentlyRunning = runningImageGenerationModelsRef.current[id]?.isRunning;

        if (isCurrentlyRunning && !forceUnload) {
            try {
                addToastRef.current("Stopping image model...", "info");
                const success = await unloadImageGenerationModel(id);
                if (success) {
                    addToastRef.current("Image model stopped successfully", "success");
                    setSelectedImageGenerationModelId(prev => prev === id ? null : prev);
                }
            } catch (e: unknown) {
                const message = e instanceof Error ? e.message : "Unknown error";
                addToastRef.current(`Failed to stop image model: ${message}`, "error");
            }
        }
        else if (!isCurrentlyRunning) {
            await unloadOtherRunningImageGenerationModels(id);
            const modelPath = imageGenerationModel.model || '';
            const args = buildImageGenerationModelLoadArguments(imageGenerationModel);

            loadingIdsRef.current.add(id);
            setRunningImageGenerationModels(prev => ({
                ...prev,
                [id]: { isRunning: true, status: 'starting', isIdle: false, isLoadInFlight: true },
            }));
            setSelectedImageGenerationModelId(id);
            deactivateActiveImageGenerationModelStrategy();

            try {
                addToastRef.current(`Starting image model ${imageGenerationModel.name}...`, "info");
                const response = await fetch(`${API_BASE}/image_generation_models/load`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        id: imageGenerationModel.id,
                        modelPath,
                        args,
                        backend: imageGenerationModel.backend || 'stable-diffusion.cpp',
                        activeModelIds: [imageGenerationModel.id],
                    })
                });

                const wasCancelled = !loadingIdsRef.current.has(id);
                loadingIdsRef.current.delete(id);
                if (wasCancelled) {
                    if (response.ok) {
                        await unloadImageGenerationModel(id);
                    }
                    return;
                }

                if (response.ok) {
                    const data = await response.json();
                    addToastRef.current(`Image model loaded on port ${data.port}`, "success");
                    setRunningImageGenerationModels(prev => ({
                        ...prev,
                        [id]: {
                            isRunning: true,
                            port: data.port,
                            status: data.status ?? 'starting',
                            isIdle: data.status === 'ready',
                        },
                    }));
                    setSelectedImageGenerationModelId(id);
                    deactivateActiveImageGenerationModelStrategy();
                    void fetchImageGenerationModelStatusRef.current();
                } else {
                    throw new Error((await response.json()).error || "Unknown error");
                }
            } catch (e: unknown) {
                loadingIdsRef.current.delete(id);
                setRunningImageGenerationModels(prev => {
                    const next = { ...prev };
                    delete next[id];
                    return next;
                });
                setSelectedImageGenerationModelId(prev => (prev === id ? null : prev));
                const message = e instanceof Error ? e.message : "Unknown error";
                addToastRef.current(`Failed to start image model: ${message}`, "error");
            }
        }
        else if (isCurrentlyRunning) {
            await unloadOtherRunningImageGenerationModels(id);
            setSelectedImageGenerationModelId(id);
            deactivateActiveImageGenerationModelStrategy();
            addToastRef.current(`Image model ${imageGenerationModel.name} selected`, "success");
        }
    }, [API_BASE, unloadImageGenerationModel, unloadOtherRunningImageGenerationModels, setRunningImageGenerationModels, deactivateActiveImageGenerationModelStrategy]);

    const deleteImageGenerationModel = useCallback(async (id: string) => {
        if (runningImageGenerationModelsRef.current[id]?.isRunning || loadingIdsRef.current.has(id)) {
            await unloadImageGenerationModel(id);
        }
        try {
            await deleteRawImageGenerationModel(id);
            await loadImageGenerationModelsRef.current();
            setSelectedImageGenerationModelId(prev => prev === id ? null : prev);
            return true;
        } catch {
            return false;
        }
    }, [unloadImageGenerationModel]);

    const hasRunningImageGenerationModels = Object.values(runningImageGenerationModels).some(m => m.isRunning);

    useEffect(() => {
        let cancelled = false;

        loadAllRawImageGenerationModels()
            .then(data => {
                if (!cancelled) {
                    setImageGenerationModels(data);
                }
            })
            .catch(e => {
                const message = e instanceof Error ? e.message : "Unknown error";
                console.error("Failed to load image models", e);
                if (!cancelled) {
                    addToastRef.current(`Failed to load image models list: ${message}`, "error");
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

    // Only poll status when at least one image model is actually running
    useEffect(() => {
        if (!hasRunningImageGenerationModels) return;
        const interval = setInterval(() => { void fetchImageGenerationModelStatusRef.current(); }, 3000);
        return () => clearInterval(interval);
    }, [hasRunningImageGenerationModels]);

    return {
        imageGenerationModels,
        isLoading,
        saveImageGenerationModel,
        deleteImageGenerationModel,
        refresh: loadImageGenerationModels,
        runningImageGenerationModels,
        toggleImageGenerationModelLoad,
        unloadImageGenerationModel,
        unloadAllRunningImageGenerationModels,
        selectedImageGenerationModelId,
        setSelectedImageGenerationModelId
    };
}