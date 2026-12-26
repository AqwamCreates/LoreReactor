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
    parseCharacterTimelineKey,
} from './timelineLogic';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';
import type {
    GazeMode,
    VisualShutterType,
} from '../services/VisualPerceptionEngine';
import type { ScreenShutterType } from '../services/ScreenPerceptionEngine';

// ─────────────────────────────────────────────────────────────────────────────
// 1. BIOPHYSICAL, PSYCHOPHYSICAL & PSYCHOLINGUISTIC CONSTANTS (EMPIRICAL)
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

/** Law 10: Sirois & Mareschal (2002) per-500ms-reference neural habituation EMA decay */
const HABITUATION_DECAY = 0.88;
const HABITUATION_SUPPRESSION_MAX = 0.82;

/** Law 11: Posner & Cohen (1984) Inhibition of Return (IOR) per-500ms-reference decay */
const IOR_DECAY = 0.92;
const CORTICAL_REFERENCE_TICK_SEC = 0.5;

/** Law 14: Stein & Meredith (1993) multisensory inverse-effectiveness coupling gamma */
const STEIN_MEREDITH_GAMMA = 1.35;

/**
 * Brysbaert (2019, J. Memory & Language, 190 studies, N = 18,573):
 * Silent adult reading rate (238 WPM) vs. oral reading rate (183 WPM) cortical acceleration ratio.
 */
const BRYSBAERT_SILENT_TO_ORAL_RATIO = 238 / 183;

/**
 * Trauzettel-Klosinski & Dietz (2012, IOVS, IReST 17-language standardized reading corpus)
 * scaled by Brysbaert (2019) silent-to-oral ratio:
 * - Alphabetic scripts: 68 ms/char oral -> ~52.29 ms/char silent
 * - Logographic Hanzi/Kanji: 255 chars/min oral (235.29 ms/char) -> ~180.92 ms/char silent
 * - Syllabic Kana/Hangul: 357 chars/min oral (168.07 ms/char) -> ~129.23 ms/char silent
 */
const SILENT_READING_MS_PER_ALPHA_CHAR = 68 / BRYSBAERT_SILENT_TO_ORAL_RATIO;
const SILENT_READING_MS_PER_HAN_CHAR = (60_000 / 255) / BRYSBAERT_SILENT_TO_ORAL_RATIO;
const SILENT_READING_MS_PER_SYLLABIC_CHAR = (60_000 / 357) / BRYSBAERT_SILENT_TO_ORAL_RATIO;

/**
 * Levinson & Torreira (2015, Frontiers in Psychology):
 * Pre-articulation / pre-motor conceptual & clause-initiation latency (1,500 ms)
 * plus Dhakal et al. (2018, CHI, 136M keystrokes) mean inter-keystroke interval (239 ms)
 * across a standard 5-character word unit (Karat et al., 1999).
 */
const LEVINSON_CLAUSE_PLANNING_MS = 1500;
const DHAKAL_MEAN_INTER_KEYSTROKE_MS = 239;
const STANDARD_WORD_KEYSTROKES = 5;

/**
 * Heldner & Edlund (2010, J. Phonetics) & Levinson & Torreira (2015):
 * Minimum acoustic silence threshold (180 ms) required to distinguish turn-final cessation
 * from intra-word voiceless stop closures, and Indefrey & Levelt (2004) single-word lexical
 * encoding latency (600 ms), giving 600 - 180 = 420 ms baseline post-cessation planning time.
 */
export const HELDNER_VOICELESS_STOP_SILENCE_MS = 180;
const INDEFREY_WORD_ENCODING_MS = 600;
const BASELINE_POST_OFFSET_SPEECH_PLANNING_MS =
    INDEFREY_WORD_ENCODING_MS - HELDNER_VOICELESS_STOP_SILENCE_MS;

/**
 * Jefferson (1989) & Hoey (2015, 2020):
 * Standard empirical conversational silence tolerance (1,000 ms) before a gap becomes a lapse.
 */
export const JEFFERSON_CONVERSATIONAL_LAPSE_MS = 1000;

/** Maximum fraction of silent reading credited as concurrent during live text streaming */
const MAX_STREAMING_CONCURRENT_READING_RATIO = 0.65;

const HAN_IDEOGRAPH_REGEX = /\p{Script=Han}/u;
const SYLLABIC_KANA_HANGUL_REGEX = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const WHITESPACE_OR_PUNCT_REGEX = /[\s\p{P}\p{S}]/u;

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
    'shout',
]);

const PASSIVE_DISENGAGEMENT_SHUTTERS: ReadonlySet<VisualShutterType | ScreenShutterType> = new Set([
    'dozing_off',
    'gaze_away',
]);

const OSTENSIVE_DEICTIC_SHUTTERS: ReadonlySet<VisualShutterType | ScreenShutterType> = new Set([
    'eye_contact',
    'looming_freeze',
    'lean_in',
    'hand_wave',
    'pointing_up',
    'open_palm',
    'thumbs_up',
    'thumbs_down',
    'peace_sign',
    'ok_sign',
    'love_you',
    'head_nod',
    'head_shake',
]);

// ─────────────────────────────────────────────────────────────────────────────
// 2. STOCHASTIC FIRST-PASSAGE SAMPLING & PSYCHOLINGUISTIC TIMING
// ─────────────────────────────────────────────────────────────────────────────

function sampleStandardNormal(): number {
    let u1 = Math.random();
    while (u1 <= Number.MIN_VALUE) {
        u1 = Math.random();
    }
    const u2 = Math.random();
    return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

/**
 * Exact, zero-clamp Shifted Wald / Inverse Gaussian first-passage time sampler
 * (Wald, 1947; Michael, Schucany & Haas, 1976; Matzke & Wagenmakers, 2009; Anders et al., 2016).
 */
export function sampleShiftedWald(
    shiftMs: number,
    meanAccumulationMs: number,
    shapeLambdaMs: number,
): number {
    const theta = Number.isFinite(shiftMs) && shiftMs > 0 ? shiftMs : 0;
    if (!(meanAccumulationMs > 0) || !Number.isFinite(meanAccumulationMs)) {
        return theta;
    }
    if (!(shapeLambdaMs > 0) || !Number.isFinite(shapeLambdaMs)) {
        return theta + meanAccumulationMs;
    }

    const mu = meanAccumulationMs;
    const lambda = shapeLambdaMs;
    const nu = sampleStandardNormal();
    const y = nu * nu;
    const muSqY = mu * mu * y;
    const radical = Math.sqrt(4 * mu * lambda * y + muSqY * y);
    const x = mu + muSqY / (2 * lambda) - (mu / (2 * lambda)) * radical;

    if (!(x > 0) || !Number.isFinite(x)) {
        return theta + mu;
    }

    const u = Math.random();
    const inverseGaussianVariate = u <= mu / (mu + x) ? x : (mu * mu) / x;
    return theta + inverseGaussianVariate;
}

export function computeSilentReadingDurationMs(observableText: string): number {
    if (!observableText) return 0;
    let alphaCount = 0;
    let hanCount = 0;
    let syllabicCount = 0;

    for (const ch of observableText) {
        if (WHITESPACE_OR_PUNCT_REGEX.test(ch)) continue;
        if (HAN_IDEOGRAPH_REGEX.test(ch)) {
            hanCount++;
        } else if (SYLLABIC_KANA_HANGUL_REGEX.test(ch)) {
            syllabicCount++;
        } else {
            alphaCount++;
        }
    }

    return (
        alphaCount * SILENT_READING_MS_PER_ALPHA_CHAR +
        hanCount * SILENT_READING_MS_PER_HAN_CHAR +
        syllabicCount * SILENT_READING_MS_PER_SYLLABIC_CHAR
    );
}

export function computeHumanReadingAndInitDurationMs(observableText: string): number {
    const readingMs = computeSilentReadingDurationMs(observableText);
    if (readingMs <= 0) return 0;
    const motorInitiationMs =
        LEVINSON_CLAUSE_PLANNING_MS + STANDARD_WORD_KEYSTROKES * DHAKAL_MEAN_INTER_KEYSTROKE_MS;
    return readingMs + motorInitiationMs;
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. PASSIVE ONE-WAY SENSORY STATE STORE (ACYCLIC MEDIATOR)
// ─────────────────────────────────────────────────────────────────────────────

export interface WebcamRealismSnapshot {
    proxemicLoomingBoost: number;
    ostensiveEyeContactTrace: number;
    kendonGazeWindowBoost: number;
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

export function syncLiveVisualRealismState(params: {
    accumulatedFaceMotion: number;
    gazeMode?: GazeMode;
    gazeUpdatedAt?: number;
    webcamSnapshot?: WebcamRealismSnapshot;
}): void {
    liveRealismSensoryState.accumulatedFaceMotion =
        params.accumulatedFaceMotion > 0 ? params.accumulatedFaceMotion : 0;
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

export function syncLiveScreenRealismState(accumulatedScreenMotion: number): void {
    liveRealismSensoryState.accumulatedScreenMotion =
        accumulatedScreenMotion > 0 ? accumulatedScreenMotion : 0;
}

export function syncLiveAudioRealismState(accumulatedAudio: number): void {
    liveRealismSensoryState.accumulatedAudio =
        accumulatedAudio > 0 ? accumulatedAudio : 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. SCREEN PERCEPTION REALISM STATE (32x18 Retinal/Cortical Grid - Laws 1–13)
// ─────────────────────────────────────────────────────────────────────────────

export interface ScreenRealismEvaluation {
    effectiveDelta: number;
    rawDelta: number;
    activeTileRatio: number;
    isSaccadicPanning: boolean;
    patchExhaustionBoost: number;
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
    private activeBurstDurationMs = 0;
    private quietSettleDurationMs = 0;
    private lastEvalAt = 0;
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
        this.activeBurstDurationMs = 0;
        this.quietSettleDurationMs = 0;
        this.lastEvalAt = 0;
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
            this.lastEvalAt = now;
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

        const dtMs = this.lastEvalAt > 0 && now > this.lastEvalAt ? now - this.lastEvalAt : 500;
        const dtSec = dtMs / 1000;
        this.lastEvalAt = now;

        const tickScale = dtSec / CORTICAL_REFERENCE_TICK_SEC;
        const habDecay = Math.pow(HABITUATION_DECAY, tickScale);
        const habGain = 1 - habDecay;
        const iorDecay = Math.pow(IOR_DECAY, tickScale);
        const lumaAlpha = 1 - Math.pow(0.88, tickScale);

        let rawDeltaSum = 0;
        let activeTileCount = 0;
        const hasPrevPrev = this.prevPrevLuma !== null;

        for (let i = 0; i < this.totalTiles; i++) {
            const yNow = currentLuma[i];
            const yPrev = this.prevLuma[i];
            const rawDiff = Math.abs(yNow - yPrev);
            rawDeltaSum += rawDiff;

            const localBg = WEBER_DARK_LIGHT_FLOOR + 0.5 * (yNow + yPrev);
            const weberDelta = rawDiff / localBg;
            const stevensSalience = Math.pow(weberDelta, STEVENS_VISUAL_EXPONENT);

            const mu = this.meanLuma[i];
            const sigmaSq = this.varLuma[i];
            const predError = yNow - mu;
            const wowSurprise =
                (predError * predError) / (2 * (sigmaSq + 0.0015));
            const boundedSurprise = (4.0 * wowSurprise) / (4.0 + wowSurprise);

            this.meanLuma[i] = mu + lumaAlpha * predError;
            this.varLuma[i] = (1 - lumaAlpha) * sigmaSq + lumaAlpha * (predError * predError);

            let irreversibilityFactor = 1.0;
            if (hasPrevPrev && rawDiff > 0.015) {
                const yPrev2 = this.prevPrevLuma![i];
                const diffFromTwoAgo = Math.abs(yNow - yPrev2);
                if (diffFromTwoAgo < rawDiff * 0.35) {
                    irreversibilityFactor = 0.2;
                }
            }

            const isTileActive = weberDelta > 0.085;
            const prevHab = this.habituation[i];
            const noveltyFactor = 1 - HABITUATION_SUPPRESSION_MAX * prevHab;
            this.habituation[i] =
                habDecay * prevHab + habGain * (isTileActive ? 1 : 0);

            const ior = this.iorTrace[i];
            this.iorTrace[i] = ior * iorDecay;
            const iorFactor = 1 - 0.5 * ior;

            if (isTileActive) {
                this.activeMaskScratch[i] = 1;
                activeTileCount++;
                this.tileExcitationScratch[i] =
                    stevensSalience *
                    (0.5 + 0.5 * Math.sqrt(boundedSurprise)) *
                    irreversibilityFactor *
                    noveltyFactor *
                    iorFactor *
                    this.eccentricityWeights[i];
            } else {
                this.activeMaskScratch[i] = 0;
                this.tileExcitationScratch[i] = 0;
            }
        }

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
                const popOut = centerExc > surroundMean ? centerExc - surroundMean : 0;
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
        const normalizedSalience =
            meanExcitation > 0
                ? meanExcitation / (DIVISIVE_NORM_SIGMA + meanExcitation)
                : 0;

        const patchDwellSec = now > this.patchEnteredAt ? (now - this.patchEnteredAt) / 1000 : 0;
        const patchExhaustionBoost = 1 + 0.55 * (1 - Math.exp(-patchDwellSec / 45));

        const isSceneJump = activeTileRatio >= 0.42 && rawDelta >= 0.085;
        const isSaccadicPanning =
            !isSceneJump && activeTileRatio >= 0.55 && this.activeBurstDurationMs >= 800;

        let shutter: ScreenShutterType | null = null;
        const canFireShutter = now - this.lastShutterAt >= shutterCooldownMs;

        if (isSceneJump) {
            this.patchEnteredAt = now;
            this.burstPeakVelocity = 0;
            this.activeBurstDurationMs = 0;
            this.quietSettleDurationMs = 0;
            if (canFireShutter) {
                shutter = 'screen_scene_change';
                this.lastShutterAt = now;
                this.stampInhibitionOfReturn();
            }
        } else if (activeTileRatio >= 0.045 || normalizedSalience >= 0.08) {
            this.activeBurstDurationMs += dtMs;
            this.quietSettleDurationMs = 0;
            if (normalizedSalience > this.burstPeakVelocity) {
                this.burstPeakVelocity = normalizedSalience;
            }
        } else if (this.activeBurstDurationMs >= 800 && this.burstPeakVelocity >= 0.1) {
            this.quietSettleDurationMs += dtMs;
            if (this.quietSettleDurationMs >= 800) {
                if (canFireShutter) {
                    shutter = 'screen_activity_settle';
                    this.lastShutterAt = now;
                    this.stampInhibitionOfReturn();
                }
                this.activeBurstDurationMs = 0;
                this.burstPeakVelocity = 0;
                this.quietSettleDurationMs = 0;
            }
        } else {
            this.activeBurstDurationMs = 0;
            this.burstPeakVelocity = 0;
            this.quietSettleDurationMs = 0;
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
                this.iorTrace[i] = 1 - (1 - this.iorTrace[i]) * 0.35;
            }
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. FRONT-CAMERA (WEBCAM) SOCIAL KINEMATICS & PROXEMICS REALISM (LAWS 19–23)
// ─────────────────────────────────────────────────────────────────────────────

export class WebcamSocialRealismTracker {
    private baselineFaceArea = 0;
    private prevFaceArea = 0;
    private lastProxemicLoomingBoost = 1.0;
    private ostensiveEyeTrace = 0;
    private lastEyeUpdateAt = 0;
    private gazeAvertedSince = 0;
    private aversionLeftAt = 0;
    private kendonWindowUntil = 0;
    private lastHeadVelocity = 0;
    private lastHandVelocity = 0;

    public reset(): void {
        this.baselineFaceArea = 0;
        this.prevFaceArea = 0;
        this.lastProxemicLoomingBoost = 1.0;
        this.ostensiveEyeTrace = 0;
        this.lastEyeUpdateAt = 0;
        this.gazeAvertedSince = 0;
        this.aversionLeftAt = 0;
        this.kendonWindowUntil = 0;
        this.lastHeadVelocity = 0;
        this.lastHandVelocity = 0;
    }

    public computeBiologicalKeypointMotion(
        headDelta: number,
        shoulderDelta: number,
        elbowDelta: number,
        wristDelta: number,
        handDelta: number,
        prevVelocity: number,
    ): { bioMotion: number; nextVelocity: number; leakageRatio: number } {
        const relHead = headDelta > shoulderDelta * 0.75 ? headDelta - shoulderDelta * 0.75 : 0;
        const relElbow = elbowDelta > shoulderDelta * 0.8 ? elbowDelta - shoulderDelta * 0.8 : 0;
        const relWrist = wristDelta > elbowDelta * 0.7 ? wristDelta - elbowDelta * 0.7 : 0;
        const distalHand = relWrist > handDelta ? relWrist : handDelta;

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
            this.lastEyeUpdateAt > 0 && now > this.lastEyeUpdateAt
                ? (now - this.lastEyeUpdateAt) / 1000
                : 0;
        this.lastEyeUpdateAt = now;

        if (gazeMode === 'eye_contact') {
            this.ostensiveEyeTrace = 1.0;
            const transitValid =
                this.aversionLeftAt === 0 || now - this.aversionLeftAt <= 800;
            if (
                this.gazeAvertedSince > 0 &&
                transitValid &&
                now - this.gazeAvertedSince >= 1200
            ) {
                this.kendonWindowUntil = now + 3000;
            }
            this.gazeAvertedSince = 0;
            this.aversionLeftAt = 0;
        } else {
            this.ostensiveEyeTrace *= Math.exp(-dtSec / 3.5);
            if (gazeMode === 'looking_away' || gazeMode === 'looking_down') {
                if (this.gazeAvertedSince === 0) {
                    this.gazeAvertedSince = now;
                }
                this.aversionLeftAt = 0;
            } else if (this.gazeAvertedSince > 0) {
                // Preserve gazeAvertedSince across brief (<800ms) 'neutral' saccade transit frames
                if (this.aversionLeftAt === 0) {
                    this.aversionLeftAt = now;
                } else if (now - this.aversionLeftAt > 800) {
                    this.gazeAvertedSince = 0;
                    this.aversionLeftAt = 0;
                }
            }
        }

        let proxemicLoomingBoost = 1.0;
        if (faceBoxAreaRatio && faceBoxAreaRatio > 0) {
            let expansionRate = 0;
            if (this.baselineFaceArea <= 0 || this.prevFaceArea <= 0) {
                this.baselineFaceArea = faceBoxAreaRatio;
                this.prevFaceArea = faceBoxAreaRatio;
            } else {
                const areaAlpha = 1 - Math.pow(0.96, dtSec > 0 ? dtSec / 0.225 : 1);
                this.baselineFaceArea =
                    (1 - areaAlpha) * this.baselineFaceArea + areaAlpha * faceBoxAreaRatio;
                expansionRate =
                    faceBoxAreaRatio > this.prevFaceArea
                        ? faceBoxAreaRatio - this.prevFaceArea
                        : 0;
                this.prevFaceArea = faceBoxAreaRatio;
            }

            const areaRatio = faceBoxAreaRatio / (this.baselineFaceArea + 0.005);
            const peripersonalExp = Math.exp(0.45 * Math.tanh((areaRatio - 1) * 1.2));
            const argyleDeanSynergy =
                gazeMode === 'eye_contact' && expansionRate > 0
                    ? 1 + (0.5 * (expansionRate * 8)) / (0.5 + expansionRate * 8)
                    : 1.0;

            proxemicLoomingBoost = peripersonalExp * argyleDeanSynergy;
        } else {
            this.prevFaceArea = 0;
        }
        this.lastProxemicLoomingBoost = proxemicLoomingBoost;

        const kendonGazeWindowBoost = now < this.kendonWindowUntil ? 1.45 : 1.0;
        const ratio =
            this.lastHandVelocity / (this.lastHeadVelocity + 0.025);
        const excessRatio = ratio > 1.5 ? ratio - 1.5 : 0;
        const ekmanLeakageBoost =
            excessRatio > 0 ? 1 + (0.45 * excessRatio * 0.15) / (0.45 + excessRatio * 0.15) : 1.0;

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
        const excessRatio = ratio > 1.5 ? ratio - 1.5 : 0;
        const ekmanLeakageBoost =
            excessRatio > 0 ? 1 + (0.45 * excessRatio * 0.15) / (0.45 + excessRatio * 0.15) : 1.0;

        return {
            proxemicLoomingBoost: this.lastProxemicLoomingBoost,
            ostensiveEyeContactTrace: this.ostensiveEyeTrace,
            kendonGazeWindowBoost,
            ekmanLeakageBoost,
        };
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. MULTISENSORY FUSION, FLOW PROTECTION & ORNSTEIN-UHLENBECK ACCUMULATOR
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

    const rawVisSens = getEffectiveVisualSensitivity(character, profile);
    const visualSensitivity = rawVisSens > 0 ? rawVisSens : 0;
    const rawAudSens = getEffectiveAudioSensitivity(character, profile);
    const audioSensitivity = rawAudSens > 0 ? rawAudSens : 0;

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

    const rV = visualDrive > 0 ? Math.log1p(visualDrive) : 0;
    const rA = audioDrive > 0 ? Math.log1p(audioDrive) : 0;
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
        shutterType,
        webcamSnapshot,
    } = params;

    if (basePoints <= 0 || observerSensitivity <= 0) return 0;

    let multiplier = 1.0;

    const isPassiveDisengagement = Boolean(
        shutterType && PASSIVE_DISENGAGEMENT_SHUTTERS.has(shutterType),
    );
    const isOstensiveGesture = Boolean(
        shutterType && OSTENSIVE_DEICTIC_SHUTTERS.has(shutterType),
    );

    if (webcamSnapshot && !isPassiveDisengagement) {
        multiplier *=
            webcamSnapshot.proxemicLoomingBoost *
            webcamSnapshot.kendonGazeWindowBoost *
            webcamSnapshot.ekmanLeakageBoost *
            (1 + 0.45 * webcamSnapshot.ostensiveEyeContactTrace);
    }

    if (isOstensiveGesture) {
        multiplier *= 1.15;
    }

    if (
        !isPassiveDisengagement &&
        hasScreenshotPerception &&
        accumulatedScreenMotion > 0.08 &&
        isFreshGaze &&
        gazeMode === 'eye_contact'
    ) {
        multiplier *= 1.45;
    }

    if (modality === 'screen_delta') {
        if (isSaccadicPanning) {
            multiplier *= 0.35;
        } else if (isFreshGaze && gazeMode === 'looking_down' && accumulatedAudio <= 0.05) {
            multiplier *= 0.72;
        }
    } else if (modality === 'screen_shutter') {
        multiplier *= 1.25;
    }

    if (modality === 'audio_spike' && detectedAudioEvent) {
        const isResponseCry = GOFFMAN_RESPONSE_CRIES.has(detectedAudioEvent);
        if (isResponseCry && hasScreenshotPerception && accumulatedScreenMotion > 0.05) {
            const v = Math.log1p(accumulatedScreenMotion);
            const a = Math.log1p(basePoints);
            const inverseEffectivenessBoost =
                1 + STEIN_MEREDITH_GAMMA * ((v * a) / (1 + v + a));
            multiplier *= 1.35 * inverseEffectivenessBoost;
        }
    }

    if (modality === 'screen_delta' || modality === 'screen_shutter') {
        if (accumulatedAudio > 0.1) {
            const v = Math.log1p(basePoints);
            const a = Math.log1p(accumulatedAudio);
            multiplier *= 1 + STEIN_MEREDITH_GAMMA * ((v * a) / (1 + v + a));
        }
    }

    return basePoints * observerSensitivity * multiplier;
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

    const dt = elapsedSec > 0 ? elapsedSec : 0;
    const tau = tauSec > 0 ? tauSec : 1;
    const decayFactor = prevScore > 0 && dt > 0 ? Math.exp(-dt / tau) : 1;
    const decayed = prevScore > 0 ? prevScore * decayFactor : 0;

    let stochasticResonanceNoise = 0;
    if (driftPoints > 0) {
        const z = sampleStandardNormal();
        const ouTimeScale = dt > 0 ? Math.sqrt(1 - Math.exp((-2 * dt) / tau)) : 0;
        const proximityToThreshold = Math.exp(
            -Math.abs(effectiveThreshold - (decayed + driftPoints)),
        );
        stochasticResonanceNoise = 0.06 * proximityToThreshold * ouTimeScale * z;
    }

    const rawNext = decayed + (driftPoints > 0 ? driftPoints : 0) + stochasticResonanceNoise;
    const nextScore = rawNext > 0 ? rawNext : 0;

    const hawkesExcitation =
        Number.isFinite(timeSinceLastTurnSec) && timeSinceLastTurnSec > 1.5
            ? 0.15 * Math.exp(-(timeSinceLastTurnSec - 1.5) / 12)
            : 0;
    const effectiveThresholdWithHawkes =
        effectiveThreshold / (1 + hawkesExcitation);

    return {
        nextScore,
        effectiveThresholdWithHawkes,
    };
}

// ─────────────────────────────────────────────────────────────────────────────
// 7. ALLOSTASIS, STAMINA, TURN LOTTERY & UNCLAMPED SHIFTED-WALD PACING
// ─────────────────────────────────────────────────────────────────────────────

function hasText(msg: HistoryMessage): msg is ChatMessage {
    return msg.messageType === 'chat' || msg.messageType === 'whisper';
}

function isSameActorMessage(
    msg: HistoryMessage,
    characterId: string,
    timelineId?: number,
): boolean {
    if (!msg.character || msg.character.id !== characterId) return false;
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

    const resolvedTimeline = normalizeTimelineId(timelineId);
    const charLocId = getCurrentLocationId(data, character, resolvedTimeline);
    if (charLocId === undefined) return false;

    const allInstances = getCharacterTimelineInstances(data);
    for (const inst of allInstances) {
        if (!inst.isProtagonistInstance) continue;
        if (getCurrentLocationId(data, inst.character, inst.timelineId) === charLocId) {
            return true;
        }
    }

    return protagIds.some(pId => {
        const parsed = parseCharacterTimelineKey(pId);
        const p = data.participants.find(part => part.id === parsed.characterId);
        if (!p) return false;
        const pTimeline = parsed.explicitBaseTimeline
            ? undefined
            : (parsed.timelineId ?? getMaxCharacterTimelineId(data, p.id));
        return getCurrentLocationId(data, p, pTimeline) === charLocId;
    });
}

export function getCompletedMessageTimestamp(msg: HistoryMessage): number {
    return msg.lastUpdatedTimestamp || msg.firstCreatedTimestamp;
}

export function getLiveChatStaminaRatio(
    character: Character,
    data: InteractionData,
    timelineId?: number,
): number {
    const profile = data.profile;
    const resolvedTimeline = normalizeTimelineId(timelineId);
    const maxChat = getEffectiveMaximumChatStamina(character, profile);
    if (maxChat <= 0 || !Number.isFinite(maxChat)) {
        return 1.0;
    }

    const latest = findLatestMessage(data, character, undefined, resolvedTimeline);
    const rawSaved = latest?.message?.remainingChatStamina;
    const savedChat =
        rawSaved !== undefined && Number.isFinite(rawSaved) ? rawSaved : maxChat;

    const { chatRegen } = computeModulatedStaminaRegenerationAmounts(
        character,
        data,
        resolvedTimeline,
    );

    const rawLive = savedChat + chatRegen;
    if (rawLive <= 0) return 0;
    return rawLive >= maxChat ? 1.0 : rawLive / maxChat;
}

export function getLiveActionStaminaRatio(
    character: Character,
    data: InteractionData,
    timelineId?: number,
): number {
    const profile = data.profile;
    const resolvedTimeline = normalizeTimelineId(timelineId);
    const maxAction = getEffectiveMaximumActionStamina(character, profile);
    if (maxAction <= 0 || !Number.isFinite(maxAction)) {
        return 1.0;
    }

    const latest = findLatestMessage(data, character, undefined, resolvedTimeline);
    const rawSaved = latest?.message?.remainingActionStamina;
    const savedAction =
        rawSaved !== undefined && Number.isFinite(rawSaved) ? rawSaved : maxAction;

    const { actionRegen } = computeModulatedStaminaRegenerationAmounts(
        character,
        data,
        resolvedTimeline,
    );

    const rawLive = savedAction + actionRegen;
    if (rawLive <= 0) return 0;
    return rawLive >= maxAction ? 1.0 : rawLive / maxAction;
}

function getRealTimeSensoryBoost(
    character: Character,
    data: InteractionData,
    timelineId?: number,
): number {
    const profile = data.profile;
    if (!profile?.realTimeMode) return 1;

    const resolvedTimeline = normalizeTimelineId(timelineId);
    if (!isCoLocatedWithProtagonist(character, data, resolvedTimeline)) return 1;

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
    const trimmed = text.trim();
    if (!trimmed) return 0;
    return trimmed.split(/\n\s*\n/).filter(p => p.trim().length > 0).length;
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
        const msg = history[i];
        if (!hasText(msg)) continue;
        if (isSameActorMessage(msg, characterId, timelineId)) {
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
    const resolvedTimeline = normalizeTimelineId(timelineId);
    const latest = findLatestMessage(data, character, undefined, resolvedTimeline);
    if (!latest) return Number.POSITIVE_INFINITY;
    const stamp = getCompletedMessageTimestamp(latest.message);
    const now = Date.now();
    return now > stamp ? now - stamp : 0;
}

export function getParticipationMomentum(
    history: HistoryMessage[],
    charId: string,
    timelineId?: number,
): number {
    let recentWeight = 0;
    let totalWeight = 0;
    let textAge = 0;
    for (let i = history.length - 1; i >= 0; i--) {
        const msg = history[i];
        if (!hasText(msg)) continue;
        const decay = 1 / (1 + textAge);
        textAge++;
        totalWeight += decay;
        if (isSameActorMessage(msg, charId, timelineId)) recentWeight += decay;
    }
    return totalWeight === 0 ? 1 : recentWeight / totalWeight;
}

export function getLocalInitiativeRank(
    character: Character,
    data: InteractionData,
    timelineId?: number,
): number {
    const targetTimeline = normalizeTimelineId(timelineId);
    const charLocId = getCurrentLocationId(data, character, targetTimeline);
    if (!charLocId) return 1;

    const allInstances = getCharacterTimelineInstances(data);
    const coLocated = allInstances.filter(inst => {
        if (
            inst.character.id === character.id &&
            normalizeTimelineId(inst.timelineId) === targetTimeline
        ) {
            return false;
        }
        const pLocId = getCurrentLocationId(data, inst.character, inst.timelineId);
        return pLocId === charLocId;
    });
    if (coLocated.length === 0) return 1;

    const locObj = getCurrentLocation(data, character, targetTimeline);
    const instanceKey = getCharacterTimelineKey(character.id, targetTimeline);
    const totalEntities = Math.max(data.participants.length, allInstances.length) + 1;

    let exclusivityBoost = 0;
    if (locObj?.characterIdBindings && locObj.characterIdBindings.length > 0) {
        const boundCount = locObj.characterIdBindings.length;
        const rawExclusivity = 1 - boundCount / totalEntities;
        const exclusivity = rawExclusivity > 0 ? rawExclusivity : 0;
        if (
            locObj.characterIdBindings.includes(instanceKey) ||
            (targetTimeline === undefined && locObj.characterIdBindings.includes(character.id))
        ) {
            exclusivityBoost = exclusivity;
        }
    }
    if (isLocationOwner(character, locObj, targetTimeline)) {
        const ownerCount = locObj?.ownerIdBindings?.length ?? 0;
        const rawOwnerExclusivity =
            ownerCount > 0 ? 1 - ownerCount / totalEntities : 0;
        const ownerExclusivity = rawOwnerExclusivity > 0 ? rawOwnerExclusivity : 0;
        if (ownerExclusivity > exclusivityBoost) {
            exclusivityBoost = ownerExclusivity;
        }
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
    const resolvedTimeline = normalizeTimelineId(timelineId);
    const staminaRatio = getLiveTotalStaminaRatio(character, data, resolvedTimeline);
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
    const timeMultiplier = Number.isFinite(timeSince)
        ? 1 + Math.log1p(timeSince / 1000)
        : 2.5;
    const sensoryBoost = getRealTimeSensoryBoost(character, data, resolvedTimeline);

    return staminaRatio * effectiveInitiative * timeMultiplier * sensoryBoost;
}

export function computeChatScore(
    character: Character,
    data: InteractionData,
    timelineId?: number,
): number {
    const profile = data.profile;
    const resolvedTimeline = normalizeTimelineId(timelineId);
    const rawStaminaRatio = getLiveChatStaminaRatio(character, data, resolvedTimeline);
    if (rawStaminaRatio <= 0) {
        return 0;
    }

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
    const momentum = getParticipationMomentum(
        thread,
        character.id,
        resolvedTimeline,
    );
    const effectiveInitiative = baseInitiative * localRank * (1 + momentum);

    const timeSince = getTimeSinceLastActionMs(data, character, resolvedTimeline);
    const timeMultiplier = Number.isFinite(timeSince)
        ? 1 + Math.log1p(timeSince / 1000)
        : 2.5;

    const turnsSince = getTurnsSinceLastSpoken(
        thread,
        character.id,
        resolvedTimeline,
    );
    const charLocId = getCurrentLocationId(data, character, resolvedTimeline);
    let localActivityDensity = 0;
    if (charLocId) {
        const locHistory = getLocationMessageHistory(data, charLocId, characterExternalTextMessageTypes);
        let textAge = 0;
        for (let i = locHistory.length - 1; i >= 0; i--) {
            const msg = locHistory[i];
            if (!hasText(msg)) continue;
            const currentAge = textAge++;
            if (isSameActorMessage(msg, character.id, resolvedTimeline)) continue;
            localActivityDensity += 1 / (1 + currentAge);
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
    const resolvedTimeline = normalizeTimelineId(timelineId);
    const staminaRatio = getLiveActionStaminaRatio(character, data, resolvedTimeline);
    if (staminaRatio <= 0) {
        return 0;
    }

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
    const timeMultiplier = Number.isFinite(timeSince)
        ? 1 + Math.log1p(timeSince / 1000)
        : 2.5;

    const moverLocId = getCurrentLocationId(data, character, resolvedTimeline);
    const reachable = getReachableLocations(
        data.locations || [],
        moverLocId,
        triggeringMessageText,
    );
    const totalLocs = Math.max(1, data.locations?.length ?? 1);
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
        Number.isNaN(e.weight) || e.weight <= 0 ? 0 : e.weight,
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

    if (totalWeight <= 0) return null;

    let roll = Math.random() * totalWeight;
    for (let i = 0; i < pool.length; i++) {
        if (weights[i] <= 0) continue;
        roll -= weights[i];
        if (roll <= 0) return pool[i].item;
    }
    for (let i = pool.length - 1; i >= 0; i--) {
        if (weights[i] > 0) return pool[i].item;
    }
    return null;
}

export function computeModulatedStaminaRegenerationAmounts(
    character: Character,
    data: InteractionData,
    timelineId?: number,
): { chatRegen: number; actionRegen: number } {
    const profile = data.profile;
    const resolvedTimeline = normalizeTimelineId(timelineId);
    const maxChat = getEffectiveMaximumChatStamina(character, profile);
    const maxAction = getEffectiveMaximumActionStamina(character, profile);

    const latest = findLatestMessage(data, character, undefined, resolvedTimeline);
    const lastMsg = latest?.message;
    if (!lastMsg) {
        return {
            chatRegen: Number.isFinite(maxChat) && maxChat > 1 ? maxChat : 1,
            actionRegen: Number.isFinite(maxAction) && maxAction > 1 ? maxAction : 1,
        };
    }

    const stamp = getCompletedMessageTimestamp(lastMsg);
    const now = Date.now();
    const elapsedSeconds = now > stamp ? (now - stamp) / 1000 : 0;
    if (elapsedSeconds <= 0) {
        return { chatRegen: 0, actionRegen: 0 };
    }

    const baseChatRate = getEffectiveChatStaminaRegenerationRate(character, profile);
    const baseActionRate = getEffectiveActionStaminaRegenerationRate(
        character,
        profile,
    );
    const currentLocation = getCurrentLocation(data, character, resolvedTimeline);
    const chatMultiplier =
        currentLocation?.chatStaminaRegenerationRateMultiplier ?? 1;
    const actionMultiplier =
        currentLocation?.actionStaminaRegenerationRateMultiplier ?? 1;

    const effectiveChatRate = baseChatRate * chatMultiplier;
    const effectiveActionRate = baseActionRate * actionMultiplier;

    const rawChatRegen =
        Number.isFinite(effectiveChatRate) && effectiveChatRate > 0
            ? elapsedSeconds * effectiveChatRate
            : 0;
    const rawActionRegen =
        Number.isFinite(effectiveActionRate) && effectiveActionRate > 0
            ? elapsedSeconds * effectiveActionRate
            : 0;

    return {
        chatRegen: Number.isFinite(maxChat) && maxChat > 0 ? Math.min(maxChat, rawChatRegen) : 0,
        actionRegen: Number.isFinite(maxAction) && maxAction > 0 ? Math.min(maxAction, rawActionRegen) : 0,
    };
}

export function computeEffectiveSkip(
    character: Character,
    data: InteractionData,
    triggeringMessageText?: string,
    timelineId?: number,
    options?: { proactiveFollowUp?: boolean },
): number {
    const profile = data.profile;
    const resolvedTimeline = normalizeTimelineId(timelineId);
    const rawBaseSkip = getEffectiveSkipProbability(character, profile);
    if (rawBaseSkip >= 1) return 1;
    const baseSkip = rawBaseSkip > 0 ? rawBaseSkip : 0;
    const baseOdds = baseSkip / (1 - baseSkip);

    const staminaRatio = getLiveChatStaminaRatio(character, data, resolvedTimeline);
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

    const isProactiveFollowUp = Boolean(options?.proactiveFollowUp);
    const monologueHazard = isProactiveFollowUp ? 0 : consecutiveTurns * 0.45;
    const depletionHazard =
        staminaRatio < 1 ? ((1 - staminaRatio) / (staminaRatio + 0.25)) * 0.25 : 0;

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
                (resolvedTimeline === undefined ? location.characterWeights?.[character.id] : undefined);
            const weight =
                charWeight !== undefined ? charWeight : (location.globalWeight ?? 0);
            if (weight > 0 && Number.isFinite(weight)) weightedEscapeValue += weight;
        }
    }
    const escapeHazard = Math.log1p(weightedEscapeValue) * 0.06;

    const rawImpatience = getEffectiveChatImpatienceSensitivity(character, profile);
    const impatience = rawImpatience > 0 ? rawImpatience : 0;
    const patienceHazard = isProactiveFollowUp ? 0 : 0.25 / (1 + impatience);

    const totalSkipOdds =
        baseOdds + monologueHazard + depletionHazard + escapeHazard + patienceHazard;
    return totalSkipOdds / (1 + totalSkipOdds);
}

// ─── Sleep / Unconsciousness Wake Mechanics ─────────────────────────────────

const SLEEP_DEPTH_HALF_SATURATION = 4;
export const SLEEP_PERCEPTION_SALIENCE_THRESHOLD = 2.0;

export function computeUnconsciousDepth(remainingTurns: number): number {
    if (remainingTurns <= 0) return 0;
    return remainingTurns / (remainingTurns + SLEEP_DEPTH_HALF_SATURATION);
}

export function getLiveTotalStaminaRatio(
    character: Character,
    data: InteractionData,
    timelineId?: number,
): number {
    const profile = data.profile;
    const resolvedTimeline = normalizeTimelineId(timelineId);
    const maxChat = getEffectiveMaximumChatStamina(character, profile);
    const maxAction = getEffectiveMaximumActionStamina(character, profile);
    const hasFiniteChat = maxChat > 0 && Number.isFinite(maxChat);
    const hasFiniteAction = maxAction > 0 && Number.isFinite(maxAction);

    if (!hasFiniteChat && !hasFiniteAction) return 1.0;
    if (hasFiniteChat && !hasFiniteAction) {
        return getLiveChatStaminaRatio(character, data, resolvedTimeline);
    }
    if (!hasFiniteChat && hasFiniteAction) {
        return getLiveActionStaminaRatio(character, data, resolvedTimeline);
    }

    const latest = findLatestMessage(data, character, undefined, resolvedTimeline)?.message;
    const rawSavedChat = latest?.remainingChatStamina;
    const rawSavedAction = latest?.remainingActionStamina;
    const savedChat =
        rawSavedChat !== undefined && Number.isFinite(rawSavedChat) ? rawSavedChat : maxChat;
    const savedAction =
        rawSavedAction !== undefined && Number.isFinite(rawSavedAction) ? rawSavedAction : maxAction;

    const { chatRegen, actionRegen } = computeModulatedStaminaRegenerationAmounts(
        character,
        data,
        resolvedTimeline,
    );

    const liveChat =
        savedChat + chatRegen <= 0
            ? 0
            : savedChat + chatRegen >= maxChat
              ? maxChat
              : savedChat + chatRegen;
    const liveAction =
        savedAction + actionRegen <= 0
            ? 0
            : savedAction + actionRegen >= maxAction
              ? maxAction
              : savedAction + actionRegen;

    const ratio = (liveChat + liveAction) / (maxChat + maxAction);
    return ratio >= 1 ? 1 : ratio <= 0 ? 0 : ratio;
}

export function computeEffectiveWakeSkip(
    character: Character,
    data: InteractionData,
    remainingTurns: number,
    timelineId?: number,
): number {
    const r = getLiveTotalStaminaRatio(character, data, timelineId);
    if (r >= 1) return 0;
    const depth = computeUnconsciousDepth(remainingTurns);
    const rawSkip = getEffectiveSkipProbability(character, data.profile);
    const baseSkip = rawSkip > 0 ? rawSkip : 0;
    const stayAsleepDrive = ((1 - r) / (r + 1e-6)) * (1 + depth + baseSkip);
    return stayAsleepDrive / (1 + stayAsleepDrive);
}

interface SleepStimulusCategory { weight: number; pattern: RegExp }

const SLEEP_STIMULUS_CATEGORIES: readonly SleepStimulusCategory[] = [
    { weight: 3.0, pattern: /\b(?:wake(?:s|d|n)?(?:\s+up)?|waking(?:\s+up)?|awake(?:n(?:s|ed|ing)?)?|rise\s+and\s+shine|get\s+up|bangun(?:kan)?|kejut(?:kan)?|jaga)\b/i },
    { weight: 2.5, pattern: /\b(?:shake[sd]?|shaking|slap(?:s|ped)?|kick(?:s|ed)?|punch(?:es|ed)?|poke[sd]?|prod(?:s|ded)?|hurt(?:s|ing)?|pain(?:ful)?|sting(?:s|ing)?|sakit|tampar|sepak|tumbuk|cubit)\b/i },
    { weight: 2.0, pattern: /\b(?:loud(?:ly|er)?|nois(?:y|e)|shout(?:s|ed|ing)?|scream(?:s|ed|ing)?|bang(?:s|ed)?|crash(?:es|ed)?|slam(?:s|med)?|boom|thunder|explosion|alarm|siren|roar(?:s|ed)?|blar(?:e|ing)|deafening|bising|jerit|menjerit|dentuman|letupan|loceng)\b/i },
    { weight: 1.6, pattern: /\b(?:smoke|smok(?:y|ing)|burning|stench|stink(?:s|ing)?|reek(?:s|ing)?|pungent|rotten|acrid|gas(?:oline)?|bau|busuk|hangus|asap)\b/i },
    { weight: 1.2, pattern: /\b(?:hot|heat|scorching|freezing|cold|icy|itch(?:y|es)?|uncomfortable|wet|damp|soaked|numb|panas|sejuk|gatal|basah|lembap)\b/i },
    { weight: 3.0, pattern: /醒来|醒醒|起床|叫醒|起きて|目覚め|despierta|despiértate|levántate/ },
    { weight: 2.0, pattern: /大声|吵|尖叫|爆炸|警报|うるさい|爆発|サイレン|grito|ruido|explosión|sirena/ },
];

export function computeSleepStimulusSalience(text: string): number {
    if (!text) return 0;
    const normalized = text.replace(/[\u2018\u2019\u02BC`\u00B4]/g, "'").replace(/\s+/g, ' ');
    let best = 0;
    for (const { weight, pattern } of SLEEP_STIMULUS_CATEGORIES) {
        if (pattern.test(normalized) && weight > best) best = weight;
    }
    return best;
}

export function computeStimulusWakeProbability(
    character: Character,
    data: InteractionData,
    remainingTurns: number,
    stimulusScore: number,
    dmWakeProb?: number,
    timelineId?: number,
): number {
    if (stimulusScore <= 0) return 0;
    const resolvedTimeline = normalizeTimelineId(timelineId);
    const lightness = 1 - computeUnconsciousDepth(remainingTurns);
    const rawAud = getEffectiveAudioSensitivity(character, data.profile);
    const audioSens = rawAud > 0 ? rawAud : 0;
    const rawName = getEffectiveNameSensitivity(character, data.profile);
    const nameSens = rawName > 0 ? rawName : 0;
    const nameDrive = getNameMentionCount(character, data, resolvedTimeline) * nameSens;

    const statWakeOdds = ((stimulusScore * (0.5 + 0.5 * audioSens) + nameDrive) * lightness) / 2;
    if (dmWakeProb !== undefined && dmWakeProb > 0 && dmWakeProb < 1) {
        const posteriorOdds = statWakeOdds * (dmWakeProb / (1 - dmWakeProb));
        return posteriorOdds / (1 + posteriorOdds);
    }
    return statWakeOdds / (1 + statWakeOdds);
}

export function computeWakeResistanceProbability(
    character: Character,
    data: InteractionData,
    remainingTurns: number,
    timelineId?: number,
): number {
    const depth = computeUnconsciousDepth(remainingTurns);
    const rawSkip = getEffectiveSkipProbability(character, data.profile);
    const baseSkip = rawSkip > 0 ? rawSkip : 0;
    const r = getLiveTotalStaminaRatio(character, data, timelineId);
    const resistOdds = depth * (0.5 + 0.5 * baseSkip) * (1.25 - 0.5 * r);
    return resistOdds / (1 + resistOdds);
}

export function computeChatStaminaConsumptionCost(
    speaker: Character,
    data: InteractionData,
    paragraphs: number,
    timelineId?: number,
): number {
    if (paragraphs <= 0) return 0;

    const hasLocations = Boolean(data.locations && data.locations.length > 0);
    const allInstances = getCharacterTimelineInstances(data);
    const targetTimeline = normalizeTimelineId(timelineId);

    let coLocatedCount: number;
    if (!hasLocations) {
        const others = allInstances.filter(
            inst =>
                !(
                    inst.character.id === speaker.id &&
                    normalizeTimelineId(inst.timelineId) === targetTimeline
                ),
        ).length;
        coLocatedCount = others > 1 ? others : 1;
    } else {
        const speakerLocId = getCurrentLocationId(data, speaker, targetTimeline);
        if (!speakerLocId) {
            coLocatedCount = 1;
        } else {
            const others = allInstances.filter(
                inst =>
                    !(
                        inst.character.id === speaker.id &&
                        normalizeTimelineId(inst.timelineId) === targetTimeline
                    ) &&
                    getCurrentLocationId(
                        data,
                        inst.character,
                        inst.timelineId,
                    ) === speakerLocId,
            ).length;
            coLocatedCount = others > 1 ? others : 1;
        }
    }

    const rawCost = Math.round(paragraphs * 0.5 * Math.sqrt(coLocatedCount));
    return rawCost > 1 ? rawCost : 1;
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

export interface InterSpeakerTurnOffsetParams {
    speaker: Character;
    data: InteractionData;
    timelineId?: number;
    precedingObservableText: string;
    wasPrecedingTurnVoiced: boolean;
    speakProbability?: number;
    noActionProbability?: number;
}

export function computeInterSpeakerTurnOffsetMs(
    params: InterSpeakerTurnOffsetParams,
): number {
    const {
        speaker,
        data,
        timelineId,
        precedingObservableText,
        wasPrecedingTurnVoiced,
        speakProbability,
        noActionProbability,
    } = params;
    const profile = data.profile;
    const resolvedTimeline = normalizeTimelineId(timelineId);

    const readingShiftMs = !wasPrecedingTurnVoiced
        ? computeSilentReadingDurationMs(precedingObservableText)
        : 0;
    const shiftMs = HELDNER_VOICELESS_STOP_SILENCE_MS + readingShiftMs;

    const initiative = getEffectiveInitiativeWeight(speaker, profile);
    const localRank = getLocalInitiativeRank(speaker, data, resolvedTimeline);
    const effectiveInitiative = (initiative > 0 ? initiative : 0.1) * localRank;

    const rawImpatience = getEffectiveChatImpatienceSensitivity(speaker, profile);
    const impatience = rawImpatience > 0 ? rawImpatience : 0;
    const impatienceDrive = (1 + Math.log1p(impatience)) / (1 + Math.log1p(1));

    const staminaRatio = getLiveChatStaminaRatio(speaker, data, resolvedTimeline);
    const staminaDrive = Math.sqrt(staminaRatio > 0 ? staminaRatio : 0.05);

    const mentionCount = getNameMentionCount(speaker, data, resolvedTimeline);
    const rawNameSens = getEffectiveNameSensitivity(speaker, profile);
    const nameSensitivity = rawNameSens > 0 ? rawNameSens : 0;
    const nameDrive = 1 + Math.log1p(mentionCount * nameSensitivity);

    const sensoryDrive = getRealTimeSensoryBoost(speaker, data, resolvedTimeline);

    const dmOddsDrive =
        typeof speakProbability === 'number' &&
        typeof noActionProbability === 'number' &&
        speakProbability > 0 &&
        noActionProbability > 0
            ? Math.sqrt(speakProbability / noActionProbability)
            : 1.0;

    const totalDriftRate =
        effectiveInitiative *
        impatienceDrive *
        staminaDrive *
        nameDrive *
        sensoryDrive *
        dmOddsDrive;

    const meanAccumulationMs =
        BASELINE_POST_OFFSET_SPEECH_PLANNING_MS /
        (totalDriftRate > 0 ? totalDriftRate : 0.1);
    const shapeLambdaMs = 3 * meanAccumulationMs;

    return sampleShiftedWald(shiftMs, meanAccumulationMs, shapeLambdaMs);
}

export function computeAutonomousTickDelay(
    character: Character,
    data: InteractionData,
    timelineId?: number,
): number {
    const profile = data.profile;
    const resolvedTimeline = normalizeTimelineId(timelineId);
    const baseLapseMs =
        profile?.autonomousInteractionIntervalMs !== undefined &&
        profile.autonomousInteractionIntervalMs > 0
            ? profile.autonomousInteractionIntervalMs
            : JEFFERSON_CONVERSATIONAL_LAPSE_MS;

    const rawInitiative = getEffectiveInitiativeWeight(character, profile);
    const initiative = rawInitiative > 0 ? rawInitiative : 0.1;

    const rawImpatience = getEffectiveChatImpatienceSensitivity(character, profile);
    const impatience = rawImpatience > 0 ? rawImpatience : 0;
    const impatienceDrive = (1 + Math.log1p(impatience)) / (1 + Math.log1p(1));

    const mentionCount = getNameMentionCount(character, data, resolvedTimeline);
    const rawNameSens = getEffectiveNameSensitivity(character, profile);
    const nameSensitivity = rawNameSens > 0 ? rawNameSens : 0;
    const nameMentionBoost = 1 + Math.log1p(mentionCount * nameSensitivity * 2);

    const sensoryBoost = getRealTimeSensoryBoost(character, data, resolvedTimeline);

    const staminaRatio = getLiveChatStaminaRatio(character, data, resolvedTimeline);
    const staminaDrive = staminaRatio > 0 ? Math.sqrt(staminaRatio) : 0.1;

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
    const cadenceHesitation = 1 + consecutiveTurns * 0.5;

    const driftRate =
        (initiative * impatienceDrive * nameMentionBoost * sensoryBoost * staminaDrive) /
        cadenceHesitation;

    const meanAccumulationMs = baseLapseMs / (driftRate > 0 ? driftRate : 0.1);
    const shapeLambdaMs = 4 * meanAccumulationMs;

    return sampleShiftedWald(
        HELDNER_VOICELESS_STOP_SILENCE_MS,
        meanAccumulationMs,
        shapeLambdaMs,
    );
}

export interface PostDeliveryCheckUpDelayParams {
    character: Character;
    data: InteractionData;
    observableText: string;
    wasVoiced: boolean;
    additionalMediaDurationMs: number;
    unreciprocatedCount: number;
    staminaRecoveryMs: number;
    carriedDelayMs: number;
    dmCheckUpProb?: number;
    dmWaitProb?: number;
    timelineId?: number;
}

export function computePostDeliveryCheckUpDelayMs(
    params: PostDeliveryCheckUpDelayParams,
): number {
    const {
        character,
        data,
        observableText,
        wasVoiced,
        additionalMediaDurationMs,
        unreciprocatedCount,
        staminaRecoveryMs,
        carriedDelayMs,
        dmCheckUpProb,
        dmWaitProb,
        timelineId,
    } = params;
    const profile = data.profile;
    const resolvedTimeline = normalizeTimelineId(timelineId);

    let comprehensionShiftMs = HELDNER_VOICELESS_STOP_SILENCE_MS;
    let typingInitiationDemandMs = 0;

    if (!wasVoiced && observableText) {
        const fullReadingMs = computeSilentReadingDurationMs(observableText);
        if (fullReadingMs > 0) {
            const latestMsg = findLatestMessage(data, character, undefined, resolvedTimeline)?.message;
            const streamSpanMs =
                latestMsg && latestMsg.lastUpdatedTimestamp > latestMsg.firstCreatedTimestamp
                    ? latestMsg.lastUpdatedTimestamp - latestMsg.firstCreatedTimestamp
                    : 0;
            const rawConcurrentReadingMs =
                streamSpanMs > JEFFERSON_CONVERSATIONAL_LAPSE_MS
                    ? streamSpanMs - JEFFERSON_CONVERSATIONAL_LAPSE_MS
                    : 0;
            const creditedConcurrentReadingMs = Math.min(
                fullReadingMs * MAX_STREAMING_CONCURRENT_READING_RATIO,
                rawConcurrentReadingMs,
            );
            comprehensionShiftMs = Math.max(
                HELDNER_VOICELESS_STOP_SILENCE_MS,
                fullReadingMs - creditedConcurrentReadingMs,
            );
            typingInitiationDemandMs = STANDARD_WORD_KEYSTROKES * DHAKAL_MEAN_INTER_KEYSTROKE_MS;
        }
    }

    const mediaShiftMs = additionalMediaDurationMs > 0 ? additionalMediaDurationMs : 0;
    const totalShiftMs = comprehensionShiftMs + mediaShiftMs;

    const homeostaticAnchorMs = Math.hypot(
        JEFFERSON_CONVERSATIONAL_LAPSE_MS,
        staminaRecoveryMs > 0 ? staminaRecoveryMs : 0,
    );

    const k =
        Number.isFinite(unreciprocatedCount) && unreciprocatedCount > 0
            ? unreciprocatedCount
            : 0;
    const baseDemandMs =
        (carriedDelayMs > 0 ? carriedDelayMs : 0) +
        typingInitiationDemandMs +
        homeostaticAnchorMs * (1 + k);

    const rawInitiative = getEffectiveInitiativeWeight(character, profile);
    const initiative = rawInitiative > 0 ? rawInitiative : 0.1;

    const rawImpatience = getEffectiveChatImpatienceSensitivity(character, profile);
    const baseImpatience = rawImpatience > 0 ? rawImpatience : 0;

    const bayesianDmOdds =
        typeof dmCheckUpProb === 'number' &&
        typeof dmWaitProb === 'number' &&
        dmCheckUpProb > 0 &&
        dmWaitProb > 0
            ? dmCheckUpProb / dmWaitProb
            : 1.0;

    const impatienceDrive =
        ((1 + Math.log1p(baseImpatience)) / (1 + Math.log1p(1))) *
        Math.sqrt(bayesianDmOdds);

    const driftRate = initiative * impatienceDrive;
    const meanAccumulationMs = baseDemandMs / (driftRate > 0 ? driftRate : 0.1);
    const shapeLambdaMs = 4 * meanAccumulationMs;

    return sampleShiftedWald(totalShiftMs, meanAccumulationMs, shapeLambdaMs);
}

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
    const resolvedTimeline = normalizeTimelineId(timelineId);

    const rawAudSens = getEffectiveAudioSensitivity(speaker, profile);
    const audioSensitivity = rawAudSens > 0 ? rawAudSens : 0;
    if (audioSensitivity <= 0) return 0;

    let gazeAudioMultiplier = 1.0;
    if (isFreshGaze) {
        if (gazeMode === 'eye_contact') gazeAudioMultiplier = 1.5;
        else if (gazeMode === 'looking_down')
            gazeAudioMultiplier = hasScreenshotPerception ? 1.0 : 0.5;
        else if (gazeMode === 'looking_away') gazeAudioMultiplier = 0.7;
    }

    const rawSkip = getEffectiveSkipProbability(speaker, profile);
    const skipProb = rawSkip > 0 ? rawSkip : 0;
    const yieldStatWeight = audioSensitivity * gazeAudioMultiplier * (1 + skipProb);

    const staminaRatio = getLiveChatStaminaRatio(speaker, data, resolvedTimeline);
    const rawInit = getEffectiveInitiativeWeight(speaker, profile);
    const initiative = rawInit > 0 ? rawInit : 0;
    const localRank = getLocalInitiativeRank(speaker, data, resolvedTimeline);
    const rawImp = getEffectiveChatImpatienceSensitivity(speaker, profile);
    const impatience = rawImp > 0 ? rawImp : 0;

    const thread = getPerspectiveMessageHistory(
        data,
        speaker,
        characterExternalTextMessageTypes,
        undefined,
        resolvedTimeline,
    );
    const consecutiveTurns = getConsecutiveTurnsByCharacter(
        thread,
        speaker.id,
        resolvedTimeline,
    );

    const holdStatWeight =
        staminaRatio *
        initiative *
        localRank *
        ((1 + impatience) / (1 + consecutiveTurns));

    const safeYieldDm = Number.isFinite(yieldDmProb) && yieldDmProb >= 0 ? yieldDmProb : 0.5;
    const safeHoldDm = Number.isFinite(holdDmProb) && holdDmProb >= 0 ? holdDmProb : 0.5;

    const totalYieldWeight = yieldStatWeight * safeYieldDm;
    const totalHoldWeight = holdStatWeight * safeHoldDm;
    const denominator = totalYieldWeight + totalHoldWeight;

    if (denominator <= 0) return 0;
    return totalYieldWeight / denominator;
}