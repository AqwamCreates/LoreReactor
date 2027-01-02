// src/frontend_src/services/StreamingVoicePlayer.ts

export interface ScheduledAudioChunk {
    sequenceId: number;
    startTime: number;
    endTime: number;
    duration: number;
    source: AudioBufferSourceNode;
}

export interface VoicePlaybackProgress {
    activeSequenceId: number;
    progressRatio: number;
    completedSequenceCount: number;
}

// Single 512-sample @ 16kHz VAD frame duration in seconds (32ms)
const AUDIO_FRAME_DURATION_SEC = 512 / 16000;
// Short 16ms cosine/linear de-click fade when barging in mid-waveform
const STOP_DECLICK_RAMP_SEC = 0.016;
// Tolerates Bluetooth/OS audio route switches without hanging if hardware clock truly stalls
const STALLED_CLOCK_TIMEOUT_MS = 1500;

export class StreamingVoicePlayer {
    private context: AudioContext | null = null;
    private gainNode: GainNode | null = null;
    private nextStartTime = 0;
    private isPlaying = false;
    private playbackEpoch = 0;
    private lastRequestedGain = 1.0;

    // Internal queue and promise lock to prevent concurrent out-of-order Web Audio scheduling
    private playbackQueue: { wavBuffer: ArrayBuffer; sequenceId: number }[] = [];
    private scheduledChunks: ScheduledAudioChunk[] = [];
    private queueDrainPromise: Promise<void> | null = null;
    private chunkEndedListeners = new Set<() => void>();

    private getOutputLatencySec(ctx: AudioContext): number {
        const base = typeof ctx.baseLatency === 'number' && Number.isFinite(ctx.baseLatency)
            ? Math.max(0, ctx.baseLatency)
            : 0;
        const output = typeof ctx.outputLatency === 'number' && Number.isFinite(ctx.outputLatency)
            ? Math.max(0, ctx.outputLatency)
            : 0;
        return base + output;
    }

    private notifyChunkEnded(): void {
        for (const listener of this.chunkEndedListeners) {
            try {
                listener();
            } catch (error) {
                // ignore listener errors
                console.warn('[StreamingVoicePlayer] Chunk-ended listener threw:', error);
            }
        }
    }

    async init(): Promise<void> {
        if (!this.context || (this.context.state as string) === 'closed') {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            this.context = new AudioCtx();
            this.gainNode = null;
        }
        if (this.context.state === 'suspended') {
            await this.context.resume().catch((error) => console.debug('[StreamingVoicePlayer] Audio context could not resume:', error));
        }
        if (!this.gainNode && this.context) {
            this.gainNode = this.context.createGain();
            this.gainNode.gain.value = 1.0;
            this.gainNode.connect(this.context.destination);
        }
        this.lastRequestedGain = 1.0;
        this.nextStartTime = this.context.currentTime + AUDIO_FRAME_DURATION_SEC;
        this.isPlaying = true;
    }

    enqueue(wavBuffer: ArrayBuffer, sequenceId = 0): void {
        if (!this.context || !this.isPlaying || wavBuffer.byteLength === 0) return;
        this.playbackQueue.push({ wavBuffer, sequenceId });
        this.ensureQueueProcessing();
    }

    private ensureQueueProcessing(): void {
        if (this.queueDrainPromise) return;

        const expectedEpoch = this.playbackEpoch;
        const task = (async () => {
            while (
                this.playbackQueue.length > 0 &&
                this.isPlaying &&
                this.context &&
                this.playbackEpoch === expectedEpoch
            ) {
                const item = this.playbackQueue.shift();
                if (!item) break;

                const ctx = this.context;
                try {
                    const voiceBuffer = await ctx.decodeAudioData(item.wavBuffer.slice(0));
                    if (!this.isPlaying || this.context !== ctx || this.playbackEpoch !== expectedEpoch) {
                        break;
                    }

                    const source = ctx.createBufferSource();
                    source.buffer = voiceBuffer;
                    source.connect(this.gainNode ?? ctx.destination);
                    source.onended = () => {
                        this.notifyChunkEnded();
                    };

                    if (this.nextStartTime < ctx.currentTime) {
                        this.nextStartTime = ctx.currentTime;
                    }

                    const startTime = this.nextStartTime;
                    const duration = voiceBuffer.duration;
                    const endTime = startTime + duration;

                    this.scheduledChunks.push({
                        sequenceId: item.sequenceId,
                        startTime,
                        endTime,
                        duration,
                        source,
                    });

                    source.start(startTime);
                    this.nextStartTime = endTime;
                } catch (e) {
                    console.warn('[StreamingVoicePlayer] Decode failed:', e);
                }
            }
        })().finally(() => {
            if (this.queueDrainPromise === task) {
                this.queueDrainPromise = null;
            }
            if (this.playbackQueue.length > 0 && this.isPlaying && this.context && this.playbackEpoch === expectedEpoch) {
                this.ensureQueueProcessing();
            } else {
                this.notifyChunkEnded();
            }
        });

        this.queueDrainPromise = task;
    }

    /**
     * Smoothly ducks or restores master TTS gain over one audio frame (32ms)
     * using the profile's silenceRmsThreshold / activationRmsThreshold ratio.
     */
    setDucking(ducked: boolean, duckGainRatio = 1.0): void {
        if (!this.context || !this.gainNode || !this.isPlaying) return;
        const now = this.context.currentTime;
        const targetGain = ducked ? Math.max(0, Math.min(1, duckGainRatio)) : 1.0;
        const gainParam = this.gainNode.gain as AudioParam & {
            cancelAndHoldAtTime?: (cancelTime: number) => AudioParam;
        };

        try {
            if (typeof gainParam.cancelAndHoldAtTime === 'function') {
                gainParam.cancelAndHoldAtTime(now);
            } else {
                const anchorGain = Number.isFinite(gainParam.value) ? gainParam.value : this.lastRequestedGain;
                gainParam.cancelScheduledValues(now);
                gainParam.setValueAtTime(anchorGain, now);
            }
            gainParam.linearRampToValueAtTime(targetGain, now + AUDIO_FRAME_DURATION_SEC);
        } catch {
            gainParam.value = targetGain;
        }
        this.lastRequestedGain = targetGain;
    }

    /**
     * Returns the exact sentence sequenceId currently exiting the speakers (compensated for
     * hardware output latency), its intra-sentence completion ratio [0.0, 1.0], and the count
     * of fully spoken sentences.
     */
    getPlaybackProgress(): VoicePlaybackProgress | null {
        if (!this.context || this.scheduledChunks.length === 0) return null;

        const audibleNow = Math.max(0, this.context.currentTime - this.getOutputLatencySec(this.context));

        let completedCount = 0;
        for (const chunk of this.scheduledChunks) {
            if (audibleNow >= chunk.endTime) {
                completedCount++;
                continue;
            }
            if (audibleNow >= chunk.startTime && audibleNow < chunk.endTime) {
                const progressRatio = chunk.duration > 0
                    ? Math.max(0, Math.min(1, (audibleNow - chunk.startTime) / chunk.duration))
                    : 1;
                return {
                    activeSequenceId: chunk.sequenceId,
                    progressRatio,
                    completedSequenceCount: completedCount,
                };
            }
            // Scheduled in the future; between chunks or still within initial pre-speaker latency
            return {
                activeSequenceId: chunk.sequenceId,
                progressRatio: 0,
                completedSequenceCount: completedCount,
            };
        }

        const lastChunk = this.scheduledChunks[this.scheduledChunks.length - 1];
        return {
            activeSequenceId: lastChunk.sequenceId,
            progressRatio: 1,
            completedSequenceCount: this.scheduledChunks.length,
        };
    }

    async waitUntilFinished(): Promise<void> {
        const expectedEpoch = this.playbackEpoch;
        try {
            if (!this.context || !this.isPlaying) return;

            // Wait for any in-flight decodeAudioData calls to finish scheduling
            while (
                this.isPlaying &&
                this.context &&
                this.playbackEpoch === expectedEpoch &&
                (this.queueDrainPromise !== null || this.playbackQueue.length > 0)
            ) {
                if (this.queueDrainPromise) {
                    await this.queueDrainPromise.catch((error) => console.debug('[StreamingVoicePlayer] Audio queue failed to drain:', error));
                } else {
                    this.ensureQueueProcessing();
                    if (!this.queueDrainPromise) break;
                }
            }

            if (
                !this.context ||
                !this.isPlaying ||
                this.playbackEpoch !== expectedEpoch ||
                this.scheduledChunks.length === 0
            ) {
                return;
            }

            if (this.context.state === 'suspended') {
                try {
                    await this.context.resume();
                } catch (error) {
                    // ignore
                    console.debug('[StreamingVoicePlayer] Audio context could not resume:', error);
                }
                if (!this.context || (this.context.state as string) !== 'running') {
                    return;
                }
            }

            let lastObservedAudioTime = this.context.currentTime;
            let lastClockAdvanceWallMs = Date.now();

            while (this.isPlaying && this.context && this.playbackEpoch === expectedEpoch) {
                if (this.queueDrainPromise !== null || this.playbackQueue.length > 0) {
                    await (this.queueDrainPromise ?? Promise.resolve()).catch((error) => console.debug('[StreamingVoicePlayer] Audio queue failed to drain:', error));
                    continue;
                }

                if ((this.context.state as string) !== 'running') break;

                const currentAudioTime = this.context.currentTime;
                const audibleEndTime = this.nextStartTime + this.getOutputLatencySec(this.context);

                if (currentAudioTime >= audibleEndTime) {
                    break;
                }

                const nowWallMs = Date.now();
                if (currentAudioTime > lastObservedAudioTime) {
                    lastObservedAudioTime = currentAudioTime;
                    lastClockAdvanceWallMs = nowWallMs;
                } else if (nowWallMs - lastClockAdvanceWallMs > STALLED_CLOCK_TIMEOUT_MS) {
                    console.warn('[StreamingVoicePlayer] AudioContext clock stalled; releasing playback wait.');
                    break;
                }

                const remainingMs = Math.max(12, Math.ceil((audibleEndTime - currentAudioTime) * 1000));
                await new Promise<void>((resolve) => {
                    let settled = false;
                    const finish = () => {
                        if (settled) return;
                        settled = true;
                        clearTimeout(timer);
                        this.chunkEndedListeners.delete(onEnded);
                        resolve();
                    };
                    const onEnded = () => {
                        if (!this.context || this.context.currentTime >= this.nextStartTime) {
                            // Re-evaluate remaining hardware output latency on next loop iteration
                            finish();
                        }
                    };
                    const timer = setTimeout(finish, Math.min(remainingMs, 250));
                    this.chunkEndedListeners.add(onEnded);
                });
            }
        } finally {
            if (this.playbackEpoch === expectedEpoch) {
                this.stop();
            }
        }
    }

    stop(): void {
        this.playbackEpoch++;
        this.isPlaying = false;
        this.playbackQueue = [];
        this.queueDrainPromise = null;
        this.nextStartTime = 0;

        const ctx = this.context;
        const gain = this.gainNode;
        const chunks = this.scheduledChunks;

        this.context = null;
        this.gainNode = null;
        this.scheduledChunks = [];
        this.notifyChunkEnded();

        if (!ctx) return;

        const now = ctx.currentTime;
        const hasActiveChunkMidPlay = chunks.some(c => now >= c.startTime && now < c.endTime);

        const teardownNodes = () => {
            for (const chunk of chunks) {
                try {
                    chunk.source.onended = null;
                    chunk.source.stop();
                    chunk.source.disconnect();
                } catch (error) {
                    // ignore already stopped nodes
                    console.debug('[StreamingVoicePlayer] Audio node was already stopped:', error);
                }
            }
            if (gain) {
                try {
                    gain.disconnect();
                } catch (error) {
                    // ignore
                    console.debug('[StreamingVoicePlayer] Failed to disconnect gain node:', error);
                }
            }
            ctx.close().catch((error) => console.debug('[StreamingVoicePlayer] Failed to close audio context:', error));
        };

        if (hasActiveChunkMidPlay && gain && (ctx.state as string) === 'running') {
            try {
                const gainParam = gain.gain as AudioParam & {
                    cancelAndHoldAtTime?: (cancelTime: number) => AudioParam;
                };
                if (typeof gainParam.cancelAndHoldAtTime === 'function') {
                    gainParam.cancelAndHoldAtTime(now);
                } else {
                    gainParam.cancelScheduledValues(now);
                    gainParam.setValueAtTime(gainParam.value, now);
                }
                gainParam.linearRampToValueAtTime(0, now + STOP_DECLICK_RAMP_SEC);
                setTimeout(teardownNodes, Math.ceil(STOP_DECLICK_RAMP_SEC * 1000) + 4);
                return;
            } catch (error) {
                // Fall back to immediate teardown below
                console.debug('[StreamingVoicePlayer] Gain ramp failed, stopping immediately:', error);
            }
        }

        teardownNodes();
    }
}