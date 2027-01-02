// The character's browser tool: argument forms and when the user is asked.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { executeTool, parseBrowserCommand } from '../src/frontend_src/services/ToolExecutor';
import { parseSlashCommand } from '../src/frontend_src/services/ToolInvocationParser';
import { browserPromptBlock, readsPictures, uploadFromContent, type BrowserTurn } from '../src/frontend_src/services/browserAgent';
import { upsertFileInHistories } from '../src/frontend_src/utilities/fileHistoryLogic';
import {
    compileTurnPrompt, createInitialTurnWorkingState, prepareTurnPromptSnapshot,
} from '../src/frontend_src/utilities/promptLogic';
import type { BaseMessage, LanguageModel } from '../src/frontend_src/types';
import { chat, makePerson, makeSession, makeToolContext, standing } from './sessionHelpers';

const agent = vi.hoisted(() => ({
    runBrowserCommand: vi.fn(async () => ({ success: true, message: 'Done.', page: '⟦3⟧ button "Search"' })),
}));
vi.mock('../src/frontend_src/services/browserAgent', async importOriginal => ({
    ...(await importOriginal<object>()),
    ...agent,
}));

const alice = makePerson('alice');

const HOUR = 60 * 60 * 1000;

/** A grant for `tools` that runs out `msLeft` from now. */
const granted = (tools: string[], msLeft = HOUR) => Object.fromEntries(
    tools.map(name => [name, { startTimestamp: 0, expirationTimestamp: Date.now() + msLeft }]),
);

/** A model's tool call, by default with browser and shell granted for an hour. */
async function call(inner: string, { browserTurn = {} as BrowserTurn, approve = true, grants = granted(['browser', 'shell']), files = {} as Record<string, string> } = {}) {
    const invocation = parseSlashCommand(`/${inner}`)!;
    let data = makeSession({ town: [standing(alice, 2)] }, [alice]);
    for (const [path, content] of Object.entries(files)) data = upsertFileInHistories(data, path, content).updatedData;
    const message = {
        id: 'carrier', character: alice, messageType: 'chat', currentTools: { [invocation.toolType]: true },
    } as unknown as BaseMessage;
    const ask = vi.fn(async () => approve);
    const result = await executeTool(invocation, message, data, makeToolContext({
        userInitiated: false,
        getToolPermissions: () => ({ [alice.id]: grants }),
        requestToolPermission: ask,
        browserTurn,
    }));
    return { result, ask };
}

beforeEach(() => agent.runBrowserCommand.mockClear());

describe('browser tool arguments', () => {
    it.each([
        ['open, "https://example.com/a?b=c"', { action: 'open', value: 'https://example.com/a?b=c', text: '' }],
        ['open software engineer jobs', { action: 'open', value: 'software engineer jobs', text: '' }],
        ['type, 2, "hello, world"', { action: 'type', value: '2', text: 'hello, world' }],
        ['{"action":"click","value":3}', { action: 'click', value: '3', text: '' }],
        ['click_at, 640, 400', { action: 'click_at', value: '640 400', text: '' }],
        ['click_at 640 400', { action: 'click_at', value: '640 400', text: '' }],
        ['move_to, x=10, y=20', { action: 'move_to', value: '10 20', text: '' }],
        ['{"action":"drag","x":1,"y":2,"to_x":3,"to_y":4}', { action: 'drag', value: '1 2 3 4', text: '' }],
        ['press, Control+a', { action: 'press', value: 'Control+a', text: '' }],
        ['hold, w+d, 800', { action: 'hold', value: 'w+d', text: '800' }],
        ['{"action":"hold","value":"Space","duration":500}', { action: 'hold', value: 'Space', text: '500' }],
        ['write, "hello, world"', { action: 'write', value: 'hello, world', text: '' }],
        ['{"action":"write","text":"hi"}', { action: 'write', value: 'hi', text: '' }],
        ['write, "x = 1, y: 2"', { action: 'write', value: 'x = 1, y: 2', text: '' }],
        ['write, a=b', { action: 'write', value: 'a=b', text: '' }],
        ['type, 2, "a=b"', { action: 'type', value: '2', text: 'a=b' }],
        ['press, =', { action: 'press', value: '=', text: '' }],
        [`press, '"'`, { action: 'press', value: '"', text: '' }],
        [`press, "'"`, { action: 'press', value: "'", text: '' }],
        ['press, key=Space', { action: 'press', value: 'Space', text: '' }],
        ['hold, key=w, duration=500', { action: 'hold', value: 'w', text: '500' }],
        ['hold w+d 800', { action: 'hold', value: 'w+d', text: '800' }],
    ])('%s', (args, expected) => {
        expect(parseBrowserCommand(args)).toEqual(expected);
    });
});

describe('browser approvals', () => {
    const afterReading = () => ({ page: '⟦3⟧ button "Search"' });

    it.each(['click, 3', 'type, 3, "hi"', 'press, Enter', 'close, t1', 'open, "example.com"', 'new_tab, "example.com"'])(
        'does not ask again during a timed grant: %s',
        async inner => {
            const { ask } = await call(`browser(${inner})`, { browserTurn: afterReading() });

            expect(ask).not.toHaveBeenCalled();
            expect(agent.runBrowserCommand).toHaveBeenCalled();
        },
    );

    it('does not ask again for another granted tool after a page has been read', async () => {
        const { ask } = await call('shell(dir)', { browserTurn: afterReading() });

        expect(ask).not.toHaveBeenCalled();
    });

    it.each([
        ['there is no grant', {}],
        ['the grant has run out', granted(['browser'], -1)],
    ])('asks when %s, names the element, and respects a no', async (_, grants) => {
        const { ask } = await call('browser(click, 3)', { browserTurn: afterReading(), approve: false, grants });

        expect(ask).toHaveBeenCalledWith(alice, 'browser', expect.stringContaining('button "Search"'));
        expect(agent.runBrowserCommand).not.toHaveBeenCalled();
    });

    it('has no limit on actions in a turn', async () => {
        const browserTurn = afterReading();
        for (let i = 0; i < 40; i++) await call('browser(press, Space)', { browserTurn });

        expect(agent.runBrowserCommand).toHaveBeenCalledTimes(40);
    });
});

describe('browser positions', () => {
    it('are offered only when the character is sent a picture of the page', () => {
        expect(browserPromptBlock('page', [], true)).toContain('browser(click_at, 640, 400)');
        expect(browserPromptBlock('page', [], true)).toContain('1280×800');
        expect(browserPromptBlock('page', [], false)).not.toContain('click_at');
    });

    it('reach the host from a JSON call', async () => {
        await call('browser({"action":"click_at","x":640,"y":400})');

        expect(agent.runBrowserCommand).toHaveBeenCalledWith({ action: 'click_at', value: '640 400', text: '' }, undefined);
    });

    it('are refused in a JSON call that leaves one out', async () => {
        const { result } = await call('browser({"action":"click_at","x":640})');

        expect(result.text).toContain('"y"');
        expect(agent.runBrowserCommand).not.toHaveBeenCalled();
    });
});

describe('browser uploads', () => {
    const page = 'Address: https://jobs.example/apply\n⟦4⟧ file upload "Resume"';
    const files = { 'docs/resume.txt': 'my résumé' };

    it('sends the chat file’s own bytes', async () => {
        await call('browser(upload, 4, "resume.txt")', { files });

        expect(agent.runBrowserCommand).toHaveBeenCalledWith(expect.objectContaining({
            files: [{ name: 'resume.txt', data: Buffer.from('my résumé').toString('base64') }],
        }), undefined);
    });

    it('without a grant, asks and shows the field and the site', async () => {
        const { ask } = await call('browser(upload, 4, "resume.txt")', { browserTurn: { page }, grants: {}, files });

        expect(ask).toHaveBeenCalledWith(alice, 'browser', expect.stringMatching(/file upload "Resume".*jobs\.example/));
    });

    it('never takes a path that is not a file of this chat', async () => {
        const { result } = await call('browser(upload, 4, "/etc/passwd")', { files });

        expect(result.text).toContain('No file called "/etc/passwd" in this chat');
        expect(agent.runBrowserCommand).not.toHaveBeenCalled();
    });

    it('keeps binary files byte for byte', () => {
        expect(uploadFromContent('cv.pdf', 'data:application/pdf;base64,JVBERi0=')).toEqual({ name: 'cv.pdf', data: 'JVBERi0=' });
    });

    it('tells the character which files it has', () => {
        expect(browserPromptBlock('page', ['docs/resume.txt'], true)).toContain('I can upload: docs/resume.txt');
    });
});

describe('the page picture', () => {
    const picture = 'data:image/jpeg;base64,aGVsbG8=';

    /** The request for a turn that has a browser picture, in a chat where no other tool is on. */
    async function compile(browserPictured: boolean) {
        const data = makeSession({ town: [standing(alice, 1), chat(alice, 2, 'hi')] }, [alice]);
        const snapshot = await prepareTurnPromptSnapshot(data, alice, {}, [], 'model', false, []);
        snapshot.browserPageBlock = 'THE PAGE';
        snapshot.browserPictured = browserPictured;
        const working = createInitialTurnWorkingState(data, alice, snapshot.characterClothingWearingStatuses);
        working.ephemeralImages = [{ source: 'browser', label: 'Browser page', dataUrl: picture }];
        const { messages, imagePayloads } = compileTurnPrompt(snapshot, working, '');
        return { text: JSON.stringify(messages), images: imagePayloads ?? [] };
    }

    it('is sent with the page block, without the screenshot tool', async () => {
        const { text, images } = await compile(true);

        expect(images).toHaveLength(1);
        expect(text).toMatch(/THE PAGE\\nImage 1 - Browser page/);
    });

    it('is left out for a model that cannot read pictures', async () => {
        const { text, images } = await compile(false);

        expect(images).toHaveLength(0);
        expect(text).toContain('THE PAGE');
        expect(text).not.toContain('Image 1');
    });

    it.each([
        ['a cloud model', { backend: 'Anthropic' }, true],
        ['Llama.cpp with a projector', { backend: 'Llama.cpp', mmproj: 'mmproj.gguf' }, true],
        ['Llama.cpp with a projector flag', { backend: 'Llama.cpp', parameters: { extra_flags: '--mmproj mmproj.gguf' } }, true],
        ['Llama.cpp without one', { backend: 'Llama.cpp' }, false],
    ])('%s reads pictures: %s', (_, model, expected) => {
        expect(readsPictures(model as unknown as LanguageModel)).toBe(expected);
    });
});
