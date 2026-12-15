// src/frontend_src/services/VisualPerceptionEngine.ts

import * as ort from 'onnxruntime-web';
import type { deviceType } from '../types';
import {
    WebcamSocialRealismTracker,
    DEFAULT_WEBCAM_REALISM_SNAPSHOT,
    syncLiveVisualRealismState,
    type WebcamRealismSnapshot,
} from '../utilities/characterRealismLogic';

// ─── Permissive Open-Source Models (Zero Copyleft) ───
// 1. UltraFace RFB-640 (MIT)
const FACE_MODEL_URL = 'https://huggingface.co/onnxmodelzoo/version-RFB-640/resolve/main/version-RFB-640.onnx';
// 2. MobileGaze MobileOne-S0 (MIT, 4.8 MB) — yaw/pitch gaze estimation
const GAZE_MODEL_URL = 'https://huggingface.co/yakhyo/uniface-weights/resolve/main/gaze_mobileone_s0.onnx';
// 3. MoveNet SinglePose Lightning (Apache-2.0, 9.4 MB) — 17-keypoint upper-body tracking
const POSE_MODEL_URL = 'https://huggingface.co/Xenova/movenet-singlepose-lightning/resolve/main/onnx/model.onnx';
// 4. MediaPipe Palm Detector (Apache-2.0) — 192x192 full-frame 2016-anchor palm & 7-keypoint detector
const PALM_DETECTOR_MODEL_URL = 'https://huggingface.co/anira-project/mediapipe-gesture-recognizer/resolve/main/onnx/hand_detector.onnx';
// 5. MediaPipe Hand Landmarks Detector (Apache-2.0, 4.1 MB) — 21-keypoint 3D hand & finger tracking
const HAND_LANDMARKS_MODEL_URL = 'https://huggingface.co/anira-project/mediapipe-gesture-recognizer/resolve/main/onnx/hand_landmarks_detector.onnx';

const MODEL_INPUT_WIDTH = 640;
const MODEL_INPUT_HEIGHT = 480;
const GAZE_INPUT_SIZE = 448;
const POSE_INPUT_SIZE = 192;
const PALM_INPUT_SIZE = 192;
const HAND_INPUT_SIZE = 224;
const DEFAULT_INTERVAL_MS = 100;
const DEFAULT_PROBABILITY_THRESHOLD = 0.8; // Internal calibrated baseline
const IDLE_UNLOAD_MS = 3 * 60 * 1000; // 3 minutes
const DEPARTURE_MIN_LUMA_DIFF = 0.018;

// ─── Visual Shutter Thresholds & Cooldowns ───
const DOZING_OFF_SUSTAINED_MS = 1500;       // Eyes closed > 1.5s filters natural blinks
const DOZING_OFF_COOLDOWN_MS = 15000;

const LOOMING_FREEZE_HOLD_MS = 450;         // Object held steady > 450ms
const LOOMING_FREEZE_COOLDOWN_MS = 12000;

const GAZE_AWAY_SUSTAINED_MS = 2500;        // Gaze locked away / down at phone > 2.5s
const GAZE_AWAY_COOLDOWN_MS = 15000;
const GAZE_YAW_THRESHOLD_DEG = 26;          // Looking left/right away from monitor
const GAZE_PITCH_THRESHOLD_DEG = 24;        // Looking down at phone / away
const GAZE_LOOKING_DOWN_PITCH_DEG = -18;    // Focused down on desk / keyboard / phone

const EYE_CONTACT_YAW_DEG = 14;             // Centered horizontally toward camera/screen
const EYE_CONTACT_PITCH_MIN_DEG = -12;      // Allows webcam mounted above screen
const EYE_CONTACT_PITCH_MAX_DEG = 15;
const EYE_CONTACT_HOLD_MS = 650;            // Sustained steady eye contact after shift
const EYE_CONTACT_COOLDOWN_MS = 15000;
const EYE_CONTACT_MIN_SHIFT_DELTA = 0.035;  // Genuine shift of movement (ignores blinks/breathing)
const EYE_CONTACT_SHIFT_WINDOW_MS = 3500;   // Max gap between movement shift and settling into eye contact

const WRIST_STRETCH_HOLD_MS = 350;          // Raised hand / wave / stretch > 350ms
const WRIST_STRETCH_COOLDOWN_MS = 12000;

const PALM_SCORE_THRESHOLD = 0.50;          // Sigmoid score threshold for full-frame palm detection
const HAND_PRESENCE_THRESHOLD = 0.48;       // Presence threshold for 21-point hand landmark tracking
const HAND_GESTURE_HOLD_MS = 300;           // Categorical hand pose held > 300ms
const HAND_GESTURE_COOLDOWN_MS = 10000;
const FINGER_MOVEMENT_MIN_DELTA = 0.14;     // Scale-normalized fingertip articulation delta
const FINGER_MOVEMENT_SUSTAINED_MS = 200;
const FINGER_MOVEMENT_COOLDOWN_MS = 8000;
const HAND_WAVE_MIN_AMPLITUDE = 0.055;

const HEAD_NOD_COOLDOWN_MS = 10000;
const HEAD_NOD_MIN_PITCH_DEG = 12;
const HEAD_NOD_MIN_CY_DELTA = 0.025;

const HEAD_SHAKE_COOLDOWN_MS = 10000;
const HEAD_SHAKE_MIN_YAW_DEG = 18;
const HEAD_SHAKE_MIN_CX_DELTA = 0.035;

const LEAN_IN_AREA_RATIO = 1.35;
const LEAN_IN_MIN_AREA_FRACTION = 0.015;
const LEAN_IN_HOLD_MS = 400;
const LEAN_IN_COOLDOWN_MS = 15000;

const IMAGENET_MEAN_R = 0.485;
const IMAGENET_MEAN_G = 0.456;
const IMAGENET_MEAN_B = 0.406;
const IMAGENET_STD_R = 0.229;
const IMAGENET_STD_G = 0.224;
const IMAGENET_STD_B = 0.225;

const FINGERTIP_JOINT_INDICES = Array.of(4, 8, 12, 16, 20);

export type FaceDetectionStatus = 'idle' | 'loading' | 'monitoring';

export type HandGestureCategory =
    | 'none'
    | 'open_palm'
    | 'closed_fist'
    | 'pointing_up'
    | 'thumbs_up'
    | 'thumbs_down'
    | 'peace_sign'
    | 'ok_sign'
    | 'love_you'
    | 'hand_wave'
    | 'finger_movement';

export type VisualShutterType =
    | 'dozing_off'
    | 'looming_freeze'
    | 'gaze_away'
    | 'eye_contact'
    | 'wrist_stretch'
    | 'head_nod'
    | 'head_shake'
    | 'lean_in'
    | 'open_palm'
    | 'closed_fist'
    | 'pointing_up'
    | 'thumbs_up'
    | 'thumbs_down'
    | 'peace_sign'
    | 'ok_sign'
    | 'love_you'
    | 'hand_wave'
    | 'finger_movement';

export type GazeMode = 'eye_contact' | 'looking_down' | 'looking_away' | 'neutral' | 'unknown';

export interface GazeState {
    mode: GazeMode;
    yawDeg: number;
    pitchDeg: number;
    updatedAt: number;
}

export interface HandGestureState {
    gesture: HandGestureCategory;
    confidence: number;
    fingerMotionDelta: number;
    handedness: 'left' | 'right' | 'unknown';
    updatedAt: number;
}

interface HandRoiRect {
    /** Center X in video pixel coordinates */
    cxPx: number;
    /** Center Y in video pixel coordinates */
    cyPx: number;
    /** Square crop size in video pixel coordinates derived from detected hand points */
    sizePx: number;
}

interface FaceBoxBounds {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
}

interface MotionTrajectorySample {
    timestamp: number;
    cx: number;
    cy: number;
    area: number;
    yawDeg?: number;
    pitchDeg?: number;
}

interface WristTrajectorySample {
    timestamp: number;
    wristX: number;
    isOpenPalm: boolean;
}

interface PoseJointSnapshot {
    noseX: number;
    noseY: number;
    hasNose: boolean;
    torsoX: number;
    torsoY: number;
    hasTorso: boolean;
    lElbowX: number;
    lElbowY: number;
    hasLElbow: boolean;
    rElbowX: number;
    rElbowY: number;
    hasRElbow: boolean;
    lWristX: number;
    lWristY: number;
    hasLWrist: boolean;
    rWristX: number;
    rWristY: number;
    hasRWrist: boolean;
}

export interface FaceDetectionMonitorOptions {
    getVideoElement: () => Promise<HTMLVideoElement | null> | HTMLVideoElement | null;
    onPresenceChange: (isDetected: boolean, probability: number) => void;
    onMotionSpike?: (accumulatedMotion: number) => void;
    onVisualShutter?: (shutterType: VisualShutterType) => void;
    intervalMs?: number;
    devicePreference?: deviceType;
}

/**
 * Generates the exact 2016 SSD anchors for MediaPipe's 192x192 Palm Detector
 * (SsdAnchorsCalculator: 24x24x2 + 12x12x6 = 2016 anchors).
 */
function generatePalmDetectorAnchors(): Float32Array {
    const anchors = new Float32Array(2016 * 2);
    let idx = 0;

    // Layer 0: stride 8 (24x24 grid, 2 anchors per cell = 1152 anchors)
    const grid0 = 24;
    for (let y = 0; y < grid0; y++) {
        const cy = (y + 0.5) / grid0;
        for (let x = 0; x < grid0; x++) {
            const cx = (x + 0.5) / grid0;
            for (let a = 0; a < 2; a++) {
                anchors[idx++] = cx;
                anchors[idx++] = cy;
            }
        }
    }

    // Layers 1..3: stride 16 merged (12x12 grid, 6 anchors per cell = 864 anchors)
    const grid1 = 12;
    for (let y = 0; y < grid1; y++) {
        const cy = (y + 0.5) / grid1;
        for (let x = 0; x < grid1; x++) {
            const cx = (x + 0.5) / grid1;
            for (let a = 0; a < 6; a++) {
                anchors[idx++] = cx;
                anchors[idx++] = cy;
            }
        }
    }

    return anchors;
}

const PALM_SSD_ANCHORS = generatePalmDetectorAnchors();

async function isWebGpuAvailable(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !('gpu' in navigator)) return false;
    try {
        const adapter = await navigator.gpu.requestAdapter();
        return adapter !== null;
    } catch {
        return false;
    }
}

function resolveInterval(ms?: number): number {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return DEFAULT_INTERVAL_MS;
    return Math.round(ms);
}

class VisualPerceptionEngine {
    private session: ort.InferenceSession | null = null;
    private gazeSession: ort.InferenceSession | null = null;
    private poseSession: ort.InferenceSession | null = null;
    private palmSession: ort.InferenceSession | null = null;
    private handSession: ort.InferenceSession | null = null;
    private loading: Promise<void> | null = null;
    private loadError: string | null = null;
    private usingWebGpu = false;
    private gazeUsingWebGpu = false;
    private poseUsingWebGpu = false;
    private palmUsingWebGpu = false;
    private handUsingWebGpu = false;
    private sessionEpoch = 0;
    private inferPromise: Promise<number> | null = null;
    private currentDevicePreference: deviceType = 'auto';

    // Reusable preprocessing buffers to avoid per-tick GC allocations
    private canvas: HTMLCanvasElement | null = null;
    private ctx: CanvasRenderingContext2D | null = null;
    private inputBuffer: Float32Array | null = null;

    private gazeCanvas: HTMLCanvasElement | null = null;
    private gazeCtx: CanvasRenderingContext2D | null = null;
    private gazeBuffer: Float32Array | null = null;

    private poseCanvas: HTMLCanvasElement | null = null;
    private poseCtx: CanvasRenderingContext2D | null = null;

    private palmCanvas: HTMLCanvasElement | null = null;
    private palmCtx: CanvasRenderingContext2D | null = null;
    private palmBuffer: Float32Array | null = null;

    private handCanvas: HTMLCanvasElement | null = null;
    private handCtx: CanvasRenderingContext2D | null = null;
    private handBuffer: Float32Array | null = null;

    // Unified Character Realism Tracker (100% acyclic, direct instantiation)
    private socialRealism = new WebcamSocialRealismTracker();
    private latestSocialSnapshot: WebcamRealismSnapshot = { ...DEFAULT_WEBCAM_REALISM_SNAPSHOT };
    private previousPoseJoints: PoseJointSnapshot | null = null;
    private previousBioVelocity = 0;

    // Head Movement, Full-Frame Scene Delta & Motion Accumulator State
    private previousBox: { cx: number; cy: number; area: number } | null = null;
    private previousLumaSample: Float32Array | null = null;
    private ambientLumaBaseline: Float32Array | null = null;
    private accumulatedMotion = 0;
    private lastMotionDelta = 0;
    private previousMotionDelta = 0;
    private lastSceneLumaDiff = 0;
    private previousSceneLumaDiff = 0;
    private lastPoseDetected = false;
    private lastHandDetected = false;
    private lastTickAt = 0;
    private onMotionSpike: ((accumulatedMotion: number) => void) | null = null;

    // ─── Gaze, Trajectory & Pre-Eye-Contact Movement Shift State ───
    private currentGaze: GazeState = { mode: 'unknown', yawDeg: 0, pitchDeg: 0, updatedAt: 0 };
    private lastMovementShiftAt = 0;
    private eyeContactShiftConsumed = true;
    private trajectoryBuffer: MotionTrajectorySample[] = [];
    private baselineBoxArea: number | null = null;

    // ─── 2-Stage Hand Detector + 21-Point Landmark ROI Feedback State ───
    private trackedHandRoi: HandRoiRect | null = null;
    private currentHandGesture: HandGestureState = {
        gesture: 'none',
        confidence: 0,
        fingerMotionDelta: 0,
        handedness: 'unknown',
        updatedAt: 0,
    };
    private previousNormalizedFingerTips: Float32Array | null = null;
    private wristTrajectoryBuffer: WristTrajectorySample[] = [];
    private activeCandidateGesture: HandGestureCategory = 'none';
    private candidateGestureStartTime: number | null = null;
    private fingerMovementStartTime: number | null = null;
    private lastHandGestureTriggerAt: Record<string, number> = {};
    private lastFingerMovementTriggerAt = 0;

    // ─── Visual Moment Shutter States ───
    private onVisualShutter: ((shutterType: VisualShutterType) => void) | null = null;
    private eyesClosedStartTime: number | null = null;
    private lastDozingOffTriggerAt = 0;
    private loomingFreezeStartTime: number | null = null;
    private lastLoomingFreezeTriggerAt = 0;
    private gazeAwayStartTime: number | null = null;
    private lastGazeAwayTriggerAt = 0;
    private eyeContactStartTime: number | null = null;
    private lastEyeContactTriggerAt = 0;
    private wristStretchStartTime: number | null = null;
    private lastWristStretchTriggerAt = 0;
    private leanInStartTime: number | null = null;
    private lastLeanInTriggerAt = 0;
    private lastHeadNodTriggerAt = 0;
    private lastHeadShakeTriggerAt = 0;

    // Monitoring state
    private status: FaceDetectionStatus = 'idle';
    private statusListeners = new Set<(status: FaceDetectionStatus) => void>();
    private monitoringActive = false;
    private isPaused = false;
    private monitorEpoch = 0;
    private tickTimer: ReturnType<typeof setTimeout> | null = null;
    private idleTimer: ReturnType<typeof setTimeout> | null = null;
    private getVideoElement: (() => Promise<HTMLVideoElement | null> | HTMLVideoElement | null) | null = null;
    private onPresenceChange: ((isDetected: boolean, probability: number) => void) | null = null;
    private intervalMs = DEFAULT_INTERVAL_MS;
    private readonly probabilityThreshold = DEFAULT_PROBABILITY_THRESHOLD;
    private lastDetectedStatus: boolean | null = null;

    constructor() {
        if (!ort.env.wasm.wasmPaths) {
            ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web/dist/';
        }
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.simd = true;
    }

    private setStatus(status: FaceDetectionStatus): void {
        if (this.status !== status) {
            this.status = status;
            for (const listener of this.statusListeners) {
                try { listener(status); } catch {}
            }
        }
    }

    onStatusChange(listener: (status: FaceDetectionStatus) => void): () => void {
        this.statusListeners.add(listener);
        listener(this.status);
        return () => { this.statusListeners.delete(listener); };
    }

    getStatus(): FaceDetectionStatus {
        return this.status;
    }

    getGazeState(): GazeState {
        return { ...this.currentGaze };
    }

    getHandGestureState(): HandGestureState {
        return { ...this.currentHandGesture };
    }

    /** Returns the latest front-camera social realism snapshot (Laws 19–23) */
    getSocialRealismSnapshot(): WebcamRealismSnapshot {
        return { ...this.latestSocialSnapshot };
    }

    /** Pauses visual perception ticks & resets pending shutters during generation or session modal navigation */
    setPaused(paused: boolean): void {
        if (this.isPaused === paused) return;
        this.isPaused = paused;
        if (paused) {
            this.resetAccumulatedMotion();
        } else {
            this.lastTickAt = Date.now();
        }
    }

    setDevicePreference(preference: deviceType): void {
        if (this.currentDevicePreference !== preference) {
            this.currentDevicePreference = preference;

            if (this.session || this.gazeSession || this.poseSession || this.palmSession || this.handSession || this.loading) {
                const isGpu = this.usingWebGpu;
                const wantsCpu = preference === 'cpu';
                const wantsGpu = preference === 'gpu';

                if ((wantsCpu && isGpu) || (wantsGpu && !isGpu) || preference === 'auto') {
                    console.log(`[VisualPerceptionEngine] Device preference changed to ${preference}. Unloading to lazy-reload.`);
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
                console.log('[VisualPerceptionEngine] Idle for 3 minutes, unloading.');
                void this.unload();
            }
        }, IDLE_UNLOAD_MS);
    }

    private ensureBuffers(): void {
        if (typeof document !== 'undefined') {
            if (!this.canvas) {
                this.canvas = document.createElement('canvas');
                this.canvas.width = MODEL_INPUT_WIDTH;
                this.canvas.height = MODEL_INPUT_HEIGHT;
                this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
            }
            if (!this.gazeCanvas) {
                this.gazeCanvas = document.createElement('canvas');
                this.gazeCanvas.width = GAZE_INPUT_SIZE;
                this.gazeCanvas.height = GAZE_INPUT_SIZE;
                this.gazeCtx = this.gazeCanvas.getContext('2d', { willReadFrequently: true });
            }
            if (!this.poseCanvas) {
                this.poseCanvas = document.createElement('canvas');
                this.poseCanvas.width = POSE_INPUT_SIZE;
                this.poseCanvas.height = POSE_INPUT_SIZE;
                this.poseCtx = this.poseCanvas.getContext('2d', { willReadFrequently: true });
            }
            if (!this.palmCanvas) {
                this.palmCanvas = document.createElement('canvas');
                this.palmCanvas.width = PALM_INPUT_SIZE;
                this.palmCanvas.height = PALM_INPUT_SIZE;
                this.palmCtx = this.palmCanvas.getContext('2d', { willReadFrequently: true });
            }
            if (!this.handCanvas) {
                this.handCanvas = document.createElement('canvas');
                this.handCanvas.width = HAND_INPUT_SIZE;
                this.handCanvas.height = HAND_INPUT_SIZE;
                this.handCtx = this.handCanvas.getContext('2d', { willReadFrequently: true });
            }
        }
        if (!this.inputBuffer) {
            this.inputBuffer = new Float32Array(3 * MODEL_INPUT_HEIGHT * MODEL_INPUT_WIDTH);
        }
        if (!this.gazeBuffer) {
            this.gazeBuffer = new Float32Array(3 * GAZE_INPUT_SIZE * GAZE_INPUT_SIZE);
        }
        if (!this.palmBuffer) {
            this.palmBuffer = new Float32Array(3 * PALM_INPUT_SIZE * PALM_INPUT_SIZE);
        }
        if (!this.handBuffer) {
            this.handBuffer = new Float32Array(3 * HAND_INPUT_SIZE * HAND_INPUT_SIZE);
        }
    }

    private async createSessionWithFallback(
        modelUrl: string,
        label: string,
        forceWasm = false
    ): Promise<{ session: ort.InferenceSession; usingWebGpu: boolean } | null> {
        const devicePreference = forceWasm ? 'cpu' : this.currentDevicePreference;
        const webGpuAvailable = devicePreference !== 'cpu' ? await isWebGpuAvailable() : false;

        if (webGpuAvailable && devicePreference !== 'cpu') {
            try {
                console.log(`[VisualPerceptionEngine] Loading ${label} with WebGPU...`);
                const session = await ort.InferenceSession.create(modelUrl, {
                    executionProviders: ['webgpu'],
                });
                return { session, usingWebGpu: true };
            } catch (e) {
                console.warn(`[VisualPerceptionEngine] ${label} WebGPU failed, falling back to WASM:`, e instanceof Error ? e.message : String(e));
                if (devicePreference === 'gpu' && label === 'UltraFace-640') {
                    this.loadError = 'WebGPU forced but failed. Falling back to CPU/WASM.';
                }
            }
        }

        try {
            console.log(`[VisualPerceptionEngine] Loading ${label} with WASM...`);
            const session = await ort.InferenceSession.create(modelUrl, {
                executionProviders: ['wasm'],
            });
            return { session, usingWebGpu: false };
        } catch (e) {
            console.warn(`[VisualPerceptionEngine] Failed to load ${label}:`, e);
            return null;
        }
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
                // Load UltraFace, MobileGaze, MoveNet, PalmDetector (Stage 1), and HandLandmarks (Stage 2) in parallel
                const [faceCreated, gazeCreated, poseCreated, palmCreated, handCreated] = await Promise.all([
                    this.createSessionWithFallback(FACE_MODEL_URL, 'UltraFace-640'),
                    this.createSessionWithFallback(GAZE_MODEL_URL, 'MobileGaze-S0'),
                    this.createSessionWithFallback(POSE_MODEL_URL, 'MoveNet-Lightning'),
                    this.createSessionWithFallback(PALM_DETECTOR_MODEL_URL, 'PalmDetector-192'),
                    this.createSessionWithFallback(HAND_LANDMARKS_MODEL_URL, 'HandLandmarks-224'),
                ]);

                if (epoch !== this.sessionEpoch) {
                    try { await faceCreated?.session.release(); } catch {}
                    try { await gazeCreated?.session.release(); } catch {}
                    try { await poseCreated?.session.release(); } catch {}
                    try { await palmCreated?.session.release(); } catch {}
                    try { await handCreated?.session.release(); } catch {}
                    return;
                }

                if (faceCreated) {
                    this.session = faceCreated.session;
                    this.usingWebGpu = faceCreated.usingWebGpu;
                }
                if (gazeCreated) {
                    this.gazeSession = gazeCreated.session;
                    this.gazeUsingWebGpu = gazeCreated.usingWebGpu;
                }
                if (poseCreated) {
                    this.poseSession = poseCreated.session;
                    this.poseUsingWebGpu = poseCreated.usingWebGpu;
                }
                if (palmCreated) {
                    this.palmSession = palmCreated.session;
                    this.palmUsingWebGpu = palmCreated.usingWebGpu;
                }
                if (handCreated) {
                    this.handSession = handCreated.session;
                    this.handUsingWebGpu = handCreated.usingWebGpu;
                }

                this.ensureBuffers();
                console.log(
                    `[VisualPerceptionEngine] Ready | Face: ${this.session ? (this.usingWebGpu ? 'WebGPU' : 'WASM') : 'off'} | ` +
                    `Gaze: ${this.gazeSession ? (this.gazeUsingWebGpu ? 'WebGPU' : 'WASM') : 'off'} | ` +
                    `Pose: ${this.poseSession ? (this.poseUsingWebGpu ? 'WebGPU' : 'WASM') : 'off'} | ` +
                    `Palm: ${this.palmSession ? (this.palmUsingWebGpu ? 'WebGPU' : 'WASM') : 'off'} | ` +
                    `Hand: ${this.handSession ? (this.handUsingWebGpu ? 'WebGPU' : 'WASM') : 'off'}`
                );
            } catch (e) {
                if (epoch === this.sessionEpoch) {
                    const msg = e instanceof Error ? e.message : String(e);
                    console.error('[VisualPerceptionEngine] Initialization failed:', msg);
                    this.loadError = msg;
                    this.session = null;
                    this.gazeSession = null;
                    this.poseSession = null;
                    this.palmSession = null;
                    this.handSession = null;
                    this.usingWebGpu = false;
                    this.gazeUsingWebGpu = false;
                    this.poseUsingWebGpu = false;
                    this.palmUsingWebGpu = false;
                    this.handUsingWebGpu = false;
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

    private async unloadSession(): Promise<void> {
        this.sessionEpoch++;
        if (this.loading) {
            try { await this.loading; } catch {}
        }
        if (this.inferPromise) {
            try { await this.inferPromise; } catch {}
        }
        const sFace = this.session;
        const sGaze = this.gazeSession;
        const sPose = this.poseSession;
        const sPalm = this.palmSession;
        const sHand = this.handSession;
        this.session = null;
        this.gazeSession = null;
        this.poseSession = null;
        this.palmSession = null;
        this.handSession = null;
        this.loading = null;
        this.usingWebGpu = false;
        this.gazeUsingWebGpu = false;
        this.poseUsingWebGpu = false;
        this.palmUsingWebGpu = false;
        this.handUsingWebGpu = false;
        if (sFace) { try { await sFace.release(); } catch {} }
        if (sGaze) { try { await sGaze.release(); } catch {} }
        if (sPose) { try { await sPose.release(); } catch {} }
        if (sPalm) { try { await sPalm.release(); } catch {} }
        if (sHand) { try { await sHand.release(); } catch {} }
    }

    async unload(): Promise<void> {
        this.clearIdleTimer();
        this.stopMonitoring(false);
        await this.unloadSession();
        this.loadError = null;
        this.canvas = null;
        this.ctx = null;
        this.inputBuffer = null;
        this.gazeCanvas = null;
        this.gazeCtx = null;
        this.gazeBuffer = null;
        this.poseCanvas = null;
        this.poseCtx = null;
        this.palmCanvas = null;
        this.palmCtx = null;
        this.palmBuffer = null;
        this.handCanvas = null;
        this.handCtx = null;
        this.handBuffer = null;
        this.socialRealism.reset();
        this.latestSocialSnapshot = { ...DEFAULT_WEBCAM_REALISM_SNAPSHOT };
        this.previousPoseJoints = null;
        this.previousBioVelocity = 0;
        this.previousBox = null;
        this.previousLumaSample = null;
        this.ambientLumaBaseline = null;
        this.accumulatedMotion = 0;
        this.lastMotionDelta = 0;
        this.previousMotionDelta = 0;
        this.lastSceneLumaDiff = 0;
        this.previousSceneLumaDiff = 0;
        this.lastPoseDetected = false;
        this.lastHandDetected = false;
        this.lastTickAt = 0;
        this.currentGaze = { mode: 'unknown', yawDeg: 0, pitchDeg: 0, updatedAt: 0 };
        this.trackedHandRoi = null;
        this.currentHandGesture = { gesture: 'none', confidence: 0, fingerMotionDelta: 0, handedness: 'unknown', updatedAt: 0 };
        this.previousNormalizedFingerTips = null;
        this.wristTrajectoryBuffer = [];
        this.activeCandidateGesture = 'none';
        this.candidateGestureStartTime = null;
        this.fingerMovementStartTime = null;
        this.lastMovementShiftAt = 0;
        this.eyeContactShiftConsumed = true;
        this.trajectoryBuffer = [];
        this.baselineBoxArea = null;
        this.eyesClosedStartTime = null;
        this.loomingFreezeStartTime = null;
        this.gazeAwayStartTime = null;
        this.eyeContactStartTime = null;
        this.wristStretchStartTime = null;
        this.leanInStartTime = null;
        syncLiveVisualRealismState({
            accumulatedFaceMotion: 0,
            gazeMode: 'unknown',
            gazeUpdatedAt: 0,
            webcamSnapshot: this.latestSocialSnapshot,
        });
        this.setStatus('idle');
        console.log('[VisualPerceptionEngine] Unloaded.');
    }

    private extractScoresTensor(results: ort.InferenceSession.OnnxValueMapType): ort.Tensor | null {
        if (results.scores) return results.scores;
        for (const tensor of Object.values(results)) {
            if (tensor && tensor.dims.length === 3 && tensor.dims.at(2) === 2) {
                return tensor;
            }
        }
        return null;
    }

    private extractBoxesTensor(results: ort.InferenceSession.OnnxValueMapType): ort.Tensor | null {
        if (results.boxes) return results.boxes;
        for (const tensor of Object.values(results)) {
            if (tensor && tensor.dims.length === 3 && tensor.dims.at(2) === 4) {
                return tensor;
            }
        }
        return null;
    }

    /** Returns current accumulated visual motion (0.0 to 5.0) */
    getAccumulatedMotion(): number {
        return this.accumulatedMotion;
    }

    /** Clears motion energy and resets pending shutter timers once an AI responds */
    resetAccumulatedMotion(): void {
        this.accumulatedMotion = 0;
        this.lastMotionDelta = 0;
        this.previousMotionDelta = 0;
        this.lastSceneLumaDiff = 0;
        this.previousSceneLumaDiff = 0;
        this.previousBox = null;
        this.previousPoseJoints = null;
        this.previousBioVelocity = 0;
        this.trackedHandRoi = null;
        this.previousNormalizedFingerTips = null;
        this.wristTrajectoryBuffer = [];
        this.activeCandidateGesture = 'none';
        this.candidateGestureStartTime = null;
        this.fingerMovementStartTime = null;
        this.lastMovementShiftAt = 0;
        this.eyeContactShiftConsumed = true;
        this.trajectoryBuffer = [];
        this.eyesClosedStartTime = null;
        this.loomingFreezeStartTime = null;
        this.gazeAwayStartTime = null;
        this.eyeContactStartTime = null;
        this.wristStretchStartTime = null;
        this.leanInStartTime = null;
        syncLiveVisualRealismState({
            accumulatedFaceMotion: 0,
            gazeMode: this.currentGaze.mode,
            gazeUpdatedAt: this.currentGaze.updatedAt,
            webcamSnapshot: this.latestSocialSnapshot,
        });
    }

    /**
     * Measures contrast variance in the eye strip of the detected face.
     * Open eyes have high contrast (pupil/iris vs sclera); closed eyelids are flat skin folds.
     */
    private evaluateEyeClosure(
        imageData: Uint8ClampedArray,
        box: FaceBoxBounds
    ): boolean {
        const fw = box.x2 - box.x1;
        const fh = box.y2 - box.y1;
        if (fw < 40 || fh < 40) return false;

        const ey1 = Math.max(0, Math.min(MODEL_INPUT_HEIGHT - 1, Math.floor(box.y1 + fh * 0.28)));
        const ey2 = Math.max(0, Math.min(MODEL_INPUT_HEIGHT - 1, Math.floor(box.y1 + fh * 0.48)));
        const ex1 = Math.max(0, Math.min(MODEL_INPUT_WIDTH - 1, Math.floor(box.x1 + fw * 0.18)));
        const ex2 = Math.max(0, Math.min(MODEL_INPUT_WIDTH - 1, Math.floor(box.x1 + fw * 0.82)));

        let sampleCount = 0;
        let sumLuma = 0;
        let sumLumaSq = 0;

        for (let y = ey1; y < ey2; y += 2) {
            const rowOffset = y * MODEL_INPUT_WIDTH * 4;
            for (let x = ex1; x < ex2; x += 2) {
                const idx = rowOffset + x * 4;
                const luma = (0.299 * imageData[idx] + 0.587 * imageData[idx + 1] + 0.114 * imageData[idx + 2]) / 255;
                sumLuma += luma;
                sumLumaSq += luma * luma;
                sampleCount++;
            }
        }

        if (sampleCount === 0) return false;
        const mean = sumLuma / sampleCount;
        const variance = (sumLumaSq / sampleCount) - (mean * mean);
        const stdDev = Math.sqrt(Math.max(0, variance));

        return stdDev < 0.075;
    }

    /**
     * Detects when an object enters the central optical field and holds steady (Show-and-Tell).
     */
    private evaluateLoomingFreeze(
        currentLuma: Float32Array,
        now: number,
        dtSec: number
    ): void {
        const sampleCount = currentLuma.length;
        if (!this.ambientLumaBaseline || this.ambientLumaBaseline.length !== sampleCount) {
            this.ambientLumaBaseline = new Float32Array(currentLuma);
            return;
        }

        const cols = Math.floor(MODEL_INPUT_WIDTH / 32);
        const rows = Math.floor(sampleCount / cols);

        let centerDiffSum = 0;
        let centerMotionSum = 0;
        let centerSampleCount = 0;

        for (let r = Math.floor(rows * 0.25); r < Math.floor(rows * 0.85); r++) {
            for (let c = Math.floor(cols * 0.25); c < Math.floor(cols * 0.75); c++) {
                const idx = r * cols + c;
                if (idx < sampleCount) {
                    const luma = currentLuma[idx];
                    const baseline = this.ambientLumaBaseline[idx];
                    const prev = this.previousLumaSample ? this.previousLumaSample[idx] : luma;

                    centerDiffSum += Math.abs(luma - baseline);
                    centerMotionSum += Math.abs(luma - prev);
                    centerSampleCount++;
                }
            }
        }

        if (centerSampleCount === 0) return;

        const meanCenterDiff = centerDiffSum / centerSampleCount;
        const meanCenterMotion = centerMotionSum / centerSampleCount;

        const isCenterOccupied = meanCenterDiff > 0.06;
        const isItemFrozen = meanCenterMotion < 0.05;

        if (isCenterOccupied && isItemFrozen) {
            if (this.loomingFreezeStartTime === null) {
                this.loomingFreezeStartTime = now;
            } else if (now - this.loomingFreezeStartTime >= LOOMING_FREEZE_HOLD_MS) {
                if (now - this.lastLoomingFreezeTriggerAt > LOOMING_FREEZE_COOLDOWN_MS) {
                    this.lastLoomingFreezeTriggerAt = now;
                    console.log('[VisualPerceptionEngine] 📸 Looming Freeze Shutter Triggered (Show-and-Tell)');
                    this.onVisualShutter?.('looming_freeze');
                    this.ambientLumaBaseline = new Float32Array(currentLuma);
                }
                this.loomingFreezeStartTime = null;
            }
        } else {
            this.loomingFreezeStartTime = null;
            if (!isCenterOccupied) {
                const alpha = 1 - Math.pow(1 - 0.08, Math.max(0.001, dtSec));
                const keep = 1 - alpha;
                for (let i = 0; i < sampleCount; i++) {
                    this.ambientLumaBaseline[i] = (this.ambientLumaBaseline[i] * keep) + (currentLuma[i] * alpha);
                }
            }
        }
    }

    private decodeGazeAngleDeg(logits: Float32Array): number {
        const bins = logits.length; // 90 bins for Gaze360
        let maxLogit = -Infinity;
        for (let i = 0; i < bins; i++) {
            if (logits[i] > maxLogit) maxLogit = logits[i];
        }
        let sumExp = 0;
        let weightedSum = 0;
        for (let i = 0; i < bins; i++) {
            const e = Math.exp(logits[i] - maxLogit);
            sumExp += e;
            weightedSum += e * i;
        }
        const expectedBin = sumExp > 0 ? weightedSum / sumExp : bins / 2;
        return expectedBin * 4 - 180;
    }

    /**
     * Runs MobileGaze (MIT) on the cropped face region to classify gaze direction:
     * 1) Sustained gaze aversion ('gaze_away' > 2.5s)
     * 2) Direct eye contact ('eye_contact' > 650ms) ONLY if preceded by a recent movement shift.
     */
    private async evaluateGaze(
        video: HTMLVideoElement,
        box: FaceBoxBounds,
        faceMotionDelta: number,
        runEpoch: number,
        now: number
    ): Promise<void> {
        const gazeSession = this.gazeSession;
        if (!gazeSession || !this.gazeCtx || !this.gazeBuffer || this.isPaused) return;

        const padX = (box.x2 - box.x1) * 0.1;
        const padY = (box.y2 - box.y1) * 0.1;
        const sx = Math.max(0, ((box.x1 - padX) / MODEL_INPUT_WIDTH) * video.videoWidth);
        const sy = Math.max(0, ((box.y1 - padY) / MODEL_INPUT_HEIGHT) * video.videoHeight);
        const ex = Math.min(video.videoWidth, ((box.x2 + padX) / MODEL_INPUT_WIDTH) * video.videoWidth);
        const ey = Math.min(video.videoHeight, ((box.y2 + padY) / MODEL_INPUT_HEIGHT) * video.videoHeight);
        const sw = Math.max(1, ex - sx);
        const sh = Math.max(1, ey - sy);

        let inputTensor: ort.Tensor | null = null;
        let results: ort.InferenceSession.OnnxValueMapType | null = null;

        try {
            this.gazeCtx.drawImage(video, sx, sy, sw, sh, 0, 0, GAZE_INPUT_SIZE, GAZE_INPUT_SIZE);
            const data = this.gazeCtx.getImageData(0, 0, GAZE_INPUT_SIZE, GAZE_INPUT_SIZE).data;
            const planeSize = GAZE_INPUT_SIZE * GAZE_INPUT_SIZE;
            const buf = this.gazeBuffer;

            for (let i = 0; i < planeSize; i++) {
                const rgbaIdx = i * 4;
                buf[i] = ((data[rgbaIdx] / 255) - IMAGENET_MEAN_R) / IMAGENET_STD_R;
                buf[planeSize + i] = ((data[rgbaIdx + 1] / 255) - IMAGENET_MEAN_G) / IMAGENET_STD_G;
                buf[planeSize * 2 + i] = ((data[rgbaIdx + 2] / 255) - IMAGENET_MEAN_B) / IMAGENET_STD_B;
            }

            const inputName = gazeSession.inputNames.at(0) || 'input';
            const gazeTensorDims = Array.of(1, 3, GAZE_INPUT_SIZE, GAZE_INPUT_SIZE);
            inputTensor = new ort.Tensor('float32', buf, gazeTensorDims);
            results = await gazeSession.run({ [inputName]: inputTensor });

            if (runEpoch !== this.sessionEpoch || this.isPaused) return;

            const outName0 = gazeSession.outputNames.at(0);
            const outName1 = gazeSession.outputNames.at(1);
            const yawTensor = results.yaw ?? (outName0 ? results[outName0] : undefined);
            const pitchTensor = results.pitch ?? (outName1 ? results[outName1] : undefined);
            if (!yawTensor || !pitchTensor) return;

            const yawDeg = this.decodeGazeAngleDeg(yawTensor.data as Float32Array);
            const pitchDeg = this.decodeGazeAngleDeg(pitchTensor.data as Float32Array);

            const isLookingAway =
                Math.abs(yawDeg) > GAZE_YAW_THRESHOLD_DEG ||
                Math.abs(pitchDeg) > GAZE_PITCH_THRESHOLD_DEG;

            const isLookingDown = pitchDeg < GAZE_LOOKING_DOWN_PITCH_DEG;

            const isEyeContact =
                Math.abs(yawDeg) <= EYE_CONTACT_YAW_DEG &&
                pitchDeg >= EYE_CONTACT_PITCH_MIN_DEG &&
                pitchDeg <= EYE_CONTACT_PITCH_MAX_DEG;

            const mode: GazeMode = isEyeContact
                ? 'eye_contact'
                : isLookingDown
                    ? 'looking_down'
                    : isLookingAway
                        ? 'looking_away'
                        : 'neutral';

            this.currentGaze = { mode, yawDeg, pitchDeg, updatedAt: now };

            // 1) Gaze Lock-Away Shutter
            if (isLookingAway) {
                if (this.gazeAwayStartTime === null) {
                    this.gazeAwayStartTime = now;
                } else if (now - this.gazeAwayStartTime >= GAZE_AWAY_SUSTAINED_MS) {
                    if (now - this.lastGazeAwayTriggerAt > GAZE_AWAY_COOLDOWN_MS) {
                        this.lastGazeAwayTriggerAt = now;
                        console.log(`[VisualPerceptionEngine] 📸 Gaze Lock-Away Shutter Triggered (yaw=${yawDeg.toFixed(1)}°, pitch=${pitchDeg.toFixed(1)}°)`);
                        this.onVisualShutter?.('gaze_away');
                    }
                    this.gazeAwayStartTime = null;
                }
            } else {
                this.gazeAwayStartTime = null;
            }

            // 2) Direct Eye Contact Shutter (strictly gated by a prior shift of movement)
            if (isEyeContact && faceMotionDelta < 0.08) {
                if (this.eyeContactStartTime === null) {
                    const hasRecentShift =
                        !this.eyeContactShiftConsumed &&
                        this.lastMovementShiftAt > 0 &&
                        (now - this.lastMovementShiftAt <= EYE_CONTACT_SHIFT_WINDOW_MS);

                    if (hasRecentShift) {
                        this.eyeContactStartTime = now;
                    }
                } else if (this.eyeContactShiftConsumed) {
                    this.eyeContactStartTime = null;
                } else if (now - this.eyeContactStartTime >= EYE_CONTACT_HOLD_MS) {
                    if (now - this.lastEyeContactTriggerAt > EYE_CONTACT_COOLDOWN_MS) {
                        this.lastEyeContactTriggerAt = now;
                        this.eyeContactShiftConsumed = true;
                        console.log(`[VisualPerceptionEngine] 📸 Eye Contact Shutter Triggered (yaw=${yawDeg.toFixed(1)}°, pitch=${pitchDeg.toFixed(1)}°)`);
                        this.onVisualShutter?.('eye_contact');
                    } else {
                        this.eyeContactShiftConsumed = true;
                    }
                    this.eyeContactStartTime = null;
                }
            } else {
                this.eyeContactStartTime = null;
            }
        } catch (e) {
            console.warn('[VisualPerceptionEngine] Gaze inference failed:', e);
            if (this.gazeUsingWebGpu && runEpoch === this.sessionEpoch) {
                console.warn('[VisualPerceptionEngine] Falling back MobileGaze to WASM.');
                this.gazeUsingWebGpu = false;
                try { await gazeSession.release(); } catch {}
                if (runEpoch === this.sessionEpoch) {
                    const fallback = await this.createSessionWithFallback(GAZE_MODEL_URL, 'MobileGaze-S0', true);
                    if (runEpoch === this.sessionEpoch) {
                        this.gazeSession = fallback?.session ?? null;
                    }
                }
            }
        } finally {
            if (results) {
                for (const tensor of Object.values(results)) {
                    try { tensor?.dispose(); } catch {}
                }
            }
            if (inputTensor) {
                try { inputTensor.dispose(); } catch {}
            }
        }
    }

    private detectOscillation(vals: number[], minAmplitude: number): { amplitude: number; detected: boolean } {
        if (vals.length < 3) return { amplitude: 0, detected: false };
        let minVal = Infinity;
        let maxVal = -Infinity;
        for (const v of vals) {
            if (v < minVal) minVal = v;
            if (v > maxVal) maxVal = v;
        }
        const amplitude = maxVal - minVal;
        if (amplitude < minAmplitude) return { amplitude, detected: false };

        const firstVal = vals.at(0) ?? 0;
        const lastVal = vals.at(-1) ?? 0;
        const netShift = Math.abs(lastVal - firstVal);
        return { amplitude, detected: netShift <= amplitude * 0.65 };
    }

    /**
     * Evaluates head nod, head shake, and sudden lean-in proximity shutters
     * across recent face/gaze trajectory samples.
     */
    private evaluateHeadGesturesAndProximity(
        normCx: number,
        normCy: number,
        normArea: number,
        now: number,
        dtSec: number
    ): void {
        if (this.isPaused) return;

        // 1) Sudden Lean-In Shutter (sustained face-box expansion relative to baseline)
        if (this.baselineBoxArea === null) {
            this.baselineBoxArea = normArea;
        } else {
            const isLeaningIn =
                normArea >= LEAN_IN_MIN_AREA_FRACTION &&
                normArea >= this.baselineBoxArea * LEAN_IN_AREA_RATIO;

            if (isLeaningIn) {
                if (this.leanInStartTime === null) {
                    this.leanInStartTime = now;
                } else if (now - this.leanInStartTime >= LEAN_IN_HOLD_MS) {
                    if (now - this.lastLeanInTriggerAt > LEAN_IN_COOLDOWN_MS) {
                        this.lastLeanInTriggerAt = now;
                        this.baselineBoxArea = normArea;
                        console.log('[VisualPerceptionEngine] 📸 Lean-In Shutter Triggered');
                        this.onVisualShutter?.('lean_in');
                    }
                    this.leanInStartTime = null;
                }
            } else {
                this.leanInStartTime = null;
                const alpha = 1 - Math.pow(1 - 0.10, Math.max(0.001, dtSec));
                this.baselineBoxArea = (this.baselineBoxArea * (1 - alpha)) + (normArea * alpha);
            }
        }

        // 2) Record sample for head nod / head shake trajectory (time-window pruned for any intervalMs)
        const hasFreshGaze = this.currentGaze.updatedAt === now && this.currentGaze.mode !== 'unknown';
        this.trajectoryBuffer.push({
            timestamp: now,
            cx: normCx,
            cy: normCy,
            area: normArea,
            ...(hasFreshGaze ? { yawDeg: this.currentGaze.yawDeg, pitchDeg: this.currentGaze.pitchDeg } : {}),
        });

        const windowMs = Math.max(2500, this.intervalMs * 3.5);
        const cutoff = now - windowMs;
        while (this.trajectoryBuffer.length > 0 && (this.trajectoryBuffer.at(0)?.timestamp ?? 0) < cutoff) {
            this.trajectoryBuffer.shift();
        }
        if (this.trajectoryBuffer.length < 3) return;

        const gazeSamples = this.trajectoryBuffer.filter(
            (s): s is MotionTrajectorySample & { yawDeg: number; pitchDeg: number } =>
                typeof s.yawDeg === 'number' && typeof s.pitchDeg === 'number'
        );

        let nodDetected = false;
        let shakeDetected = false;

        if (gazeSamples.length >= 3) {
            const pitches = gazeSamples.map(s => s.pitchDeg);
            const yaws = gazeSamples.map(s => s.yawDeg);
            const pitchRes = this.detectOscillation(pitches, HEAD_NOD_MIN_PITCH_DEG);
            const yawRes = this.detectOscillation(yaws, HEAD_SHAKE_MIN_YAW_DEG);

            nodDetected = pitchRes.detected && yawRes.amplitude < pitchRes.amplitude * 0.85;
            shakeDetected = yawRes.detected && pitchRes.amplitude < yawRes.amplitude * 0.75;
        } else if (this.gazeSession === null) {
            const cys = this.trajectoryBuffer.map(s => s.cy);
            const cxs = this.trajectoryBuffer.map(s => s.cx);
            const cyRes = this.detectOscillation(cys, HEAD_NOD_MIN_CY_DELTA);
            const cxRes = this.detectOscillation(cxs, HEAD_SHAKE_MIN_CX_DELTA);

            nodDetected = cyRes.detected && cxRes.amplitude < cyRes.amplitude * 0.85;
            shakeDetected = cxRes.detected && cyRes.amplitude < cxRes.amplitude * 0.75;
        }

        if (nodDetected && now - this.lastHeadNodTriggerAt > HEAD_NOD_COOLDOWN_MS) {
            this.lastHeadNodTriggerAt = now;
            this.eyeContactShiftConsumed = true;
            this.eyeContactStartTime = null;
            this.trajectoryBuffer = [];
            console.log('[VisualPerceptionEngine] 📸 Head Nod Shutter Triggered');
            this.onVisualShutter?.('head_nod');
            return;
        }

        if (shakeDetected && now - this.lastHeadShakeTriggerAt > HEAD_SHAKE_COOLDOWN_MS) {
            this.lastHeadShakeTriggerAt = now;
            this.eyeContactShiftConsumed = true;
            this.eyeContactStartTime = null;
            this.trajectoryBuffer = [];
            console.log('[VisualPerceptionEngine] 📸 Head Shake Shutter Triggered');
            this.onVisualShutter?.('head_shake');
        }
    }

    /**
     * Stage 1: Full-frame MediaPipe Palm Detector (hand_detector.onnx, 192x192, 2016 SSD anchors).
     * Decodes palm bounding box + 7 palm keypoints (0=wrist, 2=middle_finger_MCP) and applies
     * MediaPipe's PalmDetectionDetectionToRoi (scale=2.6, shift_y=-0.5 along wrist->middle_MCP, square_long=true).
     */
    private async detectPalmRoiFromFullFrame(
        video: HTMLVideoElement,
        runEpoch: number
    ): Promise<HandRoiRect | null> {
        const palmSession = this.palmSession;
        if (!palmSession || !this.palmCtx || !this.palmBuffer || this.isPaused) return null;

        let inputTensor: ort.Tensor | null = null;
        let results: ort.InferenceSession.OnnxValueMapType | null = null;

        try {
            const vw = video.videoWidth;
            const vh = video.videoHeight;
            const maxDim = Math.max(vw, vh);
            const padX = (maxDim - vw) / 2;
            const padY = (maxDim - vh) / 2;

            // Letterbox-draw full video frame into 192x192 so aspect ratio is preserved
            this.palmCtx.fillStyle = '#000000';
            this.palmCtx.fillRect(0, 0, PALM_INPUT_SIZE, PALM_INPUT_SIZE);
            const drawX = (padX / maxDim) * PALM_INPUT_SIZE;
            const drawY = (padY / maxDim) * PALM_INPUT_SIZE;
            const drawW = (vw / maxDim) * PALM_INPUT_SIZE;
            const drawH = (vh / maxDim) * PALM_INPUT_SIZE;
            this.palmCtx.drawImage(video, 0, 0, vw, vh, drawX, drawY, drawW, drawH);

            const data = this.palmCtx.getImageData(0, 0, PALM_INPUT_SIZE, PALM_INPUT_SIZE).data;
            const planeSize = PALM_INPUT_SIZE * PALM_INPUT_SIZE;
            const buf = this.palmBuffer;

            const meta = (palmSession as any).inputMetadata?.at?.(0);
            const defaultPalmShape = Array.of(1, PALM_INPUT_SIZE, PALM_INPUT_SIZE, 3);
            const rawShape: number[] = Array.isArray(meta?.shape) && meta.shape.length === 4
                ? meta.shape
                : defaultPalmShape;
            const isNchw = rawShape.at(1) === 3;
            const shape = isNchw
                ? Array.of(1, 3, PALM_INPUT_SIZE, PALM_INPUT_SIZE)
                : defaultPalmShape;

            if (isNchw) {
                for (let i = 0; i < planeSize; i++) {
                    const rgbaIdx = i * 4;
                    buf[i] = data[rgbaIdx] / 255;
                    buf[planeSize + i] = data[rgbaIdx + 1] / 255;
                    buf[planeSize * 2 + i] = data[rgbaIdx + 2] / 255;
                }
            } else {
                for (let i = 0; i < planeSize; i++) {
                    const rgbaIdx = i * 4;
                    const dst = i * 3;
                    buf[dst] = data[rgbaIdx] / 255;
                    buf[dst + 1] = data[rgbaIdx + 1] / 255;
                    buf[dst + 2] = data[rgbaIdx + 2] / 255;
                }
            }

            const inputName = palmSession.inputNames.at(0) || 'input';
            inputTensor = new ort.Tensor('float32', buf, shape);
            results = await palmSession.run({ [inputName]: inputTensor });

            if (runEpoch !== this.sessionEpoch || this.isPaused) return null;

            let regressors: Float32Array | null = null; // 2016 x 18
            let scores: Float32Array | null = null;     // 2016 x 1

            for (const tensor of Object.values(results)) {
                if (!tensor) continue;
                const d = tensor.data as Float32Array;
                if (d.length === 2016 * 18) {
                    regressors = d;
                } else if (d.length === 2016) {
                    scores = d;
                }
            }

            if (!regressors || !scores) return null;

            let bestIdx = -1;
            let bestProb = 0;
            for (let i = 0; i < 2016; i++) {
                const rawScore = Math.max(-80, Math.min(80, scores[i]));
                const prob = 1 / (1 + Math.exp(-rawScore));
                if (prob > bestProb) {
                    bestProb = prob;
                    bestIdx = i;
                }
            }

            if (bestIdx === -1 || bestProb < PALM_SCORE_THRESHOLD) {
                return null;
            }

            const anchorX = PALM_SSD_ANCHORS[bestIdx * 2];
            const anchorY = PALM_SSD_ANCHORS[bestIdx * 2 + 1];
            const base = bestIdx * 18;

            // Decode normalized [0..1] palm box in letterboxed square coordinates
            const palmCxNorm = anchorX + regressors[base] / PALM_INPUT_SIZE;
            const palmCyNorm = anchorY + regressors[base + 1] / PALM_INPUT_SIZE;
            const palmWNorm  = regressors[base + 2] / PALM_INPUT_SIZE;
            const palmHNorm  = regressors[base + 3] / PALM_INPUT_SIZE;

            // Keypoint 0: Wrist Center, Keypoint 2: Middle Finger MCP
            const kpWristXNorm  = anchorX + regressors[base + 4] / PALM_INPUT_SIZE;
            const kpWristYNorm  = anchorY + regressors[base + 5] / PALM_INPUT_SIZE;
            const kpMiddleXNorm = anchorX + regressors[base + 8] / PALM_INPUT_SIZE;
            const kpMiddleYNorm = anchorY + regressors[base + 9] / PALM_INPUT_SIZE;

            // MediaPipe PalmDetectionDetectionToRoi: shift box center 0.5x along wrist -> middle_MCP vector and scale by 2.6x
            const vecX = kpMiddleXNorm - kpWristXNorm;
            const vecY = kpMiddleYNorm - kpWristYNorm;
            const vecLen = Math.hypot(vecX, vecY);
            const longSideNorm = Math.max(palmWNorm, palmHNorm);

            let shiftXNorm = 0;
            let shiftYNorm = -0.5 * longSideNorm;
            if (vecLen > 1e-4) {
                shiftXNorm = (vecX / vecLen) * (0.5 * longSideNorm);
                shiftYNorm = (vecY / vecLen) * (0.5 * longSideNorm);
            }

            const roiCxNorm = palmCxNorm + shiftXNorm;
            const roiCyNorm = palmCyNorm + shiftYNorm;
            const roiSizeNorm = longSideNorm * 2.6;

            // Convert from letterboxed square normalized coordinates back to actual video pixel coordinates
            const cxPx = roiCxNorm * maxDim - padX;
            const cyPx = roiCyNorm * maxDim - padY;
            const sizePx = Math.max(48, Math.min(Math.max(vw, vh), roiSizeNorm * maxDim));

            return { cxPx, cyPx, sizePx };
        } catch (e) {
            console.warn('[VisualPerceptionEngine] Palm detector inference failed:', e);
            if (this.palmUsingWebGpu && runEpoch === this.sessionEpoch) {
                console.warn('[VisualPerceptionEngine] Falling back PalmDetector to WASM.');
                this.palmUsingWebGpu = false;
                try { await palmSession.release(); } catch {}
                if (runEpoch === this.sessionEpoch) {
                    const fallback = await this.createSessionWithFallback(PALM_DETECTOR_MODEL_URL, 'PalmDetector-192', true);
                    if (runEpoch === this.sessionEpoch) {
                        this.palmSession = fallback?.session ?? null;
                    }
                }
            }
            return null;
        } finally {
            if (results) {
                for (const tensor of Object.values(results)) {
                    try { tensor?.dispose(); } catch {}
                }
            }
            if (inputTensor) {
                try { inputTensor.dispose(); } catch {}
            }
        }
    }

    /**
     * Computes the next frame's HandRoiRect directly from the min/max bounds of the 21
     * detected hand points in video pixel coordinates (MediaPipe HandLandmarksToRect + RectTransformation:
     * square_long=true, scale=2.0, shift_y=-0.1 along wrist->middle_MCP).
     */
    private computeRoiFrom21VideoLandmarks(
        videoLandmarks: Float32Array,
        vw: number,
        vh: number
    ): HandRoiRect {
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;

        for (let i = 0; i < 21; i++) {
            const x = videoLandmarks[i * 3];
            const y = videoLandmarks[i * 3 + 1];
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
        }

        const boxCx = (minX + maxX) / 2;
        const boxCy = (minY + maxY) / 2;
        const longSidePx = Math.max(maxX - minX, maxY - minY);

        // Shift 0.1x slightly toward fingers along wrist (0) -> middle_MCP (9) vector
        const wristX = videoLandmarks.at(0) ?? 0;
        const wristY = videoLandmarks.at(1) ?? 0;
        const midMcpX = videoLandmarks[9 * 3];
        const midMcpY = videoLandmarks[9 * 3 + 1];
        const vecX = midMcpX - wristX;
        const vecY = midMcpY - wristY;
        const vecLen = Math.hypot(vecX, vecY);

        const shiftX = vecLen > 1e-3 ? (vecX / vecLen) * (0.1 * longSidePx) : 0;
        const shiftY = vecLen > 1e-3 ? (vecY / vecLen) * (0.1 * longSidePx) : -0.1 * longSidePx;

        // MediaPipe tracking scale = 2.0x of the 21-point bounding box span so fast finger movements stay inside
        const sizePx = Math.max(48, Math.min(Math.max(vw, vh), longSidePx * 2.0));

        return {
            cxPx: Math.max(0, Math.min(vw, boxCx + shiftX)),
            cyPx: Math.max(0, Math.min(vh, boxCy + shiftY)),
            sizePx,
        };
    }

    /**
     * Classifies 21 3D hand keypoints (mapped into true video coordinates) into categorical
     * gestures AND measures scale-invariant frame-to-frame fingertip articulation delta.
     */
    private analyzeHandLandmarks(
        videoLandmarks: Float32Array,
        vw: number,
        now: number
    ): { category: HandGestureCategory; fingerMotionDelta: number } {
        const dist2D = (idxA: number, idxB: number): number => {
            const dx = videoLandmarks[idxA * 3] - videoLandmarks[idxB * 3];
            const dy = videoLandmarks[idxA * 3 + 1] - videoLandmarks[idxB * 3 + 1];
            return Math.hypot(dx, dy);
        };

        const dist3D = (idxA: number, idxB: number): number => {
            const dx = videoLandmarks[idxA * 3] - videoLandmarks[idxB * 3];
            const dy = videoLandmarks[idxA * 3 + 1] - videoLandmarks[idxB * 3 + 1];
            const dz = videoLandmarks[idxA * 3 + 2] - videoLandmarks[idxB * 3 + 2];
            return Math.hypot(dx, dy, dz);
        };

        // Palm scale reference in true video pixels: distance from WRIST (0) to MIDDLE_MCP (9)
        const palmScale = Math.max(8.0, dist2D(0, 9));

        // ─── 1. Continuous Finger Articulation Delta (Scale-Invariant) ───
        const currentNormTips = new Float32Array(15);
        const wristX = videoLandmarks.at(0) ?? 0;
        const wristY = videoLandmarks.at(1) ?? 0;
        const wristZ = videoLandmarks.at(2) ?? 0;

        for (let t = 0; t < 5; t++) {
            const jointIdx = FINGERTIP_JOINT_INDICES[t];
            const base = jointIdx * 3;
            currentNormTips[t * 3]     = (videoLandmarks[base]     - wristX) / palmScale;
            currentNormTips[t * 3 + 1] = (videoLandmarks[base + 1] - wristY) / palmScale;
            currentNormTips[t * 3 + 2] = (videoLandmarks[base + 2] - wristZ) / palmScale;
        }

        let fingerMotionDelta = 0;
        if (this.previousNormalizedFingerTips && this.previousNormalizedFingerTips.length === 15) {
            let totalTipDisplacement = 0;
            for (let t = 0; t < 5; t++) {
                const dx = currentNormTips[t * 3]     - this.previousNormalizedFingerTips[t * 3];
                const dy = currentNormTips[t * 3 + 1] - this.previousNormalizedFingerTips[t * 3 + 1];
                const dz = currentNormTips[t * 3 + 2] - this.previousNormalizedFingerTips[t * 3 + 2];
                totalTipDisplacement += Math.hypot(dx, dy, dz * 0.5);
            }
            const avgTipDisp = totalTipDisplacement / 5;
            fingerMotionDelta = avgTipDisp > 0.04 ? avgTipDisp : 0;
        }
        this.previousNormalizedFingerTips = currentNormTips;

        // ─── 2. Finger Extension States ───
        // Index (5-6-7-8), Middle (9-10-11-12), Ring (13-14-15-16), Pinky (17-18-19-20)
        const isFingerExtended = (mcp: number, pip: number, tip: number): boolean => {
            const wristToTip = dist2D(0, tip);
            const wristToPip = dist2D(0, pip);
            const wristToMcp = dist2D(0, mcp);
            return wristToTip > wristToPip * 1.12 && wristToTip > wristToMcp * 1.35;
        };

        const indexExt  = isFingerExtended(5, 6, 8);
        const middleExt = isFingerExtended(9, 10, 12);
        const ringExt   = isFingerExtended(13, 14, 16);
        const pinkyExt  = isFingerExtended(17, 18, 20);

        // Thumb extension: tip (4) far from index MCP (5)
        const thumbToIndexMcp = dist2D(4, 5) / palmScale;
        const thumbToIpRatio  = dist2D(0, 4) / Math.max(1e-4, dist2D(0, 3));
        const thumbExt        = thumbToIndexMcp > 0.65 && thumbToIpRatio > 1.08;

        // Thumb vertical orientation (y increases downward in video pixel coordinates)
        const thumbDy = (videoLandmarks[4 * 3 + 1] - videoLandmarks[2 * 3 + 1]) / palmScale;
        const thumbDx = Math.abs(videoLandmarks[4 * 3] - videoLandmarks[2 * 3]) / palmScale;
        const thumbPointingUp   = thumbDy < -0.42 && thumbDx < Math.abs(thumbDy) * 0.95;
        const thumbPointingDown = thumbDy > 0.42  && thumbDx < Math.abs(thumbDy) * 0.95;

        // Thumb-Index pinch for OK sign (👌)
        const thumbIndexPinchRatio = dist3D(4, 8) / palmScale;
        const isPinching = thumbIndexPinchRatio < 0.36;

        const openPalmPose = indexExt && middleExt && ringExt && pinkyExt;

        // Track horizontal wrist oscillation in normalized video width for Hand Wave (👋)
        const wristNormX = vw > 0 ? wristX / vw : 0.5;
        this.wristTrajectoryBuffer.push({
            timestamp: now,
            wristX: wristNormX,
            isOpenPalm: openPalmPose,
        });
        const waveCutoff = now - 1800;
        while (this.wristTrajectoryBuffer.length > 0 && (this.wristTrajectoryBuffer.at(0)?.timestamp ?? 0) < waveCutoff) {
            this.wristTrajectoryBuffer.shift();
        }

        let category: HandGestureCategory = 'none';
        if (openPalmPose) {
            const openSamples = this.wristTrajectoryBuffer.filter(s => s.isOpenPalm);
            const waveOsc = this.detectOscillation(openSamples.map(s => s.wristX), HAND_WAVE_MIN_AMPLITUDE);
            category = waveOsc.detected ? 'hand_wave' : 'open_palm';
        } else if (isPinching && middleExt && ringExt && pinkyExt) {
            category = 'ok_sign';
        } else if (!indexExt && !middleExt && !ringExt && !pinkyExt) {
            if (thumbExt && thumbPointingUp) {
                category = 'thumbs_up';
            } else if (thumbExt && thumbPointingDown) {
                category = 'thumbs_down';
            } else {
                category = 'closed_fist';
            }
        } else if (indexExt && middleExt && !ringExt && !pinkyExt) {
            category = 'peace_sign';
        } else if (indexExt && !middleExt && !ringExt && !pinkyExt) {
            category = 'pointing_up';
        } else if (thumbExt && indexExt && !middleExt && !ringExt && pinkyExt) {
            category = 'love_you';
        }

        return { category, fingerMotionDelta };
    }

    /**
     * Full 2-Stage MediaPipe Hand & Finger Pipeline:
     * - If `this.trackedHandRoi` is null, runs Stage 1 (`hand_detector.onnx` full-frame palm detector)
     *   to locate the hand and size the initial ROI from the detected palm box + keypoints.
     * - Runs Stage 2 (`hand_landmarks_detector.onnx`) on the ROI, maps all 21 points into full-frame
     *   video pixel coordinates, updates `this.trackedHandRoi` directly from the 21 detected points'
     *   min/max bounding box for the next frame, and evaluates finger kinematics + gesture shutters.
     */
    private async evaluateTwoStageHandPipeline(
        video: HTMLVideoElement,
        fallbackWristSeed: HandRoiRect | null,
        runEpoch: number,
        now: number
    ): Promise<boolean> {
        const handSession = this.handSession;
        if (!handSession || !this.handCtx || !this.handBuffer || this.isPaused) {
            this.lastHandDetected = false;
            return false;
        }

        const vw = video.videoWidth;
        const vh = video.videoHeight;

        // Stage 1: Acquire ROI from tracked 21-landmark box, or full-frame Palm Detector, or MoveNet wrist seed
        let roi = this.trackedHandRoi;
        if (!roi) {
            roi = await this.detectPalmRoiFromFullFrame(video, runEpoch);
            if (runEpoch !== this.sessionEpoch || this.isPaused) return false;
            if (!roi && fallbackWristSeed) {
                roi = fallbackWristSeed;
            }
        }
        if (!roi) {
            this.lastHandDetected = false;
            this.previousNormalizedFingerTips = null;
            this.activeCandidateGesture = 'none';
            this.candidateGestureStartTime = null;
            this.fingerMovementStartTime = null;
            return false;
        }

        const halfSize = roi.sizePx / 2;
        const cropX = roi.cxPx - halfSize;
        const cropY = roi.cyPx - halfSize;

        let inputTensor: ort.Tensor | null = null;
        let results: ort.InferenceSession.OnnxValueMapType | null = null;

        try {
            // Clear canvas and draw only the clamping-safe intersection so out-of-frame edges remain black-padded
            this.handCtx.fillStyle = '#000000';
            this.handCtx.fillRect(0, 0, HAND_INPUT_SIZE, HAND_INPUT_SIZE);

            const srcX1 = Math.max(0, cropX);
            const srcY1 = Math.max(0, cropY);
            const srcX2 = Math.min(vw, cropX + roi.sizePx);
            const srcY2 = Math.min(vh, cropY + roi.sizePx);

            if (srcX2 <= srcX1 || srcY2 <= srcY1) {
                this.trackedHandRoi = null;
                this.lastHandDetected = false;
                return false;
            }

            const dstX = ((srcX1 - cropX) / roi.sizePx) * HAND_INPUT_SIZE;
            const dstY = ((srcY1 - cropY) / roi.sizePx) * HAND_INPUT_SIZE;
            const dstW = ((srcX2 - srcX1) / roi.sizePx) * HAND_INPUT_SIZE;
            const dstH = ((srcY2 - srcY1) / roi.sizePx) * HAND_INPUT_SIZE;

            this.handCtx.drawImage(video, srcX1, srcY1, srcX2 - srcX1, srcY2 - srcY1, dstX, dstY, dstW, dstH);

            const data = this.handCtx.getImageData(0, 0, HAND_INPUT_SIZE, HAND_INPUT_SIZE).data;
            const planeSize = HAND_INPUT_SIZE * HAND_INPUT_SIZE;
            const buf = this.handBuffer;

            const meta = (handSession as any).inputMetadata?.at?.(0);
            const defaultHandShape = Array.of(1, HAND_INPUT_SIZE, HAND_INPUT_SIZE, 3);
            const rawShape: number[] = Array.isArray(meta?.shape) && meta.shape.length === 4
                ? meta.shape
                : defaultHandShape;
            const isNchw = rawShape.at(1) === 3;
            const shape = isNchw
                ? Array.of(1, 3, HAND_INPUT_SIZE, HAND_INPUT_SIZE)
                : defaultHandShape;

            if (isNchw) {
                for (let i = 0; i < planeSize; i++) {
                    const rgbaIdx = i * 4;
                    buf[i] = data[rgbaIdx] / 255;
                    buf[planeSize + i] = data[rgbaIdx + 1] / 255;
                    buf[planeSize * 2 + i] = data[rgbaIdx + 2] / 255;
                }
            } else {
                for (let i = 0; i < planeSize; i++) {
                    const rgbaIdx = i * 4;
                    const dst = i * 3;
                    buf[dst] = data[rgbaIdx] / 255;
                    buf[dst + 1] = data[rgbaIdx + 1] / 255;
                    buf[dst + 2] = data[rgbaIdx + 2] / 255;
                }
            }

            const inputName = handSession.inputNames.at(0) || 'input';
            inputTensor = new ort.Tensor('float32', buf, shape);
            results = await handSession.run({ [inputName]: inputTensor });

            if (runEpoch !== this.sessionEpoch || this.isPaused) return false;

            let landmarksData: Float32Array | null = null;
            let presenceScore = 1.0;
            let handednessVal = 0.5;
            const scalarOutputs: number[] = [];

            for (const tensor of Object.values(results)) {
                if (!tensor) continue;
                const d = tensor.data as Float32Array;
                if (d.length === 63 && !landmarksData) {
                    landmarksData = d;
                } else if (d.length === 1) {
                    const firstVal = d.at(0);
                    if (firstVal !== undefined) scalarOutputs.push(firstVal);
                }
            }

            if (scalarOutputs.length >= 1) presenceScore = scalarOutputs.at(0) ?? 1.0;
            if (scalarOutputs.length >= 2) handednessVal = scalarOutputs.at(1) ?? 0.5;

            if (!landmarksData || presenceScore < HAND_PRESENCE_THRESHOLD) {
                // Lost hand lock -> clear tracked ROI so Stage 1 (Palm Detector) re-acquires on next tick
                this.trackedHandRoi = null;
                this.lastHandDetected = false;
                this.previousNormalizedFingerTips = null;
                this.activeCandidateGesture = 'none';
                this.candidateGestureStartTime = null;
                this.fingerMovementStartTime = null;
                return false;
            }

            // Map all 21 landmarks from 224x224 ROI coordinates back into true full-frame video pixel coordinates
            const scaleToVideo = roi.sizePx / HAND_INPUT_SIZE;
            const videoLandmarks = new Float32Array(63);
            for (let i = 0; i < 21; i++) {
                videoLandmarks[i * 3]     = cropX + landmarksData[i * 3] * scaleToVideo;
                videoLandmarks[i * 3 + 1] = cropY + landmarksData[i * 3 + 1] * scaleToVideo;
                videoLandmarks[i * 3 + 2] = landmarksData[i * 3 + 2] * scaleToVideo;
            }

            // Update next frame's ROI directly from the bounding box of the 21 detected hand points!
            this.trackedHandRoi = this.computeRoiFrom21VideoLandmarks(videoLandmarks, vw, vh);
            this.lastHandDetected = true;

            const { category, fingerMotionDelta } = this.analyzeHandLandmarks(videoLandmarks, vw, now);
            const handedness: 'left' | 'right' = handednessVal >= 0.5 ? 'right' : 'left';

            this.currentHandGesture = {
                gesture: category !== 'none' ? category : (fingerMotionDelta >= FINGER_MOVEMENT_MIN_DELTA ? 'finger_movement' : 'none'),
                confidence: presenceScore,
                fingerMotionDelta,
                handedness,
                updatedAt: now,
            };

            // Feed finger articulation directly into accumulatedMotion so subtle finger movements contribute to motion spikes
            if (fingerMotionDelta > 0) {
                const scaledFingerEnergy = Math.min(1.5, fingerMotionDelta * 1.8);
                this.lastMotionDelta = Math.max(this.lastMotionDelta, scaledFingerEnergy);
                this.accumulatedMotion = Math.min(5.0, this.accumulatedMotion + scaledFingerEnergy * 0.5);
                this.lastMovementShiftAt = now;
                this.eyeContactShiftConsumed = false;
            }

            // 1) Dynamic Finger Movement Shutter (wiggling, beckoning, rapid finger articulation)
            if (fingerMotionDelta >= FINGER_MOVEMENT_MIN_DELTA) {
                if (this.fingerMovementStartTime === null) {
                    this.fingerMovementStartTime = now;
                } else if (now - this.fingerMovementStartTime >= FINGER_MOVEMENT_SUSTAINED_MS) {
                    if (now - this.lastFingerMovementTriggerAt > FINGER_MOVEMENT_COOLDOWN_MS) {
                        this.lastFingerMovementTriggerAt = now;
                        console.log(`[VisualPerceptionEngine] 📸 Finger Movement Shutter Triggered (delta=${fingerMotionDelta.toFixed(2)})`);
                        this.onVisualShutter?.('finger_movement');
                    }
                    this.fingerMovementStartTime = null;
                }
            } else {
                this.fingerMovementStartTime = null;
            }

            // 2) Categorical Hand Gesture Shutters
            if (category !== 'none') {
                if (this.activeCandidateGesture !== category) {
                    this.activeCandidateGesture = category;
                    this.candidateGestureStartTime = now;
                } else if (
                    this.candidateGestureStartTime !== null &&
                    now - this.candidateGestureStartTime >= HAND_GESTURE_HOLD_MS
                ) {
                    const lastTrig = this.lastHandGestureTriggerAt[category] || 0;
                    if (now - lastTrig > HAND_GESTURE_COOLDOWN_MS) {
                        this.lastHandGestureTriggerAt[category] = now;
                        console.log(`[VisualPerceptionEngine] 📸 Hand Gesture Shutter Triggered: ${category} (${handedness} hand, conf=${presenceScore.toFixed(2)})`);
                        this.onVisualShutter?.(category);
                    }
                    this.candidateGestureStartTime = null;
                }
            } else {
                this.activeCandidateGesture = 'none';
                this.candidateGestureStartTime = null;
            }

            return true;
        } catch (e) {
            this.trackedHandRoi = null;
            this.lastHandDetected = false;
            console.warn('[VisualPerceptionEngine] Hand landmark inference failed:', e);
            if (this.handUsingWebGpu && runEpoch === this.sessionEpoch) {
                console.warn('[VisualPerceptionEngine] Falling back HandLandmarks to WASM.');
                this.handUsingWebGpu = false;
                try { await handSession.release(); } catch {}
                if (runEpoch === this.sessionEpoch) {
                    const fallback = await this.createSessionWithFallback(HAND_LANDMARKS_MODEL_URL, 'HandLandmarks-224', true);
                    if (runEpoch === this.sessionEpoch) {
                        this.handSession = fallback?.session ?? null;
                    }
                }
            }
            return false;
        } finally {
            if (results) {
                for (const tensor of Object.values(results)) {
                    try { tensor?.dispose(); } catch {}
                }
            }
            if (inputTensor) {
                try { inputTensor.dispose(); } catch {}
            }
        }
    }

    /**
     * Runs MoveNet SinglePose Lightning (Apache-2.0) for upper-body presence & arm stretches,
     * and runs the 2-Stage MediaPipe Hand Detector + 21-Point Landmark tracker,
     * feeding articulated joint deltas into `WebcamSocialRealismTracker.computeBiologicalKeypointMotion`.
     */
    private async evaluatePoseAndHands(
        video: HTMLVideoElement,
        runEpoch: number,
        now: number
    ): Promise<void> {
        if (this.isPaused) return;
        const poseSession = this.poseSession;

        let fallbackWristSeed: HandRoiRect | null = null;
        let isGesturingUp = false;
        let headKeypointDelta = 0;
        let shoulderKeypointDelta = 0;
        let elbowKeypointDelta = 0;
        let wristKeypointDelta = 0;

        if (poseSession && this.poseCtx) {
            let inputTensor: ort.Tensor | null = null;
            let results: ort.InferenceSession.OnnxValueMapType | null = null;

            try {
                this.poseCtx.drawImage(video, 0, 0, POSE_INPUT_SIZE, POSE_INPUT_SIZE);
                const data = this.poseCtx.getImageData(0, 0, POSE_INPUT_SIZE, POSE_INPUT_SIZE).data;
                const planeSize = POSE_INPUT_SIZE * POSE_INPUT_SIZE;

                const meta = (poseSession as any).inputMetadata?.at?.(0);
                const inputType: string = meta?.type || 'int32';
                const defaultPoseShape = Array.of(1, POSE_INPUT_SIZE, POSE_INPUT_SIZE, 3);
                const rawShape: number[] = Array.isArray(meta?.shape) && meta.shape.length === 4
                    ? meta.shape
                    : defaultPoseShape;
                const isNchw = rawShape.at(1) === 3;
                const shape = isNchw
                    ? Array.of(1, 3, POSE_INPUT_SIZE, POSE_INPUT_SIZE)
                    : defaultPoseShape;

                if (inputType === 'int32') {
                    const buf = new Int32Array(3 * planeSize);
                    if (isNchw) {
                        for (let i = 0; i < planeSize; i++) {
                            const rgbaIdx = i * 4;
                            buf[i] = data[rgbaIdx];
                            buf[planeSize + i] = data[rgbaIdx + 1];
                            buf[planeSize * 2 + i] = data[rgbaIdx + 2];
                        }
                    } else {
                        for (let i = 0; i < planeSize; i++) {
                            const rgbaIdx = i * 4;
                            const dst = i * 3;
                            buf[dst] = data[rgbaIdx];
                            buf[dst + 1] = data[rgbaIdx + 1];
                            buf[dst + 2] = data[rgbaIdx + 2];
                        }
                    }
                    inputTensor = new ort.Tensor('int32', buf, shape);
                } else if (inputType === 'uint8') {
                    const buf = new Uint8Array(3 * planeSize);
                    if (isNchw) {
                        for (let i = 0; i < planeSize; i++) {
                            const rgbaIdx = i * 4;
                            buf[i] = data[rgbaIdx];
                            buf[planeSize + i] = data[rgbaIdx + 1];
                            buf[planeSize * 2 + i] = data[rgbaIdx + 2];
                        }
                    } else {
                        for (let i = 0; i < planeSize; i++) {
                            const rgbaIdx = i * 4;
                            const dst = i * 3;
                            buf[dst] = data[rgbaIdx];
                            buf[dst + 1] = data[rgbaIdx + 1];
                            buf[dst + 2] = data[rgbaIdx + 2];
                        }
                    }
                    inputTensor = new ort.Tensor('uint8', buf, shape);
                } else {
                    const buf = new Float32Array(3 * planeSize);
                    if (isNchw) {
                        for (let i = 0; i < planeSize; i++) {
                            const rgbaIdx = i * 4;
                            buf[i] = data[rgbaIdx] / 255;
                            buf[planeSize + i] = data[rgbaIdx + 1] / 255;
                            buf[planeSize * 2 + i] = data[rgbaIdx + 2] / 255;
                        }
                    } else {
                        for (let i = 0; i < planeSize; i++) {
                            const rgbaIdx = i * 4;
                            const dst = i * 3;
                            buf[dst] = data[rgbaIdx] / 255;
                            buf[dst + 1] = data[rgbaIdx + 1] / 255;
                            buf[dst + 2] = data[rgbaIdx + 2] / 255;
                        }
                    }
                    inputTensor = new ort.Tensor('float32', buf, shape);
                }

                const inputName = poseSession.inputNames.at(0) || 'input';
                results = await poseSession.run({ [inputName]: inputTensor });
                if (runEpoch !== this.sessionEpoch || this.isPaused) return;

                const outputName = poseSession.outputNames.at(0) || 'output_0';
                const outTensor = results[outputName] ?? Object.values(results).at(0);
                if (outTensor) {
                    const kps = outTensor.data as Float32Array;
                    if (kps.length >= 51) {
                        const noseY = kps.at(0) ?? 0;
                        const noseX = kps.at(1) ?? 0;
                        const noseScore = kps.at(2) ?? 0;
                        const lShoulderY = kps[5 * 3];
                        const lShoulderX = kps[5 * 3 + 1];
                        const lShoulderScore = kps[5 * 3 + 2];
                        const rShoulderY = kps[6 * 3];
                        const rShoulderX = kps[6 * 3 + 1];
                        const rShoulderScore = kps[6 * 3 + 2];
                        const lElbowY = kps[7 * 3];
                        const lElbowX = kps[7 * 3 + 1];
                        const lElbowScore = kps[7 * 3 + 2];
                        const rElbowY = kps[8 * 3];
                        const rElbowX = kps[8 * 3 + 1];
                        const rElbowScore = kps[8 * 3 + 2];
                        const lWristY = kps[9 * 3];
                        const lWristX = kps[9 * 3 + 1];
                        const lWristScore = kps[9 * 3 + 2];
                        const rWristY = kps[10 * 3];
                        const rWristX = kps[10 * 3 + 1];
                        const rWristScore = kps[10 * 3 + 2];

                        this.lastPoseDetected = noseScore > 0.32 || (lShoulderScore > 0.35 && rShoulderScore > 0.35);

                        // Extract joint positions for Johansson (1973) biological motion decomposition
                        const hasNose = noseScore > 0.25;
                        const hasLShoulder = lShoulderScore > 0.25;
                        const hasRShoulder = rShoulderScore > 0.25;
                        const hasTorso = hasLShoulder || hasRShoulder;
                        const torsoX = hasLShoulder && hasRShoulder
                            ? (lShoulderX + rShoulderX) * 0.5
                            : (hasLShoulder ? lShoulderX : rShoulderX);
                        const torsoY = hasLShoulder && hasRShoulder
                            ? (lShoulderY + rShoulderY) * 0.5
                            : (hasLShoulder ? lShoulderY : rShoulderY);

                        const currentJoints: PoseJointSnapshot = {
                            noseX,
                            noseY,
                            hasNose,
                            torsoX,
                            torsoY,
                            hasTorso,
                            lElbowX,
                            lElbowY,
                            hasLElbow: lElbowScore > 0.22,
                            rElbowX,
                            rElbowY,
                            hasRElbow: rElbowScore > 0.22,
                            lWristX,
                            lWristY,
                            hasLWrist: lWristScore > 0.22,
                            rWristX,
                            rWristY,
                            hasRWrist: rWristScore > 0.22,
                        };

                        if (this.previousPoseJoints) {
                            const prev = this.previousPoseJoints;
                            if (currentJoints.hasNose && prev.hasNose) {
                                headKeypointDelta = Math.hypot(
                                    currentJoints.noseX - prev.noseX,
                                    currentJoints.noseY - prev.noseY,
                                );
                            }
                            if (currentJoints.hasTorso && prev.hasTorso) {
                                shoulderKeypointDelta = Math.hypot(
                                    currentJoints.torsoX - prev.torsoX,
                                    currentJoints.torsoY - prev.torsoY,
                                );
                            }
                            const lEDelta = (currentJoints.hasLElbow && prev.hasLElbow)
                                ? Math.hypot(currentJoints.lElbowX - prev.lElbowX, currentJoints.lElbowY - prev.lElbowY)
                                : 0;
                            const rEDelta = (currentJoints.hasRElbow && prev.hasRElbow)
                                ? Math.hypot(currentJoints.rElbowX - prev.rElbowX, currentJoints.rElbowY - prev.rElbowY)
                                : 0;
                            elbowKeypointDelta = Math.max(lEDelta, rEDelta);

                            const lWDelta = (currentJoints.hasLWrist && prev.hasLWrist)
                                ? Math.hypot(currentJoints.lWristX - prev.lWristX, currentJoints.lWristY - prev.lWristY)
                                : 0;
                            const rWDelta = (currentJoints.hasRWrist && prev.hasRWrist)
                                ? Math.hypot(currentJoints.rWristX - prev.rWristX, currentJoints.rWristY - prev.rWristY)
                                : 0;
                            wristKeypointDelta = Math.max(lWDelta, rWDelta);
                        }
                        this.previousPoseJoints = currentJoints;

                        const lWristActive = lWristScore > 0.22;
                        const rWristActive = rWristScore > 0.22;
                        const anyWristVisible = lWristActive || rWristActive;

                        if (anyWristVisible) {
                            const useLeft = lWristActive && (!rWristActive || lWristY <= rWristY);
                            const wX = useLeft ? lWristX : rWristX;
                            const wY = useLeft ? lWristY : rWristY;
                            const eX = useLeft ? lElbowX : rElbowX;
                            const eY = useLeft ? lElbowY : rElbowY;
                            const hasElbow = (useLeft ? lElbowScore : rElbowScore) > 0.22;
                            const dirX = hasElbow ? (wX - eX) : 0;
                            const dirY = hasElbow ? (wY - eY) : -0.10;
                            const minSide = Math.min(video.videoWidth, video.videoHeight);

                            fallbackWristSeed = {
                                cxPx: (wX + dirX * 0.35) * video.videoWidth,
                                cyPx: (wY + dirY * 0.35) * video.videoHeight,
                                sizePx: Math.max(96, minSide * 0.42),
                            };
                        }

                        if (anyWristVisible && (hasNose || hasTorso)) {
                            let anchorY: number;
                            if (hasNose && hasTorso) {
                                anchorY = noseY + (torsoY - noseY) * 0.35;
                            } else if (hasNose) {
                                anchorY = noseY + 0.05;
                            } else {
                                anchorY = torsoY - 0.08;
                            }

                            isGesturingUp =
                                (lWristActive && lWristY < anchorY) ||
                                (rWristActive && rWristY < anchorY);
                        }
                    } else {
                        this.lastPoseDetected = false;
                        this.previousPoseJoints = null;
                    }
                } else {
                    this.lastPoseDetected = false;
                    this.previousPoseJoints = null;
                }
            } catch (e) {
                this.lastPoseDetected = false;
                this.previousPoseJoints = null;
                console.warn('[VisualPerceptionEngine] Pose inference failed:', e);
                if (this.poseUsingWebGpu && runEpoch === this.sessionEpoch) {
                    console.warn('[VisualPerceptionEngine] Falling back MoveNet to WASM.');
                    this.poseUsingWebGpu = false;
                    try { await poseSession.release(); } catch {}
                    if (runEpoch === this.sessionEpoch) {
                        const fallback = await this.createSessionWithFallback(POSE_MODEL_URL, 'MoveNet-Lightning', true);
                        if (runEpoch === this.sessionEpoch) {
                            this.poseSession = fallback?.session ?? null;
                        }
                    }
                }
            } finally {
                if (results) {
                    for (const tensor of Object.values(results)) {
                        try { tensor?.dispose(); } catch {}
                    }
                }
                if (inputTensor) {
                    try { inputTensor.dispose(); } catch {}
                }
            }
        } else {
            this.lastPoseDetected = false;
            this.previousPoseJoints = null;
        }

        if (runEpoch !== this.sessionEpoch || this.isPaused) return;

        // Run Full 2-Stage Hand Detector + 21-Point Landmark Tracker
        const handResolved = await this.evaluateTwoStageHandPipeline(video, fallbackWristSeed, runEpoch, now);

        if (runEpoch !== this.sessionEpoch || this.isPaused) return;

        // Law 19, 20 & 23: Johansson Biological Motion + Flash-Hogan Minimum-Jerk + Ekman-Friesen Leakage
        const handArticulation = handResolved ? this.currentHandGesture.fingerMotionDelta : 0;
        const bioEval = this.socialRealism.computeBiologicalKeypointMotion(
            headKeypointDelta,
            shoulderKeypointDelta,
            elbowKeypointDelta,
            wristKeypointDelta,
            handArticulation,
            this.previousBioVelocity,
        );
        this.previousBioVelocity = bioEval.nextVelocity;

        if (bioEval.bioMotion > 0.025) {
            const scaledBio = Math.min(1.5, bioEval.bioMotion * 1.4);
            this.lastMotionDelta = Math.max(this.lastMotionDelta, scaledBio);
            this.accumulatedMotion = Math.min(5.0, this.accumulatedMotion + scaledBio * 0.45);
        }

        // Fallback wrist_stretch shutter if an arm is raised high without a specific finger gesture
        if (isGesturingUp && (!handResolved || this.currentHandGesture.gesture === 'none')) {
            if (this.wristStretchStartTime === null) {
                this.wristStretchStartTime = now;
            } else if (now - this.wristStretchStartTime >= WRIST_STRETCH_HOLD_MS) {
                if (now - this.lastWristStretchTriggerAt > WRIST_STRETCH_COOLDOWN_MS) {
                    this.lastWristStretchTriggerAt = now;
                    console.log('[VisualPerceptionEngine] 📸 Wrist Gesture / Stretch Shutter Triggered');
                    this.onVisualShutter?.('wrist_stretch');
                }
                this.wristStretchStartTime = null;
            }
        } else {
            this.wristStretchStartTime = null;
        }
    }

    /**
     * Runs face detection, head motion, full-frame scene diff, eye-closure,
     * looming freeze, gaze aversion, eye contact, head nod/shake/lean-in,
     * 2-stage palm + 21-point hand/finger gesture detection, and wrist stretch detection.
     */
    async detectFromVideo(video: HTMLVideoElement): Promise<number> {
        if (this.isPaused) return -1;
        if (this.inferPromise) {
            return this.inferPromise;
        }

        if (!this.session && !this.loading) {
            await this.initialize();
        } else if (this.loading) {
            await this.loading;
        }

        const session = this.session;
        if (!session || this.isPaused) return -1;

        if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) return -1;

        this.ensureBuffers();
        if (!this.ctx || !this.inputBuffer) return -1;

        const runEpoch = this.sessionEpoch;

        const task = (async (): Promise<number> => {
            let inputTensor: ort.Tensor | null = null;
            let results: ort.InferenceSession.OnnxValueMapType | null = null;

            try {
                this.ctx!.drawImage(video, 0, 0, MODEL_INPUT_WIDTH, MODEL_INPUT_HEIGHT);
                const imageData = this.ctx!.getImageData(0, 0, MODEL_INPUT_WIDTH, MODEL_INPUT_HEIGHT).data;

                const planeSize = MODEL_INPUT_WIDTH * MODEL_INPUT_HEIGHT;
                const buf = this.inputBuffer!;

                for (let i = 0; i < planeSize; i++) {
                    const rgbaIdx = i * 4;
                    buf[i] = (imageData[rgbaIdx] - 127) / 128;
                    buf[planeSize + i] = (imageData[rgbaIdx + 1] - 127) / 128;
                    buf[planeSize * 2 + i] = (imageData[rgbaIdx + 2] - 127) / 128;
                }

                const inputName = session.inputNames.at(0) || 'input';
                const faceTensorDims = Array.of(1, 3, MODEL_INPUT_HEIGHT, MODEL_INPUT_WIDTH);
                inputTensor = new ort.Tensor('float32', buf, faceTensorDims);
                results = await session.run({ [inputName]: inputTensor });

                if (runEpoch !== this.sessionEpoch || this.isPaused) return -1;

                const scoresTensor = this.extractScoresTensor(results);
                const boxesTensor = this.extractBoxesTensor(results);
                if (!scoresTensor) return -1;

                const now = Date.now();
                const dtSec = this.lastTickAt > 0 ? Math.max(0.001, (now - this.lastTickAt) / 1000) : (this.intervalMs / 1000);
                this.lastTickAt = now;

                this.previousMotionDelta = this.lastMotionDelta;
                this.previousSceneLumaDiff = this.lastSceneLumaDiff;

                const scoresData = scoresTensor.data as Float32Array;
                let maxFaceProb = 0;
                let bestAnchorIdx = -1;
                for (let i = 1; i < scoresData.length; i += 2) {
                    const prob = scoresData[i];
                    if (prob > maxFaceProb) {
                        maxFaceProb = prob;
                        bestAnchorIdx = Math.floor(i / 2);
                    }
                }

                // ─── 1. FULL-FRAME VISUAL SCENE DELTA ───
                const stridePixels = 32;
                const sampleCount = Math.floor(planeSize / stridePixels);
                const currentLuma = new Float32Array(sampleCount);
                let lumaDiffSum = 0;

                for (let s = 0; s < sampleCount; s++) {
                    const rgbaIdx = s * stridePixels * 4;
                    const luma = (0.299 * imageData[rgbaIdx] + 0.587 * imageData[rgbaIdx + 1] + 0.114 * imageData[rgbaIdx + 2]) / 255;
                    currentLuma[s] = luma;
                    if (this.previousLumaSample && this.previousLumaSample.length === sampleCount) {
                        lumaDiffSum += Math.abs(luma - this.previousLumaSample[s]);
                    }
                }

                let meanLumaDiff = 0;
                let sceneDelta = 0;
                if (this.previousLumaSample && this.previousLumaSample.length === sampleCount) {
                    meanLumaDiff = lumaDiffSum / sampleCount;
                    sceneDelta = meanLumaDiff > 0.035 ? (meanLumaDiff - 0.035) * 6.0 : 0;
                }
                this.lastSceneLumaDiff = meanLumaDiff;

                // ─── 2. HEAD MOTION & CENTROID ACCUMULATOR ───
                const hadPreviousBox = this.previousBox !== null;
                let faceMotionDelta = 0;
                let faceBoxBounds: FaceBoxBounds | null = null;
                let faceBoxNorm: { cx: number; cy: number; area: number } | null = null;
                const faceDetected = Boolean(maxFaceProb >= this.probabilityThreshold && boxesTensor && bestAnchorIdx >= 0);

                if (faceDetected && boxesTensor) {
                    const boxesData = boxesTensor.data as Float32Array;
                    const bIdx = bestAnchorIdx * 4;
                    const px1 = Math.max(0, Math.min(1, boxesData[bIdx])) * MODEL_INPUT_WIDTH;
                    const py1 = Math.max(0, Math.min(1, boxesData[bIdx + 1])) * MODEL_INPUT_HEIGHT;
                    const px2 = Math.max(0, Math.min(1, boxesData[bIdx + 2])) * MODEL_INPUT_WIDTH;
                    const py2 = Math.max(0, Math.min(1, boxesData[bIdx + 3])) * MODEL_INPUT_HEIGHT;

                    faceBoxBounds = { x1: px1, y1: py1, x2: px2, y2: py2 };

                    const cx = (px1 + px2) / 2;
                    const cy = (py1 + py2) / 2;
                    const area = Math.max(0, (px2 - px1) * (py2 - py1));
                    faceBoxNorm = {
                        cx: cx / MODEL_INPUT_WIDTH,
                        cy: cy / MODEL_INPUT_HEIGHT,
                        area: area / (MODEL_INPUT_WIDTH * MODEL_INPUT_HEIGHT),
                    };

                    if (this.previousBox) {
                        const dx = (cx - this.previousBox.cx) / MODEL_INPUT_WIDTH;
                        const dy = (cy - this.previousBox.cy) / MODEL_INPUT_HEIGHT;
                        const dArea = Math.abs(area - this.previousBox.area) / (MODEL_INPUT_WIDTH * MODEL_INPUT_HEIGHT);
                        const dist = Math.sqrt(dx * dx + dy * dy);

                        const rawMotion = dist * 2.5 + dArea * 4.0;
                        faceMotionDelta = rawMotion > 0.02 ? rawMotion : 0;
                    }
                    this.previousBox = { cx, cy, area };
                } else {
                    this.previousBox = null;
                }

                const combinedMotionDelta = Math.max(faceMotionDelta, sceneDelta);
                const decayFactor = Math.pow(faceDetected ? 0.82 : 0.70, dtSec);
                if (combinedMotionDelta > 0) {
                    this.lastMotionDelta = combinedMotionDelta;
                    this.accumulatedMotion = Math.min(5.0, (this.accumulatedMotion * decayFactor) + combinedMotionDelta);
                } else {
                    this.lastMotionDelta = 0;
                    this.accumulatedMotion *= decayFactor;
                }

                // Record shift of movement before eye contact (ignores motionless staring & baseline init)
                const faceJustReappeared = !hadPreviousBox && faceDetected && this.lastDetectedStatus !== null;
                if (combinedMotionDelta >= EYE_CONTACT_MIN_SHIFT_DELTA || faceJustReappeared) {
                    this.lastMovementShiftAt = now;
                    this.eyeContactShiftConsumed = false;
                }

                // ─── 3. DOZING OFF SHUTTER (EYE CLOSURE) ───
                if (faceDetected && faceBoxBounds && faceMotionDelta < 0.06) {
                    const isEyesClosed = this.evaluateEyeClosure(imageData, faceBoxBounds);
                    if (isEyesClosed) {
                        if (this.eyesClosedStartTime === null) {
                            this.eyesClosedStartTime = now;
                        } else if (now - this.eyesClosedStartTime >= DOZING_OFF_SUSTAINED_MS) {
                            if (now - this.lastDozingOffTriggerAt > DOZING_OFF_COOLDOWN_MS) {
                                this.lastDozingOffTriggerAt = now;
                                console.log('[VisualPerceptionEngine] 📸 Dozing Off Shutter Triggered (Eyes Shut > 1.5s)');
                                this.onVisualShutter?.('dozing_off');
                            }
                            this.eyesClosedStartTime = null;
                        }
                    } else {
                        this.eyesClosedStartTime = null;
                    }
                } else {
                    this.eyesClosedStartTime = null;
                }

                // ─── 4. LOOMING FREEZE SHUTTER (SHOW-AND-TELL) ───
                this.evaluateLoomingFreeze(currentLuma, now, dtSec);

                // ─── 5. GAZE LOCK-AWAY & DIRECT EYE CONTACT SHUTTER ───
                if (faceDetected && faceBoxBounds && faceMotionDelta < 0.22) {
                    await this.evaluateGaze(video, faceBoxBounds, faceMotionDelta, runEpoch, now);
                } else {
                    this.gazeAwayStartTime = null;
                    this.eyeContactStartTime = null;
                    if (!faceDetected) {
                        this.currentGaze = { mode: 'unknown', yawDeg: 0, pitchDeg: 0, updatedAt: now };
                    }
                }

                // ─── 6. HEAD NOD, HEAD SHAKE & LEAN-IN SHUTTERS ───
                if (runEpoch === this.sessionEpoch && !this.isPaused) {
                    if (faceDetected && faceBoxNorm) {
                        this.evaluateHeadGesturesAndProximity(faceBoxNorm.cx, faceBoxNorm.cy, faceBoxNorm.area, now, dtSec);
                    } else {
                        this.leanInStartTime = null;
                        const lastSample = this.trajectoryBuffer.at(-1);
                        if (
                            lastSample &&
                            now - lastSample.timestamp > 1500
                        ) {
                            this.trajectoryBuffer = [];
                        }
                    }
                }

                // ─── 7. POSE + 2-STAGE FULL-FRAME PALM & 21-PT HAND/FINGER SHUTTERS ───
                if (runEpoch === this.sessionEpoch && !this.isPaused) {
                    await this.evaluatePoseAndHands(video, runEpoch, now);
                }

                // ─── 8. UPDATE UNIFIED FRONT-CAMERA SOCIAL REALISM SNAPSHOT & PUSH (LAWS 21–23) ───
                this.latestSocialSnapshot = this.socialRealism.updateGazeAndProxemics(
                    this.currentGaze.mode,
                    faceBoxNorm ? faceBoxNorm.area : null,
                    now,
                );
                syncLiveVisualRealismState({
                    accumulatedFaceMotion: this.accumulatedMotion,
                    gazeMode: this.currentGaze.mode,
                    gazeUpdatedAt: this.currentGaze.updatedAt,
                    webcamSnapshot: this.latestSocialSnapshot,
                });

                this.previousLumaSample = currentLuma;

                return maxFaceProb;
            } catch (e) {
                console.warn('[VisualPerceptionEngine] Inference failed:', e);
                if (this.usingWebGpu && runEpoch === this.sessionEpoch) {
                    console.warn('[VisualPerceptionEngine] Falling back UltraFace to WASM after WebGPU runtime failure.');
                    this.currentDevicePreference = 'cpu';
                    if (results) {
                        for (const tensor of Object.values(results)) {
                            try { tensor?.dispose(); } catch {}
                        }
                        results = null;
                    }
                    if (inputTensor) {
                        try { inputTensor.dispose(); } catch {}
                        inputTensor = null;
                    }
                    try { await session.release(); } catch {}
                    if (runEpoch === this.sessionEpoch) {
                        this.session = null;
                        this.usingWebGpu = false;
                    }
                }
                return -1;
            } finally {
                if (results) {
                    for (const tensor of Object.values(results)) {
                        try { tensor?.dispose(); } catch {}
                    }
                }
                if (inputTensor) {
                    try { inputTensor.dispose(); } catch {}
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

    async startMonitoring(options: FaceDetectionMonitorOptions): Promise<boolean> {
        const epoch = ++this.monitorEpoch;
        this.clearIdleTimer();

        if (this.tickTimer !== null) {
            clearTimeout(this.tickTimer);
            this.tickTimer = null;
        }

        this.getVideoElement = options.getVideoElement;
        this.onPresenceChange = options.onPresenceChange;
        this.onMotionSpike = options.onMotionSpike ?? null;
        this.onVisualShutter = options.onVisualShutter ?? null;
        this.intervalMs = resolveInterval(options.intervalMs);
        this.lastDetectedStatus = null;
        this.accumulatedMotion = 0;
        this.lastMotionDelta = 0;
        this.previousMotionDelta = 0;
        this.lastSceneLumaDiff = 0;
        this.previousSceneLumaDiff = 0;
        this.lastPoseDetected = false;
        this.lastHandDetected = false;
        this.lastTickAt = 0;
        this.previousBox = null;
        this.previousPoseJoints = null;
        this.previousBioVelocity = 0;
        this.socialRealism.reset();
        this.latestSocialSnapshot = { ...DEFAULT_WEBCAM_REALISM_SNAPSHOT };
        this.previousLumaSample = null;
        this.ambientLumaBaseline = null;
        this.currentGaze = { mode: 'unknown', yawDeg: 0, pitchDeg: 0, updatedAt: 0 };
        this.trackedHandRoi = null;
        this.currentHandGesture = { gesture: 'none', confidence: 0, fingerMotionDelta: 0, handedness: 'unknown', updatedAt: 0 };
        this.previousNormalizedFingerTips = null;
        this.wristTrajectoryBuffer = [];
        this.activeCandidateGesture = 'none';
        this.candidateGestureStartTime = null;
        this.fingerMovementStartTime = null;
        this.lastMovementShiftAt = 0;
        this.eyeContactShiftConsumed = true;
        this.trajectoryBuffer = [];
        this.baselineBoxArea = null;
        this.eyesClosedStartTime = null;
        this.loomingFreezeStartTime = null;
        this.gazeAwayStartTime = null;
        this.eyeContactStartTime = null;
        this.wristStretchStartTime = null;
        this.leanInStartTime = null;
        syncLiveVisualRealismState({
            accumulatedFaceMotion: 0,
            gazeMode: 'unknown',
            gazeUpdatedAt: 0,
            webcamSnapshot: this.latestSocialSnapshot,
        });

        if (options.devicePreference) {
            this.setDevicePreference(options.devicePreference);
        }

        this.monitoringActive = true;
        this.setStatus('loading');

        const loaded = await this.initialize();
        if (epoch !== this.monitorEpoch || !this.monitoringActive) {
            return false;
        }

        if (!loaded) {
            this.monitoringActive = false;
            this.setStatus('idle');
            return false;
        }

        this.setStatus('monitoring');
        this.scheduleNextTick(epoch, 0);
        return true;
    }

    updateMonitoringOptions(
        options: Partial<Pick<FaceDetectionMonitorOptions, 'intervalMs' | 'devicePreference' | 'getVideoElement' | 'onPresenceChange' | 'onMotionSpike' | 'onVisualShutter'>>
    ): void {
        if (options.getVideoElement) this.getVideoElement = options.getVideoElement;
        if (options.onPresenceChange) this.onPresenceChange = options.onPresenceChange;
        if (options.onMotionSpike !== undefined) this.onMotionSpike = options.onMotionSpike ?? null;
        if (options.onVisualShutter !== undefined) this.onVisualShutter = options.onVisualShutter ?? null;
        if (options.devicePreference !== undefined) this.setDevicePreference(options.devicePreference);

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

    stopMonitoring(scheduleIdleUnload = true): void {
        this.monitorEpoch++;
        this.monitoringActive = false;

        if (this.tickTimer !== null) {
            clearTimeout(this.tickTimer);
            this.tickTimer = null;
        }

        this.getVideoElement = null;
        this.onPresenceChange = null;
        this.onMotionSpike = null;
        this.onVisualShutter = null;
        this.lastDetectedStatus = null;
        this.accumulatedMotion = 0;
        this.lastMotionDelta = 0;
        this.previousMotionDelta = 0;
        this.lastSceneLumaDiff = 0;
        this.previousSceneLumaDiff = 0;
        this.lastPoseDetected = false;
        this.lastHandDetected = false;
        this.lastTickAt = 0;
        this.previousBox = null;
        this.previousPoseJoints = null;
        this.previousBioVelocity = 0;
        this.socialRealism.reset();
        this.latestSocialSnapshot = { ...DEFAULT_WEBCAM_REALISM_SNAPSHOT };
        this.previousLumaSample = null;
        this.ambientLumaBaseline = null;
        this.currentGaze = { mode: 'unknown', yawDeg: 0, pitchDeg: 0, updatedAt: 0 };
        this.trackedHandRoi = null;
        this.currentHandGesture = { gesture: 'none', confidence: 0, fingerMotionDelta: 0, handedness: 'unknown', updatedAt: 0 };
        this.previousNormalizedFingerTips = null;
        this.wristTrajectoryBuffer = [];
        this.activeCandidateGesture = 'none';
        this.candidateGestureStartTime = null;
        this.fingerMovementStartTime = null;
        this.lastMovementShiftAt = 0;
        this.eyeContactShiftConsumed = true;
        this.trajectoryBuffer = [];
        this.baselineBoxArea = null;
        this.eyesClosedStartTime = null;
        this.loomingFreezeStartTime = null;
        this.gazeAwayStartTime = null;
        this.eyeContactStartTime = null;
        this.wristStretchStartTime = null;
        this.leanInStartTime = null;
        syncLiveVisualRealismState({
            accumulatedFaceMotion: 0,
            gazeMode: 'unknown',
            gazeUpdatedAt: 0,
            webcamSnapshot: this.latestSocialSnapshot,
        });
        this.setStatus('idle');

        if (scheduleIdleUnload && this.session) {
            this.resetIdleTimer();
        }
    }

    resetBaseline(): void {
        this.lastDetectedStatus = null;
        this.accumulatedMotion = 0;
        this.lastMotionDelta = 0;
        this.previousMotionDelta = 0;
        this.lastSceneLumaDiff = 0;
        this.previousSceneLumaDiff = 0;
        this.lastPoseDetected = false;
        this.lastHandDetected = false;
        this.lastTickAt = 0;
        this.previousBox = null;
        this.previousPoseJoints = null;
        this.previousBioVelocity = 0;
        this.socialRealism.reset();
        this.latestSocialSnapshot = { ...DEFAULT_WEBCAM_REALISM_SNAPSHOT };
        this.previousLumaSample = null;
        this.ambientLumaBaseline = null;
        this.currentGaze = { mode: 'unknown', yawDeg: 0, pitchDeg: 0, updatedAt: 0 };
        this.trackedHandRoi = null;
        this.currentHandGesture = { gesture: 'none', confidence: 0, fingerMotionDelta: 0, handedness: 'unknown', updatedAt: 0 };
        this.previousNormalizedFingerTips = null;
        this.wristTrajectoryBuffer = [];
        this.activeCandidateGesture = 'none';
        this.candidateGestureStartTime = null;
        this.fingerMovementStartTime = null;
        this.lastMovementShiftAt = 0;
        this.eyeContactShiftConsumed = true;
        this.trajectoryBuffer = [];
        this.baselineBoxArea = null;
        this.eyesClosedStartTime = null;
        this.loomingFreezeStartTime = null;
        this.gazeAwayStartTime = null;
        this.eyeContactStartTime = null;
        this.wristStretchStartTime = null;
        this.leanInStartTime = null;
        syncLiveVisualRealismState({
            accumulatedFaceMotion: 0,
            gazeMode: 'unknown',
            gazeUpdatedAt: 0,
            webcamSnapshot: this.latestSocialSnapshot,
        });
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
                const video = await this.getVideoElement?.();
                if (!this.monitoringActive || epoch !== this.monitorEpoch || this.isPaused) return;

                if (video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
                    const maxFaceProb = await this.detectFromVideo(video);
                    if (!this.monitoringActive || epoch !== this.monitorEpoch || this.isPaused) return;

                    if (maxFaceProb >= 0) {
                        const isFaceDetected = maxFaceProb >= this.probabilityThreshold;
                        const isAnythingDetected =
                            isFaceDetected ||
                            (this.poseSession !== null && this.lastPoseDetected) ||
                            (this.handSession !== null && this.lastHandDetected);
                        const prevFrameHadMovement = this.previousMotionDelta > 0 || this.previousSceneLumaDiff > DEPARTURE_MIN_LUMA_DIFF;

                        if (this.lastDetectedStatus === null) {
                            this.lastDetectedStatus = isFaceDetected;
                        } else if (!this.lastDetectedStatus && isFaceDetected) {
                            this.lastDetectedStatus = true;
                            this.onPresenceChange?.(true, maxFaceProb);
                        } else if (this.lastDetectedStatus && !isAnythingDetected && prevFrameHadMovement) {
                            this.lastDetectedStatus = false;
                            this.onPresenceChange?.(false, maxFaceProb);
                        }

                        if (this.lastMotionDelta > 0 && this.accumulatedMotion > 0.1) {
                            this.onMotionSpike?.(this.accumulatedMotion);
                        }
                    }
                }
            }
        } catch (e) {
            console.warn('[VisualPerceptionEngine] Tick error:', e);
        } finally {
            if (this.monitoringActive && epoch === this.monitorEpoch) {
                const elapsed = performance.now() - tickStart;
                const nextDelay = Math.max(0, this.intervalMs - elapsed);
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

    getLastDetectedStatus(): boolean | null {
        return this.lastDetectedStatus;
    }

    isUsingWebGpu(): boolean {
        return this.usingWebGpu;
    }

    getError(): string | null {
        return this.loadError;
    }
}

export const visualPerceptionEngine = new VisualPerceptionEngine();