// src/frontend_src/hooks/useViewAssets.ts

import { useState, useRef, useEffect, useMemo } from 'react';
import type { Character, InteractionData, HistoryMessage, viewMode } from '../types';
import {
    getCharacterImageUrlWithFallback,
    getMultiplayerCharacterImageUrlWithFallback,
    getLocationImageUrl,
} from '../storages/serverStorage';
import { mediaCache, normalizeMediaCacheKey } from '../services/MediaCache';
import { MultiplayerEvents } from '../services/MultiplayerEvents';
import { getCurrentLocationId } from '../utilities/locationLogic';
import {
    getCharacterTimelineKey,
    normalizeTimelineId,
    getMaxCharacterTimelineId,
    ensureParentInteractionDataChainLoaded,
    getPerspectiveMessageHistory,
} from '../utilities/timelineLogic';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';
import { useGenerationStore } from './useGenerationStore';
import { useNotSafeForWorkEnabled } from '../services/NotSafeForWorkEngine';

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

interface ActiveLocationNotSafeForWorkActionEntry {
    action: string;
    actorId: string;
    actorTimelineId?: number;
}

interface CharacterRenderSnapshot {
    liveChar: Character;
    appearanceChar: Character;
    expression?: string;
    timelineId?: number;
}

interface PendingPortraitLookup {
    characterId: string;
    candidates: string[];
}

const REMOTE_IMAGE_REQUEST_COOLDOWN_MS = 10_000;

function isDirectUrl(value: string): boolean {
    return (
        value.startsWith('data:') ||
        value.startsWith('http://') ||
        value.startsWith('https://')
    );
}

function getMultiplayerCachedCharacterPortrait(characterId: string, candidates: string[]): string | null {
    for (const candidate of candidates) {
        if (!candidate) continue;
        if (isDirectUrl(candidate)) return candidate;

        const cached =
            mediaCache.get(`/user_data/character_images/${characterId}/${candidate}`) ||
            mediaCache.get(`/user_data/multiplayer_character_images/${characterId}/${candidate}`);
        if (cached) return cached;
    }
    return null;
}

function buildPortraitCandidates(
    images: Record<string, string> | undefined,
    expression?: string,
    notSafeForWorkAction?: string | null,
    isNsfwEnabled?: boolean,
): string[] {
    if (!images) return [];

    const candidates: string[] = [];
    const pushUnique = (filename?: string) => {
        if (filename && !candidates.includes(filename)) {
            candidates.push(filename);
        }
    };

    if (isNsfwEnabled && notSafeForWorkAction) {
        pushUnique(images[notSafeForWorkAction]);
    }

    const expr = expression || 'neutral';
    pushUnique(images[expr]);
    pushUnique(images.neutral);

    return candidates;
}

async function resolveCandidatesWithFallback(
    characterId: string,
    candidates: string[],
    isMultiplayerChat: boolean | undefined,
    pendingRemoteRequests: Map<string, number>,
): Promise<string | null> {
    if (isMultiplayerChat) {
        const cached = getMultiplayerCachedCharacterPortrait(characterId, candidates);
        if (cached) return cached;
    }

    // Singleplayer / local character_images fallback
    for (const candidate of candidates) {
        if (!candidate) continue;
        if (isDirectUrl(candidate)) {
            return candidate;
        }
        const localResolved = await getCharacterImageUrlWithFallback(characterId, candidate);
        if (localResolved) {
            return localResolved;
        }
    }

    // Isolated multiplayer_character_images + remote media request ONLY in multiplayer chat
    if (isMultiplayerChat) {
        for (const candidate of candidates) {
            if (!candidate || isDirectUrl(candidate)) continue;
            const mpResolved = await getMultiplayerCharacterImageUrlWithFallback(characterId, candidate);
            if (mpResolved) {
                return mpResolved;
            }
        }

        const now = Date.now();
        for (const candidate of candidates) {
            if (!candidate || isDirectUrl(candidate)) continue;
            const requestPath = `/user_data/character_images/${characterId}/${candidate}`;
            const key = normalizeMediaCacheKey(requestPath);
            const lastRequestedAt = pendingRemoteRequests.get(key);
            if (lastRequestedAt === undefined || now - lastRequestedAt >= REMOTE_IMAGE_REQUEST_COOLDOWN_MS) {
                pendingRemoteRequests.set(key, now);
                MultiplayerEvents.emit('requestMediaAsset', {
                    assetType: 'image',
                    pathOrFilename: requestPath,
                });
            }
        }
    }

    return null;
}

function resolveLocationImage(
    locationId: string,
    filename: string,
    isMultiplayerChat?: boolean,
): string | null {
    if (!filename) return null;

    if (isDirectUrl(filename)) {
        return filename;
    }

    const locUrl = getLocationImageUrl(locationId, filename);
    if (isMultiplayerChat && locUrl) {
        const cached = mediaCache.get(locUrl);
        if (cached) return cached;
    }
    return locUrl;
}

function resolveLocationBackgroundUrl(
    interactionData: InteractionData,
    localProtagonist: Character,
    isMultiplayerChat?: boolean,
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
                        return resolveLocationImage(loc.id, loc.images[idx], isMultiplayerChat);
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
                if (randomValue <= 0) return resolveLocationImage(loc.id, loc.images[entry.index], isMultiplayerChat);
            }
            return resolveLocationImage(loc.id, loc.images[pool[pool.length - 1].index], isMultiplayerChat);
        }
    }

    if (loc.images[0]) return resolveLocationImage(loc.id, loc.images[0], isMultiplayerChat);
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

    const currentCharacterNotSafeForWorkAction = useGenerationStore(s => s.currentCharacterNotSafeForWorkAction);
    const streamingMessageId = useGenerationStore(s => s.streamingMessageId);
    const isNsfwEnabled = useNotSafeForWorkEnabled();

    const [centerAvatar, setCenterAvatar] = useState<Character | null>(null);
    const centerAvatarRef = useRef<Character | null>(null);
    const [currentFocusedMessageId, setCurrentFocusedMessageId] = useState<string | null>(focusedMessageId);
    const [ancestorChainRevision, setAncestorChainRevision] = useState(0);
    const [fallbackRevision, setFallbackRevision] = useState(0);

    const resolvedFallbackUrlsRef = useRef<Map<string, string | null>>(new Map());
    const inFlightLookupsRef = useRef<Map<string, Promise<string | null>>>(new Map());
    const pendingRemoteRequestsRef = useRef<Map<string, number>>(new Map());

    useEffect(() => { centerAvatarRef.current = centerAvatar; }, [centerAvatar]);

    // Only subscribe to remote MediaCache updates when in a multiplayer session
    useEffect(() => {
        if (!isMultiplayerChat) return;

        return MultiplayerEvents.on('mediaCacheUpdated', (updatedPath: string) => {
            const key = normalizeMediaCacheKey(updatedPath);
            if (key) {
                pendingRemoteRequestsRef.current.delete(key);
            }
            for (const [lookupKey, resolvedVal] of resolvedFallbackUrlsRef.current.entries()) {
                if (resolvedVal === null) {
                    resolvedFallbackUrlsRef.current.delete(lookupKey);
                }
            }
            setFallbackRevision(r => r + 1);
        });
    }, [isMultiplayerChat]);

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

    const { portraitUrlCache, pendingLookups } = useMemo(() => {
        void fallbackRevision;

        const cache = new Map<string, string | null>();
        const pending = new Map<string, PendingPortraitLookup>();
        const participantMap = new Map<string, Character>();
        const msgLocationMap = new Map<string, string>();
        const activeLocationNotSafeForWorkAction = new Map<string, ActiveLocationNotSafeForWorkActionEntry | null>();
        const activeWhisperNotSafeForWorkAction = new Map<string, string | null>();
        const latestInstanceSnapshots = new Map<string, CharacterRenderSnapshot>();
        const latestBaseSnapshots = new Map<string, CharacterRenderSnapshot>();

        const modePrefix = isMultiplayerChat ? 'mp' : 'sp';

        const resolvePortrait = (
            appearanceChar: Character,
            expression?: string,
            notSafeForWorkAction?: string | null,
        ): string | null => {
            const candidates = buildPortraitCandidates(
                appearanceChar.images,
                expression,
                notSafeForWorkAction,
                isNsfwEnabled,
            );
            if (candidates.length === 0) return null;

            const primary = candidates[0];
            if (isDirectUrl(primary)) {
                return primary;
            }

            if (isMultiplayerChat) {
                const fromMediaCache = getMultiplayerCachedCharacterPortrait(appearanceChar.id, candidates);
                if (fromMediaCache) {
                    return fromMediaCache;
                }
            }

            const lookupKey = `${modePrefix}\u0000${appearanceChar.id}\u0000${appearanceChar.lastUpdatedTimestamp ?? 0}\u0000${candidates.join('\u0000')}`;
            if (resolvedFallbackUrlsRef.current.has(lookupKey)) {
                return resolvedFallbackUrlsRef.current.get(lookupKey) ?? null;
            }

            pending.set(lookupKey, {
                characterId: appearanceChar.id,
                candidates,
            });

            return null;
        };

        if (interactionData) {
            for (const participant of interactionData.participants) {
                participantMap.set(participant.id, participant);
                const maxTimelineId = getMaxCharacterTimelineId(interactionData, participant.id);
                const initialSnapshot: CharacterRenderSnapshot = {
                    liveChar: participant,
                    appearanceChar: participant,
                    expression: 'neutral',
                    timelineId: maxTimelineId,
                };
                latestBaseSnapshots.set(participant.id, initialSnapshot);
                latestInstanceSnapshots.set(getCharacterTimelineKey(participant.id, maxTimelineId), initialSnapshot);

                const url = resolvePortrait(participant, 'neutral');
                cache.set(`${participant.id}`, url);
            }

            for (const [locId, msgs] of Object.entries(interactionData.interactionHistories || {})) {
                for (const m of msgs) {
                    msgLocationMap.set(m.id, locId);
                }
            }
        }

        for (const msg of chatMessages) {
            if (!msg.character) continue;
            const liveChar = participantMap.get(msg.character.id) || msg.character;

            // Use the transfigured appearance if present, otherwise fall back to the live character
            const appearanceChar = msg.characterAppearance || liveChar;
            const timelineKey = getCharacterTimelineKey(liveChar.id, msg.timelineId);

            const msgLocId =
                msgLocationMap.get(msg.id) ||
                (interactionData ? getCurrentLocationId(interactionData, liveChar, msg.timelineId) : undefined) ||
                'global';

            const isActivelyStreamingMsg = Boolean(streamingMessageId && msg.id === streamingMessageId);
            const effectiveMsgOwnAction = isActivelyStreamingMsg
                ? (currentCharacterNotSafeForWorkAction ?? msg.characterNotSafeForWorkAction ?? null)
                : (msg.characterNotSafeForWorkAction ?? null);

            let resolvedMsgNotSafeForWorkAction: string | null = null;

            if (msg.messageType === 'whisper') {
                if (effectiveMsgOwnAction) {
                    activeWhisperNotSafeForWorkAction.set(liveChar.id, effectiveMsgOwnAction);
                    for (const targetId of msg.targetCharacterIds || []) {
                        activeWhisperNotSafeForWorkAction.set(targetId, effectiveMsgOwnAction);
                    }
                    resolvedMsgNotSafeForWorkAction = effectiveMsgOwnAction;
                } else if (!isActivelyStreamingMsg) {
                    activeWhisperNotSafeForWorkAction.delete(liveChar.id);
                    for (const targetId of msg.targetCharacterIds || []) {
                        activeWhisperNotSafeForWorkAction.delete(targetId);
                    }
                    resolvedMsgNotSafeForWorkAction = activeLocationNotSafeForWorkAction.get(msgLocId)?.action ?? null;
                } else {
                    resolvedMsgNotSafeForWorkAction =
                        activeWhisperNotSafeForWorkAction.get(liveChar.id) ??
                        activeLocationNotSafeForWorkAction.get(msgLocId)?.action ??
                        null;
                }
            } else {
                if (effectiveMsgOwnAction) {
                    activeLocationNotSafeForWorkAction.set(msgLocId, {
                        action: effectiveMsgOwnAction,
                        actorId: liveChar.id,
                        actorTimelineId: msg.timelineId,
                    });
                    activeWhisperNotSafeForWorkAction.delete(liveChar.id);
                    resolvedMsgNotSafeForWorkAction = effectiveMsgOwnAction;
                } else if (!isActivelyStreamingMsg) {
                    activeLocationNotSafeForWorkAction.set(msgLocId, null);
                    activeWhisperNotSafeForWorkAction.delete(liveChar.id);
                    resolvedMsgNotSafeForWorkAction = null;
                } else {
                    resolvedMsgNotSafeForWorkAction = activeLocationNotSafeForWorkAction.get(msgLocId)?.action ?? null;
                }
            }

            const snapshot: CharacterRenderSnapshot = {
                liveChar,
                appearanceChar,
                expression: msg.characterExpression,
                timelineId: msg.timelineId,
            };
            latestInstanceSnapshots.set(timelineKey, snapshot);
            latestBaseSnapshots.set(liveChar.id, snapshot);

            const url = resolvePortrait(
                appearanceChar,
                msg.characterExpression,
                resolvedMsgNotSafeForWorkAction,
            );
            cache.set(msg.id, url);
        }

        let streamingLocId: string | null = null;
        let streamingTimelineId: number | undefined = undefined;
        let liveStreamingChar: Character | null = null;
        let streamingAppearanceChar: Character | null = null;

        if (streamingCharacter) {
            liveStreamingChar = participantMap.get(streamingCharacter.id) || streamingCharacter;
            const streamingMsg = streamingMessageId
                ? chatMessages.find(m => m.id === streamingMessageId)
                : undefined;
            streamingTimelineId = streamingMsg
                ? streamingMsg.timelineId
                : (interactionData ? getMaxCharacterTimelineId(interactionData, liveStreamingChar.id) : undefined);

            // Inherit the latest transfigured appearance from the chat history if currently streaming
            streamingAppearanceChar = liveStreamingChar;
            for (let i = chatMessages.length - 1; i >= 0; i--) {
                const m = chatMessages[i];
                if (
                    m.character?.id === liveStreamingChar.id &&
                    normalizeTimelineId(m.timelineId) === normalizeTimelineId(streamingTimelineId) &&
                    m.characterAppearance
                ) {
                    streamingAppearanceChar = m.characterAppearance;
                    break;
                }
            }

            streamingLocId =
                (interactionData ? getCurrentLocationId(interactionData, liveStreamingChar, streamingTimelineId) : undefined) ||
                'global';

            if (currentCharacterNotSafeForWorkAction) {
                activeLocationNotSafeForWorkAction.set(streamingLocId, {
                    action: currentCharacterNotSafeForWorkAction,
                    actorId: liveStreamingChar.id,
                    actorTimelineId: streamingTimelineId,
                });
            }
        }

        const getLiveNotSafeForWorkActionForCharacter = (char: Character, timelineId?: number): string | null => {
            const whisperAct = activeWhisperNotSafeForWorkAction.get(char.id);
            if (whisperAct) return whisperAct;

            const charLocId =
                (interactionData ? getCurrentLocationId(interactionData, char, timelineId) : undefined) ||
                'global';
            const locEntry = activeLocationNotSafeForWorkAction.get(charLocId);
            if (!locEntry) return null;

            if (interactionData) {
                const actorChar = participantMap.get(locEntry.actorId);
                if (actorChar) {
                    const actorCurrentLocId = getCurrentLocationId(interactionData, actorChar, locEntry.actorTimelineId) || 'global';
                    if (actorCurrentLocId !== charLocId) {
                        return null;
                    }
                }
            }

            return locEntry.action;
        };

        for (const [timelineKey, snap] of latestInstanceSnapshots.entries()) {
            const liveAction = getLiveNotSafeForWorkActionForCharacter(snap.liveChar, snap.timelineId);
            const url = resolvePortrait(
                snap.appearanceChar,
                snap.expression,
                liveAction,
            );
            cache.set(timelineKey, url);
        }

        for (const [charId, snap] of latestBaseSnapshots.entries()) {
            const liveAction = getLiveNotSafeForWorkActionForCharacter(snap.liveChar, snap.timelineId);
            const url = resolvePortrait(
                snap.appearanceChar,
                snap.expression,
                liveAction,
            );
            cache.set(`${charId}`, url);
        }

        if (centerAvatar) {
            const liveCenter = participantMap.get(centerAvatar.id) || centerAvatar;

            // Inherit the latest transfigured appearance from the chat history for the center avatar
            let appearanceChar = liveCenter;
            let centerExpr: string | undefined = 'neutral';
            let centerTimelineId = interactionData ? getMaxCharacterTimelineId(interactionData, liveCenter.id) : undefined;

            for (let i = chatMessages.length - 1; i >= 0; i--) {
                const m = chatMessages[i];
                if (m.character?.id === liveCenter.id) {
                    centerExpr = m.characterExpression || 'neutral';
                    centerTimelineId = m.timelineId;
                    if (m.characterAppearance) {
                        appearanceChar = m.characterAppearance;
                    }
                    break;
                }
            }

            if (!cache.has(`${liveCenter.id}`)) {
                const liveAction = getLiveNotSafeForWorkActionForCharacter(liveCenter, centerTimelineId);
                const url = resolvePortrait(
                    appearanceChar,
                    centerExpr,
                    liveAction,
                );
                cache.set(`${liveCenter.id}`, url);
            }
        }

        if (liveStreamingChar && streamingAppearanceChar) {
            const liveAction =
                currentCharacterNotSafeForWorkAction ??
                (streamingLocId ? activeLocationNotSafeForWorkAction.get(streamingLocId)?.action ?? null : null);
            const url = resolvePortrait(
                streamingAppearanceChar,
                currentCharacterExpression,
                liveAction,
            );
            cache.set(`${liveStreamingChar.id}`, url);
            cache.set(getCharacterTimelineKey(liveStreamingChar.id, streamingTimelineId), url);
        }

        return { portraitUrlCache: cache, pendingLookups: pending };
    }, [
        chatMessages,
        centerAvatar,
        streamingCharacter,
        streamingMessageId,
        currentCharacterExpression,
        currentCharacterNotSafeForWorkAction,
        isNsfwEnabled,
        interactionData,
        isMultiplayerChat,
        fallbackRevision,
    ]);

    // Resolve singleplayer vs. multiplayer character image fallbacks asynchronously
    useEffect(() => {
        if (pendingLookups.size === 0) return;

        let cancelled = false;

        for (const [lookupKey, item] of pendingLookups.entries()) {
            if (resolvedFallbackUrlsRef.current.has(lookupKey)) {
                if (!cancelled) setFallbackRevision(r => r + 1);
                continue;
            }

            let promise = inFlightLookupsRef.current.get(lookupKey);
            if (!promise) {
                promise = resolveCandidatesWithFallback(
                    item.characterId,
                    item.candidates,
                    isMultiplayerChat,
                    pendingRemoteRequestsRef.current,
                )
                    .then((resolvedUrl) => {
                        resolvedFallbackUrlsRef.current.set(lookupKey, resolvedUrl);
                        return resolvedUrl;
                    })
                    .catch(() => {
                        resolvedFallbackUrlsRef.current.set(lookupKey, null);
                        return null;
                    })
                    .finally(() => {
                        inFlightLookupsRef.current.delete(lookupKey);
                    });
                inFlightLookupsRef.current.set(lookupKey, promise);
            }

            void promise.then(() => {
                if (!cancelled) {
                    setFallbackRevision(r => r + 1);
                }
            });
        }

        return () => {
            cancelled = true;
        };
    }, [pendingLookups, isMultiplayerChat]);

    const streamingPortraitUrl = useMemo(() => {
        if (!streamingCharacter) return null;
        return portraitUrlCache.get(`${streamingCharacter.id}`) || null;
    }, [streamingCharacter, portraitUrlCache]);

    const locationBackgroundUrl = useMemo(() => {
        void fallbackRevision;
        return interactionData && localProtagonist
            ? resolveLocationBackgroundUrl(interactionData, localProtagonist, isMultiplayerChat)
            : null;
    }, [interactionData, localProtagonist, isMultiplayerChat, fallbackRevision]);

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