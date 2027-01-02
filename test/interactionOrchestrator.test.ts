// InteractionOrchestrator.ts decides who acts next. The real app rolls dice for this,
// so here the dice and the "character realism" maths are replaced with fixed values.
// That way each test checks one turn-taking RULE.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { runTurnSequence, type TurnSequenceOptions } from '../src/frontend_src/services/InteractionOrchestrator';
import * as realism from '../src/frontend_src/utilities/characterRealismLogic';
import { getCurrentLocationId } from '../src/frontend_src/utilities/locationLogic';
import type { Character, InteractionData } from '../src/frontend_src/types';
import { makePerson, makeSession, standing, chat } from './sessionHelpers';

vi.mock('../src/frontend_src/storages/serverStorage', () => ({
    loadRawInteractionData: vi.fn(),
    loadRawFileContent: vi.fn(),
    saveRawInteractionData: vi.fn(async () => {}),
}));

vi.mock('../src/frontend_src/utilities/characterRealismLogic', async importOriginal => ({
    ...(await importOriginal<object>()),
    computeGlobalScore: vi.fn(),
    computeChatScore: vi.fn(),
    computeActionScore: vi.fn(),
    computeEffectiveSkip: vi.fn(),
    computeEffectiveWakeSkip: vi.fn(),
    computeStimulusWakeProbability: vi.fn(),
    computeInterSpeakerTurnOffsetMs: vi.fn(),
    computeChatStaminaConsumptionCost: vi.fn(),
    computeModulatedStaminaRegenerationAmounts: vi.fn(),
}));

const decision = vi.hoisted(() => ({
    isReady: vi.fn(() => false),
    askChoiceProbabilities: vi.fn(),
    getSelectedModelId: vi.fn(() => 'dm'),
}));
vi.mock('../src/frontend_src/services/DecisionModelEngine', async importOriginal => ({
    ...(await importOriginal<object>()),
    getDecisionModelEngine: () => decision,
}));

const hero = makePerson('hero');
const alice = makePerson('alice', { characterStatistics: { chatProbability: 1 } });
const bob = makePerson('bob', { characterStatistics: { chatProbability: 1 } });

beforeEach(() => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    vi.mocked(realism.computeGlobalScore).mockReturnValue(1);
    vi.mocked(realism.computeChatScore).mockReturnValue(1);
    vi.mocked(realism.computeActionScore).mockReturnValue(1);
    vi.mocked(realism.computeEffectiveSkip).mockReturnValue(0);
    vi.mocked(realism.computeEffectiveWakeSkip).mockReturnValue(1); // never wakes by resting
    vi.mocked(realism.computeStimulusWakeProbability).mockReturnValue(0);
    vi.mocked(realism.computeInterSpeakerTurnOffsetMs).mockReturnValue(0);
    vi.mocked(realism.computeChatStaminaConsumptionCost).mockReturnValue(0);
    vi.mocked(realism.computeModulatedStaminaRegenerationAmounts).mockReturnValue({ chatRegen: 0, actionRegen: 0 });
    decision.isReady.mockReturnValue(false);
    decision.askChoiceProbabilities.mockReset();
});

afterEach(() => {
    vi.restoreAllMocks();
});

function makeRoom(extra: Record<string, unknown> = {}, said: ReturnType<typeof chat>[] = []) {
    return makeSession(
        { town: [standing(hero, 1), standing(alice, 2), standing(bob, 3), ...said], forest: [] },
        [hero, alice, bob],
        extra,
    );
}

/** A fake "AI reply": appends one chat message for whoever was chosen. */
function makeExecutor() {
    let time = 1000;
    return vi.fn(async (data: InteractionData, speaker: Character, _signal?: AbortSignal, timelineId?: number) => {
        time += 1;
        const locationId = getCurrentLocationId(data, speaker, timelineId)!;
        const previous = Object.values(data.interactionHistories)
            .flat()
            .sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp)
            .at(-1);
        const message = chat(`reply-${time}`, speaker, time, 'hello', { parentMessageId: previous?.id ?? null, timelineId });
        return {
            isCompleted: true,
            interactionData: {
                ...data,
                interactionHistories: {
                    ...data.interactionHistories,
                    [locationId]: [...data.interactionHistories[locationId], message],
                },
            },
        };
    });
}

function runIt(data: InteractionData, executor = makeExecutor(), options?: TurnSequenceOptions, stop = new AbortController()) {
    return runTurnSequence(data, executor, stop, undefined, undefined, options);
}

const speakers = (executor: ReturnType<typeof makeExecutor>) =>
    executor.mock.calls.map(call => call[1].id).sort();

describe('who gets to speak', () => {
    it('lets every AI speak once, and never the protagonist', async () => {
        const executor = makeExecutor();

        const outcome = await runIt(makeRoom(), executor);

        expect(speakers(executor)).toEqual(['alice', 'bob']);
        expect(outcome?.isCompleted).toBe(true);
    });

    it('stops after one speaker with singleTurn', async () => {
        const executor = makeExecutor();

        await runIt(makeRoom(), executor, { singleTurn: true });

        expect(executor).toHaveBeenCalledTimes(1);
    });

    it('respects excludeFromSequence', async () => {
        const executor = makeExecutor();

        await runIt(makeRoom(), executor, { excludeFromSequence: new Set(['alice']) });

        expect(speakers(executor)).toEqual(['bob']);
    });

    it('returns the original session when a single turn does nothing', async () => {
        vi.mocked(realism.computeEffectiveSkip).mockReturnValue(1);
        // Rooms that already have their lock state, so there is nothing to set up first.
        const unlocked = [{ id: 'l', isLocked: false, firstCreatedTimestamp: 1, lastUpdatedTimestamp: 1 }];
        const data = makeRoom({ locationHistories: { town: unlocked, forest: unlocked } });
        const executor = makeExecutor();

        const outcome = await runIt(data, executor, { singleTurn: true });

        expect(executor).not.toHaveBeenCalled();
        expect(outcome?.interactionData).toBe(data);
    });

    it('gives no turn to a character whose chat probability is 0', async () => {
        const mute = makePerson('mute', { characterStatistics: { chatProbability: 0 } });
        const data = makeSession({ town: [standing(hero, 1), standing(mute, 2)] }, [hero, mute]);
        const executor = makeExecutor();

        await runIt(data, executor);

        expect(executor).not.toHaveBeenCalled();
    });

    it('does nothing once already aborted', async () => {
        const stop = new AbortController();
        stop.abort();
        const executor = makeExecutor();

        await runIt(makeRoom(), executor, undefined, stop);

        expect(executor).not.toHaveBeenCalled();
    });
});

describe('when generation fails', () => {
    it.each([
        ['returns nothing', async () => null],
        ['is only partly done', async (data: InteractionData) => ({ interactionData: data, isCompleted: false })],
    ])('stops the sequence when the reply %s', async (_label, implementation) => {
        const executor = vi.fn(implementation);

        const outcome = await runTurnSequence(makeRoom(), executor, new AbortController());

        expect(executor).toHaveBeenCalledTimes(1);
        expect(outcome?.isCompleted).toBe(false);
    });
});

// The app keeps this data in a Zustand store, which must never be edited in place.
describe('the input session is never modified', () => {
    it('leaves messages and stamina untouched', async () => {
        vi.mocked(realism.computeModulatedStaminaRegenerationAmounts).mockReturnValue({ chatRegen: 2, actionRegen: 2 });
        vi.mocked(realism.computeChatStaminaConsumptionCost).mockReturnValue(1);
        const data = makeRoom();
        const before = structuredClone(data);

        await runIt(data);

        expect(data).toEqual(before);
    });
});

describe('decision model', () => {
    beforeEach(() => {
        decision.isReady.mockReturnValue(true);
    });

    it('can choose silence', async () => {
        decision.askChoiceProbabilities.mockResolvedValue({
            'speak:alice': 0, 'no_action:alice': 1,
            'speak:bob': 0, 'no_action:bob': 1,
        });
        const data = makeRoom({}, [chat('q', hero, 4, 'anyone?')]);
        const executor = makeExecutor();

        await runIt(data, executor);

        expect(executor).not.toHaveBeenCalled();
    });

    it('falls back to normal turn-taking if it throws', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        decision.askChoiceProbabilities.mockRejectedValue(new Error('offline'));
        const data = makeRoom({}, [chat('q', hero, 4, 'anyone?')]);
        const executor = makeExecutor();

        await runIt(data, executor);

        expect(speakers(executor)).toEqual(['alice', 'bob']);
    });
});

describe('movement', () => {
    it('lets a character who is elsewhere travel on their own', async () => {
        const data = makeSession(
            { town: [standing(hero, 1)], forest: [standing(alice, 2)] },
            [hero, alice],
            {
                locations: [
                    { id: 'town', name: 'Town', globalWeight: 1 },
                    { id: 'forest', name: 'Forest', globalWeight: 1 },
                ],
            },
        );
        const executor = makeExecutor();

        const outcome = await runIt(data, executor, { singleTurn: true });

        expect(executor).not.toHaveBeenCalled();
        expect(getCurrentLocationId(outcome!.interactionData, alice)).toBe('town');
    });
});

describe('sleeping characters', () => {
    const asleep = (turns: number, ...said: ReturnType<typeof chat>[]) =>
        makeSession(
            { town: [standing(hero, 1), standing(alice, 2, { unconsciousDuration: turns }), ...said] },
            [hero, alice],
        );
    const latest = (data: InteractionData) => data.interactionHistories.town.at(-1)!;

    it('do not speak, and count down by one turn', async () => {
        const executor = makeExecutor();

        const outcome = await runIt(asleep(3), executor);

        expect(executor).not.toHaveBeenCalled();
        expect(latest(outcome!.interactionData).unconsciousDuration).toBe(2);
    });

    it('wake naturally on the last turn', async () => {
        const outcome = await runIt(asleep(1));

        expect(latest(outcome!.interactionData)).toMatchObject({ unconsciousDuration: 0, wakeReason: 'natural' });
    });

    it('can be woken early by a disturbance', async () => {
        vi.mocked(realism.computeStimulusWakeProbability).mockReturnValue(1);
        const data = asleep(5, chat('shout', hero, 3, 'WAKE UP!'));

        const outcome = await runIt(data);

        expect(latest(outcome!.interactionData)).toMatchObject({ unconsciousDuration: 0, wakeReason: 'disturbed' });
    });

    it('are not disturbed by a whisper meant for someone else', async () => {
        vi.mocked(realism.computeStimulusWakeProbability).mockReturnValue(1);
        const data = asleep(
            5,
            chat('secret', hero, 3, 'WAKE UP!', { messageType: 'whisper', targetCharacterIds: ['bob'] }),
        );

        const outcome = await runIt(data);

        expect(latest(outcome!.interactionData).unconsciousDuration).toBe(4);
    });
});

// After a jump there can be two of someone. No timeline number means the original (younger) self.
describe('after time travel', () => {
    async function whoSpeaks(data: InteractionData) {
        const executor = makeExecutor();
        await runIt(data, executor);
        return executor.mock.calls.map(([, speaker, , timelineId]) => `${speaker.id}:${timelineId ?? 'original'}`);
    }

    it('a self that left for the future stops talking', async () => {
        const data = makeSession(
            {
                town: [
                    standing(hero, 1),
                    standing(alice, 2),
                    standing(alice, 3, { isPresent: false }), // departs
                    standing(alice, 4, { timelineId: 1 }), // arrives
                ],
            },
            [hero, alice],
        );

        expect(await whoSpeaks(data)).toEqual(['alice:1']);
    });

    it('the original self next to you can answer while the older one is away', async () => {
        const data = makeSession(
            {
                town: [standing(hero, 1), standing(alice, 2), chat('q', hero, 4, 'hello?')],
                forest: [standing(alice, 3, { timelineId: 1 })],
            },
            [hero, alice],
        );

        expect(await whoSpeaks(data)).toContain('alice:original');
    });
});
