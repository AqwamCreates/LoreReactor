// src/frontend_src/services/SpeechToTextModelEngine.ts

import type { deviceType, SpeechToTextModel } from '../types';
import { voiceActivityDetectionEngine } from './VoiceActivityDetectionEngine';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { HELDNER_VOICELESS_STOP_SILENCE_MS } from '../utilities/characterRealismLogic';
import {
    cloudEndpoints,
    openAiCompatibleLocalBackends,
} from '../dictionaries/speechToTextModelInformation';
import { requireCorsBypass } from '../dictionaries/languageModelInformation';
import { localAddress, localURL } from '../../configurations';

const IDLE_UNLOAD_MS = 3 * 60 * 1000;
const PRE_ROLL_DURATION_SECONDS = 1.5;
const MAX_VAD_QUEUE_SAMPLES = 16000 * PRE_ROLL_DURATION_SECONDS;
const VAD_FRAME_DURATION_MS = (512 / 16000) * 1000; // 32ms per 512-sample @ 16kHz frame

// Number of 32ms (512-sample @ 16kHz) frames that must simultaneously exceed
// BOTH activationRmsThreshold AND vadProbabilityThreshold to confirm real speech
// (~128ms of confirmed voice prevents fan spikes and desk bumps from triggering Whisper hallucinations).
const MIN_CONFIRMED_SPEECH_FRAMES = 4;

export type SttStatus = 'idle' | 'loading' | 'listening' | 'recording' | 'transcribing';

export interface BargeInCallbacks {
    onCandidateSpeechChange: (isCandidateActive: boolean) => void;
    onConfirmedSpeechStart: () => boolean;
    onSpeechRecordingStart: () => void;
    onBargeInUtteranceSettled: (sentMessage: boolean) => void;
    onDuckChange: (ducked: boolean, duckGainRatio: number) => void;
    onHazardRoll: (params: {
        frameRms: number;
        activationRmsThreshold: number;
        vadProb: number;
        frameDurationMs: number;
        referenceWindowMs: number;
    }) => boolean;
}

interface TranscriptionOptions {
    chunk_length_s: number;
    stride_length_s: number;
    language?: string;
}

type AutomaticSpeechRecognitionPipeline = ((
    audio: Float32Array | Float32Array[],
    options?: TranscriptionOptions,
) => Promise<{ text: string }>) & {
    dispose?: () => Promise<void> | void;
};

const WORKLET_PROCESSOR_NAME = 'stt-capture-processor';
const WORKLET_PROCESSOR_CODE = `
class SttCaptureProcessor extends AudioWorkletProcessor {
    constructor() {
        super();
        this.bufferSize = 2048;
        this.buffer = new Float32Array(this.bufferSize);
        this.offset = 0;
    }
    process(inputs) {
        const input = inputs[0];
        if (input && input[0] && input[0].length > 0) {
            const channel = input[0];
            let readOffset = 0;
            while (readOffset < channel.length) {
                const space = this.bufferSize - this.offset;
                const toCopy = Math.min(space, channel.length - readOffset);
                this.buffer.set(channel.subarray(readOffset, readOffset + toCopy), this.offset);
                this.offset += toCopy;
                readOffset += toCopy;
                if (this.offset >= this.bufferSize) {
                    const out = this.buffer;
                    this.port.postMessage(out, [out.buffer]);
                    this.buffer = new Float32Array(this.bufferSize);
                    this.offset = 0;
                }
            }
        }
        return true;
    }
}
registerProcessor('${WORKLET_PROCESSOR_NAME}', SttCaptureProcessor);
`;

async function isWebGpuAvailable(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !('gpu' in navigator)) return false;
    try {
        const adapter = await navigator.gpu.requestAdapter();
        return adapter !== null;
    } catch (error) {
        console.debug('[SpeechToTextModelEngine] Using the fallback in isWebGpuAvailable() after an error:', error);
        return false;
    }
}

function yieldToPaint(): Promise<void> {
    return new Promise((resolve) => {
        if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => setTimeout(resolve, 16));
        } else {
            setTimeout(resolve, 16);
        }
    });
}

function sliderToRms(sliderValue: number): number {
    const clamped = Math.max(1, Math.min(100, sliderValue));
    const minDb = -60;
    const maxDb = -10;
    const db = minDb + (clamped / 100) * (maxDb - minDb);
    return 10 ** (db / 20);
}

function resampleLinear(
    buffer: Float32Array,
    fromSampleRate: number,
    toSampleRate = 16000,
): Float32Array {
    if (fromSampleRate === toSampleRate) return buffer;
    const ratio = fromSampleRate / toSampleRate;
    const newLength = Math.max(1, Math.round(buffer.length / ratio));
    const result = new Float32Array(newLength);
    for (let i = 0; i < newLength; i++) {
        const pos = i * ratio;
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const next = idx + 1 < buffer.length ? idx + 1 : idx;
        result[i] = buffer[idx] * (1 - frac) + buffer[next] * frac;
    }
    return result;
}

async function resampleOfflineTo16k(
    audioData: Float32Array,
    sourceRate: number,
): Promise<Float32Array> {
    if (sourceRate === 16000) return audioData;
    try {
        const targetLength = Math.max(1, Math.round((audioData.length * 16000) / sourceRate));
        const offlineCtx = new OfflineAudioContext(1, targetLength, 16000);
        const audioBuffer = offlineCtx.createBuffer(1, audioData.length, sourceRate);
        audioBuffer.getChannelData(0).set(audioData);
        const source = offlineCtx.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(offlineCtx.destination);
        source.start(0);
        const rendered = await offlineCtx.startRendering();
        return rendered.getChannelData(0);
    } catch (error) {
        console.debug('[SpeechToTextModelEngine] Using the fallback in resampleOfflineTo16k() after an error:', error);
        return resampleLinear(audioData, sourceRate, 16000);
    }
}

function getMaxWindowRms(buffer: Float32Array, windowSize = 512): number {
    if (buffer.length === 0) return 0;
    if (buffer.length <= windowSize) {
        let sum = 0;
        for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
        return Math.sqrt(sum / buffer.length);
    }
    let maxRms = 0;
    let i = 0;
    for (; i + windowSize <= buffer.length; i += windowSize) {
        let sum = 0;
        for (let j = i; j < i + windowSize; j++) {
            sum += buffer[j] * buffer[j];
        }
        const rms = Math.sqrt(sum / windowSize);
        if (rms > maxRms) maxRms = rms;
    }
    if (i < buffer.length) {
        let sum = 0;
        const remaining = buffer.length - i;
        for (let j = i; j < buffer.length; j++) {
            sum += buffer[j] * buffer[j];
        }
        const rms = Math.sqrt(sum / remaining);
        if (rms > maxRms) maxRms = rms;
    }
    return maxRms;
}

function encodeWav(samples: Float32Array, sampleRate = 16000): Blob {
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
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeString(36, 'data');
    view.setUint32(40, samples.length * 2, true);

    let offset = 44;
    for (let i = 0; i < samples.length; i++, offset += 2) {
        const s = Math.max(-1, Math.min(1, samples[i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }

    return new Blob([buffer], { type: 'audio/wav' });
}

export type BufferTranscribeOverride = (buffer: Float32Array) => Promise<string | null>;

export interface AutoListenOptions {
    volumeActivationThresholdPercent?: number;
    silenceVolumeActivationThresholdPercent?: number;
    silenceThresholdMs?: number;
    voiceActivityProbabilityThreshold?: number;
    vadDevicePreference?: deviceType;
    transcribeBufferOverride?: BufferTranscribeOverride | null;
}

export interface StartRecordingOptions {
    transcribeBufferOverride?: BufferTranscribeOverride | null;
}

export class SpeechToTextModelEngine {
    private model: SpeechToTextModel | null = null;
    private runtimePort: number | undefined = undefined;
    private runningSpeechToTextModels: Record<string, { isRunning: boolean; port?: number }> = {};

    private pipeline: AutomaticSpeechRecognitionPipeline | null = null;
    private loading: Promise<void> | null = null;
    private loadError: string | null = null;
    private usingWebGpu = false;
    private idleTimer: ReturnType<typeof setTimeout> | null = null;

    private status: SttStatus = 'idle';
    private statusListeners = new Set<(status: SttStatus) => void>();

    private audioContext: AudioContext | null = null;
    private sourceSampleRate = 16000;
    private mediaStream: MediaStream | null = null;
    private sourceNode: MediaStreamAudioSourceNode | null = null;
    private workletNode: AudioWorkletNode | null = null;
    private processorNode: ScriptProcessorNode | null = null;
    private muteGainNode: GainNode | null = null;
    private resumeGestureHandler: (() => void) | null = null;

    // Separate stream lifecycle epoch from utterance capture epoch so session switches
    // discard pending audio without killing an in-progress startAutoListening() call.
    private streamEpoch = 0;
    private utteranceEpoch = 0;
    private activeCaptureSessionId: string | null = null;

    private preRollChunks: Float32Array[] = [];
    private preRollSampleCount = 0;
    private audioChunks: Float32Array[] = [];
    private vadRemainder = new Float32Array(0);

    private isStreamActive = false;
    private isTranscribingNow = false;
    private isPaused = false;
    private onPartialTranscription: ((text: string) => void) | null = null;
    private customTranscribeBuffer: BufferTranscribeOverride | null = null;

    private isAutoListening = false;
    private silenceTimer: ReturnType<typeof setTimeout> | null = null;
    private hasDetectedSpeech = false;
    private isSpeechConfirmed = false;
    private hasAnnouncedSpeechRecording = false;
    private confirmedSpeechFrames = 0;
    private onAutoSend: ((text: string) => void) | null = null;
    private silenceThresholdMs = 1400;
    private activationRmsThreshold = sliderToRms(18);
    private silenceRmsThreshold = sliderToRms(8);
    private lastVadResetTime = 0;

    private useVad = false;
    private vadProbabilityThreshold = 0.5;
    private isVadBusy = false;
    private isVadInitializing = false;

    // ─── Barge-In / Full-Duplex Interruption State ─────────────────────
    private isBargeInMode = false;
    private hasWonBargeInRoll = false;
    private pendingInterruptedTurnSettlement = false;
    private postBargeInTailHoldUntil = 0;
    private isCandidateSuspended = false;
    private isDuckingActive = false;
    private bargeInCallbacks: BargeInCallbacks | null = null;

    public setBargeInCallbacks(callbacks: BargeInCallbacks | null): void {
        this.bargeInCallbacks = callbacks;
    }

    private settlePendingInterruptionIfNeeded(sentMessage: boolean): void {
        if (!this.pendingInterruptedTurnSettlement) return;
        this.pendingInterruptedTurnSettlement = false;
        this.bargeInCallbacks?.onBargeInUtteranceSettled(sentMessage);
    }

    public setBargeInMode(active: boolean): void {
        if (this.isBargeInMode === active) return;
        this.isBargeInMode = active;

        if (!active) {
            if (this.isCandidateSuspended) {
                this.isCandidateSuspended = false;
                this.bargeInCallbacks?.onCandidateSpeechChange(false);
            }
            if (this.isDuckingActive) {
                this.isDuckingActive = false;
                this.bargeInCallbacks?.onDuckChange(false, 1.0);
            }
            if (!this.hasWonBargeInRoll) {
                if (this.hasDetectedSpeech) {
                    this.clearSilenceCountdown();
                    this.hasDetectedSpeech = false;
                    this.isSpeechConfirmed = false;
                    this.hasAnnouncedSpeechRecording = false;
                    this.confirmedSpeechFrames = 0;
                    this.audioChunks = [];
                }
                // Flush pre-roll & VAD remainder and hold off across Heldner (2010) 180ms
                // acoustic cessation tail so speaker reverb from finished TTS never false-triggers STT.
                this.preRollChunks = [];
                this.preRollSampleCount = 0;
                this.vadRemainder = new Float32Array(0);
                this.postBargeInTailHoldUntil = Date.now() + HELDNER_VOICELESS_STOP_SILENCE_MS;
                voiceActivityDetectionEngine.resetState?.();
                this.lastVadResetTime = Date.now();
                if (this.isStreamActive && this.isAutoListening && !this.isTranscribingNow) {
                    this.setStatus('listening');
                }
            }
            this.hasWonBargeInRoll = false;
        } else {
            // Clear any unconfirmed transient noise buffered prior to barge-in arming
            if (this.isAutoListening && this.hasDetectedSpeech && !this.isSpeechConfirmed) {
                this.clearSilenceCountdown();
                this.hasDetectedSpeech = false;
                this.hasAnnouncedSpeechRecording = false;
                this.confirmedSpeechFrames = 0;
                this.audioChunks = [];
            }
            this.hasWonBargeInRoll = false;
            this.isCandidateSuspended = false;
            this.isDuckingActive = false;
        }
    }

    private getDuckGainRatio(): number {
        if (this.activationRmsThreshold <= 0) return 1.0;
        const ratio = this.silenceRmsThreshold / this.activationRmsThreshold;
        return ratio >= 1 ? 1 : ratio <= 0 ? 0 : ratio;
    }

    public disposePipeline(): void {
        if (this.pipeline) {
            try {
                void Promise.resolve(this.pipeline.dispose?.()).catch((error) => console.debug('[SpeechToTextModelEngine] Failed to dispose speech pipeline:', error));
            } catch (error) {
                /* ignore disposal errors */
                console.debug('[SpeechToTextModelEngine] Failed to dispose speech pipeline:', error);
            }
            this.pipeline = null;
        }
        this.loading = null;
        this.loadError = null;
        this.usingWebGpu = false;
    }

    setContext(model: SpeechToTextModel | null, port?: number): void {
        const changed =
            this.model?.id !== model?.id ||
            this.model?.backend !== model?.backend ||
            this.model?.model !== model?.model;

        this.model = model;
        const running = model?.id ? this.runningSpeechToTextModels[model.id] : undefined;
        this.runtimePort =
            port ??
            running?.port ??
            ((model?.parameters as Record<string, unknown> | undefined)?._runtimePort as
                | number
                | undefined);

        if (changed) {
            this.disposePipeline();
        }
    }

    getContext(): SpeechToTextModel | null {
        return this.model;
    }

    getSelectedModelId(): string | null {
        return this.model?.id ?? null;
    }

    setRunningModels(runningModels: Record<string, { isRunning: boolean; port?: number }>): void {
        this.runningSpeechToTextModels = runningModels;
        if (this.model?.id) {
            const running = this.runningSpeechToTextModels[this.model.id];
            this.runtimePort =
                running?.port ??
                ((this.model.parameters as Record<string, unknown> | undefined)?._runtimePort as
                    | number
                    | undefined);
        }
    }

    private applyCorsBypassIfNeeded(
        backendName: string | undefined,
        url: string,
        headers: Record<string, string>,
        body: FormData,
    ): { url: string; headers: Record<string, string>; body: FormData } {
        if (
            !backendName ||
            !requireCorsBypass.has(backendName) ||
            url.startsWith(localURL) ||
            url.startsWith(localAddress)
        ) {
            return { url, headers, body };
        }

        const proxyHeaders: Record<string, string> = {
            'x-proxy-target-url': url,
        };
        if (headers.Authorization) {
            proxyHeaders['x-proxy-authorization'] = headers.Authorization;
        }

        return {
            url: `${localURL}/api/cloud/proxy`,
            headers: proxyHeaders,
            body,
        };
    }

    private setStatus(status: SttStatus): void {
        if (this.status !== status) {
            this.status = status;
            for (const listener of this.statusListeners) {
                try {
                    listener(status);
                } catch (error) {
                    // Ignore subscriber errors
                    console.warn('[SpeechToTextModelEngine] Status listener threw:', error);
                }
            }
        }
    }

    onStatusChange(listener: (status: SttStatus) => void): () => void {
        this.statusListeners.add(listener);
        listener(this.status);
        return () => {
            this.statusListeners.delete(listener);
        };
    }

    getStatus(): SttStatus {
        return this.status;
    }

    private hasTranscriptionTarget(hasOverride = false): boolean {
        return Boolean(this.model || hasOverride || this.customTranscribeBuffer);
    }

    private ensureVadInitialized(): void {
        if (
            !this.useVad ||
            voiceActivityDetectionEngine.isReady() ||
            this.isVadInitializing ||
            voiceActivityDetectionEngine.getError()
        ) {
            return;
        }
        this.isVadInitializing = true;
        voiceActivityDetectionEngine
            .initialize()
            .then((ok) => {
                if (!ok && voiceActivityDetectionEngine.getError()) {
                    this.useVad = false;
                }
            })
            .catch(() => {
                this.useVad = false;
            })
            .finally(() => {
                this.isVadInitializing = false;
            });
    }

    discardPendingUtterance(): void {
        this.utteranceEpoch++;
        this.clearSilenceCountdown();
        this.hasDetectedSpeech = false;
        this.isSpeechConfirmed = false;
        this.hasAnnouncedSpeechRecording = false;
        this.confirmedSpeechFrames = 0;
        this.hasWonBargeInRoll = false;
        this.pendingInterruptedTurnSettlement = false;
        this.postBargeInTailHoldUntil = 0;
        if (this.isCandidateSuspended) {
            this.isCandidateSuspended = false;
            this.bargeInCallbacks?.onCandidateSpeechChange(false);
        }
        if (this.isDuckingActive) {
            this.isDuckingActive = false;
            this.bargeInCallbacks?.onDuckChange(false, 1.0);
        }
        this.activeCaptureSessionId = null;
        this.audioChunks = [];
        this.preRollChunks = [];
        this.preRollSampleCount = 0;
        this.vadRemainder = new Float32Array(0);
        this.isTranscribingNow = false;
        voiceActivityDetectionEngine.resetState?.();
        this.lastVadResetTime = Date.now();
        if (this.isStreamActive && this.isAutoListening) {
            this.setStatus('listening');
        } else if (!this.isStreamActive && this.status !== 'loading') {
            this.setStatus('idle');
        }
    }

    setPaused(paused: boolean): void {
        if (this.isPaused !== paused) {
            this.isPaused = paused;
            if (paused) {
                this.utteranceEpoch++;
                this.clearSilenceCountdown();
                this.hasDetectedSpeech = false;
                this.isSpeechConfirmed = false;
                this.hasAnnouncedSpeechRecording = false;
                this.confirmedSpeechFrames = 0;
                this.hasWonBargeInRoll = false;
                if (this.isCandidateSuspended) {
                    this.isCandidateSuspended = false;
                    this.bargeInCallbacks?.onCandidateSpeechChange(false);
                }
                if (this.isDuckingActive) {
                    this.isDuckingActive = false;
                    this.bargeInCallbacks?.onDuckChange(false, 1.0);
                }
                this.settlePendingInterruptionIfNeeded(false);
                this.activeCaptureSessionId = null;
                this.audioChunks = [];
                this.preRollChunks = [];
                this.preRollSampleCount = 0;
                this.vadRemainder = new Float32Array(0);
                this.isTranscribingNow = false;
                if (this.isStreamActive && this.isAutoListening) {
                    this.setStatus('listening');
                }
            } else {
                this.postBargeInTailHoldUntil = Date.now() + HELDNER_VOICELESS_STOP_SILENCE_MS;
                voiceActivityDetectionEngine.resetState?.();
                this.lastVadResetTime = Date.now();

                if (this.isStreamActive) {
                    if (this.audioContext?.state === 'suspended') {
                        this.audioContext.resume().catch((error) => console.debug('[SpeechToTextModelEngine] Could not resume audio context:', error));
                    }
                    if (
                        this.shouldUseInBrowserTransformers() &&
                        !this.pipeline &&
                        !this.loading
                    ) {
                        this.load().catch((error) => console.warn('[SpeechToTextModelEngine] Failed to reload the speech model after resuming:', error));
                    }
                    this.ensureVadInitialized();
                }
            }
        }
    }

    updateAutoOptions(options: AutoListenOptions): void {
        const actPct = options.volumeActivationThresholdPercent ?? 18;
        const silPct = options.silenceVolumeActivationThresholdPercent ?? 8;
        this.activationRmsThreshold = sliderToRms(actPct);
        const targetSilRms = sliderToRms(silPct);
        this.silenceRmsThreshold = Math.min(targetSilRms, this.activationRmsThreshold * 0.75);
        this.silenceThresholdMs = options.silenceThresholdMs ?? 1400;
        this.vadProbabilityThreshold = options.voiceActivityProbabilityThreshold ?? 0.6;
        if (options.transcribeBufferOverride !== undefined) {
            this.customTranscribeBuffer = options.transcribeBufferOverride;
        }
        if (options.vadDevicePreference) {
            voiceActivityDetectionEngine.setDevicePreference(options.vadDevicePreference);
            if (this.isStreamActive && this.isAutoListening) {
                this.ensureVadInitialized();
            }
        }
    }

    private shouldUseInBrowserTransformers(
        model: SpeechToTextModel | null = this.model,
        port: number | undefined = this.runtimePort,
    ): boolean {
        const backend = model?.backend;
        return backend === 'Transformers' && (!model?.apiKey || model.apiKey === '') && !port;
    }

    private async load(model: SpeechToTextModel | null = this.model): Promise<boolean> {
        if (this.pipeline) {
            if (!this.isStreamActive && !this.isAutoListening) {
                this.resetIdleTimer();
            }
            return true;
        }
        if (this.loading) {
            await this.loading;
            return this.pipeline !== null;
        }

        const modelIdentifier = model?.model;
        if (!modelIdentifier) {
            this.loadError =
                'Model path or HuggingFace repo identifier is required for in-browser Transformers STT.';
            console.error(`[SpeechToTextModelEngine] ${this.loadError}`);
            return false;
        }

        this.loading = (async () => {
            const { pipeline } = await import('@huggingface/transformers');
            const webGpuAvailable = await isWebGpuAvailable();

            if (webGpuAvailable) {
                try {
                    console.log(
                        `[SpeechToTextModelEngine] Loading Whisper (${modelIdentifier}) with WebGPU...`,
                    );
                    this.pipeline = (await pipeline(
                        'automatic-speech-recognition',
                        modelIdentifier,
                        {
                            dtype: 'fp32',
                            device: 'webgpu',
                        },
                    )) as unknown as AutomaticSpeechRecognitionPipeline;
                    this.usingWebGpu = true;
                    console.log('[SpeechToTextModelEngine] Ready (WebGPU).');
                    return;
                } catch (e) {
                    console.warn(
                        '[SpeechToTextModelEngine] WebGPU failed, falling back to CPU:',
                        e instanceof Error ? e.message : String(e),
                    );
                    this.disposePipeline();
                }
            }

            try {
                console.log(
                    `[SpeechToTextModelEngine] Loading Whisper (${modelIdentifier}) with CPU/WASM...`,
                );
                this.pipeline = (await pipeline(
                    'automatic-speech-recognition',
                    modelIdentifier,
                    {
                        dtype: 'fp32',
                        device: 'cpu',
                    },
                )) as unknown as AutomaticSpeechRecognitionPipeline;
                this.usingWebGpu = false;
                console.log('[SpeechToTextModelEngine] Ready (CPU).');
            } catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                console.error('[SpeechToTextModelEngine] Initialization failed:', msg);
                this.disposePipeline();
                this.loadError = msg;
            } finally {
                this.loading = null;
            }
        })();

        await this.loading;
        return this.pipeline !== null;
    }

    private resetIdleTimer(): void {
        if (this.idleTimer) clearTimeout(this.idleTimer);
        this.idleTimer = setTimeout(() => {
            if (!this.isStreamActive && !this.isAutoListening && this.status === 'idle') {
                console.log('[SpeechToTextModelEngine] Idle for 3 minutes, unloading.');
                this.unload();
            }
        }, IDLE_UNLOAD_MS);
    }

    private clearIdleTimer(): void {
        if (this.idleTimer) {
            clearTimeout(this.idleTimer);
            this.idleTimer = null;
        }
    }

    async unload(): Promise<void> {
        this.clearIdleTimer();
        this.cancelRecording();
        if (this.loading) {
            try {
                await this.loading;
            } catch (error) {
                console.debug('[SpeechToTextModelEngine] Speech model load had failed before unload:', error);
            }
        }
        this.disposePipeline();
        await voiceActivityDetectionEngine.unload();
        this.setStatus('idle');
        console.log('[SpeechToTextModelEngine] Unloaded.');
    }

    async unloadIfInactive(): Promise<void> {
        if (this.isStreamActive || this.isAutoListening || this.status !== 'idle') return;
        await this.unload();
    }

    private async transcribeViaHttp(
        audioPayload: Blob | File,
        language?: string,
        activeModel: SpeechToTextModel | null = this.model,
        activePort: number | undefined = this.runtimePort,
    ): Promise<string> {
        if (!activeModel) throw new Error('No SpeechToTextModel configured.');
        const backend = activeModel.backend;

        let url = '';
        if (backend === 'Other') {
            url = activeModel.model || '';
            if (!url) throw new Error("Custom URL is required in 'Model' for 'Other' backend.");
        } else if (cloudEndpoints[backend]) {
            url = cloudEndpoints[backend];
        } else if (openAiCompatibleLocalBackends.has(backend) || activePort) {
            if (!activePort && (backend === 'whisper.cpp' || backend === 'onnx-audio')) {
                throw new Error(
                    `Speech-to-Text model "${activeModel.name}" is not loaded on any port.`,
                );
            }
            const port = activePort || 8000;
            url = `${localAddress}:${port}/v1/audio/transcriptions`;
        }

        if (!url) throw new Error(`Could not resolve transcription URL for backend: ${backend}`);

        const formData = new FormData();
        const fileToUpload =
            audioPayload instanceof File
                ? audioPayload
                : new File([audioPayload], 'audio.wav', { type: 'audio/wav' });

        formData.append('file', fileToUpload);

        if (activeModel.model && backend !== 'Other') {
            formData.append('model', activeModel.model);
        }

        const effectiveLang = language || activeModel.language;
        if (effectiveLang) {
            formData.append('language', effectiveLang);
        }

        const headers: Record<string, string> = {};
        if (activeModel.apiKey) {
            headers.Authorization = `Bearer ${activeModel.apiKey}`;
        }

        const resolvedReq = this.applyCorsBypassIfNeeded(backend, url, headers, formData);

        const response = await fetch(resolvedReq.url, {
            method: 'POST',
            headers: resolvedReq.headers,
            body: resolvedReq.body,
        });

        if (!response.ok) {
            const err = await response.text();
            throw new Error(`STT HTTP ${response.status}: ${err}`);
        }

        const data = await response.json();
        return (data.text || '').trim();
    }

    async transcribeBuffer(buffer: Float32Array): Promise<string | null> {
        const activeModel = this.model;
        const activePort = this.runtimePort;

        if (this.shouldUseInBrowserTransformers(activeModel, activePort)) {
            const loaded = await this.load(activeModel);
            if (!loaded || !this.pipeline) return null;
            if (!this.isStreamActive && !this.isAutoListening) {
                this.resetIdleTimer();
            }
            const result = await this.pipeline(buffer, { chunk_length_s: 30, stride_length_s: 5 });
            return result.text?.trim() ?? '';
        }

        const wavBlob = encodeWav(buffer, 16000);
        return await this.transcribeViaHttp(wavBlob, undefined, activeModel, activePort);
    }

    async transcribeFile(file: File, language?: string): Promise<string | null> {
        const activeModel = this.model;
        const activePort = this.runtimePort;

        if (this.shouldUseInBrowserTransformers(activeModel, activePort)) {
            const loaded = await this.load(activeModel);
            if (!loaded || !this.pipeline) return null;

            const arrayBuffer = await file.arrayBuffer();
            const audioContext = new AudioContext({ sampleRate: 16000 });
            try {
                const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
                let float32Array = audioBuffer.getChannelData(0);

                if (audioBuffer.numberOfChannels > 1) {
                    const ch1 = audioBuffer.getChannelData(1);
                    const mixed = new Float32Array(float32Array.length);
                    for (let i = 0; i < mixed.length; i++) {
                        mixed[i] = (float32Array[i] + ch1[i]) / 2;
                    }
                    float32Array = mixed;
                }

                const options: TranscriptionOptions = { chunk_length_s: 30, stride_length_s: 5 };
                const effectiveLang = language || activeModel?.language;
                if (effectiveLang) options.language = effectiveLang;

                const result = await this.pipeline(float32Array, options);
                return result.text?.trim() ?? '';
            } finally {
                await audioContext.close().catch((error) => console.debug('[SpeechToTextModelEngine] Failed to close audio context:', error));
            }
        }

        return await this.transcribeViaHttp(file, language, activeModel, activePort);
    }

    async startAutoListening(
        onPartial: (text: string) => void,
        onAutoSend: (text: string) => void,
        options?: AutoListenOptions,
    ): Promise<boolean> {
        if (this.status === 'loading' || this.status === 'transcribing') return false;
        if (!this.hasTranscriptionTarget(Boolean(options?.transcribeBufferOverride))) {
            console.warn('[SpeechToTextModelEngine] No Speech-to-Text model configured.');
            return false;
        }

        const myStreamEpoch = ++this.streamEpoch;
        this.utteranceEpoch++;
        this.setStatus('loading');
        await yieldToPaint();
        if (myStreamEpoch !== this.streamEpoch) {
            this.setStatus('idle');
            return false;
        }

        try {
            if (!options?.transcribeBufferOverride && this.shouldUseInBrowserTransformers()) {
                const loaded = await this.load();
                if (!loaded || myStreamEpoch !== this.streamEpoch) {
                    this.setStatus('idle');
                    return false;
                }
            }

            if (this.isStreamActive) {
                this.cleanupAudio();
            }

            this.updateAutoOptions(options ?? {});
            this.customTranscribeBuffer = options?.transcribeBufferOverride ?? null;
            this.useVad = true;
            this.isVadBusy = false;
            this.isVadInitializing = true;

            const vadInit = voiceActivityDetectionEngine
                .initialize()
                .then((ok) => {
                    if (!ok && voiceActivityDetectionEngine.getError()) {
                        this.useVad = false;
                    }
                    return ok;
                })
                .catch(() => {
                    this.useVad = false;
                    return false;
                })
                .finally(() => {
                    this.isVadInitializing = false;
                });

            await Promise.race([
                vadInit,
                new Promise<boolean>((res) => setTimeout(() => res(false), 2500)),
            ]);
            if (myStreamEpoch !== this.streamEpoch) {
                this.setStatus('idle');
                return false;
            }

            this.isAutoListening = true;
            this.hasDetectedSpeech = false;
            this.isSpeechConfirmed = false;
            this.hasAnnouncedSpeechRecording = false;
            this.confirmedSpeechFrames = 0;
            this.hasWonBargeInRoll = false;
            this.pendingInterruptedTurnSettlement = false;
            this.activeCaptureSessionId = null;
            this.onAutoSend = onAutoSend;

            const ok = await this.initAudioStream(onPartial, 'listening', myStreamEpoch);
            if (!ok) {
                this.isAutoListening = false;
                this.customTranscribeBuffer = null;
                this.setStatus('idle');
            }
            return ok;
        } catch (e) {
            console.error('[SpeechToTextModelEngine] Failed to start auto listening:', e);
            this.isAutoListening = false;
            this.customTranscribeBuffer = null;
            this.setStatus('idle');
            return false;
        }
    }

    async startRecording(
        onPartialTranscription: (text: string) => void,
        options?: StartRecordingOptions,
    ): Promise<boolean> {
        if (this.status === 'loading' || this.status === 'transcribing') return false;
        if (this.isStreamActive && !this.isAutoListening) {
            if (options?.transcribeBufferOverride !== undefined) {
                this.customTranscribeBuffer = options.transcribeBufferOverride;
            }
            return true;
        }
        if (!this.hasTranscriptionTarget(Boolean(options?.transcribeBufferOverride))) {
            console.warn('[SpeechToTextModelEngine] No Speech-to-Text model configured.');
            return false;
        }

        const interruptedActiveTurn = this.isBargeInMode;
        this.pendingInterruptedTurnSettlement = interruptedActiveTurn;

        this.bargeInCallbacks?.onSpeechRecordingStart();

        const myStreamEpoch = ++this.streamEpoch;
        this.utteranceEpoch++;
        this.setStatus('loading');
        await yieldToPaint();
        if (myStreamEpoch !== this.streamEpoch) {
            this.settlePendingInterruptionIfNeeded(false);
            this.setStatus('idle');
            return false;
        }

        try {
            if (!options?.transcribeBufferOverride && this.shouldUseInBrowserTransformers()) {
                const loaded = await this.load();
                if (!loaded || myStreamEpoch !== this.streamEpoch) {
                    this.settlePendingInterruptionIfNeeded(false);
                    this.setStatus('idle');
                    return false;
                }
            }

            if (this.isStreamActive) {
                this.cleanupAudio();
            }

            this.isAutoListening = false;
            this.hasDetectedSpeech = true;
            this.isSpeechConfirmed = true;
            this.hasAnnouncedSpeechRecording = true;
            this.confirmedSpeechFrames = MIN_CONFIRMED_SPEECH_FRAMES;
            this.hasWonBargeInRoll = true;
            this.activeCaptureSessionId = useRuntimeStore.getState().interactionData?.id ?? null;
            this.useVad = false;
            this.onAutoSend = null;
            this.customTranscribeBuffer = options?.transcribeBufferOverride ?? null;

            const ok = await this.initAudioStream(
                onPartialTranscription,
                'recording',
                myStreamEpoch,
            );
            if (!ok) {
                this.customTranscribeBuffer = null;
                this.settlePendingInterruptionIfNeeded(false);
                this.setStatus('idle');
            }
            return ok;
        } catch (e) {
            console.error('[SpeechToTextModelEngine] Failed to start recording:', e);
            this.customTranscribeBuffer = null;
            this.settlePendingInterruptionIfNeeded(false);
            this.setStatus('idle');
            return false;
        }
    }

    private pushPreRoll(chunk: Float32Array): void {
        const targetSamples = Math.round(this.sourceSampleRate * PRE_ROLL_DURATION_SECONDS);
        this.preRollChunks.push(chunk);
        this.preRollSampleCount += chunk.length;
        while (
            this.preRollChunks.length > 1 &&
            this.preRollSampleCount - (this.preRollChunks.at(0)?.length ?? 0) >= targetSamples
        ) {
            const removed = this.preRollChunks.shift()!;
            this.preRollSampleCount -= removed.length;
        }
    }

    private appendVadSamples(chunk: Float32Array): void {
        const combined = new Float32Array(this.vadRemainder.length + chunk.length);
        combined.set(this.vadRemainder, 0);
        combined.set(chunk, this.vadRemainder.length);
        if (combined.length > MAX_VAD_QUEUE_SAMPLES) {
            this.vadRemainder = combined.slice(combined.length - MAX_VAD_QUEUE_SAMPLES);
        } else {
            this.vadRemainder = combined;
        }
    }

    private promoteConfirmedAutoRecording(): void {
        if (this.hasAnnouncedSpeechRecording || this.isBargeInMode || this.isPaused) return;
        this.hasAnnouncedSpeechRecording = true;
        this.bargeInCallbacks?.onSpeechRecordingStart();
        this.setStatus('recording');
    }

    private beginSpeechCapture(
        peakRms: number,
        vadProb: number,
        initialConfirmedFrames: number,
    ): void {
        if (this.hasDetectedSpeech || this.isPaused) return;
        this.hasDetectedSpeech = true;
        this.activeCaptureSessionId = useRuntimeStore.getState().interactionData?.id ?? null;
        this.confirmedSpeechFrames = initialConfirmedFrames;
        this.isSpeechConfirmed = this.confirmedSpeechFrames >= MIN_CONFIRMED_SPEECH_FRAMES;
        this.hasAnnouncedSpeechRecording = false;
        this.hasWonBargeInRoll = !this.isBargeInMode;
        this.audioChunks = [...this.preRollChunks];
        this.preRollChunks = [];
        this.preRollSampleCount = 0;
        this.clearSilenceCountdown();

        if (this.isBargeInMode) {
            if (!this.isCandidateSuspended) {
                this.isCandidateSuspended = true;
                this.bargeInCallbacks?.onCandidateSpeechChange(true);
            }
            if (!this.isDuckingActive) {
                this.isDuckingActive = true;
                this.bargeInCallbacks?.onDuckChange(true, this.getDuckGainRatio());
            }
        } else if (this.isSpeechConfirmed) {
            this.promoteConfirmedAutoRecording();
        }

        console.log(
            `[SpeechToTextModelEngine] Voice activated (peakRms=${peakRms.toFixed(5)}, threshold=${this.activationRmsThreshold.toFixed(5)}, vadProb=${vadProb.toFixed(2)}, confirmed=${this.isSpeechConfirmed}, bargeIn=${this.isBargeInMode})`,
        );
    }

    private scheduleSilenceCountdown(): void {
        if (this.hasDetectedSpeech && !this.silenceTimer) {
            this.silenceTimer = setTimeout(() => {
                void this.triggerAutoSend();
            }, this.silenceThresholdMs);
        }
    }

    private clearSilenceCountdown(): void {
        if (this.silenceTimer) {
            clearTimeout(this.silenceTimer);
            this.silenceTimer = null;
        }
    }

    private handleDetectionResult(
        peakRms: number,
        vadProb: number,
        coincidentConfirmedFrames = 0,
        anyCoincidentActiveFrame = false,
        activeFrames: { frameRms: number; prob: number }[] = [],
    ): void {
        if (
            !this.isStreamActive ||
            !this.isAutoListening ||
            this.isTranscribingNow ||
            this.isPaused
        ) {
            return;
        }

        const vadValid = vadProb >= 0;
        const wasConfirmedBefore = this.isSpeechConfirmed;

        if (!this.hasDetectedSpeech) {
            if (vadValid) {
                if (anyCoincidentActiveFrame) {
                    this.beginSpeechCapture(peakRms, vadProb, coincidentConfirmedFrames);
                }
            } else if (!this.useVad && peakRms >= this.activationRmsThreshold) {
                this.beginSpeechCapture(peakRms, 1.0, 1);
            }
            if (!this.hasDetectedSpeech) return;
        } else {
            const currentSessionId = useRuntimeStore.getState().interactionData?.id ?? null;
            if (this.activeCaptureSessionId && currentSessionId !== this.activeCaptureSessionId) {
                this.discardPendingUtterance();
                return;
            }

            if (vadValid) {
                if (coincidentConfirmedFrames > 0) {
                    this.confirmedSpeechFrames += coincidentConfirmedFrames;
                    if (
                        !this.isSpeechConfirmed &&
                        this.confirmedSpeechFrames >= MIN_CONFIRMED_SPEECH_FRAMES
                    ) {
                        this.isSpeechConfirmed = true;
                        console.log(
                            `[SpeechToTextModelEngine] Speech confirmed (${this.confirmedSpeechFrames} coincident frames above volume & VAD thresholds).`,
                        );
                    }
                }
            } else if (!this.useVad && peakRms >= this.activationRmsThreshold) {
                this.confirmedSpeechFrames++;
                if (this.confirmedSpeechFrames >= MIN_CONFIRMED_SPEECH_FRAMES) {
                    this.isSpeechConfirmed = true;
                }
            }
        }

        if (!this.isBargeInMode && this.isSpeechConfirmed && !this.hasAnnouncedSpeechRecording) {
            this.promoteConfirmedAutoRecording();
        }

        if (this.isBargeInMode && this.isSpeechConfirmed && !this.hasWonBargeInRoll) {
            if (!wasConfirmedBefore) {
                const cancelledPreText =
                    this.bargeInCallbacks?.onConfirmedSpeechStart() ?? false;
                if (cancelledPreText) {
                    this.hasWonBargeInRoll = true;
                    this.pendingInterruptedTurnSettlement = true;
                    this.isBargeInMode = false;
                    this.isCandidateSuspended = false;
                    this.isDuckingActive = false;
                    this.hasAnnouncedSpeechRecording = true;
                    this.bargeInCallbacks?.onSpeechRecordingStart();
                    this.setStatus('recording');
                }
            }

            if (this.isBargeInMode && !this.hasWonBargeInRoll) {
                if (!this.isDuckingActive) {
                    this.isDuckingActive = true;
                    this.bargeInCallbacks?.onDuckChange(true, this.getDuckGainRatio());
                }

                const framesToEvaluate =
                    activeFrames.length > 0
                        ? activeFrames
                        : peakRms >= this.activationRmsThreshold
                          ? [{ frameRms: peakRms, prob: vadValid ? vadProb : 1.0 }]
                          : [];

                for (const f of framesToEvaluate) {
                    const interrupted =
                        this.bargeInCallbacks?.onHazardRoll({
                            frameRms: f.frameRms,
                            activationRmsThreshold: this.activationRmsThreshold,
                            vadProb: f.prob,
                            frameDurationMs: VAD_FRAME_DURATION_MS,
                            referenceWindowMs: this.silenceThresholdMs,
                        }) ?? false;

                    if (interrupted) {
                        this.hasWonBargeInRoll = true;
                        this.pendingInterruptedTurnSettlement = true;
                        this.isBargeInMode = false;
                        this.isCandidateSuspended = false;
                        this.isDuckingActive = false;
                        this.hasAnnouncedSpeechRecording = true;
                        this.bargeInCallbacks?.onSpeechRecordingStart();
                        this.setStatus('recording');
                        break;
                    }
                }
            }
        }

        const isCurrentlyVoicing = this.isSpeechConfirmed
            ? vadValid
                ? vadProb >= this.vadProbabilityThreshold && peakRms >= this.silenceRmsThreshold
                : peakRms >= this.silenceRmsThreshold
            : vadValid
              ? anyCoincidentActiveFrame
              : peakRms >= this.activationRmsThreshold;

        if (isCurrentlyVoicing) {
            this.clearSilenceCountdown();
        } else {
            if (this.isBargeInMode) {
                if (this.isCandidateSuspended) {
                    this.isCandidateSuspended = false;
                    this.bargeInCallbacks?.onCandidateSpeechChange(false);
                }
                if (this.isDuckingActive) {
                    this.isDuckingActive = false;
                    this.bargeInCallbacks?.onDuckChange(false, 1.0);
                }
            }
            this.scheduleSilenceCountdown();
        }
    }

    private async processVadQueue(): Promise<void> {
        if (this.isVadBusy) return;
        this.isVadBusy = true;

        try {
            while (
                this.vadRemainder.length >= 512 &&
                this.isStreamActive &&
                this.isAutoListening &&
                !this.isTranscribingNow &&
                !this.isPaused
            ) {
                let maxProb = -1;
                let maxRms = 0;
                let coincidentConfirmedFrames = 0;
                let anyCoincidentActiveFrame = false;
                const activeFrames: { frameRms: number; prob: number }[] = [];

                while (
                    this.vadRemainder.length >= 512 &&
                    this.isStreamActive &&
                    this.isAutoListening &&
                    !this.isTranscribingNow &&
                    !this.isPaused
                ) {
                    const frame = this.vadRemainder.slice(0, 512);
                    this.vadRemainder = this.vadRemainder.slice(512);

                    let sum = 0;
                    for (let i = 0; i < 512; i++) {
                        sum += frame[i] * frame[i];
                    }
                    const frameRms = Math.sqrt(sum / 512);
                    if (frameRms > maxRms) maxRms = frameRms;

                    const prob = await voiceActivityDetectionEngine.processChunk(frame);
                    if (prob > maxProb) maxProb = prob;

                    if (
                        frameRms >= this.activationRmsThreshold &&
                        prob >= this.vadProbabilityThreshold
                    ) {
                        coincidentConfirmedFrames++;
                        anyCoincidentActiveFrame = true;
                        activeFrames.push({ frameRms, prob });
                    }
                }

                this.handleDetectionResult(
                    maxRms,
                    maxProb,
                    coincidentConfirmedFrames,
                    anyCoincidentActiveFrame,
                    activeFrames,
                );
            }
        } catch {
            this.handleDetectionResult(0, -1, 0, false, []);
        } finally {
            this.isVadBusy = false;
        }
    }

    private handleIncomingAudio(nativeChunk: Float32Array): void {
        if (!this.isStreamActive || this.isTranscribingNow) return;

        if (!this.isAutoListening) {
            this.audioChunks.push(nativeChunk);
            return;
        }

        const now = Date.now();
        if (
            this.isPaused ||
            (!this.isBargeInMode && !this.hasDetectedSpeech && now < this.postBargeInTailHoldUntil)
        ) {
            this.preRollChunks = [];
            this.preRollSampleCount = 0;
            this.vadRemainder = new Float32Array(0);
            return;
        }

        if (!this.hasDetectedSpeech) {
            this.pushPreRoll(nativeChunk);
        } else {
            this.audioChunks.push(nativeChunk);
        }

        if (!this.hasDetectedSpeech && this.isAutoListening) {
            if (now - this.lastVadResetTime >= this.silenceThresholdMs) {
                voiceActivityDetectionEngine.resetState?.();
                this.lastVadResetTime = now;
            }
        }

        const vadInput =
            this.sourceSampleRate !== 16000
                ? resampleLinear(nativeChunk, this.sourceSampleRate, 16000)
                : nativeChunk;

        if (this.useVad && !voiceActivityDetectionEngine.isReady()) {
            this.ensureVadInitialized();
        }

        const vadReady = this.useVad && voiceActivityDetectionEngine.isReady();
        if (vadReady) {
            this.appendVadSamples(vadInput);
            if (!this.isVadBusy && this.vadRemainder.length >= 512) {
                void this.processVadQueue();
            }
        } else if (!this.useVad) {
            const peakRms = getMaxWindowRms(vadInput, 512);
            const active = peakRms >= this.activationRmsThreshold;
            this.handleDetectionResult(
                peakRms,
                -1,
                active ? 1 : 0,
                active,
                active ? [{ frameRms: peakRms, prob: 1.0 }] : [],
            );
        }
    }

    private async initAudioStream(
        onPartial: (text: string) => void,
        initialStatus: 'listening' | 'recording',
        expectedStreamEpoch: number,
    ): Promise<boolean> {
        try {
            this.mediaStream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    channelCount: 1,
                    echoCancellation: true,
                    noiseSuppression: false,
                    autoGainControl: false,
                },
            });

            if (expectedStreamEpoch !== this.streamEpoch) {
                this.cleanupAudio();
                return false;
            }

            try {
                this.audioContext = new AudioContext({ sampleRate: 16000 });
            } catch {
                this.audioContext = new AudioContext();
            }

            if (this.audioContext.state === 'suspended') {
                try {
                    await this.audioContext.resume();
                } catch (error) {
                    // Gesture handler fallback
                    console.debug('[SpeechToTextModelEngine] Audio context could not resume yet:', error);
                }

                if (this.audioContext.state === 'suspended') {
                    this.resumeGestureHandler = () => {
                        if (this.audioContext && this.audioContext.state === 'suspended') {
                            this.audioContext.resume().catch((error) => console.debug('[SpeechToTextModelEngine] Audio context could not resume:', error));
                        }
                        if (this.resumeGestureHandler) {
                            window.removeEventListener('pointerdown', this.resumeGestureHandler);
                            window.removeEventListener('keydown', this.resumeGestureHandler);
                            this.resumeGestureHandler = null;
                        }
                    };
                    window.addEventListener('pointerdown', this.resumeGestureHandler, {
                        once: true,
                    });
                    window.addEventListener('keydown', this.resumeGestureHandler, { once: true });
                }
            }

            this.sourceSampleRate = this.audioContext.sampleRate;
            this.sourceNode = this.audioContext.createMediaStreamSource(this.mediaStream);
            this.muteGainNode = this.audioContext.createGain();
            this.muteGainNode.gain.value = 0;

            let usingWorklet = false;
            if (typeof AudioWorkletNode !== 'undefined' && this.audioContext.audioWorklet) {
                let blobUrl: string | null = null;
                try {
                    const blob = new Blob([WORKLET_PROCESSOR_CODE], {
                        type: 'application/javascript',
                    });
                    blobUrl = URL.createObjectURL(blob);
                    await this.audioContext.audioWorklet.addModule(blobUrl);

                    if (expectedStreamEpoch !== this.streamEpoch) {
                        this.cleanupAudio();
                        return false;
                    }

                    this.workletNode = new AudioWorkletNode(
                        this.audioContext,
                        WORKLET_PROCESSOR_NAME,
                    );
                    this.workletNode.port.onmessage = (event) => {
                        const chunk = event.data as Float32Array;
                        if (chunk && chunk.length > 0) {
                            this.handleIncomingAudio(chunk);
                        }
                    };
                    this.sourceNode.connect(this.workletNode);
                    this.workletNode.connect(this.muteGainNode);
                    this.muteGainNode.connect(this.audioContext.destination);
                    usingWorklet = true;
                } catch (workletErr) {
                    console.warn(
                        '[SpeechToTextModelEngine] AudioWorklet unavailable, falling back to ScriptProcessor:',
                        workletErr,
                    );
                    if (this.workletNode) {
                        this.workletNode.port.onmessage = null;
                        this.workletNode.disconnect();
                        this.workletNode = null;
                    }
                } finally {
                    if (blobUrl) URL.revokeObjectURL(blobUrl);
                }
            }

            if (expectedStreamEpoch !== this.streamEpoch) {
                this.cleanupAudio();
                return false;
            }

            if (!usingWorklet) {
                this.processorNode = this.audioContext.createScriptProcessor(2048, 1, 1);
                this.processorNode.onaudioprocess = (event) => {
                    const rawInput = event.inputBuffer.getChannelData(0);
                    this.handleIncomingAudio(new Float32Array(rawInput));
                };
                this.sourceNode.connect(this.processorNode);
                this.processorNode.connect(this.muteGainNode);
                this.muteGainNode.connect(this.audioContext.destination);
            }

            this.isStreamActive = true;
            this.isTranscribingNow = false;
            this.onPartialTranscription = onPartial;
            this.audioChunks = [];
            this.preRollChunks = [];
            this.preRollSampleCount = 0;
            this.vadRemainder = new Float32Array(0);
            this.lastVadResetTime = Date.now();
            this.clearIdleTimer();
            this.setStatus(initialStatus);

            console.log(
                `[SpeechToTextModelEngine] Audio capture active (Thread=${usingWorklet ? 'AudioWorklet' : 'ScriptProcessor'}, ContextState=${this.audioContext.state}, Rate=${this.sourceSampleRate}Hz, AutoVAD=${this.isAutoListening}, VadReady=${voiceActivityDetectionEngine.isReady()}).`,
            );
            return true;
        } catch (e) {
            console.error('[SpeechToTextModelEngine] Failed to start audio capture:', e);
            this.cleanupAudio();
            this.setStatus('idle');
            return false;
        }
    }

    private async triggerAutoSend(): Promise<void> {
        if (
            !this.isAutoListening ||
            !this.hasDetectedSpeech ||
            this.isTranscribingNow ||
            this.isPaused
        ) {
            return;
        }

        this.clearSilenceCountdown();
        const myStreamEpoch = this.streamEpoch;
        const myUtteranceEpoch = this.utteranceEpoch;
        const isCurrentUtterance = () =>
            myStreamEpoch === this.streamEpoch && myUtteranceEpoch === this.utteranceEpoch;

        const originSessionId =
            this.activeCaptureSessionId ?? useRuntimeStore.getState().interactionData?.id ?? null;

        const wasConfirmed = this.isSpeechConfirmed;
        const confirmedFrames = this.confirmedSpeechFrames;
        const wonBargeIn = this.hasWonBargeInRoll;
        const wasBargeIn = this.isBargeInMode;

        this.hasDetectedSpeech = false;
        this.isSpeechConfirmed = false;
        this.hasAnnouncedSpeechRecording = false;
        this.confirmedSpeechFrames = 0;
        this.hasWonBargeInRoll = false;
        this.activeCaptureSessionId = null;

        if (this.isCandidateSuspended) {
            this.isCandidateSuspended = false;
            this.bargeInCallbacks?.onCandidateSpeechChange(false);
        }
        if (this.isDuckingActive) {
            this.isDuckingActive = false;
            this.bargeInCallbacks?.onDuckChange(false, 1.0);
        }

        const captureRate = this.sourceSampleRate;
        const chunksToProcess = this.audioChunks;
        this.audioChunks = [];
        this.preRollChunks = [];
        this.preRollSampleCount = 0;
        this.vadRemainder = new Float32Array(0);
        voiceActivityDetectionEngine.resetState?.();
        this.lastVadResetTime = Date.now();

        if (originSessionId && useRuntimeStore.getState().interactionData?.id !== originSessionId) {
            this.pendingInterruptedTurnSettlement = false;
            if (this.isAutoListening && this.isStreamActive) {
                this.setStatus('listening');
            } else {
                this.setStatus('idle');
            }
            return;
        }

        if (!wasConfirmed || (wasBargeIn && !wonBargeIn)) {
            console.log(
                `[SpeechToTextModelEngine] Audio activation discarded (confirmedFrames=${confirmedFrames}/${MIN_CONFIRMED_SPEECH_FRAMES}, wonBargeIn=${wonBargeIn}).`,
            );
            this.settlePendingInterruptionIfNeeded(false);
            if (this.isAutoListening && this.isStreamActive) {
                this.setStatus('listening');
            } else {
                this.setStatus('idle');
            }
            return;
        }

        this.isTranscribingNow = true;

        const totalSamples = chunksToProcess.reduce((sum, chunk) => sum + chunk.length, 0);
        if (chunksToProcess.length === 0 || totalSamples < captureRate * 0.1) {
            this.isTranscribingNow = false;
            if (this.isAutoListening && this.isStreamActive) {
                this.setStatus('listening');
            }
            this.settlePendingInterruptionIfNeeded(false);
            return;
        }

        let textToSend: string | null = null;
        try {
            const text = await this.transcribeChunks(
                chunksToProcess,
                totalSamples,
                captureRate,
                null,
                isCurrentUtterance,
                this.customTranscribeBuffer,
            );
            const currentSessionId = useRuntimeStore.getState().interactionData?.id ?? null;
            if (
                isCurrentUtterance() &&
                !this.isPaused &&
                (!originSessionId || currentSessionId === originSessionId) &&
                text &&
                text.length > 0
            ) {
                textToSend = text;
            }
        } finally {
            if (isCurrentUtterance()) {
                this.isTranscribingNow = false;
                if (this.isAutoListening && this.isStreamActive) {
                    this.setStatus('listening');
                } else {
                    this.setStatus('idle');
                }
            }
        }

        const willSendMessage = Boolean(
            textToSend && this.onAutoSend && isCurrentUtterance() && !this.isPaused,
        );
        this.settlePendingInterruptionIfNeeded(willSendMessage);

        if (willSendMessage && textToSend && this.onAutoSend) {
            console.log('[SpeechToTextModelEngine] Turn completed. Auto-sending:', textToSend);
            this.onAutoSend(textToSend);
        }
    }

    async stopRecording(
        transcribeBufferOverride?: BufferTranscribeOverride | null,
    ): Promise<string | null> {
        const myStreamEpoch = ++this.streamEpoch;
        const myUtteranceEpoch = ++this.utteranceEpoch;
        const isCurrentUtterance = () =>
            myStreamEpoch === this.streamEpoch && myUtteranceEpoch === this.utteranceEpoch;

        const originSessionId =
            this.activeCaptureSessionId ?? useRuntimeStore.getState().interactionData?.id ?? null;

        if (!this.isStreamActive) {
            this.customTranscribeBuffer = null;
            this.settlePendingInterruptionIfNeeded(false);
            return null;
        }

        const wasAutoListening = this.isAutoListening;

        this.isStreamActive = false;
        this.isAutoListening = false;
        this.hasDetectedSpeech = false;
        this.isSpeechConfirmed = false;
        this.hasAnnouncedSpeechRecording = false;
        this.confirmedSpeechFrames = 0;
        this.hasWonBargeInRoll = false;
        if (this.isCandidateSuspended) {
            this.isCandidateSuspended = false;
            this.bargeInCallbacks?.onCandidateSpeechChange(false);
        }
        if (this.isDuckingActive) {
            this.isDuckingActive = false;
            this.bargeInCallbacks?.onDuckChange(false, 1.0);
        }
        this.activeCaptureSessionId = null;
        this.useVad = false;
        this.isVadBusy = false;
        this.clearSilenceCountdown();
        voiceActivityDetectionEngine.resetState?.();
        this.lastVadResetTime = Date.now();

        const captureRate = this.sourceSampleRate;
        const chunksToProcess = this.audioChunks;
        const partialCallback = this.onPartialTranscription;
        const activeTranscribeOverride =
            transcribeBufferOverride !== undefined
                ? transcribeBufferOverride
                : this.customTranscribeBuffer;

        this.onPartialTranscription = null;
        this.onAutoSend = null;
        this.customTranscribeBuffer = null;
        this.cleanupAudio();

        const totalSamples = chunksToProcess.reduce((sum, chunk) => sum + chunk.length, 0);
        if (chunksToProcess.length === 0 || totalSamples < captureRate * 0.1) {
            this.setStatus('idle');
            this.resetIdleTimer();
            this.settlePendingInterruptionIfNeeded(false);
            return null;
        }

        this.isTranscribingNow = true;

        let finalText: string | null = null;
        try {
            const transcribed = await this.transcribeChunks(
                chunksToProcess,
                totalSamples,
                captureRate,
                partialCallback,
                isCurrentUtterance,
                activeTranscribeOverride,
            );
            if (!isCurrentUtterance()) return null;
            if (
                originSessionId &&
                useRuntimeStore.getState().interactionData?.id !== originSessionId
            ) {
                this.pendingInterruptedTurnSettlement = false;
                return null;
            }
            finalText = transcribed;
            console.log('[SpeechToTextModelEngine] Recording stopped.');
            return finalText;
        } finally {
            if (isCurrentUtterance()) {
                this.isTranscribingNow = false;
                this.setStatus('idle');
                this.resetIdleTimer();
                const isVideoChatAutoSend =
                    useRuntimeStore.getState().viewMode === 'video chat' &&
                    (!wasAutoListening || Boolean(finalText && finalText.length > 0));
                this.settlePendingInterruptionIfNeeded(
                    Boolean(isVideoChatAutoSend && finalText && finalText.length > 0),
                );
            }
        }
    }

    cancelRecording(): void {
        this.streamEpoch++;
        this.utteranceEpoch++;
        this.isStreamActive = false;
        this.isAutoListening = false;
        this.hasDetectedSpeech = false;
        this.isSpeechConfirmed = false;
        this.hasAnnouncedSpeechRecording = false;
        this.confirmedSpeechFrames = 0;
        this.hasWonBargeInRoll = false;
        if (this.isCandidateSuspended) {
            this.isCandidateSuspended = false;
            this.bargeInCallbacks?.onCandidateSpeechChange(false);
        }
        if (this.isDuckingActive) {
            this.isDuckingActive = false;
            this.bargeInCallbacks?.onDuckChange(false, 1.0);
        }
        this.activeCaptureSessionId = null;
        this.isTranscribingNow = false;
        this.useVad = false;
        this.isVadBusy = false;
        this.clearSilenceCountdown();
        voiceActivityDetectionEngine.resetState?.();
        this.lastVadResetTime = Date.now();
        this.cleanupAudio();
        this.onPartialTranscription = null;
        this.onAutoSend = null;
        this.customTranscribeBuffer = null;
        this.setStatus('idle');
        this.resetIdleTimer();
        this.settlePendingInterruptionIfNeeded(false);
    }

    private async transcribeChunks(
        chunks: Float32Array[],
        totalNativeSamples: number,
        captureSampleRate: number,
        onText: ((text: string) => void) | null,
        isCurrentUtterance: () => boolean = () => true,
        transcribeOverride: BufferTranscribeOverride | null = this.customTranscribeBuffer,
    ): Promise<string | null> {
        const combinedNative = new Float32Array(totalNativeSamples);
        let offset = 0;
        for (const chunk of chunks) {
            combinedNative.set(chunk, offset);
            offset += chunk.length;
        }

        const combined16k =
            captureSampleRate !== 16000
                ? await resampleOfflineTo16k(combinedNative, captureSampleRate)
                : combinedNative;

        if (!isCurrentUtterance()) return null;

        if (transcribeOverride) {
            this.setStatus('transcribing');
            await yieldToPaint();
            if (!isCurrentUtterance()) return null;

            try {
                const text = await transcribeOverride(combined16k);
                if (!isCurrentUtterance()) return null;
                if (text && text.length > 0 && onText) {
                    onText(text);
                }
                return text;
            } catch (e) {
                console.warn('[SpeechToTextModelEngine] Override transcription failed:', e);
                return null;
            }
        }

        const activeModel = this.model;
        const activePort = this.runtimePort;
        const isClientTransformers = this.shouldUseInBrowserTransformers(activeModel, activePort);

        if (isClientTransformers) {
            if (!this.pipeline || this.loading) {
                if (!isCurrentUtterance()) return null;
                this.setStatus('loading');
                await yieldToPaint();
                if (!isCurrentUtterance()) return null;
                if (!this.pipeline && !this.loading) {
                    await this.load(activeModel);
                } else if (this.loading) {
                    await this.loading;
                }
                if (!isCurrentUtterance()) return null;
                if (this.isStreamActive) {
                    this.clearIdleTimer();
                }
            }
            if (!this.pipeline) return null;
        }

        if (!isCurrentUtterance()) return null;
        this.setStatus('transcribing');
        await yieldToPaint();
        if (!isCurrentUtterance()) return null;

        try {
            let text = '';
            if (isClientTransformers && this.pipeline) {
                const options: TranscriptionOptions = {
                    chunk_length_s: 30,
                    stride_length_s: 5,
                };
                if (activeModel?.language) options.language = activeModel.language;
                const result = await this.pipeline(combined16k, options);
                text = result.text?.trim() ?? '';
            } else {
                const wavBlob = encodeWav(combined16k, 16000);
                text = await this.transcribeViaHttp(wavBlob, undefined, activeModel, activePort);
            }
            if (!isCurrentUtterance()) return null;

            if (text.length > 0 && onText) {
                onText(text);
            }
            return text || null;
        } catch (e) {
            console.warn('[SpeechToTextModelEngine] Transcription failed:', e);
            return null;
        }
    }

    private cleanupAudio(): void {
        if (this.resumeGestureHandler) {
            window.removeEventListener('pointerdown', this.resumeGestureHandler);
            window.removeEventListener('keydown', this.resumeGestureHandler);
            this.resumeGestureHandler = null;
        }
        if (this.workletNode) {
            this.workletNode.port.onmessage = null;
            this.workletNode.disconnect();
            this.workletNode = null;
        }
        if (this.processorNode) {
            this.processorNode.onaudioprocess = null;
            this.processorNode.disconnect();
            this.processorNode = null;
        }
        if (this.muteGainNode) {
            this.muteGainNode.disconnect();
            this.muteGainNode = null;
        }
        if (this.sourceNode) {
            this.sourceNode.disconnect();
            this.sourceNode = null;
        }
        if (this.mediaStream) {
            for (const track of this.mediaStream.getTracks()) {
                track.stop();
            }
            this.mediaStream = null;
        }
        if (this.audioContext) {
            this.audioContext.close().catch((error) => console.debug('[SpeechToTextModelEngine] Failed to close audio context:', error));
            this.audioContext = null;
        }
        this.audioChunks = [];
        this.preRollChunks = [];
        this.preRollSampleCount = 0;
        this.vadRemainder = new Float32Array(0);
    }

    isReady(): boolean {
        if (this.shouldUseInBrowserTransformers()) {
            return this.pipeline !== null;
        }
        if (this.model) {
            const isCloudOrOther = Boolean(this.model.apiKey) || this.model.backend === 'Other';
            return isCloudOrOther || Boolean(this.runtimePort);
        }
        return false;
    }

    getIsRecording(): boolean {
        return this.status === 'recording';
    }

    getIsTranscribing(): boolean {
        return this.isTranscribingNow || this.status === 'transcribing';
    }

    getIsAutoListening(): boolean {
        return this.isAutoListening;
    }

    isUsingWebGpu(): boolean {
        return this.usingWebGpu;
    }

    getError(): string | null {
        return this.loadError;
    }
}

// ─── Singleton Accessor ──────────────────────────────────────────────

let instance: SpeechToTextModelEngine | null = null;

export function getSpeechToTextModelEngine(): SpeechToTextModelEngine {
    if (!instance) instance = new SpeechToTextModelEngine();
    return instance;
}

export function resetSpeechToTextModelEngine(): void {
    instance?.disposePipeline();
    instance = null;
}
