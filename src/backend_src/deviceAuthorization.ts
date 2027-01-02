// src/backend_src/deviceAuthorization.ts

import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import net, { type Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';

interface StoredDevice { id: string; name: string; tokenHash: string; createdAt: number }

const STORE_PATH = path.join(process.cwd(), 'paired_devices.json');
const COOKIE_NAME = 'lorereactor_device';
const PAIRING_LIFETIME_MS = 5 * 60 * 1000;

let devices = loadDevices();
let pairing: { token: string; expiresAt: number } | null = null;
const deviceSockets = new Map<string, Set<Socket>>();

function loadDevices(): StoredDevice[] {
    try {
        return JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) as StoredDevice[];
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[deviceAuth] Could not read paired devices:', error);
        return [];
    }
}

function saveDevices(): void {
    fs.writeFileSync(STORE_PATH, JSON.stringify(devices, null, 4), { mode: 0o600 });
}

const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

export function isOwnAddress(address: string): boolean {
    const ip = address.replace(/^::ffff:/, '');
    if (ip === '127.0.0.1' || ip === '::1') return true;
    return Object.values(os.networkInterfaces()).some(list => list?.some(entry => entry.address === ip));
}

/** The host's own browser often connects through its LAN address, not only loopback. */
const isHostMachine = (req: IncomingMessage) => {
    const { remoteAddress = '', localAddress } = req.socket;
    // A machine connecting to itself has the same address at both ends, even if its adapter is not listed.
    return remoteAddress === localAddress || isOwnAddress(remoteAddress);
};

function hostnameOf(url: string): string | null {
    try {
        return new URL(url).hostname.replace(/^\[|\]$/g, '');
    } catch {
        return null;
    }
}

/** Blocks other websites and DNS rebinding, which would otherwise borrow the host's trust. */
export function isAllowedRequest(req: IncomingMessage): boolean {
    const host = hostnameOf(`http://${req.headers.host}`);
    if (!host) return false;
    const isLocalName = net.isIP(host) !== 0 || host === 'localhost' || host.endsWith('.local') || host === os.hostname().toLowerCase();
    if (!isLocalName) return false;

    const { origin } = req.headers;
    if (!origin) return true;
    const from = hostnameOf(origin);
    if (!from) return false;
    return from === host || from === 'localhost' || from === 'tauri.localhost' || isOwnAddress(from);
}

export function isAuthorized(req: IncomingMessage): boolean {
    if (isHostMachine(req)) return true;

    const token = req.headers.cookie?.match(new RegExp(`(?:^|;\\s*)${COOKIE_NAME}=([a-f0-9]{64})`))?.[1];
    if (!token) return false;
    const tokenHash = hashToken(token);
    const device = devices.find(entry => entry.tokenHash === tokenHash);
    if (!device) return false;

    // Remember open connections so that removing a device also cuts its terminal and event streams.
    const sockets = deviceSockets.get(device.id) ?? new Set<Socket>();
    deviceSockets.set(device.id, sockets);
    if (!sockets.has(req.socket)) {
        sockets.add(req.socket);
        req.socket.once('close', () => sockets.delete(req.socket));
    }
    return true;
}

export function rejectForeignRequests(req: Request, res: Response, next: NextFunction): void {
    if (isAllowedRequest(req)) next();
    else res.status(403).json({ error: 'Blocked. Open LoreReactor by IP address or localhost.' });
}

export function requireDevice(req: Request, res: Response, next: NextFunction): void {
    if (isAuthorized(req)) next();
    else res.status(401).json({ error: 'This device is not paired.' });
}

function describeDevice(userAgent = ''): string {
    const find = (names: string[][], fallback: string) => names.find(([key]) => userAgent.includes(key))?.[1] ?? fallback;
    const system = find([['iPhone', 'iPhone'], ['iPad', 'iPad'], ['Android', 'Android device'], ['Windows', 'Windows PC'], ['Macintosh', 'Mac'], ['Linux', 'Linux PC']], 'Unknown device');
    const browser = find([['Edg', 'Edge'], ['SamsungBrowser', 'Samsung Internet'], ['Firefox', 'Firefox'], ['Chrome', 'Chrome'], ['CriOS', 'Chrome'], ['Safari', 'Safari']], 'browser');
    return `${system} (${browser})`;
}

export const authRouter = express.Router();
authRouter.use(express.json({ limit: '4kb' }));
authRouter.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
});

authRouter.get('/status', (req, res) => {
    res.json({ isHost: isHostMachine(req), isPaired: isAuthorized(req), address: req.socket.remoteAddress ?? 'unknown' });
});

authRouter.post('/pair', (req, res) => {
    // Opening an old link on a device that already has access is not an error.
    if (isAuthorized(req)) {
        res.json({ success: true });
        return;
    }
    if (!pairing || Date.now() > pairing.expiresAt || req.body?.token !== pairing.token) {
        res.status(400).json({ error: 'That QR code expired or was already used. Scan the new one on your computer.' });
        return;
    }
    pairing = null;
    const token = crypto.randomBytes(32).toString('hex');
    devices.push({ id: crypto.randomUUID(), name: describeDevice(req.headers['user-agent']), tokenHash: hashToken(token), createdAt: Date.now() });
    saveDevices();
    res.cookie(COOKIE_NAME, token, { httpOnly: true, sameSite: 'strict', maxAge: 365 * 24 * 60 * 60 * 1000 });
    res.json({ success: true });
});

// Everything below manages access, so only the host computer may call it.
authRouter.use((req, res, next) => {
    if (isHostMachine(req)) next();
    else res.status(403).json({ error: 'Only the host computer can manage devices.' });
});

// Returns the unused token if there is one, so that the QR code on screen stays valid.
authRouter.post('/pairing', (_req, res) => {
    if (!pairing || Date.now() > pairing.expiresAt) {
        pairing = { token: crypto.randomBytes(16).toString('hex'), expiresAt: Date.now() + PAIRING_LIFETIME_MS };
    }
    res.json(pairing);
});

authRouter.get('/devices', (_req, res) => {
    res.json(devices.map(({ id, name, createdAt }) => ({ id, name, createdAt })));
});

authRouter.delete('/devices/:id', (req, res) => {
    const id = String(req.params.id);
    devices = devices.filter(entry => entry.id !== id);
    saveDevices();
    deviceSockets.get(id)?.forEach(socket => socket.destroy());
    deviceSockets.delete(id);
    res.json({ success: true });
});
