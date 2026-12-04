// src/frontend_src/services/TextToSpeechModelEngine.ts

import { localURL, localAddress } from '../../configurations';
import { getCharacterVoiceURL } from '../storages/serverStorage';
import type { Character, deviceType, TextToSpeechModel, TokenSampler } from '../types';
import {
    cloudEndpoints,
    openAiCompatibleLocalBackends,
} from '../dictionaries/textToSpeechModelInformation';

type TextToSpeechPipeline = (
    text: string,
    options?: Record<string, unknown>
) => Promise<{ audio: Float32Array; sampling_rate: number }>;

async function isWebGpuAvailable(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !('gpu' in navigator)) return false;
    try {
        const adapter = await navigator.gpu.requestAdapter();
        return adapter !== null;
    } catch {
        return false;
    }
}

function encodeWav(samples: Float32Array, sampleRate = 24000): Blob {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);

    const writeString = (offset: number, str: string) => {
        for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };

    writeString(0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    writeString(8, 'WAVE');
    writeString(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM format
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeString(36, 'data');
    view.setUint32(40, samples.length * 2, true);

    let offset = 44;
    for (let i = 0; i < samples.length; i++, offset += 2) {
        const s = Math.max(-1, Math.min(1, samples[i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    }

    return new Blob([buffer], { type: 'audio/wav' });
}

function base64ToBlob(base64: string, mimeType: string): Blob {
    const clean = base64.replace(/^data:[^;]+;base64,/, '');
    const byteString = atob(clean);
    const bytes = new Uint8Array(byteString.length);
    for (let i = 0; i < byteString.length; i++) {
        bytes[i] = byteString.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType });
}

function extractCleanSamplerParameters(tokenSampler?: TokenSampler): Record<string, unknown> {
    if (!tokenSampler?.parameters) return {};
    const params = tokenSampler.parameters;
    const cleaned: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(params)) {
        if (key.startsWith('_')) continue;
        if (params[`_enabled_${key}`] === false) continue;
        if (value === undefined || value === null || value === '') continue;
        cleaned[key] = value;
    }
    return cleaned;
}

export async function fetchVoiceReference(character: Character): Promise<string | null> {
    const voice = character.voice;
    if (!voice?.voiceFilename) return null;

    const voiceUrl = getCharacterVoiceURL(character.id, voice.voiceFilename);
    if (!voiceUrl) return null;

    try {
        const response = await fetch(voiceUrl);
        if (!response.ok) return null;

        const blob = await response.blob();
        return await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result as string);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
        });
    } catch {
        return null;
    }
}

export class TextToSpeechModelEngine {
    private model: TextToSpeechModel | null = null;
    private runtimePort: number | undefined = undefined;
    private runningTextToSpeechModels: Record<string, { isRunning: boolean; port?: number }> = {};

    // In-browser Transformers.js pipeline state
    private pipeline: TextToSpeechPipeline | null = null;
    private pipelineLoading: Promise<void> | null = null;
    private currentDevicePreference: deviceType = 'auto';

    setContext(model: TextToSpeechModel | null, port?: number): void {
        const changed =
            this.model?.id !== model?.id ||
            this.model?.backend !== model?.backend ||
            this.model?.model !== model?.model;

        this.model = model;
        const running = model?.id ? this.runningTextToSpeechModels[model.id] : undefined;
        this.runtimePort = port ?? running?.port;

        if (changed) {
            this.pipeline = null;
            this.pipelineLoading = null;
        }
    }

    getContext(): TextToSpeechModel | null {
        return this.model;
    }

    getSelectedModelId(): string | null {
        return this.model?.id ?? null;
    }

    setRunningModels(runningModels: Record<string, { isRunning: boolean; port?: number }>): void {
        this.runningTextToSpeechModels = runningModels;
        if (this.model?.id) {
            const running = this.runningTextToSpeechModels[this.model.id];
            this.runtimePort = running?.port;
        }
    }

    setDevicePreference(preference: deviceType): void {
        if (this.currentDevicePreference !== preference) {
            this.currentDevicePreference = preference;
            this.pipeline = null;
            this.pipelineLoading = null;
        }
    }

    private async ensureInBrowserPipeline(): Promise<TextToSpeechPipeline> {
        if (this.pipeline) return this.pipeline;
        if (this.pipelineLoading) {
            await this.pipelineLoading;
            if (!this.pipeline) throw new Error('In-browser Text-to-Speech pipeline failed to load.');
            return this.pipeline;
        }

        const modelIdentifier = this.model?.model;
        if (!modelIdentifier) {
            throw new Error('Model path or HuggingFace repo identifier is required for Transformers Text-to-Speech.');
        }

        this.pipelineLoading = (async () => {
            const { pipeline } = await import('@huggingface/transformers');
            const useWebGpu = this.currentDevicePreference !== 'cpu' && await isWebGpuAvailable();

            if (useWebGpu) {
                try {
                    this.pipeline = (await pipeline('text-to-speech', modelIdentifier, {
                        dtype: 'fp32',
                        device: 'webgpu',
                    })) as unknown as TextToSpeechPipeline;
                    return;
                } catch (e) {
                    console.warn('[TextToSpeechModelEngine] WebGPU failed, falling back to CPU:', e);
                    this.pipeline = null;
                }
            }

            this.pipeline = (await pipeline('text-to-speech', modelIdentifier, {
                dtype: 'fp32',
                device: 'cpu',
            })) as unknown as TextToSpeechPipeline;
        })();

        try {
            await this.pipelineLoading;
        } finally {
            this.pipelineLoading = null;
        }

        if (!this.pipeline) throw new Error('In-browser Text-to-Speech pipeline failed to load.');
        return this.pipeline;
    }

    async synthesize(
        text: string,
        tokenSampler: TokenSampler | undefined,
        audioBase64: string,
        transcript: string,
        language?: string,
    ): Promise<Blob | null> {
        if (!text?.trim()) return null;

        const backend = this.model?.backend || 'Llama.cpp';
        const apiKey = this.model?.apiKey;
        const cleanSamplerParams = extractCleanSamplerParameters(tokenSampler);

        try {
            // ─── 1. In-Browser Transformers.js (Zero Server Setup) ───
            if (backend === 'Transformers' && !apiKey && !this.runtimePort) {
                const pipe = await this.ensureInBrowserPipeline();
                const out = await pipe(text, cleanSamplerParams);
                return encodeWav(out.audio, out.sampling_rate || 24000);
            }

            // ─── 2. Inworld TTS API (Basic Auth + JSON Base64 Audio) ───
            if (backend === 'Inworld' && apiKey) {
                const url = cloudEndpoints['Inworld'] || 'https://api.inworld.ai/tts/v1/voice';
                const response = await fetch(url, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Basic ${apiKey}`,
                    },
                    body: JSON.stringify({
                        text,
                        modelId: this.model?.model,
                        voiceId: (cleanSamplerParams.voice as string) || 'Sarah',
                        audioConfig: { audioEncoding: 'MP3' },
                    }),
                });

                if (!response.ok) {
                    const err = await response.text();
                    throw new Error(`Inworld TTS API Error ${response.status}: ${err}`);
                }

                const json = (await response.json()) as { audioContent?: string };
                if (!json.audioContent) {
                    throw new Error('Inworld TTS response missing audioContent.');
                }
                return base64ToBlob(json.audioContent, 'audio/mpeg');
            }

            // ─── 3. OpenAI-Compatible Standard (Cloud or Local Server) ───
            const isLlamaCppServerDirect = backend === 'Llama.cpp' && Boolean(this.runtimePort) && !audioBase64;
            const isOpenAiFormat =
                isLlamaCppServerDirect ||
                (Boolean(apiKey) && Boolean(cloudEndpoints[backend])) ||
                backend === 'Other' ||
                openAiCompatibleLocalBackends.has(backend) ||
                (backend !== 'Llama.cpp' && Boolean(this.runtimePort));

            if (isOpenAiFormat) {
                let url = '';
                if (backend === 'Other') {
                    url = this.model?.model || '';
                    if (!url) throw new Error("Custom URL is required in 'Model' for 'Other' backend.");
                } else if (cloudEndpoints[backend]) {
                    url = cloudEndpoints[backend];
                } else {
                    const port = this.runtimePort || 8000;
                    url = `${localAddress}:${port}/v1/audio/speech`;
                }

                const bodyObj: Record<string, unknown> = {
                    ...(this.model?.model && backend !== 'Other' ? { model: this.model.model } : {}),
                    input: text,
                    voice: (cleanSamplerParams.voice as string) || 'alloy',
                    response_format: 'wav',
                    ...cleanSamplerParams,
                };

                const response = await fetch(url, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
                    },
                    body: JSON.stringify(bodyObj),
                });

                if (!response.ok) {
                    const err = await response.text();
                    throw new Error(`TTS API Error ${response.status}: ${err}`);
                }

                return await response.blob();
            }

            // ─── 4. Local Native C++ (llama-tts voice cloning pipeline via server.ts) ───
            const response = await fetch(`${localURL}/api/text-to-speech/synthesize`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    text,
                    modelPath: this.model?.model,
                    tokenSampler,
                    audioBase64,
                    transcript,
                    language: language || this.model?.language || 'en',
                }),
            });

            if (!response.ok) {
                const err = await response.json().catch(() => ({ error: 'Unknown local error' }));
                throw new Error(err.error || `HTTP ${response.status}`);
            }

            return await response.blob();
        } catch (e) {
            console.error('[TextToSpeechModelEngine] Synthesis failed:', e);
            return null;
        }
    }
}

let instance: TextToSpeechModelEngine | null = null;

export function getTextToSpeechModelEngine(): TextToSpeechModelEngine {
    if (!instance) instance = new TextToSpeechModelEngine();
    return instance;
}

export function resetTextToSpeechModelEngine(): void {
    instance = null;
}

export const textToSpeechModelEngine = getTextToSpeechModelEngine();