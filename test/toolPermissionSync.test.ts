// Every window reads and writes the same tool_permissions.json, so a reload must see the others' changes.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useRuntimeStore } from '../src/frontend_src/hooks/useRuntimeStore';
import type { ToolPermissions } from '../src/frontend_src/types';

vi.mock('../src/frontend_src/utilities/serverAvailability', async importOriginal => ({
    ...(await importOriginal<object>()),
    isServerAvailable: async () => true,
}));

/** What the host has on disk. */
let file: ToolPermissions = {};

const grant = { startTimestamp: 0 };
const store = () => useRuntimeStore.getState();

beforeEach(() => {
    vi.useFakeTimers();
    file = {};
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'PUT') file = JSON.parse(init.body as string);
        return new Response(JSON.stringify(file), { headers: { 'Content-Type': 'application/json' } });
    }));
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('tool permissions across windows', () => {
    it('picks up a grant and a removal made in another window', async () => {
        await store().refreshToolPermissions();

        file = { alice: { browser: grant } };
        await store().refreshToolPermissions();
        expect(store().toolPermissions).toEqual({ alice: { browser: grant } });

        file = {};
        await store().refreshToolPermissions();
        expect(store().toolPermissions).toEqual({});
    });

    it('keeps a grant that is still waiting to be saved', async () => {
        await store().saveToolPermission('alice', 'browser', grant);

        await store().refreshToolPermissions();
        expect(store().toolPermissions).toEqual({ alice: { browser: grant } });

        await vi.runAllTimersAsync();
        expect(file).toEqual({ alice: { browser: grant } });
    });
});
