// src/frontend_src/utilities/replicaSync.ts

import { clientId, localURL } from '../../configurations';
import {
    browserApplyRemote,
    browserForgetSyncedVersions,
    browserGetAllKeys,
    browserGetSyncMeta,
    browserHasPendingChanges,
    browserMarkPushed,
    browserReadJson,
    browserRebuildManifests,
    isReplicaKey,
} from '../storages/browserStorage';
import { fileToBase64, resetServerAvailability } from '../storages/serverStorage';
import type { ReplicaIndex, ReplicaPushResult, SyncMeta } from '../types';
import { isServerAvailable } from './serverAvailability';

const PREFIX = '/user_data/';
const HOST_ID_KEY = 'lorereactor_replica_host';
const INTERVAL_MS = 30_000;
const PARALLEL = 4;

async function call(route: string, init?: RequestInit): Promise<Response> {
    const response = await fetch(`${localURL}/replica${route}`, { cache: 'no-store', ...init });
    if (!response.ok) throw new Error(`Sync request failed (${response.status}): ${route}`);
    return response;
}

async function download(relativePath: string): Promise<unknown> {
    const response = await call(`/file?path=${encodeURIComponent(relativePath)}`);
    if (relativePath.endsWith('.json')) return response.json();
    return { base64: await fileToBase64(await response.blob()) };
}

export interface SyncCounts { sent: number; received: number }

/** Brings one entry up to date. */
async function syncEntry(
    key: string, hostTime: number | undefined, meta: SyncMeta | undefined, offset: number, counts: SyncCounts,
): Promise<void> {
    const relativePath = key.slice(PREFIX.length);
    const value = await browserReadJson<{ lastUpdatedTimestamp?: number }>(key);
    const seen = meta?.lastUpdatedTimestamp;
    // Data that was in browser storage before syncing existed has no record, and counts as a change.
    const pending = seen !== undefined || (!meta && value !== null);

    if (pending) {
        const editedAt = seen ?? value?.lastUpdatedTimestamp;
        const response = await call('/push', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Client-Id': clientId },
            body: JSON.stringify({
                path: relativePath,
                base: meta?.lastSyncedTimestamp ?? null,
                // Converted to the host's clock; an unknown edit time loses every conflict.
                lastUpdatedTimestamp: editedAt ? editedAt + offset : 0,
                deleted: value === null,
                value,
            }),
        });
        const result = await response.json() as ReplicaPushResult;
        counts.sent++;
        if (result.applied) {
            await browserMarkPushed(key, result.mtime ?? undefined, seen);
            return;
        }
        hostTime = result.mtime ?? undefined;
    } else if (value !== null && meta?.lastSyncedTimestamp === hostTime) {
        return;
    }

    if (hostTime === undefined && !meta && value === null) return;
    // No host time means it was removed on the host.
    const next = hostTime === undefined ? undefined : await download(relativePath);
    if (await browserApplyRemote(key, next, hostTime, seen)) counts.received++;
}

async function runSync(): Promise<SyncCounts> {
    const index = await (await call('/index')).json() as ReplicaIndex;
    const offset = index.now - Date.now();

    if (localStorage.getItem(HOST_ID_KEY) !== index.hostId) {
        await browserForgetSyncedVersions();
        localStorage.setItem(HOST_ID_KEY, index.hostId);
    }

    const meta = await browserGetSyncMeta();
    const queue = [...new Set([
        ...(await browserGetAllKeys()).filter(isReplicaKey),
        ...meta.keys(),
        ...Object.keys(index.files).map(relativePath => PREFIX + relativePath),
    ])];
    const counts: SyncCounts = { sent: 0, received: 0 };

    async function worker() {
        for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
            try {
                await syncEntry(key, index.files[key.slice(PREFIX.length)], meta.get(key), offset, counts);
            } catch (error) {
                if (error instanceof TypeError) throw error; // The connection dropped: try again later.
                console.warn(`[replicaSync] Skipped ${key}:`, error);
            }
        }
    }

    await Promise.all(Array.from({ length: PARALLEL }, worker));
    await browserRebuildManifests();
    return counts;
}

let running: Promise<SyncCounts> | null = null;

/** Two-way sync with the host. */
export function syncReplica(): Promise<SyncCounts> {
    running ??= runSync().finally(() => { running = null; });
    return running;
}

/** Keeps a copy of the host's data in this browser, and uploads offline edits once the host is back. */
export async function startReplicaSync(): Promise<void> {
    // The public demo and other static hosting have no host to sync with.
    if (window.location.hostname.endsWith('.github.io')) return;
    // Asks the browser not to evict the copy. Only secure pages (HTTPS or localhost) can ask.
    void navigator.storage?.persist?.();

    let wasOffline = false;

    async function tick(): Promise<void> {
        if (!(await isServerAvailable(true))) {
            wasOffline = true;
            return;
        }
        try {
            const { sent, received } = await syncReplica();
            const returning = wasOffline || sent > 0;
            wasOffline = false;
            resetServerAvailability(); // Storage stays on the browser copy until told to look again.
            // The screen may still hold what was loaded offline, so load the merged data.
            if (returning && received > 0 && appStarted) window.location.reload();
        } catch (error) {
            console.warn('[replicaSync] Sync failed:', error);
        }
    }

    let appStarted = false;
    const first = tick();
    // Offline edits go up before the app reads anything; a plain download runs in the background.
    if (await browserHasPendingChanges()) await first;
    void first.then(() => { appStarted = true; });

    setInterval(() => void tick(), INTERVAL_MS);
    window.addEventListener('online', () => void tick());
}
