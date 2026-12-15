// src/frontend_src/services/ScreenPerceptionEngine.ts

import { captureScreenshot } from '../utilities/serverTools';

const SAMPLE_WIDTH = 640;
const SAMPLE_HEIGHT = 360;
const GRID_COLS = 32;
const GRID_ROWS = 18;
const GRID_CELL_COUNT = GRID_COLS * GRID_ROWS; // 576 spatial tiles

const MAX_BUFFERED_FRAMES = 6;
const DEFAULT_FRAME_MAX_AGE_MS = 15_000;
const DEFAULT_INTERVAL_MS = 500;
const MIN_INTERVAL_MS = 200;

// ─── Delta & Shutter Thresholds ───
const CELL_ACTIVE_DIFF_THRESHOLD = 0.045;       // Minimum per-tile luma+chroma shift to count as an active tile
const GLOBAL_NOISE_FLOOR = 0.012;               // Ignores minor compression artifacts / cursor blink
const SCENE_CHANGE_ACTIVE_TILE_RATIO = 0.35;    // >35% of tiles changing simultaneously = window/tab/scene switch
const SCENE_CHANGE_MEAN_DIFF_MIN = 0.055;
const SCENE_CHANGE_COOLDOWN_MS = 8000;

const ACTIVITY_BURST_MIN_DELTA = 0.08;          // Minimum motion delta to mark an active editing/scrolling/gameplay burst
const ACTIVITY_SETTLE_MAX_DELTA = 0.025;        // Quiet threshold after a burst
const ACTIVITY_SETTLE_HOLD_MS = 550;            // Sustained settle duration after screen activity burst
const ACTIVITY_SETTLE_COOLDOWN_MS = 10000;

export type ScreenPerceptionStatus = 'idle' | 'monitoring';

export type ScreenShutterType = 'screen_scene_change' | 'screen_activity_settle';

export interface LiveScreenFrame {
    timestamp: number;
    dataUrl: string;
    base64Data: string;
    mimeType: string;
    width: number;
    height: number;
}

export interface ScreenPerceptionMonitorOptions {
    onScreenDelta?: (accumulatedMotion: number, rawDelta: number, activeTileRatio: number) => void;
    onScreenShutter?: (shutterType: ScreenShutterType, delta: number) => void;
    intervalMs?: number;
}

function resolveInterval(ms?: number): number {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return DEFAULT_INTERVAL_MS;
    return Math.max(MIN_INTERVAL_MS, Math.round(ms));
}

class ScreenPerceptionEngine {
    private status: ScreenPerceptionStatus = 'idle';
    private statusListeners = new Set<(status: ScreenPerceptionStatus) => void>();

    private monitoringActive = false;
    private isPaused = false;
    private monitorEpoch = 0;
    private captureEpoch = 0;
    private tickTimer: ReturnType<typeof setTimeout> | null = null;
    private intervalMs = DEFAULT_INTERVAL_MS;
    private inFlightCapture: Promise<LiveScreenFrame | null> | null = null;

    // Reusable offscreen 640x360 sampling canvas
    private canvas: HTMLCanvasElement | null = null;
    private ctx: CanvasRenderingContext2D | null = null;

    // Frame buffer & delta state
    private frameBuffer: LiveScreenFrame[] = [];
    private previousTileFeatures: Float32Array | null = null; // 3 values per tile: Y, Cr, Cb
    private accumulatedScreenMotion = 0;
    private lastScreenDelta = 0;
    private lastActiveTileRatio = 0;
    private lastTickAt = 0;

    // Shutter state
    private hadUnsettledActivityBurst = false;
    private settleStartTime: number | null = null;
    private lastSceneChangeTriggerAt = 0;
    private lastActivitySettleTriggerAt = 0;

    // Callbacks
    private onScreenDelta: ((accumulatedMotion: number, rawDelta: number, activeTileRatio: number) => void) | null = null;
    private onScreenShutter: ((shutterType: ScreenShutterType, delta: number) => void) | null = null;

    private setStatus(status: ScreenPerceptionStatus): void {
        if (this.status !== status) {
            this.status = status;
            for (const listener of this.statusListeners) {
                try { listener(status); } catch {}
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

    /** Returns current accumulated screen motion energy (0.0 to 5.0) */
    getAccumulatedScreenMotion(): number {
        return this.accumulatedScreenMotion;
    }

    getLastScreenDelta(): number {
        return this.lastScreenDelta;
    }

    getLastActiveTileRatio(): number {
        return this.lastActiveTileRatio;
    }

    setPaused(paused: boolean): void {
        if (this.isPaused === paused) return;
        this.isPaused = paused;
        if (paused) {
            this.resetAccumulatedScreen();
        } else {
            this.lastTickAt = Date.now();
        }
    }

    /** Resets accumulated screen motion and pending shutter timers after a turn completes */
    resetAccumulatedScreen(): void {
        this.accumulatedScreenMotion = 0;
        this.lastScreenDelta = 0;
        this.lastActiveTileRatio = 0;
        this.hadUnsettledActivityBurst = false;
        this.settleStartTime = null;
    }

    /** Clears all buffered screen frames and baselines (e.g. when switching sessions) */
    clearBufferedFrames(): void {
        this.captureEpoch++;
        this.frameBuffer = [];
        this.previousTileFeatures = null;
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
            // Update timestamp in place if the exact encoded bytes are identical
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

    /**
     * Captures a screenshot from `/screenshot`, decodes it to update the frame buffer
     * and (if computeDelta is true) evaluates spatial tile deltas & visual shutters.
     */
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
            } catch {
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

    /**
     * Computes both global mean delta and localized tile delta across a 32x18 grid
     * on the 640x360 downsampled screenshot so both full-screen switches and localized
     * window/HUD/code updates are accurately detected.
     */
    private evaluateScreenFrameDelta(img: HTMLImageElement, now: number): void {
        if (!this.ctx || this.isPaused) return;

        this.ctx.drawImage(img, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
        const imageData = this.ctx.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT).data;

        const cellW = SAMPLE_WIDTH / GRID_COLS;   // 20px
        const cellH = SAMPLE_HEIGHT / GRID_ROWS;  // 20px
        const currentFeatures = new Float32Array(GRID_CELL_COUNT * 3);

        for (let r = 0; r < GRID_ROWS; r++) {
            const yStart = Math.floor(r * cellH);
            const yEnd = Math.floor((r + 1) * cellH);
            for (let c = 0; c < GRID_COLS; c++) {
                const xStart = Math.floor(c * cellW);
                const xEnd = Math.floor((c + 1) * cellW);

                let sumY = 0;
                let sumR = 0;
                let sumB = 0;
                let count = 0;

                // Stride by 2px inside each 20x20 cell (100 samples per tile)
                for (let y = yStart; y < yEnd; y += 2) {
                    const rowOffset = y * SAMPLE_WIDTH * 4;
                    for (let x = xStart; x < xEnd; x += 2) {
                        const idx = rowOffset + x * 4;
                        const red = imageData[idx] / 255;
                        const green = imageData[idx + 1] / 255;
                        const blue = imageData[idx + 2] / 255;
                        const luma = 0.299 * red + 0.587 * green + 0.114 * blue;

                        sumY += luma;
                        sumR += red - luma;
                        sumB += blue - luma;
                        count++;
                    }
                }

                const cellIdx = (r * GRID_COLS + c) * 3;
                if (count > 0) {
                    currentFeatures[cellIdx] = sumY / count;
                    currentFeatures[cellIdx + 1] = sumR / count;
                    currentFeatures[cellIdx + 2] = sumB / count;
                }
            }
        }

        const dtSec = this.lastTickAt > 0
            ? Math.max(0.001, (now - this.lastTickAt) / 1000)
            : (this.intervalMs / 1000);
        this.lastTickAt = now;

        if (!this.previousTileFeatures || this.previousTileFeatures.length !== currentFeatures.length) {
            this.previousTileFeatures = currentFeatures;
            return;
        }

        let totalDiff = 0;
        let activeTileCount = 0;
        let activeTileDiffSum = 0;

        for (let i = 0; i < GRID_CELL_COUNT; i++) {
            const base = i * 3;
            const dY = Math.abs(currentFeatures[base] - this.previousTileFeatures[base]);
            const dCr = Math.abs(currentFeatures[base + 1] - this.previousTileFeatures[base + 1]);
            const dCb = Math.abs(currentFeatures[base + 2] - this.previousTileFeatures[base + 2]);

            // Weight luma primary + chroma secondary so color changes at similar brightness still register
            const tileDiff = dY + 0.35 * (dCr + dCb);
            totalDiff += tileDiff;

            if (tileDiff >= CELL_ACTIVE_DIFF_THRESHOLD) {
                activeTileCount++;
                activeTileDiffSum += tileDiff;
            }
        }

        this.previousTileFeatures = currentFeatures;

        const meanGlobalDiff = totalDiff / GRID_CELL_COUNT;
        const activeTileRatio = activeTileCount / GRID_CELL_COUNT;
        const meanActiveTileDiff = activeTileCount > 0 ? (activeTileDiffSum / activeTileCount) : 0;

        // Combine global shift with localized active-region intensity so a dialog box or code edit registers
        const rawCombinedDiff = Math.max(
            meanGlobalDiff > GLOBAL_NOISE_FLOOR ? (meanGlobalDiff - GLOBAL_NOISE_FLOOR) * 5.0 : 0,
            activeTileRatio >= 0.015 ? meanActiveTileDiff * Math.sqrt(activeTileRatio) * 3.8 : 0,
        );

        const decayFactor = Math.pow(0.80, dtSec);
        if (rawCombinedDiff > 0.015) {
            this.lastScreenDelta = rawCombinedDiff;
            this.lastActiveTileRatio = activeTileRatio;
            this.accumulatedScreenMotion = Math.min(5.0, (this.accumulatedScreenMotion * decayFactor) + rawCombinedDiff);
        } else {
            this.lastScreenDelta = 0;
            this.lastActiveTileRatio = activeTileRatio;
            this.accumulatedScreenMotion *= decayFactor;
            if (this.accumulatedScreenMotion < 0.005) this.accumulatedScreenMotion = 0;
        }

        // ─── 1. Major Screen Scene / Window Switch Shutter ───
        if (
            activeTileRatio >= SCENE_CHANGE_ACTIVE_TILE_RATIO &&
            meanGlobalDiff >= SCENE_CHANGE_MEAN_DIFF_MIN
        ) {
            this.hadUnsettledActivityBurst = false;
            this.settleStartTime = null;
            if (now - this.lastSceneChangeTriggerAt > SCENE_CHANGE_COOLDOWN_MS) {
                this.lastSceneChangeTriggerAt = now;
                this.onScreenShutter?.('screen_scene_change', this.accumulatedScreenMotion);
                return;
            }
        }

        // ─── 2. Screen Activity Burst -> Settle Shutter ───
        if (rawCombinedDiff >= ACTIVITY_BURST_MIN_DELTA) {
            this.hadUnsettledActivityBurst = true;
            this.settleStartTime = null;
        } else if (this.hadUnsettledActivityBurst && rawCombinedDiff <= ACTIVITY_SETTLE_MAX_DELTA) {
            if (this.settleStartTime === null) {
                this.settleStartTime = now;
            } else if (now - this.settleStartTime >= ACTIVITY_SETTLE_HOLD_MS) {
                this.hadUnsettledActivityBurst = false;
                this.settleStartTime = null;
                if (now - this.lastActivitySettleTriggerAt > ACTIVITY_SETTLE_COOLDOWN_MS) {
                    this.lastActivitySettleTriggerAt = now;
                    this.onScreenShutter?.('screen_activity_settle', Math.max(0.5, this.accumulatedScreenMotion));
                    return;
                }
            }
        }

        // ─── 3. Continuous Screen Motion Spike Callback ───
        if (this.lastScreenDelta > 0 && this.accumulatedScreenMotion > 0.12) {
            this.onScreenDelta?.(this.accumulatedScreenMotion, this.lastScreenDelta, activeTileRatio);
        }
    }

    /**
     * Returns up to `maxFrames` buffered screen frames within `maxAgeMs` so the model
     * can compare the prior screen state with the live screen state.
     */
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
        this.resetAccumulatedScreen();
        this.previousTileFeatures = null;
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
        if (this.tickTimer !== null) {
            clearTimeout(this.tickTimer);
            this.tickTimer = null;
        }
        this.onScreenDelta = null;
        this.onScreenShutter = null;
        this.resetAccumulatedScreen();
        this.previousTileFeatures = null;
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
            if (!this.isPaused) {
                await this.captureAndBufferScreenshot(undefined, true);
            }
        } catch (e) {
            console.warn('[ScreenPerceptionEngine] Tick error:', e);
        } finally {
            if (this.monitoringActive && epoch === this.monitorEpoch) {
                const elapsed = performance.now() - tickStart;
                const nextDelay = Math.max(50, this.intervalMs - elapsed);
                this.scheduleNextTick(epoch, nextDelay);
            }
        }
    }
}

export const screenPerceptionEngine = new ScreenPerceptionEngine();
