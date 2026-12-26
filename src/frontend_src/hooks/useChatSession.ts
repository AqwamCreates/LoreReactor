// src/frontend_src/hooks/useChatSession.ts

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useChatStore } from './useChatStore';
import { useGenerationStore } from './useGenerationStore';
import { useEntitiesStore, type RunningModelStatusMap } from './useEntitiesStore';
import { useChatUI } from './useChatUI';
import { useToast } from '../contexts/ToastContext';
import { chatSessionCoordinator } from '../services/ChatSessionCoordinator';
import { MultiplayerEvents } from '../services/MultiplayerEvents';
import { speculativeMarkovEngine } from '../services/SpeculativeMarkovEngine';
import { getLanguageModelEngine } from '../services/LanguageModelEngine';
import { getTextToSpeechModelEngine } from '../services/TextToSpeechModelEngine';
import { getSpeechToTextModelEngine } from '../services/SpeechToTextModelEngine';
import { getImageGenerationModelEngine } from '../services/ImageGenerationModelEngine';
import { getVideoGenerationModelEngine } from '../services/VideoGenerationModelEngine';
import { getDecisionModelEngine } from '../services/DecisionModelEngine';
import { getApplicationProgrammingInterfaceEngine } from '../services/ApplicationProgrammingInterfaceEngine';
import { getLanguageModelStrategyEngine } from '../services/LanguageModelStrategyEngine';
import { getImageGenerationModelStrategyEngine } from '../services/ImageGenerationModelStrategyEngine';
import { getVideoGenerationModelStrategyEngine } from '../services/VideoGenerationModelStrategyEngine';
import { getDecisionModelStrategyEngine } from '../services/DecisionModelStrategyEngine';
import { visualPerceptionEngine } from '../services/VisualPerceptionEngine';
import { audioPerceptionEngine } from '../services/AudioPerceptionEngine';
import { screenPerceptionEngine } from '../services/ScreenPerceptionEngine';
import { sceneEngine } from '../services/SceneEngine';
import { frontCameraEngine } from '../services/FrontCameraEngine';
import { loadRawModelUsageData } from '../storages/serverStorage';
import { getGlobalMessageHistory } from '../utilities/timelineLogic';
import { getCurrentLocationId } from '../utilities/locationLogic';
import { getEffectiveUseFrontCameraImage } from '../utilities/characterLogic';
import { hasText } from '../utilities/chatSessionLogic';
import { isServerAvailable } from '../utilities/serverAvailability';
import { localURL } from '../../configurations';

import type {
    Character, InteractionData, HistoryMessage, LanguageModel, tool, ToolPermissions
} from '../types';
import { createEmptyInteractionData } from '../utilities/emptyObjectLogic';

export interface PendingToolPermissionRequest {
    character: Character;
    toolType: tool;
    args: string;
}

interface UseChatSessionOptions {
    onMessageBroadcast: (message: HistoryMessage) => void;
    onStateBroadcast: (state: Partial<InteractionData>) => void;
    isMultiplayerClient: boolean;
    joinProtagonist: Character | null;
    requestBorrowedModel?: () => Promise<LanguageModel | null>;
    requestPeerInference?: (peerAccountId: string, modelName: string, promptOrMessages: any, onToken: (token: string) => void, signal?: AbortSignal) => Promise<void>;
    getToolPermissions?: () => ToolPermissions;
}

export function useChatSession(options: UseChatSessionOptions) {
    const { addToast } = useToast();
    const allCharacters = useEntitiesStore(s => s.allCharacters);
    const modals = useEntitiesStore(s => s.modals);

    const lmEngine = getLanguageModelEngine();
    const ttsEngine = getTextToSpeechModelEngine();
    const sttEngine = getSpeechToTextModelEngine();
    const imgEngine = getImageGenerationModelEngine();
    const vidEngine = getVideoGenerationModelEngine();
    const dmEngine = getDecisionModelEngine();
    const apiEngine = getApplicationProgrammingInterfaceEngine();

    // ─── 0. Runtime Tool Permission Request State & Promise Bridge ───
    const [pendingToolPermissionRequest, setPendingToolPermissionRequest] = useState<PendingToolPermissionRequest | null>(null);
    const pendingToolPermissionResolverRef = useRef<((approved: boolean) => void) | null>(null);

    const resolvePendingToolPermission = useCallback((approved: boolean) => {
        const resolver = pendingToolPermissionResolverRef.current;
        pendingToolPermissionResolverRef.current = null;
        setPendingToolPermissionRequest(null);
        if (resolver) {
            resolver(approved);
        }
    }, []);

    const cancelPendingToolPermission = useCallback(() => {
        resolvePendingToolPermission(false);
    }, [resolvePendingToolPermission]);

    const requestToolPermission = useCallback((character: Character, toolType: tool, args: string): Promise<boolean> => {
        if (pendingToolPermissionResolverRef.current) {
            pendingToolPermissionResolverRef.current(false);
            pendingToolPermissionResolverRef.current = null;
        }
        return new Promise<boolean>((resolve) => {
            pendingToolPermissionResolverRef.current = resolve;
            setPendingToolPermissionRequest({ character, toolType, args });
        });
    }, []);

    // ─── 1. Bind Dependencies to Headless Coordinator ───
    useEffect(() => {
        chatSessionCoordinator.setDependencies({
            isMultiplayerClient: options.isMultiplayerClient,
            joinProtagonist: options.joinProtagonist,
            requestBorrowedModel: options.requestBorrowedModel,
            requestPeerInference: options.requestPeerInference,
            addToast,
            onMessageBroadcast: options.onMessageBroadcast,
            onStateBroadcast: options.onStateBroadcast,
            getToolPermissions: options.getToolPermissions,
            requestToolPermission,
            cancelPendingToolPermission,
        });
        chatSessionCoordinator.setupPeerInference();
    }, [options, addToast, requestToolPermission, cancelPendingToolPermission]);

    // ─── 2. Multiplayer Events ───
    useEffect(() => {
        if (options.isMultiplayerClient) return;
        const unsubscribe = MultiplayerEvents.on('peerMessageReceived', () => {
            chatSessionCoordinator.triggerHostResponse();
        });
        return unsubscribe;
    }, [options.isMultiplayerClient]);

    // ─── 3. Background Effects ───
    const interactionData = useChatStore(s => s.interactionData);
    const localProtagonist = useChatStore(s => s.localProtagonist);
    const selectedLanguageModel = useChatStore(s => s.selectedLanguageModel);
    const selectedTextToSpeechModel = useChatStore(s => (s as any).selectedTextToSpeechModel ?? null);
    const selectedSpeechToTextModel = useChatStore(s => (s as any).selectedSpeechToTextModel ?? null);
    const selectedImageGenerationModel = useChatStore(s => s.selectedImageGenerationModel);
    const selectedVideoGenerationModel = useChatStore(s => (s as any).selectedVideoGenerationModel ?? null);
    const selectedDecisionModel = useChatStore(s => (s as any).selectedDecisionModel ?? null);
    const selectedApplicationProgrammingInterfaceKeyContainer = useChatStore(
        s => s.selectedApplicationProgrammingInterfaceKeyContainer,
    );

    const setModelUsageData = useChatStore(s => s.setModelUsageData);
    const updateRunningLanguageModels = useChatStore(s => s.updateRunningLanguageModels);
    const updateRunningTextToSpeechModels = useChatStore(s => (s as any).updateRunningTextToSpeechModels);
    const updateRunningSpeechToTextModels = useChatStore(s => (s as any).updateRunningSpeechToTextModels);
    const updateRunningImageGenerationModels = useChatStore(s => s.updateRunningImageGenerationModels);
    const updateRunningVideoGenerationModels = useChatStore(s => (s as any).updateRunningVideoGenerationModels);
    const updateRunningDecisionModels = useChatStore(s => (s as any).updateRunningDecisionModels);
    const setNumberOfTokens = useChatStore(s => s.setNumberOfTokens);

    // Model Usage Data Hydration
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

    // Unified Model Status Polling Across All 6 Modalities
    useEffect(() => {
        let cancelled = false;

        const pollTargets: Array<{
            endpoint: string;
            label: string;
            storeKey: string;
            updater?: (status: RunningModelStatusMap) => void;
            includeExtendedStatus?: boolean;
        }> = [
            { endpoint: 'language_models', label: 'language models', storeKey: 'runningLanguageModels', updater: updateRunningLanguageModels },
            { endpoint: 'text_to_speech_models', label: 'text to speech models', storeKey: 'runningTextToSpeechModels', updater: updateRunningTextToSpeechModels, includeExtendedStatus: true },
            { endpoint: 'speech_to_text_models', label: 'speech to text models', storeKey: 'runningSpeechToTextModels', updater: updateRunningSpeechToTextModels, includeExtendedStatus: true },
            { endpoint: 'image_generation_models', label: 'image models', storeKey: 'runningImageGenerationModels', updater: updateRunningImageGenerationModels },
            { endpoint: 'video_generation_models', label: 'video models', storeKey: 'runningVideoGenerationModels', updater: updateRunningVideoGenerationModels },
            { endpoint: 'decision_models', label: 'decision models', storeKey: 'runningDecisionModels', updater: updateRunningDecisionModels, includeExtendedStatus: true },
        ];

        (async () => {
            if (!(await isServerAvailable()) || cancelled) return;

            await Promise.all(
                pollTargets.map(async ({ endpoint, label, storeKey, updater, includeExtendedStatus }) => {
                    try {
                        const response = await fetch(`${localURL}/${endpoint}/status`);
                        if (!response.ok || cancelled) return;
                        const data = await response.json();
                        const status: RunningModelStatusMap = {};
                        for (const m of data.activeModels || []) {
                            status[m.id] = includeExtendedStatus
                                ? {
                                      isRunning: true,
                                      port: m.port,
                                      status: m.status,
                                      isIdle: m.backend === 'Llama.cpp' ? false : m.status === 'ready',
                                  }
                                : { isRunning: true, port: m.port };
                        }
                        if (!cancelled) {
                            if (typeof updater === 'function') {
                                updater(status);
                            } else {
                                useChatStore.setState({ [storeKey]: status } as any);
                            }
                        }
                    } catch (e) {
                        if (!cancelled) addToast(`Failed to fetch ${label} status: ${e}`, 'error');
                    }
                })
            );
        })();

        return () => { cancelled = true; };
    }, [
        updateRunningLanguageModels,
        updateRunningTextToSpeechModels,
        updateRunningSpeechToTextModels,
        updateRunningImageGenerationModels,
        updateRunningVideoGenerationModels,
        updateRunningDecisionModels,
        addToast,
    ]);

    // Language Model Context Syncing
    useEffect(() => {
        if (selectedLanguageModel) lmEngine.setContext(selectedLanguageModel);
    }, [selectedLanguageModel, lmEngine]);

    // Context Token Accounting
    useEffect(() => {
        if (!interactionData) return;
        let cancelled = false;
        const timer = setTimeout(async () => {
            const history = getGlobalMessageHistory(interactionData);
            const fullText = history.filter(hasText).map(m => m.text).join('\n\n');
            if (!fullText) {
                if (!cancelled) setNumberOfTokens(0);
                return;
            }
            const total = await lmEngine.countTokens(fullText);
            if (!cancelled) setNumberOfTokens(total);
        }, 300);

        return () => { cancelled = true; clearTimeout(timer); };
    }, [interactionData, setNumberOfTokens, lmEngine]);

    // Proactive Follow-Up & Autonomous Simulation Lifecycles
    const activeChatId = interactionData?.id;
    const proactiveMode = Boolean(interactionData?.profile?.proactiveMode);
    const autonomousMode = Boolean(interactionData?.profile?.autonomousMode);

    useEffect(() => {
        return () => {
            cancelPendingToolPermission();
        };
    }, [activeChatId, cancelPendingToolPermission]);

    useEffect(() => {
        if (proactiveMode && activeChatId && !options.isMultiplayerClient) {
            chatSessionCoordinator.startProactiveMode();
        } else {
            chatSessionCoordinator.stopProactiveMode(true);
        }
        return () => {
            chatSessionCoordinator.stopProactiveMode(true);
        };
    }, [proactiveMode, activeChatId, options.isMultiplayerClient]);

    useEffect(() => {
        if (autonomousMode && activeChatId && !options.isMultiplayerClient) {
            chatSessionCoordinator.startAutonomousMode();
        } else {
            chatSessionCoordinator.stopAutonomousMode();
        }
        return () => {
            chatSessionCoordinator.stopAutonomousMode();
        };
    }, [autonomousMode, activeChatId, options.isMultiplayerClient]);

    // Real-Time Presence & Perception Lifecycle (Strict No-Fallback Gating)
    const realTimeMode = Boolean(interactionData?.profile?.realTimeMode);
    const enableVisualPerception = Boolean(realTimeMode && interactionData?.profile?.enableVisualPerception);
    const enableScreenPerception = Boolean(realTimeMode && interactionData?.profile?.enableScreenPerception);
    const enableAudioPerception = Boolean(realTimeMode && interactionData?.profile?.enableAudioPerception);

    const realTimeInteractionIntervalMs = interactionData?.profile?.realTimeInteractionIntervalMs ?? 1000;
    const visualPerceptionDeviceType = interactionData?.profile?.visualPerceptionDeviceType ?? 'auto';
    const audioPerceptionDeviceType = interactionData?.profile?.audioPerceptionDeviceType ?? 'auto';

    const realTimeConfigRef = useRef({
        intervalMs: realTimeInteractionIntervalMs,
        faceDevicePreference: visualPerceptionDeviceType,
        audioDevicePreference: audioPerceptionDeviceType,
    });
    realTimeConfigRef.current = {
        intervalMs: realTimeInteractionIntervalMs,
        faceDevicePreference: visualPerceptionDeviceType,
        audioDevicePreference: audioPerceptionDeviceType,
    };

    // Full-Frame Front Camera Streaming Lifecycle (for live character pickup)
    const effectiveProtagonist = useMemo(() => {
        if (!localProtagonist) return null;
        return interactionData?.participants?.find(p => p.id === localProtagonist.id) || localProtagonist;
    }, [localProtagonist, interactionData?.participants]);

    const useFrontCamera = Boolean(
        effectiveProtagonist && getEffectiveUseFrontCameraImage(effectiveProtagonist, interactionData?.profile)
    );

    useEffect(() => {
        frontCameraEngine.setActiveProtagonistId(localProtagonist?.id ?? null);
    }, [localProtagonist?.id]);

    useEffect(() => {
        if (useFrontCamera && activeChatId && !options.isMultiplayerClient) {
            const streamInterval = Math.max(500, Math.min(2000, realTimeInteractionIntervalMs));
            frontCameraEngine.startFrameStreaming(streamInterval);
        } else {
            frontCameraEngine.stopFrameStreaming();
        }
        return () => {
            frontCameraEngine.stopFrameStreaming();
        };
    }, [useFrontCamera, activeChatId, options.isMultiplayerClient, realTimeInteractionIntervalMs]);

    // 1. Visual (Front Camera) Perception Lifecycle
    useEffect(() => {
        if (enableVisualPerception && activeChatId && !options.isMultiplayerClient) {
            frontCameraEngine.setKeepAlive('real_time_mode', true);

            void visualPerceptionEngine.startMonitoring({
                getVideoElement: () => frontCameraEngine.getVideoElement(true),
                onPresenceChange: (isDetected) => {
                    chatSessionCoordinator.handleFacePresenceChange(isDetected);
                },
                onMotionSpike: (accumulatedMotion) => {
                    chatSessionCoordinator.handleFaceMotion(accumulatedMotion);
                },
                onVisualShutter: (shutterType) => {
                    chatSessionCoordinator.handleVisualShutter(shutterType);
                },
                intervalMs: realTimeConfigRef.current.intervalMs,
                devicePreference: realTimeConfigRef.current.faceDevicePreference,
            });
        } else {
            visualPerceptionEngine.stopMonitoring(true);
            frontCameraEngine.setKeepAlive('real_time_mode', false);
        }

        return () => {
            visualPerceptionEngine.stopMonitoring(true);
            frontCameraEngine.setKeepAlive('real_time_mode', false);
        };
    }, [enableVisualPerception, activeChatId, options.isMultiplayerClient]);

    // 2. Audio (YAMNet Acoustic) Perception Lifecycle
    useEffect(() => {
        if (enableAudioPerception && activeChatId && !options.isMultiplayerClient) {
            void audioPerceptionEngine.startMonitoring({
                onAudioEvent: (detectedEvent, confidence) => {
                    chatSessionCoordinator.handleAudioSpike(detectedEvent, confidence);
                },
                intervalMs: realTimeConfigRef.current.intervalMs,
                devicePreference: realTimeConfigRef.current.audioDevicePreference,
            });
        } else {
            audioPerceptionEngine.stopMonitoring(true);
        }

        return () => {
            audioPerceptionEngine.stopMonitoring(true);
        };
    }, [enableAudioPerception, activeChatId, options.isMultiplayerClient]);

    // 3. Screen (Desktop Cortical Grid) Perception Lifecycle
    useEffect(() => {
        if (enableScreenPerception && activeChatId && !options.isMultiplayerClient) {
            screenPerceptionEngine.startMonitoring({
                onScreenDelta: (accumulatedMotion, rawDelta, activeTileRatio, isSaccadicPanning) => {
                    chatSessionCoordinator.handleScreenDelta(
                        accumulatedMotion,
                        rawDelta,
                        activeTileRatio,
                        isSaccadicPanning,
                    );
                },
                onScreenShutter: (shutterType, delta) => {
                    chatSessionCoordinator.handleScreenShutter(shutterType, delta);
                },
                intervalMs: realTimeConfigRef.current.intervalMs,
            });
        } else {
            screenPerceptionEngine.stopMonitoring();
        }

        return () => {
            screenPerceptionEngine.stopMonitoring();
        };
    }, [enableScreenPerception, activeChatId, options.isMultiplayerClient]);

    // Live-sync interval and hardware device changes without resetting baseline
    useEffect(() => {
        if (!realTimeMode || options.isMultiplayerClient) return;
        if (enableVisualPerception) {
            visualPerceptionEngine.updateMonitoringOptions({
                intervalMs: realTimeInteractionIntervalMs,
                devicePreference: visualPerceptionDeviceType,
                onVisualShutter: (shutterType) => {
                    chatSessionCoordinator.handleVisualShutter(shutterType);
                },
            });
        }
        if (enableAudioPerception) {
            audioPerceptionEngine.updateMonitoringOptions({
                intervalMs: realTimeInteractionIntervalMs,
                devicePreference: audioPerceptionDeviceType,
            });
        }
        if (enableScreenPerception) {
            screenPerceptionEngine.updateMonitoringOptions({
                intervalMs: realTimeInteractionIntervalMs,
                onScreenDelta: (accumulatedMotion, rawDelta, activeTileRatio, isSaccadicPanning) => {
                    chatSessionCoordinator.handleScreenDelta(
                        accumulatedMotion,
                        rawDelta,
                        activeTileRatio,
                        isSaccadicPanning,
                    );
                },
                onScreenShutter: (shutterType, delta) => {
                    chatSessionCoordinator.handleScreenShutter(shutterType, delta);
                },
            });
        }
    }, [
        realTimeMode,
        enableVisualPerception,
        enableAudioPerception,
        enableScreenPerception,
        options.isMultiplayerClient,
        realTimeInteractionIntervalMs,
        visualPerceptionDeviceType,
        audioPerceptionDeviceType,
    ]);

    // Persist Factorization Machine Weights on Window Unload
    useEffect(() => {
        const handleBeforeUnload = () => {
            try {
                getLanguageModelStrategyEngine().persistFMs().catch(() => {});
            } catch { /* engine not initialized */ }
            try {
                getImageGenerationModelStrategyEngine().persistFMs().catch(() => {});
            } catch { /* engine not initialized */ }
            try {
                getVideoGenerationModelStrategyEngine().persistFMs().catch(() => {});
            } catch { /* engine not initialized */ }
            try {
                getDecisionModelStrategyEngine().persistFMs().catch(() => {});
            } catch { /* engine not initialized */ }
        };
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => window.removeEventListener('beforeunload', handleBeforeUnload);
    }, []);

    // ─── 4. State Subscriptions & UI Bindings ───
    const activeLanguageModelStrategy = useChatStore(s => s.activeLanguageModelStrategy);
    const activeTextToSpeechModelStrategy = useChatStore(s => (s as any).activeTextToSpeechModelStrategy ?? null);
    const activeSpeechToTextModelStrategy = useChatStore(s => (s as any).activeSpeechToTextModelStrategy ?? null);
    const activeImageGenerationModelStrategy = useChatStore(s => s.activeImageGenerationModelStrategy);
    const activeVideoGenerationModelStrategy = useChatStore(s => s.activeVideoGenerationModelStrategy);
    const activeDecisionModelStrategy = useChatStore(s => s.activeDecisionModelStrategy);

    const runningLanguageModels = useChatStore(s => s.runningLanguageModels);
    const runningTextToSpeechModels = useChatStore(s => (s as any).runningTextToSpeechModels ?? {});
    const runningSpeechToTextModels = useChatStore(s => (s as any).runningSpeechToTextModels ?? {});
    const runningImageGenerationModels = useChatStore(s => s.runningImageGenerationModels);
    const runningVideoGenerationModels = useChatStore(s => (s as any).runningVideoGenerationModels ?? {});
    const runningDecisionModels = useChatStore(s => (s as any).runningDecisionModels ?? {});

    const modelUsageData = useChatStore(s => s.modelUsageData);

    const selectedLanguageModelId = useChatStore(s => s.selectedLanguageModelId);
    const selectedTextToSpeechModelId = useChatStore(s => (s as any).selectedTextToSpeechModelId ?? null);
    const selectedSpeechToTextModelId = useChatStore(s => (s as any).selectedSpeechToTextModelId ?? null);
    const selectedImageGenerationModelId = useChatStore(s => s.selectedImageGenerationModelId);
    const selectedVideoGenerationModelId = useChatStore(s => (s as any).selectedVideoGenerationModelId ?? null);
    const selectedDecisionModelId = useChatStore(s => (s as any).selectedDecisionModelId ?? null);
    const selectedApplicationProgrammingInterfaceKeyContainerId = useChatStore(
        s => s.selectedApplicationProgrammingInterfaceKeyContainerId,
    );

    const selectedLanguageModelStrategyId = useChatStore(s => s.selectedLanguageModelStrategyId);
    const selectedTextToSpeechModelStrategyId = useChatStore(s => (s as any).selectedTextToSpeechModelStrategyId ?? null);
    const selectedSpeechToTextModelStrategyId = useChatStore(s => (s as any).selectedSpeechToTextModelStrategyId ?? null);
    const selectedImageGenerationModelStrategyId = useChatStore(s => s.selectedImageGenerationModelStrategyId);
    const selectedVideoGenerationModelStrategyId = useChatStore(s => (s as any).selectedVideoGenerationModelStrategyId);
    const selectedDecisionModelStrategyId = useChatStore(s => s.selectedDecisionModelStrategyId);

    // Text to Speech Model Context & Running State Syncing
    useEffect(() => {
        ttsEngine.setRunningModels(runningTextToSpeechModels);
        if (selectedTextToSpeechModel) {
            ttsEngine.setContext(selectedTextToSpeechModel);
        }
    }, [selectedTextToSpeechModel, runningTextToSpeechModels, ttsEngine]);

    // Speech to Text Model Context & Running State Syncing
    useEffect(() => {
        sttEngine.setRunningModels(runningSpeechToTextModels);
        if (selectedSpeechToTextModel) {
            sttEngine.setContext(selectedSpeechToTextModel);
        }
    }, [selectedSpeechToTextModel, runningSpeechToTextModels, sttEngine]);

    // Image Generation Model Context & Running State Syncing
    useEffect(() => {
        imgEngine.setRunningModels(runningImageGenerationModels);
        if (selectedImageGenerationModel) {
            imgEngine.setContext(selectedImageGenerationModel);
        }
    }, [selectedImageGenerationModel, runningImageGenerationModels, imgEngine]);

    // Video Generation Model Context & Running State Syncing
    useEffect(() => {
        vidEngine.setRunningModels(runningVideoGenerationModels);
        vidEngine.setContext(selectedVideoGenerationModel);
    }, [selectedVideoGenerationModel, runningVideoGenerationModels, vidEngine]);

    // Decision Model Context & Running State Syncing
    useEffect(() => {
        dmEngine.setRunningModels(runningDecisionModels);
        dmEngine.setContext(selectedDecisionModel);
    }, [selectedDecisionModel, runningDecisionModels, dmEngine]);

    // Application Programming Interface Key Container Context Syncing
    useEffect(() => {
        apiEngine.setContext(selectedApplicationProgrammingInterfaceKeyContainer);
    }, [selectedApplicationProgrammingInterfaceKeyContainer, apiEngine]);

    const isTurnActive = useGenerationStore(s => s.isTurnActive);
    const loadingLocations = useGenerationStore(s => s.loadingLocations);

    // Derive immediate foreground turn + location-aware loading state
    const isLoading = useMemo(() => {
        if (isTurnActive) return true;
        if (!interactionData || !localProtagonist) return false;
        const locId = getCurrentLocationId(interactionData, localProtagonist) || 'global';
        return Boolean(loadingLocations[locId]);
    }, [isTurnActive, loadingLocations, interactionData, localProtagonist]);

    const isNarrating = useGenerationStore(s => s.isNarrating);

    const [isSttBusy, setIsSttBusy] = useState(() =>
        sttEngine.getIsRecording() || sttEngine.getIsTranscribing(),
    );
    const [isGeneratingScene, setIsGeneratingScene] = useState(() =>
        sceneEngine.getIsGeneratingScene(),
    );

    useEffect(() => {
        return sttEngine.onStatusChange((status) => {
            setIsSttBusy(status === 'recording' || status === 'transcribing');
        });
    }, [sttEngine]);

    useEffect(() => {
        return sceneEngine.subscribe(() => {
            setIsGeneratingScene(sceneEngine.getIsGeneratingScene());
        });
    }, []);

    const isSessionModalOpen = Boolean(
        modals?.interactionDataList?.isOpen ||
        modals?.alternateTimelines?.isOpen ||
        modals?.superSearch?.isOpen ||
        pendingToolPermissionRequest
    );

    // 1. Hard inference pause ONLY when full-screen session/search/permission modals are open
    useEffect(() => {
        visualPerceptionEngine.setPaused(isSessionModalOpen);
        audioPerceptionEngine.setPaused(isSessionModalOpen);
        screenPerceptionEngine.setPaused(isSessionModalOpen);
    }, [isSessionModalOpen]);

    // 2. Suppress outward visual/audio/screen triggers throughout AI text generation,
    //    foreground/background/scene TTS playback, scene synthesis, and user speech recording/transcription,
    //    while keeping live gaze estimation active during TTS so voice barge-in knows eye contact!
    useEffect(() => {
        const shouldSuppressTriggers =
            isLoading || isNarrating || isGeneratingScene || isSttBusy;
        visualPerceptionEngine.setTriggerSuppressed(shouldSuppressTriggers);
        audioPerceptionEngine.setTriggerSuppressed(shouldSuppressTriggers);
        screenPerceptionEngine.setTriggerSuppressed(shouldSuppressTriggers);
    }, [isLoading, isNarrating, isGeneratingScene, isSttBusy]);

    const currentCharacterExpression = useGenerationStore(s => s.currentCharacterExpression);
    const streamingCharacter = useGenerationStore(s => s.streamingCharacter);

    const setInteractionData = useChatStore(s => s.setInteractionData);
    const setSelectedCharacter = useChatStore(s => s.setLocalProtagonist);
    const setActiveLanguageModelStrategy = useChatStore(s => s.setActiveLanguageModelStrategy);
    const setActiveTextToSpeechModelStrategy = useChatStore(s => (s as any).setActiveTextToSpeechModelStrategy);
    const setActiveSpeechToTextModelStrategy = useChatStore(s => (s as any).setActiveSpeechToTextModelStrategy);
    const setActiveImageGenerationModelStrategy = useChatStore(s => s.setActiveImageGenerationModelStrategy);
    const setActiveVideoGenerationModelStrategy = useChatStore(s => s.setActiveVideoGenerationModelStrategy);
    const setActiveDecisionModelStrategy = useChatStore(s => s.setActiveDecisionModelStrategy);

    const setSelectedGlobalModel = useChatStore(s => s.setSelectedLanguageModel);
    const setSelectedGlobalTextToSpeechModel = useChatStore(s => (s as any).setSelectedTextToSpeechModel);
    const setSelectedGlobalSpeechToTextModel = useChatStore(s => (s as any).setSelectedSpeechToTextModel);
    const setSelectedGlobalImageGenerationModel = useChatStore(s => s.setSelectedImageGenerationModel);
    const setSelectedGlobalVideoGenerationModel = useChatStore(s => (s as any).setSelectedVideoGenerationModel);
    const setSelectedGlobalDecisionModel = useChatStore(s => (s as any).setSelectedDecisionModel);
    const setSelectedApplicationProgrammingInterfaceKeyContainer = useChatStore(
        s => s.setSelectedApplicationProgrammingInterfaceKeyContainer,
    );

    const isAtBottomRef = useRef(true);
    const ui = useChatUI(interactionData, isAtBottomRef, allCharacters);

    const startNewChat = useCallback((char: Character) => {
        chatSessionCoordinator.prepareForSessionSwitch();
        const newSession = createEmptyInteractionData(char);
        newSession.name = 'Untitled Session';
        setInteractionData(newSession);
        setSelectedCharacter(char);
        isAtBottomRef.current = true;
        speculativeMarkovEngine.clearSession(newSession.id);
    }, [setInteractionData, setSelectedCharacter]);

    return {
        interactionData, localProtagonist,
        activeLanguageModelStrategy,
        activeTextToSpeechModelStrategy,
        activeSpeechToTextModelStrategy,
        activeImageGenerationModelStrategy,
        activeVideoGenerationModelStrategy,
        activeDecisionModelStrategy,

        selectedLanguageModel,
        selectedTextToSpeechModel,
        selectedSpeechToTextModel,
        selectedImageGenerationModel,
        selectedVideoGenerationModel,
        selectedDecisionModel,
        selectedApplicationProgrammingInterfaceKeyContainer,

        runningLanguageModels,
        runningTextToSpeechModels,
        runningSpeechToTextModels,
        runningImageGenerationModels,
        runningVideoGenerationModels,
        runningDecisionModels,

        modelUsageData,

        selectedLanguageModelId,
        selectedTextToSpeechModelId,
        selectedSpeechToTextModelId,
        selectedImageGenerationModelId,
        selectedVideoGenerationModelId,
        selectedDecisionModelId,
        selectedApplicationProgrammingInterfaceKeyContainerId,

        selectedLanguageModelStrategyId,
        selectedTextToSpeechModelStrategyId,
        selectedSpeechToTextModelStrategyId,
        selectedImageGenerationModelStrategyId,
        selectedVideoGenerationModelStrategyId,
        selectedDecisionModelStrategyId,

        isLoading, currentCharacterExpression, streamingCharacter,

        setInteractionData, setSelectedCharacter,
        setActiveLanguageModelStrategy,
        setActiveTextToSpeechModelStrategy,
        setActiveSpeechToTextModelStrategy,
        setActiveImageGenerationModelStrategy,
        setActiveVideoGenerationModelStrategy,
        setActiveDecisionModelStrategy,

        setSelectedGlobalModel,
        setSelectedGlobalTextToSpeechModel,
        setSelectedGlobalSpeechToTextModel,
        setSelectedGlobalImageGenerationModel,
        setSelectedGlobalVideoGenerationModel,
        setSelectedGlobalDecisionModel,
        setSelectedApplicationProgrammingInterfaceKeyContainer,

        updateRunningLanguageModels,
        updateRunningTextToSpeechModels,
        updateRunningSpeechToTextModels,
        updateRunningImageGenerationModels,
        updateRunningVideoGenerationModels,
        updateRunningDecisionModels,
        ...ui,

        pendingToolPermissionRequest,
        resolvePendingToolPermission,
        cancelPendingToolPermission,

        sendMessage: (text: string, files?: File[]) => chatSessionCoordinator.sendMessage(text, files),
        sendActionAndGetResponse: (text: string, targetChar: Character) => chatSessionCoordinator.sendDirectedAction(text, targetChar, localProtagonist!),
        executeApplicationProgrammingInterface: (
            params: Parameters<typeof chatSessionCoordinator.executeApplicationProgrammingInterface>[0],
        ) => chatSessionCoordinator.executeApplicationProgrammingInterface(params),
        dispatchApiBriefingAndPrompt: (
            params: Parameters<typeof chatSessionCoordinator.dispatchApiBriefingAndPrompt>[0],
        ) => chatSessionCoordinator.dispatchApiBriefingAndPrompt(params),
        scoutJobsForSession: (
            params?: Parameters<typeof chatSessionCoordinator.scoutJobsForSession>[0],
        ) => chatSessionCoordinator.scoutJobsForSession(params),
        stopGeneration: () => chatSessionCoordinator.stopGeneration(),
        skipThinking: () => chatSessionCoordinator.skipThinking(),
        resumeGeneration: (id: string) => chatSessionCoordinator.resumeGeneration(id),
        regenerateFromMessage: (id: string, protagonistIds?: string[]) => chatSessionCoordinator.regenerateFromMessage(id, protagonistIds || [localProtagonist!.id]),
        startNewChat,
    };
}