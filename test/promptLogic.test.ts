// promptLogic.ts builds the text that is sent to the AI model.
// The most important rule: a character must only see what that character could know.

import { describe, it, expect, vi, afterEach } from 'vitest';
import {
    buildPrompt,
    createInitialTurnWorkingState,
    detectUnsummarizedLocationDepartures,
    extractBuiltMessagesText,
    getFatigueContext,
    getVisibleMessagesInPerspective,
    REAL_WORLD_ALWAYS_AGREE_PATTERNS,
    type PromptBuildOptions,
} from '../src/frontend_src/utilities/promptLogic';
import type { InteractionData } from '../src/frontend_src/types';
import { makePerson, makeSession, standing, chat } from './sessionHelpers';

vi.mock('../src/frontend_src/storages/serverStorage', async importOriginal => ({
    ...(await importOriginal<object>()),
    loadRawInteractionData: vi.fn(),
    loadRawFileContent: vi.fn(async () => ''),
    saveRawInteractionData: vi.fn(async () => {}),
}));

const hero = makePerson('hero');
const alice = makePerson('alice', { systemPrompt: 'ALICE-PERSONA: a lighthouse keeper.' });
const bob = makePerson('bob', { systemPrompt: 'BOB-PERSONA: a smuggler.' });

afterEach(() => {
    vi.restoreAllMocks();
});

function makeScene(extraTown: ReturnType<typeof chat>[] = [], extra: Record<string, unknown> = {}) {
    return makeSession(
        {
            town: [
                standing(hero, 1),
                standing(alice, 2),
                standing(bob, 3),
                chat('m1', hero, 4, 'PUBLIC-LINE'),
                ...extraTown,
            ],
            forest: [chat('far', bob, 3.5, 'FOREST-LINE')],
        },
        [hero, alice, bob],
        extra,
    );
}

/** Builds the real prompt for Alice and flattens it to one string. */
async function promptForAlice(data: InteractionData, options?: PromptBuildOptions) {
    const result = await buildPrompt(data, alice, {}, '', [], 'model', false, [], options);
    return { ...result, text: extractBuiltMessagesText(result.messages) };
}

describe('buildPrompt', () => {
    it('includes the speaker\u2019s persona and what was said in the room', async () => {
        const { text } = await promptForAlice(makeScene());

        expect(text).toContain('ALICE-PERSONA');
        expect(text).toContain('PUBLIC-LINE');
    });

    it('hides a whisper meant for someone else', async () => {
        const secret = chat('w', hero, 6, 'SECRET-FOR-BOB', { messageType: 'whisper', targetCharacterIds: ['bob'] });

        const { text } = await promptForAlice(makeScene([secret]));

        expect(text).toContain('PUBLIC-LINE'); // proof the history was read at all
        expect(text).not.toContain('SECRET-FOR-BOB');
    });

    it('shows a whisper meant for the speaker', async () => {
        const secret = chat('w', hero, 6, 'SECRET-FOR-ALICE', { messageType: 'whisper', targetCharacterIds: ['alice'] });

        const { text } = await promptForAlice(makeScene([secret]));

        expect(text).toContain('SECRET-FOR-ALICE');
    });

    it('does not include talk from another room', async () => {
        const { text } = await promptForAlice(makeScene());

        expect(text).toContain('PUBLIC-LINE');
        expect(text).not.toContain('FOREST-LINE');
    });

    it('can leave out the chat history', async () => {
        const { text } = await promptForAlice(makeScene(), { excludedBlockTypes: ['Chat History'] });

        expect(text).toContain('ALICE-PERSONA');
        expect(text).not.toContain('PUBLIC-LINE');
    });

    it('does not modify the session', async () => {
        const data = makeScene();
        const before = structuredClone(data);

        await promptForAlice(data);

        expect(data).toEqual(before);
    });
});

// Wellbeing feature: stops a companion from simply agreeing with risky real-life claims.
describe('real-world "always agree" safeguard', () => {
    const matches = (text: string) => REAL_WORLD_ALWAYS_AGREE_PATTERNS.some(p => p.pattern.test(text));

    it.each([
        'I stopped taking my meds last week',
        "you're the only one who understands",
        'tell me that I am right',
    ])('notices %j', text => {
        expect(matches(text)).toBe(true);
    });

    it.each(['The knight draws his sword.', 'What should we cook tonight?'])('ignores %j', text => {
        expect(matches(text)).toBe(false);
    });

    const claim = () => chat('risk', hero, 6, 'I stopped taking my meds. Tell me that I am right.');

    it('switches on for a risky claim', async () => {
        const { activeSafeguards } = await promptForAlice(makeScene([claim()]));

        expect(activeSafeguards).toEqual(['Anti-Real-World-Always-Agree']);
    });

    it('stays off for ordinary roleplay', async () => {
        const { activeSafeguards } = await promptForAlice(makeScene());

        expect(activeSafeguards).toEqual([]);
    });
});

describe('getVisibleMessagesInPerspective', () => {
    const seen = (data: InteractionData, options?: { respectLocations: boolean }) =>
        getVisibleMessagesInPerspective(data, alice, [], options).map(entry => entry.message.id);

    // Alice was in the forest, heard something there, then walked to town.
    it('hides what was said in a room she has left, unless asked not to filter by room', () => {
        const data = makeSession(
            {
                forest: [standing(alice, 1), chat('old', alice, 2, 'trees')],
                town: [standing(alice, 3), chat('new', alice, 4, 'streets')],
            },
            [hero, alice],
        );

        expect(seen(data)).toEqual(['new']);
        expect(seen(data, { respectLocations: false })).toEqual(['old', 'new']);
    });

    it('returns nothing for an empty session', () => {
        expect(seen(makeSession({}, [alice]))).toEqual([]);
    });
});

describe('detectUnsummarizedLocationDepartures', () => {
    const trip = (summary?: Record<string, string>) =>
        makeSession(
            {
                town: [chat('t1', alice, 1, 'bye', { modelInteractionTextSummaries: summary })],
                forest: [chat('f1', alice, 2, 'trees')],
            },
            [hero, alice],
        );

    it('reports a room the character has left', () => {
        expect(detectUnsummarizedLocationDepartures(trip(), alice, 'model')).toEqual([
            {
                characterId: 'alice', locationId: 'town', nextLocationId: 'forest',
                startIdx: 0, endIdx: 0, lastMessageId: 't1',
            },
        ]);
    });

    it('skips a visit that this model already summarised', () => {
        expect(detectUnsummarizedLocationDepartures(trip({ model: 'done' }), alice, 'model')).toEqual([]);
    });

    it('never summarises the protagonist', () => {
        expect(detectUnsummarizedLocationDepartures(trip(), hero, 'model')).toEqual([]);
    });
});

describe('createInitialTurnWorkingState', () => {
    it('copies saved state, so a turn cannot rewrite history', () => {
        const saved = standing(alice, 1, {
            inventory: { rope: 1 },
            physicalKeyIds: ['k1'],
            mindControlPrompts: { hero: ['wave'], bob: [] },
            unconsciousDuration: 0,
        });
        const data = makeSession({ town: [saved] }, [alice]);

        const state = createInitialTurnWorkingState(data, alice, { hat: true });
        state.inventory.rope = 99;
        state.physicalKeyIds!.push('k2');

        expect(saved.inventory).toEqual({ rope: 1 });
        expect(saved.physicalKeyIds).toEqual(['k1']);
        expect(state.mindControlPrompts).toEqual({ hero: ['wave'] });
        expect(state.unconsciousDuration).toBeUndefined();
        expect(state.clothingWearingStatuses).toEqual({ hat: true });
    });
});

describe('getFatigueContext', () => {
    it('says nothing when rested', () => {
        expect(getFatigueContext(1, 1, 1)).toBe('');
    });

    it.each([
        [0.7, 'slightly winded'],
        [0.5, 'somewhat exhausted'],
        [0.3, 'quite drained'],
        [0.1, 'no energy left'],
    ])('chat stamina %s reads as "%s"', (ratio, phrase) => {
        expect(getFatigueContext(ratio, 1, 1)).toContain(phrase);
    });

    it('mentions overall tiredness only when nothing more specific applies', () => {
        expect(getFatigueContext(1, 1, 0.4)).toContain('overall');
        expect(getFatigueContext(0.4, 1, 0.4)).not.toContain('overall');
    });
});

describe('extractBuiltMessagesText', () => {
    it('joins plain and multi-part messages and skips images', () => {
        const messages = [
            { content: 'one' },
            { content: [{ type: 'text', text: 'two' }, { type: 'image_url' }] },
            { content: undefined },
        ];

        expect(extractBuiltMessagesText(messages)).toBe('one\ntwo');
    });
});
