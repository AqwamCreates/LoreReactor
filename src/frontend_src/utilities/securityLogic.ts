// src/frontend_src/utilities/securityLogic.ts

import { v4 as uuidv4 } from 'uuid';
import type { Character, InteractionData, Location } from '../types';
import { characterPerspectiveMessageTypes } from '../dictionaries/messageTypes';
import {
    getCurrentLocationId,
    getLatestLocationMessage,
    getEarliestLocationMessage,
    getReachableLocations,
    isLocationOwner,
    matchesCharacterBinding,
    findLocationByRegularExpression,
} from './locationLogic';
import {
    getLatestTransportMessage,
    getEarliestTransportMessage,
    getTransportCurrentLocationId,
    isTransportOwner,
} from './transportLogic';
import { findLatestMessageFromInteractionData } from './timelineLogic';

// ─── Locked & Unlocked State Lookups ───────────────────────────────

export function isLocationLocked(interactionData: InteractionData, locationId: string): boolean {
    return getLatestLocationMessage(interactionData, locationId)?.isLocked === true;
}

export function isLocationUnlocked(interactionData: InteractionData, locationId: string): boolean {
    return getLatestLocationMessage(interactionData, locationId)?.isLocked !== true;
}

export function getLatestLockedLocations(interactionData: InteractionData): Record<string, boolean> {
    const locks: Record<string, boolean> = {};
    const locations = interactionData.locations || [];
    if (locations.length === 0) return locks;

    for (const loc of locations) {
        if (isLocationLocked(interactionData, loc.id)) {
            locks[loc.id] = true;
        }
    }
    return locks;
}

export function getLatestUnlockedLocations(interactionData: InteractionData): Record<string, boolean> {
    const unlocked: Record<string, boolean> = {};
    const locations = interactionData.locations || [];
    if (locations.length === 0) return unlocked;

    for (const loc of locations) {
        if (isLocationUnlocked(interactionData, loc.id)) {
            unlocked[loc.id] = true;
        }
    }
    return unlocked;
}

export function isTransportLocked(interactionData: InteractionData, transportId: string): boolean {
    return getLatestTransportMessage(interactionData, transportId)?.isLocked === true;
}

export function isTransportUnlocked(interactionData: InteractionData, transportId: string): boolean {
    return getLatestTransportMessage(interactionData, transportId)?.isLocked !== true;
}

export function getLatestLockedTransports(interactionData: InteractionData): Record<string, boolean> {
    const locks: Record<string, boolean> = {};
    const transports = interactionData.transports || [];
    if (transports.length === 0) return locks;

    for (const transport of transports) {
        if (isTransportLocked(interactionData, transport.id)) {
            locks[transport.id] = true;
        }
    }
    return locks;
}

export function getLatestUnlockedTransports(interactionData: InteractionData): Record<string, boolean> {
    const unlocked: Record<string, boolean> = {};
    const transports = interactionData.transports || [];
    if (transports.length === 0) return unlocked;

    for (const transport of transports) {
        if (isTransportUnlocked(interactionData, transport.id)) {
            unlocked[transport.id] = true;
        }
    }
    return unlocked;
}

// ─── Active Lock UUID Resolution ───────────────────────────────────

export function getLocationPhysicalLockIds(interactionData: InteractionData, locationId: string): string[] {
    const latestLocMsg = getLatestLocationMessage(interactionData, locationId);
    return latestLocMsg?.physicallockIds ? [...latestLocMsg.physicallockIds] : [];
}

export function getLocationRemoteLockIds(interactionData: InteractionData, locationId: string): string[] {
    const latestLocMsg = getLatestLocationMessage(interactionData, locationId);
    return latestLocMsg?.remotelockIds ? [...latestLocMsg.remotelockIds] : [];
}

export function doesLocationHaveLocks(interactionData: InteractionData, locationId: string): boolean {
    return (
        getLocationPhysicalLockIds(interactionData, locationId).length > 0 ||
        getLocationRemoteLockIds(interactionData, locationId).length > 0
    );
}

export function getTransportPhysicalLockIds(interactionData: InteractionData, transportId: string): string[] {
    const latestTransMsg = getLatestTransportMessage(interactionData, transportId);
    return latestTransMsg?.physicallockIds ? [...latestTransMsg.physicallockIds] : [];
}

export function getTransportRemoteLockIds(interactionData: InteractionData, transportId: string): string[] {
    const latestTransMsg = getLatestTransportMessage(interactionData, transportId);
    return latestTransMsg?.remotelockIds ? [...latestTransMsg.remotelockIds] : [];
}

export function doesTransportHaveLocks(interactionData: InteractionData, transportId: string): boolean {
    return (
        getTransportPhysicalLockIds(interactionData, transportId).length > 0 ||
        getTransportRemoteLockIds(interactionData, transportId).length > 0
    );
}

// ─── Entity Active & Historical (Dead + Active) Lock Helpers ───────

export function getEntityActivePhysicalLockIds(interactionData: InteractionData, entityId: string): string[] {
    const isLoc = interactionData.locations?.some(l => l.id === entityId);
    if (isLoc) return getLocationPhysicalLockIds(interactionData, entityId);
    const isTrans = interactionData.transports?.some(t => t.id === entityId);
    if (isTrans) return getTransportPhysicalLockIds(interactionData, entityId);
    const locLocks = getLocationPhysicalLockIds(interactionData, entityId);
    return locLocks.length > 0 ? locLocks : getTransportPhysicalLockIds(interactionData, entityId);
}

export function getEntityActiveRemoteLockIds(interactionData: InteractionData, entityId: string): string[] {
    const isLoc = interactionData.locations?.some(l => l.id === entityId);
    if (isLoc) return getLocationRemoteLockIds(interactionData, entityId);
    const isTrans = interactionData.transports?.some(t => t.id === entityId);
    if (isTrans) return getTransportRemoteLockIds(interactionData, entityId);
    const locLocks = getLocationRemoteLockIds(interactionData, entityId);
    return locLocks.length > 0 ? locLocks : getTransportRemoteLockIds(interactionData, entityId);
}

export function getEntityHistoricalPhysicalLockIds(interactionData: InteractionData, entityId: string): Set<string> {
    const set = new Set<string>();
    for (const msg of (interactionData.locationHistories?.[entityId] || [])) {
        if (msg.physicallockIds) {
            for (const id of msg.physicallockIds) set.add(id);
        }
    }
    for (const msg of (interactionData.transportHistories?.[entityId] || [])) {
        if (msg.physicallockIds) {
            for (const id of msg.physicallockIds) set.add(id);
        }
    }
    return set;
}

export function getEntityHistoricalRemoteLockIds(interactionData: InteractionData, entityId: string): Set<string> {
    const set = new Set<string>();
    for (const msg of (interactionData.locationHistories?.[entityId] || [])) {
        if (msg.remotelockIds) {
            for (const id of msg.remotelockIds) set.add(id);
        }
    }
    for (const msg of (interactionData.transportHistories?.[entityId] || [])) {
        if (msg.remotelockIds) {
            for (const id of msg.remotelockIds) set.add(id);
        }
    }
    return set;
}

export function getAllHistoricalPhysicalLockIds(interactionData: InteractionData): Set<string> {
    const set = new Set<string>();
    for (const msgs of Object.values(interactionData.locationHistories || {})) {
        for (const msg of msgs) {
            if (msg.physicallockIds) {
                for (const id of msg.physicallockIds) set.add(id);
            }
        }
    }
    for (const msgs of Object.values(interactionData.transportHistories || {})) {
        for (const msg of msgs) {
            if (msg.physicallockIds) {
                for (const id of msg.physicallockIds) set.add(id);
            }
        }
    }
    return set;
}

export function getAllHistoricalRemoteLockIds(interactionData: InteractionData): Set<string> {
    const set = new Set<string>();
    for (const msgs of Object.values(interactionData.locationHistories || {})) {
        for (const msg of msgs) {
            if (msg.remotelockIds) {
                for (const id of msg.remotelockIds) set.add(id);
            }
        }
    }
    for (const msgs of Object.values(interactionData.transportHistories || {})) {
        for (const msg of msgs) {
            if (msg.remotelockIds) {
                for (const id of msg.remotelockIds) set.add(id);
            }
        }
    }
    return set;
}

// ─── Character Held Key UUID Resolution ────────────────────────────

export function getCharacterPhysicalKeyIds(
    interactionData: InteractionData,
    character: Character,
    ...timelineArg: [timelineId?: number]
): string[] | undefined {
    const latestMsg = findLatestMessageFromInteractionData(
        interactionData,
        character,
        characterPerspectiveMessageTypes,
        ...timelineArg,
    )?.message;

    if (latestMsg && latestMsg.physicalKeyIds !== undefined) {
        return latestMsg.physicalKeyIds;
    }

    // Fallback to initial owner bindings from the earliest seeded LocationMessage / TransportMessage
    const initialKeys = new Set<string>();
    for (const loc of (interactionData.locations || [])) {
        if (isLocationOwner(character, loc, timelineArg[0])) {
            const earliestLocMsg = getEarliestLocationMessage(interactionData, loc.id);
            for (const lockId of (earliestLocMsg?.physicallockIds || [])) {
                initialKeys.add(lockId);
            }
        }
    }
    for (const transport of (interactionData.transports || [])) {
        if (isTransportOwner(character, transport, timelineArg[0])) {
            const earliestTransMsg = getEarliestTransportMessage(interactionData, transport.id);
            for (const lockId of (earliestTransMsg?.physicallockIds || [])) {
                initialKeys.add(lockId);
            }
        }
    }

    return initialKeys.size > 0 ? Array.from(initialKeys) : undefined;
}

export function getCharacterRemoteKeyIds(
    interactionData: InteractionData,
    character: Character,
    ...timelineArg: [timelineId?: number]
): string[] | undefined {
    const latestMsg = findLatestMessageFromInteractionData(
        interactionData,
        character,
        characterPerspectiveMessageTypes,
        ...timelineArg,
    )?.message;

    if (latestMsg && latestMsg.remoteKeyIds !== undefined) {
        return latestMsg.remoteKeyIds;
    }

    // Fallback to initial owner bindings from the earliest seeded LocationMessage / TransportMessage
    const initialKeys = new Set<string>();
    for (const loc of (interactionData.locations || [])) {
        if (isLocationOwner(character, loc, timelineArg[0])) {
            const earliestLocMsg = getEarliestLocationMessage(interactionData, loc.id);
            for (const lockId of (earliestLocMsg?.remotelockIds || [])) {
                initialKeys.add(lockId);
            }
        }
    }
    for (const transport of (interactionData.transports || [])) {
        if (isTransportOwner(character, transport, timelineArg[0])) {
            const earliestTransMsg = getEarliestTransportMessage(interactionData, transport.id);
            for (const lockId of (earliestTransMsg?.remotelockIds || [])) {
                initialKeys.add(lockId);
            }
        }
    }

    return initialKeys.size > 0 ? Array.from(initialKeys) : undefined;
}

// ─── Proximity Checks for Physical Locks ───────────────────────────

export function isLocationPhysicallyAccessibleForLocking(
    interactionData: InteractionData,
    character: Character,
    locationId: string,
    messageText?: string,
    timelineId?: number,
): boolean {
    const currentLocationId = getCurrentLocationId(interactionData, character, timelineId);
    if (currentLocationId === locationId) return true;

    const locations = interactionData.locations || [];
    const structurallyReachable = getReachableLocations(locations, currentLocationId, messageText);
    return structurallyReachable.some(loc => loc.id === locationId);
}

export function isTransportPhysicallyAccessibleForLocking(
    interactionData: InteractionData,
    character: Character,
    transportId: string,
    timelineId?: number,
): boolean {
    const currentLocationId = getCurrentLocationId(interactionData, character, timelineId);
    const transportLocationId = getTransportCurrentLocationId(interactionData, transportId);
    return Boolean(currentLocationId && transportLocationId && currentLocationId === transportLocationId);
}

// ─── Location Lock Toggle Permissions (Remote First, Physical Second) ─

export function canCharacterToggleLocationRemoteLock(
    interactionData: InteractionData,
    character: Character,
    locationId: string,
    overrideRemoteKeyIds?: string[],
    timelineId?: number,
): boolean {
    const remoteLockIds = getLocationRemoteLockIds(interactionData, locationId);
    if (remoteLockIds.length === 0) return false;

    const characterRemoteKeys = overrideRemoteKeyIds ?? getCharacterRemoteKeyIds(interactionData, character, timelineId);
    if (!characterRemoteKeys || characterRemoteKeys.length === 0) return false;

    const keySet = new Set(characterRemoteKeys);
    return remoteLockIds.some(lockId => keySet.has(lockId));
}

export function canCharacterToggleLocationPhysicalLock(
    interactionData: InteractionData,
    character: Character,
    locationId: string,
    messageText?: string,
    overridePhysicalKeyIds?: string[],
    timelineId?: number,
): boolean {
    if (!isLocationPhysicallyAccessibleForLocking(interactionData, character, locationId, messageText, timelineId)) {
        return false;
    }

    const physicalLockIds = getLocationPhysicalLockIds(interactionData, locationId);
    const remoteLockIds = getLocationRemoteLockIds(interactionData, locationId);

    // Rule 2: If no locks exist at all on the location, keys are not required
    if (physicalLockIds.length === 0 && remoteLockIds.length === 0) {
        return true;
    }

    // Rule 1: Locks exist on the location; at least 1 matching physical key is required
    if (physicalLockIds.length === 0) return false;

    const characterPhysicalKeys = overridePhysicalKeyIds ?? getCharacterPhysicalKeyIds(interactionData, character, timelineId);
    if (!characterPhysicalKeys || characterPhysicalKeys.length === 0) return false;

    const keySet = new Set(characterPhysicalKeys);
    return physicalLockIds.some(lockId => keySet.has(lockId));
}

export function canCharacterToggleLocationLock(
    interactionData: InteractionData,
    character: Character,
    locationId: string,
    messageText?: string,
    overridePhysicalKeyIds?: string[],
    overrideRemoteKeyIds?: string[],
    timelineId?: number,
): boolean {
    // Remote key takes priority before checking physical key
    return (
        canCharacterToggleLocationRemoteLock(interactionData, character, locationId, overrideRemoteKeyIds, timelineId) ||
        canCharacterToggleLocationPhysicalLock(interactionData, character, locationId, messageText, overridePhysicalKeyIds, timelineId)
    );
}

// ─── Transport Lock Toggle Permissions (Remote First, Physical Second) ─

export function canCharacterToggleTransportRemoteLock(
    interactionData: InteractionData,
    character: Character,
    transportId: string,
    overrideRemoteKeyIds?: string[],
    timelineId?: number,
): boolean {
    const remoteLockIds = getTransportRemoteLockIds(interactionData, transportId);
    if (remoteLockIds.length === 0) return false;

    const characterRemoteKeys = overrideRemoteKeyIds ?? getCharacterRemoteKeyIds(interactionData, character, timelineId);
    if (!characterRemoteKeys || characterRemoteKeys.length === 0) return false;

    const keySet = new Set(characterRemoteKeys);
    return remoteLockIds.some(lockId => keySet.has(lockId));
}

export function canCharacterToggleTransportPhysicalLock(
    interactionData: InteractionData,
    character: Character,
    transportId: string,
    overridePhysicalKeyIds?: string[],
    timelineId?: number,
): boolean {
    if (!isTransportPhysicallyAccessibleForLocking(interactionData, character, transportId, timelineId)) {
        return false;
    }

    const physicalLockIds = getTransportPhysicalLockIds(interactionData, transportId);
    const remoteLockIds = getTransportRemoteLockIds(interactionData, transportId);

    // Rule 2: If no locks exist at all on the transport, keys are not required
    if (physicalLockIds.length === 0 && remoteLockIds.length === 0) {
        return true;
    }

    // Rule 1: Locks exist on the transport; at least 1 matching physical key is required
    if (physicalLockIds.length === 0) return false;

    const characterPhysicalKeys = overridePhysicalKeyIds ?? getCharacterPhysicalKeyIds(interactionData, character, timelineId);
    if (!characterPhysicalKeys || characterPhysicalKeys.length === 0) return false;

    const keySet = new Set(characterPhysicalKeys);
    return physicalLockIds.some(lockId => keySet.has(lockId));
}

export function canCharacterToggleTransportLock(
    interactionData: InteractionData,
    character: Character,
    transportId: string,
    overridePhysicalKeyIds?: string[],
    overrideRemoteKeyIds?: string[],
    timelineId?: number,
): boolean {
    // Remote key takes priority before checking physical key
    return (
        canCharacterToggleTransportRemoteLock(interactionData, character, transportId, overrideRemoteKeyIds, timelineId) ||
        canCharacterToggleTransportPhysicalLock(interactionData, character, transportId, overridePhysicalKeyIds, timelineId)
    );
}

// ─── Owner Lock Modification Permissions & UUID Lock Mutations ─────

export function canCharacterModifyLocationLock(
    interactionData: InteractionData,
    character: Character,
    locationId: string,
    lockType: 'physical' | 'remote',
    messageText?: string,
    timelineId?: number,
): boolean {
    const location = interactionData.locations?.find(l => l.id === locationId);
    if (!isLocationOwner(character, location, timelineId)) return false;

    if (lockType === 'physical') {
        return isLocationPhysicallyAccessibleForLocking(interactionData, character, locationId, messageText, timelineId);
    }
    return true;
}

export function canCharacterModifyTransportLock(
    interactionData: InteractionData,
    character: Character,
    transportId: string,
    lockType: 'physical' | 'remote',
    timelineId?: number,
): boolean {
    const transport = interactionData.transports?.find(t => t.id === transportId);
    if (!isTransportOwner(character, transport, timelineId)) return false;

    if (lockType === 'physical') {
        return isTransportPhysicallyAccessibleForLocking(interactionData, character, transportId, timelineId);
    }
    return true;
}

export function addLockUuid(existingLockIds: string[] | undefined): {
    updatedLockIds: string[];
    newLockId: string;
} {
    const newLockId = uuidv4();
    const current = existingLockIds ? [...existingLockIds] : [];
    current.push(newLockId);
    return {
        updatedLockIds: current,
        newLockId,
    };
}

export function removeLockUuid(
    existingLockIds: string[] | undefined,
    lockIdToRemove: string
): string[] {
    if (!existingLockIds || existingLockIds.length === 0) return [];
    return existingLockIds.filter(id => id !== lockIdToRemove);
}

export function getReachableLocationsByCharacter(
    interactionData: InteractionData,
    character: Character,
    messageText?: string,
    ...timelineArg: [timelineId?: number]
): Location[] {
    const currentLocationId = getCurrentLocationId(interactionData, character, ...timelineArg);
    const locations = interactionData.locations || [];
    const structurallyReachable = getReachableLocations(locations, currentLocationId, messageText);
    const unlockedLocations = getLatestUnlockedLocations(interactionData);

    return structurallyReachable.filter(location => {
        if (!matchesCharacterBinding(location.characterIdBindings, character.id, timelineArg[0])) {
            return false;
        }
        return Boolean(unlockedLocations[location.id]);
    });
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