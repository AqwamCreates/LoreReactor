// src/frontend_src/storages/browserStorage.ts

import { openDB, type IDBPDatabase } from 'idb';
import { isSyncable } from '../../shared/replicaRules';
import type { SyncMeta } from '../types';

const DB_NAME = 'LoreReactor';
const DB_VERSION = 1;
const STORE_NAME = 'user_data';
const META_STORE = 'sync_meta';

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDb(): Promise<IDBPDatabase> {
    if (!dbPromise) {
        dbPromise = openDB(DB_NAME, DB_VERSION, {
            upgrade(db) {
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME);
                }
                if (!db.objectStoreNames.contains(META_STORE)) {
                    db.createObjectStore(META_STORE);
                }
            },
        });
    }
    return dbPromise;
}

// ─── Read Operations ────────────────────────────────────────────────

export async function browserReadFile(relativePath: string): Promise<string | null> {
    const db = await getDb();
    const value = await db.get(STORE_NAME, relativePath);
    if (value === undefined) return null;
    return typeof value === 'string' ? value : JSON.stringify(value);
}

export async function browserReadJson<T>(relativePath: string): Promise<T | null> {
    const db = await getDb();
    const value = await db.get(STORE_NAME, relativePath);
    if (value === undefined) return null;
    return value as T;
}

export async function browserListDirectory(dirPath: string): Promise<string[]> {
    const db = await getDb();
    const allKeys = await db.getAllKeys(STORE_NAME);
    const prefix = dirPath.endsWith('/') ? dirPath : `${dirPath}/`;
    const entries = new Set<string>();

    for (const key of allKeys) {
        if (typeof key === 'string' && key.startsWith(prefix)) {
            const remainder = key.slice(prefix.length);
            const firstSegment = remainder.split('/')[0];
            if (firstSegment) entries.add(firstSegment);
        }
    }

    return Array.from(entries);
}

export async function browserExists(relativePath: string): Promise<boolean> {
    const db = await getDb();
    const value = await db.get(STORE_NAME, relativePath);
    return value !== undefined;
}

// ─── Write Operations ───────────────────────────────────────────────

export const isReplicaKey = (key: string): boolean =>
    key.startsWith('/user_data/') && isSyncable(key.slice('/user_data/'.length));

// An auto-save that only bumps the timestamp is not an edit, and must not beat a real one.
const fingerprint = (value: unknown) =>
    JSON.stringify(value, (key, entry) => (key === 'lastUpdatedTimestamp' ? undefined : entry));

/** Writes (or deletes, when `value` is undefined) and marks the entry as waiting for the host. */
async function changeEntry(relativePath: string, value: unknown): Promise<void> {
    const db = await getDb();
    const tx = db.transaction([STORE_NAME, META_STORE], 'readwrite');
    const data = tx.objectStore(STORE_NAME);
    const metaStore = tx.objectStore(META_STORE);
    const previous: unknown = await data.get(relativePath);
    const meta: SyncMeta | undefined = await metaStore.get(relativePath);

    if (value === undefined) await data.delete(relativePath);
    else await data.put(value, relativePath);

    const unchanged = value !== undefined && previous !== undefined && fingerprint(previous) === fingerprint(value);
    if (!unchanged && isReplicaKey(relativePath)) {
        await metaStore.put({ ...meta, lastUpdatedTimestamp: Date.now() }, relativePath);
    }
    await tx.done;
}

export async function browserWriteFile(relativePath: string, content: string): Promise<void> {
    await changeEntry(relativePath, content);
}

export async function browserWriteJson(relativePath: string, data: unknown): Promise<void> {
    await changeEntry(relativePath, data);
}

export async function browserWriteBase64Image(relativePath: string, base64: string): Promise<void> {
    await changeEntry(relativePath, base64);
}

// ─── Delete Operations ──────────────────────────────────────────────

export async function browserDeleteFile(relativePath: string): Promise<void> {
    await changeEntry(relativePath, undefined);
}

export async function browserDeleteDirectory(dirPath: string): Promise<void> {
    const prefix = dirPath.endsWith('/') ? dirPath : `${dirPath}/`;
    for (const key of await browserGetAllKeys()) {
        if (key.startsWith(prefix)) await changeEntry(key, undefined);
    }
}

// ─── Replica Sync ───────────────────────────────────────────────────

export async function browserGetSyncMeta(): Promise<Map<string, SyncMeta>> {
    const db = await getDb();
    const tx = db.transaction(META_STORE);
    const [keys, values] = await Promise.all([tx.store.getAllKeys(), tx.store.getAll()]);
    return new Map(keys.map((key, index) => [String(key), values[index] as SyncMeta]));
}

export async function browserHasPendingChanges(): Promise<boolean> {
    return [...(await browserGetSyncMeta()).values()].some(meta => meta.lastUpdatedTimestamp !== undefined);
}

/** Forgets which host versions were seen, so that a different data folder is merged with rather than mirrored. */
export async function browserForgetSyncedVersions(): Promise<void> {
    const meta = await browserGetSyncMeta();
    const db = await getDb();
    const tx = db.transaction(META_STORE, 'readwrite');
    for (const [key, { lastUpdatedTimestamp }] of meta) {
        if (lastUpdatedTimestamp === undefined) await tx.store.delete(key);
        else await tx.store.put({ lastUpdatedTimestamp }, key);
    }
    await tx.done;
}

/** Stores the host's version, unless the entry was edited here while it was being fetched. */
export async function browserApplyRemote(
    key: string, value: unknown, lastSyncedTimestamp: number | undefined, seenlastUpdatedTimestamp: number | undefined,
): Promise<boolean> {
    const db = await getDb();
    const tx = db.transaction([STORE_NAME, META_STORE], 'readwrite');
    const meta: SyncMeta | undefined = await tx.objectStore(META_STORE).get(key);
    const untouched = meta?.lastUpdatedTimestamp === seenlastUpdatedTimestamp;
    if (untouched) {
        if (value === undefined) {
            await tx.objectStore(STORE_NAME).delete(key);
            await tx.objectStore(META_STORE).delete(key);
        } else {
            await tx.objectStore(STORE_NAME).put(value, key);
            await tx.objectStore(META_STORE).put({ lastSyncedTimestamp }, key);
        }
    }
    await tx.done;
    return untouched;
}

/** Records that the host took our version. A newer local edit stays pending. */
export async function browserMarkPushed(
    key: string, lastSyncedTimestamp: number | undefined, seenlastUpdatedTimestamp: number | undefined,
): Promise<void> {
    const db = await getDb();
    const tx = db.transaction(META_STORE, 'readwrite');
    const meta: SyncMeta | undefined = await tx.store.get(key);
    if (meta?.lastUpdatedTimestamp !== seenlastUpdatedTimestamp) await tx.store.put({ ...meta, lastSyncedTimestamp }, key);
    else if (lastSyncedTimestamp === undefined) await tx.store.delete(key);
    else await tx.store.put({ lastSyncedTimestamp }, key);
    await tx.done;
}

/** Manifests are not synced (one side's list would drop the other's entries), so rebuild them here. */
export async function browserRebuildManifests(): Promise<void> {
    const db = await getDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const folders = new Map<string, Set<string>>();
    for (const key of await tx.store.getAllKeys()) {
        const match = /^(\/user_data\/(?:\w+_data|entity_folders))\/([^/]+)\.json$/.exec(String(key));
        if (!match) continue;
        const ids = folders.get(match[1]) ?? new Set<string>();
        if (match[2] !== 'manifest') ids.add(match[2]);
        folders.set(match[1], ids);
    }
    for (const [folder, ids] of folders) {
        const manifestKey = `${folder}/manifest.json`;
        const previous: unknown = await tx.store.get(manifestKey);
        const kept = Array.isArray(previous) ? previous.filter((id): id is string => ids.has(id)) : [];
        await tx.store.put([...new Set([...kept, ...ids])], manifestKey);
    }
    await tx.done;
}

// ─── Bulk Operations ────────────────────────────────────────────────

export async function browserGetAllKeys(): Promise<string[]> {
    const db = await getDb();
    const keys = await db.getAllKeys(STORE_NAME);
    return keys.filter((k): k is string => typeof k === 'string');
}

export async function browserExportAll(): Promise<Record<string, unknown>> {
    const db = await getDb();
    const result: Record<string, unknown> = {};
    const keys = await db.getAllKeys(STORE_NAME);
    for (const key of keys) {
        if (typeof key === 'string') {
            result[key] = await db.get(STORE_NAME, key);
        }
    }
    return result;
}

export async function browserImportAll(data: Record<string, unknown>): Promise<void> {
    const db = await getDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    for (const [key, value] of Object.entries(data)) {
        await tx.store.put(value, key);
    }
    await tx.done;
}

export async function browserClearAll(): Promise<void> {
    const db = await getDb();
    await db.clear(STORE_NAME);
    await db.clear(META_STORE);
}