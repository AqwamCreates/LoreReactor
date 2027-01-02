// src/backend_src/replica.ts

import express, { type Request } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isSyncable } from '../shared/replicaRules';

const ROOT = path.resolve(process.cwd(), 'user_data');
const STATE_PATH = path.resolve(process.cwd(), 'replica_state.json');
const CONFLICTS = path.resolve(process.cwd(), 'sync_conflicts');

/** `id` tells clients which data folder they are talking to; `deleted` remembers when things were removed. */
interface ReplicaState { id: string; deleted: Record<string, number> }

function loadState(): ReplicaState {
    try {
        return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8')) as ReplicaState;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[replica] Could not read sync state:', error);
        const fresh = { id: crypto.randomUUID(), deleted: {} };
        fs.writeFileSync(STATE_PATH, JSON.stringify(fresh));
        return fresh;
    }
}

const state = loadState();
const saveState = () => fs.writeFileSync(STATE_PATH, JSON.stringify(state));

export function recordDeletion(relativePath: string, deletedAt = Date.now()): void {
    if (!isSyncable(relativePath)) return;
    state.deleted[relativePath] = deletedAt;
    saveState();
}

function resolve(relativePath: unknown): string | null {
    if (typeof relativePath !== 'string' || !isSyncable(relativePath)) return null;
    // Only canonical paths, so `a/../tool_permissions.json` cannot slip past the exclusions.
    if (relativePath.includes('\\') || path.posix.normalize(relativePath) !== relativePath) return null;
    const full = path.resolve(ROOT, relativePath);
    return full.startsWith(ROOT + path.sep) ? full : null;
}

function modifiedTime(full: string): number | null {
    const stats = fs.statSync(full, { throwIfNoEntry: false });
    return stats?.isFile() ? Math.round(stats.mtimeMs) : null;
}

function listFiles(directory = '', files: Record<string, number> = {}): Record<string, number> {
    const full = path.join(ROOT, directory);
    if (!fs.existsSync(full)) return files;
    for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
        const relative = directory ? `${directory}/${entry.name}` : entry.name;
        if (entry.isDirectory()) listFiles(relative, files);
        else if (isSyncable(relative)) {
            const modified = modifiedTime(path.join(ROOT, relative));
            if (modified !== null) files[relative] = modified;
        }
    }
    return files;
}

function encode(relativePath: string, value: unknown): Buffer {
    if (relativePath.endsWith('.json')) return Buffer.from(JSON.stringify(value, null, 2));
    const base64 = typeof value === 'string' ? value : (value as { base64: string }).base64;
    return Buffer.from(base64.replace(/^data:[^;]+;base64,/, ''), 'base64');
}

/** The version that loses a conflict is set aside rather than destroyed. */
function keepLoser(relativePath: string, content: Buffer): void {
    const target = path.join(CONFLICTS, String(Date.now()), relativePath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
}

/** Chats set aside by a conflict still own their messages and scene files, so cleanup must count them. */
export function listSetAsideChats(): string[] {
    if (!fs.existsSync(CONFLICTS)) return [];
    return fs.readdirSync(CONFLICTS).flatMap(stamp => {
        const folder = path.join(CONFLICTS, stamp, 'interaction_data');
        return fs.existsSync(folder) ? fs.readdirSync(folder).map(file => path.join(folder, file)) : [];
    });
}

export function createReplicaRouter(onChange: (method: 'PUT' | 'DELETE', relativePath: string, req: Request) => void) {
    const router = express.Router();
    router.use((_req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        next();
    });

    router.get('/index', (_req, res) => {
        res.json({ hostId: state.id, now: Date.now(), files: listFiles() });
    });

    router.get('/file', (req, res) => {
        const full = resolve(req.query.path);
        if (!full || modifiedTime(full) === null) {
            res.status(404).end();
            return;
        }
        res.type('application/octet-stream').send(fs.readFileSync(full));
    });

    // Synchronous from check to write, so two clients cannot interleave.
    router.post('/push', (req, res) => {
        const { path: relativePath, base, lastUpdatedTimestamp, deleted, value } = req.body ?? {};
        const full = resolve(relativePath);
        if (!full || !Number.isFinite(lastUpdatedTimestamp) || (!deleted && value == null)) {
            res.status(400).json({ error: 'Invalid sync entry' });
            return;
        }

        const fileTime = modifiedTime(full);
        const current = fileTime ?? state.deleted[relativePath] ?? null;
        const incoming = Math.min(Math.round(lastUpdatedTimestamp), Date.now());
        const existing = fileTime === null ? null : fs.readFileSync(full);
        const content = deleted ? null : encode(relativePath, value);

        // Nothing to do when both sides already agree.
        if (content ? existing?.equals(content) : existing === null) {
            res.json({ applied: true, mtime: fileTime });
            return;
        }

        // Both sides changed since the client last synced: the latest edit wins.
        const conflict = current !== null && current !== base;
        const applied = !conflict || incoming > current;
        if (conflict) {
            const loser = applied ? existing : content;
            if (loser) keepLoser(relativePath, loser);
        }

        if (applied) {
            if (content) {
                fs.mkdirSync(path.dirname(full), { recursive: true });
                fs.writeFileSync(full, content);
                // Keep the time of the edit, not of the upload, for later comparisons.
                const stamp = new Date(incoming || Date.now());
                fs.utimesSync(full, stamp, stamp);
                delete state.deleted[relativePath];
                saveState();
            } else {
                fs.rmSync(full, { force: true });
                recordDeletion(relativePath, incoming);
            }
            onChange(content ? 'PUT' : 'DELETE', relativePath, req);
        }
        res.json({ applied, mtime: modifiedTime(full) });
    });

    return router;
}
