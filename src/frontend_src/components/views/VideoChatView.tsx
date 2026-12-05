// src/frontend_src/components/views/VideoChatView.tsx

import React, { useMemo, useCallback } from 'react';
import type { ViewModeProps } from './types';
import type { Character, HistoryMessage, TextMessage } from '../../types';
import { useVisualNovelSpriteStates } from '../../hooks/useVisualNovelSpriteStates';
import { useChatStore } from '../../hooks/useChatStore';
import { useGenerationStore } from '../../hooks/useGenerationStore';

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

    const interactionData = useChatStore(s => s.interactionData);
    const localProtagonistId = useChatStore(s => s.localProtagonist?.id ?? s.interactionData?.protagonistIds?.[0] ?? null);
    const isLoading = useGenerationStore(s => s.isLoading);
    const isNarrating = useGenerationStore(s => s.isNarrating);
    const streamingCharacter = useGenerationStore(s => s.streamingCharacter);
    const streamingText = useGenerationStore(s => s.streamingText);

    const chatMessages = useMemo(() => {
        const all = displayMessages.filter((m): m is TextMessage => m.messageType === 'chat' || m.messageType === 'whisper');
        const seen = new Set<string>();
        return all.filter(m => {
            if (seen.has(m.id)) return false;
            seen.add(m.id);
            return true;
        });
    }, [displayMessages]);

    const visibleCharacters = useMemo(() => {
        return interactionData?.participants || [];
    }, [interactionData]);

    const spriteCharacterIds = useMemo(() => {
        return visibleCharacters
            .filter((c: Character) => c.id !== localProtagonistId)
            .map((c: Character) => c.id);
    }, [visibleCharacters, localProtagonistId]);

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

    // Preserve each character's latest emotional expression after streaming finishes (e.g. while TTS plays)
    const latestMessageIdByCharId = useMemo(() => {
        const map = new Map<string, string>();
        for (let i = chatMessages.length - 1; i >= 0; i--) {
            const msg = chatMessages[i];
            if (!msg.character?.id || map.has(msg.character.id)) continue;
            map.set(msg.character.id, msg.id);
        }
        return map;
    }, [chatMessages]);

    const activeAiSpeakerId = useMemo(() => {
        if (streamingCharacter?.id && streamingCharacter.id !== localProtagonistId) {
            return streamingCharacter.id;
        }
        for (let i = chatMessages.length - 1; i >= 0; i--) {
            const msg = chatMessages[i];
            if (msg.character?.id && msg.character.id !== localProtagonistId) {
                return msg.character.id;
            }
        }
        return null;
    }, [streamingCharacter, chatMessages, localProtagonistId]);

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

    const hasMessages = useMemo(() => {
        if (!interactionData?.interactionHistories) return false;
        return Object.values(interactionData.interactionHistories as Record<string, HistoryMessage[]>).some(arr => arr && arr.length > 0);
    }, [interactionData]);

    if (hasMessages && chatMessages.length === 0) {
        return <div className="visual-novel-stage-container video-chat-stage-container" style={bgStyle} />;
    }

    const isMultiCharacter = spriteCharacterIds.length > 1;

    return (
        <div className="visual-novel-stage-container video-chat-stage-container" style={bgStyle}>
            <div className="visual-novel-sprites-layer">
                {spriteCharacterIds.map((characterId: string) => {
                    const isStreamingThisChar = Boolean(isLoading && streamingCharacter?.id === characterId);
                    const latestMsgId = latestMessageIdByCharId.get(characterId);

                    // During active streaming, use the live expression entry; otherwise hold the latest committed expression
                    const portraitUrl = isStreamingThisChar
                        ? (portraitUrlCache.get(`${characterId}`) ?? null)
                        : ((latestMsgId ? portraitUrlCache.get(latestMsgId) : undefined) ?? portraitUrlCache.get(`${characterId}`) ?? null);

                    if (!portraitUrl) return null;

                    const state = spriteStates.get(characterId);
                    if (!state) return null;

                    const character = visibleCharacters.find((c: Character) => c.id === characterId);
                    if (!character) return null;

                    const isFocusCharacter = !isMultiCharacter || !activeAiSpeakerId || activeAiSpeakerId === characterId;
                    const isThinkingThisChar = isStreamingThisChar && !streamingText;
                    const isSpeakingThisChar = (isStreamingThisChar && Boolean(streamingText)) || (Boolean(isNarrating) && activeAiSpeakerId === characterId);

                    const isJumping = jumpingCharacterIds.has(characterId);
                    const isShaking = shakingCharacterIds.has(characterId);
                    const isFalling = fallingCharacterIds.has(characterId);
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

                    return (
                        <div
                            key={characterId}
                            className={classNames}
                            onClick={(e) => {
                                e.stopPropagation();
                                onAvatarClick(e, characterId, character);
                            }}
                            title={`Interact with ${character.name}`}
                            style={{
                                cursor: 'pointer',
                                left: `${state.screenX}%`,
                                bottom: `${-state.verticalOffset}px`,
                                transform: `translateX(-50%) scale(${state.scale})`,
                                transformOrigin: 'bottom center',
                                zIndex: Math.round((1 - state.depth) * 100),
                                opacity: isInitialLoad ? 0 : targetOpacity,
                                filter: isFocusCharacter ? 'none' : 'brightness(0.8)',
                                '--visual-novel-jump-scale': state.scale,
                            } as React.CSSProperties}
                        >
                            <img
                                src={portraitUrl}
                                alt={character.name}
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