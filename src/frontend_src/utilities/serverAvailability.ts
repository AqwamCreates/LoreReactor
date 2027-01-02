// src/frontend_src/utilities/serverAvailability.ts

import { localURL } from '../../configurations';

const FAILURE_COOLDOWN_MS = 1500;
const POSITIVE_REFRESH_THROTTLE_MS = 1000;
const PING_TIMEOUT_MS = 2500;

let _serverAvailableCache: boolean | null = null;
let _lastCheckedAt = 0;
let _serverCheckPromise: Promise<boolean> | null = null;

/**
 * Checks whether the local backend server is reachable via the lightweight /ping endpoint.
 * - Coalesces all concurrent checks into a single request.
 * - Throttles rapid retries on failure so startup bursts don't spam ERR_CONNECTION_REFUSED.
 * - Auto-expires `false` results after FAILURE_COOLDOWN_MS so late-starting backends are picked up automatically.
 */
export async function isServerAvailable(forceRefresh = false): Promise<boolean> {
    if (_serverCheckPromise) return _serverCheckPromise;

    const now = Date.now();
    const age = now - _lastCheckedAt;

    if (_serverAvailableCache === true) {
        if (!forceRefresh || age < POSITIVE_REFRESH_THROTTLE_MS) {
            return true;
        }
    } else if (_serverAvailableCache === false) {
        if (age < FAILURE_COOLDOWN_MS) {
            return false;
        }
        // Auto-expire stale `false` so callers recover once the server finishes booting
        _serverAvailableCache = null;
    }

    _serverCheckPromise = (async () => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), PING_TIMEOUT_MS);
        try {
            const res = await fetch(`${localURL}/ping`, {
                method: 'GET',
                signal: controller.signal,
                cache: 'no-store',
            });
            const contentType = res.headers.get('content-type') || '';
            _serverAvailableCache = res.ok && contentType.includes('application/json');
            return _serverAvailableCache;
        } catch (error) {
            console.debug('[serverAvailability] Using the fallback in isServerAvailable() after an error:', error);
            _serverAvailableCache = false;
            return false;
        } finally {
            clearTimeout(timeout);
            _lastCheckedAt = Date.now();
            _serverCheckPromise = null;
        }
    })();

    return _serverCheckPromise;
}

export function setServerAvailability(available: boolean): void {
    _serverAvailableCache = available;
    _lastCheckedAt = Date.now();
}

export function resetServerAvailability(): void {
    _serverAvailableCache = null;
    _lastCheckedAt = 0;
    _serverCheckPromise = null;
}
