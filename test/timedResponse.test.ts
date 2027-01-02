// Timed Response, and the check-ups that follow when nobody answers.
// The language and decision models are faked; the coordinator, orchestrator and scheduler run for real.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { chatSessionCoordinator } from '../src/frontend_src/services/ChatSessionCoordinator';
import { getDecisionModelEngine } from '../src/frontend_src/services/DecisionModelEngine';
import { useRuntimeStore } from '../src/frontend_src/hooks/useRuntimeStore';
import { computePostDeliveryCheckUpDelayMs } from '../src/frontend_src/utilities/characterRealismLogic';
import type { TurnExecutionParams } from '../src/frontend_src/services/CharacterActor';
import type { Character } from '../src/frontend_src/types';
import { chat, makePerson, makeSession, standing } from './sessionHelpers';

vi.mock('../src/frontend_src/storages/serverStorage', async importOriginal => ({
    ...(await importOriginal<object>()),
    saveRawInteractionData: vi.fn(async () => {}),
    saveRawModelUsageData: vi.fn(async () => {}),
    loadRawInteractionData: vi.fn(),
    loadRawFileContent: vi.fn(async () => ''),
}));

vi.mock('../src/frontend_src/services/CharacterActor', async () => {
    const { updatePartialMessageInInteractionData } = await import('../src/frontend_src/utilities/interactionDataLogic');
    return {
        CharacterActor: class {
            executeTurn = async ({ data, character, timelineId, resumingMessageId }: TurnExecutionParams) => {
                const text = 'Fine, thanks.';
                const updatedData = updatePartialMessageInInteractionData(data, character, text, undefined, resumingMessageId, timelineId);
                return { result: { rawText: text, displayText: text, isCompleted: true, updatedData } };
            };
        },
    };
});

const decisionModel = getDecisionModelEngine();
let decisionReady = true;
vi.spyOn(decisionModel, 'isReady').mockImplementation(() => decisionReady);
const decide = vi.spyOn(decisionModel, 'decide').mockImplementation(async ({ questions }) => ({
    answers: Object.fromEntries(Object.entries(questions).map(([name, question]) => {
        const options = Object.keys((question as { criteria: Record<string, string> }).criteria);
        const probabilities = Object.fromEntries(options.map(option => [option, option.startsWith('no_action:') ? 0 : 0.5]));
        return [name, { type: 'choice', probabilities }];
    })),
}) as never);

// So impatient that it never holds back out of patience, which leaves nothing to chance.
const eager = { skipProbability: 0, chatProbability: 1, chatImpatienceSensitivity: 1e9 };
const hero = makePerson('hero');
const alice = makePerson('alice', { characterStatistics: eager });
const bob = makePerson('bob', { characterStatistics: eager });
const quiet = makePerson('alice', { characterStatistics: { ...eager, skipProbability: 1 } });

function load(profile: Record<string, unknown>, ...characters: Character[]) {
    const data = makeSession(
        { town: [hero, ...characters].map((person, i) => standing(person, i + 1)) },
        [hero, ...characters],
        { profile: { id: 'p', ...profile } },
    );
    useRuntimeStore.setState({ interactionData: data, localProtagonist: hero, selectedLanguageModel: { id: 'm' } as never });
}

const replies = (id = 'alice') => useRuntimeStore.getState().interactionData!.interactionHistories.town
    .filter(message => message.character.id === id && 'text' in message && message.text).length;
const checkUp = (id = 'alice') => chatSessionCoordinator['characterMind']
    .getRecord(useRuntimeStore.getState().interactionData!.id, id);
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    decisionReady = true;
    chatSessionCoordinator.setDependencies({ isMultiplayerClient: false, joinProtagonist: null, addToast: vi.fn() });
    chatSessionCoordinator.noteDraftEdit(false);
});

afterEach(() => {
    chatSessionCoordinator.stopGeneration(true);
    chatSessionCoordinator.stopProactiveMode(true);
    vi.useRealTimers();
});

describe('Timed Response', () => {
    it('answers on a timer, once, after asking the decision model how soon', async () => {
        load({ enableTimedResponse: true }, alice);
        await chatSessionCoordinator.sendMessage('How are you?');

        expect(replies()).toBe(0);
        await wait(60_000);
        expect(replies()).toBe(1);
        await wait(600_000);
        expect(replies()).toBe(1);
        expect(decide.mock.calls.some(([request]) => 'reply0' in request.questions)).toBe(true);
    });

    it('answers at once when no decision model is ready', async () => {
        decisionReady = false;
        load({ enableTimedResponse: true }, alice);
        await chatSessionCoordinator.sendMessage('How are you?');

        expect(replies()).toBe(1);
    });

    it('answers at once when the setting is off', async () => {
        load({}, alice);
        await chatSessionCoordinator.sendMessage('How are you?');

        expect(replies()).toBe(1);
    });

    it('replaces the timer when another message is sent', async () => {
        load({ enableTimedResponse: true }, alice);
        await chatSessionCoordinator.sendMessage('How are you?');
        await wait(100);
        await chatSessionCoordinator.sendMessage('Well?');
        await wait(60_000);

        expect(replies()).toBe(1);
    });

    it('gives every character its own turn, even when their timers come due together', async () => {
        load({ enableTimedResponse: true }, alice, bob);
        await chatSessionCoordinator.sendMessage('How are you both?');
        chatSessionCoordinator.noteDraftEdit(true);
        await wait(10_000);
        expect([replies('alice'), replies('bob')]).toEqual([0, 0]);

        chatSessionCoordinator.noteDraftEdit(false);
        await wait(60_000);
        expect([replies('alice'), replies('bob')]).toEqual([1, 1]);
    });

    it('stops holding for a draft that has been left alone', async () => {
        load({ enableTimedResponse: true }, alice);
        await chatSessionCoordinator.sendMessage('How are you?');
        chatSessionCoordinator.noteDraftEdit(true);
        await wait(14_000);
        expect(replies()).toBe(0);

        await wait(5_000);
        expect(replies()).toBe(1);
    });

    it('cancels the replies still to come when stopped', async () => {
        load({ enableTimedResponse: true }, alice);
        await chatSessionCoordinator.sendMessage('How are you?');
        chatSessionCoordinator.stopGeneration();
        await wait(60_000);

        expect(replies()).toBe(0);
    });

    it('does not ask a silent character again without Proactive Mode', async () => {
        load({ enableTimedResponse: true }, quiet);
        await chatSessionCoordinator.sendMessage('How are you?');
        await wait(60_000);

        expect(replies()).toBe(0);
        expect(checkUp()).toBeUndefined();
    });

    it('goes on to check up on a silent character with Proactive Mode', async () => {
        load({ enableTimedResponse: true, proactiveMode: true }, quiet);
        await chatSessionCoordinator.sendMessage('How are you?');
        await wait(60_000);

        expect(checkUp()?.awaitingReply).toBe(false);
        expect(checkUp()?.dueAt).toBeGreaterThan(Date.now());
    });
});

describe('when everyone stays silent', () => {
    it('leaves a check-up behind with Proactive Mode', async () => {
        load({ proactiveMode: true }, quiet);
        await chatSessionCoordinator.sendMessage('Anyone there?');

        expect(replies()).toBe(0);
        expect(checkUp()?.dueAt).toBeGreaterThan(Date.now());
    });

    it('leaves nothing behind without it', async () => {
        load({}, quiet);
        await chatSessionCoordinator.sendMessage('Anyone there?');

        expect(checkUp()).toBeUndefined();
    });
});

describe('the delay before answering a message', () => {
    it("does not count the character's own streamed reply as reading already done", () => {
        const data = makeSession(
            { town: [chat('a1', alice, 1_000, 'Hello.', { lastUpdatedTimestamp: 61_000 })] },
            [hero, alice],
        );
        const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
        const delayFor = (isIncomingMessage: boolean) => computePostDeliveryCheckUpDelayMs({
            character: alice,
            data,
            observableText: 'word '.repeat(100),
            wasVoiced: false,
            additionalMediaDurationMs: 0,
            unreciprocatedCount: 0,
            staminaRecoveryMs: 0,
            carriedDelayMs: 0,
            isIncomingMessage,
        });

        expect(delayFor(true)).toBeGreaterThan(delayFor(false));
        random.mockRestore();
    });
});
