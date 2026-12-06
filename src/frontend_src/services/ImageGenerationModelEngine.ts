// src/frontend_src/services/ImageGenerationModelEngine.ts
import { localAddress } from "../../configurations";
import {
    cloudBackends,
    cloudVideoPollEndpoints,
    openAiCompatibleLocalBackends,
    sdapiCompatibleLocalBackends,
} from "../dictionaries/imageGenerationModelInformation";
import type { backend, cloudBackend, ImageGenerationModel } from "../types";
import {
    buildSharedCloudImageRequest,
    buildSharedCloudVideoRequest,
    resolveImageDimensions,
} from "../utilities/mediaGenerationLogic";

// ─── Internal Constants ─────────────────────────────────────────────

const VIDEO_POLL_INTERVAL_MS = 30000;
const VIDEO_MAX_POLL_ATTEMPTS = 60; // 30 minutes max for long video generations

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
    outputFormat?: 'png' | 'jpeg' | 'webp' | 'mp4' | 'webm' | 'mov';
    quality?: string;
    duration?: number;
    aspectRatio?: string;
    resolution?: string;
    generateAudio?: boolean;
    inputReferences?: string[];
    frameImages?: Array<{ url: string; frameType: 'first_frame' | 'last_frame' }>;
    safetyTolerance?: number;
    providerOptions?: Record<string, Record<string, unknown>>;
}

export interface ImageResult {
    success: boolean;
    images?: string[];
    videoUrl?: string;
    mediaType?: string;
    usage?: {
        promptTokens?: number;
        completionTokens?: number;
        cost?: number;
    };
    jobId?: string;
    pollingUrl?: string;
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

interface OpenRouterVideoSubmitResponse {
    id: string;
    polling_url?: string;
    status: 'pending' | 'in_progress' | 'completed' | 'failed';
    error?: string;
}

interface OpenRouterVideoPollResponse {
    id: string;
    generation_id?: string;
    polling_url?: string;
    status: 'pending' | 'in_progress' | 'completed' | 'failed' | 'cancelled' | 'expired';
    unsigned_urls?: string[];
    urls?: string[];
    video_url?: string;
    error?: string;
    usage?: { cost?: number; is_byok?: boolean };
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

    // ─── Request Building ─────────────────────────────────────────

    private async buildCloudImageRequest(
        apiKey: string,
        backendName: backend,
        modelPath: string | undefined,
        request: ImageRequest,
        signal?: AbortSignal,
    ): Promise<{ url: string; headers: HeadersInit; body: string }> {
        const built = await buildSharedCloudImageRequest(apiKey, backendName, modelPath, request, signal);
        return { url: built.url, headers: built.headers, body: built.body };
    }

    private async buildCloudVideoRequest(
        apiKey: string,
        backendName: backend,
        modelPath: string | undefined,
        request: ImageRequest,
        signal?: AbortSignal,
    ): Promise<{ url: string; headers: HeadersInit; body: string }> {
        const built = await buildSharedCloudVideoRequest(apiKey, backendName, modelPath, request, signal);
        return { url: built.url, headers: built.headers, body: built.body };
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
            const isVideoRequest = this.isVideoModel() || request.duration !== undefined;
            if (isVideoRequest) {
                return this.buildCloudVideoRequest(apiKey, backendName, this.model?.model, request, signal);
            }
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
        if (!this.model) {
            return { success: false, error: 'No image model configured' };
        }

        const apiKey = this.model.apiKey;
        const backendName = this.model.backend;
        const isVideoRequest = this.isVideoModel() || request.duration !== undefined;

        // Cloud video requires async polling — handle separately
        if (apiKey && cloudBackends.includes(backendName as cloudBackend) && isVideoRequest) {
            return this.generateCloudVideo(request, signal, callbacks);
        }

        // Everything else (cloud images + local) is synchronous
        callbacks?.onProgress?.('Starting generation...');

        const { url, headers, body } = await this.resolveRequest(request, signal);

        try {
            const response = await fetch(url, {
                method: 'POST',
                headers,
                body,
                signal,
            });

            if (!response.ok) {
                const errorData = await response.json().catch(() => ({}));
                console.error('[ImageGenerationModelEngine] Request failed:', response.status, errorData);
                const errorMsg = (errorData as any)?.error?.message || (errorData as any)?.error || `HTTP ${response.status}`;
                return { success: false, error: `Generation error: ${errorMsg}` };
            }

            const data = await response.json();

            // OpenAI-compatible response (cloud images + local sd-server /v1/images)
            if ('data' in data && Array.isArray((data as SdServerOpenAIResponse).data)) {
                const openaiData = data as SdServerOpenAIResponse | OpenRouterImageResponse;
                callbacks?.onProgress?.('Generation complete!', 100);
                return {
                    success: true,
                    images: (openaiData as any).data
                        .map((d: any) => d.b64_json || d.url)
                        .filter((img: unknown): img is string => typeof img === 'string' && img.length > 0),
                    mediaType: (openaiData as any).output_format
                        ? `image/${(openaiData as any).output_format}`
                        : (openaiData as any).data?.[0]?.media_type || 'image/png',
                    usage: (openaiData as any).usage ? {
                        promptTokens: (openaiData as any).usage?.prompt_tokens,
                        completionTokens: (openaiData as any).usage?.completion_tokens,
                        cost: (openaiData as any).usage?.cost,
                    } : undefined,
                };
            }

            // SDAPI response (local sd-server /sdapi/v1/txt2img)
            if ('images' in data && Array.isArray((data as SdServerSdapiResponse).images)) {
                const sdapiData = data as SdServerSdapiResponse;
                callbacks?.onProgress?.('Generation complete!', 100);
                return {
                    success: true,
                    images: sdapiData.images,
                    mediaType: 'image/png',
                };
            }

            return { success: false, error: 'Unknown response format from server' };
        } catch (error) {
            if ((error as Error).name === 'AbortError') {
                return { success: false, error: 'Generation cancelled' };
            }
            return { success: false, error: `Generation failed: ${(error as Error).message}` };
        }
    }

    // ─── Cloud Video Generation (Async Polling) ───────────────────

    private async generateCloudVideo(
        request: ImageRequest,
        signal?: AbortSignal,
        callbacks?: ImageCallbacks,
    ): Promise<ImageResult> {
        if (!this.model?.apiKey) {
            return { success: false, error: 'API key required for cloud video generation' };
        }

        callbacks?.onProgress?.('Submitting video generation job...', 0);

        const { url, headers, body } = await this.buildCloudVideoRequest(
            this.model.apiKey,
            this.model.backend,
            this.model.model,
            request,
            signal,
        );

        try {
            const submitResponse = await fetch(url, {
                method: 'POST',
                headers,
                body,
                signal,
            });

            if (!submitResponse.ok) {
                const errorData = await submitResponse.json().catch(() => ({}));
                console.error('[ImageGenerationModelEngine] Video submit failed:', submitResponse.status, errorData);
                return {
                    success: false,
                    error: `Video submit error: ${submitResponse.status} - ${(errorData as any).error?.message || 'Unknown error'}`,
                };
            }

            const submitData = await submitResponse.json() as OpenRouterVideoSubmitResponse;
            callbacks?.onProgress?.(`Job submitted: ${submitData.id}`, 10);

            // Construct polling URL: prefer the one returned by the API, fallback to dictionary template
            let pollingUrl = submitData.polling_url;
            if (!pollingUrl) {
                const templateUrl = cloudVideoPollEndpoints[this.model.backend];
                if (templateUrl) {
                    pollingUrl = templateUrl.replace('{jobId}', submitData.id);
                } else {
                    return { success: false, error: 'No polling URL provided by backend and no template found.' };
                }
            }

            return await this.pollVideoJob(pollingUrl, signal, callbacks);
        } catch (error) {
            if ((error as Error).name === 'AbortError') {
                return { success: false, error: 'Video generation cancelled' };
            }
            return { success: false, error: `Video generation failed: ${(error as Error).message}` };
        }
    }

    private async pollVideoJob(
        pollingUrl: string,
        signal?: AbortSignal,
        callbacks?: ImageCallbacks,
    ): Promise<ImageResult> {
        let attempts = 0;
        let lastStatus = '';

        while (attempts < VIDEO_MAX_POLL_ATTEMPTS) {
            if (signal?.aborted) {
                return { success: false, error: 'Video generation cancelled' };
            }

            attempts++;
            const progress = Math.min(10 + (attempts / VIDEO_MAX_POLL_ATTEMPTS) * 80, 90);
            callbacks?.onProgress?.(`Polling job status... (attempt ${attempts})`, progress);

            try {
                const pollResponse = await fetch(pollingUrl, {
                    method: 'GET',
                    headers: {
                        'Authorization': `Bearer ${this.model?.apiKey}`,
                    },
                    signal,
                });

                if (!pollResponse.ok) {
                    return { success: false, error: `Poll failed: ${pollResponse.status}` };
                }

                const pollData = await pollResponse.json() as OpenRouterVideoPollResponse;

                if (pollData.status !== lastStatus) {
                    callbacks?.onProgress?.(`Status: ${pollData.status}`, progress);
                    lastStatus = pollData.status;
                }

                switch (pollData.status) {
                    case 'completed': {
                        callbacks?.onProgress?.('Video ready!', 95);

                        const videoUrl = pollData.unsigned_urls?.[0] || pollData.urls?.[0] || pollData.video_url;
                        if (!videoUrl) {
                            return { success: false, error: 'No video URL in completed response' };
                        }

                        callbacks?.onProgress?.('Video generation complete!', 100);

                        return {
                            success: true,
                            videoUrl,
                            mediaType: 'video/mp4',
                            jobId: pollData.id,
                            usage: { cost: pollData.usage?.cost },
                        };
                    }

                    case 'failed':
                        return {
                            success: false,
                            error: `Video generation failed: ${pollData.error || 'Unknown error'}`,
                            jobId: pollData.id,
                        };

                    case 'cancelled':
                        return { success: false, error: 'Video generation was cancelled', jobId: pollData.id };

                    case 'expired':
                        return { success: false, error: 'Video generation job expired', jobId: pollData.id };

                    case 'pending':
                    case 'in_progress':
                        await new Promise(resolve => setTimeout(resolve, VIDEO_POLL_INTERVAL_MS));
                        break;

                    default:
                        return { success: false, error: `Unknown status: ${pollData.status}` };
                }
            } catch (error) {
                if ((error as Error).name === 'AbortError') {
                    return { success: false, error: 'Video generation cancelled during polling' };
                }
                await new Promise(resolve => setTimeout(resolve, VIDEO_POLL_INTERVAL_MS));
            }
        }

        return { success: false, error: 'Video generation timed out after maximum polling attempts' };
    }

    // ─── Helper Methods ───────────────────────────────────────────

    private isVideoModel(): boolean {
        if (!this.model) return false;
        const modelName = (this.model.model || '').toLowerCase();
        const videoPatterns = ['veo', 'wan', 'hailuo', 'minimax', 'ltx', 'video', 'kling'];
        return videoPatterns.some(pattern => modelName.includes(pattern));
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
    instance = null;
}