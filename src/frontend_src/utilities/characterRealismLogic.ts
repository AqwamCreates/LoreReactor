// src/frontend_src/utilities/characterRealismLogic.ts

import type {
    Character,
    InteractionData,
    HistoryMessage,
    ChatMessage,
    Location,
    Profile,
} from '../types';
import {
    getEffectiveInitiativeWeight,
    getEffectiveNameSensitivity,
    getNameMentionCount,
    getEffectiveSkipProbability,
    getEffectiveChatImpatienceSensitivity,
    getEffectiveMaximumChatStamina,
    getEffectiveMaximumActionStamina,
    getEffectiveChatStaminaRegenerationRate,
    getEffectiveActionStaminaRegenerationRate,
    getEffectiveVisualSensitivity,
    getEffectiveAudioSensitivity,
} from './characterLogic';
import { findLatestMessage, getCharacterTimelineInstances } from './messageLogic';
import {
    getCurrentLocationId,
    getCurrentLocation,
    getReachableLocations,
    isLocationOwner,
} from './locationLogic';
import {
    getPerspectiveMessageHistory,
    getLocationMessageHistory,
    normalizeTimelineId,
    getMaxCharacterTimelineId,
    getCharacterTimelineKey,
} from './timelineLogic';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';
import type {
    GazeMode,
    VisualShutterType,
} from '../services/VisualPerceptionEngine';
import type { ScreenShutterType } from '../services/ScreenPerceptionEngine';

// ─────────────────────────────────────────────────────────────────────────────
// 1. BIOPHYSICAL & PSYCHOPHYSICAL CONSTANTS (LAWS 1–23)
// ─────────────────────────────────────────────────────────────────────────────

/** Law 1: Fechner (1860) retinal dark-light floor Y_0 to preserve dark-mode IDE/terminal contrast */
const WEBER_DARK_LIGHT_FLOOR = 0.08;

/** Law 1: Stevens (1957) visual brightness/contrast compressive exponent (a ≈ 0.5) */
const STEVENS_VISUAL_EXPONENT = 0.5;

/** Law 1: Stevens (1957) acoustic sound pressure power-law exponent (a = 2/3) */
export const STEVENS_SOUND_PRESSURE_EXPONENT = 2 / 3;

/** Law 2: Duncan & Boynton (2003) V1 cortical magnification eccentricity falloff k_e */
const CORTICAL_MAGNIFICATION_K = 0.65;

/** Law 3: Itti & Koch (2000) 3x3 center-surround spatial pop-out gain */
const CENTER_SURROUND_POP_GAIN = 0.85;

/** Law 4: Carandini & Heeger (2012) divisive normalization semi-saturation constant sigma */
const DIVISIVE_NORM_SIGMA = 0.12;

/** Law 8: Beggs & Plenz (2003) 4-connected neuronal avalanche clustering gain */
const AVALANCHE_NEIGHBOR_GAIN = 0.35;

/** Law 10: Sirois & Mareschal (2002) per-tile neural habituation EMA decay */
const HABITUATION_DECAY = 0.88;
const HABITUATION_SUPPRESSION_MAX = 0.82;

/** Law 11: Posner & Cohen (1984) Inhibition of Return (IOR) decay */
const IOR_DECAY = 0.92;

/** Law 14: Stein & Meredith (1993) multisensory inverse-effectiveness coupling gamma */
const STEIN_MEREDITH_GAMMA = 1.35;

/** Law 15: Goffman (1978/1981) non-lexical "Response Cries" that broadcast social alignment */
export const GOFFMAN_RESPONSE_CRIES: ReadonlySet<string> = new Set([
    'sigh',
    'gasp',
    'pant',
    'yawn',
    'laughter',
    'giggle',
    'snicker',
    'chuckle',
    'crying',
    'groan',
    'grunt',
    'cough',
    'throat-clearing',
    'sneeze',
]);

// ─────────────────────────────────────────────────────────────────────────────
// 2. PASSIVE ONE-WAY SENSORY STATE STORE (ACYCLIC MEDIATOR)
// ─────────────────────────────────────────────────────────────────────────────

export interface WebcamRealismSnapshot {
    /** Graziano (2006) & Argyle-Dean (1965) proxemic looming factor */
    proxemicLoomingBoost: number;
    /** Senju & Csibra (2009) subcortical eye-contact ostensive trace [0..1] */
    ostensiveEyeContactTrace: number;
    /** Kendon (1967) & Bavelas (2002) gaze-turn yield window boost */
    kendonGazeWindowBoost: number;
    /** Ekman & Friesen (1969) distal hand-to-head nonverbal leakage boost */
    ekmanLeakageBoost: number;
}

export const DEFAULT_WEBCAM_REALISM_SNAPSHOT: WebcamRealismSnapshot = {
    proxemicLoomingBoost: 1.0,
    ostensiveEyeContactTrace: 0,
    kendonGazeWindowBoost: 1.0,
    ekmanLeakageBoost: 1.0,
};

interface LiveRealismSensoryState {
    gazeMode: GazeMode;
    gazeUpdatedAt: number;
    accumulatedFaceMotion: number;
    accumulatedScreenMotion: number;
    accumulatedAudio: number;
    webcamSnapshot: WebcamRealismSnapshot;
}

const liveRealismSensoryState: LiveRealismSensoryState = {
    gazeMode: 'unknown',
    gazeUpdatedAt: 0,
    accumulatedFaceMotion: 0,
    accumulatedScreenMotion: 0,
    accumulatedAudio: 0,
    webcamSnapshot: { ...DEFAULT_WEBCAM_REALISM_SNAPSHOT },
};

/**
 * One-way push from VisualPerceptionEngine so characterRealismLogic never imports VisualPerceptionEngine.
 */
export function syncLiveVisualRealismState(params: {
    accumulatedFaceMotion: number;
    gazeMode?: GazeMode;
    gazeUpdatedAt?: number;
    webcamSnapshot?: WebcamRealismSnapshot;
}): void {
    liveRealismSensoryState.accumulatedFaceMotion = Math.max(0, params.accumulatedFaceMotion);
    if (params.gazeMode !== undefined) {
        liveRealismSensoryState.gazeMode = params.gazeMode;
    }
    if (params.gazeUpdatedAt !== undefined) {
        liveRealismSensoryState.gazeUpdatedAt = params.gazeUpdatedAt;
    }
    if (params.webcamSnapshot !== undefined) {
        liveRealismSensoryState.webcamSnapshot = { ...params.webcamSnapshot };
    }
}

/**
 * One-way push from ScreenPerceptionEngine so characterRealismLogic never imports ScreenPerceptionEngine.
 */
export function syncLiveScreenRealismState(accumulatedScreenMotion: number): void {
    liveRealismSensoryState.accumulatedScreenMotion = Math.max(0, accumulatedScreenMotion);
}

/**
 * One-way push from AudioPerceptionEngine so characterRealismLogic never imports AudioPerceptionEngine.
 */
export function syncLiveAudioRealismState(accumulatedAudio: number): void {
    liveRealismSensoryState.accumulatedAudio = Math.max(0, accumulatedAudio);
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. SCREEN PERCEPTION REALISM STATE (32x18 Retinal/Cortical Grid- Laws 1–13)
// ─────────────────────────────────────────────────────────────────────────────

export interface ScreenRealismEvaluation {
    /** Normalized, surprise-weighted, habituation-filtered delta */
    effectiveDelta: number;
    /** Raw mean luma delta before cortical weighting */
    rawDelta: number;
    /** Fraction of tiles exceeding local Weber JND */
    activeTileRatio: number;
    /** True if full-field high-velocity scrolling/panning is occurring (Burr 1994) */
    isSaccadicPanning: boolean;
    /** Charnov (1976) Marginal Value Theorem patch exhaustion factor [1.0 .. 1.55] */
    patchExhaustionBoost: number;
    /** Detected event boundary shutter, if any */
    shutter: ScreenShutterType | null;
}

export class ScreenCorticalGridState {
    public readonly cols: number;
    public readonly rows: number;
    public readonly totalTiles: number;

    private prevLuma: Float32Array | null = null;
    private prevPrevLuma: Float32Array | null = null;
    private meanLuma: Float32Array;
    private varLuma: Float32Array;
    private habituation: Float32Array;
    private iorTrace: Float32Array;
    private eccentricityWeights: Float32Array;
    private tileExcitationScratch: Float32Array;
    private activeMaskScratch: Uint8Array;

    private burstPeakVelocity = 0;
    private activeBurstTicks = 0;
    private quietSettleTicks = 0;
    private lastShutterAt = 0;
    private patchEnteredAt = Date.now();

    constructor(cols = 32, rows = 18) {
        this.cols = cols;
        this.rows = rows;
        this.totalTiles = cols * rows;

        this.meanLuma = new Float32Array(this.totalTiles);
        this.varLuma = new Float32Array(this.totalTiles).fill(0.002);
        this.habituation = new Float32Array(this.totalTiles);
        this.iorTrace = new Float32Array(this.totalTiles);
        this.eccentricityWeights = new Float32Array(this.totalTiles);
        this.tileExcitationScratch = new Float32Array(this.totalTiles);
        this.activeMaskScratch = new Uint8Array(this.totalTiles);

        this.precomputeCorticalMagnification();
    }

    private precomputeCorticalMagnification(): void {
        const halfC = (this.cols - 1) * 0.5;
        const halfR = (this.rows - 1) * 0.5;
        for (let r = 0; r < this.rows; r++) {
            const dy = (r - halfR * 1.05) / halfR;
            for (let c = 0; c < this.cols; c++) {
                const dx = (c - halfC) / halfC;
                const eccentricity = Math.hypot(dx, dy);
                this.eccentricityWeights[r * this.cols + c] =
                    1 / (1 + CORTICAL_MAGNIFICATION_K * eccentricity);
            }
        }
    }

    public reset(): void {
        this.prevLuma = null;
        this.prevPrevLuma = null;
        this.meanLuma.fill(0);
        this.varLuma.fill(0.002);
        this.habituation.fill(0);
        this.iorTrace.fill(0);
        this.burstPeakVelocity = 0;
        this.activeBurstTicks = 0;
        this.quietSettleTicks = 0;
        this.patchEnteredAt = Date.now();
    }

    public evaluateFrame(
        currentLuma: Float32Array,
        now: number,
        shutterCooldownMs = 3500,
    ): ScreenRealismEvaluation {
        if (!this.prevLuma || this.prevLuma.length !== this.totalTiles) {
            this.prevLuma = new Float32Array(currentLuma);
            this.meanLuma.set(currentLuma);
            this.patchEnteredAt = now;
            return {
                effectiveDelta: 0,
                rawDelta: 0,
                activeTileRatio: 0,
                isSaccadicPanning: false,
                patchExhaustionBoost: 1.0,
                shutter: null,
            };
        }

        let rawDeltaSum = 0;
        let activeTileCount = 0;
        const hasPrevPrev = this.prevPrevLuma !== null;

        for (let i = 0; i < this.totalTiles; i++) {
            const yNow = currentLuma[i];
            const yPrev = this.prevLuma[i];
            const rawDiff = Math.abs(yNow - yPrev);
            rawDeltaSum += rawDiff;

            // Law 1: Weber-Fechner & Stevens' Power Law
            const localBg = Math.max(WEBER_DARK_LIGHT_FLOOR, 0.5 * (yNow + yPrev));
            const weberDelta = rawDiff / localBg;
            const stevensSalience = Math.pow(weberDelta, STEVENS_VISUAL_EXPONENT);

            // Law 6 & 7: Itti-Baldi Bayesian Surprise ("Wows") & Friston Precision Weighting
            const mu = this.meanLuma[i];
            const sigmaSq = this.varLuma[i];
            const predError = yNow - mu;
            const wowSurprise = Math.min(
                4.0,
                (predError * predError) / (2 * (sigmaSq + 0.0015)),
            );

            this.meanLuma[i] = mu + 0.12 * predError;
            this.varLuma[i] = 0.88 * sigmaSq + 0.12 * (predError * predError);

            // Law 15: Seifert (2005) Thermodynamic Irreversibility (suppress 2-state A <-> B cursor/GIF loops)
            let irreversibilityFactor = 1.0;
            if (hasPrevPrev && rawDiff > 0.015) {
                const yPrev2 = this.prevPrevLuma![i];
                const diffFromTwoAgo = Math.abs(yNow - yPrev2);
                if (diffFromTwoAgo < rawDiff * 0.35) {
                    irreversibilityFactor = 0.2;
                }
            }

            // Law 10: Sirois & Mareschal (2002) Per-Tile Neural Habituation
            const isTileActive = weberDelta > 0.085;
            const prevHab = this.habituation[i];
            const noveltyFactor = 1 - HABITUATION_SUPPRESSION_MAX * prevHab;
            this.habituation[i] =
                HABITUATION_DECAY * prevHab + (1 - HABITUATION_DECAY) * (isTileActive ? 1 : 0);

            // Law 11: Posner (1984) Inhibition of Return (IOR)
            const ior = this.iorTrace[i];
            this.iorTrace[i] = ior * IOR_DECAY;
            const iorFactor = 1 - 0.5 * ior;

            if (isTileActive) {
                this.activeMaskScratch[i] = 1;
                activeTileCount++;
                this.tileExcitationScratch[i] =
                    stevensSalience *
                    (0.5 + 0.5 * Math.sqrt(wowSurprise)) *
                    irreversibilityFactor *
                    noveltyFactor *
                    iorFactor *
                    this.eccentricityWeights[i];
            } else {
                this.activeMaskScratch[i] = 0;
                this.tileExcitationScratch[i] = 0;
            }
        }

        // Pass 2: Law 3 (Itti-Koch Center-Surround Pop-Out) & Law 8 (Beggs-Plenz 4-Connected Avalanche)
        let pooledExcitation = 0;
        const cols = this.cols;
        const rows = this.rows;

        for (let r = 0; r < rows; r++) {
            const rowOffset = r * cols;
            for (let c = 0; c < cols; c++) {
                const idx = rowOffset + c;
                const centerExc = this.tileExcitationScratch[idx];
                if (centerExc <= 0) continue;

                let activeNeighbors4 = 0;
                if (r > 0 && this.activeMaskScratch[idx - cols]) activeNeighbors4++;
                if (r < rows - 1 && this.activeMaskScratch[idx + cols]) activeNeighbors4++;
                if (c > 0 && this.activeMaskScratch[idx - 1]) activeNeighbors4++;
                if (c < cols - 1 && this.activeMaskScratch[idx + 1]) activeNeighbors4++;

                let surroundSum = 0;
                let surroundCount = 0;
                for (let dr = -1; dr <= 1; dr++) {
                    const nr = r + dr;
                    if (nr < 0 || nr >= rows) continue;
                    for (let dc = -1; dc <= 1; dc++) {
                        if (dr === 0 && dc === 0) continue;
                        const nc = c + dc;
                        if (nc < 0 || nc >= cols) continue;
                        surroundSum += this.tileExcitationScratch[nr * cols + nc];
                        surroundCount++;
                    }
                }
                const surroundMean = surroundCount > 0 ? surroundSum / surroundCount : 0;
                const popOut = Math.max(0, centerExc - surroundMean);

                const avalancheMultiplier = 1 + AVALANCHE_NEIGHBOR_GAIN * activeNeighbors4;
                const combinedTile =
                    (centerExc + CENTER_SURROUND_POP_GAIN * popOut) * avalancheMultiplier;

                pooledExcitation += combinedTile;
            }
        }

        if (!this.prevPrevLuma) {
            this.prevPrevLuma = new Float32Array(this.prevLuma);
        } else {
            this.prevPrevLuma.set(this.prevLuma);
        }
        this.prevLuma.set(currentLuma);

        const rawDelta = rawDeltaSum / this.totalTiles;
        const activeTileRatio = activeTileCount / this.totalTiles;
        const meanExcitation = pooledExcitation / this.totalTiles;

        // Law 4: Carandini & Heeger (2012) Divisive Normalization
        const normalizedSalience =
            meanExcitation > 0
                ? meanExcitation / (DIVISIVE_NORM_SIGMA + meanExcitation)
                : 0;

        // Law 12: Charnov (1976) Marginal Value Theorem
        const patchDwellSec = Math.max(0, (now - this.patchEnteredAt) / 1000);
        const patchExhaustionBoost = 1 + 0.55 * (1 - Math.exp(-patchDwellSec / 45));

        // Law 9 & 13: Burr (1994) Magnocellular Panning Suppression & Lee (1976) Tau-Dot Settle
        const isSceneJump = activeTileRatio >= 0.42 && rawDelta >= 0.085;
        const isSaccadicPanning =
            !isSceneJump && activeTileRatio >= 0.55 && this.activeBurstTicks >= 2;

        let shutter: ScreenShutterType | null = null;
        const canFireShutter = now - this.lastShutterAt >= shutterCooldownMs;

        if (isSceneJump) {
            this.patchEnteredAt = now;
            this.burstPeakVelocity = 0;
            this.activeBurstTicks = 0;
            this.quietSettleTicks = 0;
            if (canFireShutter) {
                shutter = 'screen_scene_change';
                this.lastShutterAt = now;
                this.stampInhibitionOfReturn();
            }
        } else if (activeTileRatio >= 0.045 || normalizedSalience >= 0.08) {
            this.activeBurstTicks++;
            this.quietSettleTicks = 0;
            if (normalizedSalience > this.burstPeakVelocity) {
                this.burstPeakVelocity = normalizedSalience;
            }
        } else if (this.activeBurstTicks >= 2 && this.burstPeakVelocity >= 0.1) {
            this.quietSettleTicks++;
            if (this.quietSettleTicks >= 2) {
                if (canFireShutter) {
                    shutter = 'screen_activity_settle';
                    this.lastShutterAt = now;
                    this.stampInhibitionOfReturn();
                }
                this.activeBurstTicks = 0;
                this.burstPeakVelocity = 0;
                this.quietSettleTicks = 0;
            }
        } else {
            this.activeBurstTicks = 0;
            this.burstPeakVelocity = 0;
            this.quietSettleTicks = 0;
        }

        const panningFilter = isSaccadicPanning ? 0.35 : 1.0;

        return {
            effectiveDelta: normalizedSalience * panningFilter,
            rawDelta,
            activeTileRatio,
            isSaccadicPanning,
            patchExhaustionBoost,
            shutter,
        };
    }

    private stampInhibitionOfReturn(): void {
        for (let i = 0; i < this.totalTiles; i++) {
            if (this.activeMaskScratch[i]) {
                this.iorTrace[i] = Math.min(1.0, this.iorTrace[i] + 0.65);
            }
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. FRONT-CAMERA (WEBCAM) SOCIAL KINEMATICS & PROXEMICS REALISM (LAWS 19–23)
// ─────────────────────────────────────────────────────────────────────────────

export class WebcamSocialRealismTracker {
    private baselineFaceArea = 0;
    private prevFaceArea = 0;
    private ostensiveEyeTrace = 0;
    private lastEyeUpdateAt = 0;
    private lastGazeMode: GazeMode = 'neutral';
    private gazeAvertedSince = 0;
    private kendonWindowUntil = 0;
    private lastHeadVelocity = 0;
    private lastHandVelocity = 0;

    public reset(): void {
        this.baselineFaceArea = 0;
        this.prevFaceArea = 0;
        this.ostensiveEyeTrace = 0;
        this.lastEyeUpdateAt = 0;
        this.lastGazeMode = 'neutral';
        this.gazeAvertedSince = 0;
        this.kendonWindowUntil = 0;
        this.lastHeadVelocity = 0;
        this.lastHandVelocity = 0;
    }

    /**
     * Law 19 & 20: Johansson (1973) Torso-Relative Biological Motion Decomposition
     * & Flash-Hogan (1985) Minimum-Jerk Smoothness Filter.
     */
    public computeBiologicalKeypointMotion(
        headDelta: number,
        shoulderDelta: number,
        elbowDelta: number,
        wristDelta: number,
        handDelta: number,
        prevVelocity: number,
    ): { bioMotion: number; nextVelocity: number; leakageRatio: number } {
        const relHead = Math.max(0, headDelta - shoulderDelta * 0.75);
        const relElbow = Math.max(0, elbowDelta - shoulderDelta * 0.8);
        const relWrist = Math.max(0, wristDelta - elbowDelta * 0.7);
        const distalHand = Math.max(relWrist, handDelta);

        const rawBio =
            shoulderDelta * 0.4 +
            relHead * 1.8 +
            relElbow * 1.4 +
            distalHand * 2.2;

        const jerkDelta = Math.abs(rawBio - prevVelocity);
        const smoothnessGain =
            prevVelocity > 0.02 && rawBio > 0.02
                ? 1.25
                : jerkDelta > rawBio * 0.85
                  ? 0.55
                  : 1.0;

        const bioMotion = rawBio * smoothnessGain;

        this.lastHeadVelocity = 0.7 * this.lastHeadVelocity + 0.3 * relHead;
        this.lastHandVelocity = 0.7 * this.lastHandVelocity + 0.3 * distalHand;

        const leakageRatio =
            this.lastHandVelocity / (this.lastHeadVelocity + 0.025);

        return {
            bioMotion,
            nextVelocity: rawBio,
            leakageRatio,
        };
    }

    public updateGazeAndProxemics(
        gazeMode: GazeMode,
        faceBoxAreaRatio: number | null,
        now: number,
    ): WebcamRealismSnapshot {
        const dtSec =
            this.lastEyeUpdateAt > 0
                ? Math.max(0, (now - this.lastEyeUpdateAt) / 1000)
                : 0;
        this.lastEyeUpdateAt = now;

        if (gazeMode === 'eye_contact') {
            this.ostensiveEyeTrace = 1.0;
            if (
                (this.lastGazeMode === 'looking_away' ||
                    this.lastGazeMode === 'looking_down') &&
                this.gazeAvertedSince > 0 &&
                now - this.gazeAvertedSince >= 1200
            ) {
                this.kendonWindowUntil = now + 3000;
            }
            this.gazeAvertedSince = 0;
        } else {
            this.ostensiveEyeTrace *= Math.exp(-dtSec / 3.5);
            if (this.ostensiveEyeTrace < 0.01) this.ostensiveEyeTrace = 0;
            if (
                gazeMode === 'looking_away' ||
                gazeMode === 'looking_down'
            ) {
                if (this.gazeAvertedSince === 0) {
                    this.gazeAvertedSince = now;
                }
            }
        }
        this.lastGazeMode = gazeMode;

        let proxemicLoomingBoost = 1.0;
        if (faceBoxAreaRatio && faceBoxAreaRatio > 0) {
            if (this.baselineFaceArea <= 0) {
                this.baselineFaceArea = faceBoxAreaRatio;
            } else {
                this.baselineFaceArea =
                    0.96 * this.baselineFaceArea + 0.04 * faceBoxAreaRatio;
            }
            const areaRatio = faceBoxAreaRatio / Math.max(0.005, this.baselineFaceArea);
            const expansionRate = Math.max(0, faceBoxAreaRatio - this.prevFaceArea);
            this.prevFaceArea = faceBoxAreaRatio;

            const peripersonalExp = Math.exp(
                Math.max(-0.25, Math.min(0.65, (areaRatio - 1) * 0.6)),
            );
            const argyleDeanSynergy =
                gazeMode === 'eye_contact' && expansionRate > 0
                    ? 1 + Math.min(0.5, expansionRate * 8)
                    : 1.0;
            proxemicLoomingBoost = peripersonalExp * argyleDeanSynergy;
        }

        const kendonGazeWindowBoost = now < this.kendonWindowUntil ? 1.45 : 1.0;
        const ratio =
            this.lastHandVelocity / (this.lastHeadVelocity + 0.025);
        const ekmanLeakageBoost =
            ratio > 1.5 ? 1 + Math.min(0.45, (ratio - 1.5) * 0.15) : 1.0;

        return {
            proxemicLoomingBoost,
            ostensiveEyeContactTrace: this.ostensiveEyeTrace,
            kendonGazeWindowBoost,
            ekmanLeakageBoost,
        };
    }

    public getSnapshot(now = Date.now()): WebcamRealismSnapshot {
        const kendonGazeWindowBoost = now < this.kendonWindowUntil ? 1.45 : 1.0;
        const ratio =
            this.lastHandVelocity / (this.lastHeadVelocity + 0.025);
        const ekmanLeakageBoost =
            ratio > 1.5 ? 1 + Math.min(0.45, (ratio - 1.5) * 0.15) : 1.0;
        return {
            proxemicLoomingBoost: 1.0,
            ostensiveEyeContactTrace: this.ostensiveEyeTrace,
            kendonGazeWindowBoost,
            ekmanLeakageBoost,
        };
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. MULTISENSORY FUSION, FLOW PROTECTION & ORNSTEIN-UHLENBECK ACCUMULATOR
// ─────────────────────────────────────────────────────────────────────────────

export interface MultimodalSensoryContext {
    gazeMode: GazeMode;
    isFreshGaze: boolean;
    hasScreenshotPerception: boolean;
    accumulatedFaceMotion: number;
    accumulatedScreenMotion: number;
    accumulatedAudio: number;
    webcamSnapshot?: WebcamRealismSnapshot;
}

export function computeCharacterRealismSensoryBoost(
    character: Character,
    profile: Profile | undefined,
    ctx: MultimodalSensoryContext,
): number {
    let gazeFaceMultiplier = 1.0;
    let gazeAudioMultiplier = 1.0;
    let gazeScreenMultiplier = 1.0;

    if (ctx.isFreshGaze) {
        if (ctx.gazeMode === 'eye_contact') {
            gazeFaceMultiplier = 1.65;
            gazeAudioMultiplier = 1.5;
            gazeScreenMultiplier = 1.45;
        } else if (ctx.gazeMode === 'looking_down') {
            gazeFaceMultiplier = 0.35;
            gazeAudioMultiplier = ctx.hasScreenshotPerception ? 1.0 : 0.5;
            gazeScreenMultiplier = 1.15;
        } else if (ctx.gazeMode === 'looking_away') {
            gazeFaceMultiplier = 0.6;
            gazeAudioMultiplier = 0.7;
            gazeScreenMultiplier = 0.75;
        }
    }

    const visualSensitivity = Math.max(0, getEffectiveVisualSensitivity(character, profile));
    const audioSensitivity = Math.max(0, getEffectiveAudioSensitivity(character, profile));

    const snap = ctx.webcamSnapshot;
    const webcamSocialMultiplier = snap
        ? snap.proxemicLoomingBoost *
          snap.kendonGazeWindowBoost *
          snap.ekmanLeakageBoost *
          (1 + 0.5 * snap.ostensiveEyeContactTrace)
        : 1.0;

    const visualDrive =
        (ctx.accumulatedFaceMotion * gazeFaceMultiplier * webcamSocialMultiplier +
            (ctx.hasScreenshotPerception
                ? ctx.accumulatedScreenMotion * gazeScreenMultiplier
                : 0)) *
        visualSensitivity;

    const audioDrive = ctx.accumulatedAudio * gazeAudioMultiplier * audioSensitivity;

    const rV = Math.log1p(Math.max(0, visualDrive));
    const rA = Math.log1p(Math.max(0, audioDrive));

    // Law 14: Stein & Meredith (1993) Principle of Inverse Effectiveness
    const superadditiveSynergy =
        rV > 0 && rA > 0
            ? STEIN_MEREDITH_GAMMA * ((rV * rA) / (1 + rV + rA))
            : 0;

    return 1 + rV + rA + superadditiveSynergy;
}

export function computeRealismEventSensoryPoints(params: {
    modality:
        | 'face_presence'
        | 'face_motion'
        | 'visual_shutter'
        | 'screen_delta'
        | 'screen_shutter'
        | 'audio_spike';
    basePoints: number;
    observerSensitivity: number;
    gazeMode: GazeMode;
    isFreshGaze: boolean;
    hasScreenshotPerception: boolean;
    accumulatedScreenMotion: number;
    accumulatedAudio: number;
    isSaccadicPanning?: boolean;
    detectedAudioEvent?: string;
    shutterType?: VisualShutterType | ScreenShutterType;
    webcamSnapshot?: WebcamRealismSnapshot;
}): number {
    const {
        modality,
        basePoints,
        observerSensitivity,
        gazeMode,
        isFreshGaze,
        hasScreenshotPerception,
        accumulatedScreenMotion,
        accumulatedAudio,
        isSaccadicPanning,
        detectedAudioEvent,
        webcamSnapshot,
    } = params;

    let multiplier = 1.0;

    if (webcamSnapshot) {
        multiplier *=
            webcamSnapshot.proxemicLoomingBoost *
            webcamSnapshot.kendonGazeWindowBoost *
            (1 + 0.45 * webcamSnapshot.ostensiveEyeContactTrace);
    }

    // Tomasello (2005) Triadic Joint Attention (looking from active screen to camera)
    if (
        hasScreenshotPerception &&
        accumulatedScreenMotion > 0.08 &&
        isFreshGaze &&
        gazeMode === 'eye_contact'
    ) {
        multiplier *= 1.45;
    }

    // Horvitz & Apacible (2003) / Iqbal & Bailey (2006) Flow-State Protection
    if (modality === 'screen_delta') {
        if (isSaccadicPanning) {
            multiplier *= 0.35;
        } else if (isFreshGaze && gazeMode === 'looking_down' && accumulatedAudio <= 0.05) {
            multiplier *= 0.72;
        }
    } else if (modality === 'screen_shutter') {
        multiplier *= 1.25;
    }

    // Goffman (1981) "Response Cries" + Stein & Meredith (1993) Superadditivity
    if (modality === 'audio_spike' && detectedAudioEvent) {
        const isResponseCry = GOFFMAN_RESPONSE_CRIES.has(detectedAudioEvent);
        if (isResponseCry && hasScreenshotPerception && accumulatedScreenMotion > 0.05) {
            const v = Math.min(2.0, accumulatedScreenMotion);
            const a = Math.min(2.0, basePoints);
            const inverseEffectivenessBoost =
                1 + STEIN_MEREDITH_GAMMA * ((v * a) / (1 + v + a));
            multiplier *= 1.35 * inverseEffectivenessBoost;
        }
    }

    if (modality === 'screen_delta' || modality === 'screen_shutter') {
        if (accumulatedAudio > 0.1) {
            const v = Math.min(2.0, basePoints);
            const a = Math.min(2.0, accumulatedAudio);
            multiplier *= 1 + STEIN_MEREDITH_GAMMA * ((v * a) / (1 + v + a));
        }
    }

    return Math.max(0, basePoints * observerSensitivity * multiplier);
}

export function stepOrnsteinUhlenbeckSensoryScore(params: {
    prevScore: number;
    elapsedSec: number;
    tauSec: number;
    driftPoints: number;
    effectiveThreshold: number;
    timeSinceLastTurnSec: number;
}): { nextScore: number; effectiveThresholdWithHawkes: number } {
    const {
        prevScore,
        elapsedSec,
        tauSec,
        driftPoints,
        effectiveThreshold,
        timeSinceLastTurnSec,
    } = params;

    const decayed =
        prevScore > 0 && elapsedSec > 0
            ? prevScore * Math.exp(-elapsedSec / Math.max(1, tauSec))
            : prevScore;

    // Benzi (1981) & Moss (2004) Stochastic Resonance
    let stochasticResonanceNoise = 0;
    if (driftPoints > 0.05) {
        const u1 = Math.max(1e-7, Math.random());
        const u2 = Math.random();
        const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
        const proximityToThreshold = Math.exp(
            -Math.abs(effectiveThreshold - (decayed + driftPoints)),
        );
        stochasticResonanceNoise =
            0.06 *
            proximityToThreshold *
            Math.min(1, Math.sqrt(Math.max(0.05, elapsedSec))) *
            z;
    }

    const nextScore = Math.max(
        0,
        decayed + Math.max(0, driftPoints) + stochasticResonanceNoise,
    );

    // Hawkes (1971) Self-Exciting Conversational Burst Memory
    const hawkesExcitation =
        timeSinceLastTurnSec > 2 && timeSinceLastTurnSec < 30
            ? 0.15 * Math.exp(-(timeSinceLastTurnSec - 2) / 12)
            : 0;
    const effectiveThresholdWithHawkes = Math.max(
        0.75,
        effectiveThreshold * (1 - hawkesExcitation),
    );

    return {
        nextScore,
        effectiveThresholdWithHawkes,
    };
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. ALLOSTASIS, STAMINA, TURN LOTTERY & AUTONOMOUS PACING
// ─────────────────────────────────────────────────────────────────────────────

function hasText(msg: HistoryMessage): msg is ChatMessage {
    return msg.messageType === 'chat' || msg.messageType === 'whisper';
}

function isSameActorMessage(
    msg: HistoryMessage,
    characterId: string,
    timelineId?: number,
): boolean {
    if (msg.character.id !== characterId) return false;
    return normalizeTimelineId(msg.timelineId) === normalizeTimelineId(timelineId);
}

function isCoLocatedWithProtagonist(
    character: Character,
    data: InteractionData,
    timelineId?: number,
): boolean {
    const hasLocations = Boolean(data.locations && data.locations.length > 0);
    const protagIds = data.protagonistIds || [];
    if (!hasLocations || protagIds.length === 0) return true;

    const charLocId = getCurrentLocationId(data, character, timelineId);
    if (charLocId === undefined) return false;

    return protagIds.some(pId => {
        const p = data.participants.find(part => part.id === pId);
        if (!p) return false;
        const pMaxTimeline = getMaxCharacterTimelineId(data, p.id);
        return getCurrentLocationId(data, p, pMaxTimeline) === charLocId;
    });
}

/**
 * Law 18: Barrett & Simmons (2015) EPIC Allostasis & Borbély (1982) Process S
 * Computes live read-only chat stamina ratio (including passive elapsed regen).
 */
export function getLiveChatStaminaRatio(
    character: Character,
    data: InteractionData,
    timelineId?: number,
): number {
    const profile = data.profile;
    const maxChat = getEffectiveMaximumChatStamina(character, profile);
    if (maxChat <= 0 || maxChat === Number.POSITIVE_INFINITY) {
        return 1.0;
    }

    const latest = findLatestMessage(data, character, undefined, timelineId);
    const savedChat = latest?.message?.remainingChatStamina ?? maxChat;
    const { chatRegen } = computeModulatedStaminaRegenationAmounts(
        character,
        data,
        timelineId,
    );
    const liveChat = Math.min(maxChat, Math.max(0, savedChat + chatRegen));

    return liveChat / maxChat;
}

/**
 * Reads directly from the passive `liveRealismSensoryState` pushed by the perception engines,
 * gated strictly by `profile.enableVisualPerception`, `profile.enableScreenPerception`, and `profile.enableAudioPerception`.
 */
function getRealTimeSensoryBoost(
    character: Character,
    data: InteractionData,
    timelineId?: number,
): number {
    const profile = data.profile;
    if (!profile?.realTimeMode) return 1;
    if (!isCoLocatedWithProtagonist(character, data, timelineId)) return 1;

    const enableVisual = Boolean(profile.enableVisualPerception);
    const enableScreen = Boolean(profile.enableScreenPerception);
    const enableAudio = Boolean(profile.enableAudioPerception);

    if (!enableVisual && !enableScreen && !enableAudio) return 1;

    const isFreshGaze =
        enableVisual &&
        liveRealismSensoryState.gazeUpdatedAt > 0 &&
        Date.now() - liveRealismSensoryState.gazeUpdatedAt <= 5000;

    return computeCharacterRealismSensoryBoost(character, profile, {
        gazeMode: enableVisual ? liveRealismSensoryState.gazeMode : 'unknown',
        isFreshGaze,
        hasScreenshotPerception: enableScreen,
        accumulatedFaceMotion: enableVisual ? liveRealismSensoryState.accumulatedFaceMotion : 0,
        accumulatedScreenMotion: enableScreen ? liveRealismSensoryState.accumulatedScreenMotion : 0,
        accumulatedAudio: enableAudio ? liveRealismSensoryState.accumulatedAudio : 0,
        webcamSnapshot: enableVisual ? liveRealismSensoryState.webcamSnapshot : undefined,
    });
}

export function countParagraphs(text: string): number {
    if (!text) return 0;
    return (text.match(/\n\n/g) || []).length + 1;
}

export function getTurnsSinceLastSpoken(
    history: HistoryMessage[],
    characterId: string,
    timelineId?: number,
): number {
    let turns = 0;
    for (let i = history.length - 1; i >= 0; i--) {
        const msg = history[i];
        if (!hasText(msg)) continue;
        if (isSameActorMessage(msg, characterId, timelineId)) return turns;
        turns++;
    }
    return turns;
}

export function getConsecutiveTurnsByCharacter(
    history: HistoryMessage[],
    characterId: string,
    timelineId?: number,
): number {
    let count = 0;
    for (let i = history.length - 1; i >= 0; i--) {
        if (isSameActorMessage(history[i], characterId, timelineId)) {
            count++;
        } else {
            break;
        }
    }
    return count;
}

export function getTimeSinceLastActionMs(
    data: InteractionData,
    character: Character,
    timelineId?: number,
): number {
    const latest = findLatestMessage(data, character, undefined, timelineId);
    if (!latest) return Number.POSITIVE_INFINITY;
    const stamp =
        latest.message.firstCreatedTimestamp || latest.message.lastUpdatedTimestamp;
    return Math.max(0, Date.now() - stamp);
}

export function getParticipationMomentum(
    history: HistoryMessage[],
    charId: string,
    timelineId?: number,
): number {
    let recentWeight = 0;
    let totalWeight = 0;
    for (let i = history.length - 1; i >= 0; i--) {
        const age = history.length - 1 - i;
        const decay = 1 / (1 + age);
        totalWeight += decay;
        if (isSameActorMessage(history[i], charId, timelineId)) recentWeight += decay;
    }
    return totalWeight === 0 ? 1 : recentWeight / totalWeight;
}

export function getLocalInitiativeRank(
    character: Character,
    data: InteractionData,
    timelineId?: number,
): number {
    const targetTimeline =
        timelineId !== undefined
            ? normalizeTimelineId(timelineId)
            : getMaxCharacterTimelineId(data, character.id);
    const charLocId = getCurrentLocationId(data, character, targetTimeline);
    if (!charLocId) return 1;

    const allInstances = getCharacterTimelineInstances(data);
    const coLocated = allInstances.filter(inst => {
        if (inst.character.id === character.id && inst.timelineId === targetTimeline)
            return false;
        const pLocId = getCurrentLocationId(data, inst.character, inst.timelineId);
        return pLocId === charLocId;
    });

    if (coLocated.length === 0) return 1;

    const locObj = getCurrentLocation(data, character, targetTimeline);
    const instanceKey = getCharacterTimelineKey(character.id, targetTimeline);
    let exclusivityBoost = 0;
    if (locObj?.characterIdBindings && locObj.characterIdBindings.length > 0) {
        const totalParticipants = data.participants.length + 1;
        const boundCount = locObj.characterIdBindings.length;
        const exclusivity = 1 - boundCount / totalParticipants;
        if (
            locObj.characterIdBindings.includes(instanceKey) ||
            locObj.characterIdBindings.includes(character.id)
        ) {
            exclusivityBoost = exclusivity;
        }
    }

    if (isLocationOwner(character, locObj, targetTimeline)) {
        const totalParticipants = data.participants.length + 1;
        const ownerCount = locObj?.ownerIdBindings?.length ?? 0;
        const ownerExclusivity =
            ownerCount > 0 ? 1 - ownerCount / totalParticipants : 0;
        exclusivityBoost = Math.max(exclusivityBoost, ownerExclusivity);
    }

    const charInit = getEffectiveInitiativeWeight(character, data.profile);
    let outrankedBy = 0;
    for (const other of coLocated) {
        if (getEffectiveInitiativeWeight(other.character, data.profile) > charInit)
            outrankedBy++;
    }

    return 1 / (1 + outrankedBy * (1 - exclusivityBoost));
}

export function computeGlobalScore(
    character: Character,
    data: InteractionData,
    timelineId?: number,
): number {
    const profile = data.profile;
    const resolvedTimeline =
        timelineId !== undefined
            ? normalizeTimelineId(timelineId)
            : getMaxCharacterTimelineId(data, character.id);
    const latest = findLatestMessage(data, character, undefined, resolvedTimeline);
    const lastMsg = latest?.message;

    const maxAction = getEffectiveMaximumActionStamina(character, profile);
    const maxChat = getEffectiveMaximumChatStamina(character, profile);
    const remainingAction = lastMsg?.remainingActionStamina ?? maxAction;
    const remainingChat = lastMsg?.remainingChatStamina ?? maxChat;

    const maxTotal = maxAction + maxChat;
    const staminaRatio =
        maxTotal <= 0 || maxTotal === Number.POSITIVE_INFINITY
            ? 1.0
            : Math.max(0, (remainingAction + remainingChat) / maxTotal);

    if (staminaRatio <= 0) return 0;

    const baseInitiative = getEffectiveInitiativeWeight(character, profile);
    const localRank = getLocalInitiativeRank(character, data, resolvedTimeline);
    const localChatMsgs = getPerspectiveMessageHistory(
        data,
        character,
        characterExternalTextMessageTypes,
        undefined,
        resolvedTimeline,
    );
    const momentum = getParticipationMomentum(
        localChatMsgs,
        character.id,
        resolvedTimeline,
    );
    const effectiveInitiative = baseInitiative * localRank * (1 + momentum);

    const timeSince = getTimeSinceLastActionMs(data, character, resolvedTimeline);
    const timeMultiplier = 1 + Math.log1p(timeSince / 1000);

    const sensoryBoost = getRealTimeSensoryBoost(character, data, resolvedTimeline);

    return staminaRatio * effectiveInitiative * timeMultiplier * sensoryBoost;
}

export function computeChatScore(
    character: Character,
    data: InteractionData,
    timelineId?: number,
): number {
    const profile = data.profile;
    const resolvedTimeline =
        timelineId !== undefined
            ? normalizeTimelineId(timelineId)
            : getMaxCharacterTimelineId(data, character.id);
    const latest = findLatestMessage(data, character, undefined, resolvedTimeline);
    const lastMsg = latest?.message;

    const maxChat = getEffectiveMaximumChatStamina(character, profile);
    const remainingChat = lastMsg?.remainingChatStamina ?? maxChat;

    if (
        maxChat > 0 &&
        maxChat !== Number.POSITIVE_INFINITY &&
        remainingChat <= 0
    ) {
        return 0;
    }

    const rawStaminaRatio =
        maxChat <= 0 || maxChat === Number.POSITIVE_INFINITY
            ? 1.0
            : Math.max(0, Math.min(1, remainingChat / maxChat));

    const staminaWillingness = Math.pow(rawStaminaRatio, 1.5);

    const thread = getPerspectiveMessageHistory(
        data,
        character,
        characterExternalTextMessageTypes,
        undefined,
        resolvedTimeline,
    );
    const consecutiveTurns = getConsecutiveTurnsByCharacter(
        thread,
        character.id,
        resolvedTimeline,
    );
    const impatience = getEffectiveChatImpatienceSensitivity(character, profile);
    const monologueResistance = 0.8 + impatience * 0.4;
    const monologueFatigue =
        1 / (1 + (consecutiveTurns * 1.5) / monologueResistance);

    const baseInitiative = getEffectiveInitiativeWeight(character, profile);
    const localRank = getLocalInitiativeRank(character, data, resolvedTimeline);
    const localChatMsgs = getPerspectiveMessageHistory(
        data,
        character,
        characterExternalTextMessageTypes,
        undefined,
        resolvedTimeline,
    );
    const momentum = getParticipationMomentum(
        localChatMsgs,
        character.id,
        resolvedTimeline,
    );
    const effectiveInitiative = baseInitiative * localRank * (1 + momentum);

    const timeSince = getTimeSinceLastActionMs(data, character, resolvedTimeline);
    const timeMultiplier = 1 + Math.log1p(timeSince / 1000);

    const turnsSince = getTurnsSinceLastSpoken(
        localChatMsgs,
        character.id,
        resolvedTimeline,
    );

    const charLocId = getCurrentLocationId(data, character, resolvedTimeline);
    let localActivityDensity = 0;

    if (charLocId) {
        const locHistory = getLocationMessageHistory(data, charLocId, characterExternalTextMessageTypes);
        for (let i = locHistory.length - 1; i >= 0; i--) {
            const msg = locHistory[i];
            if (!hasText(msg)) continue;
            if (isSameActorMessage(msg, character.id, resolvedTimeline)) continue;
            const age = locHistory.length - 1 - i;
            localActivityDensity += 1 / (1 + age);
        }
    }

    const patienceBoost = Math.log1p(localActivityDensity);
    const effectiveImpatience = impatience / (1 + patienceBoost);
    const compressedImpatience =
        1 + Math.log1p((turnsSince + 0.5) * effectiveImpatience);

    const mentionCount = getNameMentionCount(character, data, resolvedTimeline);
    const nameSensitivity = getEffectiveNameSensitivity(character, profile);
    const nameMentionBoost = 1 + Math.log1p(mentionCount * nameSensitivity);

    const sensoryEngagementBoost = getRealTimeSensoryBoost(
        character,
        data,
        resolvedTimeline,
    );

    return (
        staminaWillingness *
        monologueFatigue *
        effectiveInitiative *
        timeMultiplier *
        compressedImpatience *
        nameMentionBoost *
        sensoryEngagementBoost
    );
}

export function computeActionScore(
    character: Character,
    data: InteractionData,
    triggeringMessageText?: string,
    timelineId?: number,
): number {
    const profile = data.profile;
    const resolvedTimeline =
        timelineId !== undefined
            ? normalizeTimelineId(timelineId)
            : getMaxCharacterTimelineId(data, character.id);
    const latest = findLatestMessage(data, character, undefined, resolvedTimeline);
    const lastMsg = latest?.message;

    const maxAction = getEffectiveMaximumActionStamina(character, profile);
    const remainingAction = lastMsg?.remainingActionStamina ?? maxAction;

    if (
        maxAction > 0 &&
        maxAction !== Number.POSITIVE_INFINITY &&
        remainingAction <= 0
    ) {
        return 0;
    }

    const staminaRatio =
        maxAction <= 0 || maxAction === Number.POSITIVE_INFINITY
            ? 1.0
            : remainingAction / maxAction;

    const baseInitiative = getEffectiveInitiativeWeight(character, profile);
    const localRank = getLocalInitiativeRank(character, data, resolvedTimeline);
    const localChatMsgs = getPerspectiveMessageHistory(
        data,
        character,
        characterExternalTextMessageTypes,
        undefined,
        resolvedTimeline,
    );
    const momentum = getParticipationMomentum(
        localChatMsgs,
        character.id,
        resolvedTimeline,
    );
    const effectiveInitiative = baseInitiative * localRank * (1 + momentum);

    const timeSince = getTimeSinceLastActionMs(data, character, resolvedTimeline);
    const timeMultiplier = 1 + Math.log1p(timeSince / 1000);

    const moverLocId = getCurrentLocationId(data, character, resolvedTimeline);
    const reachable = getReachableLocations(
        data.locations || [],
        moverLocId,
        triggeringMessageText,
    );
    const totalLocs = data.locations?.length ?? 1;
    const reachabilitySignal = Math.log1p(reachable.length) / Math.log1p(totalLocs);

    return (
        staminaRatio *
        effectiveInitiative *
        timeMultiplier *
        (0.5 + reachabilitySignal)
    );
}

export function weightedSample<T>(
    pool: { item: T; weight: number }[],
): T | null {
    if (pool.length === 0) return null;

    const cleanWeights = pool.map(e =>
        Number.isNaN(e.weight) ? 0 : Math.max(0, e.weight),
    );

    const infiniteIndices: number[] = [];
    for (let i = 0; i < cleanWeights.length; i++) {
        if (cleanWeights[i] === Number.POSITIVE_INFINITY) {
            infiniteIndices.push(i);
        }
    }
    if (infiniteIndices.length > 0) {
        return pool[
            infiniteIndices[Math.floor(Math.random() * infiniteIndices.length)]
        ].item;
    }

    let weights = cleanWeights;
    let totalWeight = weights.reduce((sum, w) => sum + w, 0);
    if (!Number.isFinite(totalWeight)) {
        const maxW = Math.max(...weights);
        weights = weights.map(w => w / maxW);
        totalWeight = weights.reduce((sum, w) => sum + w, 0);
    }
    if (totalWeight <= 0) return pool[pool.length - 1].item;

    let roll = Math.random() * totalWeight;
    for (let i = 0; i < pool.length; i++) {
        roll -= weights[i];
        if (roll <= 0) return pool[i].item;
    }
    return pool[pool.length - 1].item;
}

export function computeModulatedStaminaRegenationAmounts(
    character: Character,
    data: InteractionData,
    timelineId?: number,
): { chatRegen: number; actionRegen: number } {
    const profile = data.profile;
    const maxChat = getEffectiveMaximumChatStamina(character, profile);
    const maxAction = getEffectiveMaximumActionStamina(character, profile);
    const latest = findLatestMessage(data, character, undefined, timelineId);
    const lastMsg = latest?.message;

    if (!lastMsg) {
        return {
            chatRegen: Math.max(1, maxChat),
            actionRegen: Math.max(1, maxAction),
        };
    }

    const stamp =
        lastMsg.firstCreatedTimestamp || lastMsg.lastUpdatedTimestamp;
    const elapsedSeconds = Math.max(0, (Date.now() - stamp) / 1000);

    if (elapsedSeconds <= 0) {
        return { chatRegen: 0, actionRegen: 0 };
    }

    const baseChatRate = getEffectiveChatStaminaRegenerationRate(character, profile);
    const baseActionRate = getEffectiveActionStaminaRegenerationRate(
        character,
        profile,
    );

    const currentLocation = getCurrentLocation(data, character, timelineId);
    const chatMultiplier =
        currentLocation?.chatStaminaRegenerationRateMultiplier ?? 1;
    const actionMultiplier =
        currentLocation?.actionStaminaRegenerationRateMultiplier ?? 1;

    const effectiveChatRate = baseChatRate * chatMultiplier;
    const effectiveActionRate = baseActionRate * actionMultiplier;

    return {
        chatRegen: elapsedSeconds * effectiveChatRate,
        actionRegen: elapsedSeconds * effectiveActionRate,
    };
}

export function computeEffectiveSkip(
    character: Character,
    data: InteractionData,
    triggeringMessageText?: string,
    timelineId?: number,
): number {
    const profile = data.profile;
    const resolvedTimeline =
        timelineId !== undefined
            ? normalizeTimelineId(timelineId)
            : getMaxCharacterTimelineId(data, character.id);
    const baseSkip = getEffectiveSkipProbability(character, profile);

    const maxChat = getEffectiveMaximumChatStamina(character, profile);
    const latest = findLatestMessage(data, character, undefined, resolvedTimeline);
    const lastMsg = latest?.message;
    const currentChat = lastMsg?.remainingChatStamina ?? maxChat;
    const staminaRatio = maxChat > 0 ? currentChat / maxChat : 1;

    const thread = getPerspectiveMessageHistory(
        data,
        character,
        characterExternalTextMessageTypes,
        undefined,
        resolvedTimeline,
    );
    const consecutiveTurns = getConsecutiveTurnsByCharacter(
        thread,
        character.id,
        resolvedTimeline,
    );
    const monologuePause =
        consecutiveTurns > 0 ? Math.min(0.55, consecutiveTurns * 0.25) : 0;

    const depletion = staminaRatio < 0.25 ? (0.25 - staminaRatio) * 1.5 : 0;

    const winnerLocId = getCurrentLocationId(data, character, resolvedTimeline);
    const instanceKey = getCharacterTimelineKey(character.id, resolvedTimeline);
    let weightedEscapeValue = 0;
    if (winnerLocId && data.locations) {
        const reachable = getReachableLocations(
            data.locations,
            winnerLocId,
            triggeringMessageText,
        );
        for (const location of reachable) {
            const charWeight =
                location.characterWeights?.[instanceKey] ??
                location.characterWeights?.[character.id];
            const weight =
                charWeight !== undefined ? charWeight : (location.globalWeight ?? 0);
            weightedEscapeValue += Math.max(0, weight);
        }
    }
    const escapeModifier = Math.min(0.2, Math.log1p(weightedEscapeValue) * 0.05);

    const impatience = getEffectiveChatImpatienceSensitivity(character, profile);
    const patienceModifier = (1 - impatience) * 0.25;

    return Math.min(
        0.85,
        Math.max(
            0,
            baseSkip + depletion + monologuePause + escapeModifier + patienceModifier,
        ),
    );
}

// ─── Sleep / Unconsciousness Wake Mechanics ─────────────────────────────────

const SLEEP_DEPTH_HALF_SATURATION = 4;
export const SLEEP_PERCEPTION_SALIENCE_THRESHOLD = 2.0;

export function computeUnconsciousDepth(remainingTurns: number): number {
    if (remainingTurns <= 0) return 0;
    return remainingTurns / (remainingTurns + SLEEP_DEPTH_HALF_SATURATION);
}

/** Live combined stamina ratio (saved + elapsed regen), read-only. */
export function getLiveTotalStaminaRatio(
    character: Character,
    data: InteractionData,
    timelineId?: number,
): number {
    const profile = data.profile;
    const maxChat = getEffectiveMaximumChatStamina(character, profile);
    const maxAction = getEffectiveMaximumActionStamina(character, profile);
    const maxTotal = maxChat + maxAction;
    if (maxTotal <= 0 || maxTotal === Number.POSITIVE_INFINITY) return 1;
    const latest = findLatestMessage(data, character, undefined, timelineId)?.message;
    const savedChat = latest?.remainingChatStamina ?? maxChat;
    const savedAction = latest?.remainingActionStamina ?? maxAction;
    const { chatRegen, actionRegen } = computeModulatedStaminaRegenationAmounts(character, data, timelineId);
    const liveChat = Math.min(maxChat, Math.max(0, savedChat + chatRegen));
    const liveAction = Math.min(maxAction, Math.max(0, savedAction + actionRegen));
    return Math.max(0, Math.min(1, (liveChat + liveAction) / maxTotal));
}

/** Probability of STAYING asleep this turn (natural channel). 0 at full pools. */
export function computeEffectiveWakeSkip(
    character: Character,
    data: InteractionData,
    remainingTurns: number,
    timelineId?: number,
): number {
    const r = getLiveTotalStaminaRatio(character, data, timelineId);
    if (r >= 1) return 0;
    const depth = computeUnconsciousDepth(remainingTurns);
    const baseSkip = Math.max(0, getEffectiveSkipProbability(character, data.profile));
    return Math.max(0, Math.min(1, (1 - r) * (1 + depth + baseSkip)));
}

interface SleepStimulusCategory { weight: number; pattern: RegExp }
const SLEEP_STIMULUS_CATEGORIES: readonly SleepStimulusCategory[] = [
    { weight: 3.0, pattern: /\b(?:wake(?:s|d|n)?(?:\s+up)?|waking(?:\s+up)?|awake(?:n(?:s|ed|ing)?)?|rise\s+and\s+shine|get\s+up|bangun(?:kan)?|kejut(?:kan)?|jaga)\b/i },
    { weight: 2.5, pattern: /\b(?:shake[sd]?|shaking|slap(?:s|ped)?|kick(?:s|ed)?|punch(?:es|ed)?|poke[sd]?|prod(?:s|ded)?|hurt(?:s|ing)?|pain(?:ful)?|sting(?:s|ing)?|sakit|tampar|sepak|tumbuk|cubit)\b/i },
    { weight: 2.0, pattern: /\b(?:loud(?:ly|er)?|nois(?:y|e)|shout(?:s|ed|ing)?|scream(?:s|ed|ing)?|bang(?:s|ed)?|crash(?:es|ed)?|slam(?:s|med)?|boom|thunder|explosion|alarm|siren|roar(?:s|ed)?|blar(?:e|ing)|deafening|bising|jerit|menjerit|dentuman|letupan|loceng)\b/i },
    { weight: 1.6, pattern: /\b(?:smoke|smok(?:y|ing)|burning|stench|stink(?:s|ing)?|reek(?:s|ing)?|pungent|rotten|acrid|gas(?:oline)?|bau|busuk|hangus|asap)\b/i },
    { weight: 1.2, pattern: /\b(?:hot|heat|scorching|freezing|cold|icy|itch(?:y|es)?|uncomfortable|wet|damp|soaked|numb|panas|sejuk|gatal|basah|lembap)\b/i },
    // Compact high-impact CJK / ES set (wake-intent + loud/pain only)
    { weight: 3.0, pattern: /醒来|醒醒|起床|叫醒|起きて|目覚め|despierta|despiértate|levántate/ },
    { weight: 2.0, pattern: /大声|吵|尖叫|爆炸|警报|うるさい|爆発|サイレン|grito|ruido|explosión|sirena/ },
];

/** Pure, deterministic keyword salience (perception exemption + stimulus gate). */
export function computeSleepStimulusSalience(text: string): number {
    if (!text) return 0;
    const normalized = text.replace(/[\u2018\u2019\u02BC`\u00B4]/g, "'").replace(/\s+/g, ' ');
    let best = 0;
    for (const { weight, pattern } of SLEEP_STIMULUS_CATEGORIES) {
        if (pattern.test(normalized)) best = Math.max(best, weight);
    }
    return best;
}

/** Stimulus-channel wake probability, optionally modulated by a DM posterior. */
export function computeStimulusWakeProbability(
    character: Character,
    data: InteractionData,
    remainingTurns: number,
    stimulusScore: number,
    dmWakeProb?: number,
    timelineId?: number,
): number {
    if (stimulusScore <= 0) return 0;
    const lightness = 1 - computeUnconsciousDepth(remainingTurns);
    const audioSens = Math.max(0, getEffectiveAudioSensitivity(character, data.profile));
    const nameSens = Math.max(0, getEffectiveNameSensitivity(character, data.profile));
    const nameDrive = getNameMentionCount(character, data, timelineId) * nameSens;
    const statWake = (stimulusScore * (0.5 + 0.5 * audioSens) + nameDrive) * lightness;
    let prob = statWake / (statWake + 2);
    if (dmWakeProb !== undefined) {
        const dm = Math.max(0.01, Math.min(0.99, dmWakeProb));
        const odds = (prob / Math.max(1e-6, 1 - prob)) * (dm / (1 - dm));
        prob = odds / (1 + odds);
    }
    return Math.max(0, Math.min(1, prob));
}

/** Heuristic resistance to an explicit `sedative wake` from another character. */
export function computeWakeResistanceProbability(
    character: Character,
    data: InteractionData,
    remainingTurns: number,
    timelineId?: number,
): number {
    const depth = computeUnconsciousDepth(remainingTurns);
    const baseSkip = Math.max(0, getEffectiveSkipProbability(character, data.profile));
    const r = getLiveTotalStaminaRatio(character, data, timelineId);
    return Math.max(0, Math.min(0.9, depth * (0.5 + 0.5 * baseSkip) * (1.25 - 0.5 * r)));
}

/**
 * Law 18c: Zajonc (1965) Social Drive Audience Scaling
 */
export function computeChatStaminaConsumptionCost(
    speaker: Character,
    data: InteractionData,
    paragraphs: number,
    timelineId?: number,
): number {
    if (paragraphs <= 0) return 0;

    const hasLocations = data.locations && data.locations.length > 0;
    const allInstances = getCharacterTimelineInstances(data);
    const targetTimeline =
        timelineId !== undefined
            ? normalizeTimelineId(timelineId)
            : getMaxCharacterTimelineId(data, speaker.id);
    let coLocatedCount: number;

    if (!hasLocations) {
        coLocatedCount = Math.max(
            1,
            allInstances.filter(
                inst =>
                    !(
                        inst.character.id === speaker.id &&
                        inst.timelineId === targetTimeline
                    ),
            ).length,
        );
    } else {
        const speakerLocId = getCurrentLocationId(data, speaker, targetTimeline);
        coLocatedCount = speakerLocId
            ? Math.max(
                  1,
                  allInstances.filter(
                      inst =>
                          !(
                              inst.character.id === speaker.id &&
                              inst.timelineId === targetTimeline
                          ) &&
                          getCurrentLocationId(
                              data,
                              inst.character,
                              inst.timelineId,
                          ) === speakerLocId,
                  ).length,
              )
            : 1;
    }

    return Math.max(1, Math.round(paragraphs * 0.5 * Math.sqrt(coLocatedCount)));
}

export function computeMovementCost(
    fromId: string,
    toId: string,
    locations: Location[],
): number {
    if (fromId === toId) return 0;
    const fromLoc = locations.find(l => l.id === fromId);
    const distance = fromLoc?.locationIdDistances?.[toId];
    if (!distance) return 1;
    return distance;
}

export function computeAutonomousTickDelay(
    character: Character,
    data: InteractionData,
    timelineId?: number,
): number {
    const profile = data.profile;
    const resolvedTimeline =
        timelineId !== undefined
            ? normalizeTimelineId(timelineId)
            : getMaxCharacterTimelineId(data, character.id);

    const baseInterval =
        profile?.autonomousInteractionIntervalMs &&
        profile.autonomousInteractionIntervalMs > 0
            ? profile.autonomousInteractionIntervalMs
            : 1000;

    const initiative = Math.max(0.1, getEffectiveInitiativeWeight(character, profile));
    const impatience = Math.max(
        0,
        getEffectiveChatImpatienceSensitivity(character, profile),
    );

    const impatienceFactor = (1 + Math.log1p(1)) / (1 + Math.log1p(impatience));

    const mentionCount = getNameMentionCount(character, data, resolvedTimeline);
    const nameSensitivity = getEffectiveNameSensitivity(character, profile);
    const nameMentionBoost = 1 + Math.log1p(mentionCount * nameSensitivity * 2);
    const nameFactor = 1 / nameMentionBoost;

    const sensoryBoost = getRealTimeSensoryBoost(character, data, resolvedTimeline);
    const sensoryFactor = 1 / sensoryBoost;

    const thread = getPerspectiveMessageHistory(
        data,
        character,
        characterExternalTextMessageTypes,
        undefined,
        resolvedTimeline,
    );
    const consecutiveTurns = getConsecutiveTurnsByCharacter(
        thread,
        character.id,
        resolvedTimeline,
    );
    const cadenceHesitation = 1 + consecutiveTurns * 0.4;

    const humanJitter = 0.85 + Math.random() * 0.3;

    const minFloor = Math.max(400, baseInterval * 0.3);
    const maxBaseCeiling = baseInterval * 4;
    const clampedBaseDelay = Math.max(
        minFloor,
        Math.min(
            maxBaseCeiling,
            (baseInterval / initiative) *
                impatienceFactor *
                nameFactor *
                sensoryFactor,
        ),
    );

    return Math.max(minFloor, clampedBaseDelay * cadenceHesitation * humanJitter);
}

/**
 * Bayesian competing floor-yield vs. floor-hold probability during user voice barge-in.
 */
export function computeBargeInInterruptProbability(params: {
    speaker: Character;
    data: InteractionData;
    timelineId?: number;
    gazeMode: GazeMode;
    isFreshGaze: boolean;
    hasScreenshotPerception: boolean;
    yieldDmProb: number;
    holdDmProb: number;
}): number {
    const {
        speaker,
        data,
        timelineId,
        gazeMode,
        isFreshGaze,
        hasScreenshotPerception,
        yieldDmProb,
        holdDmProb,
    } = params;

    const profile = data.profile;
    const audioSensitivity = Math.max(
        0,
        getEffectiveAudioSensitivity(speaker, profile),
    );
    if (audioSensitivity <= 0) return 0;

    let gazeAudioMultiplier = 1.0;
    if (isFreshGaze) {
        if (gazeMode === 'eye_contact') gazeAudioMultiplier = 1.5;
        else if (gazeMode === 'looking_down')
            gazeAudioMultiplier = hasScreenshotPerception ? 1.0 : 0.5;
        else if (gazeMode === 'looking_away') gazeAudioMultiplier = 0.7;
    }

    const skipProb = Math.max(0, getEffectiveSkipProbability(speaker, profile));
    const yieldStatWeight = audioSensitivity * gazeAudioMultiplier * (1 + skipProb);

    const staminaRatio = getLiveChatStaminaRatio(speaker, data, timelineId);
    const initiative = Math.max(0, getEffectiveInitiativeWeight(speaker, profile));
    const localRank = getLocalInitiativeRank(speaker, data, timelineId);
    const impatience = Math.max(
        0,
        getEffectiveChatImpatienceSensitivity(speaker, profile),
    );

    const thread = getPerspectiveMessageHistory(
        data,
        speaker,
        characterExternalTextMessageTypes,
        undefined,
        timelineId,
    );
    const consecutiveTurns = getConsecutiveTurnsByCharacter(
        thread,
        speaker.id,
        timelineId,
    );

    const holdStatWeight =
        staminaRatio *
        initiative *
        localRank *
        ((1 + impatience) / (1 + consecutiveTurns));

    const totalYieldWeight = yieldStatWeight * yieldDmProb;
    const totalHoldWeight = holdStatWeight * holdDmProb;
    const denominator = totalYieldWeight + totalHoldWeight;
    if (denominator <= 0) return 0;

    return Math.max(0, Math.min(1, totalYieldWeight / denominator));
}