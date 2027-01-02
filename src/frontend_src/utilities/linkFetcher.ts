// src/frontend_src/utilities/linkFetcher.ts
import { getLanguageModelEngine } from '../services/LanguageModelEngine';
import { summarizeWebpageContent, mergeWebpageSummaries, type WebpageImageInfo } from '../services/WebpageSummarizationEngine';
import { findWebpageByUrl, saveRawWebpage } from '../storages/serverStorage';
import type { linkFetchMode, TokenSampler, searchEngine, StopPattern } from '../types';
import { v4 as uuidv4 } from 'uuid';
import { buildSearchUrl } from './searchURLBuilder';
import { localURL } from '../../configurations';

const DEFAULT_CACHE_TIME_TO_LIVE_MS = 5 * 60 * 1000;
const MAX_FETCH_DEPTH = 3;
const FETCH_PROXY_URL = `${localURL}/api/web/fetch`;

const tokenEngine = getLanguageModelEngine();

interface FetchResult {
    url: string;
    text: string;
    links: string[];
    images: WebpageImageInfo[];
    fetchedAt: number;
    tokenEstimate: number;
    error?: string;
}

const fetchCache = new Map<string, FetchResult>();
const inFlightFetches = new Map<string, Promise<FetchResult>>();
const inFlightControllers = new Set<AbortController>();

function getCacheKey(url: string, mode: string): string {
    return `${mode}::${url}`;
}

/**
 * Proxied fetch through the Express server to bypass CORS restrictions.
 * The server handles the actual HTTP request and returns the response.
 */
async function proxiedFetch(
    url: string,
    acceptHeader: string,
    signal?: AbortSignal,
): Promise<{
    ok: boolean;
    status: number;
    contentType: string;
    text?: string;
    base64?: string;
    links?: string[];
    imageUrls?: string[];
    error?: string;
}> {
    if (signal?.aborted) {
        return {
            ok: false,
            status: 0,
            contentType: '',
            error: 'Fetch aborted',
        };
    }

    const ctrl = new AbortController();
    const onExternalAbort = () => ctrl.abort();
    if (signal) {
        signal.addEventListener('abort', onExternalAbort, { once: true });
    }
    inFlightControllers.add(ctrl);

    try {
        const response = await fetch(FETCH_PROXY_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                url,
                headers: {
                    'User-Agent': 'LoreReactor/1.0 (Context Fetcher)',
                    'Accept': acceptHeader,
                },
            }),
            signal: ctrl.signal,
        });

        const contentType = response.headers.get('content-type') || '';

        // Handle non-JSON proxy responses gracefully
        if (!contentType.includes('application/json')) {
            const rawText = await response.text().catch(() => '');
            return {
                ok: false,
                status: response.status,
                contentType: contentType,
                text: rawText || undefined,
                error: `Proxy returned non-JSON response (HTTP ${response.status}): ${rawText.substring(0, 200)}`,
            };
        }

        const json = await response.json();

        // Proxy may return its own error structure
        if (!response.ok) {
            return {
                ok: false,
                status: response.status,
                contentType: contentType,
                error: json.error || `HTTP ${response.status}`,
            };
        }

        return {
            ok: true,
            status: response.status,
            contentType: json.contentType || contentType,
            text: json.text,
            base64: json.base64,
            links: Array.isArray(json.links) ? json.links : undefined,
            imageUrls: Array.isArray(json.imageUrls) ? json.imageUrls : undefined,
        };
    } catch (e) {
        if ((e as Error)?.name === 'AbortError' || ctrl.signal.aborted) {
            return {
                ok: false,
                status: 0,
                contentType: '',
                error: 'Fetch aborted',
            };
        }
        return {
            ok: false,
            status: 0,
            contentType: '',
            error: `Proxy request failed: ${(e as Error).message}`,
        };
    } finally {
        inFlightControllers.delete(ctrl);
        if (signal) {
            signal.removeEventListener('abort', onExternalAbort);
        }
    }
}

/**
 * Extracts the subdirectory scope from a URL.
 */
function getSubdirectoryScope(url: string): string {
    try {
        const parsed = new URL(url);
        const pathParts = parsed.pathname.split('/');
        pathParts.pop();
        const directoryPath = `${pathParts.join('/')}/`;
        return `${parsed.origin}${directoryPath}`;
    } catch (error) {
        console.debug('[linkFetcher] Using the fallback in getSubdirectoryScope() after an error:', error);
        return url;
    }
}

/**
 * Checks whether a candidate link falls within the subdirectory scope.
 */
function isWithinSubdirectory(candidateUrl: string, scopePrefix: string): boolean {
    try {
        const parsed = new URL(candidateUrl);
        const fullUrl = `${parsed.origin}${parsed.pathname}`;
        return fullUrl.startsWith(scopePrefix);
    } catch (error) {
        console.debug('[linkFetcher] Using the fallback in isWithinSubdirectory() after an error:', error);
        return false;
    }
}

/**
 * Cleans an image URL by stripping everything after the file extension.
 */
function cleanImageUrl(url: string): string {
    const extensionMatch = url.match(/(\.(png|jpe?g|gif|webp|svg|bmp|ico|avif|tiff))/i);
    if (extensionMatch && extensionMatch.index !== undefined) {
        return url.substring(0, extensionMatch.index + extensionMatch[1].length);
    }
    return url;
}

/**
 * Downloads an image from a URL via proxy and returns it as base64 + mime type.
 */
async function downloadImageAsBase64(
    imageUrl: string,
    signal?: AbortSignal,
): Promise<{ base64: string; mimeType: string } | null> {
    if (signal?.aborted) return null;
    try {
        const result = await proxiedFetch(imageUrl, 'image/*', signal);

        if (!result.ok || !result.base64 || !result.contentType?.startsWith('image/')) {
            return null;
        }

        return {
            base64: result.base64,
            mimeType: result.contentType.split(';')[0],
        };
    } catch (error) {
        console.debug('[linkFetcher] Using the fallback in downloadImageAsBase64() after an error:', error);
        return null;
    }
}

function parseHtml(html: string, baseUrl: string): { text: string; links: string[]; imageUrls: string[] } {
    const linkRegex = /href=["']([^"']+)["']/gi;
    const links: string[] = [];
    let match: RegExpExecArray | null;
    match = linkRegex.exec(html);
    while (match !== null) {
        let href = match[1];

        if (href.startsWith('#') || href.startsWith('javascript:') || href.startsWith('mailto:') || href.startsWith('data:')) {
            match = linkRegex.exec(html);
            continue;
        }

        if (!href.startsWith('http')) {
            try {
                href = new URL(href, baseUrl).href;
            } catch {
                match = linkRegex.exec(html);
                continue;
            }
        }

        if (!href.startsWith('http')) {
            match = linkRegex.exec(html);
            continue;
        }

        if (!links.includes(href)) {
            links.push(href);
        }

        match = linkRegex.exec(html);
    }

    const imgRegex = /<img\s+[^>]*src=["']([^"']+)["'][^>]*>/gi;
    const imageUrls: string[] = [];
    let imgMatch: RegExpExecArray | null;

    while ((imgMatch = imgRegex.exec(html)) !== null) {
        let imgUrl = imgMatch[1];

        if (!imgUrl.startsWith('http')) {
            try {
                imgUrl = new URL(imgUrl, baseUrl).href;
            } catch {
                continue;
            }
        }

        if (imgUrl.startsWith('data:') || imgUrl.includes('pixel') || imgUrl.includes('spacer') || imgUrl.includes('1x1') || imgUrl.includes('blank.gif')) {
            continue;
        }

        const cleaned = cleanImageUrl(imgUrl);
        if (!imageUrls.includes(cleaned)) {
            imageUrls.push(cleaned);
        }
    }

    let cleaned = html
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<nav[\s\S]*?<\/nav>/gi, '')
        .replace(/<footer[\s\S]*?<\/footer>/gi, '')
        .replace(/<header[\s\S]*?<\/header>/gi, '');

    cleaned = cleaned.replace(/<\/(p|div|h[1-6]|li|tr|blockquote)>/gi, '\n');
    cleaned = cleaned.replace(/<br\s*\/?>/gi, '\n');
    cleaned = cleaned.replace(/<[^>]+>/g, '');

    cleaned = cleaned
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, ' ');

    cleaned = cleaned.replace(/[ \t]+/g, ' ').replace(/\n\s*\n/g, '\n\n');

    return { text: cleaned, links, imageUrls };
}

/**
 * Extract mode: keeps only structured text.
 */
function extractStructuredContent(text: string): string {
    const lines = text.split('\n');
    const kept: string[] = [];

    for (const line of lines) {
        const trimmed = line;
        if (!trimmed) continue;

        if (/^(#{1,6}\s|[A-Z][A-Z\s]{2,}:?\s*$|\d+[\.\)]\s)/.test(trimmed)) {
            kept.push(trimmed);
            continue;
        }

        if (/^[-•*]\s/.test(trimmed)) {
            kept.push(trimmed);
            continue;
        }

        if (/^[^:—=]{1,60}[:—=]/.test(trimmed) && trimmed.length < 300) {
            kept.push(trimmed);
            continue;
        }

        if (/^\d+[\.\)]\s/.test(trimmed)) {
            kept.push(trimmed);
            continue;
        }

        kept.push(trimmed);
    }

    const result = kept.join('\n');
    return result || '[No structured text extracted]';
}

async function fetchSingleUrl(
    url: string,
    cacheTimeToLiveMs: number,
    fetchMode: string,
    includeImages: boolean,
    signal?: AbortSignal,
): Promise<FetchResult> {
    const now = Date.now();

    if (signal?.aborted) {
        return {
            url,
            text: '',
            links: [],
            images: [],
            fetchedAt: now,
            tokenEstimate: 0,
            error: 'Fetch aborted',
        };
    }

    // Layer 1: In-memory cache
    const cacheKey = getCacheKey(url, fetchMode);
    const cached = fetchCache.get(cacheKey);
    if (cached && !cached.error && (now - cached.fetchedAt) < cacheTimeToLiveMs) {
        return cached;
    }

    const inFlightKey = `${cacheKey}::${includeImages}`;
    const existingPromise = inFlightFetches.get(inFlightKey);
    if (existingPromise) {
        return existingPromise;
    }

    const fetchPromise = (async (): Promise<FetchResult> => {
        // Layer 2: Persistent disk cache (raw text only- mode-specific processing happens after)
        if (cacheTimeToLiveMs > 0 && !signal?.aborted) {
            try {
                const diskCached = await findWebpageByUrl(url);
                if (diskCached && (now - diskCached.lastUpdatedTimestamp) < cacheTimeToLiveMs) {
                    let text = diskCached.text;

                    // Apply mode-specific processing to disk-cached raw text
                    if (fetchMode === 'extract') {
                        text = extractStructuredContent(text);
                    }

                    const result: FetchResult = {
                        url,
                        text,
                        links: [],
                        images: [],
                        fetchedAt: diskCached.lastUpdatedTimestamp,
                        tokenEstimate: await tokenEngine.countTokens(text),
                    };
                    fetchCache.set(cacheKey, result);
                    return result;
                }
            } catch (e) {
                console.warn(`Failed to check disk cache for ${url}:`, e);
            }
        }

        // Layer 3: Network fetch via proxy
        try {
            const result = await proxiedFetch(url, 'text/html,text/plain,*/*', signal);

            if (!result.ok) {
                throw new Error(`HTTP ${result.status}: ${result.error || 'Unknown error'}`);
            }

            const contentType = result.contentType || '';
            const rawBody = result.text || '';

            let rawTextBeforeExtract: string;
            let links: string[] = Array.isArray(result.links) ? result.links : [];
            let imageUrls: string[] = Array.isArray(result.imageUrls) ? result.imageUrls : [];

            if (contentType.includes('text/html')) {
                const parsed = parseHtml(rawBody, url);
                rawTextBeforeExtract = parsed.text;
                if (links.length === 0) links = parsed.links;
                if (imageUrls.length === 0) imageUrls = parsed.imageUrls;
            } else {
                rawTextBeforeExtract = rawBody;
            }

            // Apply mode-specific processing
            const text = fetchMode === 'extract'
                ? extractStructuredContent(rawTextBeforeExtract)
                : rawTextBeforeExtract;

            let images: WebpageImageInfo[] = [];
            if (includeImages && imageUrls.length > 0 && !signal?.aborted) {
                const downloadPromises = imageUrls.map(async (imgUrl) => {
                    const downloaded = await downloadImageAsBase64(imgUrl, signal);
                    if (downloaded) {
                        return {
                            url: imgUrl,
                            base64: downloaded.base64,
                            mimeType: downloaded.mimeType,
                        } as WebpageImageInfo;
                    }
                    return null;
                });

                const downloadResults = await Promise.all(downloadPromises);
                images = downloadResults.filter((r): r is WebpageImageInfo => r !== null);
            }

            if (signal?.aborted) {
                return {
                    url,
                    text: '',
                    links: [],
                    images: [],
                    fetchedAt: now,
                    tokenEstimate: 0,
                    error: 'Fetch aborted',
                };
            }

            const fetchResult: FetchResult = {
                url,
                text,
                links,
                images,
                fetchedAt: now,
                tokenEstimate: await tokenEngine.countTokens(text),
            };

            fetchCache.set(cacheKey, fetchResult);

            // Persist raw text to disk cache (before mode-specific processing)
            if (rawTextBeforeExtract.trim().length > 0 && !signal?.aborted) {
                try {
                    await saveRawWebpage({
                        id: uuidv4(),
                        name: url,
                        url,
                        text: rawTextBeforeExtract,
                        firstCreatedTimestamp: now,
                        lastUpdatedTimestamp: now,
                    });
                } catch (e) {
                    console.warn(`Failed to persist webpage cache for ${url}:`, e);
                }
            }

            return fetchResult;
        } catch (e) {
            const errorMsg = (e as Error).message;

            if (!signal?.aborted && errorMsg !== 'Fetch aborted') {
                console.warn(`Failed to fetch ${url}: ${errorMsg}`);
            }

            return {
                url,
                text: '',
                links: [],
                images: [],
                fetchedAt: now,
                tokenEstimate: 0,
                error: errorMsg,
            };
        }
    })();

    inFlightFetches.set(inFlightKey, fetchPromise);
    try {
        return await fetchPromise;
    } finally {
        inFlightFetches.delete(inFlightKey);
    }
}

/**
 * Fetches a single URL with optional recursive link following.
 */
export async function fetchLinkContent(
    url: string,
    options: {
        maxDepth?: number;
        cacheTimeToLiveMs?: number;
        visitedUrls?: Set<string>;
        currentDepth?: number;
        fetchMode?: linkFetchMode;
        includeImages?: boolean;
        limitLinksToSubdirectory?: boolean;
        subdirectoryScope?: string;
        signal?: AbortSignal;
    } = {}
): Promise<FetchResult[]> {
    if (options.signal?.aborted) return [];

    const maxDepth = options.maxDepth ?? MAX_FETCH_DEPTH;
    const cacheTimeToLiveMs = options.cacheTimeToLiveMs ?? DEFAULT_CACHE_TIME_TO_LIVE_MS;
    const visited = options.visitedUrls ?? new Set<string>();
    const depth = options.currentDepth ?? 0;
    const fetchMode = options.fetchMode ?? 'full';
    const includeImages = options.includeImages ?? false;
    const limitLinksToSubdirectory = options.limitLinksToSubdirectory ?? false;

    const subdirectoryScope = options.subdirectoryScope ?? (limitLinksToSubdirectory ? getSubdirectoryScope(url) : '');

    if (depth > maxDepth) return [];
    if (visited.has(url)) return [];

    if (limitLinksToSubdirectory && subdirectoryScope && depth > 0) {
        if (!isWithinSubdirectory(url, subdirectoryScope)) {
            return [];
        }
    }

    visited.add(url);

    const result = await fetchSingleUrl(url, cacheTimeToLiveMs, fetchMode, includeImages, options.signal);

    if (options.signal?.aborted || result.error || !result.text) {
        return options.signal?.aborted ? [] : [result];
    }

    const allResults: FetchResult[] = [result];

    if (depth < maxDepth && result.links.length > 0 && !options.signal?.aborted) {
        const childPromises = result.links.map(linkUrl =>
            fetchLinkContent(linkUrl, {
                maxDepth,
                cacheTimeToLiveMs,
                visitedUrls: visited,
                currentDepth: depth + 1,
                fetchMode,
                includeImages,
                limitLinksToSubdirectory,
                subdirectoryScope,
                signal: options.signal,
            })
        );

        const childResults = await Promise.all(childPromises);
        for (const childBatch of childResults) {
            allResults.push(...childBatch);
        }
    }

    return allResults;
}

/**
 * Batch entry point: fetches multiple URLs for a single context entry.
 * Engine context should already be set by caller before calling this function.
 */
export async function fetchMultipleContextUrls(
    urls: string[],
    options: {
        maxDepth?: number;
        cacheTimeToLiveMs?: number;
        fetchMode?: linkFetchMode;
        searchTerms?: string[];
        searchEngine?: searchEngine;
        includeImages?: boolean;
        limitLinksToSubdirectory?: boolean;
        tokenSampler?: TokenSampler;
        stopPattern?: StopPattern;
        signal?: AbortSignal;
    } = {}
): Promise<{ results: FetchResult[]; errors: string[] }> {
    if (options.signal?.aborted) {
        return { results: [], errors: [] };
    }

    const batchAbortCtrl = new AbortController();
    const onExternalAbort = () => batchAbortCtrl.abort();
    if (options.signal) {
        options.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
    inFlightControllers.add(batchAbortCtrl);
    const effectiveSignal = batchAbortCtrl.signal;

    try {
        const allUrls = [...urls];

        if (options.searchTerms && options.searchTerms.length > 0 && options.searchEngine) {
            const searchUrl = buildSearchUrl(options.searchTerms, options.searchEngine);
            allUrls.push(searchUrl);
        }

        const visited = new Set<string>();
        const allResults: FetchResult[] = [];
        const errors: string[] = [];
        const includeImages = options.includeImages ?? false;
        const limitLinksToSubdirectory = options.limitLinksToSubdirectory ?? false;

        const promises = allUrls.map(url =>
            fetchLinkContent(url, {
                ...options,
                visitedUrls: visited,
                includeImages,
                limitLinksToSubdirectory,
                signal: effectiveSignal,
            })
        );

        const batches = await Promise.all(promises);
        if (effectiveSignal.aborted) {
            return { results: [], errors: [] };
        }

        for (const batch of batches) {
            for (const result of batch) {
                allResults.push(result);
                if (result.error && result.error !== 'Fetch aborted') {
                    errors.push(`${result.url}: ${result.error}`);
                }
            }
        }

        // Summary mode: summarize each page individually, then merge if multiple
        if (options.fetchMode === 'summary' && !effectiveSignal.aborted) {
            const validResults = allResults.filter(r => !r.error && r.text.length > 0);

            if (validResults.length > 0) {
                const summarizedEntries: { url: string; summary: string }[] = [];

                for (const result of validResults) {
                    if (effectiveSignal.aborted) break;
                    const imagesForSummary = includeImages && result.images.length > 0
                        ? result.images
                        : undefined;

                    const summary = await summarizeWebpageContent(
                        result.text,
                        result.url,
                        imagesForSummary,
                        options.tokenSampler,
                        options.stopPattern,
                        effectiveSignal,
                    );
                    if (summary) {
                        summarizedEntries.push({ url: result.url, summary });
                    }
                }

                if (summarizedEntries.length > 0 && !effectiveSignal.aborted) {
                    let finalContent: string;

                    if (summarizedEntries.length === 1) {
                        finalContent = `[Summarized: ${summarizedEntries[0].url}]\n${summarizedEntries[0].summary}`;
                    } else {
                        const merged = await mergeWebpageSummaries(
                            summarizedEntries,
                            options.tokenSampler,
                            options.stopPattern,
                            effectiveSignal,
                        );
                        if (merged) {
                            const sourceList = summarizedEntries.map(e => e.url).join(', ');
                            finalContent = `[Summarized & Merged from: ${sourceList}]\n${merged}`;
                        } else {
                            finalContent = summarizedEntries
                                .map(e => `[Summarized: ${e.url}]\n${e.summary}`)
                                .join('\n\n---\n\n');
                        }
                    }

                    if (!effectiveSignal.aborted) {
                        allResults.length = 0;
                        allResults.push({
                            url: summarizedEntries.length === 1 ? summarizedEntries[0].url : 'merged-summary',
                            text: finalContent,
                            links: [],
                            images: [],
                            fetchedAt: Date.now(),
                            tokenEstimate: await tokenEngine.countTokens(finalContent),
                        });
                    }
                }
            }
        }

        return { results: allResults, errors };
    } finally {
        inFlightControllers.delete(batchAbortCtrl);
        if (options.signal) {
            options.signal.removeEventListener('abort', onExternalAbort);
        }
    }
}

export function clearFetchCache(): void {
    for (const ctrl of inFlightControllers) {
        try { ctrl.abort(); } catch (error) { console.debug('[linkFetcher] Failed to abort fetch:', error); }
    }
    inFlightControllers.clear();
    inFlightFetches.clear();
    fetchCache.clear();
}

export function getFetchCacheStats(): { size: number; urls: string[] } {
    return {
        size: fetchCache.size,
        urls: Array.from(fetchCache.keys()),
    };
}