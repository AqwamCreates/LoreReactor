// src/frontend_src/utilities/immersionLogic.ts

import { useMemo, useState, useEffect } from 'react';
import type { Character, ChatMessage, InteractionData } from '../types';
import {
    getPerspectiveMessageHistory,
    normalizeTimelineId,
    getCharacterTimelineKey,
    parseCharacterTimelineKey,
    getMaxCharacterTimelineId,
    ensureParentInteractionDataChainLoaded,
} from './timelineLogic';
import { timelineIdSeparator } from '../dictionaries/stringList';

export interface DisplayNameCache {
    chatMessages: ChatMessage[];
    participantNameMap: Map<string, string>;
    participantAliasesMap: Map<string, string[]>;
    participantIndexMap: Map<string, number>;
    forceNameReveal: boolean;
    activeProtagonistId?: string | null;
    protagonistMaxTimelineId?: number;
}

function buildDisplayNameCache(interactionData: InteractionData, protagonistId?: string | null): DisplayNameCache {
    const participants = interactionData.participants;
    const forceNameReveal = interactionData.profile?.forceNameReveal ?? false;

    const participantNameMap = new Map<string, string>();
    const participantAliasesMap = new Map<string, string[]>();
    const participantIndexMap = new Map<string, number>();

    for (let i = 0; i < participants.length; i++) {
        participantNameMap.set(participants[i].id, participants[i].name);
        participantAliasesMap.set(participants[i].id, participants[i].aliases ?? []);
        participantIndexMap.set(participants[i].id, i);
    }

    // Use the protagonistId and their highest timelineId to trace the exact chronological thread.
    const rawProtagonistId = protagonistId ?? interactionData.protagonistIds?.[0] ?? null;
    const parsedProtagonist = rawProtagonistId ? parseCharacterTimelineKey(rawProtagonistId) : null;
    const activeProtagonistId = parsedProtagonist?.characterId ?? null;
    const protagonistMaxTimelineId = activeProtagonistId
        ? (parsedProtagonist?.explicitBaseTimeline
            ? undefined
            : (parsedProtagonist?.timelineId ?? getMaxCharacterTimelineId(interactionData, activeProtagonistId)))
        : undefined;

    // getPerspectiveMessageHistory only requires the `.id` property, so we pass a lightweight stub
    const activeProtagonistStub = activeProtagonistId ? ({ id: activeProtagonistId } as Character) : null;

    // Use perspective history so the protagonist only "sees" name reveals when they are actually conscious
    const chatMessages = activeProtagonistStub
        ? (getPerspectiveMessageHistory(interactionData, activeProtagonistStub, ['chat', 'whisper'], undefined, protagonistMaxTimelineId) as ChatMessage[])
        : [];

    return {
        chatMessages,
        participantNameMap,
        participantAliasesMap,
        participantIndexMap,
        forceNameReveal,
        activeProtagonistId,
        protagonistMaxTimelineId,
    };
}

export function useDisplayNameCache(interactionData: InteractionData | null, protagonistId?: string | null): DisplayNameCache | null {
    const [ancestorRevision, setAncestorRevision] = useState(0);

    useEffect(() => {
        if (!interactionData?.parentInteractionDataId) return;
        let cancelled = false;
        ensureParentInteractionDataChainLoaded(interactionData, interactionData.participants)
            .then(() => {
                if (!cancelled) setAncestorRevision(r => r + 1);
            })
            .catch((error) => console.warn('[immersionLogic] Failed to load parent chat history:', error));
        return () => {
            cancelled = true;
        };
    }, [interactionData?.id, interactionData?.parentInteractionDataId, interactionData]);

    return useMemo(() => {
        void ancestorRevision;
        if (!interactionData) return null;
        return buildDisplayNameCache(interactionData, protagonistId);
    }, [interactionData, protagonistId, ancestorRevision]);
}

/**
 * Formats a revealed name alongside its default participant tag so the user never loses track
 * of which "Character X" (or "Character X.T") a revealed name belongs to.
 */
function formatRevealedName(revealedName: string, defaultTag: string): string {
    if (!revealedName || revealedName === defaultTag) return defaultTag;
    if (defaultTag === 'Unknown') return revealedName;
    return `${revealedName} (${defaultTag})`;
}

/**
 * Resolve the display name for a character instance `(characterId, timelineId)` up to a given chat message index,
 * offset by one message so that the reveal takes effect strictly AFTER the message where it occurred.
 */
export function resolveDelayedDisplayNameFromCache(
    cache: DisplayNameCache | null,
    chatMessageIndex: number,
    characterId: string,
    timelineId?: number,
): string {
    if (!cache) return 'Unknown';

    const parsed = parseCharacterTimelineKey(characterId);
    const baseCharacterId = parsed.characterId;
    const normTimeline = timelineId !== undefined
        ? normalizeTimelineId(timelineId)
        : (parsed.explicitBaseTimeline ? undefined : parsed.timelineId);

    const idx = cache.participantIndexMap.get(baseCharacterId);
    const defaultTag = idx !== undefined
        ? (normTimeline !== undefined
            ? `Character ${idx + 1}${timelineIdSeparator}${normTimeline}`
            : `Character ${idx + 1}`)
        : 'Unknown';

    const realName = cache.participantNameMap.get(baseCharacterId);
    const isExactActiveProtagonist = Boolean(
        cache.activeProtagonistId &&
        baseCharacterId === cache.activeProtagonistId &&
        normTimeline === cache.protagonistMaxTimelineId
    );

    // 1. Force reveal setting OR local protagonist (always knows their own name, including their past self)
    if (cache.forceNameReveal || (cache.activeProtagonistId && baseCharacterId === cache.activeProtagonistId) || isExactActiveProtagonist) {
        return realName ? formatRevealedName(realName, defaultTag) : defaultTag;
    }

    // We scan strictly UP TO `chatMessageIndex - 1` (one message behind)
    const maxIdx = Math.min(chatMessageIndex - 1, cache.chatMessages.length - 1);
    if (maxIdx < 0) return defaultTag;

    // 2. Build candidate list: [realName, ...aliases]
    const aliases = cache.participantAliasesMap.get(baseCharacterId) ?? [];
    const candidates: string[] = [];
    if (realName) candidates.push(realName);
    for (const alias of aliases) {
        if (alias && !candidates.includes(alias)) candidates.push(alias);
    }

    const instanceKey = getCharacterTimelineKey(baseCharacterId, normTimeline);

    // 3. Scan chat history from message 0 up to maxIdx (one message behind)
    for (let i = 0; i <= maxIdx; i++) {
        const msg = cache.chatMessages[i];
        const knownMap =
            msg.knownCharacterNames?.[instanceKey] ??
            msg.knownCharacterNames?.[baseCharacterId];
        if (knownMap) {
            for (const candidate of candidates) {
                if (knownMap[candidate]) {
                    return formatRevealedName(candidate, defaultTag); // e.g. "Sakura (Character 2)" or "Sakura (Character 2.1)"
                }
            }
        }
    }

    return defaultTag;
}

export function getDelayedDisplayName(
    interactionData: InteractionData,
    character: Character,
    messageIndex: number,
    protagonistId?: string | null,
    timelineId?: number,
): string {
    const cache = buildDisplayNameCache(interactionData, protagonistId);
    return resolveDelayedDisplayNameFromCache(cache, messageIndex, character.id, timelineId);
}