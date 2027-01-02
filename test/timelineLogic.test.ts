// Read this file top to bottom; each block introduces one new testing idea.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    normalizeTimelineId,
    getCharacterTimelineKey,
    parseCharacterTimelineKey,
    getGlobalMessageHistory,
    getLocalMessageHistory,
    getPerspectiveMessageHistory,
    getLatestLocalLocationMessageHistory,
    registerParentInteractionData,
    isMessageVisibleTo,
    ensureParentInteractionDataChainLoaded,
} from '../src/frontend_src/utilities/timelineLogic';
import { loadRawInteractionData } from '../src/frontend_src/storages/serverStorage';
import { timelineIdSeparator } from '../src/frontend_src/dictionaries/stringList';
import { makeCharacter, makeMessage, makeData, ids } from './testHelpers';

// MOCK: swap the real server call for a fake we control. Tests should not need a server.
vi.mock('../src/frontend_src/storages/serverStorage', () => ({
    loadRawInteractionData: vi.fn(),
}));

const alice = makeCharacter('alice');
const bob = makeCharacter('bob');
const carol = makeCharacter('carol');

// ── Lesson 1: the basic shape of a test ────────────────────────────
// describe = a group, it = one test case, expect = "this must be true" (like Luau's assert).
describe('normalizeTimelineId', () => {
    it('keeps a positive number', () => {
        expect(normalizeTimelineId(3)).toBe(3);
    });

    // it.each runs the same test once per input, so you don't copy and paste.
    it.each([0, -1, NaN, Infinity, undefined])('treats %s as the base timeline', input => {
        expect(normalizeTimelineId(input)).toBeUndefined();
    });
});

// ── Lesson 2: comparing objects ────────────────────────────────────
// toBe checks "the exact same value"; toEqual compares the contents of objects and arrays.
describe('timeline keys', () => {
    it('can build a key and read it back (a "round trip" test)', () => {
        const key = getCharacterTimelineKey('alice', 2);

        expect(parseCharacterTimelineKey(key)).toEqual({
            characterId: 'alice',
            timelineId: 2,
            explicitBaseTimeline: false,
        });
    });

    it('remembers that timeline 0 was written explicitly', () => {
        const parsed = parseCharacterTimelineKey(`alice${timelineIdSeparator}0`);

        expect(parsed.timelineId).toBeUndefined();
        expect(parsed.explicitBaseTimeline).toBe(true);
    });
});

// ── Lesson 3: Arrange, Act, Assert ─────────────────────────────────
describe('message history', () => {
    it('merges all locations in time order', () => {
        // Arrange: build the fake world
        const data = makeData({
            town: [makeMessage('m1', alice, 1), makeMessage('m3', alice, 3)],
            cave: [makeMessage('m2', bob, 2)],
        });

        // Act: call the function being tested
        const result = getGlobalMessageHistory(data);

        // Assert: check what came back
        expect(ids(result)).toEqual(['m1', 'm2', 'm3']);
    });

    it('returns a copy, so changing the result cannot damage the cache', () => {
        const data = makeData({ town: [makeMessage('m1', alice, 1)] });

        getGlobalMessageHistory(data).pop(); // vandalise the first result

        expect(ids(getGlobalMessageHistory(data))).toEqual(['m1']);
    });

    it('follows parentMessageId links and ignores unrelated rooms', () => {
        const data = makeData({
            town: [
                makeMessage('m1', alice, 1),
                makeMessage('m2', bob, 2, { parentMessageId: 'm1' }),
                makeMessage('m4', alice, 4, { parentMessageId: 'm2' }),
            ],
            cave: [makeMessage('m3', carol, 3)],
        });

        expect(ids(getLocalMessageHistory(data, alice))).toEqual(['m1', 'm2', 'm4']);
    });
});

// ── Lesson 4: test both "yes" and "no" ─────────────────────────────
describe('visibility', () => {
    const whisper = makeMessage('w1', alice, 1, {
        messageType: 'whisper',
        targetCharacterIds: ['bob'],
    });

    it('shows a whisper to its sender and target', () => {
        expect(isMessageVisibleTo(whisper, 'alice')).toBe(true);
        expect(isMessageVisibleTo(whisper, 'bob')).toBe(true);
    });

    it('hides a whisper from everyone else', () => {
        expect(isMessageVisibleTo(whisper, 'carol')).toBe(false);
    });

    it('hides what others say while a character is unconscious', () => {
        const data = makeData({
            town: [
                makeMessage('passes-out', alice, 1, { unconsciousDuration: 2 }),
                makeMessage('unheard', bob, 2, { parentMessageId: 'passes-out' }),
                makeMessage('wakes', alice, 3, { parentMessageId: 'unheard' }),
                makeMessage('heard', bob, 4, { parentMessageId: 'wakes' }),
            ],
        });

        const result = getPerspectiveMessageHistory(data, alice);

        expect(ids(result)).toEqual(['passes-out', 'wakes', 'heard']);
    });
});

// ── Lesson 5: async code and mocks ─────────────────────────────────
describe('loading parent sessions', () => {
    beforeEach(() => {
        // Runs before every test in this block: forget earlier calls and fake answers.
        vi.mocked(loadRawInteractionData).mockReset();
    });

    it('loads the parent once, then history reaches back into it', async () => {
        const parent = makeData({ town: [makeMessage('p1', alice, 1)] });
        const child = makeData(
            { town: [makeMessage('c1', alice, 2, { parentMessageId: 'p1' })] },
            { parentInteractionDataId: parent.id },
        );
        vi.mocked(loadRawInteractionData).mockResolvedValue(parent); // fake server answer

        await ensureParentInteractionDataChainLoaded(child);
        await ensureParentInteractionDataChainLoaded(child); // second time uses the cache

        expect(loadRawInteractionData).toHaveBeenCalledTimes(1);
        expect(ids(getLocalMessageHistory(child, alice))).toEqual(['p1', 'c1']);
    });
});

// ── Lesson 6: one setup shared by many tests ───────────────────────
// A "time travel" setup: `parent` is the original session, `child` is the branch in the past.
function makeTimeTravel() {
    const parent = makeData({
        town: [
            makeMessage('p1', bob, 1),
            makeMessage('p2', alice, 2, { parentMessageId: 'p1' }),
            makeMessage('future-secret', bob, 3, { parentMessageId: 'p2' }),
        ],
    });
    const child = makeData(
        {
            town: [
                makeMessage('young-alice', alice, 10),
                makeMessage('old-alice-arrives', alice, 11, {
                    timelineId: 1,
                    isConverged: true,
                    parentMessageId: 'future-secret',
                }),
            ],
        },
        { parentInteractionDataId: parent.id },
    );
    registerParentInteractionData(parent);
    return { parent, child };
}

describe('time travel: who remembers what', () => {
    // Guards the traveller: a fix must not make them forget.
    it('the traveller (timeline 1) remembers the future they came from', () => {
        const { child } = makeTimeTravel();

        const history = ids(getLocalMessageHistory(child, alice, undefined, undefined, 1));

        expect(history).toContain('future-secret');
    });

    it('the younger self (base timeline) does not see the future', () => {
        const { child } = makeTimeTravel();

        const history = ids(getLocalMessageHistory(child, alice));

        expect(history).not.toContain('future-secret');
        expect(history).toContain('young-alice'); // and keeps their own message
    });

    // Tricky case: the younger self speaks AFTER the traveller arrives.
    it('the traveller still remembers after the younger self replies', () => {
        const { child } = makeTimeTravel();
        child.interactionHistories.town.push(
            makeMessage('young-reply', alice, 12, { parentMessageId: 'old-alice-arrives' }),
        );

        const traveller = ids(getLocalMessageHistory(child, alice, undefined, undefined, 1));
        const young = ids(getLocalMessageHistory(child, alice));

        expect(traveller).toContain('future-secret');
        expect(young).not.toContain('future-secret');
    });

    // The next two also guard the traveller.
    it('the traveller keeps their memories after changing rooms', () => {
        const { child } = makeTimeTravel();
        child.interactionHistories.town.push(
            makeMessage('young-reply', alice, 12, { parentMessageId: 'old-alice-arrives' }),
        );
        child.interactionHistories.cave = [
            makeMessage('traveller-moves', alice, 13, {
                timelineId: 1,
                isConverged: true,
                parentMessageId: 'young-reply',
            }),
        ];

        const history = ids(getLocalMessageHistory(child, alice, undefined, undefined, 1));

        expect(history).toContain('future-secret');
    });

    it('a second jump (timeline 2) remembers both earlier futures', () => {
        const { child } = makeTimeTravel();
        child.interactionHistories.town.push(
            makeMessage('second-secret', bob, 12, { parentMessageId: 'old-alice-arrives' }),
        );
        registerParentInteractionData(child);
        const grandchild = makeData(
            {
                town: [
                    makeMessage('oldest-alice-arrives', alice, 20, {
                        timelineId: 2,
                        isConverged: true,
                        parentMessageId: 'second-secret',
                    }),
                ],
            },
            { parentInteractionDataId: child.id },
        );

        const history = ids(getLocalMessageHistory(grandchild, alice, undefined, undefined, 2));

        expect(history).toContain('second-secret');
        expect(history).toContain('future-secret');
    });
});

describe('history that continues into a parent session', () => {
    const messages = () => [
        makeMessage('m1', alice, 1),
        makeMessage('m2', bob, 2, { parentMessageId: 'm1', isConverged: true }), // bob walks in
        makeMessage('m3', alice, 3, { parentMessageId: 'm2' }),
    ];

    // A "control" test: same messages, no branching. If only the next one fails, branching is the cause.
    it('works when everything is in one session', () => {
        const data = makeData({ town: messages() });

        expect(ids(getLocalMessageHistory(data, alice))).toEqual(['m1', 'm2', 'm3']);
    });

    it('should also work when those messages are in the parent session', () => {
        const parent = makeData({ town: messages() });
        const child = makeData(
            { town: [makeMessage('c1', alice, 10, { parentMessageId: 'm3' })] },
            { parentInteractionDataId: parent.id },
        );
        registerParentInteractionData(parent);

        expect(ids(getLocalMessageHistory(child, alice))).toEqual(['m1', 'm2', 'm3', 'c1']);
    });
});

describe('registering a parent session', () => {
    it('should include parent messages after the parent is registered', () => {
        const parent = makeData({ town: [makeMessage('p1', alice, 1)] });
        const child = makeData(
            { town: [makeMessage('c1', alice, 2, { parentMessageId: 'p1' })] },
            { parentInteractionDataId: parent.id },
        );

        getLocalMessageHistory(child, alice); // e.g. the UI draws before the parent is ready
        registerParentInteractionData(parent);

        expect(ids(getLocalMessageHistory(child, alice))).toEqual(['p1', 'c1']);
    });
});

describe('starting from a given message', () => {
    it('should still start from that point when its type is filtered out', () => {
        const data = makeData({
            town: [
                makeMessage('before', alice, 1),
                makeMessage('narration', alice, 2, { messageType: 'narration' }),
                makeMessage('after', alice, 3),
            ],
        });

        const result = getGlobalMessageHistory(data, ['chat'], undefined, 'narration');

        expect(ids(result)).toEqual(['after']);
    });
});

describe('narration from before the latest reply', () => {
    it('should return narration that happened before the latest participant message', () => {
        const data = makeData(
            {
                town: [
                    makeMessage('it-was-raining', alice, 1, { messageType: 'narration' }),
                    makeMessage('hello', alice, 2),
                ],
            },
            { participants: [alice] },
        );

        const result = getLatestLocalLocationMessageHistory(data, ['narration']);

        expect(ids(result)).toEqual(['it-was-raining']);
    });
});

describe('timeline numbers below 1', () => {
    it('should treat 0.5 as the base timeline, not return 0', () => {
        expect(normalizeTimelineId(0.5)).toBeUndefined();
    });
});
