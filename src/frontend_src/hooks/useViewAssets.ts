// src/frontend_src/hooks/useViewAssets.ts
import { useState, useRef, useEffect, useMemo } from 'react';
import type { Character, InteractionData, HistoryMessage, viewMode } from '../types';
import { getCharacterImageUrl, getLocationImageUrl, getMultiplayerCharacterImageUrl } from '../storages/serverStorage';
import { getCurrentLocationId } from '../utilities/locationLogic';
import {
    getCharacterTimelineKey,
    normalizeTimelineId,
    getMaxCharacterTimelineId,
    ensureParentInteractionDataChainLoaded,
    getPerspectiveMessageHistory,
} from '../utilities/timelineLogic';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';

interface UseViewAssetsOptions {
    viewMode: viewMode;
    interactionData: InteractionData | null;
    currentCharacter: Character | null;
    localProtagonist: Character | null;
    streamingCharacter: Character | null;
    currentCharacterExpression: string;
    chatHistoryRef: React.RefObject<HTMLDivElement | null>;
    isMultiplayerChat?: boolean;
    focusedMessageId: string | null;
    suppressAutoScrollRef: React.RefObject<boolean>;
}

function resolvePortrait(
    characterId: string,
    images: Record<string, string> | undefined,
    expression?: string,
    isMultiplayerChat?: boolean
): string | null {
    const expr = expression || 'neutral';
    const filename = images?.[expr] || images?.neutral;
    if (!filename) return null;

    if (filename.startsWith('data:') || filename.startsWith('http://') || filename.startsWith('https://')) {
        return filename;
    }

    const localUrl = getCharacterImageUrl(characterId, filename);
    const mpUrl = isMultiplayerChat ? getMultiplayerCharacterImageUrl(characterId, filename) : null;

    return localUrl || mpUrl;
}

function resolveLocationImage(
    locationId: string,
    filename: string,
): string | null {
    if (!filename) return null;

    if (filename.startsWith('data:') || filename.startsWith('http://') || filename.startsWith('https://')) {
        return filename;
    }

    return getLocationImageUrl(locationId, filename);
}

function resolveLocationBackgroundUrl(
    interactionData: InteractionData,
    localProtagonist: Character,
): string | null {
    const locations = interactionData.locations;
    if (!locations || locations.length === 0) return null;

    const protagTimelineId = getMaxCharacterTimelineId(interactionData, localProtagonist.id);
    const currentLocId = getCurrentLocationId(interactionData, localProtagonist, protagTimelineId);
    if (!currentLocId) return null;

    const loc = locations.find(l => l.id === currentLocId);
    if (!loc?.images || loc.images.length === 0) return null;

    const protagonistId = localProtagonist.id;
    let lastUserText = '';

    // Use perspective message history for the active protagonist instance 
    // (automatically filters out messages produced while unconscious and invisible whispers)
    const history = getPerspectiveMessageHistory(
        interactionData,
        localProtagonist,
        characterExternalTextMessageTypes,
        undefined,
        protagTimelineId,
    );
    for (let i = history.length - 1; i >= 0; i--) {
        const msg = history[i];
        if (
            msg.character?.id === protagonistId &&
            normalizeTimelineId(msg.timelineId) === protagTimelineId &&
            'text' in msg
        ) {
            lastUserText = (msg as any).text;
            break;
        }
    }

    const regexTriggers = loc.backgroundImageRegularExpressionActivationTriggers;
    if (regexTriggers && Object.keys(regexTriggers).length > 0 && lastUserText) {
        for (const [idxStr, pattern] of Object.entries(regexTriggers)) {
            if (!pattern) continue;
            try {
                const regex = new RegExp(pattern);
                if (regex.test(lastUserText)) {
                    const idx = Number(idxStr);
                    if (idx >= 0 && idx < loc.images.length && loc.images[idx]) {
                        return resolveLocationImage(loc.id, loc.images[idx]);
                    }
                }
            } catch {}
        }
    }

    const weights = loc.backgroundImageWeights;
    if (weights && Object.keys(weights).length > 0) {
        const pool: { index: number; weight: number }[] = [];
        let totalWeight = 0;
        for (const [idxStr, w] of Object.entries(weights)) {
            const idx = Number(idxStr);
            if (idx >= 0 && idx < loc.images.length && loc.images[idx] && w > 0) {
                pool.push({ index: idx, weight: w });
                totalWeight += w;
            }
        }
        if (pool.length > 0 && totalWeight > 0) {
            let randomValue = Math.random() * totalWeight;
            for (const entry of pool) {
                randomValue -= entry.weight;
                if (randomValue <= 0) return resolveLocationImage(loc.id, loc.images[entry.index]);
            }
            return resolveLocationImage(loc.id, loc.images[pool[pool.length - 1].index]);
        }
    }

    if (loc.images[0]) return resolveLocationImage(loc.id, loc.images[0]);
    return null;
}

export function useViewAssets(options: UseViewAssetsOptions) {
    const {
        viewMode, interactionData, currentCharacter, localProtagonist,
        streamingCharacter, currentCharacterExpression, chatHistoryRef,
        isMultiplayerChat,
        focusedMessageId,
        suppressAutoScrollRef,
    } = options;

    const [centerAvatar, setCenterAvatar] = useState<Character | null>(null);
    const centerAvatarRef = useRef<Character | null>(null);
    const [currentFocusedMessageId, setCurrentFocusedMessageId] = useState<string | null>(focusedMessageId);
    const [ancestorChainRevision, setAncestorChainRevision] = useState(0);

    useEffect(() => { centerAvatarRef.current = centerAvatar; }, [centerAvatar]);

    // Preload parentInteractionDataId ancestor chain on mount / session switch so
    // past_time_travel cross-branch message threads render immediately without waiting for an LLM turn.
    useEffect(() => {
        if (!interactionData?.parentInteractionDataId) return;
        let cancelled = false;
        ensureParentInteractionDataChainLoaded(interactionData, interactionData.participants)
            .then(() => {
                if (!cancelled) setAncestorChainRevision(r => r + 1);
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [interactionData?.id, interactionData?.parentInteractionDataId, interactionData]);

    // Strictly use perspective message history for the active protagonist's highest timelineId instance
    const chatMessages = useMemo(() => {
        void ancestorChainRevision;
        if (!interactionData || !localProtagonist) return [];
        const protagTimelineId = getMaxCharacterTimelineId(interactionData, localProtagonist.id);
        return getPerspectiveMessageHistory(
            interactionData,
            localProtagonist,
            characterExternalTextMessageTypes,
            undefined,
            protagTimelineId,
        );
    }, [interactionData, localProtagonist, ancestorChainRevision]);

    const portraitUrlCache = useMemo(() => {
        const cache = new Map<string, string | null>();
        const participantMap = new Map<string, Character>();

        if (interactionData) {
            for (const participant of interactionData.participants) {
                participantMap.set(participant.id, participant);
                const url = resolvePortrait(participant.id, participant.images, 'neutral', isMultiplayerChat);
                cache.set(`${participant.id}`, url);
            }
        }

        for (const msg of chatMessages) {
            if (!msg.character) continue;
            const liveChar = participantMap.get(msg.character.id) || msg.character;
            
            // Use the transfigured appearance if present, otherwise fall back to the live character
            const appearanceChar = msg.characterAppearance || liveChar;
            
            const url = resolvePortrait(appearanceChar.id, appearanceChar.images, msg.characterExpression, isMultiplayerChat);
            const timelineKey = getCharacterTimelineKey(liveChar.id, msg.timelineId);
            cache.set(timelineKey, url);
            cache.set(`${liveChar.id}`, url);
            cache.set(msg.id, url);
        }

        if (centerAvatar) {
            const liveCenter = participantMap.get(centerAvatar.id) || centerAvatar;
            
            // Inherit the latest transfigured appearance from the chat history for the center avatar
            let appearanceChar = liveCenter;
            for (let i = chatMessages.length - 1; i >= 0; i--) {
                const m = chatMessages[i];
                if (m.character?.id === liveCenter.id && m.characterAppearance) {
                    appearanceChar = m.characterAppearance;
                    break;
                }
            }
            
            if (!cache.has(`${liveCenter.id}`)) {
                const url = resolvePortrait(appearanceChar.id, appearanceChar.images, 'neutral', isMultiplayerChat);
                cache.set(`${liveCenter.id}`, url);
            }
        }

        if (streamingCharacter) {
            const liveStreaming = participantMap.get(streamingCharacter.id) || streamingCharacter;
            
            // Inherit the latest transfigured appearance from the chat history if currently streaming
            let appearanceChar = liveStreaming;
            for (let i = chatMessages.length - 1; i >= 0; i--) {
                const m = chatMessages[i];
                if (m.character?.id === liveStreaming.id && m.characterAppearance) {
                    appearanceChar = m.characterAppearance;
                    break;
                }
            }
            
            const url = resolvePortrait(appearanceChar.id, appearanceChar.images, currentCharacterExpression, isMultiplayerChat);
            cache.set(`${liveStreaming.id}`, url);
        }

        return cache;
    }, [chatMessages, centerAvatar, streamingCharacter, currentCharacterExpression, interactionData, isMultiplayerChat]);

    const streamingPortraitUrl = useMemo(() => {
        if (!streamingCharacter) return null;
        return portraitUrlCache.get(`${streamingCharacter.id}`) || null;
    }, [streamingCharacter, portraitUrlCache]);

    const locationBackgroundUrl = interactionData && localProtagonist
        ? resolveLocationBackgroundUrl(interactionData, localProtagonist)
        : null;

    useEffect(() => {
        const chatHistoryElement = chatHistoryRef.current;
        if (viewMode !== 'cinematic' || !chatHistoryElement || !interactionData || chatMessages.length === 0) {
            setCenterAvatar(null);
            return;
        }

        const resolveParticipant = (char: Character) =>
            interactionData.participants.find(p => p.id === char.id) || char;

        const currentProtagMaxTimeline = currentCharacter
            ? getMaxCharacterTimelineId(interactionData, currentCharacter.id)
            : undefined;

        const isActiveUserMessage = (m: HistoryMessage) =>
            Boolean(
                currentCharacter &&
                m.character?.id === currentCharacter.id &&
                normalizeTimelineId(m.timelineId) === currentProtagMaxTimeline
            );

        const updateAvatarFromScroll = () => {
            const containerRect = chatHistoryElement.getBoundingClientRect();
            const elements = chatHistoryElement.querySelectorAll('[data-message-id]');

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

            if (!bestId || bestOverlap <= 0) return;

            const msg = chatMessages.find(m => m.id === bestId) as HistoryMessage | undefined;
            if (!msg?.character) return;

            for (const el of document.querySelectorAll('.message-row')) el.classList.remove('is-active');
            const activeEl = chatHistoryElement.querySelector(`[data-message-id="${bestId}"]`);
            if (activeEl) activeEl.classList.add('is-active');

            setCurrentFocusedMessageId(bestId);

            if (isActiveUserMessage(msg) || msg.messageType === 'narration') {
                setCenterAvatar(null);
            } else {
                setCenterAvatar(resolveParticipant(msg.character));
            }
        };

        const rafId = requestAnimationFrame(() => {
            updateAvatarFromScroll();

            if (!centerAvatarRef.current) {
                for (let i = chatMessages.length - 1; i >= 0; i--) {
                    const m = chatMessages[i] as HistoryMessage;
                    if (m.character && !isActiveUserMessage(m) && m.messageType !== 'narration') {
                        setCenterAvatar(resolveParticipant(m.character));
                        break;
                    }
                }
            }
        });

        chatHistoryElement.addEventListener('scroll', updateAvatarFromScroll, { passive: true });

        return () => {
            cancelAnimationFrame(rafId);
            chatHistoryElement.removeEventListener('scroll', updateAvatarFromScroll);
        };
    }, [viewMode, currentCharacter, interactionData, chatMessages, chatHistoryRef]);

    useEffect(() => {
        const chatHistoryElement = chatHistoryRef.current;
        if (viewMode !== 'cinematic' || !chatHistoryElement || suppressAutoScrollRef.current) return;
        chatHistoryElement.scrollTop = 0;
    }, [viewMode, chatHistoryRef, suppressAutoScrollRef]);

    return {
        centerAvatar, setCenterAvatar,
        focusedMessageId: currentFocusedMessageId,
        suppressAutoScrollRef,
        chatMessages,
        portraitUrlCache,
        streamingPortraitUrl,
        locationBackgroundUrl,
    };
}