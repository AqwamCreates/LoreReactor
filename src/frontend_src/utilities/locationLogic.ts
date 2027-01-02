// src/frontend_src/utilities/locationLogic.ts

import type { Character, InteractionData, Location, LocationMessage } from '../types';
import { doesRegularExpressionMatch } from './triggerLogic';
import { characterPerspectiveMessageTypes } from '../dictionaries/messageTypes';
import {
    getMaxCharacterTimelineId,
    normalizeTimelineId,
    getCharacterTimelineKey,
    parseCharacterTimelineKey,
    findLatestMessageFromInteractionData,
    type CharacterTimelineInstance,
    getCharacterTimelineInstances,
    resolveTimelineId,
} from './timelineLogic';
import { weightedSample } from './randomSampling';

export function matchesCharacterBinding(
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
    ...timelineArg: [timelineId?: number]
): string | undefined {
    return findLatestMessageFromInteractionData(interactionData, character, characterPerspectiveMessageTypes, ...timelineArg)?.locationId;
}

export function getCurrentLocation(
    interactionData: InteractionData,
    character: Character,
    ...timelineArg: [timelineId?: number]
): Location | undefined {
    const locationId = getCurrentLocationId(interactionData, character, ...timelineArg);
    if (!locationId || !interactionData.locations) return undefined;
    return interactionData.locations.find(l => l.id === locationId);
}

export function getCoLocatedParticipantInstances(
    interactionData: InteractionData,
    character: Character,
    ...timelineArg: [timelineId?: number]
): CharacterTimelineInstance[] {
    const targetTimelineId = resolveTimelineId(interactionData, character.id, timelineArg);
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
    ...timelineArg: [timelineId?: number]
): Character[] {
    const coLocatedInstances = getCoLocatedParticipantInstances(interactionData, character, ...timelineArg);
    const coLocatedMap = new Map<string, Character>();

    for (const inst of coLocatedInstances) {
        coLocatedMap.set(inst.character.id, inst.character);
    }

    return Array.from(coLocatedMap.values());
}

export function getCoLocatedProtagonists(
    interactionData: InteractionData,
    character: Character,
    ...timelineArg: [timelineId?: number]
): Character[] {
    const targetTimelineId = resolveTimelineId(interactionData, character.id, timelineArg);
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

export function isLocationOwner(
    character: Character,
    location: Location | undefined,
    timelineId?: number,
): boolean {
    if (!location?.ownerIdBindings || location.ownerIdBindings.length === 0) return false;
    return matchesCharacterBinding(location.ownerIdBindings, character.id, timelineId);
}
