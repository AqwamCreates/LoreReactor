// src/frontend_src/services/VideoGenerationModelEngine.ts
import { localAddress, localURL } from '../../configurations';
import { cloudBackends } from '../dictionaries/imageGenerationModelInformation';
import { requireCorsBypass } from '../dictionaries/languageModelInformation';
import { cloudVideoPollEndpoints } from '../dictionaries/videoGenerationModelInformation';
import type { backend, cloudBackend, VideoGenerationModel } from '../types';
import {
    buildSharedCloudVideoRequest,
    markVideoModelRejectingReferences,
    resolveVideoDimensions,
} from '../utilities/mediaGenerationLogic';

const VIDEO_POLL_INTERVAL_MS = 10_000;
const VIDEO_MAX_POLL_ATTEMPTS = 120;

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.resolve();
    return new Promise((resolve) => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        const onAbort = () => {
            if (timer !== null) clearTimeout(timer);
            resolve();
        };
        if (signal) {
            signal.addEventListener('abort', onAbort, { once: true });
        }
        timer = setTimeout(() => {
            if (signal) {
                signal.removeEventListener('abort', onAbort);
            }
            resolve();
        }, ms);
    });
}

export interface VideoRequest {
    positivePrompt: string;
    negativePrompt?: string;
    width?: number;
    height?: number;
    megapixels?: number;
    size?: string;
    duration?: number;
    aspectRatio?: string;
    resolution?: string;
    seed?: number;
    generateAudio?: boolean;
    inputReferences?: string[];
    frameImages?: Array<{ url: string; frameType: 'first_frame' | 'last_frame' }>;
    safetyTolerance?: number;
    providerOptions?: Record<string, Record<string, unknown>>;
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
    /** Inputs that were left out of the request, or worked around, so the person can be told. */
    warnings?: string[];
}

interface BuiltVideoRequest {
    url: string;
    headers: HeadersInit;
    body: string;
    notes?: string[];
    sentReferences?: boolean;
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
    private activeAbortControllers = new Set<AbortController>();

    public abortAllInFlight(): void {
        for (const ctrl of this.activeAbortControllers) {
            try { ctrl.abort(); } catch (error) { console.debug('[VideoGenerationModelEngine] Failed to abort request:', error); }
        }
        this.activeAbortControllers.clear();
    }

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

    // ─── CORS Bypass Helpers ──────────────────────────────────────────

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
                method: 'POST',
                headers,
                body,
            }),
        };
    }

    private applyCorsBypassForGetIfNeeded(
        backendName: string | undefined,
        url: string,
        headers: Record<string, string>,
    ): { url: string; method: 'GET' | 'POST'; headers: Record<string, string>; body?: string } {
        if (
            !backendName ||
            !requireCorsBypass.has(backendName) ||
            url.startsWith(localURL) ||
            url.startsWith(localAddress)
        ) {
            return { url, method: 'GET', headers };
        }

        return {
            url: `${localURL}/api/cloud/proxy`,
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                targetUrl: url,
                method: 'GET',
                headers,
            }),
        };
    }

    private async buildCloudVideoRequest(
        apiKey: string,
        backendName: backend,
        modelPath: string | undefined,
        request: VideoRequest,
        signal?: AbortSignal,
    ): Promise<BuiltVideoRequest> {
        const built = await buildSharedCloudVideoRequest(apiKey, backendName, modelPath, request, signal);
        const resolved = this.applyCorsBypassIfNeeded(backendName, built.url, built.headers, built.body);
        return {
            url: resolved.url,
            headers: resolved.headers,
            body: resolved.body,
            notes: built.notes,
            sentReferences: built.sentReferences,
        };
    }

    private buildLocalVideoRequest(
        port: number | undefined,
        request: VideoRequest,
    ): BuiltVideoRequest {
        const headers: HeadersInit = { 'Content-Type': 'application/json' };
        const baseUrl = port ? `${localAddress}:${port}` : `${localAddress}:8189`;
        const url = `${baseUrl}/v1/videos/generations`;

        const dims = resolveVideoDimensions(request);

        const bodyObj: Record<string, unknown> = {
            model: this.model?.model || 'default',
            prompt: request.positivePrompt,
            negative_prompt: request.negativePrompt || '',
            width: dims.width || 1280,
            height: dims.height || 720,
            duration: request.duration || 5,
            seed: request.seed ?? -1,
        };

        return { url, headers, body: JSON.stringify(bodyObj) };
    }

    /**
     * Fetches the remote video as a Blob to bypass COEP/CORS restrictions 
     * and injects the Auth header for API proxy endpoints (like OpenRouter).
     */
    private async downloadVideoAsBlob(
        url: string,
        signal?: AbortSignal,
        callbacks?: VideoCallbacks,
    ): Promise<string> {
        callbacks?.onProgress?.('Downloading video file...', 95);
        const headers: Record<string, string> = {};
        const backendName = this.model?.backend;
        
        // OpenRouter proxy endpoints or CORS-bypassed cloud endpoints may require the API key.
        if (this.model?.apiKey && (url.includes('openrouter.ai/api/') || (backendName && requireCorsBypass.has(backendName)))) {
            headers.Authorization = `Bearer ${this.model.apiKey}`;
        }
        
        const resolvedReq = this.applyCorsBypassForGetIfNeeded(backendName, url, headers);
        const response = await fetch(resolvedReq.url, {
            method: resolvedReq.method,
            headers: resolvedReq.headers,
            ...(resolvedReq.body ? { body: resolvedReq.body } : {}),
            signal,
        });
        if (!response.ok) {
            throw new Error(`Failed to download video: HTTP ${response.status}`);
        }
        
        const blob = await response.blob();
        return URL.createObjectURL(blob);
    }

    async generate(
        request: VideoRequest,
        signal?: AbortSignal,
        callbacks?: VideoCallbacks,
    ): Promise<VideoResult> {
        if (signal?.aborted) {
            return { success: false, error: 'Video generation cancelled' };
        }
        if (!this.model) {
            return { success: false, error: 'No video generation model configured' };
        }

        const reqAbortCtrl = new AbortController();
        const onExternalAbort = () => reqAbortCtrl.abort();
        if (signal) {
            signal.addEventListener('abort', onExternalAbort, { once: true });
        }
        this.activeAbortControllers.add(reqAbortCtrl);

        const apiKey = this.model.apiKey;
        const backendName = this.model.backend;
        const isCloud = Boolean(apiKey && cloudBackends.includes(backendName as cloudBackend));

        try {
            callbacks?.onProgress?.('Submitting video generation job...', 0);

            const built = isCloud
                ? await this.buildCloudVideoRequest(apiKey!, backendName, this.model.model, request, reqAbortCtrl.signal)
                : this.buildLocalVideoRequest(this.runtimePort, request);

            if (reqAbortCtrl.signal.aborted) {
                return { success: false, error: 'Video generation cancelled' };
            }

            const warnings: string[] = [];
            const addWarning = (text: string) => {
                warnings.push(text);
                callbacks?.onProgress?.(`Note: ${text}`, 0);
            };
            for (const note of built.notes ?? []) addWarning(note);

            const submit = (b: BuiltVideoRequest) => fetch(b.url, {
                method: 'POST',
                headers: b.headers,
                body: b.body,
                signal: reqAbortCtrl.signal,
            });
            let submitResponse = await submit(built);

            // Whether a model takes reference images is not in the catalog. When a request that carried them is refused as
            // invalid, try once more without them. If that works, the model is remembered for the rest of the session.
            if (
                !submitResponse.ok &&
                isCloud &&
                built.sentReferences &&
                (submitResponse.status === 400 || submitResponse.status === 422)
            ) {
                const refusal = await submitResponse.clone().text().catch(() => '');
                console.warn('[VideoGenerationModelEngine] Submit refused with reference images, retrying without them:', submitResponse.status, refusal);
                const withoutReferences = await this.buildCloudVideoRequest(
                    apiKey!, backendName, this.model.model, { ...request, inputReferences: undefined }, reqAbortCtrl.signal,
                );
                if (reqAbortCtrl.signal.aborted) {
                    return { success: false, error: 'Video generation cancelled' };
                }
                const retryResponse = await submit(withoutReferences);
                if (retryResponse.ok) {
                    markVideoModelRejectingReferences(this.model.model);
                    addWarning('This model refused the reference images, so the video was made without them.');
                }
                // If the retry failed too, its error is the real one: the references were not the only problem.
                submitResponse = retryResponse;
            }

            if (!submitResponse.ok) {
                if (reqAbortCtrl.signal.aborted) {
                    return { success: false, error: 'Video generation cancelled' };
                }
                const errorData: { error?: string | { message?: string } } | null = await submitResponse.json().catch((error) => { console.warn('[VideoGenerationModelEngine] Could not read the error reply:', error); return {}; });
                console.error('[VideoGenerationModelEngine] Video submit failed:', submitResponse.status, errorData);
                const apiError = errorData?.error;
                const errMsg = (typeof apiError === 'object' ? apiError?.message : undefined) || apiError || `HTTP ${submitResponse.status}`;
                return { success: false, error: `Video submit error: ${submitResponse.status} - ${errMsg}` };
            }

            const submitData = await submitResponse.json() as VideoSubmitResponse;
            if (reqAbortCtrl.signal.aborted) {
                return { success: false, error: 'Video generation cancelled' };
            }

            // Direct synchronous video response
            const directUrl =
                submitData.video_url ||
                submitData.unsigned_urls?.[0] ||
                submitData.urls?.[0] ||
                submitData.data?.[0]?.url ||
                (submitData.data?.[0]?.b64_json ? `data:video/mp4;base64,${submitData.data[0].b64_json}` : undefined);

            if (directUrl && (!submitData.status || submitData.status === 'completed')) {
                let finalUrl = directUrl;
                if (directUrl.startsWith('http')) {
                    try {
                        finalUrl = await this.downloadVideoAsBlob(directUrl, reqAbortCtrl.signal, callbacks);
                    } catch (e) {
                        if ((e as Error)?.name === 'AbortError' || reqAbortCtrl.signal.aborted) {
                            return { success: false, error: 'Video generation cancelled' };
                        }
                        console.warn('[VideoGenerationModelEngine] Blob download failed, falling back to direct URL:', e);
                    }
                }
                if (reqAbortCtrl.signal.aborted) {
                    return { success: false, error: 'Video generation cancelled' };
                }
                callbacks?.onProgress?.('Video generation complete!', 100);
                return {
                    success: true,
                    videoUrl: finalUrl,
                    mediaType: 'video/mp4',
                    jobId: submitData.id,
                    usage: { cost: submitData.usage?.cost },
                    ...(warnings.length > 0 ? { warnings } : {}),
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

            const polled = await this.pollVideoJob(pollingUrl, reqAbortCtrl.signal, callbacks);
            return warnings.length > 0 ? { ...polled, warnings } : polled;
        } catch (error) {
            if ((error as Error).name === 'AbortError' || reqAbortCtrl.signal.aborted) {
                return { success: false, error: 'Video generation cancelled' };
            }
            return { success: false, error: `Video generation failed: ${(error as Error).message}` };
        } finally {
            this.activeAbortControllers.delete(reqAbortCtrl);
            if (signal) {
                signal.removeEventListener('abort', onExternalAbort);
            }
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

                const resolvedPoll = this.applyCorsBypassForGetIfNeeded(
                    this.model?.backend,
                    pollingUrl,
                    headers,
                );
                const pollResponse = await fetch(resolvedPoll.url, {
                    method: resolvedPoll.method,
                    headers: resolvedPoll.headers,
                    ...(resolvedPoll.body ? { body: resolvedPoll.body } : {}),
                    signal,
                });

                if (!pollResponse.ok) {
                    if (signal?.aborted) {
                        return { success: false, error: 'Video generation cancelled' };
                    }
                    return { success: false, error: `Poll failed: HTTP ${pollResponse.status}` };
                }

                const pollData = await pollResponse.json() as VideoPollResponse;
                if (signal?.aborted) {
                    return { success: false, error: 'Video generation cancelled' };
                }

                if (pollData.status !== lastStatus) {
                    callbacks?.onProgress?.(`Status: ${pollData.status}`, progress);
                    lastStatus = pollData.status;
                }

                switch (pollData.status) {
                    case 'completed': {
                        const rawVideoUrl = pollData.unsigned_urls?.[0] || pollData.urls?.[0] || pollData.video_url;
                        if (!rawVideoUrl) {
                            return { success: false, error: 'No video URL in completed response' };
                        }
                        
                        let finalVideoUrl = rawVideoUrl;
                        if (rawVideoUrl.startsWith('http')) {
                            try {
                                finalVideoUrl = await this.downloadVideoAsBlob(rawVideoUrl, signal, callbacks);
                            } catch (e) {
                                if ((e as Error)?.name === 'AbortError' || signal?.aborted) {
                                    return { success: false, error: 'Video generation cancelled' };
                                }
                                console.warn('[VideoGenerationModelEngine] Blob download failed, falling back to direct URL:', e);
                            }
                        }

                        if (signal?.aborted) {
                            return { success: false, error: 'Video generation cancelled' };
                        }

                        callbacks?.onProgress?.('Video generation complete!', 100);
                        return {
                            success: true,
                            videoUrl: finalVideoUrl,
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
                        await sleepWithAbort(VIDEO_POLL_INTERVAL_MS, signal);
                        break;
                    default:
                        return { success: false, error: `Unknown status: ${pollData.status}` };
                }
            } catch (error) {
                if ((error as Error).name === 'AbortError' || signal?.aborted) {
                    return { success: false, error: 'Video generation cancelled during polling' };
                }
                await sleepWithAbort(VIDEO_POLL_INTERVAL_MS, signal);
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
    instance?.abortAllInFlight();
    instance = null;
}