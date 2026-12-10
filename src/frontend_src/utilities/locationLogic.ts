// src/frontend_src/utilities/locationLogic.ts

import type { Character, InteractionData, Location, InteractionMessage, LocationMessage } from '../types';
import {
    findLatestMessage,
    createMessage,
    getCharacterTimelineInstances,
    type CharacterTimelineInstance,
} from './messageLogic';
import { doesRegularExpressionMatch } from './triggerLogic';
import { weightedSample } from './dynamicCharacterLogic';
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
    const history = interactionData.locationHistory;
    if (!history || history.length === 0) return undefined;

    let latest: LocationMessage | undefined = undefined;
    for (const msg of history) {
        if (msg.locationId !== locationId) continue;
        if (!latest || msg.firstCreatedTimestamp >= latest.firstCreatedTimestamp) {
            latest = msg;
        }
    }
    return latest;
}

// ─── Reachability Logic ────────────────────────────────────────────

export function getReachableLocations(locations: Location[], currentLocationId: string | undefined, messageText?: string): Location[] {
    const currentLocation = locations.find(l => l.id === currentLocationId);
    if (!currentLocation) return locations.filter(l => !l.locationIdBindings || l.locationIdBindings.length === 0);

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
    const updatedLocationHistory = [...(interactionData.locationHistory || [])];
    let changed = false;
    let sequenceTime = Date.now();

    // 1. Seed initial LocationMessages for any location that doesn't have one yet
    for (const loc of locations) {
        const hasHistory = updatedLocationHistory.some(msg => msg.locationId === loc.id);
        if (!hasHistory) {
            sequenceTime++;
            const hasOwners = Boolean(loc.ownerIdBindings && loc.ownerIdBindings.length > 0);

            const locMsg: LocationMessage = {
                locationId: loc.id,
                isLocked: false,
                ...(hasOwners ? {
                    physicallockIds: [loc.id],
                    remotelockIds: [loc.id],
                } : {}),
                firstCreatedTimestamp: sequenceTime,
                lastUpdatedTimestamp: sequenceTime,
            };

            updatedLocationHistory.push(locMsg);
            changed = true;
        }
    }

    // 2. Assign initial locations for participants without any message history
    const hasAnyActorHistory = (charId: string) =>
        Object.values(updatedHistories).some(msgs =>
            msgs.some(m => m.character.id === charId && characterPerspectiveMessageTypes.includes(m.messageType))
        );

    const noHistoryAtAll = Array.from(allParticipantIds)
        .map(id => interactionData.participants.find(p => p.id === id))
        .filter((c): c is Character => !!c && !hasAnyActorHistory(c.id));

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

                const nextInteractionState = {
                    ...interactionData,
                    interactionHistories: updatedHistories,
                    locationHistory: updatedLocationHistory,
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
        locationHistory: updatedLocationHistory,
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