// src/frontend_src/services/ImageGenerationModelEngine.ts

import { localAddress, localURL } from "../../configurations";
import {
    cloudBackends,
    openAiCompatibleLocalBackends,
    sdapiCompatibleLocalBackends,
} from "../dictionaries/imageGenerationModelInformation";
import { requireCorsBypass } from "../dictionaries/languageModelInformation";
import type { backend, cloudBackend, ImageGenerationModel } from "../types";
import {
    buildSharedCloudImageRequest,
    resolveImageDimensions,
} from "../utilities/mediaGenerationLogic";

// ─── Public Interfaces ──────────────────────────────────────────────

export interface ImageRequest {
    positivePrompt: string;
    negativePrompt?: string;
    width?: number;
    height?: number;
    megapixels?: number;
    size?: string;
    steps?: number;
    cfgScale?: number;
    seed?: number;
    samplerName?: string;
    scheduler?: string;
    clipSkip?: number;
    n?: number;
    outputFormat?: 'png' | 'jpeg' | 'webp';
    quality?: string;
    aspectRatio?: string;
    resolution?: string;
    inputReferences?: string[];
    safetyTolerance?: number;
    providerOptions?: Record<string, Record<string, unknown>>;
}

export interface ImageResult {
    success: boolean;
    images?: string[];
    mediaType?: string;
    usage?: {
        promptTokens?: number;
        completionTokens?: number;
        cost?: number;
    };
    error?: string;
}

export interface ImageCallbacks {
    onProgress?: (status: string, percent?: number) => void;
    onComplete?: (result: ImageResult) => void;
}

// ─── Raw API Response Shapes ────────────────────────────────────────

interface OpenRouterImageResponse {
    created: number;
    data: Array<{ b64_json?: string; url?: string; media_type?: string }>;
    usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
        cost?: number;
    };
}

interface SdServerOpenAIResponse {
    created: number;
    output_format: string;
    data: Array<{ b64_json: string }>;
}

interface SdServerSdapiResponse {
    images: string[];
    parameters: Record<string, unknown>;
    info: string;
}

// ─── Engine Class ───────────────────────────────────────────────────

export class ImageGenerationModelEngine {

    // ─── Model State ──────────────────────────────────────────────

    private model: ImageGenerationModel | null = null;
    private runtimePort: number | undefined = undefined;
    private runningModels: Record<string, { isRunning: boolean; port?: number }> = {};
    private activeAbortControllers = new Set<AbortController>();

    public abortAllInFlight(): void {
        for (const ctrl of this.activeAbortControllers) {
            try { ctrl.abort(); } catch (error) { console.debug('[ImageGenerationModelEngine] Failed to abort request:', error); }
        }
        this.activeAbortControllers.clear();
    }

    setContext(model: ImageGenerationModel): void {
        this.model = model;
        const running = model.id ? this.runningModels[model.id] : undefined;
        this.runtimePort = running?.port
            ?? (model.parameters as Record<string, unknown>)?._runtimePort as number | undefined;
    }

    getContext(): ImageGenerationModel | null {
        return this.model;
    }

    getSelectedModelId(): string | null {
        return this.model?.id ?? null;
    }

    setRunningModels(runningModels: Record<string, { isRunning: boolean; port?: number }>): void {
        this.runningModels = runningModels;
        if (this.model) {
            const running = this.model.id ? this.runningModels[this.model.id] : undefined;
            this.runtimePort = running?.port
                ?? (this.model.parameters as Record<string, unknown>)?._runtimePort as number | undefined;
        }
    }

    // ─── CORS Bypass Helper ─────────────────────────────────────────

    private applyCorsBypassIfNeeded(
        backendName: string | undefined,
        url: string,
        headers: HeadersInit,
        body: string,
    ): { url: string; headers: HeadersInit; body: string } {
        if (
            !backendName ||
            !requireCorsBypass.has(backendName) ||
            url.startsWith(localURL) ||
            url.startsWith(localAddress)
        ) {
            return { url, headers, body };
        }

        return {
            url: `${localURL}/api/cloud/proxy`,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                targetUrl: url,
                headers,
                body,
            }),
        };
    }

    // ─── Request Building ─────────────────────────────────────────

    private async buildCloudImageRequest(
        apiKey: string,
        backendName: backend,
        modelPath: string | undefined,
        request: ImageRequest,
        signal?: AbortSignal,
    ): Promise<{ url: string; headers: HeadersInit; body: string }> {
        const built = await buildSharedCloudImageRequest(apiKey, backendName, modelPath, request, signal);
        return this.applyCorsBypassIfNeeded(backendName, built.url, built.headers, built.body);
    }

    private buildLocalOpenAIRequest(
        port: number | undefined,
        request: ImageRequest,
    ): { url: string; headers: HeadersInit; body: string } {
        const headers: HeadersInit = { 'Content-Type': 'application/json' };

        const baseUrl = port
            ? `${localAddress}:${port}`
            : `${localAddress}:8188`;

        const url = `${baseUrl}/v1/images/generations`;

        const defaults = this.model?.defaults || {};
        const dims = resolveImageDimensions(request);
        const width = dims.width || defaults.width || 512;
        const height = dims.height || defaults.height || 512;

        const bodyObj: Record<string, unknown> = {
            prompt: request.positivePrompt,
            n: request.n || 1,
            size: `${width}x${height}`,
        };

        if (request.outputFormat && ['png', 'jpeg', 'webp'].includes(request.outputFormat)) {
            bodyObj.output_format = request.outputFormat;
        }

        return { url, headers, body: JSON.stringify(bodyObj) };
    }

    private buildLocalSdapiRequest(
        port: number | undefined,
        request: ImageRequest,
    ): { url: string; headers: HeadersInit; body: string } {
        const headers: HeadersInit = { 'Content-Type': 'application/json' };

        const baseUrl = port
            ? `${localAddress}:${port}`
            : `${localAddress}:8188`;

        const url = `${baseUrl}/sdapi/v1/txt2img`;

        const defaults = this.model?.defaults || {};
        const dims = resolveImageDimensions(request);

        const bodyObj: Record<string, unknown> = {
            prompt: request.positivePrompt,
            negative_prompt: request.negativePrompt || '',
            width: dims.width || defaults.width || 512,
            height: dims.height || defaults.height || 512,
            steps: request.steps || defaults.steps || 20,
            cfg_scale: request.cfgScale || defaults.cfgScale || 7.0,
            seed: request.seed ?? -1,
            sampler_name: request.samplerName || defaults.samplingMethod || 'euler_a',
            scheduler: request.scheduler || defaults.noiseSchedule || 'normal',
            batch_size: request.n || 1,
        };

        if (request.clipSkip || defaults.clipSkip) {
            bodyObj.clip_skip = request.clipSkip || defaults.clipSkip;
        }

        return { url, headers, body: JSON.stringify(bodyObj) };
    }

    private async resolveRequest(
        request: ImageRequest,
        signal?: AbortSignal,
    ): Promise<{ url: string; headers: HeadersInit; body: string }> {
        const apiKey = this.model?.apiKey;
        const backendName = this.model?.backend;

        if (apiKey && backendName && cloudBackends.includes(backendName as cloudBackend)) {
            return this.buildCloudImageRequest(apiKey, backendName, this.model?.model, request, signal);
        }

        // Local: prefer sdapi if negative prompt is provided, otherwise OpenAI-compatible
        if (backendName && sdapiCompatibleLocalBackends.has(backendName) && request.negativePrompt) {
            return this.buildLocalSdapiRequest(this.runtimePort, request);
        }

        if (backendName && openAiCompatibleLocalBackends.has(backendName)) {
            return this.buildLocalOpenAIRequest(this.runtimePort, request);
        }

        return this.buildLocalOpenAIRequest(this.runtimePort, request);
    }

    // ─── Main Generation Entry Point ──────────────────────────────

    async generate(
        request: ImageRequest,
        signal?: AbortSignal,
        callbacks?: ImageCallbacks,
    ): Promise<ImageResult> {
        if (signal?.aborted) {
            return { success: false, error: 'Generation cancelled' };
        }
        if (!this.model) {
            return { success: false, error: 'No image model configured' };
        }

        const reqAbortCtrl = new AbortController();
        const onExternalAbort = () => reqAbortCtrl.abort();
        if (signal) {
            signal.addEventListener('abort', onExternalAbort, { once: true });
        }
        this.activeAbortControllers.add(reqAbortCtrl);

        try {
            callbacks?.onProgress?.('Starting generation...');

            const { url, headers, body } = await this.resolveRequest(request, reqAbortCtrl.signal);
            if (reqAbortCtrl.signal.aborted) {
                return { success: false, error: 'Generation cancelled' };
            }

            const response = await fetch(url, {
                method: 'POST',
                headers,
                body,
                signal: reqAbortCtrl.signal,
            });

            if (!response.ok) {
                if (reqAbortCtrl.signal.aborted) {
                    return { success: false, error: 'Generation cancelled' };
                }
                const errorData: { error?: string | { message?: string } } | null = await response.json().catch((error) => { console.warn('[ImageGenerationModelEngine] Could not read the error reply:', error); return {}; });
                console.error('[ImageGenerationModelEngine] Request failed:', response.status, errorData);
                const apiError = errorData?.error;
                const errorMsg = (typeof apiError === 'object' ? apiError?.message : undefined) || apiError || `HTTP ${response.status}`;
                return { success: false, error: `Generation error: ${errorMsg}` };
            }

            const data = await response.json();
            if (reqAbortCtrl.signal.aborted) {
                return { success: false, error: 'Generation cancelled' };
            }

            // OpenAI-compatible response (cloud images + local sd-server /v1/images)
            if ('data' in data && Array.isArray((data as SdServerOpenAIResponse).data)) {
                const openaiData = data as OpenRouterImageResponse & Partial<Pick<SdServerOpenAIResponse, 'output_format'>>;
                callbacks?.onProgress?.('Generation complete!', 100);
                const result: ImageResult = {
                    success: true,
                    images: openaiData.data
                        .map((d) => d.b64_json || d.url)
                        .filter((img: unknown): img is string => typeof img === 'string' && img.length > 0),
                    mediaType: openaiData.output_format
                        ? `image/${openaiData.output_format}`
                        : openaiData.data?.[0]?.media_type || 'image/png',
                    usage: openaiData.usage ? {
                        promptTokens: openaiData.usage?.prompt_tokens,
                        completionTokens: openaiData.usage?.completion_tokens,
                        cost: openaiData.usage?.cost,
                    } : undefined,
                };
                callbacks?.onComplete?.(result);
                return result;
            }

            // SDAPI response (local sd-server /sdapi/v1/txt2img)
            if ('images' in data && Array.isArray((data as SdServerSdapiResponse).images)) {
                const sdapiData = data as SdServerSdapiResponse;
                callbacks?.onProgress?.('Generation complete!', 100);
                const result: ImageResult = {
                    success: true,
                    images: sdapiData.images,
                    mediaType: 'image/png',
                };
                callbacks?.onComplete?.(result);
                return result;
            }

            return { success: false, error: 'Unknown response format from server' };
        } catch (error) {
            if ((error as Error).name === 'AbortError' || reqAbortCtrl.signal.aborted) {
                return { success: false, error: 'Generation cancelled' };
            }
            return { success: false, error: `Generation failed: ${(error as Error).message}` };
        } finally {
            this.activeAbortControllers.delete(reqAbortCtrl);
            if (signal) {
                signal.removeEventListener('abort', onExternalAbort);
            }
        }
    }
}

// ─── Singleton Accessor ──────────────────────────────────────────────

let instance: ImageGenerationModelEngine | null = null;

export function getImageGenerationModelEngine(): ImageGenerationModelEngine {
    if (instance) return instance;
    const engine = new ImageGenerationModelEngine();
    instance = engine;
    return engine;
}

export function reset(): void {
    instance?.abortAllInFlight();
    instance = null;
}