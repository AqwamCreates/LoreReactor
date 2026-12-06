// src/frontend_src/hooks/useChatSession.ts

import { useEffect, useCallback, useRef, useMemo } from 'react';
import { useChatStore } from './useChatStore';
import { useGenerationStore } from './useGenerationStore';
import { useChatUI } from './useChatUI';
import { useToast } from '../contexts/ToastContext';
import { chatSessionCoordinator } from '../services/ChatSessionCoordinator';
import { MultiplayerEvents } from '../services/MultiplayerEvents';
import { createNewInteractionData } from '../utilities/interactionDataLogic';
import { speculativeMarkovEngine } from '../services/SpeculativeMarkovEngine';
import { getLanguageModelEngine } from '../services/LanguageModelEngine';
import { getTextToSpeechModelEngine } from '../services/TextToSpeechModelEngine';
import { getSpeechToTextModelEngine } from '../services/SpeechToTextModelEngine';
import { getImageGenerationModelEngine } from '../services/ImageGenerationModelEngine';
import { getVideoGenerationModelEngine } from '../services/VideoGenerationModelEngine';
import { getDecisionModelEngine } from '../services/DecisionModelEngine';
import { getLanguageModelStrategyEngine } from '../services/LanguageModelStrategyEngine';
import { getImageGenerationModelStrategyEngine } from '../services/ImageGenerationModelStrategyEngine';
import { getVideoGenerationModelStrategyEngine } from '../services/VideoGenerationModelStrategyEngine';
import { getDecisionModelStrategyEngine } from '../services/DecisionModelStrategyEngine';
import { visualPerceptionEngine } from '../services/VisualPerceptionEngine';
import { audioPerceptionEngine } from '../services/AudioPerceptionEngine';
import { frontCameraEngine } from '../services/FrontCameraEngine';
import { loadRawModelUsageData } from '../storages/serverStorage';
import { getGlobalMessageHistory } from '../utilities/timelineLogic';
import { getCurrentLocationId } from '../utilities/locationLogic';
import { getEffectiveUseFrontCameraImage } from '../utilities/characterLogic';
import { hasTextContent } from '../utilities/chatSessionLogic';
import { isServerAvailable } from '../utilities/serverAvailability';
import { localURL } from '../../configurations';

import type {
    Character, PromptBlock, Profile, InteractionData, Context, Location, AudioTrack,
    TokenSampler, StopPattern, RetrievalConfiguration,
    LanguageModelStrategy, TextToSpeechModelStrategy, SpeechToTextModelStrategy,
    ImageGenerationModelStrategy, VideoGenerationModelStrategy, DecisionModelStrategy,
    World, Memory, Account, MultiplayerData, EntityFolder, RawInteractionData, HistoryMessage,
    LanguageModel, TextToSpeechModel, SpeechToTextModel,
    ImageGenerationModel, VideoGenerationModel, DecisionModel, InterjectableActions
} from '../types';

interface UseChatSessionOptions {
    onMessageBroadcast: (message: HistoryMessage) => void;
    onStateBroadcast: (state: Partial<InteractionData>) => void;
    isMultiplayerClient: boolean;
    joinProtagonist: Character | null;
    allCharacters: Character[];
    allContexts: Context[];
    allLocations: Location[];
    allAudioTracks: AudioTrack[];
    allPromptBlocks: PromptBlock[];
    allLanguageModels: LanguageModel[];
    allTextToSpeechModels?: TextToSpeechModel[];
    allSpeechToTextModels?: SpeechToTextModel[];
    allImageGenerationModels: ImageGenerationModel[];
    allVideoGenerationModels: VideoGenerationModel[];
    allDecisionModels?: DecisionModel[];
    allTokenSamplers: TokenSampler[];
    allStopPatterns: StopPattern[];
    allRetrievalConfigurations: RetrievalConfiguration[];
    allLanguageModelStrategies: LanguageModelStrategy[];
    allTextToSpeechModelStrategies?: TextToSpeechModelStrategy[];
    allSpeechToTextModelStrategies?: SpeechToTextModelStrategy[];
    allImageGenerationModelStrategies: ImageGenerationModelStrategy[];
    allVideoGenerationModelStrategies: VideoGenerationModelStrategy[];
    allDecisionModelStrategies: DecisionModelStrategy[];
    allProfiles: Profile[];
    allWorlds: World[];
    allMemories: Memory[];
    allAccounts: Account[];
    allMultiplayerData: MultiplayerData[];
    allRawInteractionDataShells?: RawInteractionData[];
    allEntityFolders?: EntityFolder[];
    allExtensions: any[];
    allActions: InterjectableActions;
    requestBorrowedModel?: () => Promise<LanguageModel | null>;
    requestPeerInference?: (peerAccountId: string, modelName: string, promptOrMessages: any, onToken: (token: string) => void, signal?: AbortSignal) => Promise<void>;
}

export function useChatSession(options: UseChatSessionOptions) {
    const { addToast } = useToast();
    const lmEngine = getLanguageModelEngine();
    const ttsEngine = getTextToSpeechModelEngine();
    const sttEngine = getSpeechToTextModelEngine();
    const imgEngine = getImageGenerationModelEngine();
    const vidEngine = getVideoGenerationModelEngine();
    const dmEngine = getDecisionModelEngine();

    // ─── 1. Bind Dependencies to Headless Coordinator ───
    useEffect(() => {
        chatSessionCoordinator.setDependencies({
            isMultiplayerClient: options.isMultiplayerClient,
            joinProtagonist: options.joinProtagonist,
            allCharacters: options.allCharacters,
            allContexts: options.allContexts,
            allLocations: options.allLocations,
            allAudioTracks: options.allAudioTracks,
            allWorlds: options.allWorlds,
            allLanguageModels: options.allLanguageModels,
            allTextToSpeechModels: options.allTextToSpeechModels ?? [],
            allSpeechToTextModels: options.allSpeechToTextModels ?? [],
            allImageGenerationModels: options.allImageGenerationModels,
            allVideoGenerationModels: options.allVideoGenerationModels,
            allDecisionModels: options.allDecisionModels ?? [],
            allTokenSamplers: options.allTokenSamplers,
            allPromptBlocks: options.allPromptBlocks,
            allStopPatterns: options.allStopPatterns,
            allRetrievalConfigurations: options.allRetrievalConfigurations,
            allLanguageModelStrategies: options.allLanguageModelStrategies,
            allTextToSpeechModelStrategies: options.allTextToSpeechModelStrategies ?? [],
            allSpeechToTextModelStrategies: options.allSpeechToTextModelStrategies ?? [],
            allImageGenerationModelStrategies: options.allImageGenerationModelStrategies,
            allVideoGenerationModelStrategies: options.allVideoGenerationModelStrategies,
            allDecisionModelStrategies: options.allDecisionModelStrategies,
            allProfiles: options.allProfiles,
            allMemories: options.allMemories,
            allAccounts: options.allAccounts,
            allMultiplayerData: options.allMultiplayerData,
            allRawInteractionDataShells: options.allRawInteractionDataShells ?? [],
            allEntityFolders: options.allEntityFolders ?? [],
            allActions: options.allActions,
            requestBorrowedModel: options.requestBorrowedModel,
            requestPeerInference: options.requestPeerInference,
            addToast,
            onMessageBroadcast: options.onMessageBroadcast,
            onStateBroadcast: options.onStateBroadcast,
        } as any);
        chatSessionCoordinator.setupPeerInference();
    }, [options, addToast]);

    // ─── 2. Multiplayer Events ───
    useEffect(() => {
        if (options.isMultiplayerClient) return;
        const unsubscribe = MultiplayerEvents.on('peerMessageReceived', () => { 
            chatSessionCoordinator.triggerHostResponse(); 
        });
        return unsubscribe;
    }, [options.isMultiplayerClient]);

    // ─── 3. Background Effects (Model Usage, Polling, Tokens, Autonomous Mode, Real-Time Mode, Camera Stream, Strategy Sync) ───
    const interactionData = useChatStore(s => s.interactionData);
    const localProtagonist = useChatStore(s => s.localProtagonist);
    const selectedLanguageModel = useChatStore(s => s.selectedLanguageModel);
    const selectedTextToSpeechModel = useChatStore(s => (s as any).selectedTextToSpeechModel ?? null);
    const selectedSpeechToTextModel = useChatStore(s => (s as any).selectedSpeechToTextModel ?? null);
    const selectedImageGenerationModel = useChatStore(s => s.selectedImageGenerationModel);
    const selectedVideoGenerationModel = useChatStore(s => (s as any).selectedVideoGenerationModel ?? null);
    const selectedDecisionModel = useChatStore(s => (s as any).selectedDecisionModel ?? null);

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

    // Language Model Status Polling
    useEffect(() => {
        let cancelled = false;
        (async () => {
            if (!(await isServerAvailable()) || cancelled) return;
            try {
                const response = await fetch(`${localURL}/language_models/status`);
                if (!response.ok || cancelled) return;
                const data = await response.json();
                const status: Record<string, { isRunning: boolean; port?: number }> = {};
                for (const m of data.activeModels || []) status[m.id] = { isRunning: true, port: m.port };
                if (!cancelled) updateRunningLanguageModels(status);
            } catch (e) {
                if (!cancelled) addToast(`Failed to fetch language models status: ${e}`, 'error');
            }
        })();
        return () => { cancelled = true; };
    }, [updateRunningLanguageModels, addToast]);

    // Text to Speech Model Status Polling
    useEffect(() => {
        let cancelled = false;
        (async () => {
            if (!(await isServerAvailable()) || cancelled) return;
            try {
                const response = await fetch(`${localURL}/text_to_speech_models/status`);
                if (!response.ok || cancelled) return;
                const data = await response.json();
                const status: Record<string, { isRunning: boolean; port?: number; status?: string; isIdle?: boolean }> = {};
                for (const m of data.activeModels || []) {
                    status[m.id] = {
                        isRunning: true,
                        port: m.port,
                        status: m.status,
                        isIdle: m.backend === 'Llama.cpp' ? false : m.status === 'ready',
                    };
                }
                if (!cancelled) {
                    if (typeof updateRunningTextToSpeechModels === 'function') {
                        updateRunningTextToSpeechModels(status);
                    } else {
                        useChatStore.setState({ runningTextToSpeechModels: status } as any);
                    }
                }
            } catch (e) {
                if (!cancelled) addToast(`Failed to fetch text to speech models status: ${e}`, 'error');
            }
        })();
        return () => { cancelled = true; };
    }, [updateRunningTextToSpeechModels, addToast]);

    // Speech to Text Model Status Polling
    useEffect(() => {
        let cancelled = false;
        (async () => {
            if (!(await isServerAvailable()) || cancelled) return;
            try {
                const response = await fetch(`${localURL}/speech_to_text_models/status`);
                if (!response.ok || cancelled) return;
                const data = await response.json();
                const status: Record<string, { isRunning: boolean; port?: number; status?: string; isIdle?: boolean }> = {};
                for (const m of data.activeModels || []) {
                    status[m.id] = {
                        isRunning: true,
                        port: m.port,
                        status: m.status,
                        isIdle: m.backend === 'Llama.cpp' ? false : m.status === 'ready',
                    };
                }
                if (!cancelled) {
                    if (typeof updateRunningSpeechToTextModels === 'function') {
                        updateRunningSpeechToTextModels(status);
                    } else {
                        useChatStore.setState({ runningSpeechToTextModels: status } as any);
                    }
                }
            } catch (e) {
                if (!cancelled) addToast(`Failed to fetch speech to text models status: ${e}`, 'error');
            }
        })();
        return () => { cancelled = true; };
    }, [updateRunningSpeechToTextModels, addToast]);

    // Image Generation Model Status Polling
    useEffect(() => {
        let cancelled = false;
        (async () => {
            if (!(await isServerAvailable()) || cancelled) return;
            try {
                const response = await fetch(`${localURL}/image_generation_models/status`);
                if (!response.ok || cancelled) return;
                const data = await response.json();
                const status: Record<string, { isRunning: boolean; port?: number }> = {};
                for (const m of data.activeModels || []) status[m.id] = { isRunning: true, port: m.port };
                if (!cancelled) updateRunningImageGenerationModels(status);
            } catch (e) {
                if (!cancelled) addToast(`Failed to fetch image models status: ${e}`, 'error');
            }
        })();
        return () => { cancelled = true; };
    }, [updateRunningImageGenerationModels, addToast]);

    // Video Generation Model Status Polling
    useEffect(() => {
        let cancelled = false;
        (async () => {
            if (!(await isServerAvailable()) || cancelled) return;
            try {
                const response = await fetch(`${localURL}/video_generation_models/status`);
                if (!response.ok || cancelled) return;
                const data = await response.json();
                const status: Record<string, { isRunning: boolean; port?: number }> = {};
                for (const m of data.activeModels || []) status[m.id] = { isRunning: true, port: m.port };
                if (!cancelled) updateRunningVideoGenerationModels?.(status);
            } catch (e) {
                if (!cancelled) addToast(`Failed to fetch video models status: ${e}`, 'error');
            }
        })();
        return () => { cancelled = true; };
    }, [updateRunningVideoGenerationModels, addToast]);

    // Decision Model Status Polling
    useEffect(() => {
        let cancelled = false;
        (async () => {
            if (!(await isServerAvailable()) || cancelled) return;
            try {
                const response = await fetch(`${localURL}/decision_models/status`);
                if (!response.ok || cancelled) return;
                const data = await response.json();
                const status: Record<string, { isRunning: boolean; port?: number; status?: string; isIdle?: boolean }> = {};
                for (const m of data.activeModels || []) {
                    status[m.id] = {
                        isRunning: true,
                        port: m.port,
                        status: m.status,
                        isIdle: m.backend === 'Llama.cpp' ? false : m.status === 'ready',
                    };
                }
                if (!cancelled) {
                    if (typeof updateRunningDecisionModels === 'function') {
                        updateRunningDecisionModels(status);
                    } else {
                        useChatStore.setState({ runningDecisionModels: status } as any);
                    }
                }
            } catch (e) {
                if (!cancelled) addToast(`Failed to fetch decision models status: ${e}`, 'error');
            }
        })();
        return () => { cancelled = true; };
    }, [updateRunningDecisionModels, addToast]);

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
            const fullText = history.filter(hasTextContent).map(m => m.textContent).join('\n\n');
            if (!fullText) {
                if (!cancelled) setNumberOfTokens(0);
                return;
            }
            const total = await lmEngine.countTokens(fullText);
            if (!cancelled) setNumberOfTokens(total);
        }, 300);

        return () => { cancelled = true; clearTimeout(timer); };
    }, [interactionData, setNumberOfTokens, lmEngine]);

    // Autonomous Simulation Lifecycle
    const activeChatId = interactionData?.id;
    const autonomousMode = Boolean(interactionData?.profile?.autonomousMode);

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

    // Real-Time Presence & Perception Lifecycle
    const realTimeMode = Boolean(interactionData?.profile?.realTimeMode);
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

    useEffect(() => {
        if (realTimeMode && activeChatId && !options.isMultiplayerClient) {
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

            void audioPerceptionEngine.startMonitoring({
                onAudioEvent: (detectedEvent, confidence) => {
                    chatSessionCoordinator.handleAudioSpike(detectedEvent, confidence);
                },
                intervalMs: realTimeConfigRef.current.intervalMs,
                devicePreference: realTimeConfigRef.current.audioDevicePreference,
            });
        } else {
            visualPerceptionEngine.stopMonitoring(true);
            audioPerceptionEngine.stopMonitoring(true);
            frontCameraEngine.setKeepAlive('real_time_mode', false);
        }

        return () => {
            visualPerceptionEngine.stopMonitoring(true);
            audioPerceptionEngine.stopMonitoring(true);
            frontCameraEngine.setKeepAlive('real_time_mode', false);
        };
    }, [realTimeMode, activeChatId, options.isMultiplayerClient]);

    // Live-sync interval and hardware device changes without resetting baseline
    useEffect(() => {
        if (!realTimeMode || options.isMultiplayerClient) return;
        visualPerceptionEngine.updateMonitoringOptions({
            intervalMs: realTimeInteractionIntervalMs,
            devicePreference: visualPerceptionDeviceType,
            onVisualShutter: (shutterType) => {
                chatSessionCoordinator.handleVisualShutter(shutterType);
            },
        });
        audioPerceptionEngine.updateMonitoringOptions({
            intervalMs: realTimeInteractionIntervalMs,
            devicePreference: audioPerceptionDeviceType,
        });
    }, [
        realTimeMode,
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

    const selectedLanguageModelStrategyId = useChatStore(s => s.selectedLanguageModelStrategyId);
    const selectedTextToSpeechModelStrategyId = useChatStore(s => (s as any).selectedTextToSpeechModelStrategyId ?? null);
    const selectedSpeechToTextModelStrategyId = useChatStore(s => (s as any).selectedSpeechToTextModelStrategyId ?? null);
    const selectedImageGenerationModelStrategyId = useChatStore(s => s.selectedImageGenerationModelStrategyId);
    const selectedVideoGenerationModelStrategyId = useChatStore(s => s.selectedVideoGenerationModelStrategyId);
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

    const loadingLocations = useGenerationStore(s => s.loadingLocations);
    
    // Derive location-aware loading state
    const isLoading = useMemo(() => {
        if (!interactionData || !localProtagonist) return false;
        const locId = getCurrentLocationId(interactionData, localProtagonist) || 'global';
        return Boolean(loadingLocations[locId]);
    }, [loadingLocations, interactionData, localProtagonist]);

    const isNarrating = useGenerationStore((s: any) => Boolean(s.isNarrating));

    // Pause audio event classification during AI generation or TTS playback to stop speaker feedback loops
    useEffect(() => {
        audioPerceptionEngine.setPaused(isLoading || isNarrating);
    }, [isLoading, isNarrating]);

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

    const isAtBottomRef = useRef(true);
    const ui = useChatUI(interactionData, isAtBottomRef, options.allCharacters);

    const startNewChat = useCallback((char: Character) => {
        chatSessionCoordinator.stopGeneration();
        const newSession = createNewInteractionData(char);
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

        updateRunningLanguageModels,
        updateRunningTextToSpeechModels,
        updateRunningSpeechToTextModels,
        updateRunningImageGenerationModels,
        updateRunningVideoGenerationModels,
        updateRunningDecisionModels,
        ...ui,

        sendMessage: (text: string, files?: File[], frontCameraImageBase64?: string) => chatSessionCoordinator.sendMessage(text, files, frontCameraImageBase64),
        sendActionAndGetResponse: (text: string, targetChar: Character) => chatSessionCoordinator.sendDirectedAction(text, targetChar, localProtagonist!),
        stopGeneration: () => chatSessionCoordinator.stopGeneration(),
        skipThinking: () => chatSessionCoordinator.skipThinking(),
        resumeGeneration: (id: string) => chatSessionCoordinator.resumeGeneration(id),
        regenerateFromMessage: (id: string, protagonistIds?: string[]) => chatSessionCoordinator.regenerateFromMessage(id, protagonistIds || [localProtagonist!.id]),
        startNewChat,
    };
}