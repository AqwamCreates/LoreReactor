// src/frontend_src/services/AudioPerceptionEngine.ts

import * as ort from 'onnxruntime-web';
import type { deviceType } from '../types';
import {
    HELDNER_VOICELESS_STOP_SILENCE_MS,
    JEFFERSON_CONVERSATIONAL_LAPSE_MS,
    syncLiveAudioRealismState,
} from '../utilities/characterRealismLogic';

// YAMNet AudioSet 521-class classifier converted to ONNX (Apache-2.0 Licensed)
const YAMNET_MODEL_URL = 'https://huggingface.co/audiomagic/yamnet-onnx/resolve/main/yamnet.onnx';

const SAMPLE_RATE = 16000;
const BUFFER_LENGTH_SAMPLES = 15600; // 0.975s physical input tensor dimension of YAMNet
const SILENCE_RMS_THRESHOLD = 0.012;
const CONFIDENCE_THRESHOLD = 0.35;
const IDLE_UNLOAD_MS = 3 * 60 * 1000;

/** Carandini & Heeger (2012) asymptotic divisive saturation capacity for acoustic excitation */
const AUDIO_SATURATION_CAPACITY = 5.0;

export type AudioPerceptionStatus = 'idle' | 'loading' | 'monitoring';

export const TARGET_ACOUSTIC_CLASSES: Record<string, number[]> = {
    sigh: [23, 33],
    laughter: [13, 14, 15, 16, 17, 18],
    gasp: [39, 40],
    crying: [19, 21, 22],
    cough: [42, 43],
    sneeze: [44],
    snore: [38],
    shout: [6, 9, 11],
};

export interface AudioPerceptionMonitorOptions {
    onAudioEvent: (eventType: string, confidence: number) => void;
    intervalMs?: number;
    devicePreference?: deviceType;
}

function divisivelyNormalize(energy: number, capacity: number): number {
    if (!(energy > 0) || !(capacity > 0)) return 0;
    return (capacity * energy) / (capacity + energy);
}

function resolveAudioIntervalMs(ms?: number): number {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) {
        return JEFFERSON_CONVERSATIONAL_LAPSE_MS;
    }
    return ms > HELDNER_VOICELESS_STOP_SILENCE_MS ? ms : HELDNER_VOICELESS_STOP_SILENCE_MS;
}

async function isWebGpuAvailable(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !('gpu' in navigator)) return false;
    try {
        const adapter = await navigator.gpu.requestAdapter();
        return adapter !== null;
    } catch (error) {
        console.debug('[AudioPerceptionEngine] Using the fallback in isWebGpuAvailable() after an error:', error);
        return false;
    }
}

class AudioPerceptionEngine {
    private session: ort.InferenceSession | null = null;
    private loading: Promise<void> | null = null;
    private loadError: string | null = null;
    private usingWebGpu = false;
    private sessionEpoch = 0;
    private inferEpoch = 0;
    private inferPromise: Promise<boolean> | null = null;

    private currentDevicePreference: deviceType = 'auto';

    private audioContext: AudioContext | null = null;
    private mediaStream: MediaStream | null = null;
    private sourceNode: MediaStreamAudioSourceNode | null = null;
    private processorNode: ScriptProcessorNode | null = null;

    private circularBuffer = new Float32Array(SAMPLE_RATE * 2);
    private writeIndex = 0;
    private totalSamplesReceived = 0;

    private accumulatedAudio = 0;

    private status: AudioPerceptionStatus = 'idle';
    private statusListeners = new Set<(status: AudioPerceptionStatus) => void>();
    private monitoringActive = false;
    private isPaused = false;
    private isTriggerSuppressed = false;
    private perceptualFloorReadyAt = 0;
    private monitorEpoch = 0;
    private tickTimer: ReturnType<typeof setTimeout> | null = null;
    private idleTimer: ReturnType<typeof setTimeout> | null = null;

    private onAudioEvent: ((eventType: string, confidence: number) => void) | null = null;
    private intervalMs = JEFFERSON_CONVERSATIONAL_LAPSE_MS;

    constructor() {
        if (!ort.env.wasm.wasmPaths) {
            ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web/dist/';
        }
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.simd = true;
    }

    private setStatus(status: AudioPerceptionStatus): void {
        if (this.status !== status) {
            this.status = status;
            for (const listener of this.statusListeners) {
                try { listener(status); } catch (error) { console.warn('[AudioPerceptionEngine] Status listener threw:', error); }
            }
        }
    }

    onStatusChange(listener: (status: AudioPerceptionStatus) => void): () => void {
        this.statusListeners.add(listener);
        listener(this.status);
        return () => { this.statusListeners.delete(listener); };
    }

    getStatus(): AudioPerceptionStatus {
        return this.status;
    }

    getAccumulatedAudio(): number {
        return this.accumulatedAudio;
    }

    private isInputBlocked(now = Date.now()): boolean {
        return this.isPaused || this.isTriggerSuppressed || now < this.perceptualFloorReadyAt;
    }

    /**
     * Clears acoustic energy, flushes the circular audio buffer, and invalidates
     * any in-flight YAMNet inference so prior audio cannot bleed across turns or sessions.
     */
    resetAccumulatedAudio(): void {
        this.inferEpoch++;
        this.accumulatedAudio = 0;
        syncLiveAudioRealismState(0);
        this.circularBuffer.fill(0);
        this.writeIndex = 0;
        this.totalSamplesReceived = 0;
    }

    setPaused(paused: boolean): void {
        if (this.isPaused === paused) return;
        this.isPaused = paused;
        this.resetAccumulatedAudio();
    }

    /**
     * Suppresses sample ingestion & YAMNet triggers during AI TTS playback, scene synthesis,
     * or active user speech recording/transcription.
     */
    setTriggerSuppressed(suppressed: boolean): void {
        if (this.isTriggerSuppressed === suppressed) return;
        this.isTriggerSuppressed = suppressed;
        this.resetAccumulatedAudio();
    }

    /**
     * Flushes the acoustic ring buffer and holds off sample ingestion until `Date.now() + holdOffMs`
     * (e.g., Heldner 180ms room-reverb tail after TTS finishes, or video scene duration, or silent reading horizon).
     * Requires a brand-new 0.975s (15,600-sample) post-holdoff window before YAMNet can fire.
     */
    anchorPerceptualFloor(holdOffMs = HELDNER_VOICELESS_STOP_SILENCE_MS): void {
        const now = Date.now();
        const extra = Number.isFinite(holdOffMs) && holdOffMs > 0 ? holdOffMs : 0;
        const targetReadyAt = now + extra;
        if (targetReadyAt > this.perceptualFloorReadyAt || extra === 0) {
            this.perceptualFloorReadyAt = targetReadyAt;
        }
        this.resetAccumulatedAudio();
    }

    setDevicePreference(preference: deviceType): void {
        if (this.currentDevicePreference !== preference) {
            this.currentDevicePreference = preference;

            if (this.session || this.loading) {
                const isGpu = this.usingWebGpu;
                const wantsCpu = preference === 'cpu';
                const wantsGpu = preference === 'gpu';

                if ((wantsCpu && isGpu) || (wantsGpu && !isGpu) || preference === 'auto') {
                    console.log(`[AudioPerceptionEngine] Device preference changed to ${preference}. Unloading to lazy-reload.`);
                    void this.unloadSession();
                }
            }
        }
    }

    private clearIdleTimer(): void {
        if (this.idleTimer !== null) {
            clearTimeout(this.idleTimer);
            this.idleTimer = null;
        }
    }

    private resetIdleTimer(): void {
        this.clearIdleTimer();
        this.idleTimer = setTimeout(() => {
            if (!this.monitoringActive && this.status === 'idle') {
                console.log('[AudioPerceptionEngine] Idle for 3 minutes, unloading.');
                void this.unload();
            }
        }, IDLE_UNLOAD_MS);
    }

    private async createSessionWithFallback(): Promise<{ session: ort.InferenceSession; usingWebGpu: boolean } | null> {
        const devicePreference = this.currentDevicePreference;
        const webGpuAvailable = devicePreference !== 'cpu' ? await isWebGpuAvailable() : false;

        if (webGpuAvailable && devicePreference !== 'cpu') {
            try {
                console.log('[AudioPerceptionEngine] Loading YAMNet ONNX with WebGPU...');
                const session = await ort.InferenceSession.create(YAMNET_MODEL_URL, {
                    executionProviders: ['webgpu'],
                });
                return { session, usingWebGpu: true };
            } catch (e) {
                console.warn('[AudioPerceptionEngine] WebGPU failed, falling back to WASM:', e instanceof Error ? e.message : String(e));
                if (devicePreference === 'gpu') {
                    this.loadError = 'WebGPU forced but failed. Falling back to CPU/WASM.';
                }
            }
        }

        console.log('[AudioPerceptionEngine] Loading YAMNet ONNX with WASM...');
        const session = await ort.InferenceSession.create(YAMNET_MODEL_URL, {
            executionProviders: ['wasm'],
        });
        return { session, usingWebGpu: false };
    }

    async initialize(): Promise<boolean> {
        if (this.session) {
            if (!this.monitoringActive) this.resetIdleTimer();
            return true;
        }
        if (this.loading) {
            await this.loading;
            return this.session !== null;
        }

        const epoch = ++this.sessionEpoch;
        this.loadError = null;

        this.loading = (async () => {
            try {
                const created = await this.createSessionWithFallback();
                if (!created) return;

                if (epoch !== this.sessionEpoch) {
                    try { await created.session.release(); } catch (error) { console.debug('[AudioPerceptionEngine] Failed to release session:', error); }
                    return;
                }

                this.session = created.session;
                this.usingWebGpu = created.usingWebGpu;
                console.log(`[AudioPerceptionEngine] Ready (${this.usingWebGpu ? 'WebGPU' : 'WASM'}).`);
            } catch (e) {
                if (epoch === this.sessionEpoch) {
                    const msg = e instanceof Error ? e.message : String(e);
                    console.error('[AudioPerceptionEngine] Initialization failed:', msg);
                    this.loadError = msg;
                    this.session = null;
                    this.usingWebGpu = false;
                }
            } finally {
                if (epoch === this.sessionEpoch) {
                    this.loading = null;
                }
            }
        })();

        await this.loading;
        return this.session !== null;
    }

    private async setupAudioStream(): Promise<boolean> {
        try {
            if (this.audioContext && this.audioContext.state === 'running' && this.mediaStream) {
                return true;
            }

            this.teardownAudioStream();

            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            this.audioContext = new AudioCtx({ sampleRate: SAMPLE_RATE });

            if (this.audioContext.state === 'suspended') {
                await this.audioContext.resume();
            }

            this.mediaStream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    channelCount: 1,
                    sampleRate: SAMPLE_RATE,
                    echoCancellation: true,
                    noiseSuppression: false,
                    autoGainControl: true,
                },
                video: false,
            });

            this.sourceNode = this.audioContext.createMediaStreamSource(this.mediaStream);
            this.processorNode = this.audioContext.createScriptProcessor(4096, 1, 1);

            this.processorNode.onaudioprocess = (e) => {
                if (this.isInputBlocked()) {
                    if (this.totalSamplesReceived > 0) {
                        this.writeIndex = 0;
                        this.totalSamplesReceived = 0;
                    }
                    return;
                }

                const inputData = e.inputBuffer.getChannelData(0);
                const bufLen = this.circularBuffer.length;

                for (let i = 0; i < inputData.length; i++) {
                    this.circularBuffer[this.writeIndex] = inputData[i];
                    this.writeIndex = (this.writeIndex + 1) % bufLen;
                }
                this.totalSamplesReceived += inputData.length;
            };

            this.sourceNode.connect(this.processorNode);
            this.processorNode.connect(this.audioContext.destination);

            return true;
        } catch (e) {
            console.warn('[AudioPerceptionEngine] Audio stream setup failed:', e);
            this.teardownAudioStream();
            return false;
        }
    }

    private teardownAudioStream(): void {
        if (this.processorNode) {
            this.processorNode.disconnect();
            this.processorNode.onaudioprocess = null;
            this.processorNode = null;
        }
        if (this.sourceNode) {
            this.sourceNode.disconnect();
            this.sourceNode = null;
        }
        if (this.mediaStream) {
            for (const track of this.mediaStream.getTracks()) track.stop();
            this.mediaStream = null;
        }
        if (this.audioContext) {
            try { void this.audioContext.close(); } catch (error) { console.debug('[AudioPerceptionEngine] Failed to close audio context:', error); }
            this.audioContext = null;
        }
        this.writeIndex = 0;
        this.totalSamplesReceived = 0;
    }

    private getLatestSampleWindow(): Float32Array | null {
        if (this.totalSamplesReceived < BUFFER_LENGTH_SAMPLES) return null;

        const window = new Float32Array(BUFFER_LENGTH_SAMPLES);
        const bufLen = this.circularBuffer.length;
        let readIdx = (this.writeIndex - BUFFER_LENGTH_SAMPLES + bufLen) % bufLen;

        for (let i = 0; i < BUFFER_LENGTH_SAMPLES; i++) {
            window[i] = this.circularBuffer[readIdx];
            readIdx = (readIdx + 1) % bufLen;
        }

        return window;
    }

    private computeRms(samples: Float32Array): number {
        let sum = 0;
        for (let i = 0; i < samples.length; i++) {
            sum += samples[i] * samples[i];
        }
        return Math.sqrt(sum / samples.length);
    }

    async detectFromBuffer(): Promise<boolean> {
        if (this.isInputBlocked() || !this.session) return false;
        if (this.inferPromise) return this.inferPromise;

        const samples = this.getLatestSampleWindow();
        if (!samples) return false;

        const rms = this.computeRms(samples);
        if (rms < SILENCE_RMS_THRESHOLD) return false;

        const runEpoch = this.sessionEpoch;
        const myInferEpoch = this.inferEpoch;

        const task = (async (): Promise<boolean> => {
            let inputTensor: ort.Tensor | null = null;
            let results: ort.InferenceSession.OnnxValueMapType | null = null;

            try {
                const inputName = this.session!.inputNames[0] || 'waveform';
                inputTensor = new ort.Tensor('float32', samples, [samples.length]);
                results = await this.session!.run({ [inputName]: inputTensor });

                if (
                    runEpoch !== this.sessionEpoch ||
                    myInferEpoch !== this.inferEpoch ||
                    this.isInputBlocked()
                ) {
                    return false;
                }

                const outputName = this.session!.outputNames[0] || 'output_0';
                const outputTensor = results[outputName];
                if (!outputTensor) return false;

                const scoresData = outputTensor.data as Float32Array;
                const numClasses = 521;
                const numFrames = Math.floor(scoresData.length / numClasses);
                const normDivisor = numFrames > 0 ? numFrames : 1;

                const meanScores = new Float32Array(numClasses);
                for (let f = 0; f < numFrames; f++) {
                    const offset = f * numClasses;
                    for (let c = 0; c < numClasses; c++) {
                        meanScores[c] += scoresData[offset + c];
                    }
                }
                for (let c = 0; c < numClasses; c++) {
                    meanScores[c] /= normDivisor;
                }

                let bestClass: string | null = null;
                let maxConfidence = 0;

                for (const [eventName, classIndices] of Object.entries(TARGET_ACOUSTIC_CLASSES)) {
                    for (const idx of classIndices) {
                        const conf = meanScores[idx];
                        if (conf > CONFIDENCE_THRESHOLD && conf > maxConfidence) {
                            maxConfidence = conf;
                            bestClass = eventName;
                        }
                    }
                }

                if (bestClass && maxConfidence > 0) {
                    this.accumulatedAudio = divisivelyNormalize(
                        (this.accumulatedAudio * 0.80) + (maxConfidence * 2.5),
                        AUDIO_SATURATION_CAPACITY,
                    );
                    syncLiveAudioRealismState(this.accumulatedAudio);
                    console.log(`[AudioPerceptionEngine] Detected acoustic cue: ${bestClass} (${(maxConfidence * 100).toFixed(1)}%)`);
                    this.onAudioEvent?.(bestClass, maxConfidence);
                    return true;
                }

                return false;
            } catch (e) {
                console.warn('[AudioPerceptionEngine] Inference failed:', e);
                if (this.usingWebGpu && runEpoch === this.sessionEpoch) {
                    console.warn('[AudioPerceptionEngine] Falling back to WASM after WebGPU runtime failure.');
                    this.currentDevicePreference = 'cpu';
                    if (results) {
                        for (const tensor of Object.values(results)) {
                            try { tensor?.dispose(); } catch (error) { console.debug('[AudioPerceptionEngine] Failed to dispose tensor:', error); }
                        }
                        results = null;
                    }
                    if (inputTensor) {
                        try { inputTensor.dispose(); } catch (error) { console.debug('[AudioPerceptionEngine] Failed to dispose input tensor:', error); }
                        inputTensor = null;
                    }
                    try { await this.session?.release(); } catch (error) { console.debug('[AudioPerceptionEngine] Failed to release session:', error); }
                    if (runEpoch === this.sessionEpoch) {
                        this.session = null;
                        this.usingWebGpu = false;
                    }
                }
                return false;
            } finally {
                if (results) {
                    for (const tensor of Object.values(results)) {
                        try { tensor?.dispose(); } catch (error) { console.debug('[AudioPerceptionEngine] Failed to dispose tensor:', error); }
                    }
                }
                if (inputTensor) {
                    try { inputTensor.dispose(); } catch (error) { console.debug('[AudioPerceptionEngine] Failed to dispose input tensor:', error); }
                }
            }
        })();

        this.inferPromise = task;
        try {
            return await task;
        } finally {
            if (this.inferPromise === task) {
                this.inferPromise = null;
            }
        }
    }

    async startMonitoring(options: AudioPerceptionMonitorOptions): Promise<boolean> {
        const epoch = ++this.monitorEpoch;
        this.clearIdleTimer();

        if (this.tickTimer !== null) {
            clearTimeout(this.tickTimer);
            this.tickTimer = null;
        }

        this.onAudioEvent = options.onAudioEvent;
        this.intervalMs = resolveAudioIntervalMs(options.intervalMs);
        this.perceptualFloorReadyAt = 0;
        this.resetAccumulatedAudio();

        if (options.devicePreference) {
            this.setDevicePreference(options.devicePreference);
        }

        this.monitoringActive = true;
        this.setStatus('loading');

        const [loaded, streamReady] = await Promise.all([
            this.initialize(),
            this.setupAudioStream(),
        ]);

        if (epoch !== this.monitorEpoch || !this.monitoringActive) {
            return false;
        }

        if (!loaded || !streamReady) {
            this.monitoringActive = false;
            this.setStatus('idle');
            return false;
        }

        this.setStatus('monitoring');
        this.scheduleNextTick(epoch, 0);
        return true;
    }

    updateMonitoringOptions(
        options: Partial<Pick<AudioPerceptionMonitorOptions, 'intervalMs' | 'devicePreference' | 'onAudioEvent'>>
    ): void {
        if (options.onAudioEvent) this.onAudioEvent = options.onAudioEvent;
        if (options.devicePreference !== undefined) this.setDevicePreference(options.devicePreference);
        if (options.intervalMs !== undefined) {
            const next = resolveAudioIntervalMs(options.intervalMs);
            if (next !== this.intervalMs) {
                this.intervalMs = next;
                if (this.monitoringActive && this.tickTimer !== null) {
                    clearTimeout(this.tickTimer);
                    this.tickTimer = null;
                    this.scheduleNextTick(this.monitorEpoch, this.intervalMs);
                }
            }
        }
    }

    stopMonitoring(scheduleIdleUnload = true): void {
        this.monitorEpoch++;
        this.monitoringActive = false;
        this.perceptualFloorReadyAt = 0;

        if (this.tickTimer !== null) {
            clearTimeout(this.tickTimer);
            this.tickTimer = null;
        }

        this.onAudioEvent = null;
        this.resetAccumulatedAudio();
        this.teardownAudioStream();
        this.setStatus('idle');

        if (scheduleIdleUnload && this.session) {
            this.resetIdleTimer();
        }
    }

    private async unloadSession(): Promise<void> {
        this.sessionEpoch++;
        this.inferEpoch++;
        if (this.loading) {
            try { await this.loading; } catch (error) { console.debug('[AudioPerceptionEngine] Session load had failed before unload:', error); }
        }
        if (this.inferPromise) {
            try { await this.inferPromise; } catch (error) { console.debug('[AudioPerceptionEngine] In-flight inference failed during unload:', error); }
        }
        const active = this.session;
        this.session = null;
        this.loading = null;
        this.usingWebGpu = false;
        if (active) {
            try { await active.release(); } catch (error) { console.debug('[AudioPerceptionEngine] Failed to release session:', error); }
        }
    }

    async unload(): Promise<void> {
        this.clearIdleTimer();
        this.stopMonitoring(false);
        await this.unloadSession();
        this.loadError = null;
        this.resetAccumulatedAudio();
        this.setStatus('idle');
        console.log('[AudioPerceptionEngine] Unloaded.');
    }

    private scheduleNextTick(epoch: number, delayMs: number): void {
        if (!this.monitoringActive || epoch !== this.monitorEpoch) return;

        if (this.tickTimer !== null) {
            clearTimeout(this.tickTimer);
            this.tickTimer = null;
        }

        this.tickTimer = setTimeout(() => {
            this.tickTimer = null;
            void this.runTick(epoch);
        }, delayMs);
    }

    private async runTick(epoch: number): Promise<void> {
        if (!this.monitoringActive || epoch !== this.monitorEpoch) return;
        const start = performance.now();

        try {
            if (!this.isInputBlocked()) {
                const detectedThisTick = await this.detectFromBuffer();
                if (!detectedThisTick) {
                    this.accumulatedAudio *= 0.80;
                    syncLiveAudioRealismState(this.accumulatedAudio);
                }
            }
        } catch (e) {
            console.warn('[AudioPerceptionEngine] Tick error:', e);
        } finally {
            if (this.monitoringActive && epoch === this.monitorEpoch) {
                const elapsed = performance.now() - start;
                const nextDelay =
                    this.intervalMs > elapsed + HELDNER_VOICELESS_STOP_SILENCE_MS
                        ? this.intervalMs - elapsed
                        : HELDNER_VOICELESS_STOP_SILENCE_MS;
                this.scheduleNextTick(epoch, nextDelay);
            }
        }
    }

    isReady(): boolean {
        return this.session !== null;
    }

    isMonitoring(): boolean {
        return this.monitoringActive;
    }

    isUsingWebGpu(): boolean {
        return this.usingWebGpu;
    }

    getError(): string | null {
        return this.loadError;
    }
}

export const audioPerceptionEngine = new AudioPerceptionEngine();