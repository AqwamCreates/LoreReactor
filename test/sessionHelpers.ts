// Bigger "factories" for tests that need a whole chat session: rooms, people and who is where.
// testHelpers.ts stays the home of the tiny ones.

import { vi } from 'vitest';
import type { Character, HistoryMessage, InteractionData, Location } from '../src/frontend_src/types';
import type { ToolExecutionContext } from '../src/frontend_src/services/ToolExecutor';
import { makeData, makeMessage } from './testHelpers';

export function makePerson(id: string, extra: Record<string, unknown> = {}): Character {
    return { id, name: id[0].toUpperCase() + id.slice(1), ...extra } as unknown as Character;
}

export function makeLocation(id: string, extra: Record<string, unknown> = {}): Location {
    return {
        id,
        name: id[0].toUpperCase() + id.slice(1),
        chatStaminaRegenerationRateMultiplier: 1,
        actionStaminaRegenerationRateMultiplier: 1,
        ...extra,
    } as unknown as Location;
}

/** An invisible "I am standing here" message. This is how the app knows where someone is. */
export function standing(character: Character, time: number, extra: Record<string, unknown> = {}): HistoryMessage {
    return makeMessage(`at-${character.id}-${time}`, character, time, {
        messageType: 'interaction',
        text: undefined,
        ...extra,
    });
}

export function chat(
    id: string,
    character: Character,
    time: number,
    text: string,
    extra: Record<string, unknown> = {},
): HistoryMessage {
    return makeMessage(id, character, time, { text, ...extra });
}

/**
 * Real messages each point at the one before them (`parentMessageId`), across all rooms.
 * History is read by following those links, so without them a character only "remembers"
 * one message, and a privacy test could pass for the wrong reason.
 */
function linkInTimeOrder(rooms: Record<string, HistoryMessage[]>): void {
    const all = Object.values(rooms).flat().sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);
    all.forEach((message, i) => {
        message.parentMessageId = i === 0 ? null : all[i - 1].id;
    });
}

/**
 * A session with two rooms (town, forest).
 * `rooms` says which messages are in which room; `participants` are derived unless you pass them.
 */
export function makeSession(
    rooms: Record<string, HistoryMessage[]>,
    participants: Character[],
    extra: Record<string, unknown> = {},
): InteractionData {
    linkInTimeOrder(rooms);
    return makeData(rooms, {
        participants,
        protagonistIds: participants.length ? [participants[0].id] : [],
        locations: [makeLocation('town'), makeLocation('forest')],
        ...extra,
    });
}

export function makeToolContext(extra: Partial<ToolExecutionContext> = {}): ToolExecutionContext {
    return {
        captureFrontCameraImage: async () => null,
        addToast: vi.fn(),
        ...extra,
    };
}
