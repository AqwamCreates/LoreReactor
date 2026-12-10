// src/frontend_src/components/views/CinematicView.tsx

import React, { useEffect, useCallback, useRef, useMemo } from 'react';
import type { ViewModeProps } from './types';
import { MessageBubble } from '../MessageBubble';
import { StreamingIndicators } from '../StreamingIndicators';
import { ChatScrollButtons } from '../ChatScrollButtons';
import { resolveDelayedDisplayNameFromCache } from '../../utilities/immersionLogic';
import { getMessageById } from '../../utilities/messageLogic';
import {
    getCharacterTimelineKey,
    getMaxCharacterTimelineId,
    normalizeTimelineId,
} from '../../utilities/timelineLogic';
import { timelineIdSeparator } from '../../dictionaries/stringList';
import { useChatStore } from '../../hooks/useChatStore';
import { useGenerationStore } from '../../hooks/useGenerationStore';
import { useUIStore } from '../../hooks/useUIStore';

export const CinematicView = React.memo(function CinematicView(props: ViewModeProps) {
    const {
        displayMessages,
        portraitUrlCache, displayNameCache,
        streamingText,
        centerAvatar,
        chatHistoryRef, messageEndRef, editTextAreaRef,
        parentMessageId, parentInteractionDataName,
        focusedMessageId, setFocusedMessageId,
        onAvatarClick, onResumeGeneration,
        onRegenerateFromMessage, onRegenerateFromEdit, onSaveEdit, onPlayVoice,
        onMassDeleteConfirm,
        onTouchStart, onTouchEnd, onTouchMove,
        suppressNextClickRef, onNavigateToBranchSource,
        canDelete,
    } = props;

    const interactionData = useChatStore(s => s.interactionData);
    const localProtagonistId = useChatStore(s => s.localProtagonist?.id ?? s.interactionData?.protagonistIds?.[0] ?? null);
    const selectedCharacterId = useChatStore(s => s.selectedCharacterId);

    const isLoading = useGenerationStore(s => s.isLoading);
    const streamingMessageId = useGenerationStore(s => s.streamingMessageId);
    const streamingCharacter = useGenerationStore(s => s.streamingCharacter);

    const editingId = useUIStore(s => s.editingId);
    const editDraft = useUIStore(s => s.editDraft);
    const setEditDraft = useUIStore(s => s.setEditDraft);
    const setEditingState = useUIStore(s => s.setEditingState);

    const massDeleteId = useUIStore(s => s.massDeleteId);
    const setMassDeleteId = useUIStore(s => s.setMassDeleteId);
    const activeToolbarId = useUIStore(s => s.activeToolbarId);

    // Derived state
    const isMassActive = massDeleteId !== null;
    const massStartIndex = isMassActive && displayMessages ? displayMessages.findIndex(m => m.id === massDeleteId) : -1;

    const focusedMessage = useMemo(
        () => (focusedMessageId ? displayMessages.find(m => m.id === focusedMessageId) : undefined),
        [focusedMessageId, displayMessages],
    );

    const streamingMessage = useMemo(
        () => (streamingMessageId ? displayMessages.find(m => m.id === streamingMessageId) : undefined),
        [streamingMessageId, displayMessages],
    );

    const streamingPortraitUrl = useMemo(() => {
        if (!streamingCharacter) return null;
        const streamingTimelineId = streamingMessage?.timelineId ??
            (interactionData ? getMaxCharacterTimelineId(interactionData, streamingCharacter.id) : undefined);
        const timelineKey = getCharacterTimelineKey(streamingCharacter.id, streamingTimelineId);
        return (
            (streamingMessage ? portraitUrlCache.get(streamingMessage.id) : undefined) ??
            portraitUrlCache.get(timelineKey) ??
            portraitUrlCache.get(`${streamingCharacter.id}`) ??
            null
        );
    }, [streamingCharacter, streamingMessage, interactionData, portraitUrlCache]);

    const centerAvatarTimelineId = useMemo(() => {
        if (!centerAvatar) return undefined;
        if (focusedMessage && focusedMessage.character?.id === centerAvatar.id) {
            return normalizeTimelineId(focusedMessage.timelineId);
        }
        return interactionData ? getMaxCharacterTimelineId(interactionData, centerAvatar.id) : undefined;
    }, [centerAvatar, focusedMessage, interactionData]);

    const centerAvatarUrl = useMemo(() => {
        if (!centerAvatar) return null;
        if (focusedMessage && focusedMessage.character?.id === centerAvatar.id) {
            const focusedUrl =
                portraitUrlCache.get(focusedMessage.id) ??
                portraitUrlCache.get(getCharacterTimelineKey(centerAvatar.id, focusedMessage.timelineId));
            if (focusedUrl) return focusedUrl;
        }
        return (
            portraitUrlCache.get(getCharacterTimelineKey(centerAvatar.id, centerAvatarTimelineId)) ??
            portraitUrlCache.get(`${centerAvatar.id}`) ??
            null
        );
    }, [centerAvatar, focusedMessage, centerAvatarTimelineId, portraitUrlCache]);

    const lastMsg = displayMessages[displayMessages.length - 1];
    const isStreamingInList = isLoading && streamingMessageId !== null && lastMsg?.id === streamingMessageId;
    const isWaitingForFirstToken = isStreamingInList && !lastMsg?.textContent;

    const isScrollingRef = useRef(false);
    const scrollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const skipNextFocusScrollRef = useRef(false);

    useEffect(() => {
        if (editingId) {
            skipNextFocusScrollRef.current = true;
        }
    }, [editingId]);

    useEffect(() => {
        if (skipNextFocusScrollRef.current) {
            skipNextFocusScrollRef.current = false;
            return;
        }

        if (focusedMessageId && chatHistoryRef.current && !isScrollingRef.current) {
            const msgElement = chatHistoryRef.current.querySelector(`[data-message-id="${focusedMessageId}"]`);
            if (msgElement) {
                isScrollingRef.current = true;
                msgElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
                setTimeout(() => { isScrollingRef.current = false; }, 500);
            }
        }
    }, [focusedMessageId, chatHistoryRef]);

    const updateFocusedFromScroll = useCallback(() => {
        if (!chatHistoryRef.current || isScrollingRef.current) return;

        const container = chatHistoryRef.current;
        const containerRect = container.getBoundingClientRect();
        const elements = container.querySelectorAll('[data-message-id]');

        let bestId: string | null = null;
        let bestOverlap = Number.NEGATIVE_INFINITY;

        for (const el of elements) {
            const rect = el.getBoundingClientRect();
            const overlapTop = Math.max(rect.top, containerRect.top);
            const overlapBottom = Math.min(rect.bottom, containerRect.bottom);
            const overlap = overlapBottom - overlapTop;

            if (overlap > bestOverlap) {
                bestOverlap = overlap;
                bestId = el.getAttribute('data-message-id');
            }
        }

        if (bestId && bestOverlap > 0 && bestId !== focusedMessageId) {
            skipNextFocusScrollRef.current = true;
            setFocusedMessageId(bestId);
        }
    }, [chatHistoryRef, focusedMessageId, setFocusedMessageId]);

    useEffect(() => {
        const container = chatHistoryRef.current;
        if (!container) return;

        const handleScroll = () => {
            if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
            scrollTimeoutRef.current = setTimeout(updateFocusedFromScroll, 100);
        };

        container.addEventListener('scroll', handleScroll, { passive: true });
        return () => {
            container.removeEventListener('scroll', handleScroll);
            if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
        };
    }, [chatHistoryRef, updateFocusedFromScroll]);

    // Local wrappers for Zustand actions
    const onStartEditing = useCallback((id: string, text: string) => setEditingState(id, text), [setEditingState]);
    const onCancelEditing = useCallback((() => setEditingState(null, '')), [setEditingState]);
    const onSetMassDelete = useCallback((id: string) => setMassDeleteId(id), [setMassDeleteId]);
    const onCancelMassDelete = useCallback(() => setMassDeleteId(null), [setMassDeleteId]);

    // Precompute stem flags and branch boundary across both standard branches and past_time_travel branches
    const { stemFlags, branchSeparatorIndex } = useMemo(() => {
        if (!parentMessageId || !interactionData) {
            return { stemFlags: displayMessages.map(() => false), branchSeparatorIndex: -1 };
        }
        const bi = displayMessages.findIndex(m => m.id === parentMessageId);
        const flags = displayMessages.map((m, idx) => {
            const inCurrentSession = Boolean(getMessageById(interactionData, m.id));
            if (!inCurrentSession) return true;
            if (bi !== -1 && idx <= bi) return true;
            return false;
        });

        let lastStemIdx = -1;
        for (let i = flags.length - 1; i >= 0; i--) {
            if (flags[i]) {
                lastStemIdx = i;
                break;
            }
        }
        return { stemFlags: flags, branchSeparatorIndex: lastStemIdx };
    }, [displayMessages, parentMessageId, interactionData]);

    return (
        <>
            {centerAvatar && centerAvatarUrl && (
                <div
                    className="cinematic-stage active"
                    onClick={e => {
                        e.stopPropagation();
                        onAvatarClick(
                            e,
                            focusedMessage?.id || getCharacterTimelineKey(centerAvatar.id, centerAvatarTimelineId) || 'cinematic-bg',
                            centerAvatar,
                            centerAvatarTimelineId,
                        );
                    }}
                    title="Click character to interject action"
                >
                    <img
                        src={centerAvatarUrl}
                        alt={centerAvatar.name}
                        className="cinematic-avatar-img"
                        onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                    />
                </div>
            )}

            {interactionData && displayMessages.length > 3 && (
                <ChatScrollButtons
                    containerRef={chatHistoryRef}
                    messageCount={displayMessages.length}
                    useViewportBounds={true}
                />
            )}

            <div className="chat-history" ref={chatHistoryRef}>
                {isLoading && (!isStreamingInList || isWaitingForFirstToken) && (
                    <StreamingIndicators
                        streamingText={streamingText}
                        viewMode="cinematic"
                        selectedCharacterId={selectedCharacterId ?? undefined}
                        streamingPortraitUrl={streamingPortraitUrl}
                        messagesLength={displayMessages.length}
                        onAvatarClick={onAvatarClick}
                    />
                )}

                {displayMessages.map((message, renderIndex) => {
                    if (!message.character) return null;
                    const index = renderIndex;
                    const normTimeline = normalizeTimelineId(message.timelineId);
                    const dn = displayNameCache
                        ? resolveDelayedDisplayNameFromCache(displayNameCache, index, message.character.id, message.timelineId)
                        : (normTimeline !== undefined
                            ? `${message.character.name} (${timelineIdSeparator}${normTimeline})`
                            : message.character.name);

                    const stem = stemFlags[index] ?? false;
                    const beforeBranch = Boolean(parentMessageId && index === branchSeparatorIndex);

                    const timelineKey = getCharacterTimelineKey(message.character.id, message.timelineId);
                    const messagePortraitUrl = portraitUrlCache.get(message.id)
                        ?? portraitUrlCache.get(timelineKey)
                        ?? portraitUrlCache.get(`${message.character.id}`)
                        ?? null;

                    // While waiting for first token, don't render the empty message stub (the indicator shows above)
                    if (isStreamingInList && message.id === streamingMessageId && !message.textContent) {
                        return null;
                    }

                    return (
                        <MessageBubble
                            key={message.id}
                            message={message}
                            index={index}
                            viewMode="cinematic"
                            protagonistIds={interactionData?.protagonistIds || []}
                            localProtagonistId={localProtagonistId}
                            editingId={editingId}
                            editDraft={editDraft}
                            massDeleteId={massDeleteId}
                            isMassActive={isMassActive}
                            massStartIndex={massStartIndex}
                            activeToolbarId={activeToolbarId}
                            portraitUrl={messagePortraitUrl}
                            displayName={dn}
                            isStem={stem}
                            beforeBranch={beforeBranch}
                            parentInteractionDataName={parentInteractionDataName}
                            onAvatarClick={onAvatarClick}
                            onStartEditing={onStartEditing}
                            onCancelEditing={onCancelEditing}
                            onSaveEdit={onSaveEdit}
                            onRegenerateFromEdit={onRegenerateFromEdit}
                            onResumeGeneration={onResumeGeneration}
                            onRegenerateFromMessage={onRegenerateFromMessage}
                            onPlayVoice={onPlayVoice}
                            onSetMassDelete={onSetMassDelete}
                            onMassDeleteConfirm={onMassDeleteConfirm}
                            onCancelMassDelete={onCancelMassDelete}
                            onTouchStart={onTouchStart}
                            onTouchEnd={onTouchEnd}
                            onTouchMove={onTouchMove}
                            suppressNextClickRef={suppressNextClickRef}
                            editTextAreaRef={editTextAreaRef}
                            setEditDraft={setEditDraft}
                            onNavigateToBranchSource={onNavigateToBranchSource}
                            canDelete={canDelete}
                        />
                    );
                })}

                {displayMessages.length === 0 && !isLoading && (
                    <div style={{ textAlign: 'center', opacity: 0.5, marginTop: '50px' }}>
                        <p>Add characters to the chat and start chatting in LoreReactor!</p>
                    </div>
                )}
                <div ref={messageEndRef} style={{ height: '1px' }} />
            </div>
        </>
    );
});