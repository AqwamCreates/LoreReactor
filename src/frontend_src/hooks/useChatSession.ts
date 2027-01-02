// src/frontend_src/hooks/useChatSession.ts

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useGenerationStore } from './useGenerationStore';
import { useRuntimeStore } from './useRuntimeStore';
import { useChatUI } from './useChatUI';
import { useToast } from '../contexts/ToastContext';
import { chatSessionCoordinator } from '../services/ChatSessionCoordinator';
import { isCheckUpSchedulingEnabled } from '../services/CharacterMind';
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
import { visualPerceptionEngine } from '../services/VisualPerceptionEngine';
import { audioPerceptionEngine } from '../services/AudioPerceptionEngine';
import { screenPerceptionEngine } from '../services/ScreenPerceptionEngine';
import { sceneEngine } from '../services/SceneEngine';
import { frontCameraEngine } from '../services/FrontCameraEngine';
import { getGlobalMessageHistory } from '../utilities/timelineLogic';
import { getCurrentLocationId } from '../utilities/locationLogic';
import { getEffectiveUseFrontCameraImage } from '../utilities/characterLogic';
import { hasText } from '../utilities/chatSessionLogic';
import type {
    Character,
    InteractionData,
    HistoryMessage,
    LanguageModel,
    tool,
    ToolPermissions,
} from '../types';
import { createEmptyInteractionData } from '../utilities/emptyObjectLogic';
import { getDecisionModelStrategyEngine } from '../services/DecisionModelStrategyEngine';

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
    requestPeerInference?: (
        peerAccountId: string,
        modelName: string,
        promptOrMessages: Record<string, unknown>,
        onToken: (token: string) => void,
        signal?: AbortSignal,
    ) => Promise<void>;
    getToolPermissions?: () => ToolPermissions;
}

export function useChatSession(options: UseChatSessionOptions) {
    const {
        onMessageBroadcast,
        onStateBroadcast,
        isMultiplayerClient,
        joinProtagonist,
        requestBorrowedModel,
        requestPeerInference,
        getToolPermissions,
    } = options;

    const { addToast } = useToast();
    const allCharacters = useRuntimeStore((s) => s.assets.characters);
    const modals = useRuntimeStore((s) => s.modals);

    const lmEngine = getLanguageModelEngine();
    const ttsEngine = getTextToSpeechModelEngine();
    const sttEngine = getSpeechToTextModelEngine();
    const imgEngine = getImageGenerationModelEngine();
    const vidEngine = getVideoGenerationModelEngine();
    const dmEngine = getDecisionModelEngine();
    const apiEngine = getApplicationProgrammingInterfaceEngine();

    // Keep latest callback closures in refs so inline object/arrow props in App.tsx
    // do not re-trigger coordinator dependency & barge-in binding on every render.
    const onMessageBroadcastRef = useRef(onMessageBroadcast);
    onMessageBroadcastRef.current = onMessageBroadcast;

    const onStateBroadcastRef = useRef(onStateBroadcast);
    onStateBroadcastRef.current = onStateBroadcast;

    const getToolPermissionsRef = useRef(getToolPermissions);
    getToolPermissionsRef.current = getToolPermissions;

    const stableOnMessageBroadcast = useCallback((message: HistoryMessage) => {
        onMessageBroadcastRef.current(message);
    }, []);

    const stableOnStateBroadcast = useCallback((state: Partial<InteractionData>) => {
        onStateBroadcastRef.current(state);
    }, []);

    const stableGetToolPermissions = useCallback((): ToolPermissions => {
        return getToolPermissionsRef.current
            ? getToolPermissionsRef.current()
            : useRuntimeStore.getState().toolPermissions;
    }, []);

    // ─── 0. Runtime Tool Permission Request State & Promise Bridge ───
    const [pendingToolPermissionRequest, setPendingToolPermissionRequest] =
        useState<PendingToolPermissionRequest | null>(null);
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

    const requestToolPermission = useCallback(
        (character: Character, toolType: tool, args: string): Promise<boolean> => {
            if (pendingToolPermissionResolverRef.current) {
                pendingToolPermissionResolverRef.current(false);
                pendingToolPermissionResolverRef.current = null;
            }
            return new Promise<boolean>((resolve) => {
                pendingToolPermissionResolverRef.current = resolve;
                setPendingToolPermissionRequest({ character, toolType, args });
            });
        },
        [],
    );

    // ─── 1. Bind Dependencies to Headless Coordinator ───
    useEffect(() => {
        chatSessionCoordinator.setDependencies({
            isMultiplayerClient,
            joinProtagonist,
            requestBorrowedModel,
            requestPeerInference,
            addToast,
            onMessageBroadcast: stableOnMessageBroadcast,
            onStateBroadcast: stableOnStateBroadcast,
            getToolPermissions: stableGetToolPermissions,
            requestToolPermission,
            cancelPendingToolPermission,
        });
        chatSessionCoordinator.setupPeerInference();
    }, [
        isMultiplayerClient,
        joinProtagonist,
        requestBorrowedModel,
        requestPeerInference,
        addToast,
        stableOnMessageBroadcast,
        stableOnStateBroadcast,
        stableGetToolPermissions,
        requestToolPermission,
        cancelPendingToolPermission,
    ]);

    // ─── 2. Multiplayer Events ───
    useEffect(() => {
        if (isMultiplayerClient) return;
        const unsubscribe = MultiplayerEvents.on('peerMessageReceived', () => {
            chatSessionCoordinator.triggerHostResponse();
        });
        return unsubscribe;
    }, [isMultiplayerClient]);

    // ─── 3. Store Subscriptions & Engine Syncing ───
    const interactionData = useRuntimeStore((s) => s.interactionData);
    const localProtagonist = useRuntimeStore((s) => s.localProtagonist);

    // A jump cut off by closing the app is finished when its chat is opened again.
    const pendingFutureArrivals = interactionData?.pendingFutureArrivals;
    useEffect(() => {
        chatSessionCoordinator.landStrandedTravellers();
    }, [pendingFutureArrivals, isMultiplayerClient]);

    const selectedLanguageModel = useRuntimeStore((s) => s.selectedLanguageModel);
    const selectedTextToSpeechModel = useRuntimeStore((s) => s.selectedTextToSpeechModel);
    const selectedSpeechToTextModel = useRuntimeStore((s) => s.selectedSpeechToTextModel);
    const selectedImageGenerationModel = useRuntimeStore((s) => s.selectedImageGenerationModel);
    const selectedVideoGenerationModel = useRuntimeStore((s) => s.selectedVideoGenerationModel);
    const selectedDecisionModel = useRuntimeStore((s) => s.selectedDecisionModel);
    const selectedApplicationProgrammingInterfaceKeyContainer = useRuntimeStore(
        (s) => s.selectedApplicationProgrammingInterfaceKeyContainer,
    );

    const activeLanguageModelStrategy = useRuntimeStore((s) => s.activeLanguageModelStrategy);
    const activeTextToSpeechModelStrategy = useRuntimeStore(
        (s) => s.activeTextToSpeechModelStrategy,
    );
    const activeSpeechToTextModelStrategy = useRuntimeStore(
        (s) => s.activeSpeechToTextModelStrategy,
    );
    const activeImageGenerationModelStrategy = useRuntimeStore(
        (s) => s.activeImageGenerationModelStrategy,
    );
    const activeVideoGenerationModelStrategy = useRuntimeStore(
        (s) => s.activeVideoGenerationModelStrategy,
    );
    const activeDecisionModelStrategy = useRuntimeStore((s) => s.activeDecisionModelStrategy);

    const runningLanguageModels = useRuntimeStore((s) => s.runningLanguageModels);
    const runningTextToSpeechModels = useRuntimeStore((s) => s.runningTextToSpeechModels);
    const runningSpeechToTextModels = useRuntimeStore((s) => s.runningSpeechToTextModels);
    const runningImageGenerationModels = useRuntimeStore((s) => s.runningImageGenerationModels);
    const runningVideoGenerationModels = useRuntimeStore((s) => s.runningVideoGenerationModels);
    const runningDecisionModels = useRuntimeStore((s) => s.runningDecisionModels);

    const modelUsageData = useRuntimeStore((s) => s.modelUsageData);

    const selectedLanguageModelId = useRuntimeStore((s) => s.selectedLanguageModelId);
    const selectedTextToSpeechModelId = useRuntimeStore((s) => s.selectedTextToSpeechModelId);
    const selectedSpeechToTextModelId = useRuntimeStore((s) => s.selectedSpeechToTextModelId);
    const selectedImageGenerationModelId = useRuntimeStore(
        (s) => s.selectedImageGenerationModelId,
    );
    const selectedVideoGenerationModelId = useRuntimeStore(
        (s) => s.selectedVideoGenerationModelId,
    );
    const selectedDecisionModelId = useRuntimeStore((s) => s.selectedDecisionModelId);
    const selectedApplicationProgrammingInterfaceKeyContainerId = useRuntimeStore(
        (s) => s.selectedApplicationProgrammingInterfaceKeyContainerId,
    );

    const selectedLanguageModelStrategyId = useRuntimeStore(
        (s) => s.selectedLanguageModelStrategyId,
    );
    const selectedTextToSpeechModelStrategyId = useRuntimeStore(
        (s) => s.selectedTextToSpeechModelStrategyId,
    );
    const selectedSpeechToTextModelStrategyId = useRuntimeStore(
        (s) => s.selectedSpeechToTextModelStrategyId,
    );
    const selectedImageGenerationModelStrategyId = useRuntimeStore(
        (s) => s.selectedImageGenerationModelStrategyId,
    );
    const selectedVideoGenerationModelStrategyId = useRuntimeStore(
        (s) => s.selectedVideoGenerationModelStrategyId,
    );
    const selectedDecisionModelStrategyId = useRuntimeStore(
        (s) => s.selectedDecisionModelStrategyId,
    );

    const updateRunningLanguageModels = useRuntimeStore((s) => s.updateRunningLanguageModels);
    const updateRunningTextToSpeechModels = useRuntimeStore(
        (s) => s.updateRunningTextToSpeechModels,
    );
    const updateRunningSpeechToTextModels = useRuntimeStore(
        (s) => s.updateRunningSpeechToTextModels,
    );
    const updateRunningImageGenerationModels = useRuntimeStore(
        (s) => s.updateRunningImageGenerationModels,
    );
    const updateRunningVideoGenerationModels = useRuntimeStore(
        (s) => s.updateRunningVideoGenerationModels,
    );
    const updateRunningDecisionModels = useRuntimeStore((s) => s.updateRunningDecisionModels);
    const setNumberOfTokens = useRuntimeStore((s) => s.setNumberOfTokens);

    // Language Model Context & Running State Syncing
    useEffect(() => {
        lmEngine.setRunningModels(runningLanguageModels);
        if (selectedLanguageModel) {
            lmEngine.setContext(selectedLanguageModel);
        }
    }, [selectedLanguageModel, runningLanguageModels, lmEngine]);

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
        if (!activeSpeechToTextModelStrategy) {
            const port = selectedSpeechToTextModel?.id
                ? runningSpeechToTextModels[selectedSpeechToTextModel.id]?.port
                : undefined;
            sttEngine.setContext(selectedSpeechToTextModel, port);
        }
    }, [
        selectedSpeechToTextModel,
        activeSpeechToTextModelStrategy,
        runningSpeechToTextModels,
        sttEngine,
    ]);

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

    // Context Token Accounting
    useEffect(() => {
        if (!interactionData) return;
        let cancelled = false;
        const timer = setTimeout(async () => {
            const history = getGlobalMessageHistory(interactionData);
            const fullText = history
                .filter(hasText)
                .map((m) => m.text)
                .join('\n\n');
            if (!fullText) {
                if (!cancelled) setNumberOfTokens(0);
                return;
            }
            const total = await lmEngine.countTokens(fullText);
            if (!cancelled) setNumberOfTokens(total);
        }, 300);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [interactionData, setNumberOfTokens, lmEngine]);

    // Check-Up (Proactive Follow-Up, Timed Response) & Autonomous Simulation Lifecycles
    const activeChatId = interactionData?.id;
    const checkUpsEnabled = isCheckUpSchedulingEnabled(interactionData?.profile);
    const autonomousMode = Boolean(interactionData?.profile?.autonomousMode);

    useEffect(() => {
        return () => {
            cancelPendingToolPermission();
        };
    }, [activeChatId, cancelPendingToolPermission]);

    useEffect(() => {
        if (checkUpsEnabled && activeChatId && !isMultiplayerClient) {
            chatSessionCoordinator.startProactiveMode();
        } else {
            chatSessionCoordinator.stopProactiveMode(true);
        }
        return () => {
            chatSessionCoordinator.stopProactiveMode(true);
        };
    }, [checkUpsEnabled, activeChatId, isMultiplayerClient]);

    useEffect(() => {
        if (autonomousMode && activeChatId && !isMultiplayerClient) {
            chatSessionCoordinator.startAutonomousMode();
        } else {
            chatSessionCoordinator.stopAutonomousMode();
        }
        return () => {
            chatSessionCoordinator.stopAutonomousMode();
        };
    }, [autonomousMode, activeChatId, isMultiplayerClient]);

    // Real-Time Presence & Perception Lifecycle
    const realTimeMode = Boolean(interactionData?.profile?.realTimeMode);
    const enableVisualPerception = Boolean(
        realTimeMode && interactionData?.profile?.enableVisualPerception,
    );
    const enableScreenPerception = Boolean(
        realTimeMode && interactionData?.profile?.enableScreenPerception,
    );
    const enableAudioPerception = Boolean(
        realTimeMode && interactionData?.profile?.enableAudioPerception,
    );

    const realTimeInteractionIntervalMs =
        interactionData?.profile?.realTimeInteractionIntervalMs ?? 1000;
    const visualPerceptionDeviceType =
        interactionData?.profile?.visualPerceptionDeviceType ?? 'auto';
    const audioPerceptionDeviceType =
        interactionData?.profile?.audioPerceptionDeviceType ?? 'auto';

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

    const effectiveProtagonist = useMemo(() => {
        if (!localProtagonist) return null;
        return (
            interactionData?.participants?.find((p) => p.id === localProtagonist.id) ||
            localProtagonist
        );
    }, [localProtagonist, interactionData?.participants]);

    const useFrontCamera = Boolean(
        effectiveProtagonist &&
            getEffectiveUseFrontCameraImage(effectiveProtagonist, interactionData?.profile),
    );

    useEffect(() => {
        frontCameraEngine.setActiveProtagonistId(localProtagonist?.id ?? null);
    }, [localProtagonist?.id]);

    useEffect(() => {
        if (useFrontCamera && activeChatId && !isMultiplayerClient) {
            const streamInterval = Math.max(500, Math.min(2000, realTimeInteractionIntervalMs));
            frontCameraEngine.startFrameStreaming(streamInterval);
        } else {
            frontCameraEngine.stopFrameStreaming();
        }
        return () => {
            frontCameraEngine.stopFrameStreaming();
        };
    }, [useFrontCamera, activeChatId, isMultiplayerClient, realTimeInteractionIntervalMs]);

    // 1. Visual (Front Camera) Perception Lifecycle
    useEffect(() => {
        if (enableVisualPerception && activeChatId && !isMultiplayerClient) {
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
    }, [enableVisualPerception, activeChatId, isMultiplayerClient]);

    // 2. Audio (YAMNet Acoustic) Perception Lifecycle
    useEffect(() => {
        if (enableAudioPerception && activeChatId && !isMultiplayerClient) {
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
    }, [enableAudioPerception, activeChatId, isMultiplayerClient]);

    // 3. Screen (Desktop Cortical Grid) Perception Lifecycle
    useEffect(() => {
        if (enableScreenPerception && activeChatId && !isMultiplayerClient) {
            screenPerceptionEngine.startMonitoring({
                onScreenDelta: (
                    accumulatedMotion,
                    rawDelta,
                    activeTileRatio,
                    isSaccadicPanning,
                ) => {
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
    }, [enableScreenPerception, activeChatId, isMultiplayerClient]);

    // Live-sync interval and hardware device changes without resetting baseline
    useEffect(() => {
        if (!realTimeMode || isMultiplayerClient) return;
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
                onScreenDelta: (
                    accumulatedMotion,
                    rawDelta,
                    activeTileRatio,
                    isSaccadicPanning,
                ) => {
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
        isMultiplayerClient,
        realTimeInteractionIntervalMs,
        visualPerceptionDeviceType,
        audioPerceptionDeviceType,
    ]);

    // Persist Factorization Machine Weights on Window Unload
    useEffect(() => {
        const handleBeforeUnload = () => {
            try {
                getLanguageModelStrategyEngine()
                    .persistFMs()
                    .catch((error) => console.warn('[useChatSession] Failed to persist language model FMs:', error));
            } catch (error) {
                /* engine not initialized */
                console.debug('[useChatSession] Language model engine not initialized:', error);
            }
            try {
                getImageGenerationModelStrategyEngine()
                    .persistFMs()
                    .catch((error) => console.warn('[useChatSession] Failed to persist image generation FMs:', error));
            } catch (error) {
                /* engine not initialized */
                console.debug('[useChatSession] Image generation engine not initialized:', error);
            }
            try {
                getVideoGenerationModelStrategyEngine()
                    .persistFMs()
                    .catch((error) => console.warn('[useChatSession] Failed to persist video generation FMs:', error));
            } catch (error) {
                /* engine not initialized */
                console.debug('[useChatSession] Video generation engine not initialized:', error);
            }
            try {
                getDecisionModelStrategyEngine()
                    .persistFMs()
                    .catch((error) => console.warn('[useChatSession] Failed to persist decision model FMs:', error));
            } catch (error) {
                /* engine not initialized */
                console.debug('[useChatSession] Decision model engine not initialized:', error);
            }
        };
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => window.removeEventListener('beforeunload', handleBeforeUnload);
    }, []);

    // ─── 4. Generation & Perception Suppression State ───
    const isTurnActive = useGenerationStore((s) => s.isTurnActive);
    const loadingLocations = useGenerationStore((s) => s.loadingLocations);

    const isLoading = useMemo(() => {
        if (isTurnActive) return true;
        if (!interactionData || !localProtagonist) return false;
        const locId = getCurrentLocationId(interactionData, localProtagonist) || 'global';
        return Boolean(loadingLocations[locId]);
    }, [isTurnActive, loadingLocations, interactionData, localProtagonist]);

    const isNarrating = useGenerationStore((s) => s.isNarrating);

    const [isSttBusy, setIsSttBusy] = useState(
        () => sttEngine.getIsRecording() || sttEngine.getIsTranscribing(),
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
            pendingToolPermissionRequest,
    );

    useEffect(() => {
        visualPerceptionEngine.setPaused(isSessionModalOpen);
        audioPerceptionEngine.setPaused(isSessionModalOpen);
        screenPerceptionEngine.setPaused(isSessionModalOpen);
    }, [isSessionModalOpen]);

    useEffect(() => {
        void isNarrating;
        void isGeneratingScene;
        void isSttBusy;
        chatSessionCoordinator.syncPerceptionSuppression(isLoading ? true : undefined);
    }, [isLoading, isNarrating, isGeneratingScene, isSttBusy]);

    const currentCharacterExpression = useGenerationStore((s) => s.currentCharacterExpression);
    const streamingCharacter = useGenerationStore((s) => s.streamingCharacter);

    const setInteractionData = useRuntimeStore((s) => s.setInteractionData);
    const setSelectedCharacter = useRuntimeStore((s) => s.setLocalProtagonist);
    const setActiveLanguageModelStrategy = useRuntimeStore(
        (s) => s.setActiveLanguageModelStrategy,
    );
    const setActiveTextToSpeechModelStrategy = useRuntimeStore(
        (s) => s.setActiveTextToSpeechModelStrategy,
    );
    const setActiveSpeechToTextModelStrategy = useRuntimeStore(
        (s) => s.setActiveSpeechToTextModelStrategy,
    );
    const setActiveImageGenerationModelStrategy = useRuntimeStore(
        (s) => s.setActiveImageGenerationModelStrategy,
    );
    const setActiveVideoGenerationModelStrategy = useRuntimeStore(
        (s) => s.setActiveVideoGenerationModelStrategy,
    );
    const setActiveDecisionModelStrategy = useRuntimeStore(
        (s) => s.setActiveDecisionModelStrategy,
    );

    const setSelectedGlobalModel = useRuntimeStore((s) => s.setSelectedLanguageModel);
    const setSelectedGlobalTextToSpeechModel = useRuntimeStore(
        (s) => s.setSelectedTextToSpeechModel,
    );
    const setSelectedGlobalSpeechToTextModel = useRuntimeStore(
        (s) => s.setSelectedSpeechToTextModel,
    );
    const setSelectedGlobalImageGenerationModel = useRuntimeStore(
        (s) => s.setSelectedImageGenerationModel,
    );
    const setSelectedGlobalVideoGenerationModel = useRuntimeStore(
        (s) => s.setSelectedVideoGenerationModel,
    );
    const setSelectedGlobalDecisionModel = useRuntimeStore((s) => s.setSelectedDecisionModel);
    const setSelectedApplicationProgrammingInterfaceKeyContainer = useRuntimeStore(
        (s) => s.setSelectedApplicationProgrammingInterfaceKeyContainer,
    );

    const isAtBottomRef = useRef(true);
    const ui = useChatUI(interactionData, isAtBottomRef, allCharacters);

    const startNewChat = useCallback(
        (char: Character) => {
            chatSessionCoordinator.prepareForSessionSwitch();
            const newSession = createEmptyInteractionData(char);
            newSession.name = 'Untitled Session';
            setInteractionData(newSession);
            setSelectedCharacter(char);
            isAtBottomRef.current = true;
            speculativeMarkovEngine.clearSession(newSession.id);
        },
        [setInteractionData, setSelectedCharacter],
    );

    return {
        interactionData,
        localProtagonist,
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

        isLoading,
        currentCharacterExpression,
        streamingCharacter,

        setInteractionData,
        setSelectedCharacter,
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

        sendMessage: (text: string, files?: File[]) =>
            chatSessionCoordinator.sendMessage(text, files),
        sendActionAndGetResponse: (text: string, targetChar: Character) => {
            const fallbackProtagonist =
                localProtagonist ?? joinProtagonist ?? interactionData?.participants?.[0];
            if (!fallbackProtagonist) return Promise.resolve();
            return chatSessionCoordinator.sendDirectedAction(
                text,
                targetChar,
                fallbackProtagonist,
            );
        },
        executeApplicationProgrammingInterface: (
            params: Parameters<
                typeof chatSessionCoordinator.executeApplicationProgrammingInterface
            >[0],
        ) => chatSessionCoordinator.executeApplicationProgrammingInterface(params),
        dispatchApiBriefingAndPrompt: (
            params: Parameters<typeof chatSessionCoordinator.dispatchApiBriefingAndPrompt>[0],
        ) => chatSessionCoordinator.dispatchApiBriefingAndPrompt(params),
        scoutJobsForSession: (
            params?: Parameters<typeof chatSessionCoordinator.scoutJobsForSession>[0],
        ) => chatSessionCoordinator.scoutJobsForSession(params),
        stopGeneration: () => chatSessionCoordinator.stopGeneration(),
        interruptSpeech: (willSendMessage: boolean) =>
            chatSessionCoordinator.interruptSpeech(willSendMessage),
        skipThinking: () => chatSessionCoordinator.skipThinking(),
        resumeGeneration: (id: string) => chatSessionCoordinator.resumeGeneration(id),
        regenerateFromMessage: (id: string, protagonistIds?: string[]) => {
            const resolvedProtagonistIds =
                protagonistIds ??
                (localProtagonist
                    ? [localProtagonist.id]
                    : joinProtagonist
                      ? [joinProtagonist.id]
                      : interactionData?.protagonistIds ?? []);
            return chatSessionCoordinator.regenerateFromMessage(id, resolvedProtagonistIds);
        },
        startNewChat,
    };
}