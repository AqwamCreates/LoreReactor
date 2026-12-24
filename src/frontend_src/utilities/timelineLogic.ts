// src/frontend_src/utilities/timelineLogic.ts

import type { InteractionData, HistoryMessage, Character, messageType, WhisperMessage } from '../types';
import { getMessageById } from './messageLogic';
import { loadRawInteractionData } from '../storages/serverStorage';
import { timelineIdSeparator } from '../dictionaries/stringList';

// ─── Parent Session Ancestor Cache (For Past Time Travel Verbatim History) ───

const parentInteractionDataCache = new Map<string, InteractionData>();

/**
 * Registers an InteractionData snapshot in memory so child branches created via
 * past_time_travel can immediately traverse parentMessageId links back into the pre-jump future.
 */
export function registerParentInteractionData(data: InteractionData): void {
    if (!data?.id) return;
    parentInteractionDataCache.set(data.id, data);
}

/**
 * Preloads the ancestor chain (parentInteractionDataId) from storage into memory
 * so synchronous getLocalMessageHistory calls can resolve cross-branch parentMessageId links.
 */
export async function ensureParentInteractionDataChainLoaded(
    interactionData: InteractionData,
    existingCharShells?: Character[],
): Promise<void> {
    let currentParentId = interactionData.parentInteractionDataId;
    const visited = new Set<string>([interactionData.id]);

    while (currentParentId && !visited.has(currentParentId)) {
        visited.add(currentParentId);
        let parentData = parentInteractionDataCache.get(currentParentId);
        if (!parentData) {
            const loaded = await loadRawInteractionData(currentParentId, existingCharShells);
            if (!loaded) break;
            parentData = loaded;
            parentInteractionDataCache.set(currentParentId, parentData);
            clearTimelineCache(interactionData.id);
        }
        currentParentId = parentData.parentInteractionDataId;
    }
}

function findMessageAcrossAncestors(
    interactionData: InteractionData,
    messageId: string,
): { message: HistoryMessage; locationId: string; sourceData: InteractionData } | undefined {
    const direct = getMessageById(interactionData, messageId);
    if (direct) {
        return { ...direct, sourceData: interactionData };
    }

    let currentParentId = interactionData.parentInteractionDataId;
    const visited = new Set<string>([interactionData.id]);

    while (currentParentId && !visited.has(currentParentId)) {
        visited.add(currentParentId);
        const parentData = parentInteractionDataCache.get(currentParentId);
        if (!parentData) break;
        const found = getMessageById(parentData, messageId);
        if (found) {
            return { ...found, sourceData: parentData };
        }
        currentParentId = parentData.parentInteractionDataId;
    }

    return undefined;
}

// ─── Timeline Dual-Gate Helpers ────────────────────────────────────

export function normalizeTimelineId(timelineId?: number): number | undefined {
    return typeof timelineId === 'number' && Number.isFinite(timelineId) && timelineId > 0
        ? Math.floor(timelineId)
        : undefined;
}

export function getCharacterTimelineKey(characterId: string, timelineId?: number): string {
    const norm = normalizeTimelineId(timelineId);
    return norm !== undefined ? `${characterId}${timelineIdSeparator}${norm}` : characterId;
}

export function parseCharacterTimelineKey(rawKey: string): {
    characterId: string;
    timelineId: number | undefined;
    explicitBaseTimeline: boolean;
} {
    let key = rawKey.trim();
    if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
        key = key.slice(1, -1).trim();
    }

    const sepIdx = key.lastIndexOf(timelineIdSeparator);
    if (sepIdx !== -1) {
        const basePart = key.slice(0, sepIdx);
        const timelinePart = key.slice(sepIdx + 1);
        if (/^\d+$/.test(timelinePart)) {
            const parsedNum = Number.parseInt(timelinePart, 10);
            return {
                characterId: basePart,
                timelineId: normalizeTimelineId(parsedNum),
                explicitBaseTimeline: parsedNum === 0,
            };
        }
    }

    return { characterId: key, timelineId: undefined, explicitBaseTimeline: false };
}

// ─── Timeline Cache ────────────────────────────────────────────────

interface TimelineCacheEntry {
    globalHistory: HistoryMessage[];
    msgLocMap: Map<string, string>;
    localHistoryCache: Map<string, HistoryMessage[]>; // Key: getCharacterTimelineKey(character.id, timelineId)
    lastUpdated: number;
    historiesRef: Record<string, HistoryMessage[]> | undefined;
}

const timelineCache = new Map<string, TimelineCacheEntry>();

/**
 * Narration and API messages are not in-world actor turns from a character's perspective,
 * so they must not override timeline tracking or actor state boundaries.
 */
function isActorMessage(msg: HistoryMessage | undefined): boolean {
    return Boolean(
        msg &&
        msg.messageType !== 'narration' &&
        msg.messageType !== 'applicationProgrammingInterface' &&
        msg.character?.id
    );
}

/**
 * Retrieves or computes the cached timeline for a given InteractionData.
 * Invalidates automatically if the data's lastUpdatedTimestamp or interactionHistories reference has changed.
 */
function getTimelineCache(interactionData: InteractionData): TimelineCacheEntry {
    const id = interactionData.id || 'unknown';
    const lastUpdated = interactionData.lastUpdatedTimestamp;
    const histories = interactionData.interactionHistories;
    const cached = timelineCache.get(id);

    if (cached && cached.lastUpdated === lastUpdated && cached.historiesRef === histories) {
        return cached;
    }

    // Compute O(N log N) sort and O(N) map build only when necessary
    const safeHistories = histories || {};
    const globalHistory = Object.values(safeHistories)
        .flat()
        .sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);

    const msgLocMap = new Map<string, string>();
    for (const [locId, msgs] of Object.entries(safeHistories)) {
        for (const msg of msgs) {
            msgLocMap.set(msg.id, locId);
        }
    }

    const newEntry: TimelineCacheEntry = {
        globalHistory,
        msgLocMap,
        localHistoryCache: new Map(), // Fresh cache for local histories
        lastUpdated,
        historiesRef: histories,
    };

    timelineCache.set(id, newEntry);
    return newEntry;
}

/**
 * Clears the cache for a specific interaction data ID.
 */
export function clearTimelineCache(interactionDataId: string): void {
    timelineCache.delete(interactionDataId);
}

/**
 * Scans messages in `interactionData` and returns all distinct `timelineId` values
 * (`undefined` for base timeline, or `> 0` for time-traveled instances), sorted ascending.
 */
export function getCharacterTimelineIds(interactionData: InteractionData, characterId: string): (number | undefined)[] {
    const { globalHistory } = getTimelineCache(interactionData);
    let hasBaseTimeline = false;
    const positiveIds = new Set<number>();

    for (const msg of globalHistory) {
        if (isActorMessage(msg) && msg.character.id === characterId) {
            const norm = normalizeTimelineId(msg.timelineId);
            if (norm === undefined) {
                hasBaseTimeline = true;
            } else {
                positiveIds.add(norm);
            }
        }
    }

    const sortedPositive = Array.from(positiveIds).sort((a, b) => a - b);
    if (hasBaseTimeline || sortedPositive.length === 0) {
        return [undefined, ...sortedPositive];
    }
    return sortedPositive;
}

/**
 * Returns the highest `timelineId` found across `characterId`'s messages in `interactionData`
 * (`undefined` when the character has never time-traveled).
 */
export function getMaxCharacterTimelineId(interactionData: InteractionData, characterId: string): number | undefined {
    const ids = getCharacterTimelineIds(interactionData, characterId);
    return ids[ids.length - 1];
}

// ─── Public API ────────────────────────────────────────────────────

/**
 * Flattens all location-specific message histories into a single,
 * chronologically sorted array. (Cached)
 */
export function getGlobalMessageHistory(
    interactionData: InteractionData,
    messageTypes?: messageType[],
    limit?: number,
    startingMessageId?: string
): HistoryMessage[] {
    const { globalHistory } = getTimelineCache(interactionData);

    let result = globalHistory;
    let copied = false;

    if (messageTypes && messageTypes.length > 0) {
        result = result.filter(msg => messageTypes.includes(msg.messageType));
        copied = true;
    }

    if (startingMessageId) {
        const startIdx = result.findIndex(m => m.id === startingMessageId);
        if (startIdx !== -1) {
            result = result.slice(startIdx);
            copied = true;
        }
    }

    if (limit !== undefined && limit > 0) {
        return result.slice(-limit);
    }

    return copied ? result : [...result];
}

/**
 * Gets the message history from a specific character's perspective.
 * Enforces both the `character.id` gate AND the message `timelineId` gate (`undefined` vs `> 0`).
 * Traces back the conversation thread using `parentMessageId` (including across `parentInteractionDataId` branches).
 * Handles convergence points by defining a strict search space gap. (CACHED)
 */
export function getLocalMessageHistory(
    interactionData: InteractionData,
    character: Character,
    messageTypes?: messageType[],
    limit?: number,
    timelineId?: number,
): HistoryMessage[] {
    const cache = getTimelineCache(interactionData);
    const { globalHistory, msgLocMap } = cache;
    if (globalHistory.length === 0) return [];

    const resolvedTimelineId = timelineId !== undefined
        ? normalizeTimelineId(timelineId)
        : getMaxCharacterTimelineId(interactionData, character.id);

    const cacheKey = getCharacterTimelineKey(character.id, resolvedTimelineId);

    // 1. Check cache for this character's (characterId, timelineId) thread
    let chain = cache.localHistoryCache.get(cacheKey);

    if (!chain) {
        // 2. Find the latest actor message for this specific (character.id, resolvedTimelineId)
        let charLatestMsg: HistoryMessage | undefined = undefined;
        for (let i = globalHistory.length - 1; i >= 0; i--) {
            const m = globalHistory[i];
            if (
                isActorMessage(m) &&
                m.character.id === character.id &&
                normalizeTimelineId(m.timelineId) === resolvedTimelineId
            ) {
                charLatestMsg = m;
                break;
            }
        }

        let startTip: HistoryMessage | undefined = globalHistory[globalHistory.length - 1];
        if (charLatestMsg) {
            const charLocId = msgLocMap.get(charLatestMsg.id);
            if (charLocId) {
                for (let i = globalHistory.length - 1; i >= 0; i--) {
                    if (msgLocMap.get(globalHistory[i].id) === charLocId) {
                        startTip = globalHistory[i];
                        break;
                    }
                }
            } else {
                startTip = charLatestMsg;
            }
        }

        const newChain: HistoryMessage[] = [];
        const visitedIds = new Set<string>();
        let currentMsg: HistoryMessage | undefined = startTip;
        let trackedTimelineId = resolvedTimelineId;

        while (currentMsg) {
            if (visitedIds.has(currentMsg.id)) break; // Circular reference protection
            visitedIds.add(currentMsg.id);
            newChain.push(currentMsg);

            if (isActorMessage(currentMsg) && currentMsg.character.id === character.id) {
                trackedTimelineId = normalizeTimelineId(currentMsg.timelineId);
            }

            // --- CONVERGENCE HANDLING ---
            if (currentMsg.isConverged) {
                // If this convergence message belongs to the perspective character and has a parentMessageId
                // in a parent InteractionData (from past_time_travel), trace directly into the parent branch!
                if (
                    isActorMessage(currentMsg) &&
                    currentMsg.character.id === character.id &&
                    currentMsg.parentMessageId &&
                    !getMessageById(interactionData, currentMsg.parentMessageId)
                ) {
                    const crossBranchParent = findMessageAcrossAncestors(interactionData, currentMsg.parentMessageId);
                    if (crossBranchParent) {
                        currentMsg = crossBranchParent.message;
                        trackedTimelineId = normalizeTimelineId(currentMsg.timelineId);
                        continue;
                    }
                }

                const currentLocId = msgLocMap.get(currentMsg.id);
                const globalIdx = globalHistory.findIndex(m => m.id === currentMsg?.id);

                // Trace back to the target perspective satisfying BOTH character.id AND timelineId gate
                // (or stepping down from trackedTimelineId to trackedTimelineId - 1 / undefined if currentMsg is the character's own time-jump convergence)
                let prevCharIdx = -1;
                const steppedDownTimelineId =
                    trackedTimelineId !== undefined && trackedTimelineId > 1
                        ? trackedTimelineId - 1
                        : undefined;

                for (let i = globalIdx - 1; i >= 0; i--) {
                    const candidate = globalHistory[i];
                    if (!isActorMessage(candidate) || candidate.character.id !== character.id) continue;
                    const candTimeline = normalizeTimelineId(candidate.timelineId);
                    if (
                        candTimeline === trackedTimelineId ||
                        (isActorMessage(currentMsg) && currentMsg.character.id === character.id && candTimeline === steppedDownTimelineId)
                    ) {
                        prevCharIdx = i;
                        trackedTimelineId = candTimeline;
                        break;
                    }
                }

                const searchSpaceStart = prevCharIdx !== -1 ? prevCharIdx + 1 : 0;
                const searchSpaceEnd = globalIdx - 1;

                let predecessor: HistoryMessage | undefined = undefined;

                if (currentLocId && searchSpaceEnd >= searchSpaceStart) {
                    for (let i = searchSpaceEnd; i >= searchSpaceStart; i--) {
                        if (msgLocMap.get(globalHistory[i].id) === currentLocId) {
                            predecessor = globalHistory[i];
                            break;
                        }
                    }
                }

                if (!predecessor) {
                    if (prevCharIdx !== -1) {
                        predecessor = globalHistory[prevCharIdx];
                    } else if (searchSpaceEnd >= searchSpaceStart) {
                        predecessor = globalHistory[searchSpaceEnd];
                    }
                }

                currentMsg = predecessor;

            // --- STANDARD CHAIN REACTION (Including Cross-Branch Ancestor Lookup) ---
            } else if (currentMsg.parentMessageId) {
                const parentInfo = findMessageAcrossAncestors(interactionData, currentMsg.parentMessageId);
                currentMsg = parentInfo?.message;
                if (currentMsg && isActorMessage(currentMsg) && currentMsg.character.id === character.id) {
                    trackedTimelineId = normalizeTimelineId(currentMsg.timelineId);
                }
            } else {
                currentMsg = undefined;
            }
        }

        // Reverse to make it chronological (oldest to newest)
        newChain.reverse();
        chain = newChain;

        // 3. Store in cache
        cache.localHistoryCache.set(cacheKey, chain);
    }

    // 4. Apply filters
    let filteredHistory = chain;
    let copied = false;
    if (messageTypes && messageTypes.length > 0) {
        filteredHistory = chain.filter(msg => messageTypes.includes(msg.messageType));
        copied = true;
    }

    if (limit !== undefined && limit > 0) {
        return filteredHistory.slice(-limit);
    }

    return copied ? filteredHistory : [...filteredHistory];
}

export function getLatestLocalLocationMessageHistory(
    interactionData: InteractionData,
    messageTypes?: messageType[],
    limit?: number
): HistoryMessage[] {
    const { globalHistory, msgLocMap } = getTimelineCache(interactionData);
    if (globalHistory.length === 0) return [];

    // 1. Find the current location based on the absolute latest global message
    const latestMsg = globalHistory[globalHistory.length - 1];
    const currentLocId = msgLocMap.get(latestMsg.id);
    if (!currentLocId) return [];

    // 2. Get and sort the history for this specific location
    const locationHistory = interactionData.interactionHistories?.[currentLocId] || [];
    let sortedMessages = [...locationHistory].sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);

    if (messageTypes && messageTypes.length > 0) {
        sortedMessages = sortedMessages.filter(msg => messageTypes.includes(msg.messageType));
    }

    // 3. Find the "arrival boundary" (the latest actor message sent by ANY current participant)
    const participantIds = new Set(interactionData.participants.map(p => p.id));
    let arrivalIndex = -1;

    for (let i = sortedMessages.length - 1; i >= 0; i--) {
        const msg = sortedMessages[i];
        if (isActorMessage(msg) && participantIds.has(msg.character.id)) {
            arrivalIndex = i;
            break;
        }
    }

    // 4. Slice everything BEFORE the arrival boundary (the pre-arrival context)
    const preArrivalHistory = arrivalIndex > 0 ? sortedMessages.slice(0, arrivalIndex) : [];

    if (limit !== undefined && limit > 0) return preArrivalHistory.slice(-limit);

    return preArrivalHistory;
}

/**
 * Gets all messages from a specific location, sorted chronologically.
 */
export function getLocationMessageHistory(
    interactionData: InteractionData,
    locationId: string,
    messageTypes?: messageType[],
    limit?: number
): HistoryMessage[] {
    const messages = interactionData.interactionHistories?.[locationId] || [];

    let sortedMessages = [...messages].sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);

    if (messageTypes && messageTypes.length > 0) {
        sortedMessages = sortedMessages.filter(msg => messageTypes.includes(msg.messageType));
    }

    if (limit !== undefined && limit > 0) {
        return sortedMessages.slice(-limit);
    }

    return sortedMessages;
}

/**
 * Finds the chronological index of a message in the global flattened history. (Cached)
 */
export function getGlobalMessageIndex(interactionData: InteractionData, messageId: string): number {
    const { globalHistory } = getTimelineCache(interactionData);
    return globalHistory.findIndex(m => m.id === messageId);
}

/**
 * Checks if a message is the absolute latest message in the entire session. (Cached)
 */
export function isLatestGlobalMessage(interactionData: InteractionData, messageId: string): boolean {
    const { globalHistory } = getTimelineCache(interactionData);
    if (globalHistory.length === 0) return false;
    return globalHistory[globalHistory.length - 1].id === messageId;
}

/**
 * Gets all messages that occurred *after* a specific message in the global timeline. (Cached)
 */
export function getMessagesAfter(interactionData: InteractionData, messageId: string): HistoryMessage[] {
    const { globalHistory } = getTimelineCache(interactionData);
    const index = globalHistory.findIndex(m => m.id === messageId);

    if (index === -1) return [];
    return globalHistory.slice(index + 1);
}

/**
 * Determines if a specific message is visible to a character based on message type and targeting.
 */
export function isMessageVisibleTo(msg: HistoryMessage, characterId: string, timelineId?: number): boolean {
    if (msg.messageType === 'chat' || msg.messageType === 'applicationProgrammingInterface') {
        return true;
    }
    const normTimeline = normalizeTimelineId(timelineId);
    if (msg.messageType === 'whisper') {
        const whisper = msg as WhisperMessage;
        if (whisper.character.id === characterId && normalizeTimelineId(whisper.timelineId) === normTimeline) {
            return true;
        }
        return (whisper.targetCharacterIds || []).some(rawTargetId => {
            const parsed = parseCharacterTimelineKey(rawTargetId);
            if (parsed.characterId !== characterId) return false;
            if (parsed.explicitBaseTimeline || parsed.timelineId !== undefined) {
                return parsed.timelineId === normTimeline;
            }
            return true;
        });
    }
    if (msg.messageType === 'tool') {
        if (msg.character.id !== characterId) return false;
        if (normalizeTimelineId(msg.timelineId) !== normTimeline) {
            return false;
        }
        return true;
    }
    return false;
}

/**
 * Gets the message history from a specific character's perspective.
 * Automatically filters out messages produced while the character was unconscious,
 * filters out other characters' messages that aren't visible to the current character,
 * and applies message type and limit constraints.
 */
export function getPerspectiveMessageHistory(
    interactionData: InteractionData,
    character: Character,
    messageTypes?: messageType[],
    limit?: number,
    timelineId?: number,
): HistoryMessage[] {
    // Fetch the full local history first to accurately track unconscious state chronologically
    const fullLocalHistory = getLocalMessageHistory(
        interactionData,
        character,
        undefined,
        undefined,
        timelineId,
    );

    const normTimeline = normalizeTimelineId(timelineId);
    let isCurrentlyUnconscious = false;

    const filtered: HistoryMessage[] = [];

    for (const msg of fullLocalHistory) {
        const isSelf =
            isActorMessage(msg) &&
            msg.character.id === character.id &&
            normalizeTimelineId(msg.timelineId) === normTimeline;

        if (isSelf) {
            // Update unconscious state based on the character's own messages
            isCurrentlyUnconscious =
                msg.unconsciousDuration !== undefined && msg.unconsciousDuration > 0;
        } else if (isCurrentlyUnconscious) {
            // Skip other characters' messages while the perspective character is unconscious
            continue;
        }

        // Filter out non-self messages that aren't visible to the character
        if (!isSelf && !isMessageVisibleTo(msg, character.id, timelineId)) {
            continue;
        }

        // Apply message type filter
        if (messageTypes && messageTypes.length > 0 && !messageTypes.includes(msg.messageType)) {
            continue;
        }

        filtered.push(msg);
    }

    if (limit !== undefined && limit > 0) {
        return filtered.slice(-limit);
    }

    return filtered;
}