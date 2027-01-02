// src/frontend_src/services/ScreenPerceptionEngine.ts

import type { ScreenShutterType } from '../types';
import { captureScreenshot } from '../utilities/serverTools';
import {
    HELDNER_VOICELESS_STOP_SILENCE_MS,
    ScreenCorticalGridState,
    syncLiveScreenRealismState,
    type ScreenRealismEvaluation,
} from '../utilities/characterRealismLogic';

const SAMPLE_WIDTH = 640;
const SAMPLE_HEIGHT = 360;
const GRID_COLS = 32;
const GRID_ROWS = 18;
const GRID_CELL_COUNT = GRID_COLS * GRID_ROWS;

const MAX_BUFFERED_FRAMES = 6;
const DEFAULT_FRAME_MAX_AGE_MS = 15_000;
const DEFAULT_INTERVAL_MS = 500;

/** Carandini & Heeger (2012) asymptotic divisive saturation capacity for screen motion energy */
const SCREEN_SATURATION_CAPACITY = 5.0;

const SCENE_CHANGE_COOLDOWN_MS = 8000;
const ACTIVITY_SETTLE_COOLDOWN_MS = 10000;

export type ScreenPerceptionStatus = 'idle' | 'monitoring';

export interface LiveScreenFrame {
    timestamp: number;
    dataUrl: string;
    base64Data: string;
    mimeType: string;
    width: number;
    height: number;
}

export interface ScreenPerceptionMonitorOptions {
    onScreenDelta?: (
        accumulatedMotion: number,
        rawDelta: number,
        activeTileRatio: number,
        isSaccadicPanning?: boolean,
    ) => void;
    onScreenShutter?: (shutterType: ScreenShutterType, delta: number) => void;
    intervalMs?: number;
}

function divisivelyNormalize(energy: number, capacity: number): number {
    if (!(energy > 0) || !(capacity > 0)) return 0;
    return (capacity * energy) / (capacity + energy);
}

function resolveInterval(ms?: number): number {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return DEFAULT_INTERVAL_MS;
    const rounded = Math.round(ms);
    return rounded > HELDNER_VOICELESS_STOP_SILENCE_MS
        ? rounded
        : HELDNER_VOICELESS_STOP_SILENCE_MS;
}

class ScreenPerceptionEngine {
    private status: ScreenPerceptionStatus = 'idle';
    private statusListeners = new Set<(status: ScreenPerceptionStatus) => void>();

    private monitoringActive = false;
    private isPaused = false;
    private isTriggerSuppressed = false;
    private perceptualFloorReadyAt = 0;
    private needsBaselineReanchor = true;

    private monitorEpoch = 0;
    private captureEpoch = 0;
    private tickTimer: ReturnType<typeof setTimeout> | null = null;
    private intervalMs = DEFAULT_INTERVAL_MS;
    private inFlightCapture: Promise<LiveScreenFrame | null> | null = null;

    private canvas: HTMLCanvasElement | null = null;
    private ctx: CanvasRenderingContext2D | null = null;
    private currentLumaScratch = new Float32Array(GRID_CELL_COUNT);
    private prevChromaScratch: Float32Array | null = null;

    private corticalGrid = new ScreenCorticalGridState(GRID_COLS, GRID_ROWS);

    private frameBuffer: LiveScreenFrame[] = [];
    private accumulatedScreenMotion = 0;
    private lastScreenDelta = 0;
    private lastActiveTileRatio = 0;
    private lastIsSaccadicPanning = false;
    private lastPatchExhaustionBoost = 1.0;
    private lastTickAt = 0;

    private lastSceneChangeTriggerAt = 0;
    private lastActivitySettleTriggerAt = 0;

    private onScreenDelta: ((
        accumulatedMotion: number,
        rawDelta: number,
        activeTileRatio: number,
        isSaccadicPanning?: boolean,
    ) => void) | null = null;
    private onScreenShutter: ((shutterType: ScreenShutterType, delta: number) => void) | null = null;

    private setStatus(status: ScreenPerceptionStatus): void {
        if (this.status !== status) {
            this.status = status;
            for (const listener of this.statusListeners) {
                try { listener(status); } catch (error) { console.warn('[ScreenPerceptionEngine] Status listener threw:', error); }
            }
        }
    }

    onStatusChange(listener: (status: ScreenPerceptionStatus) => void): () => void {
        this.statusListeners.add(listener);
        listener(this.status);
        return () => { this.statusListeners.delete(listener); };
    }

    getStatus(): ScreenPerceptionStatus {
        return this.status;
    }

    isMonitoring(): boolean {
        return this.monitoringActive;
    }

    getAccumulatedScreenMotion(): number {
        return this.accumulatedScreenMotion;
    }

    getLastScreenDelta(): number {
        return this.lastScreenDelta;
    }

    getLastActiveTileRatio(): number {
        return this.lastActiveTileRatio;
    }

    getIsSaccadicPanning(): boolean {
        return this.lastIsSaccadicPanning;
    }

    getPatchExhaustionBoost(): number {
        return this.lastPatchExhaustionBoost;
    }

    private isTriggerGateClosed(now: number): boolean {
        return this.isPaused || this.isTriggerSuppressed || now < this.perceptualFloorReadyAt;
    }

    setPaused(paused: boolean): void {
        if (this.isPaused === paused) return;
        this.isPaused = paused;
        this.prevChromaScratch = null;
        this.corticalGrid.reset();
        this.resetAccumulatedScreen();
        this.needsBaselineReanchor = true;
        if (!paused) {
            this.lastTickAt = Date.now();
        }
    }

    setTriggerSuppressed(suppressed: boolean): void {
        if (this.isTriggerSuppressed === suppressed) return;
        this.isTriggerSuppressed = suppressed;
        this.prevChromaScratch = null;
        this.corticalGrid.reset();
        this.resetAccumulatedScreen();
        this.needsBaselineReanchor = true;
        if (!suppressed) {
            this.lastTickAt = Date.now();
        }
    }

    /**
     * Re-anchors cortical tile baselines at `Date.now() + holdOffMs` so the AI's own newly
     * rendered chat message or generated scene media on screen is absorbed into the baseline
     * instead of self-triggering `'screen_scene_change'` or `'screen_activity_settle'`.
     */
    anchorPerceptualFloor(holdOffMs = 0): void {
        const now = Date.now();
        const extra = Number.isFinite(holdOffMs) && holdOffMs > 0 ? holdOffMs : 0;
        const targetReadyAt = now + extra;
        if (targetReadyAt > this.perceptualFloorReadyAt || extra === 0) {
            this.perceptualFloorReadyAt = targetReadyAt;
        }
        this.prevChromaScratch = null;
        this.corticalGrid.reset();
        this.resetAccumulatedScreen();
        this.needsBaselineReanchor = true;
        this.lastTickAt = now;
    }

    resetAccumulatedScreen(): void {
        this.accumulatedScreenMotion = 0;
        this.lastScreenDelta = 0;
        this.lastActiveTileRatio = 0;
        this.lastIsSaccadicPanning = false;
        syncLiveScreenRealismState(0);
    }

    clearBufferedFrames(): void {
        this.captureEpoch++;
        this.frameBuffer = [];
        this.perceptualFloorReadyAt = 0;
        this.prevChromaScratch = null;
        this.corticalGrid.reset();
        this.needsBaselineReanchor = true;
        this.resetAccumulatedScreen();
    }

    private ensureCanvas(): boolean {
        if (typeof document === 'undefined') return false;
        if (!this.canvas) {
            this.canvas = document.createElement('canvas');
            this.canvas.width = SAMPLE_WIDTH;
            this.canvas.height = SAMPLE_HEIGHT;
            this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
        }
        return Boolean(this.ctx);
    }

    private pushFrameToBuffer(frame: LiveScreenFrame): void {
        const last = this.frameBuffer.at(-1);
        if (last && last.base64Data === frame.base64Data) {
            last.timestamp = frame.timestamp;
            return;
        }
        this.frameBuffer.push(frame);
        if (this.frameBuffer.length > MAX_BUFFERED_FRAMES) {
            this.frameBuffer.splice(0, this.frameBuffer.length - MAX_BUFFERED_FRAMES);
        }
    }

    private decodeImageElement(dataUrl: string): Promise<HTMLImageElement | null> {
        if (typeof Image === 'undefined') return Promise.resolve(null);
        return new Promise((resolve) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => resolve(null);
            img.src = dataUrl;
        });
    }

    async captureAndBufferScreenshot(
        signal?: AbortSignal,
        computeDelta = false,
    ): Promise<LiveScreenFrame | null> {
        if (signal?.aborted) return null;
        if (this.inFlightCapture) {
            return this.inFlightCapture;
        }

        const myCaptureEpoch = this.captureEpoch;

        const task = (async (): Promise<LiveScreenFrame | null> => {
            try {
                const res = await captureScreenshot(signal);
                if (
                    !res.success ||
                    !res.base64 ||
                    signal?.aborted ||
                    myCaptureEpoch !== this.captureEpoch
                ) {
                    return null;
                }

                const mimeType = res.contentType || 'image/jpeg';
                const cleanBase64 = res.base64.includes(',') ? res.base64.split(',')[1] : res.base64;
                const dataUrl = `data:${mimeType};base64,${cleanBase64}`;
                const now = Date.now();

                let width = 1920;
                let height = 1080;

                if (computeDelta && this.ensureCanvas() && this.ctx) {
                    const img = await this.decodeImageElement(dataUrl);
                    if (signal?.aborted || myCaptureEpoch !== this.captureEpoch) return null;
                    if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
                        width = img.naturalWidth;
                        height = img.naturalHeight;
                        this.evaluateScreenFrameDelta(img, now);
                    }
                }

                const frame: LiveScreenFrame = {
                    timestamp: now,
                    dataUrl,
                    base64Data: cleanBase64,
                    mimeType,
                    width,
                    height,
                };

                this.pushFrameToBuffer(frame);
                return frame;
            } catch (error) {
                console.debug('[ScreenPerceptionEngine] Using the fallback in captureAndBufferScreenshot() after an error:', error);
                return null;
            }
        })();

        this.inFlightCapture = task;
        try {
            return await task;
        } finally {
            if (this.inFlightCapture === task) {
                this.inFlightCapture = null;
            }
        }
    }

    private evaluateScreenFrameDelta(img: HTMLImageElement, now: number): void {
        if (!this.ctx || this.isPaused) return;

        const triggersBlocked = this.isTriggerGateClosed(now);

        this.ctx.drawImage(img, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
        const imageData = this.ctx.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT).data;

        const cellW = SAMPLE_WIDTH / GRID_COLS;
        const cellH = SAMPLE_HEIGHT / GRID_ROWS;
        const nextChroma = new Float32Array(GRID_CELL_COUNT * 2);

        for (let r = 0; r < GRID_ROWS; r++) {
            const yStart = Math.floor(r * cellH);
            const yEnd = Math.floor((r + 1) * cellH);
            for (let c = 0; c < GRID_COLS; c++) {
                const xStart = Math.floor(c * cellW);
                const xEnd = Math.floor((c + 1) * cellW);

                let sumY = 0;
                let sumCr = 0;
                let sumCb = 0;
                let count = 0;

                for (let y = yStart; y < yEnd; y += 2) {
                    const rowOffset = y * SAMPLE_WIDTH * 4;
                    for (let x = xStart; x < xEnd; x += 2) {
                        const idx = rowOffset + x * 4;
                        const red = imageData[idx] / 255;
                        const green = imageData[idx + 1] / 255;
                        const blue = imageData[idx + 2] / 255;
                        const luma = 0.299 * red + 0.587 * green + 0.114 * blue;

                        sumY += luma;
                        sumCr += red - luma;
                        sumCb += blue - luma;
                        count++;
                    }
                }

                const tileIdx = r * GRID_COLS + c;
                const meanY = count > 0 ? sumY / count : 0;
                const meanCr = count > 0 ? sumCr / count : 0;
                const meanCb = count > 0 ? sumCb / count : 0;

                nextChroma[tileIdx * 2] = meanCr;
                nextChroma[tileIdx * 2 + 1] = meanCb;

                let chromaInjection = 0;
                if (!triggersBlocked && !this.needsBaselineReanchor && this.prevChromaScratch) {
                    const dCr = Math.abs(meanCr - this.prevChromaScratch[tileIdx * 2]);
                    const dCb = Math.abs(meanCb - this.prevChromaScratch[tileIdx * 2 + 1]);
                    chromaInjection = 0.35 * (dCr + dCb);
                }
                const combinedLuma = meanY + chromaInjection;
                this.currentLumaScratch[tileIdx] = combinedLuma > 1.0 ? 1.0 : combinedLuma;
            }
        }

        this.prevChromaScratch = nextChroma;

        if (triggersBlocked || this.needsBaselineReanchor) {
            this.corticalGrid.reset();
            this.corticalGrid.evaluateFrame(this.currentLumaScratch, now);
            this.resetAccumulatedScreen();
            this.lastTickAt = now;
            if (!triggersBlocked) {
                this.needsBaselineReanchor = false;
            }
            return;
        }

        const dtSec =
            this.lastTickAt > 0 && now > this.lastTickAt
                ? (now - this.lastTickAt) / 1000
                : this.intervalMs / 1000;
        this.lastTickAt = now;

        const evaluation: ScreenRealismEvaluation = this.corticalGrid.evaluateFrame(
            this.currentLumaScratch,
            now,
        );

        this.lastActiveTileRatio = evaluation.activeTileRatio;
        this.lastIsSaccadicPanning = evaluation.isSaccadicPanning;
        this.lastPatchExhaustionBoost = evaluation.patchExhaustionBoost;

        const decayFactor = Math.pow(0.80, dtSec);
        if (evaluation.effectiveDelta > 0.015) {
            const scaledDelta = evaluation.effectiveDelta * evaluation.patchExhaustionBoost;
            this.lastScreenDelta = scaledDelta;
            this.accumulatedScreenMotion = divisivelyNormalize(
                (this.accumulatedScreenMotion * decayFactor) + scaledDelta,
                SCREEN_SATURATION_CAPACITY,
            );
        } else {
            this.lastScreenDelta = 0;
            this.accumulatedScreenMotion *= decayFactor;
        }

        syncLiveScreenRealismState(this.accumulatedScreenMotion);

        if (evaluation.shutter === 'screen_scene_change') {
            if (now - this.lastSceneChangeTriggerAt > SCENE_CHANGE_COOLDOWN_MS) {
                this.lastSceneChangeTriggerAt = now;
                this.onScreenShutter?.(
                    'screen_scene_change',
                    this.accumulatedScreenMotion * evaluation.patchExhaustionBoost,
                );
                return;
            }
        }

        if (evaluation.shutter === 'screen_activity_settle') {
            if (now - this.lastActivitySettleTriggerAt > ACTIVITY_SETTLE_COOLDOWN_MS) {
                this.lastActivitySettleTriggerAt = now;
                this.onScreenShutter?.(
                    'screen_activity_settle',
                    this.accumulatedScreenMotion,
                );
                return;
            }
        }

        if (this.lastScreenDelta > 0 && this.accumulatedScreenMotion > 0.12) {
            this.onScreenDelta?.(
                this.accumulatedScreenMotion,
                this.lastScreenDelta,
                evaluation.activeTileRatio,
                evaluation.isSaccadicPanning,
            );
        }
    }

    getTurnFrames(maxFrames = 2, maxAgeMs = DEFAULT_FRAME_MAX_AGE_MS): LiveScreenFrame[] {
        const now = Date.now();
        const valid = this.frameBuffer.filter(f => now - f.timestamp <= maxAgeMs);
        if (valid.length === 0 || maxFrames <= 0) return [];
        if (valid.length <= maxFrames) return valid;

        if (maxFrames === 1) {
            return [valid[valid.length - 1]];
        }

        const selected: LiveScreenFrame[] = [];
        const step = (valid.length - 1) / (maxFrames - 1);
        for (let i = 0; i < maxFrames; i++) {
            const idx = Math.round(i * step);
            const candidate = valid[idx];
            if (selected[selected.length - 1] !== candidate) {
                selected.push(candidate);
            }
        }
        return selected;
    }

    getLatestFrame(maxAgeMs = DEFAULT_FRAME_MAX_AGE_MS): LiveScreenFrame | null {
        const frames = this.getTurnFrames(1, maxAgeMs);
        return frames.length > 0 ? frames[0] : null;
    }

    startMonitoring(options: ScreenPerceptionMonitorOptions): void {
        const epoch = ++this.monitorEpoch;
        if (this.tickTimer !== null) {
            clearTimeout(this.tickTimer);
            this.tickTimer = null;
        }

        this.onScreenDelta = options.onScreenDelta ?? null;
        this.onScreenShutter = options.onScreenShutter ?? null;
        this.intervalMs = resolveInterval(options.intervalMs);
        this.perceptualFloorReadyAt = 0;
        this.needsBaselineReanchor = true;
        this.resetAccumulatedScreen();
        this.prevChromaScratch = null;
        this.corticalGrid.reset();
        this.lastTickAt = 0;

        this.monitoringActive = true;
        this.setStatus('monitoring');
        this.scheduleNextTick(epoch, 0);
    }

    updateMonitoringOptions(options: Partial<ScreenPerceptionMonitorOptions>): void {
        if (options.onScreenDelta !== undefined) this.onScreenDelta = options.onScreenDelta ?? null;
        if (options.onScreenShutter !== undefined) this.onScreenShutter = options.onScreenShutter ?? null;
        if (options.intervalMs !== undefined) {
            const nextInterval = resolveInterval(options.intervalMs);
            if (nextInterval !== this.intervalMs) {
                this.intervalMs = nextInterval;
                if (this.monitoringActive && this.tickTimer !== null) {
                    clearTimeout(this.tickTimer);
                    this.tickTimer = null;
                    this.scheduleNextTick(this.monitorEpoch, this.intervalMs);
                }
            }
        }
    }

    stopMonitoring(): void {
        this.monitorEpoch++;
        this.monitoringActive = false;
        this.perceptualFloorReadyAt = 0;
        if (this.tickTimer !== null) {
            clearTimeout(this.tickTimer);
            this.tickTimer = null;
        }
        this.onScreenDelta = null;
        this.onScreenShutter = null;
        this.prevChromaScratch = null;
        this.corticalGrid.reset();
        this.resetAccumulatedScreen();
        this.setStatus('idle');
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
        const tickStart = performance.now();

        try {
            if (!this.isPaused && !this.isTriggerSuppressed) {
                await this.captureAndBufferScreenshot(undefined, true);
            }
        } catch (e) {
            console.warn('[ScreenPerceptionEngine] Tick error:', e);
        } finally {
            if (this.monitoringActive && epoch === this.monitorEpoch) {
                const elapsed = performance.now() - tickStart;
                const nextDelay =
                    this.intervalMs > elapsed + HELDNER_VOICELESS_STOP_SILENCE_MS
                        ? this.intervalMs - elapsed
                        : HELDNER_VOICELESS_STOP_SILENCE_MS;
                this.scheduleNextTick(epoch, nextDelay);
            }
        }
    }
}

export const screenPerceptionEngine = new ScreenPerceptionEngine();