// Small "factories" that build fake data for tests.
// Real objects have dozens of fields; a test only needs the ones the code actually reads.
// (`as Character` tells TypeScript "trust me, this partial object is enough".)
//
// Roblox comparison: this is like a script that spawns a tiny test map with two dummies,
// instead of loading your whole game just to check one function.

import type { Character, HistoryMessage, InteractionData } from '../src/frontend_src/types';

export function makeCharacter(id: string): Character {
    return { id, name: id } as Character;
}

export function makeMessage(
    id: string,
    character: Character,
    time: number,
    extra: Record<string, unknown> = {},
): HistoryMessage {
    return {
        id,
        character,
        messageType: 'chat',
        text: id,
        firstCreatedTimestamp: time,
        lastUpdatedTimestamp: time,
        ...extra, // anything passed here overrides the defaults above
    } as unknown as HistoryMessage;
}

// timelineLogic.ts remembers (caches) results by data id, even BETWEEN tests.
// Giving every fake session a new id stops one test from affecting another.
let nextDataId = 0;

export function makeData(
    interactionHistories: Record<string, HistoryMessage[]>,
    extra: Record<string, unknown> = {},
): InteractionData {
    nextDataId += 1;
    return {
        id: `data-${nextDataId}`,
        participants: [],
        interactionHistories,
        lastUpdatedTimestamp: 1,
        ...extra,
    } as unknown as InteractionData;
}

/** Turns a list of messages into a list of ids, which is much easier to compare. */
export function ids(messages: HistoryMessage[]): string[] {
    return messages.map(m => m.id);
}