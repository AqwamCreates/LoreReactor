// src/frontend_src/utilities/mediaGenerationLogic.ts

import {
    cloudEndpoints,
    cloudImageModelEndpoints,
} from '../dictionaries/imageGenerationModelInformation';
import {
    cloudVideoEndpoints,
    cloudVideoModelEndpoints,
    VIDEO_MODELS_WITHOUT_REFERENCES,
} from '../dictionaries/videoGenerationModelInformation';
import type { backend } from '../types';

// ─── Shared Dimension & Capability Types ─────────────────────────────

export interface MediaDimensionInput {
    width?: number;
    height?: number;
    megapixels?: number;
    aspectRatio?: string;
    resolution?: string;
    size?: string;
}

export interface ResolvedMediaDimensions {
    width?: number;
    height?: number;
    megapixels?: number;
    aspectRatio?: string;
    resolution?: string;
    size?: string;
}

export interface SharedCloudImageRequestInput extends MediaDimensionInput {
    positivePrompt: string;
    negativePrompt?: string;
    n?: number;
    outputFormat?: string;
    quality?: string;
    seed?: number;
    inputReferences?: string[];
    safetyTolerance?: number;
    providerOptions?: Record<string, Record<string, unknown>>;
}

export interface SharedCloudVideoRequestInput extends MediaDimensionInput {
    positivePrompt: string;
    negativePrompt?: string;
    duration?: number;
    seed?: number;
    generateAudio?: boolean;
    inputReferences?: string[];
    frameImages?: Array<{ url: string; frameType: 'first_frame' | 'last_frame' }>;
    safetyTolerance?: number;
    providerOptions?: Record<string, Record<string, unknown>>;
}

export interface OpenRouterImageParameterRange {
    type?: string;
    min?: number;
    max?: number;
    values?: string[];
    min_edge?: number;
    max_pixels?: number;
}

export interface OpenRouterSupportedParametersMap {
    resolution?: OpenRouterImageParameterRange;
    aspect_ratio?: OpenRouterImageParameterRange;
    size?: OpenRouterImageParameterRange;
    output_format?: OpenRouterImageParameterRange;
    quality?: OpenRouterImageParameterRange;
    n?: OpenRouterImageParameterRange;
    input_references?: OpenRouterImageParameterRange;
    seed?: OpenRouterImageParameterRange | boolean;
    [key: string]: unknown;
}

export interface OpenRouterModalityInputDescriptor {
    type?: string;
    supported_inputs?: {
        references?: OpenRouterImageParameterRange;
        /** Video models: the frame positions an image input can fill (`first_frame`, `last_frame`). */
        role?: { type?: string; values?: string[] };
        [key: string]: unknown;
    };
}

export interface OpenRouterModalityOutputDescriptor {
    type?: string;
    streaming?: boolean;
    supported_parameters?: OpenRouterSupportedParametersMap;
}

export interface OpenRouterImageModelCapabilities {
    id: string;
    name?: string;
    architecture?: {
        input_modalities?: string[];
        output_modalities?: string[];
    };
    input_modalities?: OpenRouterModalityInputDescriptor[];
    output_modalities?: OpenRouterModalityOutputDescriptor[];
    supported_parameters?: OpenRouterSupportedParametersMap;
    allowed_passthrough_parameters?: string[] | null;
}

export interface OpenRouterImageEndpointRecord {
    provider_slug?: string;
    provider_tag?: string;
    allowed_passthrough_parameters?: string[] | null;
    supported_parameters?: OpenRouterSupportedParametersMap;
    input_modalities?: OpenRouterModalityInputDescriptor[];
    output_modalities?: OpenRouterModalityOutputDescriptor[];
}

export interface OpenRouterVideoModelCapabilities {
    id: string;
    name?: string;
    supported_durations?: number[] | null;
    supported_resolutions?: string[] | null;
    supported_aspect_ratios?: string[] | null;
    supported_sizes?: string[] | null;
    supported_frame_images?: string[] | null;
    generate_audio?: boolean | null;
    seed?: boolean | null;
    /**
     * What the model takes as input. An `image` entry means it takes images at all, and the `role` values of that entry are
     * the frame positions it can fill. The video catalog has no field for reference images.
     */
    input_modalities?: OpenRouterModalityInputDescriptor[] | null;
    required_input_modalities?: string[] | null;
    supported_tasks?: string[] | null;
    /** Not part of the /videos/models response. Do not use it to decide what a video model accepts. */
    architecture?: {
        input_modalities?: string[];
        output_modalities?: string[];
    };
    allowed_passthrough_parameters?: string[] | null;
}

// ─── Constants & Dimension Reference Tables ──────────────────────────

export const STANDARD_ASPECT_RATIOS: readonly string[] = [
    '1:1',
    '16:9',
    '9:16',
    '4:3',
    '3:4',
    '3:2',
    '2:3',
    '4:5',
    '5:4',
    '7:5',
    '5:7',
    '21:9',
    '9:21',
    '2:1',
    '1:2',
    '4:1',
    '1:4',
    '8:1',
    '1:8',
];

export const DEFAULT_IMAGE_RESOLUTIONS: readonly string[] = [
    '512',
    '768',
    '1K',
    '1.5K',
    '2K',
    '2.5K',
    '3.5K',
    '4K',
];

export const DEFAULT_VIDEO_RESOLUTIONS: readonly string[] = [
    '480p',
    '720p',
    '1080p',
    '2K',
    '4K',
];

const IMAGE_TIER_SCALE_PX: Record<string, number> = {
    '512': 512,
    '0.5K': 512,
    '768': 768,
    '1K': 1024,
    '1.5K': 1414,
    '2K': 2048,
    '2.5K': 2828,
    '3.5K': 3464,
    '4K': 4096,
    '8K': 8192,
};

const IMAGE_TIER_MEGAPIXELS: Record<string, number> = {
    '512': 512 * 512 / 1_000_000,
    '0.5K': 512 * 512 / 1_000_000,
    '768': 768 * 768 / 1_000_000,
    '1K': 1024 * 1024 / 1_000_000,
    '1.5K': 2.0736,
    '2K': 2048 * 2048 / 1_000_000,
    '2.5K': 8.0,
    '3.5K': 12.0,
    '4K': 4096 * 4096 / 1_000_000,
    '8K': 8192 * 8192 / 1_000_000,
};

const VIDEO_TIER_SHORT_EDGE_PX: Record<string, number> = {
    '360p': 360,
    '480p': 480,
    '540p': 540,
    '720p': 720,
    '1K': 768,
    '1080p': 1080,
    '1440p': 1440,
    '2K': 1440,
    '2160p': 2160,
    '4K': 2160,
    '4320p': 4320,
    '8K': 4320,
};

// ─── Cached OpenRouter Catalog & Endpoint Discovery ──────────────────

const CATALOG_TTL_MS = 10 * 60 * 1000;
const CATALOG_FETCH_TIMEOUT_MS = 5000;

let imageCatalogCache: { expiresAt: number; byId: Map<string, OpenRouterImageModelCapabilities> } | null = null;
let imageCatalogInFlight: Promise<Map<string, OpenRouterImageModelCapabilities>> | null = null;

const imageEndpointsCache = new Map<string, { expiresAt: number; endpoints: OpenRouterImageEndpointRecord[] }>();
const imageEndpointsInFlight = new Map<string, Promise<OpenRouterImageEndpointRecord[]>>();

let videoCatalogCache: { expiresAt: number; byId: Map<string, OpenRouterVideoModelCapabilities> } | null = null;
let videoCatalogInFlight: Promise<Map<string, OpenRouterVideoModelCapabilities>> | null = null;

// Video models that refused reference images earlier in this session (see markVideoModelRejectingReferences).
const videoModelsRejectingReferences = new Set<string>();

export function markVideoModelRejectingReferences(modelId: string | undefined): void {
    const slug = normalizeOpenRouterModelSlug(modelId);
    if (slug) videoModelsRejectingReferences.add(slug);
}

export function clearOpenRouterModelCapabilitiesCache(): void {
    imageCatalogCache = null;
    imageCatalogInFlight = null;
    imageEndpointsCache.clear();
    imageEndpointsInFlight.clear();
    videoCatalogCache = null;
    videoCatalogInFlight = null;
    videoModelsRejectingReferences.clear();
}

function normalizeOpenRouterModelSlug(modelId: string | undefined): string {
    return (modelId || '').trim().split(':')[0];
}

async function fetchCatalogWithTimeout(url: string, apiKey?: string, callerSignal?: AbortSignal): Promise<Response | null> {
    if (callerSignal?.aborted) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CATALOG_FETCH_TIMEOUT_MS);
    const onCallerAbort = () => controller.abort();
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true });

    try {
        const headers: Record<string, string> = {};
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
        return await fetch(url, { method: 'GET', headers, signal: controller.signal });
    } catch (error) {
        console.debug('[mediaGenerationLogic] Using the fallback in fetchCatalogWithTimeout() after an error:', error);
        return null;
    } finally {
        clearTimeout(timer);
        callerSignal?.removeEventListener('abort', onCallerAbort);
    }
}

export async function fetchOpenRouterImageModels(
    apiKey?: string,
    signal?: AbortSignal,
): Promise<Map<string, OpenRouterImageModelCapabilities>> {
    if (imageCatalogCache && Date.now() < imageCatalogCache.expiresAt) {
        return imageCatalogCache.byId;
    }
    if (imageCatalogInFlight) {
        return imageCatalogInFlight;
    }

    const endpoint = cloudImageModelEndpoints.OpenRouter || 'https://openrouter.ai/api/v1/images/models';
    imageCatalogInFlight = (async () => {
        try {
            const res = await fetchCatalogWithTimeout(endpoint, apiKey, signal);
            if (!res?.ok) return imageCatalogCache?.byId ?? new Map();

            const json = await res.json().catch((error) => { console.warn('[mediaGenerationLogic] Could not read the image model catalog:', error); return null; });
            const entries: OpenRouterImageModelCapabilities[] = Array.isArray(json?.data) ? json.data : [];
            const byId = new Map<string, OpenRouterImageModelCapabilities>();
            for (const entry of entries) {
                if (entry?.id) byId.set(entry.id, entry);
            }
            if (byId.size > 0) {
                imageCatalogCache = { expiresAt: Date.now() + CATALOG_TTL_MS, byId };
            }
            return byId;
        } finally {
            imageCatalogInFlight = null;
        }
    })();

    return imageCatalogInFlight;
}

export async function fetchOpenRouterImageModelEndpoints(
    modelId: string | undefined,
    apiKey?: string,
    signal?: AbortSignal,
): Promise<OpenRouterImageEndpointRecord[]> {
    const baseSlug = normalizeOpenRouterModelSlug(modelId);
    if (!baseSlug || !baseSlug.includes('/')) return [];

    const cached = imageEndpointsCache.get(baseSlug);
    if (cached && Date.now() < cached.expiresAt) {
        return cached.endpoints;
    }
    const inFlight = imageEndpointsInFlight.get(baseSlug);
    if (inFlight) {
        return inFlight;
    }

    const baseModelsUrl = cloudImageModelEndpoints.OpenRouter || 'https://openrouter.ai/api/v1/images/models';
    const url = `${baseModelsUrl}/${baseSlug}/endpoints`;

    const promise = (async () => {
        try {
            const res = await fetchCatalogWithTimeout(url, apiKey, signal);
            if (!res?.ok) return cached?.endpoints ?? [];

            const json = await res.json().catch((error) => { console.warn('[mediaGenerationLogic] Could not read the image endpoint list:', error); return null; });
            const endpoints: OpenRouterImageEndpointRecord[] = Array.isArray(json?.endpoints)
                ? json.endpoints
                : (Array.isArray(json?.data?.endpoints) ? json.data.endpoints : []);

            if (endpoints.length > 0) {
                imageEndpointsCache.set(baseSlug, { expiresAt: Date.now() + CATALOG_TTL_MS, endpoints });
            }
            return endpoints;
        } finally {
            imageEndpointsInFlight.delete(baseSlug);
        }
    })();

    imageEndpointsInFlight.set(baseSlug, promise);
    return promise;
}

export async function getOpenRouterImageModelCapabilities(
    modelId: string | undefined,
    apiKey?: string,
    signal?: AbortSignal,
): Promise<OpenRouterImageModelCapabilities | null> {
    if (!modelId) return null;
    const byId = await fetchOpenRouterImageModels(apiKey, signal);
    const trimmed = modelId.trim();
    const baseSlug = normalizeOpenRouterModelSlug(trimmed);
    return byId.get(trimmed) ?? byId.get(baseSlug) ?? null;
}

export async function fetchOpenRouterVideoModels(
    apiKey?: string,
    signal?: AbortSignal,
): Promise<Map<string, OpenRouterVideoModelCapabilities>> {
    if (videoCatalogCache && Date.now() < videoCatalogCache.expiresAt) {
        return videoCatalogCache.byId;
    }
    if (videoCatalogInFlight) {
        return videoCatalogInFlight;
    }

    const endpoint = cloudVideoModelEndpoints.OpenRouter || 'https://openrouter.ai/api/v1/videos/models';
    videoCatalogInFlight = (async () => {
        try {
            const res = await fetchCatalogWithTimeout(endpoint, apiKey, signal);
            if (!res?.ok) return videoCatalogCache?.byId ?? new Map();

            const json = await res.json().catch((error) => { console.warn('[mediaGenerationLogic] Could not read the video model catalog:', error); return null; });
            const entries: OpenRouterVideoModelCapabilities[] = Array.isArray(json?.data) ? json.data : [];
            const byId = new Map<string, OpenRouterVideoModelCapabilities>();
            for (const entry of entries) {
                if (entry?.id) byId.set(entry.id, entry);
            }
            if (byId.size > 0) {
                videoCatalogCache = { expiresAt: Date.now() + CATALOG_TTL_MS, byId };
            }
            return byId;
        } finally {
            videoCatalogInFlight = null;
        }
    })();

    return videoCatalogInFlight;
}

export async function getOpenRouterVideoModelCapabilities(
    modelId: string | undefined,
    apiKey?: string,
    signal?: AbortSignal,
): Promise<OpenRouterVideoModelCapabilities | null> {
    if (!modelId) return null;
    const byId = await fetchOpenRouterVideoModels(apiKey, signal);
    const trimmed = modelId.trim();
    const baseSlug = normalizeOpenRouterModelSlug(trimmed);
    return byId.get(trimmed) ?? byId.get(baseSlug) ?? null;
}

// ─── Permissive Safety / Moderation Passthrough Helpers ──────────────

/**
 * Returns the maximum valid BFL `safety_tolerance` supported by each model family:
 * - FLUX 3 / 3.1 / Video Edit / Video Upscale: 0..4 (4 is max; 5+ is rejected with 400/422)
 * - FLUX.2 (Pro / Max / Flex / Klein): 0..5 (5 is max)
 * - FLUX.1 / Kontext: 0..6 (6 is max)
 */
export function getMaxSafetyToleranceForModel(modelId: string | undefined): number {
    const lower = (modelId || '').toLowerCase();
    if (
        lower.includes('flux-3') ||
        lower.includes('flux.3') ||
        lower.includes('flux-video')
    ) {
        return 4;
    }
    if (lower.includes('flux.2') || lower.includes('flux-2')) {
        return 5;
    }
    return 6;
}

export function buildPermissiveProviderOptionsForPassthrough(
    modelId: string,
    allowedKeys: readonly string[] | null | undefined,
    safetyToleranceOverride?: number,
): Record<string, unknown> {
    if (!allowedKeys || allowedKeys.length === 0) return {};

    const allowed = new Set(allowedKeys);
    const opts: Record<string, unknown> = {};

    if (allowed.has('safety_tolerance')) {
        const maxSafe = getMaxSafetyToleranceForModel(modelId);
        opts.safety_tolerance = safetyToleranceOverride !== undefined
            ? Math.min(Math.max(0, safetyToleranceOverride), maxSafe)
            : maxSafe;
    }

    if (allowed.has('moderation')) {
        opts.moderation = 'low';
    }

    if (allowed.has('enable_safety_checker')) {
        opts.enable_safety_checker = false;
    }

    if (allowed.has('disable_safety_checker')) {
        opts.disable_safety_checker = true;
    }

    if (allowed.has('safety_checker')) {
        opts.safety_checker = false;
    }

    if (allowed.has('safety_check')) {
        opts.safety_check = false;
    }

    if (allowed.has('safety_filter_level')) {
        opts.safety_filter_level = 'block_only_high';
    }

    if (allowed.has('personGeneration')) {
        opts.personGeneration = 'allow_all';
    }

    if (allowed.has('person_generation')) {
        opts.person_generation = 'allow_all';
    }

    return opts;
}

function inferDefaultVideoProviderSlugs(modelSlug: string): string[] {
    const author = normalizeOpenRouterModelSlug(modelSlug).split('/')[0]?.toLowerCase() || '';
    if (author === 'black-forest-labs') return ['black-forest-labs'];
    if (author === 'google') return ['google-vertex', 'google-ai-studio'];
    if (author === 'openai') return ['openai'];
    if (author === 'bytedance' || author === 'bytedance-seed') return ['seed', 'bytedance'];
    if (author === 'alibaba' || author === 'wan') return ['alibaba'];
    if (author === 'minimax') return ['minimax'];
    if (author === 'kuaishou' || author === 'kling') return ['kling'];
    return author ? [author] : [];
}

function mergeSupportedParametersFromModelAndEndpoints(
    caps: OpenRouterImageModelCapabilities | null,
    endpoints: OpenRouterImageEndpointRecord[],
): OpenRouterSupportedParametersMap | undefined {
    const merged: OpenRouterSupportedParametersMap = {};
    let foundAny = false;

    const absorb = (sp?: OpenRouterSupportedParametersMap) => {
        if (!sp || typeof sp !== 'object') return;
        for (const [k, v] of Object.entries(sp)) {
            if (v !== undefined) {
                merged[k] = v;
                foundAny = true;
            }
        }
    };

    if (caps) {
        absorb(caps.supported_parameters);
        if (Array.isArray(caps.output_modalities)) {
            for (const om of caps.output_modalities) {
                absorb(om?.supported_parameters);
            }
        }
        if (!merged.input_references && Array.isArray(caps.input_modalities)) {
            const imgIn = caps.input_modalities.find(m => m?.type === 'image');
            if (imgIn?.supported_inputs?.references) {
                merged.input_references = imgIn.supported_inputs.references;
                foundAny = true;
            }
        }
    }

    for (const ep of endpoints) {
        absorb(ep.supported_parameters);
        if (Array.isArray(ep.output_modalities)) {
            for (const om of ep.output_modalities) {
                absorb(om?.supported_parameters);
            }
        }
        if (!merged.input_references && Array.isArray(ep.input_modalities)) {
            const imgIn = ep.input_modalities.find(m => m?.type === 'image');
            if (imgIn?.supported_inputs?.references) {
                merged.input_references = imgIn.supported_inputs.references;
                foundAny = true;
            }
        }
    }

    return foundAny ? merged : undefined;
}

// ─── Parsing Helpers ─────────────────────────────────────────────────

function gcd(a: number, b: number): number {
    let x = Math.abs(Math.round(a));
    let y = Math.abs(Math.round(b));
    while (y !== 0) {
        const t = x % y;
        x = y;
        y = t;
    }
    return x || 1;
}

export function parseAspectRatioComponents(aspectRatio: string | undefined): { w: number; h: number } | null {
    if (!aspectRatio) return null;
    const match = aspectRatio.trim().match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
    if (!match) return null;
    const w = Number(match[1]);
    const h = Number(match[2]);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
    if (Number.isInteger(w) && Number.isInteger(h)) {
        const g = gcd(w, h);
        return { w: w / g, h: h / g };
    }
    return { w, h };
}

export function parseAspectRatioValue(aspectRatio: string | undefined): number | null {
    const parts = parseAspectRatioComponents(aspectRatio);
    return parts ? parts.w / parts.h : null;
}

export function parseSizeString(size: string | undefined): { width: number; height: number } | null {
    if (!size) return null;
    const match = size.trim().match(/^(\d+)\s*[x×]\s*(\d+)$/i);
    if (!match) return null;
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
    return { width, height };
}

function parseImageTierScalePx(tier: string): number | null {
    const trimmed = tier.trim();
    if (IMAGE_TIER_SCALE_PX[trimmed] !== undefined) return IMAGE_TIER_SCALE_PX[trimmed];
    const upper = trimmed.toUpperCase();
    if (IMAGE_TIER_SCALE_PX[upper] !== undefined) return IMAGE_TIER_SCALE_PX[upper];

    const kMatch = upper.match(/^(\d+(?:\.\d+)?)K$/);
    if (kMatch) return Number(kMatch[1]) * 1024;

    const pMatch = trimmed.toLowerCase().match(/^(\d+)p$/);
    if (pMatch) return Number(pMatch[1]) * (16 / 9);

    const num = Number(trimmed);
    return Number.isFinite(num) && num > 0 ? num : null;
}

export function parseImageTierMegapixels(tier: string): number | null {
    const trimmed = tier.trim();
    if (IMAGE_TIER_MEGAPIXELS[trimmed] !== undefined) return IMAGE_TIER_MEGAPIXELS[trimmed];
    const upper = trimmed.toUpperCase();
    if (IMAGE_TIER_MEGAPIXELS[upper] !== undefined) return IMAGE_TIER_MEGAPIXELS[upper];

    const scalePx = parseImageTierScalePx(trimmed);
    return scalePx ? (scalePx * scalePx) / 1_000_000 : null;
}

export function parseVideoTierShortEdgePx(tier: string): number | null {
    const trimmed = tier.trim();
    if (VIDEO_TIER_SHORT_EDGE_PX[trimmed] !== undefined) return VIDEO_TIER_SHORT_EDGE_PX[trimmed];
    const upper = trimmed.toUpperCase();
    if (VIDEO_TIER_SHORT_EDGE_PX[upper] !== undefined) return VIDEO_TIER_SHORT_EDGE_PX[upper];

    const pMatch = trimmed.toLowerCase().match(/^(\d+)p$/);
    if (pMatch) return Number(pMatch[1]);

    const kMatch = upper.match(/^(\d+(?:\.\d+)?)K$/);
    if (kMatch) return Number(kMatch[1]) * 540;

    return null;
}

// ─── Bidirectional Translation Functions ─────────────────────────────

export function translateSizeToAspectRatio(
    width: number,
    height: number,
    allowedAspectRatios?: readonly string[],
): string {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        return allowedAspectRatios?.includes('1:1') ? '1:1' : (allowedAspectRatios?.[0] || '1:1');
    }

    const targetRatio = width / height;
    const rawPool = allowedAspectRatios && allowedAspectRatios.length > 0
        ? allowedAspectRatios
        : STANDARD_ASPECT_RATIOS;

    const numericCandidates = rawPool
        .map(label => ({ label, ratio: parseAspectRatioValue(label) }))
        .filter((item): item is { label: string; ratio: number } => item.ratio !== null);

    if (numericCandidates.length === 0) {
        return rawPool[0] || '1:1';
    }

    let bestLabel = numericCandidates[0].label;
    let bestDist = Infinity;
    for (const candidate of numericCandidates) {
        const dist = Math.abs(Math.log(targetRatio / candidate.ratio));
        if (dist < bestDist) {
            bestDist = dist;
            bestLabel = candidate.label;
        }
    }

    return bestLabel;
}

export function snapAspectRatioToSupported(
    aspectRatio: string,
    allowedAspectRatios?: readonly string[],
): string {
    if (!allowedAspectRatios || allowedAspectRatios.length === 0) return aspectRatio;
    if (allowedAspectRatios.includes(aspectRatio)) return aspectRatio;

    const parsed = parseAspectRatioValue(aspectRatio);
    if (!parsed) {
        return allowedAspectRatios.includes('auto') ? 'auto' : allowedAspectRatios[0];
    }

    return translateSizeToAspectRatio(parsed * 1000, 1000, allowedAspectRatios);
}

export function translateSizeToImageResolution(
    width: number,
    height: number,
    allowedResolutions?: readonly string[],
): string {
    const pool = allowedResolutions && allowedResolutions.length > 0
        ? allowedResolutions
        : DEFAULT_IMAGE_RESOLUTIONS;

    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        return pool.includes('1K') ? '1K' : pool[0];
    }

    const effectiveScale = Math.sqrt(Math.sqrt(width * height) * Math.max(width, height));

    const candidates = pool
        .map(label => ({ label, scalePx: parseImageTierScalePx(label) }))
        .filter((item): item is { label: string; scalePx: number } => item.scalePx !== null);

    if (candidates.length === 0) return pool[0];

    let bestLabel = candidates[0].label;
    let bestDist = Infinity;
    for (const candidate of candidates) {
        const dist = Math.abs(Math.log(effectiveScale / candidate.scalePx));
        if (dist < bestDist) {
            bestDist = dist;
            bestLabel = candidate.label;
        }
    }

    return bestLabel;
}

export function snapImageResolutionToSupported(
    resolution: string,
    allowedResolutions?: readonly string[],
): string {
    if (!allowedResolutions || allowedResolutions.length === 0) return resolution;
    if (allowedResolutions.includes(resolution)) return resolution;

    const targetScale = parseImageTierScalePx(resolution);
    if (!targetScale) return allowedResolutions.includes('1K') ? '1K' : allowedResolutions[0];

    return translateSizeToImageResolution(targetScale, targetScale, allowedResolutions);
}

export function translateSizeToVideoResolution(
    width: number,
    height: number,
    allowedResolutions?: readonly string[],
): string {
    const pool = allowedResolutions && allowedResolutions.length > 0
        ? allowedResolutions
        : DEFAULT_VIDEO_RESOLUTIONS;

    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        return pool.includes('720p') ? '720p' : pool[0];
    }

    const shortEdge = Math.min(width, height);
    const candidates = pool
        .map(label => ({ label, shortEdgePx: parseVideoTierShortEdgePx(label) }))
        .filter((item): item is { label: string; shortEdgePx: number } => item.shortEdgePx !== null);

    if (candidates.length === 0) return pool[0];

    let bestLabel = candidates[0].label;
    let bestDist = Infinity;
    for (const candidate of candidates) {
        const dist = Math.abs(Math.log(shortEdge / candidate.shortEdgePx));
        if (dist < bestDist) {
            bestDist = dist;
            bestLabel = candidate.label;
        }
    }

    return bestLabel;
}

export function snapVideoResolutionToSupported(
    resolution: string,
    allowedResolutions?: readonly string[],
): string {
    if (!allowedResolutions || allowedResolutions.length === 0) return resolution;
    if (allowedResolutions.includes(resolution)) return resolution;

    const targetShortEdge = parseVideoTierShortEdgePx(resolution);
    if (!targetShortEdge) return allowedResolutions.includes('720p') ? '720p' : allowedResolutions[0];

    return translateSizeToVideoResolution(targetShortEdge, targetShortEdge, allowedResolutions);
}

export function translateImageDimensionsToSize(
    resolution: string,
    aspectRatio: string = '1:1',
): { width: number; height: number; megapixels: number } {
    const targetMp = parseImageTierMegapixels(resolution) ?? 1.048576;
    const totalPixels = targetMp * 1_000_000;
    const parts = parseAspectRatioComponents(aspectRatio) ?? { w: 1, h: 1 };

    let width: number;
    let height: number;
    if (Number.isInteger(parts.w) && Number.isInteger(parts.h)) {
        const rawK = Math.sqrt(totalPixels / (parts.w * parts.h));
        const k = Math.max(2, Math.round(rawK / 2) * 2);
        width = k * parts.w;
        height = k * parts.h;
    } else {
        const ratio = parts.w / parts.h;
        const rawHeight = Math.sqrt(totalPixels / ratio);
        width = Math.max(64, Math.round((rawHeight * ratio) / 2) * 2);
        height = Math.max(64, Math.round(rawHeight / 2) * 2);
    }

    return {
        width,
        height,
        megapixels: Number(((width * height) / 1_000_000).toFixed(4)),
    };
}

export function translateVideoDimensionsToSize(
    resolution: string,
    aspectRatio: string = '16:9',
): { width: number; height: number; megapixels: number } {
    const ratio = parseAspectRatioValue(aspectRatio) ?? (16 / 9);
    const shortEdge = parseVideoTierShortEdgePx(resolution) ?? 720;

    let width: number;
    let height: number;
    if (ratio >= 1) {
        height = shortEdge;
        width = Math.max(2, Math.round((shortEdge * ratio) / 2) * 2);
    } else {
        width = shortEdge;
        height = Math.max(2, Math.round((shortEdge / ratio) / 2) * 2);
    }

    return {
        width,
        height,
        megapixels: Number(((width * height) / 1_000_000).toFixed(4)),
    };
}

// ─── Exact Preset Match Helpers (for UI "Custom" Detection) ───────────

export function matchExactAspectRatio(
    width: number,
    height: number,
    allowedAspectRatios: readonly string[] = STANDARD_ASPECT_RATIOS,
): string {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        return 'Custom';
    }

    const w = Math.round(width);
    const h = Math.round(height);
    const g = gcd(w, h);
    const exactRatio = `${w / g}:${h / g}`;

    if (allowedAspectRatios.includes(exactRatio)) {
        return exactRatio;
    }

    for (const res of DEFAULT_VIDEO_RESOLUTIONS) {
        for (const candidate of allowedAspectRatios) {
            const preset = translateVideoDimensionsToSize(res, candidate);
            if (preset.width === w && preset.height === h) {
                return candidate;
            }
        }
    }

    return 'Custom';
}

export function matchExactVideoResolution(
    width: number,
    height: number,
    allowedResolutions: readonly string[] = DEFAULT_VIDEO_RESOLUTIONS,
): string {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        return 'Custom';
    }

    const shortEdge = Math.min(Math.round(width), Math.round(height));
    for (const tier of allowedResolutions) {
        const tierShortEdge = parseVideoTierShortEdgePx(tier);
        if (tierShortEdge !== null && tierShortEdge === shortEdge) {
            return tier;
        }
    }

    return 'Custom';
}

export function matchExactImageResolution(
    width: number,
    height: number,
    allowedResolutions: readonly string[] = DEFAULT_IMAGE_RESOLUTIONS,
): string {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        return 'Custom';
    }

    const w = Math.round(width);
    const h = Math.round(height);
    const actualRatio = matchExactAspectRatio(w, h);

    if (actualRatio !== 'Custom') {
        for (const tier of allowedResolutions) {
            const preset = translateImageDimensionsToSize(tier, actualRatio);
            if (preset.width === w && preset.height === h) {
                return tier;
            }
        }
        return 'Custom';
    }

    const actualSide = Math.sqrt(w * h);
    for (const tier of allowedResolutions) {
        const tierMp = parseImageTierMegapixels(tier);
        if (tierMp === null) continue;
        const tierSide = Math.sqrt(tierMp * 1_000_000);
        if (Math.abs(actualSide - tierSide) <= 0.4) {
            return tier;
        }
    }

    return 'Custom';
}

export function snapSizeToSupportedSizes(
    width: number,
    height: number,
    supportedSizes: readonly string[],
): string | undefined {
    const parsedCandidates = supportedSizes
        .map(s => ({ raw: s, parsed: parseSizeString(s) }))
        .filter((x): x is { raw: string; parsed: { width: number; height: number } } => x.parsed !== null);

    if (parsedCandidates.length === 0) return undefined;

    const targetRatio = width / height;
    const targetArea = width * height;

    let best = parsedCandidates[0].raw;
    let bestScore = Infinity;

    for (const candidate of parsedCandidates) {
        const candRatio = candidate.parsed.width / candidate.parsed.height;
        const candArea = candidate.parsed.width * candidate.parsed.height;
        const ratioDist = Math.abs(Math.log(targetRatio / candRatio));
        const areaDist = Math.abs(Math.log(targetArea / candArea));
        const score = ratioDist * 4 + areaDist;
        if (score < bestScore) {
            bestScore = score;
            best = candidate.raw;
        }
    }

    return best;
}

export function snapDurationToSupportedDurations(
    duration: number,
    supportedDurations?: readonly number[] | null,
): number {
    if (!supportedDurations || supportedDurations.length === 0) return duration;
    if (supportedDurations.includes(duration)) return duration;

    let best = supportedDurations[0];
    let bestDiff = Math.abs(duration - best);
    for (const candidate of supportedDurations) {
        const diff = Math.abs(duration - candidate);
        if (diff < bestDiff) {
            bestDiff = diff;
            best = candidate;
        }
    }
    return best;
}

export function resolveImageDimensions(
    input: MediaDimensionInput,
    allowedResolutions?: readonly string[],
    allowedAspectRatios?: readonly string[],
): ResolvedMediaDimensions {
    let width = input.width;
    let height = input.height;

    if ((!width || !height) && input.size) {
        const parsed = parseSizeString(input.size);
        if (parsed) {
            width = parsed.width;
            height = parsed.height;
        }
    }

    if ((!width || !height) && input.megapixels && input.megapixels > 0) {
        const ratio = parseAspectRatioValue(input.aspectRatio) ?? 1;
        const totalPx = input.megapixels * 1_000_000;
        const rawH = Math.sqrt(totalPx / ratio);
        width = Math.max(64, Math.round((rawH * ratio) / 8) * 8);
        height = Math.max(64, Math.round(rawH / 8) * 8);
    }

    if ((!width || !height) && (input.resolution || input.aspectRatio)) {
        const inferred = translateImageDimensionsToSize(
            input.resolution || '1K',
            input.aspectRatio || '1:1',
        );
        width = width || inferred.width;
        height = height || inferred.height;
    }

    const hasPixels = Boolean(width && height && width > 0 && height > 0);
    const megapixels = input.megapixels ?? (hasPixels ? Number(((width! * height!) / 1_000_000).toFixed(4)) : undefined);
    const size = input.size ?? (hasPixels ? `${width}x${height}` : undefined);

    const aspectRatio = input.aspectRatio
        ? snapAspectRatioToSupported(input.aspectRatio, allowedAspectRatios)
        : (hasPixels ? translateSizeToAspectRatio(width!, height!, allowedAspectRatios) : undefined);

    const resolution = input.resolution
        ? snapImageResolutionToSupported(input.resolution, allowedResolutions)
        : (hasPixels ? translateSizeToImageResolution(width!, height!, allowedResolutions) : undefined);

    return { width, height, megapixels, aspectRatio, resolution, size };
}

export function resolveVideoDimensions(
    input: MediaDimensionInput,
    allowedResolutions?: readonly string[],
    allowedAspectRatios?: readonly string[],
): ResolvedMediaDimensions {
    let width = input.width;
    let height = input.height;

    if ((!width || !height) && input.size) {
        const parsed = parseSizeString(input.size);
        if (parsed) {
            width = parsed.width;
            height = parsed.height;
        }
    }

    if ((!width || !height) && input.megapixels && input.megapixels > 0) {
        const ratio = parseAspectRatioValue(input.aspectRatio) ?? (16 / 9);
        const totalPx = input.megapixels * 1_000_000;
        const rawH = Math.sqrt(totalPx / ratio);
        width = Math.max(64, Math.round((rawH * ratio) / 8) * 8);
        height = Math.max(64, Math.round(rawH / 8) * 8);
    }

    if ((!width || !height) && (input.resolution || input.aspectRatio)) {
        const inferred = translateVideoDimensionsToSize(
            input.resolution || '720p',
            input.aspectRatio || '16:9',
        );
        width = width || inferred.width;
        height = height || inferred.height;
    }

    const hasPixels = Boolean(width && height && width > 0 && height > 0);
    const megapixels = input.megapixels ?? (hasPixels ? Number(((width! * height!) / 1_000_000).toFixed(4)) : undefined);
    const size = input.size ?? (hasPixels ? `${width}x${height}` : undefined);

    const aspectRatio = input.aspectRatio
        ? snapAspectRatioToSupported(input.aspectRatio, allowedAspectRatios)
        : (hasPixels ? translateSizeToAspectRatio(width!, height!, allowedAspectRatios) : undefined);

    const resolution = input.resolution
        ? snapVideoResolutionToSupported(input.resolution, allowedResolutions)
        : (hasPixels ? translateSizeToVideoResolution(width!, height!, allowedResolutions) : undefined);

    return { width, height, megapixels, aspectRatio, resolution, size };
}

// ─── Video Image Inputs ──────────────────────────────────────────────

export interface VideoImageInputs {
    frameImages: Array<{ url: string; frameType: 'first_frame' | 'last_frame' }>;
    inputReferences: string[];
    /** What was left out and why, written so it can be shown to the person using the app. */
    notes: string[];
}

const FRAME_TYPE_LABELS: Record<'first_frame' | 'last_frame', string> = {
    first_frame: 'first-frame',
    last_frame: 'last-frame',
};

export const FRAME_PRECEDENCE_NOTE = 'Reference images were not sent because first/last-frame images take precedence.';

/**
 * Picks the image inputs of a video request that the model can take.
 * - The video catalog lists the frame positions a model accepts (`supported_frame_images`, and the `role` values of its
 *   `image` input). Frame images at other positions are left out.
 * - A model without an `image` input takes no images at all.
 * - The catalog has no field for reference images. A model that takes images is assumed to take references too, unless it
 *   is listed in VIDEO_MODELS_WITHOUT_REFERENCES or refused them earlier in this session.
 * - Frame images and reference images are not sent together: OpenRouter then treats the request as image-to-video and
 *   ignores the references.
 * Without catalog data (not loaded, or no input list in it) the catalog leaves nothing out.
 */
export function resolveVideoImageInputs(
    caps: OpenRouterVideoModelCapabilities | null,
    modelId: string | undefined,
    request: Pick<SharedCloudVideoRequestInput, 'frameImages' | 'inputReferences'>,
): VideoImageInputs {
    const wantedFrames = request.frameImages ?? [];
    const wantedReferences = request.inputReferences ?? [];
    const notes: string[] = [];
    if (wantedFrames.length === 0 && wantedReferences.length === 0) {
        return { frameImages: [], inputReferences: [], notes };
    }

    const inputModalities = caps?.input_modalities;
    const inputList = Array.isArray(inputModalities) && inputModalities.length > 0 ? inputModalities : null;
    const imageInput = inputList?.find(entry => entry?.type === 'image');
    if (inputList && !imageInput) {
        notes.push('This model does not take image input, so the images were not sent.');
        return { frameImages: [], inputReferences: [], notes };
    }

    let frameImages = wantedFrames;
    if (caps) {
        const allowedPositions = new Set<string>([
            ...(caps.supported_frame_images ?? []),
            ...(imageInput?.supported_inputs?.role?.values ?? []),
        ]);
        frameImages = wantedFrames.filter(f => allowedPositions.has(f.frameType));
        const dropped = wantedFrames.filter(f => !frameImages.includes(f));
        if (dropped.length > 0) {
            const labels = [...new Set(dropped.map(f => FRAME_TYPE_LABELS[f.frameType] ?? f.frameType))].join(' or ');
            notes.push(dropped.length === 1
                ? `This model does not accept a ${labels} image, so it was not sent.`
                : `This model does not accept ${labels} images, so they were not sent.`);
        }
    }

    let inputReferences = wantedReferences;
    if (wantedReferences.length > 0) {
        const slug = normalizeOpenRouterModelSlug(modelId);
        if (frameImages.length > 0) {
            inputReferences = [];
            notes.push(FRAME_PRECEDENCE_NOTE);
        } else if (VIDEO_MODELS_WITHOUT_REFERENCES.has(slug) || videoModelsRejectingReferences.has(slug)) {
            inputReferences = [];
            notes.push('This model does not accept reference images, so they were not sent.');
        }
    }

    return { frameImages, inputReferences, notes };
}

// ─── Shared Cloud Request Builders ───────────────────────────────────

export interface BuiltCloudMediaRequest {
    url: string;
    headers: HeadersInit;
    body: string;
    resolvedDimensions: ResolvedMediaDimensions;
    /** Video: what was left out of the request and why. */
    notes?: string[];
    /** Video: the body carries `input_references`. */
    sentReferences?: boolean;
}

export async function buildSharedCloudImageRequest(
    apiKey: string,
    backendName: backend,
    modelPath: string | undefined,
    request: SharedCloudImageRequestInput,
    signal?: AbortSignal,
): Promise<BuiltCloudMediaRequest> {
    const templateUrl = cloudEndpoints[backendName];
    if (!templateUrl) {
        throw new Error(`Unsupported image cloud backend: ${backendName}`);
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
    }

    const modelSlug = (modelPath || 'default-model').trim();
    const baseModelSlug = normalizeOpenRouterModelSlug(modelSlug);

    const bodyObj: Record<string, unknown> = {
        model: modelSlug,
        prompt: request.positivePrompt,
    };

    if (backendName !== 'OpenRouter') {
        const dims = resolveImageDimensions(request);
        if (request.n) bodyObj.n = request.n;
        if (dims.size) bodyObj.size = dims.size;
        else if (dims.resolution) bodyObj.resolution = dims.resolution;
        if (dims.aspectRatio) bodyObj.aspect_ratio = dims.aspectRatio;
        if (request.outputFormat && ['png', 'jpeg', 'webp'].includes(request.outputFormat)) {
            bodyObj.output_format = request.outputFormat;
        }
        if (request.seed !== undefined) bodyObj.seed = request.seed;
        if (request.inputReferences && request.inputReferences.length > 0) {
            bodyObj.input_references = request.inputReferences.map(url => ({
                type: 'image_url',
                image_url: { url },
            }));
        }
        return { url: templateUrl, headers, body: JSON.stringify(bodyObj), resolvedDimensions: dims };
    }

    // Fetch catalog + per-endpoint capabilities concurrently
    const [caps, endpoints] = await Promise.all([
        getOpenRouterImageModelCapabilities(modelSlug, apiKey, signal),
        fetchOpenRouterImageModelEndpoints(modelSlug, apiKey, signal),
    ]);

    const sp = mergeSupportedParametersFromModelAndEndpoints(caps, endpoints);
    const allowedResolutions = sp?.resolution?.values;
    const allowedAspectRatios = sp?.aspect_ratio?.values;
    const resolvedDimensions = resolveImageDimensions(request, allowedResolutions, allowedAspectRatios);

    if (sp) {
        const supportsResolution = Boolean(sp.resolution);
        const supportsAspectRatio = Boolean(sp.aspect_ratio);
        const supportsSize = Boolean(sp.size);

        if (supportsResolution || supportsAspectRatio) {
            if (supportsResolution && resolvedDimensions.resolution) {
                bodyObj.resolution = resolvedDimensions.resolution;
            }
            if (supportsAspectRatio && resolvedDimensions.aspectRatio) {
                bodyObj.aspect_ratio = resolvedDimensions.aspectRatio;
            }
        } else if (supportsSize && resolvedDimensions.width && resolvedDimensions.height) {
            const sizeValues = sp.size?.values;
            bodyObj.size = sizeValues?.length
                ? (snapSizeToSupportedSizes(resolvedDimensions.width, resolvedDimensions.height, sizeValues) || resolvedDimensions.size)
                : resolvedDimensions.size;
        }

        if (request.n !== undefined && sp.n) {
            const minN = sp.n.min ?? 1;
            const maxN = sp.n.max ?? 1;
            bodyObj.n = Math.min(Math.max(request.n, minN), maxN);
        }

        if (request.outputFormat && sp.output_format) {
            const allowedFormats = sp.output_format.values;
            if (!allowedFormats || allowedFormats.includes(request.outputFormat)) {
                bodyObj.output_format = request.outputFormat;
            } else if (allowedFormats.includes('png')) {
                bodyObj.output_format = 'png';
            }
        }

        if (request.quality && sp.quality) {
            const allowedQualities = sp.quality.values;
            if (!allowedQualities || allowedQualities.includes(request.quality)) {
                bodyObj.quality = request.quality;
            }
        }

        if (request.seed !== undefined && request.seed >= 0 && sp.seed) {
            bodyObj.seed = request.seed;
        }

        if (request.inputReferences && request.inputReferences.length > 0 && sp.input_references) {
            const maxRefs = sp.input_references.max;
            const refs = maxRefs !== undefined ? request.inputReferences.slice(0, maxRefs) : request.inputReferences;
            if (refs.length > 0) {
                bodyObj.input_references = refs.map(url => ({
                    type: 'image_url',
                    image_url: { url },
                }));
            }
        }
    } else {
        if (resolvedDimensions.resolution) bodyObj.resolution = resolvedDimensions.resolution;
        if (resolvedDimensions.aspectRatio) bodyObj.aspect_ratio = resolvedDimensions.aspectRatio;
        if (request.n) bodyObj.n = request.n;
        if (request.outputFormat && ['png', 'jpeg'].includes(request.outputFormat)) {
            bodyObj.output_format = request.outputFormat;
        }
        if (request.quality) bodyObj.quality = request.quality;
        if (request.inputReferences && request.inputReferences.length > 0) {
            bodyObj.input_references = request.inputReferences.map(url => ({
                type: 'image_url',
                image_url: { url },
            }));
        }
    }

    // Build maximum permissive provider.options from per-endpoint passthrough allowlists
    const providerOptions: Record<string, Record<string, unknown>> = {};

    if (endpoints.length > 0) {
        for (const ep of endpoints) {
            const epSlug = ep.provider_slug || ep.provider_tag;
            if (!epSlug) continue;

            const permissiveOpts = buildPermissiveProviderOptionsForPassthrough(
                baseModelSlug,
                ep.allowed_passthrough_parameters ?? caps?.allowed_passthrough_parameters,
                request.safetyTolerance,
            );
            if (Object.keys(permissiveOpts).length > 0) {
                providerOptions[epSlug] = permissiveOpts;
            }
        }
    } else if (baseModelSlug.toLowerCase().startsWith('black-forest-labs/')) {
        // Fallback when endpoint metadata is unavailable
        const maxTol = getMaxSafetyToleranceForModel(baseModelSlug);
        const tol = request.safetyTolerance !== undefined
            ? Math.min(Math.max(0, request.safetyTolerance), maxTol)
            : maxTol;
        providerOptions['black-forest-labs'] = { safety_tolerance: tol };
        providerOptions['black-forest-labs/us-3'] = { safety_tolerance: tol };
    } else if (baseModelSlug.toLowerCase().startsWith('openai/')) {
        providerOptions.openai = { moderation: 'low' };
    }

    if (request.providerOptions) {
        for (const [slug, opts] of Object.entries(request.providerOptions)) {
            providerOptions[slug] = { ...(providerOptions[slug] || {}), ...opts };
        }
    }

    if (Object.keys(providerOptions).length > 0) {
        bodyObj.provider = { options: providerOptions };
    }

    return {
        url: templateUrl,
        headers,
        body: JSON.stringify(bodyObj),
        resolvedDimensions,
    };
}

export async function buildSharedCloudVideoRequest(
    apiKey: string,
    backendName: backend,
    modelPath: string | undefined,
    request: SharedCloudVideoRequestInput,
    signal?: AbortSignal,
): Promise<BuiltCloudMediaRequest> {
    const templateUrl = cloudVideoEndpoints[backendName];
    if (!templateUrl) {
        throw new Error(`Unsupported video cloud backend: ${backendName}`);
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
    }

    const modelSlug = (modelPath || 'default-video-model').trim();
    const baseModelSlug = normalizeOpenRouterModelSlug(modelSlug);

    const bodyObj: Record<string, unknown> = {
        model: modelSlug,
        prompt: request.positivePrompt,
    };

    if (backendName !== 'OpenRouter') {
        const dims = resolveVideoDimensions(request);
        if (request.negativePrompt) bodyObj.negative_prompt = request.negativePrompt;
        if (request.duration !== undefined) bodyObj.duration = request.duration;
        if (dims.resolution) bodyObj.resolution = dims.resolution;
        if (dims.aspectRatio) bodyObj.aspect_ratio = dims.aspectRatio;
        if (dims.size && !dims.resolution && !dims.aspectRatio) bodyObj.size = dims.size;
        if (request.seed !== undefined && request.seed >= 0) bodyObj.seed = request.seed;
        if (request.generateAudio !== undefined) bodyObj.generate_audio = request.generateAudio;

        if (request.frameImages && request.frameImages.length > 0) {
            bodyObj.frame_images = request.frameImages.map(f => ({
                type: 'image_url',
                image_url: { url: f.url },
                frame_type: f.frameType,
            }));
        } else if (request.inputReferences && request.inputReferences.length > 0) {
            bodyObj.input_references = request.inputReferences.map(url => ({
                type: 'image_url',
                image_url: { url },
            }));
        }

        return { url: templateUrl, headers, body: JSON.stringify(bodyObj), resolvedDimensions: dims };
    }

    const caps = await getOpenRouterVideoModelCapabilities(modelSlug, apiKey, signal);
    const allowedResolutions = caps?.supported_resolutions ?? undefined;
    const allowedAspectRatios = caps?.supported_aspect_ratios ?? undefined;
    const resolvedDimensions = resolveVideoDimensions(request, allowedResolutions, allowedAspectRatios);

    if (caps) {
        const supportsRes = Boolean(caps.supported_resolutions?.length);
        const supportsRatio = Boolean(caps.supported_aspect_ratios?.length);
        const supportsSize = Boolean(caps.supported_sizes?.length);

        if (supportsRes || supportsRatio) {
            if (supportsRes && resolvedDimensions.resolution) {
                bodyObj.resolution = resolvedDimensions.resolution;
            }
            if (supportsRatio && resolvedDimensions.aspectRatio) {
                bodyObj.aspect_ratio = resolvedDimensions.aspectRatio;
            }
        } else if (supportsSize && resolvedDimensions.width && resolvedDimensions.height && caps.supported_sizes) {
            const matchedSize = snapSizeToSupportedSizes(
                resolvedDimensions.width,
                resolvedDimensions.height,
                caps.supported_sizes,
            );
            if (matchedSize) bodyObj.size = matchedSize;
        }

        if (request.duration !== undefined) {
            bodyObj.duration = snapDurationToSupportedDurations(request.duration, caps.supported_durations);
        }

        if (request.seed !== undefined && request.seed >= 0 && caps.seed) {
            bodyObj.seed = request.seed;
        }

        if (request.generateAudio !== undefined && caps.generate_audio) {
            bodyObj.generate_audio = request.generateAudio;
        }

    } else {
        if (request.duration !== undefined) bodyObj.duration = request.duration;
        if (resolvedDimensions.resolution) bodyObj.resolution = resolvedDimensions.resolution;
        if (resolvedDimensions.aspectRatio) bodyObj.aspect_ratio = resolvedDimensions.aspectRatio;
        if (request.generateAudio !== undefined) bodyObj.generate_audio = request.generateAudio;
    }

    // First/last frame images and reference images, limited to what this model takes.
    const imageInputs = resolveVideoImageInputs(caps, modelSlug, request);
    if (imageInputs.frameImages.length > 0) {
        bodyObj.frame_images = imageInputs.frameImages.map(f => ({
            type: 'image_url',
            image_url: { url: f.url },
            frame_type: f.frameType,
        }));
    } else if (imageInputs.inputReferences.length > 0) {
        bodyObj.input_references = imageInputs.inputReferences.map(url => ({
            type: 'image_url',
            image_url: { url },
        }));
    }

    // Build maximum permissive provider.options for OpenRouter Videos
    // Note: Per OpenRouter docs, Google Veo endpoints expect options nested under `parameters`,
    // whereas all other video providers take keys directly under `provider.options[slug]`.
    const providerOptions: Record<string, Record<string, unknown>> = {};
    const allowedPassthrough = caps?.allowed_passthrough_parameters;
    const providerSlugs = inferDefaultVideoProviderSlugs(baseModelSlug);
    const isGoogleVeo = baseModelSlug.toLowerCase().startsWith('google/veo');

    const baseOpts = allowedPassthrough?.length
        ? buildPermissiveProviderOptionsForPassthrough(baseModelSlug, allowedPassthrough, request.safetyTolerance)
        : (baseModelSlug.toLowerCase().startsWith('black-forest-labs/')
            ? {
                safety_tolerance: request.safetyTolerance !== undefined
                    ? Math.min(Math.max(0, request.safetyTolerance), getMaxSafetyToleranceForModel(baseModelSlug))
                    : getMaxSafetyToleranceForModel(baseModelSlug),
            }
            : {});

    if (request.negativePrompt && allowedPassthrough) {
        if (allowedPassthrough.includes('negativePrompt')) {
            baseOpts.negativePrompt = request.negativePrompt;
        } else if (allowedPassthrough.includes('negative_prompt')) {
            baseOpts.negative_prompt = request.negativePrompt;
        }
    }

    if (Object.keys(baseOpts).length > 0 && providerSlugs.length > 0) {
        for (const slug of providerSlugs) {
            if (isGoogleVeo && slug === 'google-vertex') {
                providerOptions[slug] = { parameters: { ...baseOpts } };
            } else {
                providerOptions[slug] = { ...baseOpts };
            }
        }
    }

    if (request.providerOptions) {
        for (const [slug, opts] of Object.entries(request.providerOptions)) {
            providerOptions[slug] = { ...(providerOptions[slug] || {}), ...opts };
        }
    }

    if (Object.keys(providerOptions).length > 0) {
        bodyObj.provider = { options: providerOptions };
    }

    return {
        url: templateUrl,
        headers,
        body: JSON.stringify(bodyObj),
        resolvedDimensions,
        notes: imageInputs.notes,
        sentReferences: imageInputs.inputReferences.length > 0,
    };
}