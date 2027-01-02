// src/frontend_src/utilities/initialPlacementLogic.ts

import type { InteractionData, Inventory, LocationMessage, Character, InteractionMessage } from '../types';
import { parseCharacterTimelineKey } from './timelineLogic';
import { cloneLocationHistories, sampleLocationForCharacter } from './locationLogic';
import { v4 as uuidv4 } from 'uuid';
import { characterPerspectiveMessageTypes } from '../dictionaries/messageTypes';
import { weightedSample } from './randomSampling';
import { createMessage } from './messageLogic';
import { getEffectiveCharacterStatistic } from './characterLogic';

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
            const charPool = remaining.map(c => ({
                item: c,
                weight: Math.max(0, getEffectiveCharacterStatistic(c, 'initiativeWeight', interactionData.profile)),
            }));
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