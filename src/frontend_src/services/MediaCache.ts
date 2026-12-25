// src/frontend_src/services/MediaCache.ts

import { localURL } from '../../configurations';
import { inferMimeTypeFromPath } from '../utilities/fileTypeHelper';
import { MultiplayerEvents } from './MultiplayerEvents';
import type { MediaResponsePayload } from '../hooks/useMultiplayerConnection';

function isGenericOrTextMime(mime?: string): boolean {
    if (!mime) return true;
    const lower = mime.trim().toLowerCase();
    return (
        !lower ||
        lower === 'application/octet-stream' ||
        lower.includes('application/json') ||
        lower.startsWith('text/')
    );
}

function resolveEffectiveMediaMime(pathOrFilename: string, explicitMime?: string): string {
    if (explicitMime && !isGenericOrTextMime(explicitMime)) {
        return explicitMime.trim();
    }
    const inferred = inferMimeTypeFromPath(pathOrFilename);
    if (inferred && !isGenericOrTextMime(inferred)) {
        return inferred;
    }
    return explicitMime?.trim() || inferred || 'application/octet-stream';
}

function tryExtractBase64FromJsonText(jsonText: string): string | null {
    const trimmed = jsonText.trim();
    if (!trimmed.startsWith('{')) return null;
    try {
        const parsed = JSON.parse(trimmed) as { base64?: unknown };
        if (typeof parsed?.base64 === 'string' && parsed.base64.trim().length > 0) {
            return parsed.base64.trim();
        }
    } catch {
        // Not a JSON wrapper
    }
    return null;
}

export function normalizeMediaCacheKey(pathOrFilename: string): string {
    const trimmed = pathOrFilename.trim();
    if (!trimmed) return '';

    if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
        return trimmed;
    }

    let normalized = trimmed;
    const cleanLocalUrl = localURL ? localURL.replace(/\/+$/, '') : '';
    if (cleanLocalUrl && normalized.startsWith(cleanLocalUrl)) {
        normalized = normalized.slice(cleanLocalUrl.length);
    }

    if (normalized.startsWith('http://') || normalized.startsWith('https://')) {
        return normalized;
    }

    normalized = normalized.replace(/\\/g, '/').replace(/^\.\//, '');
    return normalized.startsWith('/') ? normalized : `/${normalized}`;
}

export function normalizeMediaDataUrl(
    rawData: string,
    pathOrFilename: string,
    explicitMime?: string,
): string {
    const trimmed = rawData.trim();
    if (!trimmed) return '';

    if (
        trimmed.startsWith('http://') ||
        trimmed.startsWith('https://') ||
        trimmed.startsWith('blob:')
    ) {
        return trimmed;
    }

    if (trimmed.startsWith('{')) {
        const unwrapped = tryExtractBase64FromJsonText(trimmed);
        if (unwrapped) {
            return normalizeMediaDataUrl(unwrapped, pathOrFilename, explicitMime);
        }
    }

    if (trimmed.startsWith('data:')) {
        const commaIdx = trimmed.indexOf(',');
        if (commaIdx === -1) return trimmed;

        const header = trimmed.slice(5, commaIdx);
        const payload = trimmed.slice(commaIdx + 1).trim();
        const headerMime = header.split(';')[0]?.trim() || '';
        const isBase64 = header.includes(';base64');

        const looksLikeBase64Json =
            isBase64 &&
            (headerMime.includes('json') ||
                headerMime.startsWith('text/') ||
                payload.startsWith('ey') ||
                payload.startsWith('ew'));

        if (looksLikeBase64Json) {
            try {
                const decoded = atob(payload);
                const unwrapped = tryExtractBase64FromJsonText(decoded);
                if (unwrapped) {
                    return normalizeMediaDataUrl(unwrapped, pathOrFilename, explicitMime);
                }
            } catch {
                // Keep original payload if base64 decode fails
            }
        } else if (!isBase64 && (headerMime.includes('json') || headerMime.startsWith('text/'))) {
            try {
                const decoded = decodeURIComponent(payload);
                const unwrapped = tryExtractBase64FromJsonText(decoded);
                if (unwrapped) {
                    return normalizeMediaDataUrl(unwrapped, pathOrFilename, explicitMime);
                }
            } catch {
                // Keep original payload
            }
        }

        if (isBase64 && isGenericOrTextMime(headerMime)) {
            const resolvedMime = resolveEffectiveMediaMime(pathOrFilename, explicitMime);
            return `data:${resolvedMime};base64,${payload}`;
        }

        return trimmed;
    }

    const resolvedMime = resolveEffectiveMediaMime(pathOrFilename, explicitMime);
    return `data:${resolvedMime};base64,${trimmed}`;
}

class MediaCacheService {
    private cache: Map<string, string> = new Map(); // normalizedPath -> normalizedDataUrl

    constructor() {
        // Automatically normalize and cache any media streamed from the host
        MultiplayerEvents.on('mediaResponseReceived', (payload: MediaResponsePayload) => {
            const key = normalizeMediaCacheKey(payload.pathOrFilename);
            if (!key || !payload.base64Data) return;

            const normalizedDataUrl = normalizeMediaDataUrl(
                payload.base64Data,
                key,
                payload.mimeType,
            );
            if (!normalizedDataUrl) return;

            this.cache.set(key, normalizedDataUrl);
            MultiplayerEvents.emit('mediaCacheUpdated', payload.pathOrFilename);
        });
    }

    get(pathOrFilename: string): string | undefined {
        const key = normalizeMediaCacheKey(pathOrFilename);
        return key ? this.cache.get(key) : undefined;
    }

    set(pathOrFilename: string, dataUrl: string, mimeType?: string): void {
        const key = normalizeMediaCacheKey(pathOrFilename);
        if (!key || !dataUrl) return;

        const normalizedDataUrl = normalizeMediaDataUrl(dataUrl, key, mimeType);
        if (normalizedDataUrl) {
            this.cache.set(key, normalizedDataUrl);
        }
    }

    has(pathOrFilename: string): boolean {
        const key = normalizeMediaCacheKey(pathOrFilename);
        return key ? this.cache.has(key) : false;
    }

    delete(pathOrFilename: string): boolean {
        const key = normalizeMediaCacheKey(pathOrFilename);
        return key ? this.cache.delete(key) : false;
    }

    clear(): void {
        this.cache.clear();
    }
}

export const mediaCache = new MediaCacheService();