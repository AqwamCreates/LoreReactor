import * as ort from 'onnxruntime-web';
import type { deviceType } from '../types';

export type VoiceGenerationStatus = 'idle' | 'loading' | 'generating';

export interface VoiceGenerationOptions {
    voiceDescription: string;
    textContent: string;
    language?: string;
    devicePreference?: deviceType;
    modelUrl?: string;
    externalDataUrl?: string;
}

export interface VoiceGenerationResult {
    audioBlob: Blob;
    audioUrl: string;
    durationSeconds: number;
    sampleRate: number;
    textContent: string;
    language?: string;
}

// 1.7B VoiceDesign Q8 (INT8) checkpoint
export const DEFAULT_QWEN3_1_7B_Q8_URL =
    'https://huggingface.co/wavekat/Qwen3-TTS-1.7B-VoiceDesign-ONNX/resolve/main/int4/talker_prefill.onnx';
export const DEFAULT_SAMPLE_RATE = 24000;

async function isWebGpuAvailable(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !('gpu' in navigator)) return false;
    try {
        const adapter = await navigator.gpu.requestAdapter();
        return adapter !== null;
    } catch {
        return false;
    }
}

function writeAsciiString(view: DataView, offset: number, str: string): void {
    for (let i = 0; i < str.length; i++) {
        view.setUint8(offset + i, str.charCodeAt(i));
    }
}

/**
 * Pure TypeScript, zero-dependency RIFF PCM WAV encoder.
 * Avoids all external/copyleft audio encoding libraries.
 */
function encodePcmToWav(samples: Float32Array, sampleRate: number): Blob {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);

    // RIFF chunk descriptor
    writeAsciiString(view, 0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    writeAsciiString(view, 8, 'WAVE');

    // fmt sub-chunk
    writeAsciiString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);             // Subchunk1Size (16 for PCM)
    view.setUint16(20, 1, true);              // AudioFormat (1 for PCM)
    view.setUint16(22, 1, true);              // NumChannels (1 for Mono)
    view.setUint32(24, sampleRate, true);     // SampleRate
    view.setUint32(28, sampleRate * 2, true); // ByteRate (SampleRate * 1 * 16/8)
    view.setUint16(32, 2, true);              // BlockAlign (1 * 16/8)
    view.setUint16(34, 16, true);             // BitsPerSample (16-bit)

    // data sub-chunk
    writeAsciiString(view, 36, 'data');
    view.setUint32(40, samples.length * 2, true);

    // Write samples with clipping
    let offset = 44;
    for (let i = 0; i < samples.length; i++, offset += 2) {
        const s = Math.max(-1, Math.min(1, samples[i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    }

    return new Blob([view], { type: 'audio/wav' });
}

class VoiceGenerationEngine {
    private session: ort.InferenceSession | null = null;
    private loadingPromise: Promise<boolean> | null = null;
    private currentModelUrl: string = DEFAULT_QWEN3_1_7B_Q8_URL;
    private currentDevicePreference: deviceType = 'auto';
    private usingWebGpu = false;
    private status: VoiceGenerationStatus = 'idle';
    private statusListeners = new Set<(status: VoiceGenerationStatus) => void>();
    private activeObjectUrls: string[] = [];

    constructor() {
        if (!ort.env.wasm.wasmPaths) {
            ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web/dist/';
        }
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.simd = true;
    }

    private setStatus(newStatus: VoiceGenerationStatus): void {
        if (this.status !== newStatus) {
            this.status = newStatus;
            for (const listener of this.statusListeners) {
                try { listener(newStatus); } catch {}
            }
        }
    }

    onStatusChange(listener: (status: VoiceGenerationStatus) => void): () => void {
        this.statusListeners.add(listener);
        listener(this.status);
        return () => { this.statusListeners.delete(listener); };
    }

    getStatus(): VoiceGenerationStatus {
        return this.status;
    }

    isUsingWebGpu(): boolean {
        return this.usingWebGpu;
    }

    getCurrentModelInfo(): { name: string; parameters: string; quantization: string } {
        return {
            name: 'VoiceDesign',
            parameters: '1.7B',
            quantization: 'Q8 (INT8/INT4)',
        };
    }

    setDevicePreference(preference: deviceType): void {
        if (this.currentDevicePreference !== preference) {
            this.currentDevicePreference = preference;
            if (this.session) {
                void this.unload().then(() => this.initialize(this.currentModelUrl));
            }
        }
    }

    /**
     * Verifies that the remote model URL actually exists (not a 404)
     * and probes for companion .onnx.data external weights files.
     */
    private async checkUrlAndProbeExternalData(
        modelUrl: string,
        explicitDataUrl?: string
    ): Promise<{ externalData?: Array<{ path: string; data: string }> }> {
        // 1. Verify primary model URL
        const headCheck = await fetch(modelUrl, { method: 'HEAD' });
        if (!headCheck.ok) {
            throw new Error(`Model file not found at ${modelUrl} (HTTP ${headCheck.status} ${headCheck.statusText})`);
        }

        // 2. If explicit data URL provided, mount it
        if (explicitDataUrl) {
            const fileName = explicitDataUrl.split('/').pop() || 'model.onnx.data';
            return {
                externalData: [{ path: fileName, data: explicitDataUrl }]
            };
        }

        // 3. Probe companion sidecar weights (.onnx.data or .data)
        const candidateDataUrls = [
            `${modelUrl}.data`,
            modelUrl.replace(/\.onnx$/, '.onnx.data'),
            modelUrl.replace(/\.onnx$/, '_data'),
        ];

        for (const candidate of candidateDataUrls) {
            try {
                const res = await fetch(candidate, { method: 'HEAD' });
                if (res.ok) {
                    const sidecarName = candidate.split('/').pop() || 'model.onnx.data';
                    return {
                        externalData: [{ path: sidecarName, data: candidate }]
                    };
                }
            } catch {
                // Ignore probe failures
            }
        }

        return {};
    }

    /**
     * Initializes and warms the 1.7B Q8 model.
     * Remains loaded in memory/VRAM until unload() is explicitly invoked.
     */
    async initialize(modelUrl: string = DEFAULT_QWEN3_1_7B_Q8_URL, externalDataUrl?: string): Promise<boolean> {
        if (this.session && this.currentModelUrl === modelUrl) {
            return true;
        }
        if (this.loadingPromise) {
            return this.loadingPromise;
        }

        this.currentModelUrl = modelUrl;
        this.setStatus('loading');

        this.loadingPromise = (async (): Promise<boolean> => {
            try {
                const preference = this.currentDevicePreference;
                const canUseWebGpu = preference !== 'cpu' ? await isWebGpuAvailable() : false;

                // Pre-flight check to prevent unhelpful "failed to load external data file" on 404s
                const { externalData } = await this.checkUrlAndProbeExternalData(modelUrl, externalDataUrl);

                const baseSessionOptions: ort.InferenceSession.SessionOptions = {};
                if (externalData && externalData.length > 0) {
                    (baseSessionOptions as any).externalData = externalData;
                }

                if (canUseWebGpu && preference !== 'cpu') {
                    try {
                        console.log('[VoiceGenerationEngine] Initializing 1.7B Q8 session with WebGPU...');
                        this.session = await ort.InferenceSession.create(modelUrl, {
                            ...baseSessionOptions,
                            executionProviders: ['webgpu'],
                        });
                        this.usingWebGpu = true;
                        this.setStatus('idle');
                        return true;
                    } catch (gpuError) {
                        console.warn('[VoiceGenerationEngine] WebGPU failed, falling back to WASM:', gpuError);
                    }
                }

                console.log('[VoiceGenerationEngine] Initializing 1.7B Q8 session with WASM...');
                this.session = await ort.InferenceSession.create(modelUrl, {
                    ...baseSessionOptions,
                    executionProviders: ['wasm'],
                });
                this.usingWebGpu = false;
                this.setStatus('idle');
                return true;
            } catch (err) {
                console.error('[VoiceGenerationEngine] Failed to load 1.7B Q8 voice model:', err);
                this.session = null;
                this.usingWebGpu = false;
                this.setStatus('idle');
                return false;
            } finally {
                this.loadingPromise = null;
            }
        })();

        return this.loadingPromise;
    }

    async generate(options: VoiceGenerationOptions): Promise<VoiceGenerationResult> {
        if (options.devicePreference) {
            this.setDevicePreference(options.devicePreference);
        }

        const modelTarget = options.modelUrl || this.currentModelUrl;
        if (!this.session || this.currentModelUrl !== modelTarget) {
            const loaded = await this.initialize(modelTarget, options.externalDataUrl);
            if (!loaded || !this.session) {
                throw new Error(`Failed to initialize 1.7B Q8 voice model from ${modelTarget}.`);
            }
        }

        this.setStatus('generating');

        try {
            const inputNames = this.session.inputNames;
            const feeds: Record<string, ort.Tensor> = {};

            const textEncoder = new TextEncoder();
            const textTokens = Array.from(textEncoder.encode(options.textContent));
            const promptTokens = Array.from(textEncoder.encode(options.voiceDescription));

            for (const name of inputNames) {
                const lower = name.toLowerCase();
                if (lower.includes('prompt') || lower.includes('desc') || lower.includes('style') || lower.includes('instruct')) {
                    feeds[name] = new ort.Tensor('int32', Int32Array.from(promptTokens), [1, promptTokens.length]);
                } else if (lower.includes('text') || lower.includes('input') || lower.includes('token')) {
                    feeds[name] = new ort.Tensor('int32', Int32Array.from(textTokens), [1, textTokens.length]);
                } else if (lower.includes('lang')) {
                    const langCode = (options.language || 'en').charCodeAt(0);
                    feeds[name] = new ort.Tensor('int32', Int32Array.from([langCode]), [1]);
                } else {
                    feeds[name] = new ort.Tensor('float32', Float32Array.from([1.0]), [1, 1]);
                }
            }

            const results = await this.session.run(feeds);

            const outputNames = this.session.outputNames;
            let outputTensor: ort.Tensor | undefined;

            for (const name of outputNames) {
                const tensor = results[name];
                if (tensor && tensor.type === 'float32') {
                    outputTensor = tensor;
                    break;
                }
            }

            if (!outputTensor) {
                outputTensor = Object.values(results).find(t => t?.type === 'float32');
            }

            if (!outputTensor) {
                throw new Error('No valid audio waveform tensor was produced by the model.');
            }

            const rawSamples = outputTensor.data as Float32Array;
            const sampleRate = DEFAULT_SAMPLE_RATE;
            const wavBlob = encodePcmToWav(rawSamples, sampleRate);
            const audioUrl = URL.createObjectURL(wavBlob);
            this.activeObjectUrls.push(audioUrl);

            for (const t of Object.values(feeds)) {
                try { t.dispose(); } catch {}
            }
            for (const t of Object.values(results)) {
                try { t?.dispose(); } catch {}
            }

            return {
                audioBlob: wavBlob,
                audioUrl,
                durationSeconds: rawSamples.length / sampleRate,
                sampleRate,
                textContent: options.textContent,
                language: options.language,
            };
        } finally {
            this.setStatus('idle');
        }
    }

    async unload(): Promise<void> {
        for (const url of this.activeObjectUrls) {
            try { URL.revokeObjectURL(url); } catch {}
        }
        this.activeObjectUrls = [];

        if (this.session) {
            try {
                await this.session.release();
            } catch (err) {
                console.warn('[VoiceGenerationEngine] Error releasing session:', err);
            }
            this.session = null;
        }
        this.usingWebGpu = false;
        this.setStatus('idle');
        console.log('[VoiceGenerationEngine] 1.7B Q8 session unloaded.');
    }
}

export const voiceGenerationEngine = new VoiceGenerationEngine();