// src/frontend_src/components/views/VideoChatView.tsx

import React, { useMemo, useCallback } from 'react';
import type { ViewModeProps } from './types';
import type { TextMessage } from '../../types';
import { useVisualNovelSpriteStates } from '../../hooks/useVisualNovelSpriteStates';
import { getCurrentLocationId } from '../../utilities/locationLogic';
import {
    getCharacterTimelineKey,
    normalizeTimelineId,
    getMaxCharacterTimelineId,
    parseCharacterTimelineKey,
    getCharacterTimelineInstances,
    getMessageByIdFromInteractionData,
} from '../../utilities/timelineLogic';
import { timelineIdSeparator } from '../../dictionaries/stringList';
import { useRuntimeStore } from '../../hooks/useRuntimeStore';
import { useGenerationStore } from '../../hooks/useGenerationStore';
import { getSpriteDepthZIndex } from '../../styles/zIndexRegistry';

export const VideoChatView = React.memo(function VideoChatView(props: ViewModeProps) {
    const {
        locationBackgroundUrl,
        displayMessages,
        portraitUrlCache,
        messageEndRef,
        onAvatarClick,
        onNavigateToBranchSource,
        parentInteractionDataName,
    } = props;

    const interactionData = useRuntimeStore(s => s.interactionData);
    const rawLocalProtagonistId = useRuntimeStore(s => s.localProtagonist?.id ?? s.interactionData?.protagonistIds?.[0] ?? null);
    const isLoading = useGenerationStore(s => s.isLoading);
    const isNarrating = useGenerationStore(s => s.isNarrating);
    const streamingCharacter = useGenerationStore(s => s.streamingCharacter);
    const streamingMessageId = useGenerationStore(s => s.streamingMessageId);
    const streamingText = useGenerationStore(s => s.streamingText);

    const localProtagonistId = useMemo(() => {
        if (!rawLocalProtagonistId) return null;
        return parseCharacterTimelineKey(rawLocalProtagonistId).characterId;
    }, [rawLocalProtagonistId]);

    const protagonistMaxTimelineId = useMemo(() => {
        if (!interactionData || !localProtagonistId) return undefined;
        return getMaxCharacterTimelineId(interactionData, localProtagonistId);
    }, [interactionData, localProtagonistId]);

    const chatMessages = useMemo(() => {
        const all = displayMessages.filter((m): m is TextMessage => m.messageType === 'chat' || m.messageType === 'whisper');
        const seen = new Set<string>();
        return all.filter(m => {
            if (seen.has(m.id)) return false;
            seen.add(m.id);
            return true;
        });
    }, [displayMessages]);

    // Discover all active (character, timelineId) instances co-located on stage,
    // excluding only the local user's active protagonist instance.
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
        isInitialLoad,
        jumpingCharacterIds,
        shakingCharacterIds,
        fallingCharacterIds,
    } = useVisualNovelSpriteStates({
        chatMessages,
        visibleCharacterIds: spriteCharacterIds,
        protagonistId: localProtagonistId ?? undefined,
        viewedMessageIndex: null,
    });

    const latestMessageIdBySpriteKey = useMemo(() => {
        const map = new Map<string, string>();
        for (let i = chatMessages.length - 1; i >= 0; i--) {
            const msg = chatMessages[i];
            if (!msg.character?.id) continue;
            const key = getCharacterTimelineKey(msg.character.id, msg.timelineId);
            if (!map.has(key)) {
                map.set(key, msg.id);
            }
        }
        return map;
    }, [chatMessages]);

    const streamingSpriteKey = useMemo(() => {
        if (!isLoading || !streamingCharacter?.id) return null;
        if (streamingMessageId) {
            const inDisplay = chatMessages.find(m => m.id === streamingMessageId);
            if (inDisplay) {
                return getCharacterTimelineKey(streamingCharacter.id, inDisplay.timelineId);
            }
            if (interactionData) {
                const found = getMessageByIdFromInteractionData(interactionData, streamingMessageId);
                if (found) {
                    return getCharacterTimelineKey(streamingCharacter.id, found.message.timelineId);
                }
            }
        }
        for (let i = spriteInstances.length - 1; i >= 0; i--) {
            if (spriteInstances[i].character.id === streamingCharacter.id) {
                return spriteInstances[i].spriteKey;
            }
        }
        return streamingCharacter.id;
    }, [isLoading, streamingCharacter, streamingMessageId, chatMessages, interactionData, spriteInstances]);

    const activeAiSpeakerKey = useMemo(() => {
        if (streamingSpriteKey) {
            return streamingSpriteKey;
        }
        for (let i = chatMessages.length - 1; i >= 0; i--) {
            const msg = chatMessages[i];
            if (!msg.character?.id) continue;
            const isActiveProtag =
                msg.character.id === localProtagonistId &&
                normalizeTimelineId(msg.timelineId) === protagonistMaxTimelineId;
            if (!isActiveProtag) {
                return getCharacterTimelineKey(msg.character.id, msg.timelineId);
            }
        }
        return null;
    }, [streamingSpriteKey, chatMessages, localProtagonistId, protagonistMaxTimelineId]);

    const bgStyle: React.CSSProperties = useMemo(() => {
        if (locationBackgroundUrl) {
            return {
                backgroundImage: `linear-gradient(to bottom, rgba(10, 10, 20, 0.18) 0%, rgba(10, 10, 20, 0.55) 100%), url(${locationBackgroundUrl})`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
                backgroundRepeat: 'no-repeat',
            };
        }
        return { background: 'linear-gradient(to bottom, #1a1a2e, #16213e)' };
    }, [locationBackgroundUrl]);

    const hasParentBranch = !!interactionData?.parentInteractionDataId;

    const handleImageError = useCallback((e: React.SyntheticEvent<HTMLImageElement>) => {
        e.currentTarget.style.display = 'none';
    }, []);

    const isMultiCharacter = spriteInstances.length > 1;

    return (
        <div className="visual-novel-stage-container video-chat-stage-container" style={bgStyle}>
            <div className="visual-novel-sprites-layer">
                {spriteInstances.map((inst) => {
                    const { character, timelineId, spriteKey } = inst;
                    const isStreamingThisChar = Boolean(isLoading && streamingSpriteKey === spriteKey);
                    const latestMsgId = latestMessageIdBySpriteKey.get(spriteKey);
                    const portraitUrl = isStreamingThisChar
                        ? ((streamingMessageId ? portraitUrlCache.get(streamingMessageId) : undefined) ??
                            portraitUrlCache.get(spriteKey) ??
                            portraitUrlCache.get(`${character.id}`) ??
                            null)
                        : ((latestMsgId ? portraitUrlCache.get(latestMsgId) : undefined) ??
                            portraitUrlCache.get(spriteKey) ??
                            portraitUrlCache.get(`${character.id}`) ??
                            null);

                    if (!portraitUrl) return null;

                    const state = spriteStates.get(spriteKey);
                    if (!state) return null;

                    const isFocusCharacter = !isMultiCharacter || !activeAiSpeakerKey || activeAiSpeakerKey === spriteKey;
                    const isThinkingThisChar = isStreamingThisChar && !streamingText;
                    const isSpeakingThisChar = (isStreamingThisChar && Boolean(streamingText)) || (Boolean(isNarrating) && activeAiSpeakerKey === spriteKey);
                    const isJumping = jumpingCharacterIds.has(spriteKey);
                    const isShaking = shakingCharacterIds.has(spriteKey);
                    const isFalling = fallingCharacterIds.has(spriteKey);

                    const breatheClass = `visual-novel-breathe-${state.breathingPattern || 'calm'}`;
                    const classNames = [
                        'visual-novel-character-layer',
                        isInitialLoad ? 'visual-novel-no-transition' : '',
                        isThinkingThisChar ? 'video-chat-character-thinking' : '',
                        isSpeakingThisChar ? 'video-chat-character-speaking' : '',
                        isJumping ? 'visual-novel-jumping' : '',
                        isShaking ? 'visual-novel-shaking' : '',
                        isFalling ? 'visual-novel-falling' : '',
                    ].filter(Boolean).join(' ');

                    const targetOpacity = state.facingTargetId === null && !isFocusCharacter
                        ? 0.55
                        : (isFocusCharacter ? 1 : 0.72);

                    const normTimeline = normalizeTimelineId(timelineId);

                    return (
                        <div
                            key={spriteKey}
                            className={classNames}
                            onClick={(e) => {
                                e.stopPropagation();
                                onAvatarClick(e, latestMsgId || spriteKey, character, timelineId);
                            }}
                            style={{
                                cursor: 'pointer',
                                left: `${state.screenX}%`,
                                bottom: `${-state.verticalOffset}px`,
                                transform: `translateX(-50%) scale(${state.scale})`,
                                transformOrigin: 'bottom center',
                                zIndex: getSpriteDepthZIndex(state.depth),
                                opacity: isInitialLoad ? 0 : targetOpacity,
                                filter: isFocusCharacter ? 'none' : 'brightness(0.8)',
                                '--visual-novel-jump-scale': state.scale,
                            } as React.CSSProperties}
                        >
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

            <div ref={messageEndRef} style={{ height: '1px', position: 'absolute', bottom: 0 }} />
        </div>
    );
});

export default VideoChatView;