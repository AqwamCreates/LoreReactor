// src/frontend_src/components/views/VisualNovelView.tsx

import React, { useMemo, useState, useCallback, useRef, useEffect } from 'react';
import type { ViewModeProps } from './types';
import type { Character, HistoryMessage, textType, TextMessage, NarrationMessage } from '../../types';
import { MemoizedMessageText } from '../MemoizedMessageText';
import { useVisualNovelSpriteStates } from '../../hooks/useVisualNovelSpriteStates';
import { resolveDelayedDisplayNameFromCache } from '../../utilities/immersionLogic';
import { getCharacterTimelineInstances, getMessageById } from '../../utilities/messageLogic';
import { getCurrentLocationId } from '../../utilities/locationLogic';
import {
    getCharacterTimelineKey,
    normalizeTimelineId,
    getMaxCharacterTimelineId,
    parseCharacterTimelineKey,
} from '../../utilities/timelineLogic';
import { timelineIdSeparator } from '../../dictionaries/stringList';
import { useChatStore } from '../../hooks/useChatStore';
import { useGenerationStore } from '../../hooks/useGenerationStore';
import { useUIStore } from '../../hooks/useUIStore';
import { useCompiledMessageText } from '../../hooks/useMessageDisplay';
import { getDecisionModelEngine } from '../../services/DecisionModelEngine';
import { getSpriteDepthZIndex } from '../../styles/zIndexRegistry';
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

export const VisualNovelView = React.memo(function VisualNovelView(props: ViewModeProps) {
    const {
        locationBackgroundUrl,
        displayMessages,
        portraitUrlCache,
        centerAvatar,
        centerAvatarTimelineId,
        displayNameCache,
        messageEndRef,
        editTextAreaRef,
        onStopGeneration,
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
    const rawLocalProtagonistId = useChatStore(s => s.localProtagonist?.id ?? s.interactionData?.protagonistIds?.[0] ?? null);
    const selectedDecisionModel = useChatStore(s => (s as any).selectedDecisionModel ?? null);
    const runningDecisionModels = useChatStore(s => (s as any).runningDecisionModels ?? {});
    const isLoading = useGenerationStore(s => s.isLoading);
    const isTurnActive = useGenerationStore(s => s.isTurnActive);
    const isBusy = isLoading || isTurnActive;
    const streamingCharacter = useGenerationStore(s => s.streamingCharacter);
    const streamingMessageId = useGenerationStore(s => s.streamingMessageId);
    const editingId = useUIStore(s => s.editingId);
    const editDraft = useUIStore(s => s.editDraft);
    const setEditDraft = useUIStore(s => s.setEditDraft);
    const setEditingState = useUIStore(s => s.setEditingState);
    const massDeleteId = useUIStore(s => s.massDeleteId);
    const setMassDeleteId = useUIStore(s => s.setMassDeleteId);
    const isDialogueHidden = useUIStore(s => s.isBottomUiHidden);
    const setIsDialogueHidden = useUIStore(s => s.setIsBottomUiHidden);
    const copyToClipboard = useChatStore(s => s.copyToClipboard);
    const deleteMessage = useChatStore(s => s.deleteMessage);
    const branchChat = useChatStore(s => s.branchChat);
    const cloneChat = useChatStore(s => s.cloneChat);

    const localProtagonistId = useMemo(() => {
        if (!rawLocalProtagonistId) return null;
        return parseCharacterTimelineKey(rawLocalProtagonistId).characterId;
    }, [rawLocalProtagonistId]);

    const protagonistMaxTimelineId = useMemo(() => {
        if (!interactionData || !localProtagonistId) return undefined;
        return getMaxCharacterTimelineId(interactionData, localProtagonistId);
    }, [interactionData, localProtagonistId]);

    const isMassActive = massDeleteId !== null;

    const onStartEditing = useCallback((id: string, text: string) => setEditingState(id, text), [setEditingState]);
    const onCancelEditing = useCallback(() => setEditingState(null, ''), [setEditingState]);
    const onSetMassDelete = useCallback((id: string) => setMassDeleteId(id), [setMassDeleteId]);
    const onCancelMassDelete = useCallback(() => setMassDeleteId(null), [setMassDeleteId]);

    const onCopyText = copyToClipboard;
    const onBranch = branchChat;
    const onClone = cloneChat;
    const onDelete = deleteMessage;

    const [rawDraft, setRawDraft] = useState('');
    const [conversions, setConversions] = useState<CategoryConversion[]>([]);
    const [isRawEditing, setIsRawEditing] = useState(false);
    const [isAutoReformatting, setIsAutoReformatting] = useState(false);
    const prevIsEditingRef = useRef(false);
    const reformatAbortRef = useRef<AbortController | null>(null);

    const chatMessages = useMemo(() => {
        const all = displayMessages.filter((m): m is TextMessage => m.messageType === 'chat' || m.messageType === 'whisper');
        const seen = new Set<string>();
        return all.filter(m => {
            if (seen.has(m.id)) return false;
            seen.add(m.id);
            return true;
        });
    }, [displayMessages]);

    const viewIndex = useMemo(() => {
        if (!focusedMessageId) return null;
        const idx = chatMessages.findIndex(m => m.id === focusedMessageId);
        return idx !== -1 ? idx : null;
    }, [focusedMessageId, chatMessages]);

    const prevChatLengthRef = useRef(chatMessages.length);
    useEffect(() => {
        if (chatMessages.length > prevChatLengthRef.current && focusedMessageId) {
            setFocusedMessageId(null);
        }
        prevChatLengthRef.current = chatMessages.length;
    }, [chatMessages.length, focusedMessageId, setFocusedMessageId]);

    const lastMsg = displayMessages[displayMessages.length - 1];
    const displayedMessage = useMemo(() => {
        if (viewIndex !== null && viewIndex >= 0 && viewIndex < chatMessages.length) {
            return chatMessages[viewIndex];
        }
        return lastMsg;
    }, [viewIndex, chatMessages, lastMsg]);

    const isNarration = displayedMessage?.messageType === 'narration';
    const compiledText = useCompiledMessageText(isNarration ? null : (displayedMessage as TextMessage | undefined));
    const displayedText = isNarration && displayedMessage ? (displayedMessage as NarrationMessage).text : compiledText;

    const visibleCharacters = useMemo(() => {
        return interactionData?.participants || [];
    }, [interactionData]);

    const isAmbientSpeaker = displayedMessage?.messageType === 'narration' || (isLoading && !streamingCharacter && viewIndex === null);

    const activeSpeaker = useMemo(() => {
        if (isAmbientSpeaker) return null;
        if (viewIndex !== null && displayedMessage) return displayedMessage.character;
        if (displayedMessage?.character) return displayedMessage.character;
        if (isLoading && streamingCharacter) return streamingCharacter;
        if (centerAvatar) return centerAvatar;
        return visibleCharacters.find((c: Character) => c.id !== localProtagonistId)
            || visibleCharacters[0]
            || null;
    }, [viewIndex, displayedMessage, isLoading, streamingCharacter, centerAvatar, visibleCharacters, localProtagonistId, isAmbientSpeaker]);

    const activeSpeakerTimelineId = useMemo(() => {
        if (isAmbientSpeaker) return undefined;
        if (displayedMessage) return normalizeTimelineId(displayedMessage.timelineId);
        if (isLoading && streamingMessageId) {
            const inDisplay = chatMessages.find(m => m.id === streamingMessageId);
            if (inDisplay) return normalizeTimelineId(inDisplay.timelineId);
            if (interactionData) {
                const found = getMessageById(interactionData, streamingMessageId);
                if (found) return normalizeTimelineId(found.message.timelineId);
            }
        }
        if (centerAvatar && activeSpeaker?.id === centerAvatar.id && centerAvatarTimelineId !== undefined) {
            return normalizeTimelineId(centerAvatarTimelineId);
        }
        if (activeSpeaker && interactionData) {
            return getMaxCharacterTimelineId(interactionData, activeSpeaker.id);
        }
        return undefined;
    }, [
        isAmbientSpeaker,
        displayedMessage,
        isLoading,
        streamingMessageId,
        chatMessages,
        interactionData,
        centerAvatar,
        centerAvatarTimelineId,
        activeSpeaker,
    ]);

    const activeSpeakerDisplayName = useMemo(() => {
        if (isAmbientSpeaker) return 'System';
        if (!activeSpeaker) return 'System';
        const msgIdx = displayedMessage ? chatMessages.findIndex(m => m.id === displayedMessage.id) : chatMessages.length - 1;
        return resolveDelayedDisplayNameFromCache(displayNameCache, msgIdx, activeSpeaker.id, activeSpeakerTimelineId);
    }, [displayNameCache, displayedMessage, chatMessages, activeSpeaker, activeSpeakerTimelineId, isAmbientSpeaker]);

    const isEditingLastSpeaker = editingId !== null && displayedMessage?.id === editingId;
    const isStemDisplayed = Boolean(displayedMessage && interactionData && !getMessageById(interactionData, displayedMessage.id));
    const hasParentBranch = !!interactionData?.parentInteractionDataId;
    const canGoBack = chatMessages.length > 1 && (viewIndex === null ? true : viewIndex > 0);
    const canGoForward = viewIndex !== null && viewIndex < chatMessages.length - 1;
    const currentIndex = viewIndex !== null ? viewIndex : chatMessages.length - 1;

    const handleGoBack = useCallback(() => {
        if (viewIndex === null) {
            if (chatMessages.length >= 2) {
                setFocusedMessageId(chatMessages[chatMessages.length - 2].id);
            }
        } else if (viewIndex > 0) {
            setFocusedMessageId(chatMessages[viewIndex - 1].id);
        }
    }, [viewIndex, chatMessages, setFocusedMessageId]);

    const handleGoForward = useCallback(() => {
        if (viewIndex !== null) {
            if (viewIndex < chatMessages.length - 2) {
                setFocusedMessageId(chatMessages[viewIndex + 1].id);
            } else {
                setFocusedMessageId(null);
            }
        }
    }, [viewIndex, chatMessages, setFocusedMessageId]);

    const handleSkipToFirst = useCallback(() => {
        if (chatMessages.length > 0) {
            setFocusedMessageId(chatMessages[0].id);
        }
    }, [chatMessages, setFocusedMessageId]);

    const handleSkipToLatest = useCallback(() => {
        setFocusedMessageId(null);
    }, [setFocusedMessageId]);

    const spriteInstances = useMemo(() => {
        if (!interactionData) return [];
        const allInstances = getCharacterTimelineInstances(interactionData);
        const hasLocations = Boolean(interactionData.locations && interactionData.locations.length > 0);
        const localProtagChar = localProtagonistId
            ? interactionData.participants.find(p => p.id === localProtagonistId)
            : undefined;
        const protagLocId = hasLocations && localProtagChar
            ? getCurrentLocationId(interactionData, localProtagChar, protagonistMaxTimelineId)
            : undefined;

        return allInstances
            .filter(inst => {
                if (inst.isProtagonistInstance && inst.character.id === localProtagonistId) {
                    return false;
                }
                if (hasLocations && protagLocId !== undefined) {
                    const instLocId = getCurrentLocationId(interactionData, inst.character, inst.timelineId);
                    if (instLocId !== undefined && instLocId !== protagLocId) {
                        return false;
                    }
                }
                return true;
            })
            .map(inst => ({
                ...inst,
                spriteKey: getCharacterTimelineKey(inst.character.id, inst.timelineId),
            }));
    }, [interactionData, localProtagonistId, protagonistMaxTimelineId]);

    const spriteCharacterIds = useMemo(
        () => spriteInstances.map(inst => inst.spriteKey),
        [spriteInstances],
    );

    const {
        spriteStates,
        rollbackToMessage,
        isInitialLoad,
        jumpingCharacterIds,
        shakingCharacterIds,
        fallingCharacterIds,
    } = useVisualNovelSpriteStates({
        chatMessages,
        visibleCharacterIds: spriteCharacterIds,
        protagonistId: localProtagonistId ?? undefined,
        viewedMessageIndex: viewIndex,
    });

    const latestMessageIdBySpriteKey = useMemo(() => {
        const map = new Map<string, string>();
        const upperBound = viewIndex !== null
            ? Math.min(viewIndex, chatMessages.length - 1)
            : chatMessages.length - 1;
        for (let i = upperBound; i >= 0; i--) {
            const msg = chatMessages[i];
            if (!msg.character?.id) continue;
            const key = getCharacterTimelineKey(msg.character.id, msg.timelineId);
            if (!map.has(key)) {
                map.set(key, msg.id);
            }
        }
        return map;
    }, [chatMessages, viewIndex]);

    const handleRegenerateFromMessageWithRollback = useCallback((id: string, protagonistIds: string[]) => {
        const msgIndex = chatMessages.findIndex(m => m.id === id);
        if (msgIndex !== -1) rollbackToMessage(msgIndex);
        setFocusedMessageId(null);
        onRegenerateFromMessage(id, protagonistIds);
    }, [chatMessages, rollbackToMessage, onRegenerateFromMessage, setFocusedMessageId]);

    const handleBranchWithRollback = useCallback((id: string) => {
        const msgIndex = chatMessages.findIndex(m => m.id === id);
        if (msgIndex !== -1) rollbackToMessage(msgIndex);
        setFocusedMessageId(null);
        onBranch(id);
    }, [chatMessages, rollbackToMessage, onBranch, setFocusedMessageId]);

    useEffect(() => {
        const justStarted = isEditingLastSpeaker && !prevIsEditingRef.current;
        prevIsEditingRef.current = isEditingLastSpeaker;
        if (justStarted) {
            setRawDraft(editDraft);
            const segments = detectFormatSegments(editDraft);
            setConversions(buildCategoryConversions(segments));
            setIsRawEditing(false);
        } else if (!isEditingLastSpeaker) {
            reformatAbortRef.current?.abort();
            reformatAbortRef.current = null;
            setIsAutoReformatting(false);
            setRawDraft('');
            setConversions([]);
            setIsRawEditing(false);
        }
    }, [isEditingLastSpeaker, editDraft]);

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
        if (isEditingLastSpeaker && !isRawEditing) {
            const converted = applyConversions(rawDraft, conversionMap);
            if (converted !== editDraft) {
                setEditDraft(converted);
            }
        }
    }, [rawDraft, conversionMap, isEditingLastSpeaker, isRawEditing, editDraft, setEditDraft]);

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
        if (isRawEditing) {
            setIsRawEditing(false);
        }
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
            if (ctrl.signal.aborted || useUIStore.getState().editingId !== displayedMessage?.id) return;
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
    }, [rawDraft, isAutoReformatting, isRawEditing, displayedMessage?.id, setEditDraft]);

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
        if (displayedMessage) {
            learnFromManualEdits(displayedMessage.text, editDraft);
        }
        onSaveEdit();
    }, [displayedMessage, editDraft, onSaveEdit]);

    const bgStyle: React.CSSProperties = useMemo(() => {
        if (locationBackgroundUrl) {
            return {
                backgroundImage: `linear-gradient(to bottom, rgba(10, 10, 20, 0.25) 0%, rgba(10, 10, 20, 0.65) 100%), url(${locationBackgroundUrl})`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
                backgroundRepeat: 'no-repeat',
            };
        }
        return { background: 'linear-gradient(to bottom, #1a1a2e, #16213e)' };
    }, [locationBackgroundUrl]);

    const isMassDeletingThis = isMassActive && massDeleteId === displayedMessage?.id;

    const handleImageError = useCallback((e: React.SyntheticEvent<HTMLImageElement>) => {
        e.currentTarget.style.display = 'none';
    }, []);

    const displayText = useMemo(() => {
        if (isEditingLastSpeaker) return null;
        return displayedText || null;
    }, [isEditingLastSpeaker, displayedText]);

    const hasMessages = useMemo(() => {
        if (!interactionData?.interactionHistories) return false;
        return Object.values(interactionData.interactionHistories as Record<string, HistoryMessage[]>).some(arr => arr && arr.length > 0);
    }, [interactionData]);

    if (hasMessages && chatMessages.length === 0 && !displayedMessage) {
        return <div className="visual-novel-stage-container" style={bgStyle} />;
    }

    const activeSpeakerKey = activeSpeaker
        ? getCharacterTimelineKey(activeSpeaker.id, activeSpeakerTimelineId)
        : null;

    return (
        <div className="visual-novel-stage-container" style={bgStyle}>
            <div className="visual-novel-sprites-layer">
                {spriteInstances.map((inst) => {
                    const { character, timelineId, spriteKey } = inst;
                    const latestMsgId = latestMessageIdBySpriteKey.get(spriteKey);
                    const portraitUrl =
                        (latestMsgId ? portraitUrlCache.get(latestMsgId) : undefined) ??
                        portraitUrlCache.get(spriteKey) ??
                        portraitUrlCache.get(`${character.id}`) ??
                        null;
                    if (!portraitUrl) return null;
                    const state = spriteStates.get(spriteKey);
                    if (!state) return null;

                    const isSpeaking = activeSpeakerKey
                        ? activeSpeakerKey === spriteKey
                        : activeSpeaker?.id === character.id;
                    const isJumping = jumpingCharacterIds.has(spriteKey);
                    const isShaking = shakingCharacterIds.has(spriteKey);
                    const isFalling = fallingCharacterIds.has(spriteKey);
                    const breatheClass = `visual-novel-breathe-${state.breathingPattern || 'calm'}`;
                    const classNames = [
                        'visual-novel-character-layer',
                        isInitialLoad ? 'visual-novel-no-transition' : '',
                        isJumping ? 'visual-novel-jumping' : '',
                        isShaking ? 'visual-novel-shaking' : '',
                        isFalling ? 'visual-novel-falling' : '',
                    ].filter(Boolean).join(' ');

                    const targetOpacity = state.facingTargetId === null && !isSpeaking
                        ? 0.5
                        : (isSpeaking ? 1 : 0.7);
                    const normTimeline = normalizeTimelineId(timelineId);

                    return (
                        <div key={spriteKey} className={classNames} style={{
                            left: `${state.screenX}%`,
                            bottom: `${-state.verticalOffset}px`,
                            transform: `translateX(-50%) scale(${state.scale})`,
                            transformOrigin: 'bottom center',
                            zIndex: getSpriteDepthZIndex(state.depth),
                            opacity: isInitialLoad ? 0 : targetOpacity,
                            filter: isSpeaking ? 'none' : 'brightness(0.8)',
                        }}>
                            <img
                                src={portraitUrl}
                                alt={normTimeline !== undefined ? `${character.name} (${timelineIdSeparator}${normTimeline})` : character.name}
                                className={`visual-novel-sprite ${breatheClass}`}
                                onLoad={(e) => {
                                    if (!isInitialLoad && e.currentTarget.parentElement) {
                                        e.currentTarget.parentElement.style.opacity = String(targetOpacity);
                                    }
                                }}
                                onError={handleImageError}
                            />
                        </div>
                    );
                })}
            </div>

            {hasParentBranch && onNavigateToBranchSource && (
                <div className="visual-novel-branch-indicator">
                    <button type="button" className="visual-novel-branch-button" onClick={onNavigateToBranchSource}>
                        🌿 Timeline branches from {parentInteractionDataName || 'Source'}
                    </button>
                </div>
            )}

            {chatMessages.length > 1 && (
                <div className="visual-novel-nav-arrows">
                    <div className="visual-novel-nav-group">
                        <button
                            type="button"
                            className="visual-novel-nav-arrow"
                            onClick={handleSkipToFirst}
                            disabled={currentIndex === 0}
                            title="Skip to first message"
                        >
                            <span>⏮</span>
                        </button>
                        <button
                            type="button"
                            className="visual-novel-nav-arrow"
                            onClick={handleGoBack}
                            disabled={!canGoBack}
                            title="Previous message"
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
                            title={!canGoForward ? 'Already at latest' : 'Next message'}
                        >
                            <span>▶</span>
                        </button>
                        <button
                            type="button"
                            className="visual-novel-nav-arrow"
                            onClick={handleSkipToLatest}
                            disabled={!canGoForward}
                            title={!canGoForward ? 'Already at latest' : 'Skip to latest message'}
                        >
                            <span>⏭</span>
                        </button>
                    </div>
                </div>
            )}

            {!isDialogueHidden && (
                <div className="visual-novel-dialogue-layer">
                    <div className={`visual-novel-dialogue-box ${isAmbientSpeaker ? 'visual-novel-dialogue-box-ambient' : ''}`}>
                        <div className="visual-novel-name-plate">
                            {isAmbientSpeaker ? '✦ Narration' : activeSpeakerDisplayName}
                        </div>
                        <div className="visual-novel-message-toolbar">
                            {isEditingLastSpeaker ? (
                                <>
                                    <button type="button" className="visual-novel-toolbar-btn visual-novel-toolbar-cancel" onClick={handleCancelEditing} title="Cancel Edit">✕</button>
                                    <button type="button" className="visual-novel-toolbar-btn visual-novel-toolbar-confirm" onClick={handleSaveEdit} title="Save Edit">💾</button>
                                </>
                            ) : isStemDisplayed ? (
                                <>
                                    <button type="button" className="visual-novel-toolbar-btn" onClick={() => setIsDialogueHidden(true)} title="Hide dialogue box & bottom UI">▼</button>
                                    <button type="button" className="visual-novel-toolbar-btn" onClick={() => onCopyText(displayedText || '')} title="Copy Text">📋</button>
                                    {onPlayVoice && !isAmbientSpeaker && displayedMessage && (
                                        <button type="button" className="visual-novel-toolbar-btn" onClick={() => onPlayVoice(displayedMessage.text, displayedMessage.character as Character)} title="Narrate with character voice">🔊</button>
                                    )}
                                    <span className="toolbar-lock" style={{ fontSize: '0.75rem', opacity: 0.7 }}>🔒 Locked</span>
                                </>
                            ) : (
                                <>
                                    {isBusy && !isAmbientSpeaker && viewIndex === null && (
                                        <button type="button" className="visual-novel-toolbar-btn visual-novel-toolbar-danger" onClick={onStopGeneration} title="Stop Generation">⏹</button>
                                    )}
                                    {displayedMessage && (
                                        <>
                                            <button type="button" className="visual-novel-toolbar-btn" onClick={() => setIsDialogueHidden(true)} title="Hide dialogue box & bottom UI">▼</button>
                                            <button type="button" className="visual-novel-toolbar-btn" onClick={() => onCopyText(displayedText || '')} title="Copy Text">📋</button>

                                            {onPlayVoice && !isAmbientSpeaker && (
                                                <button type="button" className="visual-novel-toolbar-btn" onClick={() => onPlayVoice(displayedMessage.text, displayedMessage.character as Character)} title="Narrate with character voice">🔊</button>
                                            )}

                                            {!isAmbientSpeaker && (
                                                <button
                                                    type="button"
                                                    className="visual-novel-toolbar-btn"
                                                    onClick={() => onResumeGeneration(displayedMessage.id)}
                                                    disabled={isBusy}
                                                    style={isBusy ? { opacity: 0.3, cursor: 'not-allowed' } : undefined}
                                                    title="Continue Generation"
                                                >
                                                    ▶
                                                </button>
                                            )}

                                            {!isAmbientSpeaker && (
                                                <button
                                                    type="button"
                                                    className="visual-novel-toolbar-btn"
                                                    onClick={() => handleRegenerateFromMessageWithRollback(displayedMessage.id, interactionData?.protagonistIds || [])}
                                                    disabled={isBusy}
                                                    style={isBusy ? { opacity: 0.3, cursor: 'not-allowed' } : undefined}
                                                    title="Regenerate"
                                                >
                                                    ↻
                                                </button>
                                            )}

                                            <button
                                                type="button"
                                                className="visual-novel-toolbar-btn"
                                                onClick={() => onStartEditing(displayedMessage.id, displayedMessage.text)}
                                                disabled={isBusy}
                                                title={isBusy ? 'Generation in progress...' : 'Edit Message'}
                                                style={isBusy ? { opacity: 0.3, cursor: 'not-allowed' } : undefined}
                                            >
                                                ✎
                                            </button>

                                            <button
                                                type="button"
                                                className="visual-novel-toolbar-btn"
                                                onClick={() => handleBranchWithRollback(displayedMessage.id)}
                                                disabled={isBusy}
                                                style={isBusy ? { opacity: 0.3, cursor: 'not-allowed' } : undefined}
                                                title="Branch Timeline"
                                            >
                                                🌿
                                            </button>
                                            <button
                                                type="button"
                                                className="visual-novel-toolbar-btn"
                                                onClick={() => onClone(displayedMessage.id)}
                                                disabled={isBusy}
                                                style={isBusy ? { opacity: 0.3, cursor: 'not-allowed' } : undefined}
                                                title="Clone Chat"
                                            >
                                                ⑂
                                            </button>

                                            {canDelete && (
                                                <button type="button" className="visual-novel-toolbar-btn visual-novel-toolbar-danger" onClick={() => onDelete(displayedMessage.id)} title="Delete Message">🗑</button>
                                            )}

                                            {isMassDeletingThis ? (
                                                <>
                                                    <button type="button" className="visual-novel-toolbar-btn visual-novel-toolbar-confirm" onClick={onMassDeleteConfirm} title="Confirm Mass Delete">✓</button>
                                                    <button type="button" className="visual-novel-toolbar-btn visual-novel-toolbar-cancel" onClick={onCancelMassDelete} title="Cancel Mass Delete">✕</button>
                                                </>
                                            ) : (
                                                canDelete && (
                                                    <button type="button" className="visual-novel-toolbar-btn visual-novel-toolbar-warn" onClick={() => onSetMassDelete(displayedMessage.id)} title="Mass Delete From Here">🗑️↓</button>
                                                )
                                            )}
                                        </>
                                    )}
                                </>
                            )}
                        </div>

                        <div className="visual-novel-dialogue-content">
                            <div className="visual-novel-dialogue-text">
                                {isEditingLastSpeaker ? (
                                    isRawEditing ? (
                                        <textarea
                                            ref={editTextAreaRef}
                                            value={rawDraft}
                                            onChange={handleRawChange}
                                            onBlur={handleExitRawEdit}
                                            onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); handleExitRawEdit(); } }}
                                            onInput={(e) => {
                                                const target = e.target as HTMLTextAreaElement;
                                                target.style.height = 'auto';
                                                target.style.height = `${target.scrollHeight}px`;
                                            }}
                                            className="visual-novel-edit-textarea"
                                            style={{ resize: 'none', overflowY: 'hidden' }}
                                        />
                                    ) : (
                                        <div className="visual-novel-edit-preview" onClick={handleEnterRawEdit} title="Click to edit raw text">
                                            <MemoizedMessageText text={displayEditText} />
                                        </div>
                                    )
                                ) : displayText ? (
                                    <MemoizedMessageText text={displayText} />
                                ) : isLoading ? (
                                    <span className="thinking-indicator">
                                        <span className="thinking-text">Thinking</span>
                                        <span className="thinking-dots"><span>.</span><span>.</span><span>.</span></span>
                                    </span>
                                ) : (
                                    <span style={{ opacity: 0.5, fontStyle: 'italic' }}>Waiting for an interaction...</span>
                                )}
                            </div>

                            {isEditingLastSpeaker && (
                                <div className="visual-novel-reformat-panel">
                                    {conversions.length === 0 ? (
                                        <div className="visual-novel-reformat-empty">No formatting detected. Click the text above to edit.</div>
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
                                                title={isAutoReformatting
                                                    ? "Scanning sentences..."
                                                    : canAutoReformat
                                                        ? (isDecisionModelReady ? "Scan and reformat per sentence with Decision Model" : "Apply learned reformatting preferences to all text")
                                                        : "No new learned reformatting changes available"}
                                                style={!canAutoReformat ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}
                                            >
                                                {isAutoReformatting ? 'Reformatting...' : 'Auto-Reformat'}
                                            </button>

                                            <div className="visual-novel-reformat-grid">
                                                {conversions.map(conversion => (
                                                    <div key={conversion.detected} className="visual-novel-reformat-row">
                                                        <span className="visual-novel-reformat-label">
                                                            {conversion.label}<span className="visual-novel-reformat-count">×{conversion.count}</span>
                                                        </span>
                                                        <span className="visual-novel-reformat-arrow">→</span>
                                                        <select className="visual-novel-reformat-select" value={conversion.target}
                                                            onChange={e => updateConversionTarget(conversion.detected, e.target.value as textType)}>
                                                            {TARGET_OPTIONS.map(option => (
                                                                <option key={option.value} value={option.value}>{option.label}</option>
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
                            {currentIndex + 1} / {chatMessages.length}
                        </div>
                    </div>
                </div>
            )}

            <div ref={messageEndRef} style={{ height: '1px', position: 'absolute', bottom: 0 }} />
        </div>
    );
});

export default VisualNovelView;