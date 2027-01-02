// src/frontend_src/services/TextToSpeechModelEngine.ts

import { localAddress, localURL } from '../../configurations';
import { getCharacterVoiceURL } from '../storages/serverStorage';
import type { Character, TextToSpeechModel, TokenSampler, Voice, textType, TextMessage, ChatMessage } from '../types';
import {
    cloudEndpoints,
    openAiCompatibleLocalBackends,
} from '../dictionaries/textToSpeechModelInformation';
import { requireCorsBypass } from '../dictionaries/languageModelInformation';
import { getDecisionModelEngine } from './DecisionModelEngine';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { useGenerationStore } from '../hooks/useGenerationStore';
import { getPerspectiveMessageHistory } from '../utilities/timelineLogic';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';
import { sanitizeToolSyntax, sanitizeThinkingSyntax } from '../utilities/promptSyntax';

type TextToSpeechPipeline = ((
    text: string,
    options?: Record<string, unknown>
) => Promise<{ audio: Float32Array; sampling_rate: number }>) & {
    dispose?: () => Promise<void> | void;
};

const MAX_REF_CACHE_ENTRIES = 32;
const convertedRefAudioCache = new Map<string, string>();
const VOICE_DECISION_TIMEOUT_MS = 3500;
const VOICE_REF_FETCH_TIMEOUT_MS = 8000;
const TTS_SYNTHESIS_TIMEOUT_MS = 30000;

async function isWebGpuAvailable(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !('gpu' in navigator)) return false;
    try {
        const adapter = await navigator.gpu.requestAdapter();
        return adapter !== null;
    } catch (error) {
        console.debug('[TextToSpeechModelEngine] Using the fallback in isWebGpuAvailable() after an error:', error);
        return false;
    }
}

function encodeWav(samples: Float32Array, sampleRate = 24000): Blob {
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
    view.setUint16(20, 1, true); // PCM format
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeString(36, 'data');
    view.setUint32(40, samples.length * 2, true);

    let offset = 44;
    for (let i = 0; i < samples.length; i++, offset += 2) {
        const s = Math.max(-1, Math.min(1, samples[i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    }

    return new Blob([buffer], { type: 'audio/wav' });
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
        const slice = bytes.subarray(i, i + chunkSize);
        binary += String.fromCharCode(...slice);
    }
    return btoa(binary);
}

function base64ToBlob(base64: string, mimeType: string): Blob {
    const clean = base64.replace(/^data:[^;]+;base64,/, '');
    const byteString = atob(clean);
    const bytes = new Uint8Array(byteString.length);
    for (let i = 0; i < byteString.length; i++) {
        bytes[i] = byteString.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType });
}

/**
 * Ensures speaker reference audio sent to llama-server `/tts` is clean raw base64
 * in a supported format (WAV or MP3), transcoding OGG/FLAC/WebM in-browser once and caching.
 */
async function ensureLlamaCompatibleRefBase64(audioBase64: string): Promise<string> {
    const clean = audioBase64.replace(/^data:[^;]+;base64,/, '').trim();
    if (!clean) return '';

    const cacheKey = `${clean.length}:${clean.slice(0, 48)}:${clean.slice(-32)}`;
    const cached = convertedRefAudioCache.get(cacheKey);
    if (cached !== undefined) return cached;

    try {
        const prefixBytesStr = atob(clean.slice(0, 24));
        const isWav =
            prefixBytesStr.length >= 12 &&
            prefixBytesStr.startsWith('RIFF') &&
            prefixBytesStr.slice(8, 12) === 'WAVE';
        const isMp3 =
            (prefixBytesStr.length >= 3 && prefixBytesStr.startsWith('ID3')) ||
            (prefixBytesStr.length >= 2 &&
                prefixBytesStr.charCodeAt(0) === 0xff &&
                (prefixBytesStr.charCodeAt(1) & 0xe0) === 0xe0);

        if (isWav || isMp3) {
            return clean;
        }

        // Non-WAV/MP3 (e.g., OGG, FLAC, WebM): transcode to mono 24kHz WAV via Web Audio API
        const byteString = atob(clean);
        const rawBytes = new Uint8Array(byteString.length);
        for (let i = 0; i < byteString.length; i++) {
            rawBytes[i] = byteString.charCodeAt(i);
        }

        const audioCtx = new AudioContext({ sampleRate: 24000 });
        try {
            const decoded = await audioCtx.decodeAudioData(rawBytes.buffer);
            let mono = decoded.getChannelData(0);
            if (decoded.numberOfChannels > 1) {
                const mixed = new Float32Array(mono.length);
                for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
                    const chData = decoded.getChannelData(ch);
                    for (let i = 0; i < mixed.length; i++) {
                        mixed[i] += chData[i] / decoded.numberOfChannels;
                    }
                }
                mono = mixed;
            }
            const wavBlob = encodeWav(mono, decoded.sampleRate || 24000);
            const wavBuffer = new Uint8Array(await wavBlob.arrayBuffer());
            const convertedB64 = uint8ArrayToBase64(wavBuffer);

            if (convertedRefAudioCache.size >= MAX_REF_CACHE_ENTRIES) {
                const oldestKey = convertedRefAudioCache.keys().next().value;
                if (oldestKey !== undefined) convertedRefAudioCache.delete(oldestKey);
            }
            convertedRefAudioCache.set(cacheKey, convertedB64);
            return convertedB64;
        } finally {
            audioCtx.close().catch((error) => console.debug('[TextToSpeechModelEngine] Failed to close audio context:', error));
        }
    } catch (error) {
        console.debug('[TextToSpeechModelEngine] Using the fallback in ensureLlamaCompatibleRefBase64() after an error:', error);
        return clean;
    }
}

function extractCleanSamplerParameters(tokenSampler?: TokenSampler): Record<string, unknown> {
    if (!tokenSampler?.parameters) return {};
    const params = tokenSampler.parameters;
    const cleaned: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(params)) {
        if (key.startsWith('_')) continue;
        if (params[`_enabled_${key}`] === false) continue;
        if (value === undefined || value === null || value === '') continue;
        cleaned[key] = value;
    }
    return cleaned;
}

/**
 * Fetches a single voice reference clip for `character` by `voiceId` (or defaults to `character.voices[0].id`).
 */
export async function fetchVoiceReference(
    character: Character,
    voiceId?: string,
    signal?: AbortSignal,
): Promise<string | null> {
    if (signal?.aborted) return null;
    const targetVoiceId = voiceId?.trim() || character.voices?.[0]?.id?.trim();
    if (!targetVoiceId) return null;

    const voiceUrl = getCharacterVoiceURL(character.id, targetVoiceId);
    if (!voiceUrl) return null;

    const timeoutCtrl = new AbortController();
    const onExternalAbort = () => timeoutCtrl.abort();
    signal?.addEventListener('abort', onExternalAbort, { once: true });
    const timerId = setTimeout(() => timeoutCtrl.abort(), VOICE_REF_FETCH_TIMEOUT_MS);

    try {
        const response = await fetch(voiceUrl, { signal: timeoutCtrl.signal });
        if (!response.ok) return null;

        const blob = await response.blob();
        if (timeoutCtrl.signal.aborted) return null;
        return await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result as string);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
        });
    } catch (error) {
        console.debug('[TextToSpeechModelEngine] Using the fallback in fetchVoiceReference() after an error:', error);
        return null;
    } finally {
        clearTimeout(timerId);
        signal?.removeEventListener('abort', onExternalAbort);
    }
}

/**
 * Pre-fetches all configured `Voice` reference audio clips for `character` in parallel.
 * Returns a Map where key = `${character.id}:${voice.id}` and value = base64 data URL.
 */
export async function fetchAllCharacterVoiceReferences(
    character: Character,
    signal?: AbortSignal,
): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const voices = (character.voices ?? []).filter(v => Boolean(v?.id?.trim()));
    if (voices.length === 0 || signal?.aborted) return map;

    await Promise.all(
        voices.map(async (voice) => {
            const b64 = await fetchVoiceReference(character, voice.id, signal);
            if (b64) {
                map.set(`${character.id}:${voice.id}`, b64);
            }
        })
    );

    return map;
}

function formatVoiceCriterionDescription(voice: Voice, index: number): string {
    const parts: string[] = [];
    if (voice.expression) {
        parts.push(`Expression: ${voice.expression}`);
    }
    if (voice.language) {
        parts.push(`Language: ${voice.language}`);
    }
    if (voice.text?.trim()) {
        parts.push(`Reference Transcript: "${voice.text.trim()}"`);
    }
    if (parts.length === 0) {
        parts.push(`Voice Clip #${index + 1} (${voice.id})`);
    }
    return parts.join(' | ');
}

/**
 * Selects the best `Voice` entry from `character.voices` for a given `sentence`.
 * Uses `DecisionModelEngine.askChoice` when multiple voices exist and a Decision Model is ready,
 * or falls back to expression matching / first voice clip.
 */
export async function selectVoiceForSynthesis(
    character: Character,
    sentence: string,
    segmentTextType: textType = 'normal',
    currentExpression?: string | null,
    signal?: AbortSignal,
): Promise<Voice | undefined> {
    const voices = (character.voices ?? []).filter(v => Boolean(v?.id?.trim()));
    if (voices.length === 0) return undefined;
    if (voices.length === 1) return voices[0];

    const effectiveExpression = (
        currentExpression ??
        useGenerationStore.getState().currentCharacterExpression ??
        ''
    ).trim().toLowerCase();

    const dmEngine = getDecisionModelEngine();
    if (dmEngine.isReady() && !signal?.aborted) {
        const chatState = useRuntimeStore.getState();
        const interactionData = chatState.interactionData;
        const streamingText = useGenerationStore.getState().streamingText || '';

        let recentHistoryText = '';
        if (interactionData) {
            const localMsgs = getPerspectiveMessageHistory(
                interactionData,
                character,
                characterExternalTextMessageTypes,
            ) as TextMessage[];
            const recentMsgs = localMsgs.slice(-3);
            recentHistoryText = recentMsgs
                .map(m => {
                    const clean = sanitizeToolSyntax(
                        sanitizeThinkingSyntax(m.text),
                        (m as ChatMessage).toolExecutionResults,
                        true,
                    ).trim();
                    return clean ? `[${m.character.name}]: ${clean}` : '';
                })
                .filter(Boolean)
                .join('\n');
        }

        const stateParts = [
            `Character: ${character.name}`,
            character.voicePrompt ? `Character Voice Prompt: ${character.voicePrompt}` : '',
            effectiveExpression ? `Current Detected Emotion/Expression: ${effectiveExpression}` : '',
            recentHistoryText ? `Recent Conversation:\n${recentHistoryText}` : '',
            streamingText.trim() ? `Current Full Reply:\n${streamingText.trim()}` : '',
            `Target Sentence to Synthesize (${segmentTextType}): "${sentence}"`,
        ].filter(Boolean);

        const stateText = stateParts.join('\n\n');
        const instructions =
            `Select the most appropriate voice reference clip for ${character.name} to speak the Target Sentence ` +
            `based on emotional expression, vocal delivery, language, and reference transcript similarity.`;

        const maxChoices = Math.max(2, dmEngine.getMaxChoiceOptions(8));

        const runChoiceBatch = async (batch: Voice[]): Promise<Voice | undefined> => {
            if (batch.length === 0) return undefined;
            if (batch.length === 1) return batch[0];

            const criteria: Record<string, string> = {};
            batch.forEach((v, idx) => {
                criteria[v.id] = formatVoiceCriterionDescription(v, idx);
            });

            const timeoutCtrl = new AbortController();
            const onAbort = () => timeoutCtrl.abort();
            signal?.addEventListener('abort', onAbort, { once: true });
            const timerId = setTimeout(() => timeoutCtrl.abort(), VOICE_DECISION_TIMEOUT_MS);

            try {
                const ans = await dmEngine.askChoice(stateText, instructions, criteria, {
                    signal: timeoutCtrl.signal,
                    metadata: { numberOfMessages: 3 },
                });
                if (ans?.choice) {
                    const matched = batch.find(v => v.id === ans.choice);
                    if (matched) return matched;
                }
            } catch (error) {
                // Fall through to deterministic fallback on timeout or abort
                console.debug('[TextToSpeechModelEngine] Decision model choice failed, using the deterministic fallback:', error);
            } finally {
                clearTimeout(timerId);
                signal?.removeEventListener('abort', onAbort);
            }
            return undefined;
        };

        if (voices.length <= maxChoices) {
            const chosen = await runChoiceBatch(voices);
            if (chosen) return chosen;
        } else {
            // Tournament bracket when character has more voices than backend maxChoiceOptions
            let currentRound = [...voices];
            while (currentRound.length > maxChoices && !signal?.aborted) {
                const chunks: Voice[][] = [];
                for (let i = 0; i < currentRound.length; i += maxChoices) {
                    chunks.push(currentRound.slice(i, i + maxChoices));
                }
                const winners = await Promise.all(chunks.map(chunk => runChoiceBatch(chunk)));
                const validWinners = winners.filter((w): w is Voice => w !== undefined);
                if (validWinners.length === 0) break;
                currentRound = validWinners;
            }
            if (currentRound.length > 0 && !signal?.aborted) {
                const finalWinner = await runChoiceBatch(currentRound);
                if (finalWinner) return finalWinner;
            }
        }
    }

    // Deterministic Fallback: match active expression, then 'neutral', then first voice
    if (effectiveExpression) {
        const exprMatch = voices.find(v => v.expression?.toLowerCase() === effectiveExpression);
        if (exprMatch) return exprMatch;
    }
    const neutralMatch = voices.find(v => v.expression?.toLowerCase() === 'neutral');
    return neutralMatch ?? voices[0];
}

export class TextToSpeechModelEngine {
    private model: TextToSpeechModel | null = null;
    private runtimePort: number | undefined = undefined;
    private runningTextToSpeechModels: Record<string, { isRunning: boolean; port?: number }> = {};

    // In-browser Transformers.js pipeline state
    private pipeline: TextToSpeechPipeline | null = null;
    private pipelineLoading: Promise<void> | null = null;
    private activeAbortControllers = new Set<AbortController>();

    public abortAllInFlight(): void {
        for (const ctrl of this.activeAbortControllers) {
            try { ctrl.abort(); } catch (error) { console.debug('[TextToSpeechModelEngine] Failed to abort request:', error); }
        }
        this.activeAbortControllers.clear();
    }

    public disposePipeline(): void {
        this.abortAllInFlight();
        if (this.pipeline) {
            try {
                void Promise.resolve(this.pipeline.dispose?.()).catch((error) => console.debug('[TextToSpeechModelEngine] Failed to dispose speech pipeline:', error));
            } catch (error) {
                /* ignore disposal errors */
                console.debug('[TextToSpeechModelEngine] Failed to dispose speech pipeline:', error);
            }
            this.pipeline = null;
        }
        this.pipelineLoading = null;
    }

    setContext(model: TextToSpeechModel | null, port?: number): void {
        const changed =
            this.model?.id !== model?.id ||
            this.model?.backend !== model?.backend ||
            this.model?.model !== model?.model;

        this.model = model;
        const running = model?.id ? this.runningTextToSpeechModels[model.id] : undefined;
        this.runtimePort =
            port ??
            running?.port ??
            ((model?.parameters as Record<string, unknown> | undefined)?._runtimePort as number | undefined);

        if (changed) {
            this.disposePipeline();
        }
    }

    getContext(): TextToSpeechModel | null {
        return this.model;
    }

    getSelectedModelId(): string | null {
        return this.model?.id ?? null;
    }

    setRunningModels(runningModels: Record<string, { isRunning: boolean; port?: number }>): void {
        this.runningTextToSpeechModels = runningModels;
        if (this.model?.id) {
            const running = this.runningTextToSpeechModels[this.model.id];
            this.runtimePort =
                running?.port ??
                ((this.model.parameters as Record<string, unknown> | undefined)?._runtimePort as number | undefined);
        }
    }

    // ─── CORS Bypass Helper ───────────────────────────────────────────

    private applyCorsBypassIfNeeded(
        backendName: string | undefined,
        url: string,
        headers: Record<string, string>,
        body: string,
    ): { url: string; headers: Record<string, string>; body: string } {
        if (
            !backendName ||
            !requireCorsBypass.has(backendName) ||
            url.startsWith(localURL) ||
            url.startsWith(localAddress)
        ) {
            return { url, headers, body };
        }

        return {
            url: `${localURL}/api/cloud/proxy`,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                targetUrl: url,
                headers,
                body,
            }),
        };
    }

    private async ensureInBrowserPipeline(): Promise<TextToSpeechPipeline> {
        if (this.pipeline) return this.pipeline;
        if (this.pipelineLoading) {
            await this.pipelineLoading;
            if (!this.pipeline) throw new Error('In-browser Text-to-Speech pipeline failed to load.');
            return this.pipeline;
        }

        const modelIdentifier = this.model?.model;
        if (!modelIdentifier) {
            throw new Error('Model path or HuggingFace repo identifier is required for Transformers Text-to-Speech.');
        }

        this.pipelineLoading = (async () => {
            const { pipeline } = await import('@huggingface/transformers');
            const useWebGpu = await isWebGpuAvailable();

            if (useWebGpu) {
                try {
                    this.pipeline = (await pipeline('text-to-speech', modelIdentifier, {
                        dtype: 'fp32',
                        device: 'webgpu',
                    })) as unknown as TextToSpeechPipeline;
                    return;
                } catch (e) {
                    console.warn('[TextToSpeechModelEngine] WebGPU failed, falling back to CPU:', e);
                    this.disposePipeline();
                }
            }

            this.pipeline = (await pipeline('text-to-speech', modelIdentifier, {
                dtype: 'fp32',
                device: 'cpu',
            })) as unknown as TextToSpeechPipeline;
        })();

        try {
            await this.pipelineLoading;
        } finally {
            this.pipelineLoading = null;
        }

        if (!this.pipeline) throw new Error('In-browser Text-to-Speech pipeline failed to load.');
        return this.pipeline;
    }

    async synthesize(
        text: string,
        tokenSampler: TokenSampler | undefined,
        audioBase64: string,
        transcript: string,
        language?: string,
        voicePrompt?: string,
        signal?: AbortSignal,
    ): Promise<Blob | null> {
        if (!text?.trim() || signal?.aborted) return null;
        if (!this.model) {
            throw new Error('No Text-to-Speech model configured or selected.');
        }

        const backend = this.model.backend || 'Llama.cpp';
        const apiKey = this.model.apiKey;
        const cleanSamplerParams = extractCleanSamplerParameters(tokenSampler);

        const reqAbortCtrl = new AbortController();
        const onExternalAbort = () => reqAbortCtrl.abort();
        if (signal) {
            if (signal.aborted) return null;
            signal.addEventListener('abort', onExternalAbort, { once: true });
        }
        const timeoutId = setTimeout(() => reqAbortCtrl.abort(), TTS_SYNTHESIS_TIMEOUT_MS);
        this.activeAbortControllers.add(reqAbortCtrl);

        try {
            // ─── 1. In-Browser Transformers.js (Zero Server Setup) ───
            if (backend === 'Transformers' && !apiKey && !this.runtimePort) {
                const pipe = await this.ensureInBrowserPipeline();
                if (reqAbortCtrl.signal.aborted) return null;
                const options: Record<string, unknown> = {
                    ...cleanSamplerParams,
                    ...(voicePrompt
                        ? {
                              instruct: voicePrompt,
                              instructions: voicePrompt,
                              voice_prompt: voicePrompt,
                          }
                        : {}),
                };
                const out = await pipe(text, options);
                if (reqAbortCtrl.signal.aborted) return null;
                return encodeWav(out.audio, out.sampling_rate || 24000);
            }

            // ─── 2. Inworld TTS API (Basic Auth + JSON Base64 Audio) ───
            if (backend === 'Inworld' && apiKey) {
                const url = cloudEndpoints['Inworld'] || 'https://api.inworld.ai/tts/v1/voice';
                const headers: Record<string, string> = {
                    'Content-Type': 'application/json',
                    Authorization: `Basic ${apiKey}`,
                };
                const rawBody = JSON.stringify({
                    text,
                    modelId: this.model.model,
                    voiceId: (cleanSamplerParams.voice as string) || 'Sarah',
                    ...(voicePrompt
                        ? {
                              voicePrompt,
                              instructions: voicePrompt,
                          }
                        : {}),
                    audioConfig: { audioEncoding: 'MP3' },
                });

                const resolvedReq = this.applyCorsBypassIfNeeded(backend, url, headers, rawBody);
                const response = await fetch(resolvedReq.url, {
                    method: 'POST',
                    headers: resolvedReq.headers,
                    body: resolvedReq.body,
                    signal: reqAbortCtrl.signal,
                });

                if (!response.ok) {
                    const err = await response.text();
                    throw new Error(`Inworld TTS API Error ${response.status}: ${err}`);
                }

                const json = (await response.json()) as { audioContent?: string };
                if (reqAbortCtrl.signal.aborted) return null;
                if (!json.audioContent) {
                    throw new Error('Inworld TTS response missing audioContent.');
                }
                return base64ToBlob(json.audioContent, 'audio/mpeg');
            }

            // ─── 3. Llama.cpp Persistent Server Daemon (`POST /tts`) ───
            if (backend === 'Llama.cpp' && !apiKey) {
                if (!this.runtimePort) {
                    throw new Error(
                        `Llama.cpp Text-to-Speech model "${this.model.name}" is not loaded on any port.`
                    );
                }

                const url = `${localAddress}:${this.runtimePort}/tts`;
                const bodyObj: Record<string, unknown> = {
                    input: text,
                    response_format: 'wav',
                    ...cleanSamplerParams,
                };

                if (tokenSampler?.maximumNumberOfTokens && tokenSampler.maximumNumberOfTokens > 0) {
                    bodyObj.n_predict = tokenSampler.maximumNumberOfTokens;
                }

                const effectiveLang = language || this.model.language;
                if (effectiveLang) {
                    bodyObj.lang = effectiveLang;
                }

                if (voicePrompt) {
                    bodyObj.instruct = voicePrompt;
                    bodyObj.instructions = voicePrompt;
                    bodyObj.voice_prompt = voicePrompt;
                }

                if (audioBase64) {
                    // llama-server forbids combining a predefined `voice` with `speaker_ref_b64`
                    delete bodyObj.voice;
                    bodyObj.speaker_ref_b64 = await ensureLlamaCompatibleRefBase64(audioBase64);
                    if (reqAbortCtrl.signal.aborted) return null;
                    if (transcript) {
                        bodyObj.speaker_ref_text = transcript;
                    }
                }

                const response = await fetch(url, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(bodyObj),
                    signal: reqAbortCtrl.signal,
                });

                if (!response.ok) {
                    const err = await response.text();
                    throw new Error(`Llama.cpp TTS Error ${response.status}: ${err}`);
                }

                return await response.blob();
            }

            // ─── 4. OpenAI-Compatible Standard (Cloud or Loaded Local Daemons) ───
            const isCloudEndpoint = Boolean(apiKey) && Boolean(cloudEndpoints[backend]);
            const isOpenAiFormat =
                isCloudEndpoint ||
                backend === 'Other' ||
                openAiCompatibleLocalBackends.has(backend) ||
                Boolean(this.runtimePort);

            if (isOpenAiFormat) {
                let url = '';
                if (backend === 'Other') {
                    url = this.model.model || '';
                    if (!url) throw new Error("Custom URL is required in 'Model' for 'Other' backend.");
                } else if (isCloudEndpoint) {
                    url = cloudEndpoints[backend];
                } else {
                    if (!this.runtimePort) {
                        throw new Error(
                            `Local Text-to-Speech model "${this.model.name}" (${backend}) is not loaded on any port.`
                        );
                    }
                    url = `${localAddress}:${this.runtimePort}/v1/audio/speech`;
                }

                const effectiveLang = language || this.model.language;
                const bodyObj: Record<string, unknown> = {
                    ...(this.model.model && backend !== 'Other' ? { model: this.model.model } : {}),
                    input: text,
                    voice: (cleanSamplerParams.voice as string) || (backend === 'onnx-audio' ? '0' : 'alloy'),
                    response_format: 'wav',
                    ...(effectiveLang ? { language: effectiveLang } : {}),
                    ...cleanSamplerParams,
                };

                if (voicePrompt) {
                    bodyObj.instructions = voicePrompt;
                    bodyObj.instruct = voicePrompt;
                    bodyObj.voice_prompt = voicePrompt;
                    if (!bodyObj.task_type) {
                        bodyObj.task_type = 'VoiceDesign';
                    }
                }

                const headers: Record<string, string> = {
                    'Content-Type': 'application/json',
                    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
                };
                const rawBody = JSON.stringify(bodyObj);
                const resolvedReq = this.applyCorsBypassIfNeeded(backend, url, headers, rawBody);

                const response = await fetch(resolvedReq.url, {
                    method: 'POST',
                    headers: resolvedReq.headers,
                    body: resolvedReq.body,
                    signal: reqAbortCtrl.signal,
                });

                if (!response.ok) {
                    const err = await response.text();
                    throw new Error(`TTS API Error ${response.status}: ${err}`);
                }

                return await response.blob();
            }

            throw new Error(`Unsupported or unloaded Text-to-Speech backend: ${backend}`);
        } finally {
            clearTimeout(timeoutId);
            this.activeAbortControllers.delete(reqAbortCtrl);
            if (signal) {
                signal.removeEventListener('abort', onExternalAbort);
            }
        }
    }
}

// ─── Singleton Accessor ──────────────────────────────────────────────

let instance: TextToSpeechModelEngine | null = null;

export function getTextToSpeechModelEngine(): TextToSpeechModelEngine {
    if (!instance) instance = new TextToSpeechModelEngine();
    return instance;
}

export function resetTextToSpeechModelEngine(): void {
    instance?.disposePipeline();
    instance = null;
}