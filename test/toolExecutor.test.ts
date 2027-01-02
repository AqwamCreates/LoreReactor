// ToolExecutor.ts: AI characters call these tools, so the input is whatever a model
// decided to type. These tests cover parsing, the permission gate and the tools that
// change game state.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    TOOL_DEFINITIONS,
    TOOL_EMOJI_MAP,
    VALID_ENTITY_TYPES,
    normalizeEntityType,
    parsePythonArgs,
    executeTool,
    executeTools,
    executeDiceRoll,
    formatToolDisplay,
    getFallbackToolResult,
    processPendingToolActions,
    type ToolExecutionContext,
} from '../src/frontend_src/services/ToolExecutor';
import { parseSlashCommand } from '../src/frontend_src/services/ToolInvocationParser';
import { getCurrentLocationId } from '../src/frontend_src/utilities/locationLogic';
import type { BaseMessage, InteractionData, tool } from '../src/frontend_src/types';
import { makePerson, makeSession, makeToolContext, makeLocation, standing } from './sessionHelpers';

vi.mock('../src/frontend_src/storages/serverStorage', async importOriginal => ({
    ...(await importOriginal<object>()),
    loadRawInteractionData: vi.fn(),
    loadRawFileContent: vi.fn(async () => ''),
}));

// The tools that touch the real computer are replaced, so tests can see what they were asked to do.
const server = vi.hoisted(() => ({
    runShellCommand: vi.fn(async () => ({ success: true, stdout: 'ok' })),
    readFile: vi.fn(async () => ({ success: true })),
    runBrowserCommand: vi.fn(async () => ({ success: true, message: 'Opened.' })),
}));
vi.mock('../src/frontend_src/services/browserAgent', async importOriginal => ({
    ...(await importOriginal<object>()),
    runBrowserCommand: server.runBrowserCommand,
}));
vi.mock('../src/frontend_src/utilities/serverTools', async importOriginal => ({
    ...(await importOriginal<object>()),
    ...server,
}));

const hero = makePerson('hero');
const alice = makePerson('alice');
const bob = makePerson('bob');

/** Hero, Alice and Bob all standing in town. */
function makeTown(extra: Record<string, unknown> = {}): InteractionData {
    return makeSession(
        { town: [standing(hero, 1), standing(alice, 2), standing(bob, 3)], forest: [] },
        [hero, alice, bob],
        extra,
    );
}

/** The message a character is busy writing while they use a tool. */
function carrier(toolName: string, extra: Record<string, unknown> = {}): BaseMessage {
    return {
        id: 'carrier',
        character: alice,
        messageType: 'chat',
        currentTools: { [toolName]: true },
        firstCreatedTimestamp: 100,
        lastUpdatedTimestamp: 100,
        ...extra,
    } as unknown as BaseMessage;
}

/** Runs one tool as if the user typed it (no permission prompt). */
function run(
    toolName: string,
    args: unknown,
    message: BaseMessage = carrier(toolName),
    data: InteractionData = makeTown(),
    context: Partial<ToolExecutionContext> = { userInitiated: true },
) {
    const text = typeof args === 'string' ? args : JSON.stringify(args);
    return executeTool(
        { toolType: toolName, args: text, rawMatch: '' },
        message,
        data,
        makeToolContext(context),
    );
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe('parsePythonArgs', () => {
    it('reads JSON', () => {
        const args = parsePythonArgs('{"action":"add","qty":3,"quiet_leave":true}');

        expect(args.isJson).toBe(true);
        expect(args.get(0, 'action')).toBe('add');
        expect(args.getNumber(0, 'qty')).toBe(3);
        expect(args.getBoolean(0, 'quiet_leave')).toBe(true);
    });

    it('reads positional and keyword arguments', () => {
        const args = parsePythonArgs('add,"iron sword",qty=2');

        expect(args.positional).toEqual(['add', 'iron sword']);
        expect(args.kwargs).toEqual({ qty: '2' });
    });

    it('accepts the curly quotes that phones and some models type', () => {
        expect(parsePythonArgs('text=\u201chello there\u201d').get(0, 'text')).toBe('hello there');
    });

    it('unwraps a function-call wrapper', () => {
        expect(parsePythonArgs('dice(2,6)').positional).toEqual(['2', '6']);
    });

    it('keeps commas that sit inside quotes or brackets', () => {
        expect(parsePythonArgs('"a, b",c').positional).toEqual(['a, b', 'c']);
        expect(parsePythonArgs('[1,2],c').positional).toEqual(['[1,2]', 'c']);
    });

    it('does not let a JSON call fall back to positional values', () => {
        expect(parsePythonArgs('{"other":"x"}').get(0, 'action')).toBeUndefined();
    });

    it('matches JSON keys without caring about capital letters', () => {
        expect(parsePythonArgs('{"Action":"list"}').get(0, 'action')).toBe('list');
    });

    it.each(['', '   ', '{broken', '((((', '"unclosed'])('survives the bad input %j', input => {
        expect(() => parsePythonArgs(input)).not.toThrow();
    });
});

describe('slash commands, exactly as typed', () => {
    beforeEach(() => {
        vi.clearAllMocks(); // forget what the fake server was asked in earlier tests
    });

    async function typed(input: string) {
        const call = parseSlashCommand(input)!;
        const message = carrier(call.toolType, { inventory: { coin: 5 } });
        const result = await executeTool(call, message, makeTown(), makeToolContext({ userInitiated: true }));
        return { text: result.text, message };
    }

    // This is the exact format the tools' own help text shows.
    it('accepts a space after each comma', async () => {
        const { message } = await typed('/inventory action="add", item="sword", qty=2');

        expect(message.inventory).toEqual({ coin: 5, sword: 2 });
    });

    it('accepts a space after each comma inside brackets', async () => {
        const { message } = await typed('/whisper(target="bob", text="psst")');

        expect(message.pendingToolActions).toHaveLength(1);
    });

    // Without quotes, the whole line is the value, not just its first word.
    it.each([
        ['/calculator 2 + 2', '4'],
        ['/narrate The rain starts', 'The rain starts'],
    ])('%s', async (input, expected) => {
        expect((await typed(input)).text).toBe(expected);
    });

    it('keeps the whole of an unquoted thought', async () => {
        expect((await typed('/think I should leave')).text).toContain('I should leave');
    });

    it('runs the shell command that was typed, flags and all', async () => {
        await typed('/shell ls -la');

        expect(server.runShellCommand).toHaveBeenCalledWith('ls -la');
    });

    // A colon does not always mean "keyword: value". Addresses have one too.
    it.each([
        ['/home/me/my notes.txt'],
        ['C:\\Users\\me\\notes.txt'],
    ])('reads the file at %s', async path => {
        await typed(`/read_file ${path}`);

        expect(server.readFile).toHaveBeenCalledWith(path);
    });

    it('opens a URL', async () => {
        await typed('/browser open https://example.com/page');

        expect(server.runBrowserCommand).toHaveBeenCalledWith({ action: 'open', value: 'https://example.com/page', text: '' }, undefined);
    });
});

describe('normalizeEntityType', () => {
    it.each(VALID_ENTITY_TYPES)('accepts the canonical name %s', type => {
        expect(normalizeEntityType(type)).toBe(type);
    });

    it('ignores case, spaces, dashes and underscores', () => {
        expect(normalizeEntityType('Audio_Track')).toBe('audioTrack');
        expect(normalizeEntityType('TTS models')).toBe('textToSpeechModel');
    });

    it('returns null for unknown or empty names', () => {
        expect(normalizeEntityType('dragon')).toBeNull();
        expect(normalizeEntityType('')).toBeNull();
    });

    // The input is lower-cased first, so the lookup table's keys must be lower case too.
    it('accepts the plural TTS strategy name', () => {
        expect(normalizeEntityType('textToSpeechModelStrategies')).toBe('textToSpeechModelStrategy');
    });
});

// A "consistency" test: it guards every tool at once, including ones added later.
describe('TOOL_DEFINITIONS', () => {
    const tools = Object.keys(TOOL_DEFINITIONS) as tool[];

    it.each(tools)('%s is internally consistent', name => {
        const def = TOOL_DEFINITIONS[name];
        const properties = Object.keys(def.inputSchema.properties);

        expect(def.name).toBe(name);
        expect(TOOL_EMOJI_MAP[name]).toBeTruthy();
        for (const required of def.inputSchema.required ?? []) expect(properties).toContain(required);
        for (const fields of Object.values(def.actionRequired ?? {})) {
            for (const field of fields) expect(properties).toContain(field);
        }
        // The examples are shown to the model, so they must obey the schema.
        for (const example of def.examples as Record<string, unknown>[]) {
            for (const key of Object.keys(example)) expect(properties).toContain(key);
            for (const key of def.inputSchema.required ?? []) expect(example).toHaveProperty(key);
        }
    });
});

describe('executeTool: the gate in front of every tool', () => {
    it('refuses a tool that is switched off', async () => {
        const result = await run('coin', '{}', carrier('coin', { currentTools: { coin: false } }));

        expect(result.text).toBe('Tool disabled');
    });

    it('refuses to start after the turn was stopped', async () => {
        const stop = new AbortController();
        stop.abort();

        const result = await run('coin', '{}', carrier('coin'), makeTown(), { signal: stop.signal });

        expect(result.text).toContain('aborted');
    });

    it('returns the schema when called with no arguments', async () => {
        const result = await run('inventory', '');

        expect(JSON.parse(result.text).name).toBe('inventory');
    });

    it.each([
        ['an unknown parameter', { expression: '1+1', sneaky: true }, 'Unknown parameter'],
        ['a missing required parameter', {}, 'Missing required parameter'],
        ['a wrong type', { expression: 5 }, 'must be of type'],
    ])('rejects %s', async (_label, args, message) => {
        const result = await run('calculator', args);

        expect(result.text).toContain(message);
    });

    it('rejects a value outside the allowed list', async () => {
        const result = await run('inventory', { action: 'explode' });

        expect(result.text).toContain('must be one of');
    });

    it('reports broken JSON and does not run the tool', async () => {
        const result = await run('calculator', '{"expression": ');

        expect(result.text).toContain('Invalid JSON arguments');
    });

    it('turns a crash inside a tool into a normal result', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(Math, 'random').mockImplementation(() => {
            throw new Error('boom');
        });

        const result = await run('coin', '{}');

        expect(result.text).toBe('Something went wrong');
    });
});

// Security-sensitive: tools such as `shell` can act on the user's real computer.
describe('executeTool: permissions', () => {
    const shellCall = { command: 'echo hi' };
    const fromModel = (extra: Partial<ToolExecutionContext>) =>
        run('shell', shellCall, carrier('shell'), makeTown(), extra);
    const decision = (isBlacklisted: boolean, expirationTimestamp?: number) => ({
        alice: { shell: { startTimestamp: 0, expirationTimestamp, isBlacklisted } },
    });

    it('declines when there is nobody to ask', async () => {
        expect((await fromModel({})).text).toBe('User declined this tool');
    });

    it('asks, and remembers a "no" for the rest of the turn', async () => {
        const ask = vi.fn(async () => false);
        const context = makeToolContext({ requestToolPermission: ask });
        const call = { toolType: 'shell', args: JSON.stringify(shellCall), rawMatch: '' };

        const results = await executeTools([call, call, call], carrier('shell'), makeTown(), context);

        expect(results.map(r => r.text)).toEqual(Array(3).fill('User declined this tool'));
        expect(ask).toHaveBeenCalledTimes(1);
    });

    it('never asks for a blacklisted tool', async () => {
        const ask = vi.fn(async () => true);

        const result = await fromModel({ toolPermissions: decision(true), requestToolPermission: ask });

        expect(result.text).toBe('User declined this tool');
        expect(ask).not.toHaveBeenCalled();
    });

    it('asks again once a whitelist entry has expired', async () => {
        const ask = vi.fn(async () => false);

        await fromModel({ toolPermissions: decision(false, 1), requestToolPermission: ask });

        expect(ask).toHaveBeenCalledTimes(1);
    });

    it('stops if the turn is cancelled while the question is open', async () => {
        const stop = new AbortController();

        const result = await fromModel({
            signal: stop.signal,
            requestToolPermission: async () => {
                stop.abort();
                return true;
            },
        });

        expect(result.text).toContain('aborted');
    });

    it('does not ask for harmless in-world tools', async () => {
        const ask = vi.fn(async () => false);

        const result = await run('coin', '{}', carrier('coin'), makeTown(), { requestToolPermission: ask });

        expect(result.text).toMatch(/coin shows (heads|tails)/);
        expect(ask).not.toHaveBeenCalled();
    });
});

describe('executeTools', () => {
    it('stops running the list once aborted', async () => {
        const stop = new AbortController();
        vi.spyOn(Math, 'random').mockImplementation(() => {
            stop.abort();
            return 0;
        });
        const call = { toolType: 'coin', args: '{}', rawMatch: '' };

        const results = await executeTools(
            [call, call],
            carrier('coin'),
            makeTown(),
            makeToolContext({ signal: stop.signal, userInitiated: true }),
        );

        expect(results).toHaveLength(1);
    });
});

describe('dice and random numbers', () => {
    beforeEach(() => {
        vi.spyOn(Math, 'random').mockReturnValue(0.999); // always the highest face
    });

    it.each([
        ['2d6+3', '15 (Rolls: [6, 6])'],
        ['2d6-3', '9 (Rolls: [6, 6])'],
        ['d20', '20'],
        ['20', '20'],
        ['', '6'],
        ['sides=8 count=2', '16 (Rolls: [8, 8])'],
    ])('dice(%j)', (args, expected) => {
        expect(executeDiceRoll(args).text).toBe(expected);
    });

    it.each(['0d6', '2d0', 'banana'])('rejects dice(%j)', args => {
        expect(executeDiceRoll(args).text).toContain('Invalid dice notation');
    });

    it('random_number swaps a reversed range', async () => {
        const result = await run('random_number', { min: 10, max: 1 });

        expect(result.text).toBe('10');
    });

    it('pick accepts a comma list', async () => {
        const result = await run('pick', 'options="left,right"');

        expect(result.text).toBe('right');
    });

    it('subtracts a second group of dice', () => {
        vi.spyOn(Math, 'random').mockReturnValue(0); // always 1

        // 1 + 1 (two d6) - 1 (one d4)
        expect(executeDiceRoll('2d6-1d4').text).toMatch(/^1\b/);
    });

    it('keeps a modifier written between groups', () => {
        vi.spyOn(Math, 'random').mockReturnValue(0);

        // 1 + 1 + 3 + 1
        expect(executeDiceRoll('2d6+3+1d4').text).toMatch(/^6\b/);
    });

    it('random_number 0-10 can return 0', async () => {
        vi.spyOn(Math, 'random').mockReturnValue(0);

        expect((await run('random_number', '0-10')).text).toBe('0');
    });
});

describe('calculator', () => {
    it.each([
        ['(15 * 7) + 3', '108'],
        ['2^10', '1024'],
        ['0.1+0.2', '0.3'],
    ])('%s = %s', async (expression, expected) => {
        expect((await run('calculator', { expression })).text).toBe(expected);
    });

    it('refuses anything that is not arithmetic (it is evaluated as code)', async () => {
        const result = await run('calculator', { expression: 'process.exit(1)' });

        expect(result.text).toContain('Invalid math characters');
    });

    it('refuses division by zero', async () => {
        const result = await run('calculator', { expression: '1/0' });

        expect(result.text).toContain('Non-finite');
    });

    // To JavaScript a comma means "forget the left side", so it must not reach the evaluator.
    it('reads 2,500 as one number', async () => {
        expect((await run('calculator', { expression: '2,500*2' })).text).toBe('5000');
    });
});

describe('timer', () => {
    const set = (duration: string) => run('timer', { action: 'set', name: 'tea', duration });

    it('reads "1.5h" as an hour and a half', async () => {
        expect((await set('1.5h')).text).toContain('1h 30m');
    });

    it('does not read "2d" as 2 seconds', async () => {
        expect((await set('2d')).text).not.toContain('for 2s');
    });

    // Typed as a slash command, every space starts a new word, so "5 minutes" arrives as two.
    const typed = async (input: string, toolName: string) =>
        (await executeTool(parseSlashCommand(input)!, carrier(toolName), makeTown(), makeToolContext({ userInitiated: true }))).text;

    it.each([
        ['/timer set tea 5 minutes', 'set for 5m'],
        ['/timer set tea 1h 30m', 'set for 1h 30m'],
        ['/timer set tea 1 hour and 30 minutes', 'set for 1h 30m'],
        ['/timer set tea "5 minutes"', 'set for 5m'],
        ['/timer set tea 90', 'set for 1m 30s'],
    ])('reads all of %s', async (input, expected) => {
        expect(await typed(input, 'timer')).toContain(expected);
    });

    it('asks again instead of guessing when part of the duration makes no sense', async () => {
        expect(await typed('/timer set tea 5 minutez', 'timer')).toContain('[Error');
    });

    it('knows where a spaced duration ends and the description starts', async () => {
        expect(await typed('/schedule set patrol 5 minutes guards change', 'schedule')).toContain('in 5m: guards change');
    });

    it('does the same for a delayed reply', async () => {
        const reply = await typed('/schedule_response 2 hours check on her', 'schedule_response');

        expect(reply).toContain('check on her');
        expect(reply).not.toContain('hours check');
    });
});

describe('inventory', () => {
    it('adds, removes and drops an item that reaches zero', async () => {
        const message = carrier('inventory');

        await run('inventory', { action: 'add', item: 'apple', qty: 3 }, message);
        await run('inventory', { action: 'remove', item: 'apple', qty: 1 }, message);
        expect(message.inventory).toEqual({ apple: 2 });

        await run('inventory', { action: 'remove', item: 'apple', qty: 5 }, message);
        expect(message.inventory).toEqual({});
    });

    // Otherwise "add -5" would quietly remove, and "remove -5" would add.
    it.each(['add', 'remove'])('refuses to %s a negative amount', async action => {
        const message = carrier('inventory', { inventory: { apple: 3 } });

        const result = await run('inventory', { action, item: 'apple', qty: -5 }, message);

        expect(result.text).toContain('[Error');
        expect(message.inventory).toEqual({ apple: 3 });
    });

    it('starts from the latest saved inventory without editing history', async () => {
        const saved = standing(alice, 2, { inventory: { rope: 1 } });
        const data = makeSession({ town: [saved] }, [alice]);
        const message = carrier('inventory');

        await run('inventory', { action: 'add', item: 'rope' }, message, data);

        expect(message.inventory).toEqual({ rope: 2 });
        expect(saved.inventory).toEqual({ rope: 1 });
    });
});

describe('trade', () => {
    const setup = () => {
        const bobsState = standing(bob, 3, { inventory: { gem: 2 } });
        const data = makeSession(
            { town: [standing(alice, 2), bobsState] },
            [alice, bob],
        );
        const message = carrier('trade', { inventory: { coin: 5 } });
        return { data, message, bobsState };
    };

    it('give moves items across', async () => {
        const { data, message, bobsState } = setup();

        await run('trade', { action: 'give', target_character_id: 'bob', item: 'coin', qty: 2 }, message, data);

        expect(message.inventory).toEqual({ coin: 3 });
        expect(bobsState.inventory).toEqual({ gem: 2, coin: 2 });
    });

    it('take refuses more than the target owns', async () => {
        const { data, message, bobsState } = setup();

        const result = await run(
            'trade', { action: 'take', target_character_id: 'bob', item: 'gem', qty: 3 }, message, data,
        );

        expect(result.text).toContain('only has 2x');
        expect(bobsState.inventory).toEqual({ gem: 2 });
    });

    // Alice offers 2 coins for 1 gem. The offer is saved on her own latest message,
    // and Bob answers it from the message he is busy writing.
    const offered = async () => {
        const alicesState = standing(alice, 2, { inventory: { coin: 5 } });
        const bobsState = standing(bob, 3, { inventory: { gem: 2 } });
        const data = makeSession({ town: [alicesState, bobsState] }, [alice, bob]);
        const alicesTurn = carrier('trade', { inventory: { coin: 5 } });
        await run(
            'trade',
            { action: 'offer', target_character_id: 'bob', give_items: { coin: 2 }, take_items: { gem: 1 } },
            alicesTurn,
            data,
        );
        alicesState.activeToolActions = alicesTurn.activeToolActions; // her turn is over and saved
        const [offer] = alicesTurn.activeToolActions!.tradeOffers!;
        const bobsTurn = carrier('trade', { character: bob, inventory: { gem: 2 } });
        const answer = (action: string) => run('trade', { action, offer_id: offer.id }, bobsTurn, data);
        return { data, alicesState, alicesTurn, bobsTurn, offer, answer };
    };

    it('accepting an offer moves the items both ways', async () => {
        const { alicesState, bobsTurn, answer } = await offered();

        await answer('accept');

        expect(bobsTurn.inventory).toEqual({ gem: 1, coin: 2 });
        expect(alicesState.inventory).toEqual({ coin: 3, gem: 1 });
        expect(alicesState.activeToolActions!.tradeOffers).toEqual([]);
    });

    it('cannot be accepted twice', async () => {
        const { bobsTurn, answer } = await offered();

        await answer('accept');
        const again = await answer('accept');

        expect(again.text).toContain('not found');
        expect(bobsTurn.inventory).toEqual({ gem: 1, coin: 2 });
    });

    it('moves nothing when the offerer has since spent the items', async () => {
        const { alicesState, bobsTurn, answer } = await offered();
        alicesState.inventory = { coin: 1 };

        const result = await answer('accept');

        expect(result.text).toContain('no longer has');
        expect(bobsTurn.inventory).toEqual({ gem: 2 });
        expect(alicesState.inventory).toEqual({ coin: 1 });
        expect(alicesState.activeToolActions!.tradeOffers).toHaveLength(1);
    });

    it('declining removes the offer and keeps the items where they are', async () => {
        const { alicesState, bobsTurn, answer } = await offered();

        await answer('decline');

        expect(alicesState.activeToolActions!.tradeOffers).toEqual([]);
        expect(alicesState.inventory).toEqual({ coin: 5 });
        expect(bobsTurn.inventory).toEqual({ gem: 2 });
    });

    it('lists an offer for the person it was made to', async () => {
        const { data, bobsTurn, offer } = await offered();

        const result = await run('trade', { action: 'list_offers' }, bobsTurn, data);

        expect(result.text).toContain(`Offer [${offer.id}] from`);
    });

    it('does not let the offerer accept their own offer, but they can withdraw it', async () => {
        const { data, alicesTurn, offer } = await offered();

        const accept = await run('trade', { action: 'accept', offer_id: offer.id }, alicesTurn, data);
        expect(accept.text).toContain('[Error');
        expect(alicesTurn.inventory).toEqual({ coin: 5 });

        await run('trade', { action: 'decline', offer_id: offer.id }, alicesTurn, data);
        expect(alicesTurn.activeToolActions!.tradeOffers).toEqual([]);
    });

    // A negative gift would be a theft, and a negative theft a gift.
    it('refuses to give a negative amount', async () => {
        const { data, message, bobsState } = setup();

        await run('trade', { action: 'give', target_character_id: 'bob', item: 'coin', qty: -5 }, message, data);

        expect(message.inventory).toEqual({ coin: 5 });
        expect(bobsState.inventory).toEqual({ gem: 2 });
    });

    it('refuses to take a negative amount', async () => {
        const { data, message, bobsState } = setup();

        await run('trade', { action: 'take', target_character_id: 'bob', item: 'gem', qty: -5 }, message, data);

        expect(bobsState.inventory).toEqual({ gem: 2 });
    });
});

describe('move', () => {
    it('queues a move instead of teleporting straight away', async () => {
        const message = carrier('move');

        await run('move', { location_id: 'forest' }, message);

        expect(message.pendingToolActions).toEqual([
            expect.objectContaining({ type: 'move' }),
        ]);
    });

    it('will not enter a locked room', async () => {
        const data = makeTown({
            locationHistories: {
                forest: [{ id: 'l1', isLocked: true, firstCreatedTimestamp: 1, lastUpdatedTimestamp: 1 }],
            },
        });
        const message = carrier('move');

        const result = await run('move', { location_id: 'forest' }, message, data);

        expect(result.text).toContain('is locked');
        expect(message.pendingToolActions).toBeUndefined();
    });

    it('will not jump to a room that is not connected', async () => {
        const data = makeTown({
            locations: [
                makeLocation('town'),
                makeLocation('forest'),
                makeLocation('cave', { locationIdBindings: ['forest'] }),
            ],
        });

        const result = await run('move', { location_id: 'cave' }, carrier('move'), data);

        expect(result.text).toContain('not adjacent');
    });

    // Quiet actions have no text on purpose. A model told it failed might try again.
    it('reports a quiet departure as a success', async () => {
        const message = carrier('move');

        const result = await run('move', { location_id: 'forest', quiet_leave: true }, message);

        expect(result.text).not.toBe('Something went wrong');
        expect(message.pendingToolActions).toHaveLength(1);
    });
});

// Tools only *queue* changes; this function applies them afterwards.
describe('processPendingToolActions', () => {
    const withPending = (actions: object[]) =>
        makeSession(
            {
                town: [
                    standing(hero, 1),
                    standing(bob, 2),
                    standing(alice, 3, { pendingToolActions: actions, remainingActionStamina: 5 }),
                ],
                forest: [],
            },
            [hero, alice, bob],
        );

    it('returns the very same object when there is nothing to do', () => {
        const data = makeTown();

        expect(processPendingToolActions(data)).toBe(data);
    });

    it('move: relocates, costs stamina, clears the queue, leaves the input alone', () => {
        const data = withPending([{ type: 'move', payload: { destinationLocationId: 'forest' } }]);
        const before = structuredClone(data);

        const after = processPendingToolActions(data);

        expect(getCurrentLocationId(after, alice)).toBe('forest');
        expect(after.interactionHistories.forest.at(-1)?.remainingActionStamina).toBe(4);
        expect(after.interactionHistories.town.every(m => !m.pendingToolActions)).toBe(true);
        expect(data).toEqual(before);
    });

    it('is safe to run twice', () => {
        const once = processPendingToolActions(
            withPending([{ type: 'move', payload: { destinationLocationId: 'forest' } }]),
        );

        expect(processPendingToolActions(once)).toBe(once);
    });

    it('whisper: adds a private message in the sender\u2019s room', () => {
        const after = processPendingToolActions(
            withPending([{ type: 'whisper', payload: { targetCharacterIds: 'bob', text: 'psst' } }]),
        );

        expect(after.interactionHistories.town.at(-1)).toMatchObject({
            text: 'psst',
            targetCharacterIds: ['bob'],
        });
    });

    it('unsummon never removes the protagonist', () => {
        const onToast = vi.fn();

        const after = processPendingToolActions(
            withPending([{ type: 'unsummon', payload: { characterId: 'hero', characterName: 'Hero' } }]),
            { onToast },
        );

        expect(after.participants.map(p => p.id)).toContain('hero');
        expect(onToast).toHaveBeenCalledWith(expect.stringContaining('protagonist'), 'error');
    });

    it('keeps time-travel actions queued for their own processor', () => {
        const data = withPending([
            { type: 'past_time_travel', payload: {} },
            { type: 'move', payload: { destinationLocationId: 'forest' } },
        ]);

        const after = processPendingToolActions(data);

        expect(after.interactionHistories.town.at(-1)?.pendingToolActions).toEqual([
            { type: 'past_time_travel', payload: {} },
        ]);
    });
});

describe('display helpers', () => {
    const result = { toolType: 'coin', args: 'a', text: 't', displayReplacement: 'shown' };

    it.each([
        ['none', ''],
        ['icon', TOOL_EMOJI_MAP.coin],
        ['simple', 'shown'],
        ['full', '[coin(a) \u2192 t]'],
        ['raw', 'RAW'],
    ] as const)('mode %s', (mode, expected) => {
        expect(formatToolDisplay(result, 'RAW', mode)).toBe(expected);
    });

    it('getFallbackToolResult copes with all three call styles', () => {
        expect(getFallbackToolResult('{"name":"Coin","arguments":{}}').toolType).toBe('coin');
        expect(getFallbackToolResult('dice(2,6)')).toMatchObject({ toolType: 'dice', args: '2,6' });
        expect(getFallbackToolResult('dice 2 6')).toMatchObject({ toolType: 'dice', args: '2 6' });
    });

    it('slash commands go through the same parser', () => {
        expect(parseSlashCommand('/dice 2d6')).toMatchObject({ toolType: 'dice', args: '2d6' });
        expect(parseSlashCommand('hello')).toBeNull();
    });
});
