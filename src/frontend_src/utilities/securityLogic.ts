// src/frontend_src/utilities/securityLogic.ts

import { v4 as uuidv4 } from 'uuid';
import type {
    Character,
    InteractionData,
    LocationMessage,
    TransportMessage,
} from '../types';
import { findLatestMessage } from './messageLogic';
import { characterPerspectiveMessageTypes } from '../dictionaries/messageTypes';
import {
    getCurrentLocationId,
    getLatestLocationMessage,
    getReachableLocations,
    isLocationOwner,
} from './locationLogic';
import {
    getLatestTransportMessage,
    getTransportCurrentLocationId,
    isTransportOwner,
} from './transportLogic';

// ─── Single-Pass History Map Builders ──────────────────────────────

function buildLatestLocationMessageMap(interactionData: InteractionData): Map<string, LocationMessage> {
    const map = new Map<string, LocationMessage>();
    const history = interactionData.locationHistory;
    if (!history || history.length === 0) return map;

    for (const msg of history) {
        const existing = map.get(msg.locationId);
        if (!existing || msg.firstCreatedTimestamp >= existing.firstCreatedTimestamp) {
            map.set(msg.locationId, msg);
        }
    }
    return map;
}

function buildLatestTransportMessageMap(interactionData: InteractionData): Map<string, TransportMessage> {
    const map = new Map<string, TransportMessage>();
    const history = interactionData.transportHistory;
    if (!history || history.length === 0) return map;

    for (const msg of history) {
        const existing = map.get(msg.transportId);
        if (!existing || msg.firstCreatedTimestamp >= existing.firstCreatedTimestamp) {
            map.set(msg.transportId, msg);
        }
    }
    return map;
}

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

    const latestMap = buildLatestLocationMessageMap(interactionData);
    for (const loc of locations) {
        if (latestMap.get(loc.id)?.isLocked === true) {
            locks[loc.id] = true;
        }
    }
    return locks;
}

export function getLatestUnlockedLocations(interactionData: InteractionData): Record<string, boolean> {
    const unlocked: Record<string, boolean> = {};
    const locations = interactionData.locations || [];
    if (locations.length === 0) return unlocked;

    const latestMap = buildLatestLocationMessageMap(interactionData);
    for (const loc of locations) {
        if (latestMap.get(loc.id)?.isLocked !== true) {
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

    const latestMap = buildLatestTransportMessageMap(interactionData);
    for (const transport of transports) {
        if (latestMap.get(transport.id)?.isLocked === true) {
            locks[transport.id] = true;
        }
    }
    return locks;
}

export function getLatestUnlockedTransports(interactionData: InteractionData): Record<string, boolean> {
    const unlocked: Record<string, boolean> = {};
    const transports = interactionData.transports || [];
    if (transports.length === 0) return unlocked;

    const latestMap = buildLatestTransportMessageMap(interactionData);
    for (const transport of transports) {
        if (latestMap.get(transport.id)?.isLocked !== true) {
            unlocked[transport.id] = true;
        }
    }
    return unlocked;
}

// ─── Active Lock UUID Resolution ───────────────────────────────────

export function getLocationPhysicalLockIds(interactionData: InteractionData, locationId: string): string[] {
    const latestLocMsg = getLatestLocationMessage(interactionData, locationId);
    if (latestLocMsg && latestLocMsg.physicallockIds !== undefined) {
        return latestLocMsg.physicallockIds;
    }

    const loc = interactionData.locations?.find(l => l.id === locationId);
    return loc?.ownerIdBindings?.length ? [locationId] : [];
}

export function getLocationRemoteLockIds(interactionData: InteractionData, locationId: string): string[] {
    const latestLocMsg = getLatestLocationMessage(interactionData, locationId);
    if (latestLocMsg && latestLocMsg.remotelockIds !== undefined) {
        return latestLocMsg.remotelockIds;
    }

    const loc = interactionData.locations?.find(l => l.id === locationId);
    return loc?.ownerIdBindings?.length ? [locationId] : [];
}

export function doesLocationHaveLocks(interactionData: InteractionData, locationId: string): boolean {
    return (
        getLocationPhysicalLockIds(interactionData, locationId).length > 0 ||
        getLocationRemoteLockIds(interactionData, locationId).length > 0
    );
}

export function getTransportPhysicalLockIds(interactionData: InteractionData, transportId: string): string[] {
    const latestTransMsg = getLatestTransportMessage(interactionData, transportId);
    if (latestTransMsg && latestTransMsg.physicallockIds !== undefined) {
        return latestTransMsg.physicallockIds;
    }

    const transport = interactionData.transports?.find(t => t.id === transportId);
    return transport?.ownerIdBindings?.length ? [transportId] : [];
}

export function getTransportRemoteLockIds(interactionData: InteractionData, transportId: string): string[] {
    const latestTransMsg = getLatestTransportMessage(interactionData, transportId);
    if (latestTransMsg && latestTransMsg.remotelockIds !== undefined) {
        return latestTransMsg.remotelockIds;
    }

    const transport = interactionData.transports?.find(t => t.id === transportId);
    return transport?.ownerIdBindings?.length ? [transportId] : [];
}

export function doesTransportHaveLocks(interactionData: InteractionData, transportId: string): boolean {
    return (
        getTransportPhysicalLockIds(interactionData, transportId).length > 0 ||
        getTransportRemoteLockIds(interactionData, transportId).length > 0
    );
}

// ─── Character Held Key UUID Resolution ────────────────────────────

export function getCharacterPhysicalKeyIds(interactionData: InteractionData, character: Character): string[] | undefined {
    const latestMsg = findLatestMessage(interactionData, character, characterPerspectiveMessageTypes)?.message;
    if (latestMsg) {
        return latestMsg.physicalKeyIds;
    }

    // Fallback to initial owner bindings if the character has no message history yet
    const initialKeys = new Set<string>();
    for (const loc of (interactionData.locations || [])) {
        if (loc.ownerIdBindings?.includes(character.id)) {
            initialKeys.add(loc.id);
        }
    }
    for (const transport of (interactionData.transports || [])) {
        if (transport.ownerIdBindings?.includes(character.id)) {
            initialKeys.add(transport.id);
        }
    }
    return initialKeys.size > 0 ? Array.from(initialKeys) : undefined;
}

export function getCharacterRemoteKeyIds(interactionData: InteractionData, character: Character): string[] | undefined {
    const latestMsg = findLatestMessage(interactionData, character, characterPerspectiveMessageTypes)?.message;
    if (latestMsg) {
        return latestMsg.remoteKeyIds;
    }

    // Fallback to initial owner bindings if the character has no message history yet
    const initialKeys = new Set<string>();
    for (const loc of (interactionData.locations || [])) {
        if (loc.ownerIdBindings?.includes(character.id)) {
            initialKeys.add(loc.id);
        }
    }
    for (const transport of (interactionData.transports || [])) {
        if (transport.ownerIdBindings?.includes(character.id)) {
            initialKeys.add(transport.id);
        }
    }
    return initialKeys.size > 0 ? Array.from(initialKeys) : undefined;
}

// ─── Proximity Checks for Physical Locks ───────────────────────────

export function isLocationPhysicallyAccessibleForLocking(
    interactionData: InteractionData,
    character: Character,
    locationId: string,
    messageText?: string
): boolean {
    const currentLocationId = getCurrentLocationId(interactionData, character);
    if (currentLocationId === locationId) return true;

    const locations = interactionData.locations || [];
    const structurallyReachable = getReachableLocations(locations, currentLocationId, messageText);
    return structurallyReachable.some(loc => loc.id === locationId);
}

export function isTransportPhysicallyAccessibleForLocking(
    interactionData: InteractionData,
    character: Character,
    transportId: string
): boolean {
    const currentLocationId = getCurrentLocationId(interactionData, character);
    const transportLocationId = getTransportCurrentLocationId(interactionData, transportId);
    return Boolean(currentLocationId && transportLocationId && currentLocationId === transportLocationId);
}

// ─── Location Lock Toggle Permissions (Remote First, Physical Second) ─

export function canCharacterToggleLocationRemoteLock(
    interactionData: InteractionData,
    character: Character,
    locationId: string,
    overrideRemoteKeyIds?: string[]
): boolean {
    const remoteLockIds = getLocationRemoteLockIds(interactionData, locationId);
    if (remoteLockIds.length === 0) return false;

    const characterRemoteKeys = overrideRemoteKeyIds ?? getCharacterRemoteKeyIds(interactionData, character);
    if (!characterRemoteKeys || characterRemoteKeys.length === 0) return false;

    const keySet = new Set(characterRemoteKeys);
    return remoteLockIds.some(lockId => keySet.has(lockId));
}

export function canCharacterToggleLocationPhysicalLock(
    interactionData: InteractionData,
    character: Character,
    locationId: string,
    messageText?: string,
    overridePhysicalKeyIds?: string[]
): boolean {
    if (!isLocationPhysicallyAccessibleForLocking(interactionData, character, locationId, messageText)) {
        return false;
    }

    const physicalLockIds = getLocationPhysicalLockIds(interactionData, locationId);
    const remoteLockIds = getLocationRemoteLockIds(interactionData, locationId);

    // Rule 2: If no locks exist at all on the location, keys are not required
    if (physicalLockIds.length === 0 && remoteLockIds.length === 0) {
        return true;
    }

    // Rule 1: Locks exist on the location; a matching physical key is required
    if (physicalLockIds.length === 0) return false;

    const characterPhysicalKeys = overridePhysicalKeyIds ?? getCharacterPhysicalKeyIds(interactionData, character);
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
    overrideRemoteKeyIds?: string[]
): boolean {
    // Remote key takes priority before checking physical key
    return (
        canCharacterToggleLocationRemoteLock(interactionData, character, locationId, overrideRemoteKeyIds) ||
        canCharacterToggleLocationPhysicalLock(interactionData, character, locationId, messageText, overridePhysicalKeyIds)
    );
}

// ─── Transport Lock Toggle Permissions (Remote First, Physical Second) ─

export function canCharacterToggleTransportRemoteLock(
    interactionData: InteractionData,
    character: Character,
    transportId: string,
    overrideRemoteKeyIds?: string[]
): boolean {
    const remoteLockIds = getTransportRemoteLockIds(interactionData, transportId);
    if (remoteLockIds.length === 0) return false;

    const characterRemoteKeys = overrideRemoteKeyIds ?? getCharacterRemoteKeyIds(interactionData, character);
    if (!characterRemoteKeys || characterRemoteKeys.length === 0) return false;

    const keySet = new Set(characterRemoteKeys);
    return remoteLockIds.some(lockId => keySet.has(lockId));
}

export function canCharacterToggleTransportPhysicalLock(
    interactionData: InteractionData,
    character: Character,
    transportId: string,
    overridePhysicalKeyIds?: string[]
): boolean {
    if (!isTransportPhysicallyAccessibleForLocking(interactionData, character, transportId)) {
        return false;
    }

    const physicalLockIds = getTransportPhysicalLockIds(interactionData, transportId);
    const remoteLockIds = getTransportRemoteLockIds(interactionData, transportId);

    // Rule 2: If no locks exist at all on the transport, keys are not required
    if (physicalLockIds.length === 0 && remoteLockIds.length === 0) {
        return true;
    }

    // Rule 1: Locks exist on the transport; a matching physical key is required
    if (physicalLockIds.length === 0) return false;

    const characterPhysicalKeys = overridePhysicalKeyIds ?? getCharacterPhysicalKeyIds(interactionData, character);
    if (!characterPhysicalKeys || characterPhysicalKeys.length === 0) return false;

    const keySet = new Set(characterPhysicalKeys);
    return physicalLockIds.some(lockId => keySet.has(lockId));
}

export function canCharacterToggleTransportLock(
    interactionData: InteractionData,
    character: Character,
    transportId: string,
    overridePhysicalKeyIds?: string[],
    overrideRemoteKeyIds?: string[]
): boolean {
    // Remote key takes priority before checking physical key
    return (
        canCharacterToggleTransportRemoteLock(interactionData, character, transportId, overrideRemoteKeyIds) ||
        canCharacterToggleTransportPhysicalLock(interactionData, character, transportId, overridePhysicalKeyIds)
    );
}

// ─── Owner Lock Modification Permissions & UUID Lock Mutations ─────

export function canCharacterModifyLocationLock(
    interactionData: InteractionData,
    character: Character,
    locationId: string,
    lockType: 'physical' | 'remote',
    messageText?: string
): boolean {
    const location = interactionData.locations?.find(l => l.id === locationId);
    if (!isLocationOwner(character, location)) return false;

    if (lockType === 'physical') {
        return isLocationPhysicallyAccessibleForLocking(interactionData, character, locationId, messageText);
    }
    return true;
}

export function canCharacterModifyTransportLock(
    interactionData: InteractionData,
    character: Character,
    transportId: string,
    lockType: 'physical' | 'remote'
): boolean {
    const transport = interactionData.transports?.find(t => t.id === transportId);
    if (!isTransportOwner(character, transport)) return false;

    if (lockType === 'physical') {
        return isTransportPhysicallyAccessibleForLocking(interactionData, character, transportId);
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