// src/frontend_src/components/views/InteractiveView.tsx

import React, { useMemo, useState, useCallback, useRef, useEffect } from 'react';
import type { ViewModeProps } from './types';
import type { Character, HistoryMessage, textType, TextMessage, NarrationMessage } from '../../types';
import { MemoizedMessageText } from '../MemoizedMessageText';
import { useChatStore } from '../../hooks/useChatStore';
import { useGenerationStore } from '../../hooks/useGenerationStore';
import { useUIStore } from '../../hooks/useUIStore';
import { useEntitiesStore } from '../../hooks/useEntitiesStore';
import { getDecisionModelEngine } from '../../services/DecisionModelEngine';
import { getSceneFileUrl, saveRawInteractionData } from '../../storages/serverStorage';
import { compileMessageDisplayText } from '../../utilities/messageDisplayCompiler';
import {
    normalizeTimelineId,
    getMaxCharacterTimelineId,
    parseCharacterTimelineKey,
} from '../../utilities/timelineLogic';
import { getMessageById } from '../../utilities/messageLogic';
import {
    sceneEngine,
    groupMessagesIntoTurns,
    findSceneForTurn,
    hasAnySceneGenerationCapability,
} from '../../services/SceneEngine';
import {
    detectFormatSegments,
    applyConversions,
    buildCategoryConversions,
    buildCategoryConversionsWithLearning,
    reformatTextPerSentenceAsync,
    recordCategoryCorrection,
    learnFromManualEdits,
    DEFAULT_CONVERSIONS,
    TARGET_OPTIONS,
    type CategoryConversion,
} from '../../utilities/textDisplayReformatter';

function resolveSceneMediaUrl(fileOrUrl: string | undefined): string | null {
    if (!fileOrUrl) return null;
    if (
        fileOrUrl.startsWith('data:') ||
        fileOrUrl.startsWith('http://') ||
        fileOrUrl.startsWith('https://') ||
        fileOrUrl.startsWith('blob:')
    ) {
        return fileOrUrl;
    }
    return getSceneFileUrl(fileOrUrl) || null;
}

const SCENE_BACKDROP_BASE_STYLE: React.CSSProperties = {
    position: 'absolute',
    inset: 0,
    zIndex: 0, // Sits below stage(2) < input(3) < header(4) < context bar(5)
    pointerEvents: 'none',
    transition: 'filter 0.35s ease',
};

export const InteractiveView = React.memo(function InteractiveView(props: ViewModeProps) {
    const {
        locationBackgroundUrl,
        displayMessages,
        messageEndRef,
        editTextAreaRef,
        onSaveEdit,
        onResumeGeneration,
        onRegenerateFromMessage,
        onPlayVoice,
        onMassDeleteConfirm,
        onNavigateToBranchSource,
        parentInteractionDataName,
        focusedMessageId,
        setFocusedMessageId,
        canDelete,
    } = props;

    const interactionData = useChatStore(s => s.interactionData);
    const setInteractionData = useChatStore(s => s.setInteractionData);
    const rawLocalProtagonistId = useChatStore(s => s.localProtagonist?.id ?? s.interactionData?.protagonistIds?.[0] ?? null);
    const selectedDecisionModel = useChatStore(s => (s as any).selectedDecisionModel ?? null);
    const runningDecisionModels = useEntitiesStore(s => s.runningDecisionModels);

    const localProtagonistId = useMemo(() => {
        if (!rawLocalProtagonistId) return null;
        return parseCharacterTimelineKey(rawLocalProtagonistId).characterId;
    }, [rawLocalProtagonistId]);

    const localProtagonistMaxTimelineId = useMemo(() => {
        if (!interactionData || !localProtagonistId) return undefined;
        return getMaxCharacterTimelineId(interactionData, localProtagonistId);
    }, [interactionData, localProtagonistId]);

    const isLoading = useGenerationStore(s => s.isLoading);

    const editingId = useUIStore(s => s.editingId);
    const editDraft = useUIStore(s => s.editDraft);
    const setEditDraft = useUIStore(s => s.setEditDraft);
    const setEditingState = useUIStore(s => s.setEditingState);
    const massDeleteId = useUIStore(s => s.massDeleteId);
    const setMassDeleteId = useUIStore(s => s.setMassDeleteId);
    const isDialogueHidden = useUIStore(s => s.isBottomUiHidden);
    const setIsDialogueHidden = useUIStore(s => s.setIsBottomUiHidden);
    const setIsCutsceneActive = useUIStore(s => s.setIsCutsceneActive);

    const copyToClipboard = useChatStore(s => s.copyToClipboard);
    const deleteMessage = useChatStore(s => s.deleteMessage);
    const branchChat = useChatStore(s => s.branchChat);
    const cloneChat = useChatStore(s => s.cloneChat);
    const stopGeneration = useGenerationStore(s => s.stopGeneration);

    // Subscribe to SceneEngine status updates
    const [isGeneratingScene, setIsGeneratingScene] = useState(sceneEngine.getIsGeneratingScene());
    const [sceneStatusText, setSceneStatusText] = useState(sceneEngine.getSceneStatusText());

    useEffect(() => {
        return sceneEngine.subscribe(() => {
            setIsGeneratingScene(sceneEngine.getIsGeneratingScene());
            setSceneStatusText(sceneEngine.getSceneStatusText());
        });
    }, []);

    // Deduplicate messages and group them into Protagonist-Triggered Conversation Turns
    const uniqueMessages = useMemo(() => {
        const seen = new Set<string>();
        return displayMessages.filter(m => {
            if (seen.has(m.id)) return false;
            seen.add(m.id);
            return true;
        });
    }, [displayMessages]);

    const allHistoryMessages = useMemo(() => {
        if (!interactionData?.interactionHistories) return [];
        return Object.values(interactionData.interactionHistories)
            .flat()
            .sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);
    }, [interactionData?.interactionHistories]);

    const turns = useMemo(() => {
        return groupMessagesIntoTurns(
            uniqueMessages,
            interactionData?.protagonistIds || [],
            allHistoryMessages,
        );
    }, [uniqueMessages, interactionData?.protagonistIds, allHistoryMessages]);

    // Resolve which Turn Cluster is currently viewed based on focusedMessageId
    const viewedTurnIndex = useMemo(() => {
        if (!focusedMessageId) return null;
        const idx = turns.findIndex(t =>
            t.messages.some(m => m.id === focusedMessageId),
        );
        return idx !== -1 ? idx : null;
    }, [focusedMessageId, turns]);

    const prevTurnsLengthRef = useRef(turns.length);
    useEffect(() => {
        if (turns.length > prevTurnsLengthRef.current && focusedMessageId) {
            setFocusedMessageId(null);
        }
        prevTurnsLengthRef.current = turns.length;
    }, [turns.length, focusedMessageId, setFocusedMessageId]);

    const currentTurnIndex = viewedTurnIndex !== null ? viewedTurnIndex : Math.max(0, turns.length - 1);
    const currentTurn = turns[currentTurnIndex] ?? null;

    // ── Scene Inheritance (Fallback to Latest Available Previous Scene) ──
    const resolvedActiveScene = useMemo(() => {
        if (!turns.length || currentTurnIndex < 0) return { scene: null, url: null };

        for (let i = currentTurnIndex; i >= 0; i--) {
            const t = turns[i];
            const s = findSceneForTurn(interactionData?.scenes, t);
            const url = resolveSceneMediaUrl(s?.file);
            if (s && url) {
                return { scene: s, url };
            }
        }
        return { scene: null, url: null };
    }, [turns, currentTurnIndex, interactionData?.scenes]);

    const currentScene = resolvedActiveScene.scene;
    const currentSceneUrl = resolvedActiveScene.url;

    const isVideoScene = currentScene?.type === 'video' && Boolean(currentSceneUrl);
    const isImageScene = currentScene?.type === 'image' && Boolean(currentSceneUrl);

    // ── Cutscene / Image Delay & Video Playback Controls ──────────────
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const [completedVideos, setCompletedVideos] = useState<Set<string>>(new Set());
    const [imageDelayReady, setImageDelayReady] = useState(true);
    const [isVideoPlaying, setIsVideoPlaying] = useState(false);
    const lastSceneUrlRef = useRef<string | null>(null);
    const initialSessionSceneRef = useRef<{ sessionId: string | undefined; url: string | null }>({
        sessionId: undefined,
        url: null,
    });

    if (initialSessionSceneRef.current.sessionId !== interactionData?.id) {
        initialSessionSceneRef.current = {
            sessionId: interactionData?.id,
            url: currentSceneUrl ?? null,
        };
    }

    // Track horizontal touch-swipe scrubbing state so swipes seek without triggering click-pause
    const touchSwipeRef = useRef<{
        startX: number;
        startY: number;
        startTime: number;
        isScrubbing: boolean;
    } | null>(null);
    const suppressNextVideoClickRef = useRef(false);

    const isNewlyGeneratedScene =
        currentSceneUrl !== null && currentSceneUrl !== initialSessionSceneRef.current.url;
    const shouldAutoPlayVideo = Boolean(
        isNewlyGeneratedScene &&
        viewedTurnIndex === null &&
        currentSceneUrl &&
        !completedVideos.has(currentSceneUrl),
    );

    // Reset playing state and park video on final summary frame when navigating across turns
    useEffect(() => {
        const video = videoRef.current;
        if (!video || !isVideoScene) {
            setIsVideoPlaying(false);
            return;
        }
        if (!shouldAutoPlayVideo) {
            video.pause();
            setIsVideoPlaying(false);
            const dur = Number.isFinite(video.duration) ? video.duration : 0;
            if (dur > 0) {
                video.currentTime = Math.max(0.01, dur - 0.1);
            }
        }
    }, [currentTurnIndex, currentSceneUrl, isVideoScene, shouldAutoPlayVideo]);

    useEffect(() => {
        if (currentSceneUrl !== lastSceneUrlRef.current) {
            lastSceneUrlRef.current = currentSceneUrl;
            if (isImageScene && isNewlyGeneratedScene) {
                setImageDelayReady(false);
                const timer = setTimeout(() => {
                    setImageDelayReady(true);
                }, 1800);
                return () => clearTimeout(timer);
            } else {
                setImageDelayReady(true);
            }
        }
    }, [currentSceneUrl, isImageScene, isNewlyGeneratedScene]);

    const videoEnded = !isNewlyGeneratedScene || (isVideoScene && currentSceneUrl ? completedVideos.has(currentSceneUrl) : true);

    const seekVideoBy = useCallback((deltaSeconds: number) => {
        const video = videoRef.current;
        if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return;
        const nextTime = Math.max(0, Math.min(video.duration, video.currentTime + deltaSeconds));
        video.currentTime = nextTime;
    }, []);

    // Desktop Keyboard: ArrowLeft / ArrowRight seeks video when not focused in a text input
    useEffect(() => {
        if (!isVideoScene || !currentSceneUrl) return;

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            if (e.altKey || e.ctrlKey || e.metaKey) return;

            const target = e.target as HTMLElement | null;
            if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.isContentEditable)) {
                return;
            }

            const video = videoRef.current;
            if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return;

            e.preventDefault();
            // Step by up to 2s (or 20% of video duration for short AI clips)
            const step = Math.min(2, Math.max(0.5, video.duration * 0.2));
            seekVideoBy(e.key === 'ArrowRight' ? step : -step);
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isVideoScene, currentSceneUrl, seekVideoBy]);

    // Mobile / Touch Swipe: Horizontal drag scrubs video playback position smoothly
    const handleVideoTouchStart = useCallback((e: React.TouchEvent<HTMLVideoElement>) => {
        const video = videoRef.current;
        if (!video || e.touches.length !== 1) return;
        const touch = e.touches[0];
        touchSwipeRef.current = {
            startX: touch.clientX,
            startY: touch.clientY,
            startTime: video.currentTime,
            isScrubbing: false,
        };
    }, []);

    const handleVideoTouchMove = useCallback((e: React.TouchEvent<HTMLVideoElement>) => {
        const swipe = touchSwipeRef.current;
        const video = videoRef.current;
        if (!swipe || !video || e.touches.length !== 1) return;
        if (!Number.isFinite(video.duration) || video.duration <= 0) return;

        const touch = e.touches[0];
        const dx = touch.clientX - swipe.startX;
        const dy = touch.clientY - swipe.startY;

        // Activate horizontal scrubbing once finger moves > 12px horizontally (and more horizontally than vertically)
        if (!swipe.isScrubbing) {
            if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) {
                swipe.isScrubbing = true;
            } else {
                return;
            }
        }

        // Full screen width swipe = full video duration scrub
        const screenWidth = Math.max(300, window.innerWidth);
        const timeDelta = (dx / screenWidth) * video.duration;
        video.currentTime = Math.max(0, Math.min(video.duration, swipe.startTime + timeDelta));
    }, []);

    const handleVideoTouchEnd = useCallback(() => {
        if (touchSwipeRef.current?.isScrubbing) {
            // Prevent the synthetic click event after a swipe from pausing/replaying the video
            suppressNextVideoClickRef.current = true;
            setTimeout(() => {
                suppressNextVideoClickRef.current = false;
            }, 250);
        }
        touchSwipeRef.current = null;
    }, []);

    // Click handler on <video>:
    // - If video has ended (or is parked on its final summary frame), clicking restarts it from 0:00 and plays it.
    // - If video is currently playing, clicking pauses it; if paused mid-video, clicking resumes it.
    const handleVideoClick = useCallback(() => {
        if (suppressNextVideoClickRef.current) {
            suppressNextVideoClickRef.current = false;
            return;
        }
        const video = videoRef.current;
        if (!video) return;

        const isAtEnd =
            video.ended ||
            (Number.isFinite(video.duration) && video.duration > 0 && video.currentTime >= video.duration - 0.15);

        if (isAtEnd) {
            video.currentTime = 0;
            void video.play().catch(() => {});
        } else if (video.paused) {
            void video.play().catch(() => {});
        } else {
            video.pause();
        }
    }, []);

    // Sync active cutscene / admiration state to useUIStore for Option B auto-chrome hide
    const isViewingLatestTurn = turns.length === 0 || currentTurnIndex === turns.length - 1;
    const isViewingPastTurn = turns.length > 0 && currentTurnIndex < turns.length - 1;
    const isSettledMemory = isViewingPastTurn || !isNewlyGeneratedScene;
    const showMemoryFilter = isSettledMemory && !isVideoPlaying;

    const isCutscenePlaying = Boolean(
        isViewingLatestTurn && (
            isGeneratingScene ||
            (isImageScene && !imageDelayReady) ||
            (isVideoScene && !videoEnded)
        )
    );

    useEffect(() => {
        setIsCutsceneActive(isCutscenePlaying);
        return () => setIsCutsceneActive(false);
    }, [isCutscenePlaying, setIsCutsceneActive]);

    // Compile all messages in the current conversation turn for the Image route dialogue box.
    const compiledTurnMessages = useMemo(() => {
        if (!currentTurn || currentTurn.messages.length === 0) return [];
        const displayMode = interactionData?.profile?.toolUsageDisplayMode ?? 'none';
        const placementMode = interactionData?.profile?.toolUsageDisplayPlacementMode ?? 'before sentence';
        const participants = interactionData?.participants || [];

        const firstMsg = currentTurn.messages[0];

        const isFirstMsgInitiatingProtagonist =
            firstMsg.messageType !== 'narration' &&
            Boolean(
                localProtagonistId &&
                firstMsg.character?.id === localProtagonistId &&
                normalizeTimelineId(firstMsg.timelineId) === localProtagonistMaxTimelineId
            );

        const turnDialogueMessages = isFirstMsgInitiatingProtagonist
            ? currentTurn.messages.slice(1)
            : currentTurn.messages;

        return turnDialogueMessages.map(msg => {
            if (msg.messageType === 'narration') {
                return {
                    message: msg,
                    compiledText: (msg as NarrationMessage).textContent || '',
                };
            }
            const textMsg = msg as TextMessage;
            const compiled = compileMessageDisplayText(
                textMsg.textContent || '',
                displayMode,
                placementMode,
                participants,
                textMsg.character,
                textMsg.toolExecutionResults,
            );
            return {
                message: msg,
                compiledText: compiled,
            };
        });
    }, [currentTurn, interactionData, localProtagonistId, localProtagonistMaxTimelineId]);

    const shouldShowDialogueBox = useMemo(() => {
        if (turns.length > 0 && currentTurnIndex < turns.length - 1) {
            return true;
        }
        if (isLoading || isGeneratingScene) {
            return false;
        }
        if (compiledTurnMessages.length === 0) {
            return false;
        }
        if (isImageScene && !imageDelayReady) {
            return false;
        }
        if (isVideoScene && !videoEnded) {
            return false;
        }
        return true;
    }, [turns.length, currentTurnIndex, isLoading, isGeneratingScene, compiledTurnMessages.length, isImageScene, imageDelayReady, isVideoScene, videoEnded]);

    const combinedTurnClipboardText = useMemo(() => {
        return compiledTurnMessages
            .map(entry => entry.compiledText.trim())
            .filter(Boolean)
            .join('\n\n');
    }, [compiledTurnMessages]);

    // Turn Navigation Handlers
    const canGoBack = turns.length > 1 && currentTurnIndex > 0;
    const canGoForward = viewedTurnIndex !== null && viewedTurnIndex < turns.length - 1;

    const handleGoBack = useCallback(() => {
        if (turns.length < 2) return;
        const targetIdx = viewedTurnIndex === null ? turns.length - 2 : Math.max(0, viewedTurnIndex - 1);
        const targetTurn = turns[targetIdx];
        if (targetTurn) setFocusedMessageId(targetTurn.startMessageId);
    }, [turns, viewedTurnIndex, setFocusedMessageId]);

    const handleGoForward = useCallback(() => {
        if (viewedTurnIndex === null) return;
        if (viewedTurnIndex < turns.length - 2) {
            setFocusedMessageId(turns[viewedTurnIndex + 1].startMessageId);
        } else {
            setFocusedMessageId(null);
        }
    }, [viewedTurnIndex, turns, setFocusedMessageId]);

    const handleSkipToFirst = useCallback(() => {
        if (turns.length > 0) {
            setFocusedMessageId(turns[0].startMessageId);
        }
    }, [turns, setFocusedMessageId]);

    const handleSkipToLatest = useCallback(() => {
        setFocusedMessageId(null);
    }, [setFocusedMessageId]);

    const handlePlayTurnVoices = useCallback(() => {
        if (!currentTurn || !interactionData || compiledTurnMessages.length === 0) return;
        if (compiledTurnMessages.length === 1 && onPlayVoice && compiledTurnMessages[0].message.messageType !== 'narration') {
            const msg = compiledTurnMessages[0].message as TextMessage;
            onPlayVoice(msg.textContent, msg.character as Character);
            return;
        }
        void sceneEngine.playTurnDialoguesTts(currentTurn, interactionData);
    }, [currentTurn, interactionData, compiledTurnMessages, onPlayVoice]);

    const handleRegenerateSceneMedia = useCallback(async () => {
        if (!currentTurn || !interactionData || isGeneratingScene) return;
        const res = await sceneEngine.generateSceneForTurn(
            currentTurn,
            interactionData,
            undefined,
            undefined,
            { playTtsOnImageRoute: true },
        );
        if (res?.updatedInteractionData) {
            setInteractionData(res.updatedInteractionData);
            saveRawInteractionData(res.updatedInteractionData).catch(console.warn);
        }
    }, [currentTurn, interactionData, isGeneratingScene, setInteractionData]);

    // Editing & Reformatting State
    const editingTurnMessage = useMemo(() => {
        if (!editingId || !currentTurn) return null;
        return currentTurn.messages.find(m => m.id === editingId) ?? null;
    }, [editingId, currentTurn]);

    const isEditingInCurrentTurn = editingTurnMessage !== null;

    const [rawDraft, setRawDraft] = useState('');
    const [conversions, setConversions] = useState<CategoryConversion[]>([]);
    const [isRawEditing, setIsRawEditing] = useState(false);
    const [isAutoReformatting, setIsAutoReformatting] = useState(false);
    const prevIsEditingRef = useRef(false);
    const reformatAbortRef = useRef<AbortController | null>(null);

    const onStartEditing = useCallback((id: string, text: string) => setEditingState(id, text), [setEditingState]);
    const onCancelEditing = useCallback((() => setEditingState(null, '')), [setEditingState]);
    const onSetMassDelete = useCallback((id: string) => setMassDeleteId(id), [setMassDeleteId]);
    const onCancelMassDelete = useCallback(() => setMassDeleteId(null), [setMassDeleteId]);

    useEffect(() => {
        const justStarted = isEditingInCurrentTurn && !prevIsEditingRef.current;
        prevIsEditingRef.current = isEditingInCurrentTurn;

        if (justStarted) {
            setRawDraft(editDraft);
            const segments = detectFormatSegments(editDraft);
            setConversions(buildCategoryConversions(segments));
            setIsRawEditing(false);
        } else if (!isEditingInCurrentTurn) {
            reformatAbortRef.current?.abort();
            reformatAbortRef.current = null;
            setIsAutoReformatting(false);
            setRawDraft('');
            setConversions([]);
            setIsRawEditing(false);
        }
    }, [isEditingInCurrentTurn, editDraft]);

    const conversionMap = useMemo(() => {
        const map: Record<textType, textType> = { ...DEFAULT_CONVERSIONS };
        for (const c of conversions) map[c.detected] = c.target;
        return map;
    }, [conversions]);

    const displayEditText = useMemo(() => {
        if (isRawEditing) return rawDraft;
        return editDraft;
    }, [isRawEditing, rawDraft, editDraft]);

    useEffect(() => {
        if (isEditingInCurrentTurn && !isRawEditing) {
            const converted = applyConversions(rawDraft, conversionMap);
            if (converted !== editDraft) {
                setEditDraft(converted);
            }
        }
    }, [rawDraft, conversionMap, isEditingInCurrentTurn, isRawEditing, editDraft, setEditDraft]);

    useEffect(() => {
        if (isRawEditing && editTextAreaRef.current) {
            editTextAreaRef.current.focus();
            editTextAreaRef.current.style.height = 'auto';
            editTextAreaRef.current.style.height = `${editTextAreaRef.current.scrollHeight}px`;
        }
    }, [isRawEditing, editTextAreaRef]);

    const handleEnterRawEdit = useCallback(() => {
        setRawDraft(editDraft);
        setIsRawEditing(true);
    }, [editDraft]);

    const handleExitRawEdit = useCallback(() => {
        const converted = applyConversions(rawDraft, conversionMap);
        setRawDraft(converted);
        setEditDraft(converted);
        setIsRawEditing(false);
        const segments = detectFormatSegments(converted);
        setConversions(buildCategoryConversions(segments));
    }, [rawDraft, conversionMap, setEditDraft]);

    const handleRawChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
        setRawDraft(e.target.value);
        setEditDraft(e.target.value);
    }, [setEditDraft]);

    const updateConversionTarget = useCallback((category: textType, target: textType) => {
        setConversions(prev => prev.map(c => c.detected === category ? { ...c, target } : c));
        recordCategoryCorrection(rawDraft, category, target);
    }, [rawDraft]);

    const isDecisionModelReady = useMemo(() => {
        void selectedDecisionModel;
        void runningDecisionModels;
        return getDecisionModelEngine().isReady();
    }, [selectedDecisionModel, runningDecisionModels]);

    const handleAutoReformat = useCallback(async () => {
        if (!rawDraft || isAutoReformatting) return;
        if (isRawEditing) setIsRawEditing(false);

        if (!getDecisionModelEngine().isReady()) {
            const segments = detectFormatSegments(rawDraft);
            setConversions(buildCategoryConversionsWithLearning(rawDraft, segments));
            return;
        }

        reformatAbortRef.current?.abort();
        const ctrl = new AbortController();
        reformatAbortRef.current = ctrl;
        setIsAutoReformatting(true);

        try {
            const result = await reformatTextPerSentenceAsync(rawDraft, { signal: ctrl.signal });
            if (ctrl.signal.aborted || useUIStore.getState().editingId !== editingTurnMessage?.id) return;

            if (result.reformattedText !== rawDraft) {
                setRawDraft(result.reformattedText);
                const nextSegments = detectFormatSegments(result.reformattedText);
                setConversions(buildCategoryConversions(nextSegments));
                setEditDraft(result.reformattedText);
            } else {
                const segments = detectFormatSegments(rawDraft);
                setConversions(buildCategoryConversionsWithLearning(rawDraft, segments));
            }
        } catch (e) {
            if ((e as Error)?.name !== 'AbortError') {
                const segments = detectFormatSegments(rawDraft);
                setConversions(buildCategoryConversionsWithLearning(rawDraft, segments));
            }
        } finally {
            if (reformatAbortRef.current === ctrl) {
                reformatAbortRef.current = null;
                setIsAutoReformatting(false);
            }
        }
    }, [rawDraft, isAutoReformatting, isRawEditing, editingTurnMessage?.id, setEditDraft]);

    const canAutoReformat = useMemo(() => {
        if (isAutoReformatting) return false;
        if (conversions.length === 0 || !rawDraft) return false;
        if (isDecisionModelReady) return rawDraft.trim().length > 0;
        const segments = detectFormatSegments(rawDraft);
        if (segments.length === 0) return false;
        const learned = buildCategoryConversionsWithLearning(rawDraft, segments);
        return learned.some(c => {
            const current = conversions.find(curr => curr.detected === c.detected);
            return c.target !== c.detected && (!current || current.target !== c.target);
        });
    }, [rawDraft, conversions, isDecisionModelReady, isAutoReformatting]);

    const handleCancelEditing = useCallback(() => {
        reformatAbortRef.current?.abort();
        reformatAbortRef.current = null;
        setIsAutoReformatting(false);
        setConversions([]);
        setIsRawEditing(false);
        onCancelEditing();
    }, [onCancelEditing]);

    const handleSaveEdit = useCallback(() => {
        reformatAbortRef.current?.abort();
        reformatAbortRef.current = null;
        setIsAutoReformatting(false);
        if (editingTurnMessage) {
            learnFromManualEdits(editingTurnMessage.textContent, editDraft);
        }
        onSaveEdit();
    }, [editingTurnMessage, editDraft, onSaveEdit]);

    const sceneBackdropStyle: React.CSSProperties = useMemo(() => {
        const memoryFilterStyle: React.CSSProperties = showMemoryFilter
            ? { filter: 'sepia(0.28) saturate(0.75) brightness(0.92) contrast(0.96)' }
            : { filter: 'none' };

        if (isImageScene && currentSceneUrl) {
            return {
                ...memoryFilterStyle,
                backgroundImage: `linear-gradient(to bottom, rgba(10, 10, 20, 0.1) 0%, rgba(10, 10, 20, 0.55) 100%), url(${currentSceneUrl})`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
                backgroundRepeat: 'no-repeat',
            };
        }
        if (locationBackgroundUrl) {
            return {
                ...memoryFilterStyle,
                backgroundImage: `linear-gradient(to bottom, rgba(10, 10, 20, 0.25) 0%, rgba(10, 10, 20, 0.65) 100%), url(${locationBackgroundUrl})`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
                backgroundRepeat: 'no-repeat',
            };
        }
        return {
            ...memoryFilterStyle,
            background: 'linear-gradient(to bottom, #1a1a2e, #16213e)',
        };
    }, [isImageScene, currentSceneUrl, locationBackgroundUrl, showMemoryFilter]);

    const hasParentBranch = !!interactionData?.parentInteractionDataId;
    const endMessage = currentTurn?.messages[currentTurn.messages.length - 1] ?? null;
    const isStemTurn = Boolean(endMessage && interactionData && !getMessageById(interactionData, endMessage.id));
    const isMassDeletingTurn = massDeleteId !== null && currentTurn?.messages.some(m => m.id === massDeleteId);

    const hasMessages = useMemo(() => {
        if (!interactionData?.interactionHistories) return false;
        return Object.values(interactionData.interactionHistories as Record<string, HistoryMessage[]>).some(
            arr => arr && arr.length > 0,
        );
    }, [interactionData]);

    if (hasMessages && turns.length === 0) {
        return (
            <>
                <div
                    className="interactive-scene-backdrop"
                    aria-hidden
                    style={{ ...SCENE_BACKDROP_BASE_STYLE, ...sceneBackdropStyle }}
                />
                <div className="visual-novel-stage-container" style={{ background: 'transparent' }} />
            </>
        );
    }

    return (
        <>
            {/* Scene backdrop covering the ENTIRE container, including behind ContextBar & ChatInput */}
            <div
                aria-hidden
                className="interactive-scene-backdrop"
                style={{ ...SCENE_BACKDROP_BASE_STYLE, ...sceneBackdropStyle }}
            >
                {isVideoScene && currentSceneUrl && (
                    <video
                        ref={videoRef}
                        key={currentSceneUrl}
                        src={currentSceneUrl}
                        autoPlay={shouldAutoPlayVideo}
                        preload="auto"
                        playsInline
                        onLoadedMetadata={(e) => {
                            if (!shouldAutoPlayVideo) {
                                const v = e.currentTarget;
                                const dur = Number.isFinite(v.duration) ? v.duration : 0;
                                if (dur > 0) {
                                    v.currentTime = Math.max(0.01, dur - 0.1);
                                }
                            }
                        }}
                        onPlay={() => setIsVideoPlaying(true)}
                        onPause={() => setIsVideoPlaying(false)}
                        onClick={handleVideoClick}
                        onTouchStart={handleVideoTouchStart}
                        onTouchMove={handleVideoTouchMove}
                        onTouchEnd={handleVideoTouchEnd}
                        onEnded={() => {
                            setIsVideoPlaying(false);
                            if (currentSceneUrl) {
                                setCompletedVideos(prev => new Set(prev).add(currentSceneUrl));
                            }
                        }}
                        style={{
                            position: 'absolute',
                            inset: 0,
                            width: '100%',
                            height: '100%',
                            objectFit: 'contain',
                            backgroundColor: '#000',
                            pointerEvents: 'auto',
                            touchAction: 'pan-y',
                            cursor: 'pointer',
                            zIndex: 1,
                        }}
                    />
                )}
                {/* Soft Memory Recall Vignette Overlay on Past Turns & Loaded Sessions */}
                <div
                    aria-hidden
                    style={{
                        position: 'absolute',
                        inset: 0,
                        pointerEvents: 'none',
                        zIndex: 2,
                        boxShadow: showMemoryFilter
                            ? 'inset 0 0 120px rgba(10, 8, 20, 0.65)'
                            : 'inset 0 0 0px rgba(10, 8, 20, 0)',
                        transition: 'box-shadow 0.35s ease',
                    }}
                />
            </div>

            <div className="visual-novel-stage-container interactive-stage-container" style={{ background: 'transparent' }}>
                {/* Scene Synthesis / Generation Status Banner */}
                {isGeneratingScene && (
                    <div
                        className="interactive-scene-status-badge"
                        style={{
                            position: 'absolute',
                            bottom: '6px',
                            left: '50%',
                            transform: 'translateX(-50%)',
                            zIndex: 25,
                            background: 'rgba(15, 15, 30, 0.95)',
                            border: '1px solid rgba(255, 255, 255, 0.2)',
                            borderRadius: 999,
                            padding: '6px 16px',
                            color: '#fff',
                            fontSize: '0.85rem',
                            backdropFilter: 'blur(10px)',
                            WebkitBackdropFilter: 'blur(10px)',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            pointerEvents: 'none',
                            animation: 'vnFadeInUp 0.3s ease-out',
                            boxSizing: 'border-box',
                            whiteSpace: 'nowrap',
                        }}
                    >
                        <span>🎬</span>
                        <span>{sceneStatusText || 'Generating anime scene...'}</span>
                    </div>
                )}

                {/* Timeline Branch Source Indicator (fades with mouse idle in CSS) */}
                {hasParentBranch && onNavigateToBranchSource && !isCutscenePlaying && (
                    <div className="visual-novel-branch-indicator" style={{ zIndex: 25 }}>
                        <button type="button" className="visual-novel-branch-button" onClick={onNavigateToBranchSource}>
                            🌿 Timeline branches from {parentInteractionDataName || 'Source'}
                        </button>
                    </div>
                )}

                {/* Turn-by-Turn Navigation Arrows (fades with mouse idle in CSS, stays usable even when dialogue box is hidden) */}
                {turns.length > 1 && !isCutscenePlaying && (
                    <div className="visual-novel-nav-arrows" style={{ zIndex: 25 }}>
                        <div className="visual-novel-nav-group">
                            <button
                                type="button"
                                className="visual-novel-nav-arrow"
                                onClick={handleSkipToFirst}
                                disabled={currentTurnIndex === 0}
                                title="Skip to first scene turn"
                            >
                                <span>⏮</span>
                            </button>
                            <button
                                type="button"
                                className="visual-novel-nav-arrow"
                                onClick={handleGoBack}
                                disabled={!canGoBack}
                                title="Previous scene turn"
                            >
                                <span>◀</span>
                            </button>
                        </div>
                        <div className="visual-novel-nav-group">
                            <button
                                type="button"
                                className="visual-novel-nav-arrow"
                                onClick={handleGoForward}
                                disabled={!canGoForward}
                                title={!canGoForward ? 'Already at latest scene' : 'Next scene turn'}
                            >
                                <span>▶</span>
                            </button>
                            <button
                                type="button"
                                className="visual-novel-nav-arrow"
                                onClick={handleSkipToLatest}
                                disabled={!canGoForward}
                                title={!canGoForward ? 'Already at latest scene' : 'Skip to latest scene'}
                            >
                                <span>⏭</span>
                            </button>
                        </div>
                    </div>
                )}

                {/* Dialogue layer conditional rendering */}
                {shouldShowDialogueBox && !isDialogueHidden && (
                    <div className="visual-novel-dialogue-layer" style={{ zIndex: 20 }}>
                        <div className="visual-novel-dialogue-box">
                            <div className="visual-novel-message-toolbar">
                                {isEditingInCurrentTurn ? (
                                    <>
                                        <button
                                            type="button"
                                            className="visual-novel-toolbar-btn visual-novel-toolbar-cancel"
                                            onClick={handleCancelEditing}
                                            title="Cancel Edit"
                                        >
                                            ✕
                                        </button>
                                        <button
                                            type="button"
                                            className="visual-novel-toolbar-btn visual-novel-toolbar-confirm"
                                            onClick={handleSaveEdit}
                                            title="Save Edit"
                                        >
                                            💾
                                        </button>
                                    </>
                                ) : isStemTurn ? (
                                    <>
                                        <button type="button" className="visual-novel-toolbar-btn" onClick={() => setIsDialogueHidden(true)} title="Hide dialogue box">▼</button>
                                        <button
                                            type="button"
                                            className="visual-novel-toolbar-btn"
                                            onClick={() => copyToClipboard(combinedTurnClipboardText)}
                                            title="Copy Turn Text"
                                        >
                                            📋
                                        </button>
                                        <button
                                            type="button"
                                            className="visual-novel-toolbar-btn"
                                            onClick={handlePlayTurnVoices}
                                            title="Narrate turn dialogues with character voices (TTS)"
                                        >
                                            🔊
                                        </button>
                                        <span className="toolbar-lock" style={{ fontSize: '0.75rem', opacity: 0.7 }}>🔒 Locked</span>
                                    </>
                                ) : (
                                    <>
                                        {isLoading && viewedTurnIndex === null && (
                                            <button
                                                type="button"
                                                className="visual-novel-toolbar-btn visual-novel-toolbar-danger"
                                                onClick={stopGeneration}
                                                title="Stop Generation"
                                            >
                                                ⏹
                                            </button>
                                        )}
                                        {currentTurn && endMessage && (
                                            <>
                                                <button type="button" className="visual-novel-toolbar-btn" onClick={() => setIsDialogueHidden(true)} title="Hide dialogue box">▼</button>
                                                <button
                                                    type="button"
                                                    className="visual-novel-toolbar-btn"
                                                    onClick={() => copyToClipboard(combinedTurnClipboardText)}
                                                    title="Copy Turn Text"
                                                >
                                                    📋
                                                </button>

                                                <button
                                                    type="button"
                                                    className="visual-novel-toolbar-btn"
                                                    onClick={handlePlayTurnVoices}
                                                    title="Narrate turn dialogues with character voices (TTS)"
                                                >
                                                    🔊
                                                </button>

                                                {hasAnySceneGenerationCapability() && (
                                                    <button
                                                        type="button"
                                                        className="visual-novel-toolbar-btn"
                                                        onClick={handleRegenerateSceneMedia}
                                                        disabled={isLoading || isGeneratingScene}
                                                        title="Synthesize / Regenerate Scene Media for this Turn"
                                                    >
                                                        🎬
                                                    </button>
                                                )}

                                                {endMessage.messageType !== 'narration' && (
                                                    <button
                                                        type="button"
                                                        className="visual-novel-toolbar-btn"
                                                        onClick={() => onResumeGeneration(endMessage.id)}
                                                        title="Continue Generation"
                                                    >
                                                        ▶
                                                    </button>
                                                )}

                                                <button
                                                    type="button"
                                                    className="visual-novel-toolbar-btn"
                                                    onClick={() => {
                                                        setFocusedMessageId(null);
                                                        onRegenerateFromMessage(
                                                            currentTurn.startMessageId,
                                                            interactionData?.protagonistIds || [],
                                                        );
                                                    }}
                                                    title="Regenerate Conversation Turn"
                                                >
                                                    ↻
                                                </button>

                                                <button
                                                    type="button"
                                                    className="visual-novel-toolbar-btn"
                                                    onClick={() => onStartEditing(endMessage.id, endMessage.textContent)}
                                                    disabled={isLoading}
                                                    title={isLoading ? 'Generation in progress...' : 'Edit Latest Message in Turn'}
                                                    style={isLoading ? { opacity: 0.3, cursor: 'not-allowed' } : undefined}
                                                >
                                                    ✎
                                                </button>

                                                <button
                                                    type="button"
                                                    className="visual-novel-toolbar-btn"
                                                    onClick={() => {
                                                        setFocusedMessageId(null);
                                                        branchChat(endMessage.id);
                                                    }}
                                                    title="Branch Timeline from Turn"
                                                >
                                                    🌿
                                                </button>
                                                <button
                                                    type="button"
                                                    className="visual-novel-toolbar-btn"
                                                    onClick={() => cloneChat(endMessage.id)}
                                                    title="Clone Chat up to Turn"
                                                >
                                                    ⑂
                                                </button>

                                                {canDelete && (
                                                    <button
                                                        type="button"
                                                        className="visual-novel-toolbar-btn visual-novel-toolbar-danger"
                                                        onClick={() => deleteMessage(endMessage.id)}
                                                        title="Delete Latest Message in Turn"
                                                    >
                                                        🗑
                                                    </button>
                                                )}

                                                {isMassDeletingTurn ? (
                                                    <>
                                                        <button
                                                            type="button"
                                                            className="visual-novel-toolbar-btn visual-novel-toolbar-confirm"
                                                            onClick={onMassDeleteConfirm}
                                                            title="Confirm Mass Delete"
                                                        >
                                                            ✓
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="visual-novel-toolbar-btn visual-novel-toolbar-cancel"
                                                            onClick={onCancelMassDelete}
                                                            title="Cancel Mass Delete"
                                                        >
                                                            ✕
                                                        </button>
                                                    </>
                                                ) : (
                                                    canDelete && (
                                                        <button
                                                            type="button"
                                                            className="visual-novel-toolbar-btn visual-novel-toolbar-warn"
                                                            onClick={() => onSetMassDelete(currentTurn.startMessageId)}
                                                            title="Mass Delete From This Turn"
                                                        >
                                                            🗑️↓
                                                        </button>
                                                    )
                                                )}
                                            </>
                                        )}
                                    </>
                                )}
                            </div>

                            <div className="visual-novel-dialogue-content">
                                <div className="visual-novel-dialogue-text">
                                    {isEditingInCurrentTurn ? (
                                        isRawEditing ? (
                                            <textarea
                                                ref={editTextAreaRef}
                                                value={rawDraft}
                                                onChange={handleRawChange}
                                                onBlur={handleExitRawEdit}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Escape') {
                                                        e.preventDefault();
                                                        handleExitRawEdit();
                                                    }
                                                }}
                                                onInput={(e) => {
                                                    const target = e.target as HTMLTextAreaElement;
                                                    target.style.height = 'auto';
                                                    target.style.height = `${target.scrollHeight}px`;
                                                }}
                                                className="visual-novel-edit-textarea"
                                                style={{ resize: 'none', overflowY: 'hidden' }}
                                            />
                                        ) : (
                                            <div
                                                className="visual-novel-edit-preview"
                                                onClick={handleEnterRawEdit}
                                                title="Click to edit raw text"
                                            >
                                                <MemoizedMessageText text={displayEditText} />
                                            </div>
                                        )
                                    ) : compiledTurnMessages.length > 0 ? (
                                        <div
                                            className="interactive-turn-messages-list"
                                            style={{
                                                display: 'flex',
                                                flexDirection: 'column',
                                                gap: '1em',
                                            }}
                                        >
                                            {compiledTurnMessages.map(({ message, compiledText }) => {
                                                if (!compiledText) return null;
                                                return (
                                                    <div
                                                        key={message.id}
                                                        className="interactive-turn-message-item"
                                                        style={{ margin: 0 }}
                                                        onDoubleClick={() => {
                                                            if (!isLoading && !isStemTurn) onStartEditing(message.id, message.textContent);
                                                        }}
                                                        title={isStemTurn ? undefined : "Double-click to edit this message"}
                                                    >
                                                        <MemoizedMessageText text={compiledText} />
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    ) : isLoading ? (
                                        <span className="thinking-indicator">
                                            <span className="thinking-text">Thinking</span>
                                            <span className="thinking-dots">
                                                <span>.</span>
                                                <span>.</span>
                                                <span>.</span>
                                            </span>
                                        </span>
                                    ) : (
                                        <span style={{ opacity: 0.5, fontStyle: 'italic' }}>
                                            Waiting for an interaction...
                                        </span>
                                    )}
                                </div>

                                {isEditingInCurrentTurn && (
                                    <div className="visual-novel-reformat-panel">
                                        {conversions.length === 0 ? (
                                            <div className="visual-novel-reformat-empty">
                                                No formatting detected. Click the text above to edit.
                                            </div>
                                        ) : (
                                            <>
                                                <button
                                                    type="button"
                                                    onMouseDown={e => {
                                                        if (isRawEditing) e.preventDefault();
                                                    }}
                                                    onClick={handleAutoReformat}
                                                    disabled={!canAutoReformat}
                                                    className="visual-novel-auto-reformat-button"
                                                    title={
                                                        isAutoReformatting
                                                            ? 'Scanning sentences...'
                                                            : canAutoReformat
                                                              ? isDecisionModelReady
                                                                  ? 'Scan and reformat per sentence with Decision Model'
                                                                  : 'Apply learned reformatting preferences to all text'
                                                              : 'No new learned reformatting changes available'
                                                    }
                                                    style={!canAutoReformat ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}
                                                >
                                                    {isAutoReformatting ? 'Reformatting...' : 'Auto-Reformat'}
                                                </button>
                                                <div className="visual-novel-reformat-grid">
                                                    {conversions.map(conversion => (
                                                        <div key={conversion.detected} className="visual-novel-reformat-row">
                                                            <span className="visual-novel-reformat-label">
                                                                {conversion.label}
                                                                <span className="visual-novel-reformat-count">
                                                                    ×{conversion.count}
                                                                </span>
                                                            </span>
                                                            <span className="visual-novel-reformat-arrow">→</span>
                                                            <select
                                                                className="visual-novel-reformat-select"
                                                                value={conversion.target}
                                                                onChange={e =>
                                                                    updateConversionTarget(
                                                                        conversion.detected,
                                                                        e.target.value as textType,
                                                                    )
                                                                }
                                                            >
                                                                {TARGET_OPTIONS.map(option => (
                                                                    <option key={option.value} value={option.value}>
                                                                        {option.label}
                                                                    </option>
                                                                ))}
                                                            </select>
                                                        </div>
                                                    ))}
                                                </div>
                                            </>
                                        )}
                                    </div>
                                )}
                            </div>

                            <div className="visual-novel-message-counter">
                                {turns.length > 0 ? `${currentTurnIndex + 1} / ${turns.length}` : '0 / 0'}
                            </div>
                        </div>
                    </div>
                )}

                <div ref={messageEndRef} style={{ height: '1px', position: 'absolute', bottom: 0 }} />
            </div>
        </>
    );
});

export default InteractiveView;