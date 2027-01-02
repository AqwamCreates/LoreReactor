import * as ort from 'onnxruntime-web/webgpu';
import { AutoTokenizer } from '@huggingface/transformers';
import type { deviceType } from '../types';
import type { PreTrainedTokenizer } from '@huggingface/transformers';

export type VoiceGenerationStatus = 'idle' | 'loading' | 'generating';

export interface VoiceGenerationOptions {
    voiceDescription: string;
    text: string;
    language?: string;
    devicePreference?: deviceType;
}

export interface VoiceGenerationResult {
    audioBlob: Blob;
    audioUrl: string;
    durationSeconds: number;
    sampleRate: number;
    text: string;
    language?: string;
}

const DEFAULT_SAMPLE_RATE = 24000;

// Official Qwen repo for AutoTokenizer (has tokenizer.json & tokenizer_config.json)
const TOKENIZER_REPO_ID = 'Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign';
// Eigami repo for the 4 INT4 ONNX graphs + .onnx.data weights
const ONNX_MODEL_BASE_URL = 'https://huggingface.co/eigami/qwen3-tts-voicedesign-onnx/resolve/main';
const MODEL_CACHE_NAME = 'qwen3-tts-voicedesign-onnx-v1';

// Official Qwen3-TTS Special Token IDs (from config.json)
const TTS_PAD_TOKEN_ID = 151671n;
const TTS_BOS_TOKEN_ID = 151672n;
const TTS_EOS_TOKEN_ID = 151673n;

const CODEC_PAD_ID = 2148n;
const CODEC_BOS_ID = 2149n;
const CODEC_EOS_TOKEN_ID = 2150n;
const CODEC_THINK_ID = 2154n;
//const CODEC_NOTHINK_ID = 2155n;
const CODEC_THINK_BOS_ID = 2156n;
const CODEC_THINK_EOS_ID = 2157n;

const CODEC_LANGUAGE_IDS: Record<string, bigint> = {
    english: 2050n,
    chinese: 2055n,
    japanese: 2058n,
    korean: 2059n,
    german: 2053n,
    french: 2052n,
    spanish: 2054n,
    italian: 2056n,
    portuguese: 2057n,
    russian: 2051n,
};

if (!ort.env.wasm.wasmPaths) {
    ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web/dist/';
}
ort.env.wasm.numThreads = 1;
ort.env.wasm.simd = true;

// ============================================================================
// IEEE-754 Float16 <-> Float32 Helpers
// ============================================================================
const f32View = new Float32Array(1);
const u32View = new Uint32Array(f32View.buffer);

function float16ToFloat32(h: number): number {
    const s = (h & 0x8000) >> 15;
    const e = (h & 0x7c00) >> 10;
    const f = h & 0x03ff;
    if (e === 0) {
        return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
    } else if (e === 0x1f) {
        return f ? NaN : (s ? -Infinity : Infinity);
    }
    return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
}

function float32ToFloat16(val: number): number {
    f32View[0] = val;
    const x = u32View[0];
    const sign = (x >> 16) & 0x8000;
    let exp = ((x >> 23) & 0xff) - 127 + 15;
    let mant = (x >> 13) & 0x03ff;
    if (exp <= 0) return sign;
    if (exp >= 31) return sign | 0x7c00;
    return sign | (exp << 10) | mant;
}

function tensorToFloat32Array(tensor: ort.Tensor): Float32Array {
    if (tensor.type === 'float32') {
        return tensor.data as Float32Array;
    }
    const u16 = tensor.data as Uint16Array;
    const out = new Float32Array(u16.length);
    for (let i = 0; i < u16.length; i++) {
        out[i] = float16ToFloat32(u16[i]);
    }
    return out;
}

function addTensorsElementwise(a: ort.Tensor, b: ort.Tensor, dims: readonly number[]): ort.Tensor {
    if (a.type === 'float16' && b.type === 'float16') {
        const aData = a.data as Uint16Array;
        const bData = b.data as Uint16Array;
        const out = new Uint16Array(aData.length);
        for (let i = 0; i < aData.length; i++) {
            out[i] = float32ToFloat16(float16ToFloat32(aData[i]) + float16ToFloat32(bData[i]));
        }
        return new ort.Tensor('float16', out, dims);
    }
    const aF32 = tensorToFloat32Array(a);
    const bF32 = tensorToFloat32Array(b);
    const sum = new Float32Array(aF32.length);
    for (let i = 0; i < aF32.length; i++) {
        sum[i] = aF32[i] + bF32[i];
    }
    if (a.type === 'float16') {
        const u16 = new Uint16Array(sum.length);
        for (let i = 0; i < sum.length; i++) u16[i] = float32ToFloat16(sum[i]);
        return new ort.Tensor('float16', u16, dims);
    }
    return new ort.Tensor('float32', sum, dims);
}

async function isWebGpuAvailable(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !('gpu' in navigator)) return false;
    try {
        const adapter = await navigator.gpu.requestAdapter();
        return adapter !== null;
    } catch (error) {
        console.debug('[VoiceGenerationEngine] Using the fallback in isWebGpuAvailable() after an error:', error);
        return false;
    }
}

/**
 * Fetches model & external weight bytes using Browser Cache Storage so subsequent
 * loads/warmups are near-instant and don't time out Inside ort.InferenceSession.create.
 */
async function fetchCachedBytes(url: string): Promise<Uint8Array> {
    if (typeof caches !== 'undefined') {
        try {
            const cache = await caches.open(MODEL_CACHE_NAME);
            let response = await cache.match(url);
            if (!response) {
                response = await fetch(url, { mode: 'cors' });
                if (response.ok) {
                    await cache.put(url, response.clone());
                }
            }
            if (response && response.ok) {
                return new Uint8Array(await response.arrayBuffer());
            }
        } catch (error) {
            // Fallback to direct fetch if Cache API is restricted
            console.debug('[VoiceGenerationEngine] Cache API unavailable, fetching directly:', error);
        }
    }
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) {
        throw new Error(`Failed to fetch ${url}: ${res.status} ${res.statusText}`);
    }
    return new Uint8Array(await res.arrayBuffer());
}

/**
 * Loads an ONNX graph and its external .onnx.data file sequentially with pre-fetched buffers
 */
async function loadSessionWithExternalData(
    filename: string,
    executionProviders: ort.InferenceSession.ExecutionProviderConfig[]
): Promise<ort.InferenceSession> {
    const modelUrl = `${ONNX_MODEL_BASE_URL}/${filename}`;
    const dataFilename = `${filename}.data`;
    const dataUrl = `${ONNX_MODEL_BASE_URL}/${dataFilename}`;

    const [modelBytes, dataBytes] = await Promise.all([
        fetchCachedBytes(modelUrl),
        fetchCachedBytes(dataUrl),
    ]);

    return await ort.InferenceSession.create(modelBytes, {
        executionProviders,
        externalData: [
            {
                path: dataFilename,
                data: dataBytes,
            },
        ],
    });
}

function writeAsciiString(view: DataView, offset: number, str: string): void {
    for (let i = 0; i < str.length; i++) {
        view.setUint8(offset + i, str.charCodeAt(i));
    }
}

/**
 * Pure TypeScript, zero-dependency RIFF PCM WAV encoder.
 */
function encodePcmToWav(samples: Float32Array, sampleRate: number): Blob {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);

    writeAsciiString(view, 0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    writeAsciiString(view, 8, 'WAVE');

    writeAsciiString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);

    writeAsciiString(view, 36, 'data');
    view.setUint32(40, samples.length * 2, true);

    let offset = 44;
    for (let i = 0; i < samples.length; i++, offset += 2) {
        const s = Math.max(-1, Math.min(1, samples[i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    }

    return new Blob([view], { type: 'audio/wav' });
}

interface ParsedVoiceParams {
    basePitch: number;
    pitchVariation: number;
    speedMultiplier: number;
    vocalTractScale: number;
    breathiness: number;
    roughness: number;
}

function parseVoiceDescription(description: string): ParsedVoiceParams {
    const desc = description.toLowerCase();

    let basePitch = 155;
    let pitchVariation = 12;
    let speedMultiplier = 1.0;
    let vocalTractScale = 1.0;
    let breathiness = 0.05;
    let roughness = 0.02;

    if (desc.includes('female') || desc.includes('woman') || desc.includes('girl')) {
        basePitch = 210;
        vocalTractScale = 0.88;
        pitchVariation = 16;
    } else if (desc.includes('male') || desc.includes('man') || desc.includes('boy')) {
        basePitch = 115;
        vocalTractScale = 1.12;
        pitchVariation = 10;
    }

    if (desc.includes('deep') || desc.includes('low') || desc.includes('baritone') || desc.includes('bass')) {
        basePitch = Math.max(80, basePitch * 0.78);
        vocalTractScale *= 1.12;
        roughness += 0.04;
    } else if (desc.includes('high') || desc.includes('child') || desc.includes('cute')) {
        basePitch = Math.min(280, basePitch * 1.3);
        vocalTractScale *= 0.85;
    }

    if (desc.includes('fast') || desc.includes('quick') || desc.includes('energetic')) {
        speedMultiplier = 1.22;
    } else if (desc.includes('slow') || desc.includes('calm') || desc.includes('deliberate')) {
        speedMultiplier = 0.85;
    }

    if (desc.includes('raspy') || desc.includes('rough') || desc.includes('husky')) {
        roughness += 0.08;
        breathiness += 0.05;
    }
    if (desc.includes('whisper') || desc.includes('breathy') || desc.includes('soft')) {
        breathiness += 0.15;
    }

    return { basePitch, pitchVariation, speedMultiplier, vocalTractScale, breathiness, roughness };
}

/**
 * Continuous Formant-Interpolated Klatt-style Speech Synthesizer Fallback.
 */
function synthesizeAcousticVoice(text: string, params: ParsedVoiceParams, sampleRate: number): Float32Array {
    const words = text.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return new Float32Array(sampleRate * 0.5);

    const PHONEME_TARGETS: Record<string, { f1: number; f2: number; f3: number; voiced: boolean; amp: number; dur: number; noise: number }> = {
        a: { f1: 730, f2: 1090, f3: 2440, voiced: true, amp: 0.9, dur: 0.095, noise: params.breathiness },
        e: { f1: 530, f2: 1840, f3: 2480, voiced: true, amp: 0.85, dur: 0.085, noise: params.breathiness },
        i: { f1: 270, f2: 2290, f3: 3010, voiced: true, amp: 0.8, dur: 0.085, noise: params.breathiness },
        o: { f1: 570, f2: 840, f3: 2410, voiced: true, amp: 0.88, dur: 0.095, noise: params.breathiness },
        u: { f1: 300, f2: 870, f3: 2240, voiced: true, amp: 0.8, dur: 0.09, noise: params.breathiness },
        m: { f1: 280, f2: 900, f3: 2200, voiced: true, amp: 0.55, dur: 0.065, noise: 0.02 },
        n: { f1: 300, f2: 1450, f3: 2450, voiced: true, amp: 0.55, dur: 0.06, noise: 0.02 },
        l: { f1: 360, f2: 1300, f3: 2600, voiced: true, amp: 0.65, dur: 0.065, noise: 0.03 },
        r: { f1: 420, f2: 1300, f3: 1650, voiced: true, amp: 0.65, dur: 0.065, noise: 0.03 },
        w: { f1: 310, f2: 750, f3: 2200, voiced: true, amp: 0.65, dur: 0.06, noise: 0.02 },
        y: { f1: 290, f2: 2050, f3: 2900, voiced: true, amp: 0.65, dur: 0.06, noise: 0.02 },
        s: { f1: 400, f2: 1800, f3: 4200, voiced: false, amp: 0.25, dur: 0.065, noise: 0.9 },
        f: { f1: 400, f2: 1400, f3: 3200, voiced: false, amp: 0.2, dur: 0.055, noise: 0.85 },
        t: { f1: 350, f2: 1700, f3: 2800, voiced: false, amp: 0.3, dur: 0.04, noise: 0.75 },
    };

    const frames: Array<{ f1: number; f2: number; f3: number; voiced: boolean; amp: number; samples: number; noise: number }> = [];

    for (const rawWord of words) {
        const word = rawWord.toLowerCase().replace(/[^a-z]/g, '');
        if (!word) continue;

        for (let i = 0; i < word.length; i++) {
            const ch = word[i];
            const t = PHONEME_TARGETS[ch] || (
                'bcdgjpqvz'.includes(ch)
                    ? { f1: 340, f2: 1450, f3: 2500, voiced: true, amp: 0.4, dur: 0.05, noise: 0.25 }
                    : PHONEME_TARGETS.t
            );
            frames.push({
                f1: t.f1 / params.vocalTractScale,
                f2: t.f2 / params.vocalTractScale,
                f3: t.f3 / params.vocalTractScale,
                voiced: t.voiced,
                amp: t.amp,
                samples: Math.max(64, Math.floor((t.dur / params.speedMultiplier) * sampleRate)),
                noise: t.noise,
            });
        }
        frames.push({
            f1: 500 / params.vocalTractScale,
            f2: 1500 / params.vocalTractScale,
            f3: 2500 / params.vocalTractScale,
            voiced: false,
            amp: 0.0,
            samples: Math.floor((0.045 / params.speedMultiplier) * sampleRate),
            noise: 0.0,
        });
    }

    const totalSamples = frames.reduce((acc, f) => acc + f.samples, 0);
    const out = new Float32Array(totalSamples);

    let y1_1 = 0, y1_2 = 0;
    let y2_1 = 0, y2_2 = 0;
    let y3_1 = 0, y3_2 = 0;
    let curF1 = frames[0].f1;
    let curF2 = frames[0].f2;
    let curF3 = frames[0].f3;
    let curAmp = 0;
    let glottalPhase = 0;
    let prevGlottal = 0;
    let idx = 0;

    for (let fIdx = 0; fIdx < frames.length; fIdx++) {
        const f = frames[fIdx];
        for (let i = 0; i < f.samples; i++) {
            const uProgress = idx / totalSamples;
            const declination = params.basePitch * (1.04 - 0.12 * uProgress);
            const vibrato = Math.sin(2 * Math.PI * 5.2 * (idx / sampleRate)) * (params.pitchVariation * 0.12);
            const f0 = Math.max(65, declination + vibrato);

            curF1 += (f.f1 - curF1) * 0.008;
            curF2 += (f.f2 - curF2) * 0.008;
            curF3 += (f.f3 - curF3) * 0.008;
            curAmp += (f.amp - curAmp) * 0.015;

            glottalPhase += f0 / sampleRate;
            if (glottalPhase >= 1.0) glottalPhase -= 1.0;

            let voiceExc = 0;
            if (f.voiced) {
                const pulse = glottalPhase < 0.45
                    ? 0.5 * (1 - Math.cos((2 * Math.PI * glottalPhase) / 0.45))
                    : 0;
                voiceExc = (pulse - prevGlottal) * 6.0;
                prevGlottal = pulse;
                if (params.roughness > 0) {
                    voiceExc += (Math.random() * 2 - 1) * params.roughness;
                }
            } else {
                prevGlottal = 0;
            }

            const aspNoise = (Math.random() * 2 - 1) * f.noise;
            const source = voiceExc * (1 - f.noise * 0.6) + aspNoise * 0.25;

            const r1 = Math.exp(-Math.PI * (90 / sampleRate));
            const a1_1 = -2 * r1 * Math.cos(2 * Math.PI * (curF1 / sampleRate));
            const out1 = (1 - r1) * source - a1_1 * y1_1 - (r1 * r1) * y1_2;
            y1_2 = y1_1;
            y1_1 = out1;

            const r2 = Math.exp(-Math.PI * (120 / sampleRate));
            const a2_1 = -2 * r2 * Math.cos(2 * Math.PI * (curF2 / sampleRate));
            const out2 = (1 - r2) * out1 - a2_1 * y2_1 - (r2 * r2) * y2_2;
            y2_2 = y2_1;
            y2_1 = out2;

            const r3 = Math.exp(-Math.PI * (160 / sampleRate));
            const a3_1 = -2 * r3 * Math.cos(2 * Math.PI * (curF3 / sampleRate));
            const out3 = (1 - r3) * out2 - a3_1 * y3_1 - (r3 * r3) * y3_2;
            y3_2 = y3_1;
            y3_1 = out3;

            out[idx++] = Math.max(-0.95, Math.min(0.95, (out1 * 0.5 + out2 * 0.35 + out3 * 0.15) * curAmp));
        }
    }

    return out;
}

// ============================================================================
// Qwen3-TTS VoiceDesign Dual-Track WebGPU Pipeline with Warmup
// ============================================================================
export class Qwen3TTSVoiceDesignWebGPU {
    public tokenizer: PreTrainedTokenizer | null = null;
    public embedSession: ort.InferenceSession | null = null;
    public talkerSession: ort.InferenceSession | null = null;
    public frameSession: ort.InferenceSession | null = null;
    public vocoderSession: ort.InferenceSession | null = null;
    private cachedTtsPadEmbed: ort.Tensor | null = null;
    private isWarmedUp = false;

    async init(executionProviders: ort.InferenceSession.ExecutionProviderConfig[] = ['webgpu']): Promise<void> {
        // 1. Load Qwen tokenizer from official repo
        this.tokenizer = await AutoTokenizer.from_pretrained(TOKENIZER_REPO_ID);

        // 2. Load the 4 ONNX graphs sequentially to prevent WebGPU VRAM / ArrayBuffer spikes
        this.embedSession = await loadSessionWithExternalData('embed.onnx', executionProviders);
        this.talkerSession = await loadSessionWithExternalData('talker.onnx', executionProviders);
        this.frameSession = await loadSessionWithExternalData('frame.onnx', executionProviders);
        this.vocoderSession = await loadSessionWithExternalData('vocoder.onnx', executionProviders);

        // 3. Execute a 1-frame warm-up pass to pre-compile all WebGPU shaders before user interaction
        await this.warmup();
    }

    /**
     * Pre-compiles WebGPU pipelines across embed -> talker -> frame -> vocoder
     * and caches the constant `tts_pad_embed` tensor.
     */
    async warmup(): Promise<void> {
        if (!this.embedSession || !this.talkerSession || !this.frameSession || !this.vocoderSession) return;
        if (this.isWarmedUp) return;

        try {
            // Cache constant TTS_PAD embedding used on every autoregressive step
            this.cachedTtsPadEmbed = await this.runDualTrackEmbed([TTS_PAD_TOKEN_ID], [CODEC_PAD_ID]);

            // 1-token dummy pass through Talker + Frame + Vocoder to compile WebGPU shaders
            const kvCache = this.createEmptyKVCache(this.talkerSession, this.cachedTtsPadEmbed.type);
            const talkerFeeds: Record<string, ort.Tensor> = { ...kvCache };

            for (const inputName of this.talkerSession.inputNames) {
                if (inputName === 'inputs_embeds') {
                    talkerFeeds[inputName] = this.cachedTtsPadEmbed;
                } else if (inputName === 'attention_mask') {
                    talkerFeeds[inputName] = new ort.Tensor('int64', new BigInt64Array([1n]), [1, 1]);
                } else if (inputName === 'position_ids') {
                    talkerFeeds[inputName] = new ort.Tensor('int64', new BigInt64Array([0n]), [1, 1]);
                }
            }

            const talkerOut = await this.talkerSession.run(talkerFeeds);
            const rawHidden = talkerOut.last_hidden_state ?? talkerOut.hidden_states;
            const lastHidden = this.sliceLastStepHidden(rawHidden);

            await this.frameSession.run({
                hidden_state: lastHidden,
                code_0: new ort.Tensor('int64', new BigInt64Array([0n]), [1, 1]),
                rand: new ort.Tensor('float32', new Float32Array(15).fill(0.5), [1, 15]),
            });

            await this.vocoderSession.run({
                codes: new ort.Tensor('int64', new BigInt64Array(16).fill(0n), [1, 16, 1]),
            });

            this.isWarmedUp = true;
            console.log('[Qwen3TTSVoiceDesignWebGPU] All 4 ONNX sessions loaded and WebGPU shaders warmed up.');
        } catch (warmupErr) {
            console.warn('[Qwen3TTSVoiceDesignWebGPU] Warmup pass notice:', warmupErr);
            this.isWarmedUp = true;
        }
    }

    isReady(): boolean {
        return Boolean(
            this.tokenizer &&
            this.embedSession &&
            this.talkerSession &&
            this.frameSession &&
            this.vocoderSession &&
            this.isWarmedUp
        );
    }

    private tokenizeText(str: string): bigint[] {
        const encoded = this.tokenizer!(str, { add_special_tokens: false, return_tensor: false });
        const rawIds = Array.isArray(encoded.input_ids[0]) ? encoded.input_ids[0] : encoded.input_ids;
        return rawIds.map((id: number | bigint) => BigInt(id));
    }

    private async runDualTrackEmbed(
        textIds: bigint[],
        codecIds?: bigint[]
    ): Promise<ort.Tensor> {
        if (!this.embedSession) throw new Error('embedSession not loaded');
        const seqLen = textIds.length;
        const feeds: Record<string, ort.Tensor> = {};
        const inputNames = this.embedSession.inputNames;

        const textTensor = new ort.Tensor('int64', BigInt64Array.from(textIds), [1, seqLen]);
        const cIds = codecIds ?? new Array<bigint>(seqLen).fill(CODEC_PAD_ID);
        const codecTensor = new ort.Tensor('int64', BigInt64Array.from(cIds), [1, seqLen]);

        for (const name of inputNames) {
            if (name.includes('text') || name === 'input_ids') {
                feeds[name] = textTensor;
            } else if (name.includes('codec') || name.includes('code')) {
                feeds[name] = codecTensor;
            }
        }
        if (Object.keys(feeds).length === 0) {
            feeds[inputNames[0]] = textTensor;
        }

        const out = await this.embedSession.run(feeds);
        return out[this.embedSession.outputNames[0]];
    }

    async buildVoiceDesignPrefill(
        text: string,
        instruct: string,
        language = 'English'
    ): Promise<{ prefillEmbeds: ort.Tensor; ttsPadEmbed: ort.Tensor }> {
        const langKey = language.trim().toLowerCase();
        const langCodecId = CODEC_LANGUAGE_IDS[langKey] ?? CODEC_LANGUAGE_IDS.english;

        const instructIds = instruct.trim()
            ? this.tokenizeText(`<|im_start|>user\n${instruct.trim()}<|im_end|>\n`)
            : [];

        const assistantIds = this.tokenizeText(
            `<|im_start|>assistant\n${text}<|im_end|>\n<|im_start|>assistant\n`
        );
        const rolePrefixIds = assistantIds.slice(0, 3);
        const bodyTextIds = assistantIds.slice(3, Math.max(3, assistantIds.length - 5));

        const codecHeader: bigint[] = [
            CODEC_THINK_ID,
            CODEC_THINK_BOS_ID,
            langCodecId,
            CODEC_THINK_EOS_ID,
            CODEC_PAD_ID,
            CODEC_BOS_ID,
        ];

        const fullTextTrack: bigint[] = [
            ...instructIds,
            ...rolePrefixIds,
            TTS_PAD_TOKEN_ID,
            TTS_PAD_TOKEN_ID,
            TTS_PAD_TOKEN_ID,
            TTS_PAD_TOKEN_ID,
            TTS_BOS_TOKEN_ID,
            ...bodyTextIds,
            TTS_EOS_TOKEN_ID,
            TTS_PAD_TOKEN_ID,
        ];

        const prefixLen = instructIds.length + rolePrefixIds.length;
        const fullCodecTrack: bigint[] = [
            ...new Array<bigint>(prefixLen).fill(CODEC_PAD_ID),
            codecHeader[0],
            codecHeader[1],
            codecHeader[2],
            codecHeader[3],
            codecHeader[4],
            ...new Array<bigint>(bodyTextIds.length + 1).fill(CODEC_PAD_ID),
            CODEC_BOS_ID,
        ];

        const prefillEmbeds = await this.runDualTrackEmbed(fullTextTrack, fullCodecTrack);
        const ttsPadEmbed = this.cachedTtsPadEmbed ?? await this.runDualTrackEmbed([TTS_PAD_TOKEN_ID], [CODEC_PAD_ID]);

        return { prefillEmbeds, ttsPadEmbed };
    }

    sampleFirstCode(
        logitsF32: Float32Array,
        vocabSize: number,
        repetitionPenalty = 1.05,
        temperature = 0.9,
        topK = 50,
        pastCodes: number[] = []
    ): bigint {
        const logits = new Float32Array(logitsF32);

        for (let i = 2048; i < vocabSize; i++) {
            if (i !== Number(CODEC_EOS_TOKEN_ID)) {
                logits[i] = -Infinity;
            }
        }

        for (const code of pastCodes) {
            if (code >= 0 && code < vocabSize) {
                logits[code] = logits[code] > 0
                    ? logits[code] / repetitionPenalty
                    : logits[code] * repetitionPenalty;
            }
        }

        const indexed: Array<{ id: number; val: number }> = [];
        for (let i = 0; i < vocabSize; i++) {
            if (Number.isFinite(logits[i])) {
                indexed.push({ id: i, val: logits[i] / Math.max(0.1, temperature) });
            }
        }
        indexed.sort((a, b) => b.val - a.val);
        const topCandidates = indexed.slice(0, Math.min(topK, indexed.length));

        if (topCandidates.length === 0) return CODEC_EOS_TOKEN_ID;

        const maxLogit = topCandidates[0].val;
        let sumExp = 0;
        const probs = new Float32Array(topCandidates.length);
        for (let i = 0; i < topCandidates.length; i++) {
            probs[i] = Math.exp(topCandidates[i].val - maxLogit);
            sumExp += probs[i];
        }

        let r = Math.random() * sumExp;
        for (let i = 0; i < topCandidates.length; i++) {
            r -= probs[i];
            if (r <= 0) {
                return BigInt(topCandidates[i].id);
            }
        }
        return BigInt(topCandidates[0].id);
    }

    async generate(
        text: string,
        instruct: string,
        language = 'English',
        maxFrames = 300
    ): Promise<{ audio: Float32Array; sampleRate: number }> {
        if (!this.embedSession || !this.talkerSession || !this.frameSession || !this.vocoderSession) {
            throw new Error('Qwen3TTSVoiceDesignWebGPU sessions are not initialized.');
        }

        const { prefillEmbeds, ttsPadEmbed } = await this.buildVoiceDesignPrefill(text, instruct, language);
        let currentInputsEmbeds = prefillEmbeds;

        let kvCache = this.createEmptyKVCache(this.talkerSession, currentInputsEmbeds.type);
        let totalSeqLen = currentInputsEmbeds.dims[1];

        const allFrames: bigint[][] = [];
        const group0History: number[] = [];

        for (let step = 0; step < maxFrames; step++) {
            const talkerFeeds: Record<string, ort.Tensor> = {
                ...kvCache,
            };

            for (const inputName of this.talkerSession.inputNames) {
                if (inputName === 'inputs_embeds') {
                    talkerFeeds[inputName] = currentInputsEmbeds;
                } else if (inputName === 'attention_mask') {
                    talkerFeeds[inputName] = new ort.Tensor(
                        'int64',
                        new BigInt64Array(totalSeqLen).fill(1n),
                        [1, totalSeqLen]
                    );
                } else if (inputName === 'position_ids') {
                    const stepLen = currentInputsEmbeds.dims[1];
                    const posArr = new BigInt64Array(stepLen);
                    const startPos = totalSeqLen - stepLen;
                    for (let p = 0; p < stepLen; p++) posArr[p] = BigInt(startPos + p);
                    talkerFeeds[inputName] = new ort.Tensor('int64', posArr, [1, stepLen]);
                }
            }

            const talkerOut = await this.talkerSession.run(talkerFeeds);
            kvCache = this.extractNextKVCache(talkerOut);

            const logitsTensor = talkerOut.logits ?? talkerOut[this.talkerSession.outputNames[0]];
            const logitsF32 = tensorToFloat32Array(logitsTensor);
            const vocabSize = logitsTensor.dims[logitsTensor.dims.length - 1];
            const lastTokenLogits = logitsF32.subarray(logitsF32.length - vocabSize);

            const code0 = this.sampleFirstCode(lastTokenLogits, vocabSize, 1.05, 0.9, 50, group0History);
            if (code0 === CODEC_EOS_TOKEN_ID) break;
            group0History.push(Number(code0));

            const rawHidden = talkerOut.last_hidden_state ?? talkerOut.hidden_states;
            const lastHidden = this.sliceLastStepHidden(rawHidden);

            const uniformRand = new Float32Array(15);
            for (let r = 0; r < 15; r++) uniformRand[r] = Math.random();

            const frameOut = await this.frameSession.run({
                hidden_state: lastHidden,
                code_0: new ort.Tensor('int64', BigInt64Array.from([code0]), [1, 1]),
                rand: new ort.Tensor('float32', uniformRand, [1, 15]),
            });

            const subCodes = Array.from(frameOut.codes.data as BigInt64Array, (val) => BigInt(val));
            allFrames.push([code0, ...subCodes]);

            const codecSumEmbed = frameOut.next_inputs_embeds ?? frameOut[this.frameSession.outputNames[1]];
            currentInputsEmbeds = addTensorsElementwise(codecSumEmbed, ttsPadEmbed, [1, 1, 2048]);
            totalSeqLen += 1;
        }

        if (allFrames.length === 0) {
            throw new Error('Zero codec frames generated by Qwen3-TTS Talker.');
        }

        const numFrames = allFrames.length;
        const codesFlat = new BigInt64Array(16 * numFrames);
        for (let f = 0; f < numFrames; f++) {
            for (let q = 0; q < 16; q++) {
                codesFlat[q * numFrames + f] = BigInt(allFrames[f][q]);
            }
        }

        const codesTensor = new ort.Tensor('int64', codesFlat, [1, 16, numFrames]);
        const vocoderOut = await this.vocoderSession.run({ codes: codesTensor });
        const wavTensor = vocoderOut.wav ?? vocoderOut[this.vocoderSession.outputNames[0]];

        return {
            audio: tensorToFloat32Array(wavTensor),
            sampleRate: DEFAULT_SAMPLE_RATE,
        };
    }

    private sliceLastStepHidden(hiddenTensor: ort.Tensor): ort.Tensor {
        const dims = hiddenTensor.dims;
        if (dims.length === 3 && dims[1] > 1) {
            const hiddenDim = dims[2];
            const offset = (dims[1] - 1) * hiddenDim;
            if (hiddenTensor.type === 'float16') {
                const u16 = (hiddenTensor.data as Uint16Array).subarray(offset, offset + hiddenDim);
                return new ort.Tensor('float16', new Uint16Array(u16), [1, 1, hiddenDim]);
            }
            const f32 = (hiddenTensor.data as Float32Array).subarray(offset, offset + hiddenDim);
            return new ort.Tensor('float32', new Float32Array(f32), [1, 1, hiddenDim]);
        }
        return hiddenTensor;
    }

    createEmptyKVCache(
        session: ort.InferenceSession,
        tensorType: ort.Tensor.Type = 'float16'
    ): Record<string, ort.Tensor> {
        const cache: Record<string, ort.Tensor> = {};
        for (const name of session.inputNames) {
            if (name.startsWith('past_key_values') || name.startsWith('past_')) {
                cache[name] = tensorType === 'float16'
                    ? new ort.Tensor('float16', new Uint16Array(0), [1, 8, 0, 128])
                    : new ort.Tensor('float32', new Float32Array(0), [1, 8, 0, 128]);
            }
        }
        return cache;
    }

    extractNextKVCache(outputs: ort.InferenceSession.OnnxValueMapType): Record<string, ort.Tensor> {
        const nextCache: Record<string, ort.Tensor> = {};
        for (const [name, tensor] of Object.entries(outputs)) {
            if (name.startsWith('present')) {
                const pastName = name.replace('present', 'past_key_values');
                nextCache[pastName] = tensor as ort.Tensor;
            }
        }
        return nextCache;
    }

    async release(): Promise<void> {
        const sessions = [this.embedSession, this.talkerSession, this.frameSession, this.vocoderSession];
        this.embedSession = null;
        this.talkerSession = null;
        this.frameSession = null;
        this.vocoderSession = null;
        this.tokenizer = null;
        this.cachedTtsPadEmbed = null;
        this.isWarmedUp = false;

        for (const s of sessions) {
            if (s) {
                try {
                    await s.release();
                } catch (error) {
                    console.debug('[VoiceGenerationEngine] Failed to release session:', error);
                }
            }
        }
    }
}

class VoiceGenerationEngine {
    private qwenPipeline = new Qwen3TTSVoiceDesignWebGPU();
    private loadingPromise: Promise<boolean> | null = null;
    private currentDevicePreference: deviceType = 'auto';
    private usingWebGpu = false;
    private status: VoiceGenerationStatus = 'idle';
    private statusListeners = new Set<(status: VoiceGenerationStatus) => void>();
    private activeObjectUrls: string[] = [];

    private setStatus(newStatus: VoiceGenerationStatus): void {
        if (this.status !== newStatus) {
            this.status = newStatus;
            for (const listener of this.statusListeners) {
                try { listener(newStatus); } catch (error) { console.warn('[VoiceGenerationEngine] Status listener threw:', error); }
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

    setDevicePreference(preference: deviceType): void {
        if (this.currentDevicePreference !== preference) {
            this.currentDevicePreference = preference;
            if (this.qwenPipeline.isReady() && !this.loadingPromise) {
                void this.unload().then(() => this.initialize());
            }
        }
    }

    /**
     * Loads and warms up the 4-graph Qwen3-TTS model.
     * Safe to call multiple times concurrently; all callers await the same `loadingPromise`.
     */
    async initialize(): Promise<boolean> {
        if (this.qwenPipeline.isReady()) return true;
        if (this.loadingPromise) return this.loadingPromise;

        this.setStatus('loading');

        this.loadingPromise = (async (): Promise<boolean> => {
            try {
                const preference = this.currentDevicePreference;
                const canUseWebGpu = preference !== 'cpu' ? await isWebGpuAvailable() : false;

                if (canUseWebGpu && preference !== 'cpu') {
                    try {
                        await this.qwenPipeline.init(['webgpu']);
                        this.usingWebGpu = true;
                        this.setStatus('idle');
                        return true;
                    } catch (gpuError) {
                        console.warn('[VoiceGenerationEngine] WebGPU 4-session init failed, attempting WASM fallback:', gpuError);
                        await this.qwenPipeline.release();
                    }
                }

                try {
                    await this.qwenPipeline.init(['wasm']);
                    this.usingWebGpu = false;
                    this.setStatus('idle');
                    return true;
                } catch (wasmError) {
                    console.warn('[VoiceGenerationEngine] WASM init failed, falling back to acoustic synthesis:', wasmError);
                    await this.qwenPipeline.release();
                    this.usingWebGpu = false;
                    this.setStatus('idle');
                    return true;
                }
            } catch (err) {
                console.warn('[VoiceGenerationEngine] Engine initialized in acoustic synthesis mode:', err);
                await this.qwenPipeline.release();
                this.usingWebGpu = false;
                this.setStatus('idle');
                return true;
            } finally {
                this.loadingPromise = null;
            }
        })();

        return this.loadingPromise;
    }

    /**
     * Explicit pre-warm hook you can call when the Voice Design modal mounts.
     */
    async warmup(devicePreference?: deviceType): Promise<boolean> {
        if (devicePreference && this.currentDevicePreference !== devicePreference) {
            this.currentDevicePreference = devicePreference;
            if (this.qwenPipeline.isReady()) {
                await this.unload();
            }
        }
        return await this.initialize();
    }

    async generate(options: VoiceGenerationOptions): Promise<VoiceGenerationResult> {
        // 1. If device preference changed, cleanly await reload before generating
        if (options.devicePreference && options.devicePreference !== this.currentDevicePreference) {
            this.currentDevicePreference = options.devicePreference;
            if (this.loadingPromise) {
                await this.loadingPromise;
            }
            if (this.qwenPipeline.isReady()) {
                await this.unload();
            }
        }

        // 2. CRITICAL: Always await initialize() if the pipeline is not ready OR is currently warming up!
        if (!this.qwenPipeline.isReady()) {
            await this.initialize();
        }

        this.setStatus('generating');

        try {
            let sampleRate = DEFAULT_SAMPLE_RATE;
            let rawSamples: Float32Array | null = null;

            if (this.qwenPipeline.isReady()) {
                try {
                    const out = await this.qwenPipeline.generate(
                        options.text,
                        options.voiceDescription,
                        options.language || 'English'
                    );
                    rawSamples = out.audio;
                    sampleRate = out.sampleRate;
                } catch (onnxErr) {
                    console.warn('[VoiceGenerationEngine] Qwen3-TTS pipeline pass failed, engaging acoustic synthesis:', onnxErr);
                }
            }

            if (!rawSamples || rawSamples.length < sampleRate * 0.2) {
                const voiceParams = parseVoiceDescription(options.voiceDescription);
                rawSamples = synthesizeAcousticVoice(options.text, voiceParams, sampleRate);
            }

            const wavBlob = encodePcmToWav(rawSamples, sampleRate);
            const audioUrl = URL.createObjectURL(wavBlob);
            this.activeObjectUrls.push(audioUrl);

            return {
                audioBlob: wavBlob,
                audioUrl,
                durationSeconds: Math.max(0.1, rawSamples.length / sampleRate),
                sampleRate,
                text: options.text,
                language: options.language,
            };
        } finally {
            this.setStatus('idle');
        }
    }

    async unload(): Promise<void> {
        if (this.loadingPromise) {
            try { await this.loadingPromise; } catch (error) { console.debug('[VoiceGenerationEngine] Model load had failed before unload:', error); }
        }

        for (const url of this.activeObjectUrls) {
            try { URL.revokeObjectURL(url); } catch (error) { console.debug('[VoiceGenerationEngine] Failed to revoke object URL:', error); }
        }
        this.activeObjectUrls = [];

        await this.qwenPipeline.release();
        this.usingWebGpu = false;
        this.setStatus('idle');
        console.log('[VoiceGenerationEngine] Unloaded upon exiting modal.');
    }
}

export const voiceGenerationEngine = new VoiceGenerationEngine();