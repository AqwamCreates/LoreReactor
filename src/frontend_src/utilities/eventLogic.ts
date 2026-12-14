// src/frontend_src/utilities/eventLogic.ts

import { v4 as uuidv4 } from 'uuid';
import type {
    Event,
    InteractionData,
    Inventory,
    RegularExpressionTrigger,
} from '../types';
import {
    doesRegularExpressionMatch,
    getFilteredIndices,
    isExclusionActiveOrdered,
} from './triggerLogic';
import {
    getEntityActivePhysicalLockIds,
    getEntityActiveRemoteLockIds,
    getEntityHistoricalPhysicalLockIds,
    getEntityHistoricalRemoteLockIds,
    getAllHistoricalPhysicalLockIds,
    getAllHistoricalRemoteLockIds,
} from './securityLogic';

// ─── Types ──────────────────────────────────────────────────────────

export interface EventEvaluationInput {
    events: Event[];
    characterIdArray: string[];
    textContentArray: string[];
    locationIdArray?: (string | undefined)[];
    transportIdArray?: (string[] | string | undefined)[];
    selectedCharacterId: string;
    protagonistIds: string[];
    currentLocationId: string | undefined;
    currentTransportIds?: string[];
    currentTransportId?: string | undefined;
    sensitivityMultiplier?: number;
}

export interface EventEvaluationResult {
    /** All events currently latched (activated and not yet reset by a deactivation trigger). */
    latchedEvents: Event[];
    /**
     * Leaf latched events where any parent event in `eventIdBindings` is replaced by its active child event(s).
     * If two or more child events from the same parent are latched, all of those child events are included.
     */
    activeLeafEvents: Event[];
    /** Events that transitioned from unlatched -> latched during the latest turn window (for one-shot state mutations). */
    newlyTriggeredEvents: Event[];
    /** Map of eventId -> message index where it most recently latched. */
    lastActivatedAtIndex: Map<string, number>;
}

export interface CharacterEventMutableState {
    inventory: Inventory;
    currentTools?: Record<string, boolean>;
    physicalKeyIds?: string[];
    remoteKeyIds?: string[];
}

// ─── Trigger & Transport Helpers ────────────────────────────────────

function normalizeTransportIds(
    entry: string[] | string | undefined,
    fallbackIds: string[],
): string[] {
    if (entry === undefined) return fallbackIds;
    if (Array.isArray(entry)) return entry;
    return entry ? [entry] : [];
}

function doesTransportBindingMatch(
    transportIdBindings: string[] | undefined,
    activeTransportIds: string[],
): boolean {
    if (!transportIdBindings || transportIdBindings.length === 0) return true;
    if (!activeTransportIds || activeTransportIds.length === 0) return false;
    return transportIdBindings.some(tid => activeTransportIds.includes(tid));
}

function doesTriggerListMatchAtStep(
    triggers: RegularExpressionTrigger[] | undefined,
    sliceCharIds: string[],
    sliceTexts: string[],
    stepIndex: number,
    selectedCharacterId: string,
    protagonistIds: string[],
    sensitivityMultiplier = 1,
): boolean {
    if (!triggers || triggers.length === 0) return false;

    for (const trigger of triggers) {
        if (!trigger.trigger) continue;

        const eligibleIndices = getFilteredIndices(
            sliceCharIds,
            selectedCharacterId,
            trigger.context || 'global',
            trigger.target || 'everyone',
            protagonistIds,
        );

        if (!eligibleIndices.includes(stepIndex)) continue;

        const textAtStep = sliceTexts[stepIndex] ?? '';
        if (doesRegularExpressionMatch(trigger.trigger, textAtStep, sensitivityMultiplier)) {
            return true;
        }
    }

    return false;
}

function getLatestTurnWindowStartIndex(
    characterIdArray: string[],
    selectedCharacterId: string,
): number {
    const length = characterIdArray.length;
    if (length === 0) return 0;

    // Walk backward from the end to find the start of the latest message burst since this character's prior turn.
    // If the character themselves authored the very last message, that message index (length - 1) is the window.
    const endIndex = length - 1;
    if (characterIdArray[endIndex] === selectedCharacterId) {
        return endIndex;
    }

    for (let i = endIndex - 1; i >= 0; i--) {
        if (characterIdArray[i] === selectedCharacterId) {
            return i + 1;
        }
    }

    return 0;
}

// ─── 5-Gate Latch / Cooldown State Machine ──────────────────────────

/**
 * Evaluates all events chronologically across the visible message timeline.
 *
 * Gate order for each candidate event (matching `Event` & `RawEvent` in `types.ts`):
 *   1. `eventIdBindings` gate (parent prerequisite event must currently be latched)
 *   2. `locationIdBindings` gate (location must match)
 *   3. `transportIdBindings` gate (transport must match)
 *   4. `characterIdBindings` gate (character must match)
 *   5. Activation & Exclusion regex triggers
 *
 * Once an event activates, it latches so it cannot repeatedly activate on subsequent messages
 * until its deactivation trigger matches and resets (unlatches) it.
 */
export function evaluateEventsForCharacter(input: EventEvaluationInput): EventEvaluationResult {
    const {
        events,
        characterIdArray,
        textContentArray,
        locationIdArray,
        transportIdArray,
        selectedCharacterId,
        protagonistIds,
        currentLocationId,
        currentTransportIds,
        currentTransportId,
        sensitivityMultiplier = 1,
    } = input;

    if (!events || events.length === 0) {
        return {
            latchedEvents: [],
            activeLeafEvents: [],
            newlyTriggeredEvents: [],
            lastActivatedAtIndex: new Map(),
        };
    }

    const effectiveCurrentTransportIds: string[] = currentTransportIds
        ? currentTransportIds
        : (currentTransportId ? [currentTransportId] : []);

    const latchedEventIds = new Set<string>();
    const lastActivatedAtIndex = new Map<string, number>();
    const firedAtStepByEventId = new Map<string, number>();

    const checkGatesBeforeRegex = (
        event: Event,
        stepLocationId: string | undefined,
        stepTransportIds: string[],
    ): boolean => {
        // Gate 1: eventIdBindings (causal prerequisite gate)
        if (event.eventIdBindings && event.eventIdBindings.length > 0) {
            const hasLatchedParent = event.eventIdBindings.some(parentId => latchedEventIds.has(parentId));
            if (!hasLatchedParent) return false;
        }

        // Gate 2: locationIdBindings (spatial gate)
        if (event.locationIdBindings && event.locationIdBindings.length > 0) {
            if (!stepLocationId || !event.locationIdBindings.includes(stepLocationId)) {
                return false;
            }
        }

        // Gate 3: transportIdBindings (transport gate)
        if (!doesTransportBindingMatch(event.transportIdBindings, stepTransportIds)) {
            return false;
        }

        // Gate 4: characterIdBindings (participant gate)
        if (event.characterIdBindings && event.characterIdBindings.length > 0) {
            if (!event.characterIdBindings.includes(selectedCharacterId)) {
                return false;
            }
        }

        return true;
    };

    const messageCount = textContentArray.length;

    // Handle events that have no activation triggers (always active when gates 1-4 pass and not excluded)
    if (messageCount === 0) {
        let added = true;
        while (added) {
            added = false;
            for (const event of events) {
                if (latchedEventIds.has(event.id)) continue;
                if (!checkGatesBeforeRegex(event, currentLocationId, effectiveCurrentTransportIds)) continue;

                const hasActivationTriggers = Boolean(
                    event.regularExpressionActivationTriggers?.some(t => t.trigger)
                );
                if (!hasActivationTriggers) {
                    latchedEventIds.add(event.id);
                    lastActivatedAtIndex.set(event.id, 0);
                    firedAtStepByEventId.set(event.id, 0);
                    added = true;
                }
            }
        }
    }

    // Step chronologically through the message history
    for (let step = 0; step < messageCount; step++) {
        const sliceCharIds = characterIdArray.slice(0, step + 1);
        const sliceTexts = textContentArray.slice(0, step + 1);
        const stepLocationId = locationIdArray ? (locationIdArray[step] ?? currentLocationId) : currentLocationId;
        const stepTransportIds = transportIdArray
            ? normalizeTransportIds(transportIdArray[step], effectiveCurrentTransportIds)
            : effectiveCurrentTransportIds;

        // 1. Deactivation / Unlatch pass for already-latched events:
        //    Deactivation resets the latch so the event can be activated again on a later message.
        for (const event of events) {
            if (!latchedEventIds.has(event.id)) continue;

            const hasDeactivationTriggers = Boolean(
                event.regularExpressionDeactivationTriggers?.some(t => t.trigger)
            );
            if (!hasDeactivationTriggers) continue;

            const deactivatedAtStep = doesTriggerListMatchAtStep(
                event.regularExpressionDeactivationTriggers,
                sliceCharIds,
                sliceTexts,
                step,
                selectedCharacterId,
                protagonistIds,
                1,
            );

            if (deactivatedAtStep) {
                latchedEventIds.delete(event.id);
            }
        }

        // 2. Activation pass (fixed-point loop so parent -> child event chains can unlock in order):
        let addedInStep = true;
        while (addedInStep) {
            addedInStep = false;

            for (const event of events) {
                if (latchedEventIds.has(event.id)) continue;

                // Gates 1 -> 2 -> 3 -> 4
                if (!checkGatesBeforeRegex(event, stepLocationId, stepTransportIds)) continue;

                // Gate 5: Regex Activation & Exclusion Triggers
                const isExcluded = isExclusionActiveOrdered(
                    event.regularExpressionExclusionActivationTriggers,
                    event.regularExpressionExclusionDeactivationTriggers,
                    sliceCharIds,
                    sliceTexts,
                    selectedCharacterId,
                    protagonistIds,
                    '',
                    sensitivityMultiplier,
                );
                if (isExcluded) continue;

                const hasActivationTriggers = Boolean(
                    event.regularExpressionActivationTriggers?.some(t => t.trigger)
                );

                const activatedAtStep = hasActivationTriggers
                    ? doesTriggerListMatchAtStep(
                        event.regularExpressionActivationTriggers,
                        sliceCharIds,
                        sliceTexts,
                        step,
                        selectedCharacterId,
                        protagonistIds,
                        sensitivityMultiplier,
                    )
                    : true;

                if (!activatedAtStep) continue;

                // If the same message also matches a deactivation trigger, it fires at this step
                // and immediately unlatches afterwards, or stays latched until a future deactivation.
                latchedEventIds.add(event.id);
                lastActivatedAtIndex.set(event.id, step);
                firedAtStepByEventId.set(event.id, step);
                addedInStep = true;
            }
        }
    }

    // Filter latched events by current location, transport, & character bindings at the present moment
    const currentlyValidLatchedIds = new Set<string>();
    for (const event of events) {
        if (!latchedEventIds.has(event.id)) continue;
        if (event.locationIdBindings && event.locationIdBindings.length > 0) {
            if (!currentLocationId || !event.locationIdBindings.includes(currentLocationId)) {
                continue;
            }
        }
        if (!doesTransportBindingMatch(event.transportIdBindings, effectiveCurrentTransportIds)) {
            continue;
        }
        if (event.characterIdBindings && event.characterIdBindings.length > 0) {
            if (!event.characterIdBindings.includes(selectedCharacterId)) {
                continue;
            }
        }
        currentlyValidLatchedIds.add(event.id);
    }

    const latchedEvents = events.filter(e => currentlyValidLatchedIds.has(e.id));

    // Leaf-Node Resolution:
    // Any latched parent event that has at least one latched child event is superseded by its child event(s).
    // If two or more child events of the same parent are latched, all of those child events remain active.
    const supersededParentIds = new Set<string>();
    for (const event of latchedEvents) {
        if (event.eventIdBindings && event.eventIdBindings.length > 0) {
            for (const parentId of event.eventIdBindings) {
                if (parentId !== event.id && currentlyValidLatchedIds.has(parentId)) {
                    supersededParentIds.add(parentId);
                }
            }
        }
    }

    const activeLeafEvents = latchedEvents.filter(e => !supersededParentIds.has(e.id));

    // Newly triggered events in the latest turn window (prior to generating the new message)
    const turnWindowStart = getLatestTurnWindowStartIndex(characterIdArray, selectedCharacterId);
    const newlyTriggeredEvents = events.filter(e => {
        const firedStep = firedAtStepByEventId.get(e.id);
        if (firedStep === undefined) return false;
        if (messageCount === 0) return true;
        return firedStep >= turnWindowStart;
    });

    return {
        latchedEvents,
        activeLeafEvents,
        newlyTriggeredEvents,
        lastActivatedAtIndex,
    };
}

// ─── Random Sampling Helpers for Lock/Key Changes ───────────────────

function sampleRandomElements<T>(pool: T[], count: number): T[] {
    if (count <= 0 || pool.length === 0) return [];
    const copy = [...pool];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy.slice(0, count);
}

function normalizeKeyDelta(rawVal: number | boolean | undefined): number {
    if (typeof rawVal === 'boolean') return rawVal ? 1 : -1;
    if (typeof rawVal === 'number' && !Number.isNaN(rawVal)) return Math.trunc(rawVal);
    return 0;
}

function applyKeyChangeMap(
    keyChangeMap: Record<string, number | boolean>,
    heldKeysSet: Set<string>,
    interactionData: InteractionData | undefined,
    lockKind: 'physical' | 'remote',
): boolean {
    let mutated = false;

    for (const [entityId, rawVal] of Object.entries(keyChangeMap)) {
        const delta = normalizeKeyDelta(rawVal);
        if (delta === 0) continue;

        if (delta > 0) {
            // N > 0: Sample up to N active locks on the target Location/Transport not yet held by the character.
            // If fewer than N unheld locks exist (or 0 locks exist), generate random uuidv4() keys for the remainder.
            const activeLocks = interactionData
                ? (lockKind === 'physical'
                    ? getEntityActivePhysicalLockIds(interactionData, entityId)
                    : getEntityActiveRemoteLockIds(interactionData, entityId))
                : [];

            const unheldActiveLocks = activeLocks.filter(lockId => !heldKeysSet.has(lockId));
            const sampledLocks = sampleRandomElements(unheldActiveLocks, delta);

            for (const lockId of sampledLocks) {
                heldKeysSet.add(lockId);
                mutated = true;
            }

            const remainingToGenerate = delta - sampledLocks.length;
            for (let i = 0; i < remainingToGenerate; i++) {
                heldKeysSet.add(uuidv4());
                mutated = true;
            }
        } else {
            // N < 0: Remove up to |N| keys at random.
            // 1. First match against all active + dead/historical locks for this Location/Transport.
            // 2. If fewer than |N| keys match, fallback to orphan keys (held keys that do not match ANY lock in history).
            const removeCount = Math.abs(delta);
            const heldKeysArray = Array.from(heldKeysSet);
            if (heldKeysArray.length === 0) continue;

            if (interactionData) {
                const entityHistoricalLocks = lockKind === 'physical'
                    ? getEntityHistoricalPhysicalLockIds(interactionData, entityId)
                    : getEntityHistoricalRemoteLockIds(interactionData, entityId);

                const matchingEntityKeys = heldKeysArray.filter(k => entityHistoricalLocks.has(k));
                const sampledEntityKeysToRemove = sampleRandomElements(matchingEntityKeys, removeCount);

                for (const k of sampledEntityKeysToRemove) {
                    heldKeysSet.delete(k);
                    mutated = true;
                }

                const remainingToRemove = removeCount - sampledEntityKeysToRemove.length;
                if (remainingToRemove > 0) {
                    const allKnownHistoryLocks = lockKind === 'physical'
                        ? getAllHistoricalPhysicalLockIds(interactionData)
                        : getAllHistoricalRemoteLockIds(interactionData);

                    const orphanKeys = Array.from(heldKeysSet).filter(k => !allKnownHistoryLocks.has(k));
                    const sampledOrphansToRemove = sampleRandomElements(orphanKeys, remainingToRemove);

                    for (const k of sampledOrphansToRemove) {
                        heldKeysSet.delete(k);
                        mutated = true;
                    }
                }
            } else {
                // Fallback when interactionData is not provided
                const sampledToRemove = sampleRandomElements(heldKeysArray, removeCount);
                for (const k of sampledToRemove) {
                    heldKeysSet.delete(k);
                    mutated = true;
                }
            }
        }
    }

    return mutated;
}

// ─── Processing Stage: Apply Event Mutations to Character State ─────

export function applyEventsToCharacterState(
    eventsToApply: Event[],
    state: CharacterEventMutableState,
    interactionData?: InteractionData,
): {
    inventory: Inventory;
    currentTools?: Record<string, boolean>;
    physicalKeyIds?: string[];
    remoteKeyIds?: string[];
    changed: boolean;
} {
    const nextInventory: Inventory = { ...(state.inventory || {}) };
    const nextTools: Record<string, boolean> | undefined = state.currentTools
        ? { ...state.currentTools }
        : undefined;
    const nextPhysicalKeys = new Set<string>(state.physicalKeyIds || []);
    const nextRemoteKeys = new Set<string>(state.remoteKeyIds || []);

    let hadPhysicalKeysField = state.physicalKeyIds !== undefined;
    let hadRemoteKeysField = state.remoteKeyIds !== undefined;
    let changed = false;

    for (const event of eventsToApply) {
        // 1. Inventory Changes (inventoryChange)
        if (event.inventoryChange && Object.keys(event.inventoryChange).length > 0) {
            for (const [itemKey, changeVal] of Object.entries(event.inventoryChange)) {
                if (typeof changeVal === 'number' && !Number.isNaN(changeVal)) {
                    const existingVal = nextInventory[itemKey];
                    const baseNum = typeof existingVal === 'number'
                        ? existingVal
                        : (typeof existingVal === 'string' && existingVal.trim() !== '' && !Number.isNaN(Number(existingVal))
                            ? Number(existingVal)
                            : 0);
                    const updatedCount = baseNum + changeVal;
                    if (updatedCount <= 0) {
                        if (itemKey in nextInventory) {
                            delete nextInventory[itemKey];
                            changed = true;
                        }
                    } else if (nextInventory[itemKey] !== updatedCount) {
                        nextInventory[itemKey] = updatedCount;
                        changed = true;
                    }
                } else if (changeVal !== undefined && changeVal !== null) {
                    const strVal = String(changeVal);
                    if (nextInventory[itemKey] !== strVal) {
                        nextInventory[itemKey] = strVal;
                        changed = true;
                    }
                }
            }
        }

        // 2. Tool Changes (toolChange)
        if (nextTools && event.toolChange && Object.keys(event.toolChange).length > 0) {
            for (const [toolName, shouldEnable] of Object.entries(event.toolChange)) {
                if (typeof shouldEnable === 'boolean' && nextTools[toolName] !== shouldEnable) {
                    nextTools[toolName] = shouldEnable;
                    changed = true;
                }
            }
        }

        // 3. Physical Key Changes (physicalKeyChange)
        if (event.physicalKeyChange && Object.keys(event.physicalKeyChange).length > 0) {
            hadPhysicalKeysField = true;
            if (applyKeyChangeMap(event.physicalKeyChange, nextPhysicalKeys, interactionData, 'physical')) {
                changed = true;
            }
        }

        // 4. Remote Key Changes (remoteKeyChange)
        if (event.remoteKeyChange && Object.keys(event.remoteKeyChange).length > 0) {
            hadRemoteKeysField = true;
            if (applyKeyChangeMap(event.remoteKeyChange, nextRemoteKeys, interactionData, 'remote')) {
                changed = true;
            }
        }
    }

    return {
        inventory: nextInventory,
        currentTools: nextTools,
        physicalKeyIds: hadPhysicalKeysField ? Array.from(nextPhysicalKeys) : undefined,
        remoteKeyIds: hadRemoteKeysField ? Array.from(nextRemoteKeys) : undefined,
        changed,
    };
}

// ─── Prompt Stage: Format Event Text & Received/Lost Summaries ──────

function formatInlineList(items: string[]): string {
    if (items.length === 0) return '';
    if (items.length === 1) return items[0];
    if (items.length === 2) return `${items[0]} and ${items[1]}`;
    return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function formatKeyCountPhrase(count: number, keyKind: 'physical' | 'remote'): string | null {
    if (count <= 0) return null;
    if (count === 1) {
        return `a ${keyKind} key`;
    }
    return `${count} different ${keyKind} keys`;
}

export function buildEventChangeSummaryLines(event: Event): string[] {
    const receivedParts: string[] = [];
    const lostParts: string[] = [];

    // 1. Inventory items gained or lost (inventoryChange)
    if (event.inventoryChange) {
        for (const [itemKey, val] of Object.entries(event.inventoryChange)) {
            if (typeof val === 'number' && !Number.isNaN(val)) {
                if (val > 0) {
                    receivedParts.push(`${val} ${itemKey}`);
                } else if (val < 0) {
                    lostParts.push(`${Math.abs(val)} ${itemKey}`);
                }
            } else if (typeof val === 'string' && val.trim().length > 0) {
                receivedParts.push(`${itemKey} (${val.trim()})`);
            }
        }
    }

    // (2. toolChange is reflected via the Tool Instructions block rather than narrative item summaries)

    // 3. Physical keys gained or lost (physicalKeyChange - counted separately, never exposing raw IDs)
    if (event.physicalKeyChange) {
        let gainedPhysical = 0;
        let lostPhysical = 0;
        for (const rawVal of Object.values(event.physicalKeyChange)) {
            const delta = normalizeKeyDelta(rawVal);
            if (delta > 0) gainedPhysical += delta;
            else if (delta < 0) lostPhysical += Math.abs(delta);
        }
        const gainedPhrase = formatKeyCountPhrase(gainedPhysical, 'physical');
        if (gainedPhrase) receivedParts.push(gainedPhrase);

        const lostPhrase = formatKeyCountPhrase(lostPhysical, 'physical');
        if (lostPhrase) lostParts.push(lostPhrase);
    }

    // 4. Remote keys gained or lost (remoteKeyChange - counted separately, never exposing raw IDs)
    if (event.remoteKeyChange) {
        let gainedRemote = 0;
        let lostRemote = 0;
        for (const rawVal of Object.values(event.remoteKeyChange)) {
            const delta = normalizeKeyDelta(rawVal);
            if (delta > 0) gainedRemote += delta;
            else if (delta < 0) lostRemote += Math.abs(delta);
        }
        const gainedPhrase = formatKeyCountPhrase(gainedRemote, 'remote');
        if (gainedPhrase) receivedParts.push(gainedPhrase);

        const lostPhrase = formatKeyCountPhrase(lostRemote, 'remote');
        if (lostPhrase) lostParts.push(lostPhrase);
    }

    const lines: string[] = [];
    if (receivedParts.length > 0) {
        lines.push(`You received: ${formatInlineList(receivedParts)}.`);
    }
    if (lostParts.length > 0) {
        lines.push(`You lost: ${formatInlineList(lostParts)}.`);
    }

    return lines;
}

export function formatEventPromptEntries(
    activeLeafEvents: Event[],
    newlyTriggeredEvents: Event[],
    resolveText: (rawText: string) => string,
): string {
    if (!activeLeafEvents || activeLeafEvents.length === 0) return '';

    const newlyTriggeredIds = new Set(newlyTriggeredEvents.map(e => e.id));
    const blocks: string[] = [];

    for (const event of activeLeafEvents) {
        const entryLines: string[] = [];

        if (event.text && event.text.trim().length > 0) {
            const resolved = resolveText(event.text);
            if (resolved.trim().length > 0) {
                entryLines.push(resolved);
            }
        }

        if (newlyTriggeredIds.has(event.id)) {
            const changeLines = buildEventChangeSummaryLines(event);
            if (changeLines.length > 0) {
                entryLines.push(...changeLines);
            }
        }

        if (entryLines.length > 0) {
            blocks.push(entryLines.join('\n'));
        }
    }

    return blocks.join('\n\n');
}