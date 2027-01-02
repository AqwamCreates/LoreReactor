// Time travel: the two tools, what happens when the jump is carried out, and the turns
// skipped on the way to the future. Who speaks after a jump is in interactionOrchestrator.test.ts.
//
// "Timeline" = which version of a character this is. No number is the original (younger) self,
// 1 is that character after one jump, and so on.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    executeTool,
    processTimeTravelPendingActions,
    completeFutureTimeTravelArrival,
    landStrandedTravellers,
} from '../src/frontend_src/services/ToolExecutor';
import { chatSessionCoordinator } from '../src/frontend_src/services/ChatSessionCoordinator';
import { runTurnSequence } from '../src/frontend_src/services/InteractionOrchestrator';
import { parseSlashCommand } from '../src/frontend_src/services/ToolInvocationParser';
import { useRuntimeStore } from '../src/frontend_src/hooks/useRuntimeStore';
import { saveRawInteractionData } from '../src/frontend_src/storages/serverStorage';
import {
    getCharacterTimelineInstances,
    getPerspectiveMessageHistory,
} from '../src/frontend_src/utilities/timelineLogic';
import { getCurrentLocationId } from '../src/frontend_src/utilities/locationLogic';
import type { BaseMessage, InteractionData, PendingToolAction } from '../src/frontend_src/types';
import { makePerson, makeSession, makeToolContext, standing, chat } from './sessionHelpers';
import { ids } from './testHelpers';

vi.mock('../src/frontend_src/storages/serverStorage', async importOriginal => ({
    ...(await importOriginal<object>()),
    saveRawInteractionData: vi.fn(async () => {}),
    saveRawModelUsageData: vi.fn(async () => {}),
    loadAllRawInteractionDataShells: vi.fn(async () => []),
    loadRawInteractionData: vi.fn(),
    loadRawFileContent: vi.fn(async () => ''),
}));
vi.mock('../src/frontend_src/services/InteractionOrchestrator', () => ({ runTurnSequence: vi.fn() }));

const canTravel = { currentTools: { past_time_travel: true, future_time_travel: true } };
const hero = makePerson('hero');
const alice = makePerson('alice');
const bob = makePerson('bob');

beforeEach(() => {
    vi.clearAllMocks();
    useRuntimeStore.setState({
        allCharacters: [hero, alice, bob],
        saveEntity: vi.fn(async () => {}),
        syncEntitiesStore: vi.fn(),
    } as never);
});

/** Everyone is in town and has said a few things. */
function makeStory(extra: Record<string, unknown> = {}) {
    return makeSession(
        {
            town: [
                standing(hero, 1, canTravel),
                standing(alice, 2, canTravel),
                standing(bob, 3, canTravel),
                chat('m1', hero, 4, 'first', canTravel),
                chat('m2', alice, 5, 'second', canTravel),
                chat('m3', hero, 6, 'third', canTravel),
            ],
            forest: [],
        },
        [hero, alice, bob],
        extra,
    );
}

const carrier = (extra: Record<string, unknown> = {}) =>
    ({ id: 'carrier', character: alice, messageType: 'chat', ...canTravel, ...extra }) as unknown as BaseMessage;

async function use(tool: string, args: object, data: InteractionData = makeStory(), message = carrier()) {
    const result = await executeTool(
        { toolType: tool, args: JSON.stringify(args), rawMatch: '' },
        message,
        data,
        makeToolContext({ userInitiated: true }),
    );
    return { text: result.text, queued: message.pendingToolActions ?? [] };
}

/** A story in which Alice has already asked to travel. */
function storyWithJump(action: PendingToolAction, extra: Record<string, unknown> = {}) {
    const data = makeStory(extra);
    data.interactionHistories.town.push(
        chat('go', alice, 7, 'leaving', { parentMessageId: 'm3', pendingToolActions: [action] }),
    );
    return data;
}

const pastJump = (payload: Record<string, string> = {}): PendingToolAction =>
    ({ type: 'past_time_travel', payload: { targetMessageId: 'm1', ...payload } }) as PendingToolAction;

const futureJump = (payload: Record<string, string> = {}): PendingToolAction =>
    ({ type: 'future_time_travel', payload: { turns: '2', ...payload } }) as PendingToolAction;

const instances = (data: InteractionData) =>
    getCharacterTimelineInstances(data).map(i => `${i.character.id}:${i.timelineId ?? 'original'}`);

describe('past_time_travel tool', () => {
    it('lists earlier moments, leaving out the present one', async () => {
        const { text } = await use('past_time_travel', { action: 'list' });
        const { checkpoints } = JSON.parse(text) as { checkpoints: { message_id: string }[] };

        expect(checkpoints.map(c => c.message_id)).toEqual(['m1', 'm2']);
    });

    it('queues a jump without changing history yet', async () => {
        const data = makeStory();
        const before = structuredClone(data);

        const { queued } = await use('past_time_travel', { action: 'travel', message_id: 'm1' }, data);

        expect(queued).toEqual([
            { type: 'past_time_travel', payload: expect.objectContaining({ targetMessageId: 'm1' }) },
        ]);
        expect(data).toEqual(before);
    });

    it('accepts the short form /past_time_travel <id>', async () => {
        const message = carrier();

        await executeTool(
            parseSlashCommand('/past_time_travel m1')!,
            message,
            makeStory(),
            makeToolContext({ userInitiated: true }),
        );

        expect(message.pendingToolActions).toHaveLength(1);
    });

    // Privacy: you cannot travel to something you never witnessed.
    it('cannot target a whisper meant for someone else', async () => {
        const data = makeSession(
            {
                town: [
                    standing(alice, 1),
                    chat('secret', hero, 2, 'psst', { messageType: 'whisper', targetCharacterIds: ['bob'] }),
                    chat('open', hero, 3, 'hi'),
                ],
            },
            [hero, alice, bob],
        );

        const { text, queued } = await use('past_time_travel', { action: 'travel', message_id: 'secret' }, data);

        expect(text).toContain('not in your local history');
        expect(queued).toEqual([]);
        // ...while something said openly can be reached, so the history really was read.
        const open = await use('past_time_travel', { action: 'travel', message_id: 'open' }, data);
        expect(open.queued).toHaveLength(1);
    });
});

describe('time travel with a vehicle', () => {
    const vehicle = (extra: Record<string, unknown> = {}, state: Record<string, unknown> = {}) => ({
        transports: [{ id: 'cart', name: 'Cart', capacity: 2, maximumEnergy: 100, ...extra }],
        transportHistories: {
            cart: [{
                id: 'c1', locationId: 'town', currentEnergy: 100, isLocked: false,
                firstCreatedTimestamp: 1, lastUpdatedTimestamp: 1, ...state,
            }],
        },
    });
    const jump = (args: object, data: InteractionData) =>
        use('future_time_travel', { turns: 1, ...args }, data);

    it('takes a passenger along', async () => {
        const { queued } = await jump({ transport_id: 'cart', passenger_ids: ['bob'] }, makeStory(vehicle()));

        expect(queued[0].payload).toMatchObject({ transportId: 'cart', passengerIds: 'bob' });
    });

    it.each([
        ['passengers without a vehicle', { passenger_ids: ['bob'] }, vehicle(), 'requires a transport_id'],
        ['a vehicle that is elsewhere', { transport_id: 'cart' }, vehicle({}, { locationId: 'forest' }), 'is not at'],
        ['a locked vehicle', { transport_id: 'cart' }, vehicle({}, { isLocked: true }), 'is locked'],
        ['too many travellers', { transport_id: 'cart', passenger_ids: ['bob'] }, vehicle({ capacity: 1 }), 'exceeds combined'],
        ['a stranger', { transport_id: 'cart', passenger_ids: ['zed'] }, vehicle(), 'not found'],
    ])('refuses %s', async (_label, args, extra, message) => {
        const { text, queued } = await jump(args, makeStory(extra));

        expect(text).toContain(message);
        expect(queued).toEqual([]);
    });

    it('refuses a passenger who is not allowed to time travel', async () => {
        const data = makeStory(vehicle());
        data.interactionHistories.town[2].currentTools = {} as never; // Bob

        const { text } = await jump({ transport_id: 'cart', passenger_ids: ['bob'] }, data);

        expect(text).toContain('capability');
    });

    // A bare "bob" means the newest Bob, so "bob.0" has to stay "bob.0" until the jump happens.
    it('takes the younger self when "bob.0" is asked for', async () => {
        const data = makeSession(
            {
                town: [
                    standing(alice, 1, canTravel),
                    standing(bob, 2, canTravel),
                    standing(bob, 3, { ...canTravel, timelineId: 1 }),
                    chat('m1', alice, 4, 'hi'),
                ],
            },
            [alice, bob],
            vehicle(),
        );
        const message = chat('go', alice, 5, 'go', { parentMessageId: 'm1', ...canTravel }) as unknown as BaseMessage;
        const args = { action: 'travel', message_id: 'm1', transport_id: 'cart', passenger_ids: ['bob.0'] };
        const { queued } = await use('past_time_travel', args, data, message);
        expect(queued).toHaveLength(1);

        // A new object, as the app would make: history is cached per session object.
        const { interactionData: branch } = await processTimeTravelPendingActions({
            ...data,
            interactionHistories: { town: [...data.interactionHistories.town, message as never] },
        });

        // Bob's arrival is the last message, and points back at where he left from.
        const arrival = branch.interactionHistories.town.at(-1)!;
        expect(arrival.character.id).toBe('bob');
        expect(arrival.parentMessageId).toBe('at-bob-2');
    });
});

describe('future_time_travel tool', () => {
    it.each([0, -2, 1.5])('rejects turns=%s', async turns => {
        const { text, queued } = await use('future_time_travel', { turns });

        expect(text).toContain('Parameter "turns"');
        expect(queued).toEqual([]);
    });

    it('queues the jump', async () => {
        const { queued } = await use('future_time_travel', { turns: 3 });

        expect(queued[0].payload).toMatchObject({ turns: '3' });
    });

    it('records that the traveller wants to leave quietly', async () => {
        const { queued } = await use('future_time_travel', { turns: 1, quiet_leave: true });

        expect(queued[0].payload).toMatchObject({ quietLeave: 'true' });
    });

    // Quiet actions have no text on purpose. A model told it failed might try again.
    it('reports a quiet departure as a success', async () => {
        const { text } = await use('future_time_travel', { turns: 1, quiet_leave: true });

        expect(text).not.toBe('Something went wrong');
    });
});

describe('carrying out a jump into the past', () => {
    it('does nothing when no jump is queued, or once aborted', async () => {
        const data = makeStory();
        const stop = new AbortController();
        stop.abort();
        const queued = storyWithJump(pastJump());

        expect((await processTimeTravelPendingActions(data)).interactionData).toBe(data);
        expect((await processTimeTravelPendingActions(queued, { signal: stop.signal })).interactionData).toBe(queued);
    });

    it('opens a new branch and keeps the original chat whole', async () => {
        const data = storyWithJump(pastJump());

        const { interactionData: branch, branchedToNewSession } = await processTimeTravelPendingActions(data);

        expect(branchedToNewSession).toBe(true);
        expect(branch.id).not.toBe(data.id);
        expect(branch.parentInteractionDataId).toBe(data.id);
        expect(ids(data.interactionHistories.town)).toContain('go');
    });

    it('cuts the room back to that moment, then adds the arrival', async () => {
        const { interactionData: branch } = await processTimeTravelPendingActions(storyWithJump(pastJump()));
        const town = branch.interactionHistories.town;

        expect(ids(town.slice(0, -1))).toEqual(['at-hero-1', 'at-alice-2', 'at-bob-3', 'm1']);
        expect(town.at(-1)).toMatchObject({
            character: { id: 'alice' },
            timelineId: 1,
            text: '[Arrived from the future at "Town"]',
            isConverged: true,
        });
        expect(instances(branch)).toEqual(expect.arrayContaining(['alice:original', 'alice:1']));
    });

    it('removes the queued jump, so returning to the old chat cannot repeat it', async () => {
        const { interactionData: branch } = await processTimeTravelPendingActions(storyWithJump(pastJump()));
        const firstSave = vi.mocked(saveRawInteractionData).mock.calls[0][0];
        const queued = (d: InteractionData) =>
            Object.values(d.interactionHistories).flat().filter(m => m.pendingToolActions);

        expect(queued(firstSave)).toEqual([]);
        expect(queued(branch)).toEqual([]);
    });

    it('the traveller remembers the future; the original self does not', async () => {
        const { interactionData: branch } = await processTimeTravelPendingActions(storyWithJump(pastJump()));
        const memory = (timeline?: number) =>
            ids(getPerspectiveMessageHistory(branch, alice, undefined, undefined, timeline));

        expect(memory(1)).toContain('m3');
        expect(memory(undefined)).not.toContain('m3');
    });

    it('brings passengers along as their own next version', async () => {
        const { interactionData: branch } = await processTimeTravelPendingActions(
            storyWithJump(pastJump({ passengerIds: 'bob' })),
        );

        expect(instances(branch)).toEqual(expect.arrayContaining(['bob:original', 'bob:1', 'alice:1']));
    });

    it('arrives without a message when asked to be quiet', async () => {
        const { interactionData: branch } = await processTimeTravelPendingActions(
            storyWithJump(pastJump({ quietEnter: 'true' })),
        );

        expect(branch.interactionHistories.town.at(-1)).toMatchObject({ messageType: 'interaction', timelineId: 1 });
    });

    it('rewinds the rooms left behind too', async () => {
        const data = makeSession(
            {
                forest: [standing(alice, 1), chat('then', alice, 2, 'in the forest')],
                town: [
                    standing(alice, 3),
                    chat('now', alice, 4, 'leaving', {
                        pendingToolActions: [pastJump({ targetMessageId: 'then' })],
                    }),
                ],
            },
            [alice],
        );

        const { interactionData: branch } = await processTimeTravelPendingActions(data);

        // Her original self is back where she was at that moment.
        expect(getCurrentLocationId(branch, alice, 0)).toBe('forest');
    });
});

describe('carrying out a jump into the future', () => {
    it('removes the traveller from the scene while in transit', async () => {
        const { interactionData, futureTimeTravelRequests, branchedToNewSession } =
            await processTimeTravelPendingActions(storyWithJump(futureJump()));

        expect(branchedToNewSession).toBe(false);
        expect(futureTimeTravelRequests).toEqual([expect.objectContaining({ turns: 2, locationId: 'town' })]);
        expect(interactionData.interactionHistories.town.at(-1)).toMatchObject({ isPresent: false });
        expect(instances(interactionData)).not.toContain('alice:original');
    });

    async function depart() {
        const { interactionData, futureTimeTravelRequests } =
            await processTimeTravelPendingActions(storyWithJump(futureJump()));
        return { data: interactionData, request: futureTimeTravelRequests[0] };
    }

    it('lands as the next version, linked to the departure', async () => {
        const { data, request } = await depart();
        const before = data.interactionHistories.town.length;

        const landed = completeFutureTimeTravelArrival(data, request);

        expect(landed.interactionHistories.town.at(-1)).toMatchObject({
            timelineId: 1,
            isPresent: true,
            parentMessageId: request.departureMessageId,
            text: '[Arrived from the past at "Town"]',
        });
        expect(instances(landed)).toContain('alice:1');
        expect(data.interactionHistories.town).toHaveLength(before); // input untouched
    });

    it.each([
        [false, 'nobody else spoke meanwhile'],
        [true, 'someone else spoke meanwhile'],
    ])('isConverged is %s when %s', async (expected, _label) => {
        const { data, request } = await depart();
        if (expected) {
            data.interactionHistories.town.push(chat('later', bob, request.departureTimestamp + 1, 'hm'));
        }

        const landed = completeFutureTimeTravelArrival(data, request);

        expect(landed.interactionHistories.town.at(-1)).toMatchObject({ isConverged: expected });
    });
});

// While the skipped turns play, only the app remembers who is travelling. Close it, and the
// note saved with the chat is all that is left to bring them back.
describe('a jump cut off by closing the app', () => {
    const nobodyIsTravelling = () => false;
    const arrivals = (data: InteractionData) =>
        data.interactionHistories.town.filter(m => m.timelineId === 1 && 'isPresent' in m && m.isPresent);

    async function depart() {
        const { interactionData } = await processTimeTravelPendingActions(storyWithJump(futureJump()));
        return interactionData;
    }

    it('is noted with the chat while the traveller is away, and forgotten once they land', async () => {
        const away = await depart();
        expect(away.pendingFutureArrivals).toHaveLength(1);

        const landed = landStrandedTravellers(away, nobodyIsTravelling);

        expect(instances(landed)).toContain('alice:1');
        expect(landed.pendingFutureArrivals).toEqual([]);
    });

    // An older copy of the chat can be saved over a newer one, bringing the note back.
    it('never lands the same traveller twice', async () => {
        const away = await depart();
        const landed = landStrandedTravellers(away, nobodyIsTravelling);

        const again = landStrandedTravellers(
            { ...landed, pendingFutureArrivals: away.pendingFutureArrivals },
            nobodyIsTravelling,
        );

        expect(arrivals(again)).toHaveLength(1);
        expect(again.pendingFutureArrivals).toEqual([]);
    });

    it('is still noted after the chat is saved and opened again', async () => {
        // A pretend server that keeps the files in memory, so the real saving and loading can run.
        const files = new Map<string, string>();
        vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
            const path = new URL(url, 'http://localhost').pathname;
            if (options?.method === 'PUT') {
                files.set(path, String(options.body));
                return new Response('{}');
            }
            const body = path === '/ping' ? '{}' : files.get(path); // "ping" asks: are you there?
            return body
                ? new Response(body, { headers: { 'content-type': 'application/json' } })
                : new Response('', { status: 404 });
        }));
        const storage = await vi.importActual<typeof import('../src/frontend_src/storages/serverStorage')>(
            '../src/frontend_src/storages/serverStorage',
        );
        const away = await depart();

        await storage.saveRawInteractionData(away);
        const reopened = (await storage.loadRawInteractionData(away.id, [hero, alice, bob]))!;
        vi.unstubAllGlobals();

        expect(reopened.pendingFutureArrivals).toEqual(away.pendingFutureArrivals);
        expect(instances(landStrandedTravellers(reopened, nobodyIsTravelling))).toContain('alice:1');
    });
});

describe('through the coordinator', () => {
    const turn = vi.mocked(runTurnSequence);

    beforeEach(() => {
        turn.mockReset();
        turn.mockImplementation(async data => ({ interactionData: data, isCompleted: true }));
        chatSessionCoordinator.setDependencies({ isMultiplayerClient: false, joinProtagonist: null, addToast: vi.fn() });
        useRuntimeStore.setState({ interactionData: makeStory(), localProtagonist: hero });
    });

    const now = () => useRuntimeStore.getState().interactionData!;

    it('plays the skipped turns, then lands', async () => {
        await chatSessionCoordinator.sendMessage('/future_time_travel 3');

        expect(turn).toHaveBeenCalledTimes(4); // 3 skipped turns + the normal reply
        expect(instances(now())).toContain('hero:1');
    });

    it('switches to the new branch after a jump into the past', async () => {
        const original = now().id;

        await chatSessionCoordinator.sendMessage('/past_time_travel m1');

        expect(now().id).not.toBe(original);
        expect(now().parentInteractionDataId).toBe(original);
    });

    it('lands a traveller left behind when their chat is opened', async () => {
        const { interactionData } = await processTimeTravelPendingActions(storyWithJump(futureJump()));
        useRuntimeStore.setState({ interactionData });

        chatSessionCoordinator.landStrandedTravellers();

        expect(instances(now())).toContain('alice:1');
        expect(saveRawInteractionData).toHaveBeenCalledWith(now());
    });

    // Opening the chat runs that same check, and it may happen while a jump is still being played.
    it('leaves a jump alone while its turns are playing', async () => {
        const arrivedEarly: boolean[] = [];
        turn.mockImplementation(async data => {
            chatSessionCoordinator.landStrandedTravellers();
            arrivedEarly.push(instances(now()).includes('hero:1'));
            return { interactionData: data, isCompleted: true };
        });

        await chatSessionCoordinator.sendMessage('/future_time_travel 3');

        expect(arrivedEarly.slice(0, 3)).toEqual([false, false, false]);
        expect(instances(now())).toContain('hero:1');
        expect(now().pendingFutureArrivals).toEqual([]);
    });

    // The departure is already written, so the arrival must happen even if the turns are cut short.
    it.each([
        ['Stop is pressed', () => chatSessionCoordinator.stopGeneration(true)],
        ['the model fails', () => { throw new Error('model offline'); }],
    ])('still lands the traveller when %s on the way', async (_label, interrupt) => {
        let played = 0;
        turn.mockImplementation(async data => {
            if (++played === 2) interrupt();
            return { interactionData: data, isCompleted: true };
        });

        await chatSessionCoordinator.sendMessage('/future_time_travel 3');

        expect(instances(now())).toContain('hero:1');
    });
});
