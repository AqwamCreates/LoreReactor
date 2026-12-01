// src/frontend_src/hooks/useChatSessionEffects.ts
import { useEffect, type RefObject } from 'react';
import type { InteractionData, LanguageModel, ModelUsageData } from '../types';
import { getLanguageModelEngine } from '../services/LanguageModelEngine';
import { getLanguageModelStrategyEngine } from '../services/LanguageModelStrategyEngine';
import { loadRawModelUsageData } from '../storages/serverStorage';
import { getGlobalMessageHistory } from '../utilities/timelineLogic';
import { hasTextContent } from '../utilities/chatSessionLogic';
import { localURL } from '../../configurations';

interface ChatSessionEffectsParams {
    interactionData: InteractionData | null;
    selectedLanguageModel: LanguageModel | null;
    autonomousMode: boolean;
    isMultiplayerClient: boolean;
    requestPeerInferenceRef: RefObject<((peerAccountId: string, modelName: string, promptOrMessages: any, onToken: (token: string) => void, signal?: AbortSignal) => Promise<void>) | undefined>;
    isLoadingRef: RefObject<boolean>;
    abortControllerRef: RefObject<AbortController | null>;
    setModelUsageData: (data: ModelUsageData) => void;
    updateRunningLanguageModels: (models: Record<string, { isRunning: boolean; port?: number }>) => void;
    setNumberOfTokens: (tokens: number) => void;
    getState: () => any;
    setState: (state: any) => void;
    resetStream: () => void;
    chatEngine: any;
    addToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export function useChatSessionEffects({
    interactionData,
    selectedLanguageModel,
    autonomousMode,
    isMultiplayerClient,
    requestPeerInferenceRef,
    isLoadingRef,
    abortControllerRef,
    setModelUsageData,
    updateRunningLanguageModels,
    setNumberOfTokens,
    getState,
    setState,
    resetStream,
    chatEngine,
    addToast,
}: ChatSessionEffectsParams) {
    const engine = getLanguageModelEngine();

    // 1. Peer Inference Protocol Binding
    useEffect(() => {
        const engineInstance = getLanguageModelEngine();
        if (typeof (engineInstance as any).setPeerInferenceHandler === 'function') {
            (engineInstance as any).setPeerInferenceHandler(async (modelId: string, prompt: any, onToken: (token: string) => void, signal?: AbortSignal) => {
                if (modelId.startsWith('borrowed-')) {
                    const parts = modelId.split('-');
                    const ownerAccountId = parts[1];
                    if (ownerAccountId && requestPeerInferenceRef.current) {
                        await requestPeerInferenceRef.current(ownerAccountId, modelId, prompt, onToken, signal);
                        return true;
                    }
                }
                return false;
            });
        }
        return () => {
            if (typeof (engineInstance as any).setPeerInferenceHandler === 'function') {
                (engineInstance as any).setPeerInferenceHandler(undefined);
            }
        };
    }, [requestPeerInferenceRef]);

    // 2. Model Usage Data Hydration
    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const usageData = await loadRawModelUsageData();
                if (!cancelled && usageData) setModelUsageData(usageData);
            } catch (e) {
                console.warn('Failed to load model usage data:', e);
            }
        })();
        return () => { cancelled = true; };
    }, [setModelUsageData]);

    // 3. Model Status Polling
    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const response = await fetch(`${localURL}/language_models/status`);
                if (!response.ok || cancelled) return;
                const data = await response.json();
                const status: Record<string, { isRunning: boolean; port?: number }> = {};
                for (const m of data.activeModels || []) status[m.id] = { isRunning: true, port: m.port };
                if (!cancelled) updateRunningLanguageModels(status);
            } catch (e) {
                if (!cancelled) addToast(`Failed to fetch models status: ${e}`);
            }
        })();
        return () => { cancelled = true; };
    }, [updateRunningLanguageModels, addToast]);

    // 4. Model Context Sync
    useEffect(() => {
        if (selectedLanguageModel) engine.setContext(selectedLanguageModel);
    }, [selectedLanguageModel, engine]);

    // 5. Context Token Accounting (Batch-count all messages in a single request)
    useEffect(() => {
        if (!interactionData) return;
        let cancelled = false;
        const timer = setTimeout(async () => {
            const history = getGlobalMessageHistory(interactionData);
            const fullText = history
                .filter(hasTextContent)
                .map(m => m.textContent)
                .join('\n\n');

            if (!fullText) {
                if (!cancelled) setNumberOfTokens(0);
                return;
            }

            const total = await engine.countTokens(fullText);
            if (!cancelled) setNumberOfTokens(total);
        }, 300);

        return () => { 
            cancelled = true; 
            clearTimeout(timer);
        };
    }, [interactionData, setNumberOfTokens, engine]);

    // 6. Autonomous Simulation Lifecycle
    const activeChatId = interactionData?.id;
    const { startAutonomousMode, stopAutonomousMode } = chatEngine;

    useEffect(() => {
        if (autonomousMode && activeChatId && !isMultiplayerClient) {
            const checkCanAct = () => !isLoadingRef.current && !abortControllerRef.current;
            // ✅ Reverted to 4 arguments. ToolContext is now handled internally by useChatEngine.
            startAutonomousMode(
                checkCanAct,
                () => getState().interactionData,
                (data: InteractionData) => { setState({ interactionData: data }); },
                resetStream
            );
        } else {
            stopAutonomousMode();
        }
        return () => { stopAutonomousMode(); };
    }, [autonomousMode, activeChatId, isMultiplayerClient, startAutonomousMode, stopAutonomousMode, isLoadingRef, abortControllerRef, resetStream, getState, setState]);

    // 7. Persist Factorization Machine Weights on Window Unload
    useEffect(() => {
        const handleBeforeUnload = () => {
            try {
                getLanguageModelStrategyEngine().persistFMs().catch(() => {});
            } catch (e) {
                console.warn('Failed to persist FMs on unload:', e);
            }
        };
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => window.removeEventListener('beforeunload', handleBeforeUnload);
    }, []);
}