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
const STALLED_CLOCK_TIMEOUT_MS = 500;

export class StreamingVoicePlayer {
    private context: AudioContext | null = null;
    private gainNode: GainNode | null = null;
    private nextStartTime = 0;
    private isPlaying = false;

    // Internal queue and processing lock to prevent concurrent Web Audio scheduling
    private playbackQueue: { wavBuffer: ArrayBuffer; sequenceId: number }[] = [];
    private scheduledChunks: ScheduledAudioChunk[] = [];
    private isProcessingQueue = false;

    async init() {
        if (!this.context) {
            this.context = new AudioContext();
        }
        if (this.context.state === 'suspended') {
            await this.context.resume().catch(() => {});
        }
        if (!this.gainNode && this.context) {
            this.gainNode = this.context.createGain();
            this.gainNode.gain.value = 1.0;
            this.gainNode.connect(this.context.destination);
        }
        this.nextStartTime = this.context.currentTime + AUDIO_FRAME_DURATION_SEC;
        this.isPlaying = true;
    }

    enqueue(wavBuffer: ArrayBuffer, sequenceId = 0) {
        if (!this.context || !this.isPlaying || wavBuffer.byteLength === 0) return;
        this.playbackQueue.push({ wavBuffer, sequenceId });
        void this.processQueue();
    }

    private async processQueue() {
        // Lock prevents multiple loops from decoding and scheduling out of order
        if (this.isProcessingQueue) return;
        this.isProcessingQueue = true;

        try {
            while (this.playbackQueue.length > 0 && this.isPlaying && this.context) {
                const { wavBuffer, sequenceId } = this.playbackQueue.shift()!;

                try {
                    const voiceBuffer = await this.context.decodeAudioData(wavBuffer.slice(0));
                    if (!this.isPlaying || !this.context) break;

                    const source = this.context.createBufferSource();
                    source.buffer = voiceBuffer;
                    source.connect(this.gainNode ?? this.context.destination);

                    if (this.nextStartTime < this.context.currentTime) {
                        this.nextStartTime = this.context.currentTime;
                    }

                    const startTime = this.nextStartTime;
                    const duration = voiceBuffer.duration;
                    const endTime = startTime + duration;

                    this.scheduledChunks.push({
                        sequenceId,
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
        } finally {
            this.isProcessingQueue = false;
        }
    }

    /**
     * Smoothly ducks or restores master TTS gain over one audio frame (32ms)
     * using the profile's silenceRmsThreshold / activationRmsThreshold ratio.
     */
    setDucking(ducked: boolean, duckGainRatio = 1.0): void {
        if (!this.context || !this.gainNode || !this.isPlaying) return;
        const now = this.context.currentTime;
        const targetGain = ducked ? Math.max(0, Math.min(1, duckGainRatio)) : 1.0;
        try {
            this.gainNode.gain.cancelScheduledValues(now);
            this.gainNode.gain.setValueAtTime(this.gainNode.gain.value, now);
            this.gainNode.gain.linearRampToValueAtTime(targetGain, now + AUDIO_FRAME_DURATION_SEC);
        } catch {
            this.gainNode.gain.value = targetGain;
        }
    }

    /**
     * Returns the exact currently playing sentence sequenceId, its intra-sentence completion
     * ratio [0.0, 1.0], and the count of fully spoken sentences up to `AudioContext.currentTime`.
     */
    getPlaybackProgress(): VoicePlaybackProgress | null {
        if (!this.context || this.scheduledChunks.length === 0) return null;
        const now = this.context.currentTime;

        let completedCount = 0;
        for (const chunk of this.scheduledChunks) {
            if (now >= chunk.endTime) {
                completedCount++;
                continue;
            }
            if (now >= chunk.startTime && now < chunk.endTime) {
                const progressRatio = chunk.duration > 0
                    ? Math.max(0, Math.min(1, (now - chunk.startTime) / chunk.duration))
                    : 1;
                return {
                    activeSequenceId: chunk.sequenceId,
                    progressRatio,
                    completedSequenceCount: completedCount,
                };
            }
            // Scheduled in the future; we are between chunks or before the first chunk started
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
        try {
            if (!this.context || !this.isPlaying) return;

            // Wait for any in-flight decodeAudioData calls to finish scheduling first
            while (this.isPlaying && this.context && (this.isProcessingQueue || this.playbackQueue.length > 0)) {
                await new Promise(resolve => setTimeout(resolve, 25));
            }

            // Exit immediately if zero audio buffers were scheduled
            if (!this.context || !this.isPlaying || this.scheduledChunks.length === 0) {
                return;
            }

            // Attempt to resume if autoplay policy left AudioContext suspended
            if (this.context.state === 'suspended') {
                try {
                    await this.context.resume();
                } catch {
                    // ignore
                }
                if ((this.context.state as string) !== 'running') {
                    return;
                }
            }

            let lastObservedAudioTime = this.context.currentTime;
            let lastClockAdvanceWallMs = Date.now();

            while (
                this.isPlaying &&
                this.context &&
                (this.isProcessingQueue || this.playbackQueue.length > 0 || this.context.currentTime < this.nextStartTime)
            ) {
                if ((this.context.state as string) !== 'running') break;

                const currentAudioTime = this.context.currentTime;
                const nowWallMs = Date.now();

                if (currentAudioTime > lastObservedAudioTime) {
                    lastObservedAudioTime = currentAudioTime;
                    lastClockAdvanceWallMs = nowWallMs;
                } else if (
                    !this.isProcessingQueue &&
                    this.playbackQueue.length === 0 &&
                    nowWallMs - lastClockAdvanceWallMs > STALLED_CLOCK_TIMEOUT_MS
                ) {
                    console.warn('[StreamingVoicePlayer] AudioContext clock stalled; releasing playback wait.');
                    break;
                }

                const remainingMs = Math.max(40, (this.nextStartTime - currentAudioTime) * 1000);
                await new Promise(resolve => setTimeout(resolve, Math.min(remainingMs, 150)));
            }
        } finally {
            this.stop();
        }
    }

    stop() {
        this.isPlaying = false;
        this.isProcessingQueue = false;
        this.playbackQueue = [];

        if (this.context && this.gainNode) {
            try {
                const now = this.context.currentTime;
                this.gainNode.gain.cancelScheduledValues(now);
                this.gainNode.gain.setValueAtTime(this.gainNode.gain.value, now);
                this.gainNode.gain.linearRampToValueAtTime(0, now + AUDIO_FRAME_DURATION_SEC);
            } catch {
                // ignore
            }
        }

        for (const chunk of this.scheduledChunks) {
            try {
                chunk.source.stop();
                chunk.source.disconnect();
            } catch {
                // ignore already stopped nodes
            }
        }
        this.scheduledChunks = [];

        if (this.gainNode) {
            try {
                this.gainNode.disconnect();
            } catch {
                // ignore
            }
            this.gainNode = null;
        }

        if (this.context) {
            this.context.close().catch(() => {});
            this.context = null;
        }
        this.nextStartTime = 0;
    }
}