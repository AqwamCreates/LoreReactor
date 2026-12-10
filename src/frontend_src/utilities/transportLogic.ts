// src/frontend_src/utilities/transportLogic.ts

import type {
    Character,
    InteractionData,
    Transport,
    TransportMessage,
} from '../types';
import { getCurrentLocationId, isLocationOwner } from './locationLogic';
import {
    normalizeTimelineId,
    getCharacterTimelineKey,
    parseCharacterTimelineKey,
} from './timelineLogic';

function matchesCharacterBinding(
    bindings: string[] | undefined,
    characterId: string,
    timelineId?: number,
): boolean {
    if (!bindings || bindings.length === 0) return false;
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

// ─── Transport State & Location Lookups ────────────────────────────

export function getLatestTransportMessage(
    interactionData: InteractionData,
    transportId: string
): TransportMessage | undefined {
    const history = interactionData.transportHistory;
    if (!history || history.length === 0) return undefined;

    let latest: TransportMessage | undefined = undefined;
    for (const msg of history) {
        if (msg.transportId !== transportId) continue;
        if (!latest || msg.firstCreatedTimestamp >= latest.firstCreatedTimestamp) {
            latest = msg;
        }
    }
    return latest;
}

export function getTransportCurrentLocationId(
    interactionData: InteractionData,
    transportId: string
): string | undefined {
    return getLatestTransportMessage(interactionData, transportId)?.locationId;
}

export function getCoLocatedTransports(
    interactionData: InteractionData,
    character: Character,
    timelineId?: number,
): Transport[] {
    const charLocId = getCurrentLocationId(interactionData, character, timelineId);
    if (!charLocId || !interactionData.transports) return [];
    return interactionData.transports.filter(
        t => getTransportCurrentLocationId(interactionData, t.id) === charLocId
    );
}

export function isTransportOwner(
    character: Character,
    transport: Transport | undefined,
    timelineId?: number,
): boolean {
    if (!transport?.ownerIdBindings || transport.ownerIdBindings.length === 0) return false;
    return matchesCharacterBinding(transport.ownerIdBindings, character.id, timelineId);
}

// ─── Lazy Per-Second Energy Regeneration ───────────────────────────

export function getLiveTransportEnergy(
    interactionData: InteractionData,
    transport: Transport,
    now = Date.now()
): number {
    const latestMsg = getLatestTransportMessage(interactionData, transport.id);
    if (!latestMsg) return transport.maximumEnergy;

    const elapsedSeconds = Math.max(0, (now - latestMsg.firstCreatedTimestamp) / 1000);
    if (elapsedSeconds <= 0) {
        return Math.min(transport.maximumEnergy, Math.max(0, latestMsg.currentEnergy));
    }

    const parkedLocation = (interactionData.locations || []).find(l => l.id === latestMsg.locationId);
    const baseRate = transport.energyRegenerationRate ?? 0;
    const locMultiplier = parkedLocation?.transportIdEnergyRegenerationRateMultiplier?.[transport.id] ?? 1;
    const locFlatRate = parkedLocation?.transportIdEnergyRegenerationRate?.[transport.id] ?? 0;

    const effectiveRegenRate = (baseRate * locMultiplier) + locFlatRate;
    const regenerated = latestMsg.currentEnergy + (elapsedSeconds * effectiveRegenRate);

    return Math.min(transport.maximumEnergy, Math.max(0, regenerated));
}

// ─── Attached Transports, Capacity & Energy Cost ───────────────────

export function getAttachedTransports(
    interactionData: InteractionData,
    pullingTransport: Transport
): Transport[] {
    const latestMsg = getLatestTransportMessage(interactionData, pullingTransport.id);
    const attachedIds = latestMsg?.attachedTransportIds;
    if (!attachedIds || attachedIds.length === 0 || !interactionData.transports) {
        return [];
    }

    const transportMap = new Map<string, Transport>();
    for (const t of interactionData.transports) {
        transportMap.set(t.id, t);
    }

    const resolved: Transport[] = [];
    for (const id of attachedIds) {
        if (id === pullingTransport.id) continue;
        const found = transportMap.get(id);
        if (found) {
            resolved.push(found);
        }
    }
    return resolved;
}

export function getTotalTransportCapacity(
    interactionData: InteractionData,
    pullingTransport: Transport
): number {
    const attached = getAttachedTransports(interactionData, pullingTransport);
    let totalCapacity = Math.max(0, pullingTransport.capacity ?? 0);
    for (const t of attached) {
        totalCapacity += Math.max(0, t.capacity ?? 0);
    }
    return totalCapacity;
}

export function getTotalTransportEnergyConsumptionPerKm(
    interactionData: InteractionData,
    pullingTransport: Transport
): number {
    const attached = getAttachedTransports(interactionData, pullingTransport);
    let totalPerKm = Math.max(0, pullingTransport.energyConsumptionPerKilometer ?? 0);
    for (const t of attached) {
        totalPerKm += Math.max(0, t.energyConsumptionPerKilometer ?? 0);
    }
    return totalPerKm;
}

export function computeTransportEnergyCost(
    interactionData: InteractionData,
    pullingTransport: Transport,
    distanceKm: number
): number {
    if (distanceKm <= 0) return 0;
    return distanceKm * getTotalTransportEnergyConsumptionPerKm(interactionData, pullingTransport);
}

// ─── Randomized Initial Transport Spawning ─────────────────────────

function shuffleArray<T>(items: T[]): T[] {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

function pickRandomElement<T>(items: T[]): T | undefined {
    if (items.length === 0) return undefined;
    const idx = Math.floor(Math.random() * items.length);
    return items[idx];
}

export function assignInitialTransportsIfNeeded(interactionData: InteractionData): InteractionData {
    const transports = interactionData.transports;
    const locations = interactionData.locations;
    if (!transports || transports.length === 0 || !locations || locations.length === 0) {
        return interactionData;
    }

    const updatedTransportHistory: TransportMessage[] = [...(interactionData.transportHistory || [])];
    const existingTransportIds = new Set(updatedTransportHistory.map(m => m.transportId));

    const unspawnedTransports = transports.filter(t => !existingTransportIds.has(t.id));
    if (unspawnedTransports.length === 0) {
        return interactionData;
    }

    let sequenceTime = Date.now();
    const participantById = new Map<string, Character>();
    for (const p of interactionData.participants) {
        participantById.set(p.id, p);
    }

    const transportsByOwnerKey = new Map<string, Transport[]>();
    const unownedTransports: Transport[] = [];

    for (const transport of unspawnedTransports) {
        const validOwnerBindings = (transport.ownerIdBindings || []).filter(rawId =>
            participantById.has(parseCharacterTimelineKey(rawId).characterId)
        );
        if (validOwnerBindings.length > 0) {
            const chosenOwnerKey = pickRandomElement(validOwnerBindings)!;
            const list = transportsByOwnerKey.get(chosenOwnerKey) || [];
            list.push(transport);
            transportsByOwnerKey.set(chosenOwnerKey, list);
        } else {
            unownedTransports.push(transport);
        }
    }

    const buildInitialTransportMessage = (transport: Transport, locationId: string): TransportMessage => {
        sequenceTime++;
        const hasOwners = Boolean(transport.ownerIdBindings && transport.ownerIdBindings.length > 0);
        return {
            transportId: transport.id,
            locationId,
            currentEnergy: transport.maximumEnergy,
            isLocked: false,
            ...(hasOwners ? {
                physicallockIds: [transport.id],
                remotelockIds: [transport.id],
            } : {}),
            attachedTransportIds: [],
            firstCreatedTimestamp: sequenceTime,
            lastUpdatedTimestamp: sequenceTime,
        };
    };

    // 1. Spawn owned transports: 1 random transport at the owner's current location,
    //    and any remaining transports randomly across the locations owned by that character.
    for (const [ownerKey, ownedList] of transportsByOwnerKey.entries()) {
        const parsedOwner = parseCharacterTimelineKey(ownerKey);
        const owner = participantById.get(parsedOwner.characterId);
        const ownerTimelineId = parsedOwner.explicitBaseTimeline ? undefined : parsedOwner.timelineId;
        const shuffledOwned = shuffleArray(ownedList);
        const ownerCurrentLocId = owner ? getCurrentLocationId(interactionData, owner, ownerTimelineId) : undefined;
        const ownerLocations = owner
            ? locations.filter(l => isLocationOwner(owner, l, ownerTimelineId))
            : [];
        const fallbackLocationPool = ownerLocations.length > 0 ? ownerLocations : locations;

        shuffledOwned.forEach((transport, index) => {
            let targetLocationId: string | undefined;
            if (index === 0 && ownerCurrentLocId) {
                targetLocationId = ownerCurrentLocId;
            } else {
                targetLocationId = pickRandomElement(fallbackLocationPool)?.id;
            }

            if (!targetLocationId) {
                targetLocationId = pickRandomElement(locations)?.id;
            }

            if (targetLocationId) {
                updatedTransportHistory.push(buildInitialTransportMessage(transport, targetLocationId));
            }
        });
    }

    // 2. Spawn unowned transports at completely random locations
    for (const transport of unownedTransports) {
        const randomLoc = pickRandomElement(locations);
        if (randomLoc) {
            updatedTransportHistory.push(buildInitialTransportMessage(transport, randomLoc.id));
        }
    }

    return {
        ...interactionData,
        transportHistory: updatedTransportHistory,
        lastUpdatedTimestamp: sequenceTime,
    };
}