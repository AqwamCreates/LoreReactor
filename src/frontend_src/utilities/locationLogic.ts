// src/frontend_src/utilities/locationLogic.ts

import { v4 as uuidv4 } from 'uuid';
import type { Character, InteractionData, Inventory, Location, InteractionMessage, LocationMessage } from '../types';
import {
    findLatestMessage,
    createMessage,
    getCharacterTimelineInstances,
    type CharacterTimelineInstance,
} from './messageLogic';
import { doesRegularExpressionMatch } from './triggerLogic';
import { weightedSample } from './characterRealismLogic';
import { characterPerspectiveMessageTypes } from '../dictionaries/messageTypes';
import { getLatestUnlockedLocations } from './securityLogic';
import {
    getMaxCharacterTimelineId,
    normalizeTimelineId,
    getCharacterTimelineKey,
    parseCharacterTimelineKey,
} from './timelineLogic';

function matchesCharacterBinding(
    bindings: string[] | undefined,
    characterId: string,
    timelineId?: number,
): boolean {
    if (!bindings || bindings.length === 0) return true;
    const normTimeline = normalizeTimelineId(timelineId);
    const instanceKey = getCharacterTimelineKey(characterId, normTimeline);

    return bindings.some(rawBinding => {
        if (rawBinding === instanceKey || rawBinding === characterId) return true;
        const parsed = parseCharacterTimelineKey(rawBinding);
        if (parsed.characterId !== characterId) return false;
        if (parsed.explicitBaseTimeline || parsed.timelineId !== undefined) {
            return parsed.timelineId === normTimeline;
        }
        return true;
    });
}

function sampleRandomItems<T>(items: T[], count: number): T[] {
    if (count <= 0 || items.length === 0) return [];
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy.slice(0, count);
}

function normalizePositiveKeyCount(rawVal: number | boolean | undefined): number {
    if (typeof rawVal === 'boolean') return rawVal ? 1 : 0;
    if (typeof rawVal === 'number' && !Number.isNaN(rawVal)) {
        const truncated = Math.trunc(rawVal);
        return truncated > 0 ? truncated : 0;
    }
    return 0;
}

export function cloneLocationHistories(
    locationHistories: Record<string, LocationMessage[]> | undefined,
): Record<string, LocationMessage[]> {
    if (!locationHistories) return {};
    const cloned: Record<string, LocationMessage[]> = {};
    for (const [locId, msgs] of Object.entries(locationHistories)) {
        if (Array.isArray(msgs)) {
            cloned[locId] = msgs.map(m => ({ ...m }));
        }
    }
    return cloned;
}

export function sliceLocationHistoriesUpToTimestamp(
    locationHistories: Record<string, LocationMessage[]> | undefined,
    cutoffTimestamp: number,
    options?: { inclusive?: boolean },
): Record<string, LocationMessage[]> {
    if (!locationHistories) return {};
    const inclusive = options?.inclusive ?? true;
    const sliced: Record<string, LocationMessage[]> = {};
    for (const [locId, msgs] of Object.entries(locationHistories)) {
        if (!Array.isArray(msgs)) continue;
        const kept = msgs.filter(m =>
            inclusive
                ? m.firstCreatedTimestamp <= cutoffTimestamp
                : m.firstCreatedTimestamp < cutoffTimestamp,
        );
        if (kept.length > 0) {
            sliced[locId] = kept.map(m => ({ ...m }));
        }
    }
    return sliced;
}

export function getCurrentLocationId(
    interactionData: InteractionData,
    character: Character,
    timelineId?: number,
): string | undefined {
    return findLatestMessage(interactionData, character, characterPerspectiveMessageTypes, timelineId)?.locationId;
}

export function getCurrentLocation(
    interactionData: InteractionData,
    character: Character,
    timelineId?: number,
): Location | undefined {
    const locationId = getCurrentLocationId(interactionData, character, timelineId);
    if (!locationId || !interactionData.locations) return undefined;
    return interactionData.locations.find(l => l.id === locationId);
}

export function getCoLocatedParticipantInstances(
    interactionData: InteractionData,
    character: Character,
    timelineId?: number,
): CharacterTimelineInstance[] {
    const targetTimelineId = timelineId !== undefined
        ? normalizeTimelineId(timelineId)
        : getMaxCharacterTimelineId(interactionData, character.id);
    const locationId = getCurrentLocationId(interactionData, character, targetTimelineId);
    if (!locationId) return [];

    const instances = getCharacterTimelineInstances(interactionData);
    return instances.filter(inst => {
        if (inst.character.id === character.id && inst.timelineId === targetTimelineId) return false;
        return getCurrentLocationId(interactionData, inst.character, inst.timelineId) === locationId;
    });
}

export function getCoLocatedParticipants(
    interactionData: InteractionData,
    character: Character,
    timelineId?: number,
): Character[] {
    const coLocatedInstances = getCoLocatedParticipantInstances(interactionData, character, timelineId);
    const coLocatedMap = new Map<string, Character>();

    for (const inst of coLocatedInstances) {
        coLocatedMap.set(inst.character.id, inst.character);
    }

    return Array.from(coLocatedMap.values());
}

export function getCoLocatedProtagonists(
    interactionData: InteractionData,
    character: Character,
    timelineId?: number,
): Character[] {
    const targetTimelineId = timelineId !== undefined
        ? normalizeTimelineId(timelineId)
        : getMaxCharacterTimelineId(interactionData, character.id);
    const locationId = getCurrentLocationId(interactionData, character, targetTimelineId);
    if (!locationId) return [];
    const protagIds = new Set(
        (interactionData.protagonistIds || []).map(id => parseCharacterTimelineKey(id).characterId)
    );
    return interactionData.participants.filter(p => {
        if (!protagIds.has(p.id)) return false;
        const protagMaxTimeline = getMaxCharacterTimelineId(interactionData, p.id);
        if (p.id === character.id && protagMaxTimeline === targetTimelineId) return false;
        return getCurrentLocationId(interactionData, p, protagMaxTimeline) === locationId;
    });
}

export function getLatestLocationMessage(interactionData: InteractionData, locationId: string): LocationMessage | undefined {
    const history = interactionData.locationHistories?.[locationId];
    if (!history || history.length === 0) return undefined;

    let latest: LocationMessage | undefined = undefined;
    for (const msg of history) {
        if (!latest || msg.firstCreatedTimestamp >= latest.firstCreatedTimestamp) {
            latest = msg;
        }
    }
    return latest;
}

export function getEarliestLocationMessage(interactionData: InteractionData, locationId: string): LocationMessage | undefined {
    const history = interactionData.locationHistories?.[locationId];
    if (!history || history.length === 0) return undefined;

    let earliest: LocationMessage | undefined = undefined;
    for (const msg of history) {
        if (!earliest || msg.firstCreatedTimestamp < earliest.firstCreatedTimestamp) {
            earliest = msg;
        }
    }
    return earliest;
}

// ─── Reachability Logic ────────────────────────────────────────────

export function getReachableLocations(locations: Location[], currentLocationId: string | undefined, messageText?: string): Location[] {
    const currentLocation = locations.find(l => l.id === currentLocationId);
    if (!currentLocation) {
        return locations;
    }

    return locations.filter(location => {
        if (location.id === currentLocationId) return false;
        const targetHasBindings = !!(location.locationIdBindings && location.locationIdBindings.length > 0);
        if (!targetHasBindings) return true;

        const isBound = location.locationIdBindings!.includes(currentLocation.id) ||
                        (currentLocation.locationIdBindings?.includes(location.id) ?? false);
        if (!isBound) return false;

        const trigger = location.locationIdBindingRegularExpressionTriggers?.[currentLocation.id] ||
                        currentLocation.locationIdBindingRegularExpressionTriggers?.[location.id];
        if (!trigger) return true;
        if (!messageText) return false;

        return doesRegularExpressionMatch(trigger, messageText);
    });
}

export function getReachableLocationsByCharacter(
    interactionData: InteractionData,
    character: Character,
    messageText?: string,
    timelineId?: number,
): Location[] {
    const currentLocationId = getCurrentLocationId(interactionData, character, timelineId);
    const locations = interactionData.locations || [];
    const structurallyReachable = getReachableLocations(locations, currentLocationId, messageText);
    const unlockedLocations = getLatestUnlockedLocations(interactionData);

    return structurallyReachable.filter(location => {
        if (!matchesCharacterBinding(location.characterIdBindings, character.id, timelineId)) {
            return false;
        }
        return Boolean(unlockedLocations[location.id]);
    });
}

export function findLocationByRegularExpression(
    locations: Location[],
    text: string,
    character: Character,
    timelineId?: number,
): Location | undefined {
    if (!text || !locations.length) return undefined;
    for (const loc of locations) {
        const triggers = loc.regularExpressionActivationTriggers;
        if (!triggers || triggers.length === 0) continue;
        if (!matchesCharacterBinding(loc.characterIdBindings, character.id, timelineId)) continue;
        for (const t of triggers) {
            if (t.trigger && doesRegularExpressionMatch(t.trigger, text)) return loc;
        }
    }
    return undefined;
}

export function findReachableLocationByRegularExpression(
    interactionData: InteractionData,
    text: string,
    character: Character,
    timelineId?: number,
): Location | undefined {
    if (!text) return undefined;
    const reachable = getReachableLocationsByCharacter(interactionData, character, text, timelineId);
    return findLocationByRegularExpression(reachable, text, character, timelineId);
}

export function computeMovementCost(
    fromLocationId: string | undefined,
    toLocationId: string,
    locations: Location[],
): number {
    if (!fromLocationId || fromLocationId === toLocationId) return 0;

    const fromLoc = locations.find(l => l.id === fromLocationId);
    const toLoc = locations.find(l => l.id === toLocationId);

    const explicitFromTo = fromLoc?.locationIdDistances?.[toLocationId];
    if (explicitFromTo !== undefined && explicitFromTo >= 0) return explicitFromTo;

    const explicitToFrom = toLoc?.locationIdDistances?.[fromLocationId];
    if (explicitToFrom !== undefined && explicitToFrom >= 0) return explicitToFrom;

    return 1;
}

// ─── Consolidated Location Sampling ──────────────────────────────

export function sampleLocationForCharacter(
    locations: Location[],
    character: Character,
    options?: {
        enforceBindings?: boolean;
        probabilities?: Record<string, number> | null;
        timelineId?: number;
    },
): Location | undefined {
    if (!locations || locations.length === 0) return undefined;

    const eligible = options?.enforceBindings
        ? locations.filter(loc => matchesCharacterBinding(loc.characterIdBindings, character.id, options?.timelineId))
        : locations;

    const instanceKey = getCharacterTimelineKey(character.id, options?.timelineId);

    const pool = eligible
        .map(loc => {
            const charWeight =
                loc.characterWeights?.[instanceKey] ??
                loc.characterWeights?.[character.id];
            const baseWeight = charWeight !== undefined ? charWeight : (loc.globalWeight || 0);
            const dmProb = options?.probabilities?.[loc.id] ?? 1;
            const finalWeight = Math.max(0, baseWeight) * Math.max(0, dmProb);
            return { item: loc, weight: finalWeight };
        })
        .filter(entry => entry.weight > 0);

    return weightedSample(pool) ?? undefined;
}

export function assignInitialLocationsIfNeeded(interactionData: InteractionData): InteractionData {
    const locations = interactionData.locations;
    if (!locations || locations.length === 0) return interactionData;

    const allParticipantIds = new Set<string>();
    for (const id of (interactionData.protagonistIds || [])) {
        allParticipantIds.add(parseCharacterTimelineKey(id).characterId);
    }
    for (const p of interactionData.participants) allParticipantIds.add(p.id);

    const updatedHistories = { ...interactionData.interactionHistories };
    const updatedLocationHistories = cloneLocationHistories(interactionData.locationHistories);
    const events = interactionData.events || [];
    let changed = false;
    let sequenceTime = Date.now();

    // 1. Seed initial LocationMessages for any location that doesn't have one yet
    for (const loc of locations) {
        const existingForLoc = updatedLocationHistories[loc.id];
        const hasHistory = Boolean(existingForLoc && existingForLoc.length > 0);
        if (!hasHistory) {
            sequenceTime++;
            const hasOwners = Boolean(loc.ownerIdBindings && loc.ownerIdBindings.length > 0);
            const initialPhysicalLockIds = hasOwners ? [uuidv4()] : undefined;
            const initialRemoteLockIds = hasOwners ? [uuidv4()] : undefined;

            const seededPhysicalKeyIds: string[] = [];
            const seededRemoteKeyIds: string[] = [];
            const seededInventory: Inventory = {};

            for (const ev of events) {
                // Pre-populate physical keys from positive physicalKeyChange for this location
                const physCount = normalizePositiveKeyCount(ev.physicalKeyChange?.[loc.id]);
                if (physCount > 0) {
                    const sampledFromLocks = initialPhysicalLockIds
                        ? sampleRandomItems(initialPhysicalLockIds, physCount)
                        : [];
                    seededPhysicalKeyIds.push(...sampledFromLocks);
                    const remainingToGenerate = physCount - sampledFromLocks.length;
                    for (let i = 0; i < remainingToGenerate; i++) {
                        seededPhysicalKeyIds.push(uuidv4());
                    }
                }

                // Pre-populate remote keys from positive remoteKeyChange for this location
                const remCount = normalizePositiveKeyCount(ev.remoteKeyChange?.[loc.id]);
                if (remCount > 0) {
                    const sampledFromLocks = initialRemoteLockIds
                        ? sampleRandomItems(initialRemoteLockIds, remCount)
                        : [];
                    seededRemoteKeyIds.push(...sampledFromLocks);
                    const remainingToGenerate = remCount - sampledFromLocks.length;
                    for (let i = 0; i < remainingToGenerate; i++) {
                        seededRemoteKeyIds.push(uuidv4());
                    }
                }

                // Pre-populate inventory items from positive inventoryChange for events bound to this location
                // (or unbound events when no transportIdBindings are specified)
                const hasTransportBindings = Boolean(ev.transportIdBindings && ev.transportIdBindings.length > 0);
                const matchesLocationBinding = !ev.locationIdBindings || ev.locationIdBindings.length === 0
                    ? !hasTransportBindings
                    : ev.locationIdBindings.includes(loc.id);

                if (matchesLocationBinding && ev.inventoryChange) {
                    for (const [itemKey, rawVal] of Object.entries(ev.inventoryChange)) {
                        if (typeof rawVal === 'number' && !Number.isNaN(rawVal) && rawVal > 0) {
                            const prevNum = typeof seededInventory[itemKey] === 'number' ? (seededInventory[itemKey] as number) : 0;
                            seededInventory[itemKey] = prevNum + rawVal;
                        } else if (typeof rawVal === 'string' && rawVal.trim().length > 0) {
                            seededInventory[itemKey] = rawVal;
                        }
                    }
                }
            }

            const locMsg: LocationMessage = {
                id: uuidv4(),
                isLocked: false,
                ...(initialPhysicalLockIds ? { physicallockIds: initialPhysicalLockIds } : {}),
                ...(initialRemoteLockIds ? { remotelockIds: initialRemoteLockIds } : {}),
                ...(Object.keys(seededInventory).length > 0 ? { inventory: seededInventory } : {}),
                ...(seededPhysicalKeyIds.length > 0 ? { physicalKeyIds: seededPhysicalKeyIds } : {}),
                ...(seededRemoteKeyIds.length > 0 ? { remoteKeyIds: seededRemoteKeyIds } : {}),
                firstCreatedTimestamp: sequenceTime,
                lastUpdatedTimestamp: sequenceTime,
            };

            updatedLocationHistories[loc.id] = [locMsg];
            changed = true;
        }
    }

    // 2. Assign initial locations for participants without any valid location history
    const validLocationIds = new Set(locations.map(l => l.id));
    const hasAnyValidLocationHistory = (charId: string) =>
        Object.entries(updatedHistories).some(([locId, msgs]) =>
            validLocationIds.has(locId) &&
            msgs.some(m => m.character.id === charId && characterPerspectiveMessageTypes.includes(m.messageType))
        );

    const noHistoryAtAll = Array.from(allParticipantIds)
        .map(id => interactionData.participants.find(p => p.id === id))
        .filter((c): c is Character => !!c && !hasAnyValidLocationHistory(c.id));

    if (noHistoryAtAll.length > 0) {
        const remaining = [...noHistoryAtAll];
        while (remaining.length > 0) {
            sequenceTime++;
            const charPool = remaining.map(c => ({ item: c, weight: Math.max(0, c.initiativeWeight ?? 1) }));
            const picked = weightedSample(charPool) ?? remaining[0];
            const idx = remaining.indexOf(picked);
            if (idx !== -1) remaining.splice(idx, 1);

            const sampledLocation = sampleLocationForCharacter(locations, picked, { enforceBindings: true });
            if (sampledLocation) {
                if (!updatedHistories[sampledLocation.id]) updatedHistories[sampledLocation.id] = [];
                const allMsgs = Object.values(updatedHistories).flat().sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);
                const lastMessageId = allMsgs.length > 0 ? allMsgs[allMsgs.length - 1].id : null;

                const nextInteractionState: InteractionData = {
                    ...interactionData,
                    interactionHistories: updatedHistories,
                    locationHistories: updatedLocationHistories,
                };

                const initMsg = createMessage(picked, {
                    messageType: 'interaction',
                    parentMessageId: lastMessageId,
                    timestamp: sequenceTime,
                    interactionData: nextInteractionState,
                }) as InteractionMessage;

                updatedHistories[sampledLocation.id].push(initMsg);
                changed = true;
            }
        }
    }

    if (!changed) return interactionData;
    return {
        ...interactionData,
        interactionHistories: updatedHistories,
        locationHistories: updatedLocationHistories,
        lastUpdatedTimestamp: sequenceTime,
    };
}

export function isLocationOwner(
    character: Character,
    location: Location | undefined,
    timelineId?: number,
): boolean {
    if (!location?.ownerIdBindings || location.ownerIdBindings.length === 0) return false;
    return matchesCharacterBinding(location.ownerIdBindings, character.id, timelineId);
}