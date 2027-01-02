// ChatSessionCoordinator.ts is the "traffic controller": it takes what the user does
// (send, stop, regenerate) and decides what happens to the chat.
// The AI itself (runTurnSequence and CharacterActor) is faked, so no model is needed.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { chatSessionCoordinator } from '../src/frontend_src/services/ChatSessionCoordinator';
import { runTurnSequence } from '../src/frontend_src/services/InteractionOrchestrator';
import { useRuntimeStore } from '../src/frontend_src/hooks/useRuntimeStore';
import { saveRawInteractionData } from '../src/frontend_src/storages/serverStorage';
import type { InteractionData } from '../src/frontend_src/types';
import { makePerson, makeSession, standing, chat } from './sessionHelpers';
import { ids } from './testHelpers';

vi.mock('../src/frontend_src/storages/serverStorage', async importOriginal => ({
    ...(await importOriginal<object>()),
    saveRawInteractionData: vi.fn(async () => {}),
    saveRawModelUsageData: vi.fn(async () => {}),
    loadRawInteractionData: vi.fn(),
    loadRawFileContent: vi.fn(async () => ''),
}));

vi.mock('../src/frontend_src/services/InteractionOrchestrator', () => ({
    runTurnSequence: vi.fn(),
}));

vi.mock('../src/frontend_src/services/CharacterActor', () => ({
    CharacterActor: class {
        executeTurn = async () => { throw new Error('no model in tests'); };
    },
}));

const hero = makePerson('hero');
const alice = makePerson('alice');
const addToast = vi.fn();
const sequence = vi.mocked(runTurnSequence);

const finishAtOnce: typeof runTurnSequence = async data => ({ interactionData: data, isCompleted: true });

/** An AI reply that stays "in progress" until release() is called. */
function holdTheSequence() {
    let release!: () => void;
    let signal!: AbortSignal;
    const started = new Promise<void>(resolveStarted => {
        sequence.mockImplementationOnce(async (data, _executor, abortController) => {
            signal = abortController.signal;
            resolveStarted();
            await new Promise<void>(resolve => { release = resolve; });
            return { interactionData: data, isCompleted: true };
        });
    });
    return { started, release: () => release(), signal: () => signal };
}

function load(extra: Record<string, unknown> = {}, heroState: Record<string, unknown> = {}): InteractionData {
    const data = makeSession(
        { town: [standing(hero, 1, heroState), standing(alice, 2)], forest: [] },
        [hero, alice],
        extra,
    );
    useRuntimeStore.setState({ interactionData: data, localProtagonist: hero });
    return data;
}

const room = () => useRuntimeStore.getState().interactionData!.interactionHistories.town;

beforeEach(() => {
    vi.clearAllMocks();
    sequence.mockReset();
    sequence.mockImplementation(finishAtOnce);
    chatSessionCoordinator.setDependencies({ isMultiplayerClient: false, joinProtagonist: null, addToast });
});

afterEach(() => {
    // The coordinator is one shared object, so tidy it up between tests.
    chatSessionCoordinator.stopGeneration(true);
    chatSessionCoordinator.stopProactiveMode(true);
    chatSessionCoordinator.stopAutonomousMode();
});

describe('sendMessage', () => {
    it('saves the user\u2019s message, then lets the AI answer', async () => {
        load();

        await chatSessionCoordinator.sendMessage('hello there');

        expect(room().at(-1)).toMatchObject({ text: 'hello there', character: { id: 'hero' } });
        expect(saveRawInteractionData).toHaveBeenCalled();
        expect(sequence).toHaveBeenCalledTimes(1);
    });

    it('ignores an empty message', async () => {
        const data = load();

        await chatSessionCoordinator.sendMessage('');

        expect(useRuntimeStore.getState().interactionData).toBe(data);
        expect(sequence).not.toHaveBeenCalled();
    });

    it('does not let an unconscious protagonist speak', async () => {
        load({}, { unconsciousDuration: 2 });

        await chatSessionCoordinator.sendMessage('help');

        expect(room().some(m => 'text' in m && m.text === 'help')).toBe(false);
        expect(addToast).toHaveBeenCalledWith(expect.stringContaining('unconscious'), 'info');
    });

    it('refuses a second message while the first is still being answered', async () => {
        load();
        const held = holdTheSequence();
        const first = chatSessionCoordinator.sendMessage('one');
        await held.started;

        await chatSessionCoordinator.sendMessage('two');
        held.release();
        await first;

        expect(addToast).toHaveBeenCalledWith('Already generating...', 'info');
        expect(room().some(m => 'text' in m && m.text === 'two')).toBe(false);
    });

    it('works again after the AI sequence crashes', async () => {
        load();
        sequence.mockRejectedValueOnce(new Error('model offline'));
        await chatSessionCoordinator.sendMessage('one');

        await chatSessionCoordinator.sendMessage('two');

        expect(sequence).toHaveBeenCalledTimes(2);
        expect(addToast).not.toHaveBeenCalledWith('Already generating...', 'info');
    });
});

describe('slash commands', () => {
    it('runs the tool and records the result in the chat', async () => {
        load({}, { currentTools: { dice: true } });

        await chatSessionCoordinator.sendMessage('/dice');

        const last = room().at(-1) as { toolExecutionResults?: { toolType: string }[] };
        expect(last.toolExecutionResults?.[0].toolType).toBe('dice');
    });

    it('asks for arguments when a tool needs them', async () => {
        const data = load();

        await chatSessionCoordinator.sendMessage('/calculator');

        expect(addToast).toHaveBeenCalledWith('/calculator requires arguments.', 'error');
        expect(useRuntimeStore.getState().interactionData).toBe(data);
    });

    it.each(['administrator', 'creator', 'destroyer'])('blocks /%s for a multiplayer guest', async toolName => {
        chatSessionCoordinator.setDependencies({ isMultiplayerClient: true, joinProtagonist: hero, addToast });
        const data = load();

        await chatSessionCoordinator.sendMessage(`/${toolName} x`);

        expect(addToast).toHaveBeenCalledWith(expect.stringContaining('administrator privileges'), 'error');
        expect(useRuntimeStore.getState().interactionData).toBe(data);
    });
});

describe('stopGeneration', () => {
    it('cancels the running reply', async () => {
        load();
        const held = holdTheSequence();
        const sending = chatSessionCoordinator.sendMessage('hello');
        await held.started;

        chatSessionCoordinator.stopGeneration(true);
        held.release();
        await sending;

        expect(held.signal().aborted).toBe(true);
    });
});

describe('regenerateFromMessage', () => {
    const history = () => ({
        town: [
            standing(hero, 1),
            standing(alice, 2),
            chat('q1', hero, 3, 'question 1'),
            chat('a1', alice, 4, 'answer 1'),
            chat('q2', hero, 5, 'question 2'),
            chat('a2', alice, 6, 'answer 2'),
        ],
    });
    const start = ['at-hero-1', 'at-alice-2'];

    it('from the user\u2019s message: keeps it and removes everything after', async () => {
        const data = load({ interactionHistories: history() });

        await chatSessionCoordinator.regenerateFromMessage('q1', ['hero']);

        expect(ids(room())).toEqual([...start, 'q1']);
        expect(sequence).toHaveBeenCalledTimes(1);
        expect(data.interactionHistories.town).toHaveLength(6); // the old object is untouched
    });

    it('from an AI message: removes it and everything after', async () => {
        load({ interactionHistories: history() });
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});

        await expect(chatSessionCoordinator.regenerateFromMessage('a1', ['hero'])).rejects.toThrow('no model in tests');

        // The first save is the trimmed history, made before the new reply is requested.
        const [trimmed] = vi.mocked(saveRawInteractionData).mock.calls[0];
        expect(ids(trimmed.interactionHistories.town)).toEqual([...start, 'q1']);
    });

    it('says so when the message does not exist, and changes nothing', async () => {
        const data = load({ interactionHistories: history() });

        await chatSessionCoordinator.regenerateFromMessage('nope', ['hero']);

        expect(addToast).toHaveBeenCalledWith('Message not found.', 'error');
        expect(useRuntimeStore.getState().interactionData).toBe(data);
    });

    it('is left to the host in multiplayer', async () => {
        chatSessionCoordinator.setDependencies({ isMultiplayerClient: true, joinProtagonist: hero, addToast });
        const data = load({ interactionHistories: history() });

        await chatSessionCoordinator.regenerateFromMessage('q1', ['hero']);

        expect(useRuntimeStore.getState().interactionData).toBe(data);
        expect(sequence).not.toHaveBeenCalled();
    });
});

describe('resumeGeneration', () => {
    it('says so when the message does not exist', async () => {
        load();

        await chatSessionCoordinator.resumeGeneration('nope');

        expect(addToast).toHaveBeenCalledWith('Message not found.', 'error');
    });
});
