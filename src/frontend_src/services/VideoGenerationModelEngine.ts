// src/frontend_src/services/VideoGenerationModelEngine.ts
import { localAddress } from '../../configurations';
import {
    cloudBackends,
    cloudVideoEndpoints,
    cloudVideoPollEndpoints,
} from '../dictionaries/imageGenerationModelInformation';
import type { backend, cloudBackend, VideoGenerationModel } from '../types';

const VIDEO_POLL_INTERVAL_MS = 10_000;
const VIDEO_MAX_POLL_ATTEMPTS = 120;

export interface VideoRequest {
    positivePrompt: string;
    negativePrompt?: string;
    width?: number;
    height?: number;
    duration?: number;
    aspectRatio?: string;
    resolution?: string;
    seed?: number;
    generateAudio?: boolean;
    inputReferences?: string[];
    frameImages?: Array<{ url: string; frameType: 'first_frame' | 'last_frame' }>;
}

export interface VideoResult {
    success: boolean;
    videoUrl?: string;
    mediaType?: string;
    usage?: {
        cost?: number;
    };
    jobId?: string;
    pollingUrl?: string;
    error?: string;
}

export interface VideoCallbacks {
    onProgress?: (status: string, percent?: number) => void;
    onComplete?: (result: VideoResult) => void;
}

interface VideoSubmitResponse {
    id?: string;
    polling_url?: string;
    status?: 'pending' | 'in_progress' | 'completed' | 'failed';
    video_url?: string;
    unsigned_urls?: string[];
    urls?: string[];
    data?: Array<{ url?: string; b64_json?: string }>;
    usage?: { cost?: number };
    error?: string;
}

interface VideoPollResponse {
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

export class VideoGenerationModelEngine {
    private model: VideoGenerationModel | null = null;
    private runtimePort: number | undefined = undefined;
    private runningModels: Record<string, { isRunning: boolean; port?: number }> = {};

    setContext(model: VideoGenerationModel | null): void {
        this.model = model;
        const running = model?.id ? this.runningModels[model.id] : undefined;
        this.runtimePort = running?.port;
    }

    getContext(): VideoGenerationModel | null {
        return this.model;
    }

    getSelectedModelId(): string | null {
        return this.model?.id ?? null;
    }

    setRunningModels(runningModels: Record<string, { isRunning: boolean; port?: number }>): void {
        this.runningModels = runningModels;
        if (this.model?.id) {
            this.runtimePort = this.runningModels[this.model.id]?.port;
        }
    }

    private buildCloudVideoRequest(
        apiKey: string,
        backendName: backend,
        modelPath: string | undefined,
        request: VideoRequest,
    ): { url: string; headers: HeadersInit; body: string } {
        const templateUrl = cloudVideoEndpoints[backendName];
        if (!templateUrl) {
            throw new Error(`Unsupported video cloud backend: ${backendName}`);
        }

        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (apiKey) {
            headers.Authorization = `Bearer ${apiKey}`;
        }

        const bodyObj: Record<string, unknown> = {
            model: modelPath || 'default-video-model',
            prompt: request.positivePrompt,
        };

        if (request.negativePrompt) bodyObj.negative_prompt = request.negativePrompt;
        if (request.duration) bodyObj.duration = request.duration;
        if (request.resolution) bodyObj.resolution = request.resolution;
        if (request.aspectRatio) bodyObj.aspect_ratio = request.aspectRatio;
        if (request.width && request.height) bodyObj.size = `${request.width}x${request.height}`;
        if (request.seed !== undefined) bodyObj.seed = request.seed;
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

        return { url: templateUrl, headers, body: JSON.stringify(bodyObj) };
    }

    private buildLocalVideoRequest(
        port: number | undefined,
        request: VideoRequest,
    ): { url: string; headers: HeadersInit; body: string } {
        const headers: HeadersInit = { 'Content-Type': 'application/json' };
        const baseUrl = port ? `${localAddress}:${port}` : `${localAddress}:8189`;
        const url = `${baseUrl}/v1/videos/generations`;

        const bodyObj: Record<string, unknown> = {
            model: this.model?.model || 'default',
            positivePrompt: request.positivePrompt,
            negative_prompt: request.negativePrompt || '',
            width: request.width || 1280,
            height: request.height || 720,
            duration: request.duration || 5,
            seed: request.seed ?? -1,
        };

        return { url, headers, body: JSON.stringify(bodyObj) };
    }

    async generate(
        request: VideoRequest,
        signal?: AbortSignal,
        callbacks?: VideoCallbacks,
    ): Promise<VideoResult> {
        if (!this.model) {
            return { success: false, error: 'No video generation model configured' };
        }

        const apiKey = this.model.apiKey;
        const backendName = this.model.backend;
        const isCloud = Boolean(apiKey && cloudBackends.includes(backendName as cloudBackend));

        callbacks?.onProgress?.('Submitting video generation job...', 0);

        const { url, headers, body } = isCloud
            ? this.buildCloudVideoRequest(apiKey!, backendName, this.model.model, request)
            : this.buildLocalVideoRequest(this.runtimePort, request);

        try {
            const submitResponse = await fetch(url, {
                method: 'POST',
                headers,
                body,
                signal,
            });

            if (!submitResponse.ok) {
                const errorData = await submitResponse.json().catch(() => ({}));
                const errMsg = (errorData as any)?.error?.message || (errorData as any)?.error || `HTTP ${submitResponse.status}`;
                return { success: false, error: `Video submit error: ${submitResponse.status} - ${errMsg}` };
            }

            const submitData = await submitResponse.json() as VideoSubmitResponse;

            // Direct synchronous video response
            const directUrl =
                submitData.video_url ||
                submitData.unsigned_urls?.[0] ||
                submitData.urls?.[0] ||
                submitData.data?.[0]?.url ||
                (submitData.data?.[0]?.b64_json ? `data:video/mp4;base64,${submitData.data[0].b64_json}` : undefined);

            if (directUrl && (!submitData.status || submitData.status === 'completed')) {
                callbacks?.onProgress?.('Video generation complete!', 100);
                return {
                    success: true,
                    videoUrl: directUrl,
                    mediaType: 'video/mp4',
                    jobId: submitData.id,
                    usage: { cost: submitData.usage?.cost },
                };
            }

            if (!submitData.id) {
                return { success: false, error: 'No job ID or video URL returned from video backend' };
            }

            callbacks?.onProgress?.(`Job submitted: ${submitData.id}`, 10);

            let pollingUrl = submitData.polling_url;
            if (!pollingUrl) {
                const templateUrl = cloudVideoPollEndpoints[backendName];
                if (templateUrl) {
                    pollingUrl = templateUrl.replace('{jobId}', submitData.id);
                } else if (!isCloud) {
                    const baseUrl = this.runtimePort ? `${localAddress}:${this.runtimePort}` : `${localAddress}:8189`;
                    pollingUrl = `${baseUrl}/v1/videos/generations/${submitData.id}`;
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
        callbacks?: VideoCallbacks,
    ): Promise<VideoResult> {
        let attempts = 0;
        let lastStatus = '';

        while (attempts < VIDEO_MAX_POLL_ATTEMPTS) {
            if (signal?.aborted) {
                return { success: false, error: 'Video generation cancelled' };
            }

            attempts++;
            const progress = Math.min(10 + (attempts / VIDEO_MAX_POLL_ATTEMPTS) * 80, 90);
            callbacks?.onProgress?.(`Polling video job... (attempt ${attempts})`, progress);

            try {
                const headers: Record<string, string> = {};
                if (this.model?.apiKey) {
                    headers.Authorization = `Bearer ${this.model.apiKey}`;
                }

                const pollResponse = await fetch(pollingUrl, {
                    method: 'GET',
                    headers,
                    signal,
                });

                if (!pollResponse.ok) {
                    return { success: false, error: `Poll failed: HTTP ${pollResponse.status}` };
                }

                const pollData = await pollResponse.json() as VideoPollResponse;

                if (pollData.status !== lastStatus) {
                    callbacks?.onProgress?.(`Status: ${pollData.status}`, progress);
                    lastStatus = pollData.status;
                }

                switch (pollData.status) {
                    case 'completed': {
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
}

let instance: VideoGenerationModelEngine | null = null;

export function getVideoGenerationModelEngine(): VideoGenerationModelEngine {
    if (!instance) instance = new VideoGenerationModelEngine();
    return instance;
}

export function resetVideoGenerationModelEngine(): void {
    instance = null;
}