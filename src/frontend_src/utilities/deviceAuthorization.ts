// src/frontend_src/utilities/deviceAuthorization.ts

import { localURL } from '../../configurations';
import type { AuthStatus, PairedDevice, PairingTicket } from '../types';

// The API is on a different port from the page, so the pairing cookie is only sent when asked for.
const isServerURL = (input: RequestInfo | URL) =>
    (input instanceof Request ? input.url : String(input)).startsWith(`${localURL}/`);

const nativeFetch = window.fetch.bind(window);
window.fetch = (input, init) => nativeFetch(input, isServerURL(input) ? { ...init, credentials: 'include' } : init);

window.EventSource = class extends window.EventSource {
    constructor(url: string | URL, init?: EventSourceInit) {
        super(url, isServerURL(url) ? { ...init, withCredentials: true } : init);
    }
};

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    const response = await fetch(`${localURL}/auth${path}`, {
        method,
        signal: AbortSignal.timeout(8000),
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
    return data as T;
}

export const getAuthStatus = () => request<AuthStatus>('/status');
export const getPairingTicket = () => request<PairingTicket>('/pairing', 'POST');
export const getPairedDevices = () => request<PairedDevice[]>('/devices');
export const removePairedDevice = (id: string) => request<void>(`/devices/${encodeURIComponent(id)}`, 'DELETE');

/** Completes pairing when the page was opened from the host's QR code. Returns an error message if it failed. */
export async function pairFromLink(): Promise<string | null> {
    const token = new URLSearchParams(window.location.hash.slice(1)).get('pair');
    if (!token) return null;
    // Take the token out of the address bar and history straight away.
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    try {
        await request<void>('/pair', 'POST', { token });
        return null;
    } catch (error) {
        console.warn('[deviceAuth] Pairing failed:', error);
        return error instanceof TypeError || (error as Error).name === 'TimeoutError'
            ? 'Could not reach your computer to pair. Check that its firewall allows port 8448.'
            : (error as Error).message;
    }
}
