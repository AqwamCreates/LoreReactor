// Cutting a character off while their reply is being spoken.
// The model and the speaker are faked; ChatSessionCoordinator runs for real.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { chatSessionCoordinator } from '../src/frontend_src/services/ChatSessionCoordinator';
import { runTurnSequence } from '../src/frontend_src/services/InteractionOrchestrator';
import { useRuntimeStore } from '../src/frontend_src/hooks/useRuntimeStore';
import { segmentMarkerStartString, segmentMarkerEndString } from '../src/frontend_src/dictionaries/stringList';
import { makePerson, makeSession, standing } from './sessionHelpers';

const REPLY = 'Hello there my old friend. How are you today?';

const speaker = vi.hoisted(() => ({ trackers: [] as { stopped: boolean; finish: () => void }[] }));

vi.mock('../src/frontend_src/services/StreamingVoiceTracker', async importOriginal => ({
    ...(await importOriginal<object>()),
    StreamingVoiceTracker: class {
        stopped = false;
        finish = () => {};
        private done = new Promise<void>(resolve => { this.finish = resolve; });
        constructor() { speaker.trackers.push(this); }
        start = async () => true;
        feed = () => {};
        setDucking = () => {};
        getPlaybackProgress = () => ({ completedSequenceCount: 0, progressRatio: 0.4 });
        getSpokenTextAtInterruption = () => 'Hello there—';
        waitForPlaybackCompletion = () => this.done;
        flushAndStop = () => this.done;
        stopImmediate = () => { this.stopped = true; this.finish(); };
    },
}));

vi.mock('../src/frontend_src/storages/serverStorage', async importOriginal => ({
    ...(await importOriginal<object>()),
    saveRawInteractionData: vi.fn(async () => {}),
    saveRawModelUsageData: vi.fn(async () => {}),
    loadRawInteractionData: vi.fn(),
    loadRawFileContent: vi.fn(async () => ''),
}));

vi.mock('../src/frontend_src/services/InteractionOrchestrator', () => ({ runTurnSequence: vi.fn() }));

vi.mock('../src/frontend_src/services/CharacterActor', () => ({
    CharacterActor: class {
        executeTurn = async () => ({ result: { rawText: REPLY, displayText: REPLY, isCompleted: true } });
    },
}));

const hero = makePerson('hero');
const alice = makePerson('alice');
const addToast = vi.fn();
const errors = vi.spyOn(console, 'error');
const sequence = vi.mocked(runTurnSequence);

/** Alice answers, and the turn stays open while her voice plays. */
const aliceReplies: typeof runTurnSequence = async (data, executor, abortController) => {
    const next = await executor(data, alice, abortController.signal);
    return { interactionData: next ?? data, isCompleted: true };
};

function load(behaviour = 'wait') {
    const data = makeSession(
        { town: [standing(hero, 1), standing(alice, 2)] },
        [hero, alice],
        { profile: { id: 'p', narrateTexts: { dialogue: true }, textGenerationBehaviourOnNarration: behaviour } },
    );
    useRuntimeStore.setState({ interactionData: data, localProtagonist: hero });
}

const texts = () => useRuntimeStore.getState().interactionData!.interactionHistories.town
    .flatMap(message => ('text' in message && message.text ? [message.text] : []));

/** Sends a message and waits until the reply is finished on screen but still being spoken. */
async function startSpokenReply() {
    sequence.mockImplementationOnce(aliceReplies);
    const turn = chatSessionCoordinator.sendMessage('hi');
    await vi.waitFor(() => expect(speaker.trackers).toHaveLength(1));
    await new Promise(done => setTimeout(done, 20));
    return { turn }; // wrapped, so that awaiting this helper does not wait for the turn to end
}

beforeEach(() => {
    vi.clearAllMocks();
    speaker.trackers.length = 0;
    sequence.mockReset();
    sequence.mockImplementation(async data => ({ interactionData: data, isCompleted: true }));
    chatSessionCoordinator.setDependencies({ isMultiplayerClient: false, joinProtagonist: null, addToast });
});

afterEach(() => {
    chatSessionCoordinator.stopGeneration(true);
    chatSessionCoordinator.stopProactiveMode(true);
    chatSessionCoordinator.stopAutonomousMode();
});

describe('interrupting a spoken reply', () => {
    it('ends the cut-off turn cleanly', async () => {
        load();
        const { turn } = await startSpokenReply();

        chatSessionCoordinator.handleVoiceInterruption();

        await turn;
        expect(errors).not.toHaveBeenCalled(); // sendMessage catches a failed turn and only logs it
    });

    it('keeps only what was heard, then takes the next message at once', async () => {
        load();
        const { turn } = await startSpokenReply();

        expect(chatSessionCoordinator.interruptSpeech(true)).toBe(true);
        const next = chatSessionCoordinator.sendMessage('wait');
        await Promise.all([turn, next]);

        const label = `${segmentMarkerStartString}Interrupted${segmentMarkerEndString}`;
        expect(texts()).toEqual(['hi', `Hello there—⦑${label} my old friend.⦒`, 'wait']);
        expect(addToast).not.toHaveBeenCalled();
    });

    it("leaves the next reply's voice playing", async () => {
        load();
        const { turn } = await startSpokenReply();

        chatSessionCoordinator.interruptSpeech(true);
        sequence.mockImplementationOnce(aliceReplies);
        const next = chatSessionCoordinator.sendMessage('wait');
        await turn;
        await vi.waitFor(() => expect(speaker.trackers).toHaveLength(2));
        await new Promise(done => setTimeout(done, 20));

        expect(speaker.trackers[1].stopped).toBe(false);
        speaker.trackers[1].finish();
        await next;
    });

    it("does nothing when the profile says 'continue'", async () => {
        load('continue');
        await startSpokenReply();

        expect(chatSessionCoordinator.interruptSpeech(false)).toBe(false);
        expect(speaker.trackers[0].stopped).toBe(false);
    });

    it('does nothing when nobody is talking', () => {
        load();
        expect(chatSessionCoordinator.interruptSpeech(false)).toBe(false);
    });
});
