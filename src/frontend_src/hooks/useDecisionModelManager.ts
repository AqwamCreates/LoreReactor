// src/frontend_src/hooks/useDecisionModelManager.ts

import { useState, useEffect, useRef, useCallback } from 'react';
import type { cloudBackend, DecisionModel } from '../types';
import { loadAllRawDecisionModels, saveRawDecisionModel, deleteRawDecisionModel, loadRawSessionData, saveRawSessionData } from '../storages/serverStorage';
import { useToast } from '../contexts/ToastContext';
import { localAddress, localURL } from '../../configurations';
import { cloudBackends } from '../dictionaries/languageModelInformation';
import { buildModelLoadArguments } from '../utilities/modelLoadArguments';
import { useChatStore } from './useChatStore';

interface DecisionModelState {
    isRunning: boolean;
    port?: number;
    status?: 'starting' | 'ready' | 'error';
    isIdle?: boolean;
}

interface DecisionModelSlot {
    busy?: boolean;
    processing?: boolean;
}

interface ActiveDecisionModel {
    id: string;
    port?: number;
    status?: 'starting' | 'ready' | 'error';
    backend?: string;
}

export function useDecisionModelManager() {
    const [decisionModels, setDecisionModels] = useState<DecisionModel[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [selectedDecisionModelId, setSelectedDecisionModelId] = useState<string | null>(null);

    const sessionLoadedRef = useRef(false);
    const runningDecisionModels = useChatStore(s => s.runningDecisionModels) as Record<string, DecisionModelState>;

    const setRunningDecisionModels = useCallback((update: Record<string, DecisionModelState> | ((prev: Record<string, DecisionModelState>) => Record<string, DecisionModelState>)) => {
        useChatStore.setState(prev => ({
            runningDecisionModels: typeof update === 'function'
                ? update(prev.runningDecisionModels as Record<string, DecisionModelState>)
                : update,
        }));
    }, []);

    const { addToast } = useToast();
    const API_BASE = localURL;
    const idleNotifiedRef = useRef<Set<string>>(new Set());
    const runningDecisionModelsRef = useRef(runningDecisionModels);
    const decisionModelsRef = useRef(decisionModels);
    const addToastRef = useRef(addToast);
    const selectedDecisionModelIdRef = useRef(selectedDecisionModelId);

    useEffect(() => { runningDecisionModelsRef.current = runningDecisionModels; }, [runningDecisionModels]);
    useEffect(() => { decisionModelsRef.current = decisionModels; }, [decisionModels]);
    useEffect(() => { addToastRef.current = addToast; }, [addToast]);
    useEffect(() => { selectedDecisionModelIdRef.current = selectedDecisionModelId; }, [selectedDecisionModelId]);

    // Load selected decision model ID from server session data on mount
    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const session = await loadRawSessionData();
                if (!cancelled && session.selectedDecisionModelId) {
                    setSelectedDecisionModelId(session.selectedDecisionModelId);
                }
            } catch (e) {
                console.warn('Failed to load session data for selected decision model:', e);
            } finally {
                if (!cancelled) sessionLoadedRef.current = true;
            }
        })();
        return () => { cancelled = true; };
    }, []);

    // Persist selected decision model ID to server session data on change
    useEffect(() => {
        if (!sessionLoadedRef.current) return;
        saveRawSessionData({ selectedDecisionModelId: selectedDecisionModelId }).catch(e =>
            console.warn('Failed to persist selected decision model ID:', e)
        );
    }, [selectedDecisionModelId]);

    // Sync selected decision model and ID to session store
    useEffect(() => {
        if (selectedDecisionModelId) {
            const decisionModel = decisionModels.find(m => m.id === selectedDecisionModelId);
            useChatStore.setState({
                selectedDecisionModel: decisionModel ?? null,
                selectedDecisionModelId,
            });
        } else {
            useChatStore.setState({
                selectedDecisionModel: null,
                selectedDecisionModelId: null,
            });
        }
    }, [selectedDecisionModelId, decisionModels]);

    const fetchDecisionModelStatusFn = useCallback(async () => {
        const hasRunning = Object.values(runningDecisionModelsRef.current).some(m => m.isRunning);
        if (!hasRunning) return;

        try {
            const response = await fetch(`${API_BASE}/decision_models/status`);
            if (!response.ok) return;

            const data = await response.json();
            const newStatus: Record<string, DecisionModelState> = {};

            for (const m of (data.activeModels || []) as ActiveDecisionModel[]) {
                const prevIdle = runningDecisionModelsRef.current[m.id]?.isIdle ?? false;

                newStatus[m.id] = {
                    isRunning: true,
                    port: m.port,
                    status: m.status,
                    isIdle: prevIdle,
                };

                if (m.status === 'ready' && m.port) {
                    const resolvedBackend = m.backend ?? decisionModelsRef.current.find(dm => dm.id === m.id)?.backend;

                    if (resolvedBackend === 'Llama.cpp') {
                        try {
                            const slotsRes = await fetch(`${localAddress}:${m.port}/slots`);
                            if (!slotsRes.ok) continue;

                            const slots: unknown = await slotsRes.json();
                            const allIdle = Array.isArray(slots) &&
                                slots.length > 0 &&
                                slots.every((s: unknown) => {
                                    if (typeof s !== 'object' || s === null) return false;
                                    const slot = s as DecisionModelSlot;
                                    return !slot.busy && !slot.processing;
                                });

                            newStatus[m.id].isIdle = allIdle;

                            if (allIdle && !idleNotifiedRef.current.has(m.id)) {
                                idleNotifiedRef.current.add(m.id);
                                addToastRef.current("Decision model idle and ready", "success");
                            } else if (!allIdle && idleNotifiedRef.current.has(m.id)) {
                                idleNotifiedRef.current.delete(m.id);
                            }
                        } catch (e) {
                            const message = e instanceof Error ? e.message : "Unknown error";
                            console.error(`Failed to fetch status for decision model ${m.id}:`, e);
                            addToastRef.current(`Failed to fetch status for decision model ${m.id}: ${message}`, "error");
                        }
                    } else {
                        newStatus[m.id].isIdle = true;

                        if (!idleNotifiedRef.current.has(m.id)) {
                            idleNotifiedRef.current.add(m.id);
                            addToastRef.current("Decision model idle and ready", "success");
                        }
                    }
                }
            }

            const activeIds = new Set(data.activeModels?.map((m: ActiveDecisionModel) => m.id) || []);
            for (const id of idleNotifiedRef.current) {
                if (!activeIds.has(id)) idleNotifiedRef.current.delete(id);
            }

            setRunningDecisionModels(newStatus);
        } catch (e) {
            const message = e instanceof Error ? e.message : "Unknown error";
            console.error("Failed to fetch decision model status", e);
            addToastRef.current(`Failed to fetch decision model status: ${message}`, "error");
        }
    }, [API_BASE, setRunningDecisionModels]);

    const fetchDecisionModelStatusRef = useRef(fetchDecisionModelStatusFn);
    useEffect(() => { fetchDecisionModelStatusRef.current = fetchDecisionModelStatusFn; }, [fetchDecisionModelStatusFn]);

    const loadDecisionModelsFn = useCallback(async () => {
        setIsLoading(true);
        try {
            const data = await loadAllRawDecisionModels();
            setDecisionModels(data);
            await fetchDecisionModelStatusRef.current();
        } catch (e) {
            const message = e instanceof Error ? e.message : "Unknown error";
            console.error("Failed to load decision models", e);
            addToastRef.current(`Failed to load decision models list: ${message}`, "error");
        } finally {
            setIsLoading(false);
        }
    }, []);

    const loadDecisionModelsRef = useRef(loadDecisionModelsFn);
    useEffect(() => { loadDecisionModelsRef.current = loadDecisionModelsFn; }, [loadDecisionModelsFn]);

    const loadDecisionModels = useCallback(async () => { await loadDecisionModelsRef.current(); }, []);

    const saveDecisionModel = useCallback(async (decisionModel: DecisionModel) => {
        try {
            await saveRawDecisionModel(decisionModel);
            await loadDecisionModelsRef.current();
            return true;
        } catch {
            return false;
        }
    }, []);

    const unloadDecisionModel = useCallback(async (id: string): Promise<boolean> => {
        try {
            const response = await fetch(`${API_BASE}/decision_models/unload`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id })
            });

            if (response.ok) {
                idleNotifiedRef.current.delete(id);
                setRunningDecisionModels(prev => {
                    const next = { ...prev };
                    delete next[id];
                    return next;
                });
                return true;
            }
            return false;
        } catch (e) {
            const message = e instanceof Error ? e.message : "Unknown error";
            console.error(`Failed to unload decision model ${id}:`, message);
            return false;
        }
    }, [API_BASE, setRunningDecisionModels]);

    const getServerActiveDecisionModelIds = useCallback(async (): Promise<string[]> => {
        const localKnown = Object.entries(runningDecisionModelsRef.current)
            .filter(([, st]) => st.isRunning)
            .map(([rid]) => rid);
        try {
            const res = await fetch(`${API_BASE}/decision_models/status`);
            if (!res.ok) return localKnown;
            const data = await res.json();
            const serverIds = (data.activeModels || []).map((m: ActiveDecisionModel) => m.id);
            return Array.from(new Set([...localKnown, ...serverIds]));
        } catch {
            return localKnown;
        }
    }, [API_BASE]);

    const unloadOtherRunningDecisionModels = useCallback(async (targetId: string) => {
        const allRunningIds = await getServerActiveDecisionModelIds();
        const otherRunningIds = allRunningIds.filter(rid => rid !== targetId);

        for (const otherId of otherRunningIds) {
            const otherName = decisionModelsRef.current.find(m => m.id === otherId)?.name || otherId;
            addToastRef.current(`Switching decision models: Stopping ${otherName} to free resources...`, "info");
            await unloadDecisionModel(otherId);
        }
    }, [getServerActiveDecisionModelIds, unloadDecisionModel]);

    const unloadAllRunningDecisionModels = useCallback(async () => {
        const runningIds = await getServerActiveDecisionModelIds();

        for (const id of runningIds) {
            const name = decisionModelsRef.current.find(m => m.id === id)?.name || id;
            addToastRef.current(`Stopping decision model ${name} to free resources for decision model strategy...`, "info");
            await unloadDecisionModel(id);
        }
    }, [getServerActiveDecisionModelIds, unloadDecisionModel]);

    const deactivateActiveDecisionModelStrategy = useCallback(() => {
        useChatStore.setState({ activeDecisionModelStrategy: null, selectedDecisionModelStrategyId: null });
        saveRawSessionData({ selectedDecisionModelStrategyId: null }).catch(e =>
            console.warn('[useDecisionModelManager] Failed to deactivate decision model strategy:', e)
        );
    }, []);

    const toggleDecisionModelLoad = useCallback(async (id: string, forceUnload = false) => {
        const decisionModel = decisionModelsRef.current.find(m => m.id === id);
        if (!decisionModel) return;

        const isCloudBackend = !!decisionModel.backend && cloudBackends.includes(decisionModel.backend as cloudBackend);
        const isCloudDecisionModel = (!!decisionModel.apiKey && isCloudBackend) || decisionModel.backend === 'Other';

        if (isCloudBackend && !isCloudDecisionModel) {
            addToastRef.current(`Cloud decision model ${decisionModel.name} requires an API key`, "error");
            return;
        }

        if (isCloudDecisionModel) {
            if (selectedDecisionModelIdRef.current === id) {
                setSelectedDecisionModelId(null);
                addToastRef.current(`Cloud decision model ${decisionModel.name} deselected`, "info");
            } else {
                await unloadOtherRunningDecisionModels(id);
                setSelectedDecisionModelId(id);
                deactivateActiveDecisionModelStrategy();
                addToastRef.current(`Cloud decision model ${decisionModel.name} selected`, "success");
            }
            return;
        }

        const isCurrentlyRunning = runningDecisionModelsRef.current[id]?.isRunning;

        if (isCurrentlyRunning && !forceUnload) {
            try {
                addToastRef.current("Stopping decision model...", "info");
                const success = await unloadDecisionModel(id);
                if (success) {
                    addToastRef.current("Decision model stopped successfully", "success");
                    setSelectedDecisionModelId(prev => prev === id ? null : prev);
                }
            } catch (e: unknown) {
                const message = e instanceof Error ? e.message : "Unknown error";
                addToastRef.current(`Failed to stop decision model: ${message}`, "error");
            }
        }
        else if (!isCurrentlyRunning) {
            await unloadOtherRunningDecisionModels(id);
            const modelPath = decisionModel.model || '';
            const args = decisionModel.backend === 'Llama.cpp' ? buildModelLoadArguments(decisionModel as any) : [];

            try {
                addToastRef.current(`Starting decision model ${decisionModel.name}...`, "info");
                const response = await fetch(`${API_BASE}/decision_models/load`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        id: decisionModel.id,
                        modelPath,
                        args,
                        backend: decisionModel.backend,
                        activeModelIds: [decisionModel.id],
                    })
                });

                if (response.ok) {
                    const data = await response.json();
                    addToastRef.current(`Decision model loaded on port ${data.port}`, "success");
                    setRunningDecisionModels(prev => ({ ...prev, [id]: { isRunning: true, port: data.port, status: 'ready', isIdle: false } }));
                    setSelectedDecisionModelId(id);
                    deactivateActiveDecisionModelStrategy();
                } else {
                    throw new Error((await response.json()).error || "Unknown error");
                }
            } catch (e: unknown) {
                const message = e instanceof Error ? e.message : "Unknown error";
                addToastRef.current(`Failed to start decision model: ${message}`, "error");
            }
        }
        else if (isCurrentlyRunning) {
            await unloadOtherRunningDecisionModels(id);
            setSelectedDecisionModelId(id);
            deactivateActiveDecisionModelStrategy();
            addToastRef.current(`Decision model ${decisionModel.name} selected`, "success");
        }
    }, [API_BASE, unloadDecisionModel, unloadOtherRunningDecisionModels, setRunningDecisionModels, deactivateActiveDecisionModelStrategy]);

    const deleteDecisionModel = useCallback(async (id: string) => {
        if (runningDecisionModelsRef.current[id]?.isRunning) {
            await unloadDecisionModel(id);
        }
        try {
            await deleteRawDecisionModel(id);
            await loadDecisionModelsRef.current();
            setSelectedDecisionModelId(prev => prev === id ? null : prev);
            return true;
        } catch {
            return false;
        }
    }, [unloadDecisionModel]);

    const hasRunningDecisionModels = Object.values(runningDecisionModels).some(m => m.isRunning);

    useEffect(() => {
        let cancelled = false;

        loadAllRawDecisionModels()
            .then(data => {
                if (!cancelled) {
                    setDecisionModels(data);
                }
            })
            .catch(e => {
                const message = e instanceof Error ? e.message : "Unknown error";
                console.error("Failed to load decision models", e);
                if (!cancelled) {
                    addToastRef.current(`Failed to load decision models list: ${message}`, "error");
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

    // Only poll status when at least one decision model is actually running
    useEffect(() => {
        if (!hasRunningDecisionModels) return;
        const interval = setInterval(() => { void fetchDecisionModelStatusRef.current(); }, 3000);
        return () => clearInterval(interval);
    }, [hasRunningDecisionModels]);

    return {
        decisionModels,
        isLoading,
        saveDecisionModel,
        deleteDecisionModel,
        refresh: loadDecisionModels,
        runningDecisionModels,
        toggleDecisionModelLoad,
        unloadDecisionModel,
        unloadAllRunningDecisionModels,
        selectedDecisionModelId,
        setSelectedDecisionModelId
    };
}