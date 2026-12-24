// src/frontend_src/services/StreamingVoiceTracker.ts

import { StreamingVoicePlayer, type VoicePlaybackProgress } from './StreamingVoicePlayer';
import {
    getTextToSpeechModelEngine,
    fetchVoiceReference,
    fetchAllCharacterVoiceReferences,
    selectVoiceForSynthesis,
} from './TextToSpeechModelEngine';
import { getTextToSpeechModelStrategyEngine } from './TextToSpeechModelStrategyEngine';
import { extractNarratableText, type NarratableSegment } from '../utilities/voiceTextExtractor';
import { useChatStore } from '../hooks/useChatStore';
import { useGenerationStore } from '../hooks/useGenerationStore';
import type { Character, TextToSpeechModel, TokenSampler, Voice, textType } from '../types';

export type VoiceLineSelector = (
    targetCharacter: Character,
    sentence: string,
    segmentTextType: textType,
    signal?: AbortSignal,
) => Promise<Voice | undefined>;

interface PendingJob {
    sequenceId: number;
    passId: number;
    sentence: string;
    textType: textType;
}

const activeNarratingTrackers = new Set<StreamingVoiceTracker>();

function markTrackerNarrating(tracker: StreamingVoiceTracker, narrating: boolean): void {
    if (narrating) {
        activeNarratingTrackers.add(tracker);
    } else {
        activeNarratingTrackers.delete(tracker);
    }
    const nextIsNarrating = activeNarratingTrackers.size > 0;
    if (useGenerationStore.getState().isNarrating !== nextIsNarrating) {
        useGenerationStore.setState({ isNarrating: nextIsNarrating });
    }
}

function isSingleTtsModelRunnable(
    model: TextToSpeechModel | null | undefined,
    runningMap: Record<string, { isRunning?: boolean; port?: number }> | undefined,
): boolean {
    if (!model) return false;
    if (model.apiKey && model.backend) return true;
    if (model.backend === 'Transformers' && !model.apiKey) return Boolean(model.model?.trim());
    if (model.backend === 'Other') return Boolean(model.model?.trim());
    const running = runningMap?.[model.id];
    const runtimePort =
        running?.port ??
        ((model.parameters as Record<string, unknown> | undefined)?._runtimePort as number | undefined);
    return Boolean(runtimePort);
}

export class StreamingVoiceTracker {
    private buffer = '';
    private sentenceAccumulator = '';
    private pendingSegmentType: textType = 'normal';
    private processedSegments: NarratableSegment[] = [];

    private player: StreamingVoicePlayer;
    private character: Character;
    private allCharacters: Character[];
    private voiceLineSelector?: VoiceLineSelector;

    private isActive = false;
    private isKilled = false;
    private isFlushing = false;
    private hasVoiceConfigured = false;
    private startPromise: Promise<boolean> | null = null;
    private abortController = new AbortController();

    // Keyed by `${characterId}:${voiceId}` -> base64 audio string
    private voiceReferences: Map<string, string> = new Map();

    private passGeneration = 0;
    private nextSequenceId = 0;
    private nextPlaySequenceId = 0;

    private sentenceTextsBySequenceId: Map<number, string> = new Map();
    private completedAudioBuffers: Map<number, ArrayBuffer> = new Map();
    private inFlightPromises: Promise<void>[] = [];

    // Keep first chunk short (12 chars) for instant time-to-first-audio; steady chunks at 45 chars
    private readonly INITIAL_CHUNK_MIN_CHARS = 12;
    private readonly STEADY_CHUNK_MIN_CHARS = 45;
    private isFirstChunkSent = false;

    private activeRequests = 0;
    private pendingSentences: PendingJob[] = [];

    constructor(
        character: Character,
        allCharacters: Character[] = [],
        voiceLineSelector?: VoiceLineSelector,
    ) {
        this.character = character;
        this.allCharacters = allCharacters;
        this.voiceLineSelector = voiceLineSelector;
        this.player = new StreamingVoicePlayer();

        const state = useChatStore.getState() as any;
        const hasStrategy = Boolean(state.activeTextToSpeechModelStrategy?.textToSpeechModelIds?.length);
        const hasReadyModel = isSingleTtsModelRunnable(
            state.selectedTextToSpeechModel,
            state.runningTextToSpeechModels,
        );
        this.hasVoiceConfigured = hasStrategy || hasReadyModel;
    }

    /**
     * Local GPU backends (Llama.cpp, sherpa-onnx) synthesize 1 sentence fastest when given 100% GPU focus
     * (pipelining Sentence N+1 while Sentence N plays in WebAudio).
     * Cloud backends can overlap 2 requests AFTER Sentence #0 has started playing.
     */
    private getEffectiveMaxConcurrency(): number {
        if (this.nextPlaySequenceId === 0) {
            // Never split GPU/network bandwidth before the very first sentence starts playing!
            return 1;
        }
        const selected = (useChatStore.getState() as any).selectedTextToSpeechModel as TextToSpeechModel | null;
        const isLocalSingleGpu =
            !selected?.apiKey &&
            (selected?.backend === 'Llama.cpp' || selected?.backend === 'sherpa-onnx' || selected?.backend === 'Transformers');
        return isLocalSingleGpu ? 1 : 2;
    }

    start(): Promise<boolean> {
        if (!this.hasVoiceConfigured || this.isKilled) {
            this.isActive = false;
            return Promise.resolve(false);
        }

        const initSignal = this.abortController.signal;

        this.startPromise = (async () => {
            try {
                // Best-effort pre-fetch of all voice reference clips for the main speaking character
                if (this.character?.voices?.length) {
                    const mainRefs = await fetchAllCharacterVoiceReferences(this.character, initSignal);
                    for (const [key, b64] of mainRefs.entries()) {
                        this.voiceReferences.set(key, b64);
                    }
                }

                if (this.isKilled) return false;

                const profile = useChatStore.getState().interactionData?.profile;
                const narrateTextCharacterIds = profile?.narrateTextCharacterIds;
                if (narrateTextCharacterIds) {
                    const idsToFetch = new Set(
                        Object.values(narrateTextCharacterIds).filter(id => id && id !== this.character.id)
                    );
                    await Promise.all(Array.from(idsToFetch).map(async (id) => {
                        if (this.isKilled || !id) return;
                        const char = this.allCharacters.find(c => c.id === id);
                        if (char?.voices?.length) {
                            const charRefs = await fetchAllCharacterVoiceReferences(char, initSignal);
                            if (!this.isKilled) {
                                for (const [key, b64] of charRefs.entries()) {
                                    this.voiceReferences.set(key, b64);
                                }
                            }
                        }
                    }));
                }

                if (this.isKilled) return false;

                await this.player.init();
                if (this.isKilled) {
                    this.player.stop();
                    return false;
                }

                this.isActive = true;
                this.processPendingQueue();
                return true;
            } catch (e) {
                console.error('[StreamingVoiceTracker] Voice start failed:', e);
                this.isActive = false;
                this.hasVoiceConfigured = false;
                this.player.stop();
                markTrackerNarrating(this, false);
                return false;
            }
        })();

        return this.startPromise;
    }

    resetPass(): void {
        this.passGeneration++;
        this.abortController.abort();
        this.abortController = new AbortController();
        this.processedSegments = [];
        this.buffer = '';
        this.sentenceAccumulator = '';
        this.pendingSegmentType = 'normal';
        this.isFirstChunkSent = false;
        this.completedAudioBuffers.clear();
        this.pendingSentences = [];
        // Advance play sequence cursor monotonically so new pass chunks never collide with prior scheduled chunks
        this.nextPlaySequenceId = this.nextSequenceId;
    }

    seed(text: string): void {
        if (!text) return;
        const profile = useChatStore.getState().interactionData?.profile;
        const narrateTexts = profile?.narrateTexts;
        const segments = extractNarratableText(text, narrateTexts);
        this.processedSegments = segments;

        if (segments.length > 0) {
            this.pendingSegmentType = segments[segments.length - 1].textType;
        }
    }

    feed(text: string): void {
        if (this.isKilled || this.isFlushing || !this.hasVoiceConfigured) return;

        const profile = useChatStore.getState().interactionData?.profile;
        const narrateTexts = profile?.narrateTexts;
        const newSegments = extractNarratableText(text, narrateTexts);

        let i = 0;
        while (i < this.processedSegments.length && i < newSegments.length) {
            if (this.processedSegments[i].text === newSegments[i].text) {
                i++;
            } else {
                break;
            }
        }

        if (i < newSegments.length) {
            if (i < this.processedSegments.length) {
                const oldText = this.processedSegments[i].text;
                const newText = newSegments[i].text;
                const delta = newText.startsWith(oldText) ? newText.slice(oldText.length) : newText;

                if (delta.length > 0) {
                    this.processSegmentDelta(delta, newSegments[i].textType);
                }

                this.processedSegments[i] = newSegments[i];
                i++;
            }

            for (; i < newSegments.length; i++) {
                this.processSegmentDelta(newSegments[i].text, newSegments[i].textType);
                this.processedSegments.push(newSegments[i]);
            }
        }
    }

    private processSegmentDelta(delta: string, type: textType): void {
        if (type !== this.pendingSegmentType) {
            if (this.sentenceAccumulator.length > 0) {
                this.queueSentence(this.sentenceAccumulator, this.pendingSegmentType);
                this.sentenceAccumulator = '';
            }

            if (this.buffer.length > 0) {
                this.sentenceAccumulator += this.buffer;
                this.queueSentence(this.sentenceAccumulator, this.pendingSegmentType);
                this.sentenceAccumulator = '';
                this.buffer = '';
            }
        }

        this.pendingSegmentType = type;
        this.buffer += delta;

        const boundaryRegex = /(?:((?<!\.\s*)\.(?!\s*\.)|[!?！？]+|。)|([…‥]|(?:\.\s*){2,})\s+(?=[A-ZÀ-ÖØ-ßА-Я]))(?:\s+|$)/gu;

        let match: RegExpExecArray | null;
        while ((match = boundaryRegex.exec(this.buffer)) !== null) {
            const punctuation = match[1] || match[2] || '';
            const sentenceEnd = match.index + punctuation.length;

            const rawSentence = this.buffer.substring(0, sentenceEnd).trim();
            this.buffer = this.buffer.substring(sentenceEnd);
            boundaryRegex.lastIndex = 0;

            if (!rawSentence) continue;

            if (this.sentenceAccumulator) {
                this.sentenceAccumulator += ` ${rawSentence}`;
            } else {
                this.sentenceAccumulator = rawSentence;
            }

            const targetMinLength = this.isFirstChunkSent
                ? this.STEADY_CHUNK_MIN_CHARS
                : this.INITIAL_CHUNK_MIN_CHARS;

            if (this.sentenceAccumulator.length >= targetMinLength) {
                this.queueSentence(this.sentenceAccumulator, this.pendingSegmentType);
                this.sentenceAccumulator = '';
                this.isFirstChunkSent = true;
            }
        }
    }

    private queueSentence(sentence: string, textType: textType): void {
        const trimmed = sentence.trim();
        if (this.isKilled || !this.hasVoiceConfigured || !trimmed) return;

        markTrackerNarrating(this, true);

        const currentSequenceId = this.nextSequenceId++;
        this.sentenceTextsBySequenceId.set(currentSequenceId, trimmed);
        this.pendingSentences.push({
            sequenceId: currentSequenceId,
            passId: this.passGeneration,
            sentence: trimmed,
            textType,
        });

        this.processPendingQueue();
    }

    private processPendingQueue(): void {
        if (!this.isActive || this.isKilled) return;

        const maxConcurrent = this.getEffectiveMaxConcurrency();
        while (this.pendingSentences.length > 0 && this.activeRequests < maxConcurrent) {
            const job = this.pendingSentences.shift()!;
            this.activeRequests++;

            const promise = this.executeSynthesis(job.sequenceId, job.passId, job.sentence, job.textType);
            this.inFlightPromises.push(promise);

            promise.finally(() => {
                this.activeRequests--;
                this.inFlightPromises = this.inFlightPromises.filter(p => p !== promise);
                this.processPendingQueue();
            });
        }
    }

    private resolveSynthesisEngine() {
        const state = useChatStore.getState() as any;
        if (state.activeTextToSpeechModelStrategy) {
            try {
                return getTextToSpeechModelStrategyEngine();
            } catch {
                if (isSingleTtsModelRunnable(state.selectedTextToSpeechModel, state.runningTextToSpeechModels)) {
                    return getTextToSpeechModelEngine();
                }
                return null;
            }
        }
        return isSingleTtsModelRunnable(state.selectedTextToSpeechModel, state.runningTextToSpeechModels)
            ? getTextToSpeechModelEngine()
            : null;
    }

    private async getOrFetchVoiceBase64(
        character: Character,
        voiceId: string,
        signal?: AbortSignal,
    ): Promise<string> {
        const cacheKey = `${character.id}:${voiceId}`;
        const cached = this.voiceReferences.get(cacheKey);
        if (cached !== undefined) return cached;

        const fetched = await fetchVoiceReference(character, voiceId, signal);
        if (fetched && !this.isKilled && !signal?.aborted) {
            this.voiceReferences.set(cacheKey, fetched);
            return fetched;
        }
        return '';
    }

    private async executeSynthesis(sequenceId: number, passId: number, sentence: string, textType: textType): Promise<void> {
        if (this.isKilled || passId !== this.passGeneration) return;

        const state = useChatStore.getState();
        const profile = state.interactionData?.profile;
        const narrateTextCharacterIds = profile?.narrateTextCharacterIds;

        let targetChar = this.character;
        if (narrateTextCharacterIds?.[textType]) {
            const overrideId = narrateTextCharacterIds[textType];
            const overrideChar = this.allCharacters.find(c => c.id === overrideId);
            if (overrideChar) {
                targetChar = overrideChar;
            }
        }

        const passSignal = this.abortController.signal;
        const currentExpression = useGenerationStore.getState().currentCharacterExpression;

        try {
            const engine = this.resolveSynthesisEngine();
            if (!engine || passSignal.aborted) {
                if (!this.isKilled && passId === this.passGeneration) {
                    this.completedAudioBuffers.set(sequenceId, new ArrayBuffer(0));
                }
                return;
            }

            const selectedVoice = this.voiceLineSelector
                ? await this.voiceLineSelector(targetChar, sentence, textType, passSignal)
                : await selectVoiceForSynthesis(targetChar, sentence, textType, currentExpression, passSignal);

            if (this.isKilled || passId !== this.passGeneration || passSignal.aborted) return;

            const base64 = selectedVoice
                ? await this.getOrFetchVoiceBase64(targetChar, selectedVoice.id, passSignal)
                : '';

            if (this.isKilled || passId !== this.passGeneration || passSignal.aborted) return;

            const transcript = selectedVoice?.text || '';
            const language = selectedVoice?.language;
            const voicePrompt = targetChar.voicePrompt;
            const tokenSampler: TokenSampler | undefined =
                profile?.characterTextToSpeechModelTokenSampler ?? targetChar.textToSpeechModelTokenSampler;

            const blob = await engine.synthesize(
                sentence,
                tokenSampler,
                base64,
                transcript,
                language,
                voicePrompt,
                passSignal,
            );

            if (this.isKilled || passId !== this.passGeneration || passSignal.aborted) return;

            if (blob && blob.size > 0) {
                const arrayBuffer = await blob.arrayBuffer();
                if (!this.isKilled && passId === this.passGeneration && !passSignal.aborted) {
                    this.completedAudioBuffers.set(sequenceId, arrayBuffer);
                }
            } else {
                this.completedAudioBuffers.set(sequenceId, new ArrayBuffer(0));
            }
        } catch (e) {
            if (this.isKilled || passId !== this.passGeneration || passSignal.aborted) return;
            console.warn(`[StreamingVoiceTracker] Synthesis failed for sentence #${sequenceId}:`, e);
            this.completedAudioBuffers.set(sequenceId, new ArrayBuffer(0));
        } finally {
            if (!this.isKilled && passId === this.passGeneration) {
                this.processPlaybackQueue();
                // Re-check queue in case concurrency limit increased after Sentence #0
                this.processPendingQueue();
            }
        }
    }

    private processPlaybackQueue(): void {
        while (this.completedAudioBuffers.has(this.nextPlaySequenceId)) {
            const seqId = this.nextPlaySequenceId;
            const audioBuffer = this.completedAudioBuffers.get(seqId)!;
            this.completedAudioBuffers.delete(seqId);
            this.nextPlaySequenceId++;

            if (audioBuffer.byteLength > 0 && !this.isKilled) {
                this.player.enqueue(audioBuffer, seqId);
            }
        }
    }

    setDucking(ducked: boolean, duckGainRatio: number): void {
        this.player.setDucking(ducked, duckGainRatio);
    }

    getPlaybackProgress(): VoicePlaybackProgress | null {
        return this.player.getPlaybackProgress();
    }

    /**
     * Truncates `fullRawText` to the exact spoken word horizon at the moment of user interruption
     * so the character only remembers what was actually spoken out loud, ending with `—`.
     */
    getSpokenTextAtInterruption(fullRawText: string): string {
        if (!fullRawText) return '';
        const progress = this.player.getPlaybackProgress();
        if (!progress) return '';

        const { activeSequenceId, progressRatio } = progress;
        const activeSentence = this.sentenceTextsBySequenceId.get(activeSequenceId);
        if (!activeSentence) return fullRawText;

        const words = activeSentence.trim().split(/\s+/).filter(Boolean);
        if (words.length === 0) return fullRawText;

        const spokenWordCount = Math.max(1, Math.ceil(words.length * progressRatio));
        const spokenSentencePrefix = words.slice(0, spokenWordCount).join(' ');

        // Locate the active sentence (or its spoken prefix) inside fullRawText after any prior spoken sentences
        let searchFromIdx = 0;
        for (let seq = 0; seq < activeSequenceId; seq++) {
            const prevSentence = this.sentenceTextsBySequenceId.get(seq);
            if (!prevSentence) continue;
            const firstWord = prevSentence.trim().split(/\s+/)[0];
            if (firstWord) {
                const foundIdx = fullRawText.indexOf(firstWord, searchFromIdx);
                if (foundIdx !== -1) {
                    searchFromIdx = foundIdx + firstWord.length;
                }
            }
        }

        const lastSpokenWord = words[spokenWordCount - 1].replace(/[.,!?;:"'”’)+]+$/, '');
        let cutoffIdx = -1;

        const exactPrefixIdx = fullRawText.indexOf(spokenSentencePrefix, searchFromIdx);
        if (exactPrefixIdx !== -1) {
            cutoffIdx = exactPrefixIdx + spokenSentencePrefix.length;
        } else if (lastSpokenWord) {
            // Walk word by word from searchFromIdx to find the exact spoken word position in raw markdown text
            let cursor = searchFromIdx;
            for (let wIdx = 0; wIdx < spokenWordCount; wIdx++) {
                const token = words[wIdx].replace(/^[("“‘*_[]+|[.,!?;:"'”’)*_\]]+$/g, '');
                if (!token) continue;
                const pos = fullRawText.indexOf(token, cursor);
                if (pos !== -1) {
                    cursor = pos + token.length;
                    cutoffIdx = cursor;
                }
            }
        }

        if (cutoffIdx === -1) {
            return `${spokenSentencePrefix}—`;
        }

        const truncated = fullRawText.slice(0, cutoffIdx).replace(/[.,!?;:\s]+$/, '');
        // Close any unclosed markdown emphasis (* or ") opened in the truncated prefix
        const quoteCount = (truncated.match(/"/g) || []).length;
        const asteriskCount = (truncated.match(/(?<!\*)\*(?!\*)/g) || []).length;
        let suffix = '—';
        if (quoteCount % 2 === 1) suffix += '"';
        if (asteriskCount % 2 === 1) suffix += '*';

        return `${truncated}${suffix}`;
    }

    private async drainRemainingAndPlay(): Promise<void> {
        if (this.startPromise) {
            await this.startPromise;
        }

        if (this.isKilled || !this.hasVoiceConfigured || !this.isActive) {
            this.pendingSentences = [];
            this.buffer = '';
            this.sentenceAccumulator = '';
            this.isActive = false;
            this.isFirstChunkSent = false;
            return;
        }

        let remaining = this.sentenceAccumulator;
        if (this.buffer.length > 0) {
            remaining = (remaining ? `${remaining} ` : '') + this.buffer;
        }

        if (remaining.trim().length > 0) {
            this.queueSentence(remaining, this.pendingSegmentType);
        }
        this.sentenceAccumulator = '';
        this.buffer = '';

        if (this.nextSequenceId === 0) {
            this.isActive = false;
            this.isFirstChunkSent = false;
            return;
        }

        this.processPendingQueue();

        while (this.pendingSentences.length > 0 || this.activeRequests > 0) {
            if (this.isKilled) break;
            if (this.inFlightPromises.length > 0) {
                await Promise.allSettled([...this.inFlightPromises]);
            } else {
                await new Promise(resolve => setTimeout(resolve, 40));
            }
        }

        if (this.isKilled) return;

        this.processPlaybackQueue();
        await this.player.waitUntilFinished();
        this.isActive = false;
        this.isFirstChunkSent = false;
    }

    async flushAndStop(): Promise<void> {
        this.isFlushing = true;
        try {
            await this.drainRemainingAndPlay();
        } finally {
            this.player.stop();
            markTrackerNarrating(this, false);
        }
    }

    async waitForPlaybackCompletion(): Promise<void> {
        this.isFlushing = true;
        try {
            await this.drainRemainingAndPlay();
        } finally {
            this.player.stop();
            markTrackerNarrating(this, false);
        }
    }

    stopImmediate(): void {
        this.isKilled = true;
        this.passGeneration++;
        this.abortController.abort();
        this.isActive = false;
        this.hasVoiceConfigured = false;
        this.isFirstChunkSent = false;
        this.player.stop();
        this.sentenceTextsBySequenceId.clear();
        this.completedAudioBuffers.clear();
        this.inFlightPromises = [];
        this.pendingSentences = [];
        this.activeRequests = 0;
        this.buffer = '';
        this.sentenceAccumulator = '';
        this.processedSegments = [];
        markTrackerNarrating(this, false);
    }
}