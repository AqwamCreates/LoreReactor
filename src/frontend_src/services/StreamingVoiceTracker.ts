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
import { useRuntimeStore } from '../hooks/useRuntimeStore';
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

const SPEECH_CONTENT_REGEX = /[\p{L}\p{N}]/u;
const CLOSED_THINK_PREFIX_REGEX =
    /^(?:\s*(?:<think>[\s\S]*?<\/think>|◁think▷[\s\S]*?◁\/think▷|\[THINK\][\s\S]*?\[\/THINK\]|<\|begin_of_thought\|>[\s\S]*?<\|end_of_thought\|>))+/i;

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

function splitSpokenUnits(sentence: string): { units: string[]; joinWithSpace: boolean } {
    const trimmed = sentence.trim();
    if (!trimmed) return { units: [], joinWithSpace: true };

    const whitespaceTokens = trimmed.split(/\s+/).filter(Boolean);
    const hasUnspacedCjk = whitespaceTokens.length === 1 && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(trimmed);

    if (!hasUnspacedCjk) {
        return { units: whitespaceTokens, joinWithSpace: true };
    }

    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
        const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
        const units: string[] = [];
        for (const seg of segmenter.segment(trimmed)) {
            if (seg.segment && seg.segment.trim()) {
                units.push(seg.segment);
            }
        }
        if (units.length > 0) {
            return { units, joinWithSpace: false };
        }
    }

    return { units: Array.from(trimmed), joinWithSpace: false };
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
    private initAbortController = new AbortController();
    private passAbortController = new AbortController();

    // Keyed by `${characterId}:${voiceId}` -> base64 audio string
    private voiceReferences: Map<string, string> = new Map();

    private passGeneration = 0;
    private nextSequenceId = 0;
    private nextPlaySequenceId = 0;

    private sentenceTextsBySequenceId: Map<number, string> = new Map();
    private enqueuedSequenceIds: Set<number> = new Set();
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

        const state = useRuntimeStore.getState();
        const hasStrategy = Boolean(state.activeTextToSpeechModelStrategy?.textToSpeechModelIds?.length);
        const hasReadyModel = isSingleTtsModelRunnable(
            state.selectedTextToSpeechModel,
            state.runningTextToSpeechModels,
        );
        this.hasVoiceConfigured = hasStrategy || hasReadyModel;
    }

    /**
     * Returns true if at least one non-empty synthesized audio buffer was enqueued for WebAudio playback.
     */
    public hasPlayedAudio(): boolean {
        return this.enqueuedSequenceIds.size > 0;
    }

    /**
     * Local GPU backends (Llama.cpp, onnx-audio) synthesize 1 sentence fastest when given 100% GPU focus
     * (pipelining Sentence N+1 while Sentence N plays in WebAudio).
     * Cloud backends can overlap 2 requests AFTER Sentence #0 has started playing.
     */
    private getEffectiveMaxConcurrency(): number {
        if (this.nextPlaySequenceId === 0) {
            return 1;
        }
        const selected = useRuntimeStore.getState().selectedTextToSpeechModel as TextToSpeechModel | null;
        const isLocalSingleGpu =
            !selected?.apiKey &&
            (selected?.backend === 'Llama.cpp' || selected?.backend === 'onnx-audio' || selected?.backend === 'Transformers');
        return isLocalSingleGpu ? 1 : 2;
    }

    start(): Promise<boolean> {
        if (!this.hasVoiceConfigured || this.isKilled) {
            this.isActive = false;
            return Promise.resolve(false);
        }
        if (this.startPromise) {
            return this.startPromise;
        }

        const initSignal = this.initAbortController.signal;

        this.startPromise = (async () => {
            try {
                if (this.character?.voices?.length) {
                    const mainRefs = await fetchAllCharacterVoiceReferences(this.character, initSignal);
                    for (const [key, b64] of mainRefs.entries()) {
                        this.voiceReferences.set(key, b64);
                    }
                }

                if (this.isKilled) return false;

                const profile = useRuntimeStore.getState().interactionData?.profile;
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
        const prevPlayCursor = this.nextPlaySequenceId;
        this.passGeneration++;
        this.passAbortController.abort();
        this.passAbortController = new AbortController();
        this.processedSegments = [];
        this.buffer = '';
        this.sentenceAccumulator = '';
        this.pendingSegmentType = 'normal';
        this.isFirstChunkSent = false;
        this.completedAudioBuffers.clear();
        this.pendingSentences = [];

        for (let seq = prevPlayCursor; seq < this.nextSequenceId; seq++) {
            if (!this.enqueuedSequenceIds.has(seq)) {
                this.sentenceTextsBySequenceId.delete(seq);
            }
        }

        // Advance play sequence cursor monotonically so new pass chunks never collide with prior scheduled chunks
        this.nextPlaySequenceId = this.nextSequenceId;
    }

    seed(text: string): void {
        if (!text) return;
        const profile = useRuntimeStore.getState().interactionData?.profile;
        const narrateTexts = profile?.narrateTexts;
        const segments = extractNarratableText(text, narrateTexts);
        this.processedSegments = segments;

        if (segments.length > 0) {
            this.pendingSegmentType = segments[segments.length - 1].textType;
        }
    }

    feed(text: string): void {
        if (this.isKilled || this.isFlushing || !this.hasVoiceConfigured) return;

        const profile = useRuntimeStore.getState().interactionData?.profile;
        const narrateTexts = profile?.narrateTexts;
        const newSegments = extractNarratableText(text, narrateTexts);

        let i = 0;
        while (i < this.processedSegments.length && i < newSegments.length) {
            if (
                this.processedSegments[i].text === newSegments[i].text &&
                this.processedSegments[i].textType === newSegments[i].textType
            ) {
                i++;
            } else {
                break;
            }
        }

        // Handle case where trailing segments were retracted (e.g. closing `*` turned an unclosed normal segment into disabled italic)
        if (i === newSegments.length && i < this.processedSegments.length) {
            for (let k = this.processedSegments.length - 1; k >= i; k--) {
                const staleText = this.processedSegments[k].text;
                if (staleText && this.buffer.endsWith(staleText)) {
                    this.buffer = this.buffer.slice(0, this.buffer.length - staleText.length);
                }
            }
            this.processedSegments = [...newSegments];
            return;
        }

        if (i < newSegments.length) {
            let skipLeadingCharsOnNextSegment = 0;

            if (i < this.processedSegments.length) {
                const oldSeg = this.processedSegments[i];
                const newSeg = newSegments[i];
                const oldText = oldSeg.text;
                const newText = newSeg.text;

                if (newSeg.textType === oldSeg.textType && newText.startsWith(oldText)) {
                    const delta = newText.slice(oldText.length);
                    if (delta.length > 0) {
                        this.processSegmentDelta(delta, newSeg.textType);
                    }
                } else if (newSeg.textType === oldSeg.textType && oldText.startsWith(newText)) {
                    // Unclosed delimiter closed and split the tail of oldText into newSegments[i + 1] (or stripped it)
                    const retractedTail = oldText.slice(newText.length);
                    if (retractedTail && this.buffer.endsWith(retractedTail)) {
                        this.buffer = this.buffer.slice(0, this.buffer.length - retractedTail.length);
                    } else if (retractedTail && i + 1 < newSegments.length) {
                        const cleanedRetracted = retractedTail.replace(/^[*_"“”‘’«»「」『』（）()[\]\s]+/, '');
                        const nextSegText = newSegments[i + 1].text;
                        if (cleanedRetracted && nextSegText.startsWith(cleanedRetracted)) {
                            skipLeadingCharsOnNextSegment = cleanedRetracted.length;
                        }
                    }
                } else {
                    let lcp = 0;
                    const minLen = Math.min(oldText.length, newText.length);
                    while (lcp < minLen && oldText.charCodeAt(lcp) === newText.charCodeAt(lcp)) {
                        lcp++;
                    }
                    const oldRemainder = oldText.slice(lcp);
                    if (oldRemainder && this.buffer.endsWith(oldRemainder)) {
                        this.buffer = this.buffer.slice(0, this.buffer.length - oldRemainder.length);
                        const delta = newText.slice(lcp);
                        if (delta.length > 0) {
                            this.processSegmentDelta(delta, newSeg.textType);
                        }
                    } else if (newText.length > oldText.length) {
                        this.processSegmentDelta(newText.slice(oldText.length), newSeg.textType);
                    }
                }

                // Truncate any stale processedSegments past `i` before appending truly new segments
                for (let k = this.processedSegments.length - 1; k > i; k--) {
                    const staleText = this.processedSegments[k].text;
                    if (staleText && this.buffer.endsWith(staleText)) {
                        this.buffer = this.buffer.slice(0, this.buffer.length - staleText.length);
                    }
                }
                this.processedSegments = this.processedSegments.slice(0, i + 1);
                this.processedSegments[i] = newSeg;
                i++;
            }

            for (; i < newSegments.length; i++) {
                let segText = newSegments[i].text;
                if (skipLeadingCharsOnNextSegment > 0) {
                    segText = segText.slice(skipLeadingCharsOnNextSegment);
                    skipLeadingCharsOnNextSegment = 0;
                }
                if (segText.length > 0) {
                    this.processSegmentDelta(segText, newSegments[i].textType);
                }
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

        if (SPEECH_CONTENT_REGEX.test(this.buffer) || SPEECH_CONTENT_REGEX.test(this.sentenceAccumulator)) {
            markTrackerNarrating(this, true);
        }

        const boundaryRegex =
            /(?:((?:(?<!\.\s*)\.(?!\s*\.)|[!?！？]+|。)['"”’)\]}»」』】]*)|((?:[…‥]|(?:\.\s*){2,})['"”’)\]}»」』】]*)\s+(?=[A-ZÀ-ÖØ-ßА-Я"“‘([]))(?:\s+|$)/gu;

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

            if (
                this.sentenceAccumulator.length >= targetMinLength &&
                SPEECH_CONTENT_REGEX.test(this.sentenceAccumulator)
            ) {
                this.queueSentence(this.sentenceAccumulator, this.pendingSegmentType);
                this.sentenceAccumulator = '';
                this.isFirstChunkSent = true;
            }
        }
    }

    private queueSentence(sentence: string, textType: textType): void {
        const trimmed = sentence.trim();
        if (
            this.isKilled ||
            !this.hasVoiceConfigured ||
            !trimmed ||
            !SPEECH_CONTENT_REGEX.test(trimmed)
        ) {
            return;
        }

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

            const trackedPromise: Promise<void> = this.executeSynthesis(
                job.sequenceId,
                job.passId,
                job.sentence,
                job.textType,
            ).finally(() => {
                this.activeRequests--;
                this.inFlightPromises = this.inFlightPromises.filter(p => p !== trackedPromise);
                this.processPendingQueue();
            });

            this.inFlightPromises.push(trackedPromise);
        }
    }

    private resolveSynthesisEngine() {
        const state = useRuntimeStore.getState();
        if (state.activeTextToSpeechModelStrategy) {
            try {
                return getTextToSpeechModelStrategyEngine();
            } catch (error) {
                console.debug('[StreamingVoiceTracker] Using the fallback in resolveSynthesisEngine() after an error:', error);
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

        const state = useRuntimeStore.getState();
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

        const passSignal = this.passAbortController.signal;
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
                this.enqueuedSequenceIds.add(seqId);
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
     * Truncates `fullRawText` to the exact spoken word/character horizon at the moment of user interruption
     * so the character only remembers what was actually spoken out loud, ending with `—`.
     */
    getSpokenTextAtInterruption(fullRawText: string): string {
        if (!fullRawText) return '';
        const progress = this.player.getPlaybackProgress();
        if (!progress) return '';

        const { activeSequenceId, progressRatio } = progress;
        const activeSentence = this.sentenceTextsBySequenceId.get(activeSequenceId);
        if (!activeSentence) return fullRawText;

        const { units, joinWithSpace } = splitSpokenUnits(activeSentence);
        if (units.length === 0) return fullRawText;

        const clampedRatio = progressRatio > 1 ? 1 : progressRatio < 0 ? 0 : progressRatio;
        const spokenUnitCount = Math.max(1, Math.ceil(units.length * clampedRatio));
        const spokenSentencePrefix = units.slice(0, spokenUnitCount).join(joinWithSpace ? ' ' : '');

        // Skip past any leading closed <think>...</think> blocks so matching never slices inside reasoning tags
        const leadingThinkMatch = CLOSED_THINK_PREFIX_REGEX.exec(fullRawText);
        let searchFromIdx = leadingThinkMatch ? leadingThinkMatch[0].length : 0;

        for (let seq = 0; seq < activeSequenceId; seq++) {
            if (!this.enqueuedSequenceIds.has(seq)) continue;
            const prevSentence = this.sentenceTextsBySequenceId.get(seq);
            if (!prevSentence) continue;

            const exactPrevIdx = fullRawText.indexOf(prevSentence, searchFromIdx);
            if (exactPrevIdx !== -1) {
                searchFromIdx = exactPrevIdx + prevSentence.length;
                continue;
            }

            const prevSplit = splitSpokenUnits(prevSentence);
            for (const u of prevSplit.units) {
                const cleanToken = u.replace(/^[("“‘*_[]+|[.,!?;:"'”’)*_\]]+$/g, '');
                if (!cleanToken) continue;
                const pos = fullRawText.indexOf(cleanToken, searchFromIdx);
                if (pos !== -1) {
                    searchFromIdx = pos + cleanToken.length;
                }
            }
        }

        let cutoffIdx = -1;
        const exactPrefixIdx = fullRawText.indexOf(spokenSentencePrefix, searchFromIdx);
        if (exactPrefixIdx !== -1) {
            cutoffIdx = exactPrefixIdx + spokenSentencePrefix.length;
        } else {
            let cursor = searchFromIdx;
            for (let uIdx = 0; uIdx < spokenUnitCount; uIdx++) {
                const token = units[uIdx].replace(/^[("“‘*_[]+|[.,!?;:"'”’)*_\]]+$/g, '');
                if (!token) continue;
                const pos = fullRawText.indexOf(token, cursor);
                if (pos !== -1) {
                    cursor = pos + token.length;
                    cutoffIdx = cursor;
                }
            }
        }

        if (cutoffIdx === -1) {
            const preservedThinkPrefix = leadingThinkMatch ? `${leadingThinkMatch[0].trimEnd()}\n\n` : '';
            return `${preservedThinkPrefix}${spokenSentencePrefix}—`;
        }

        const truncated = fullRawText.slice(0, cutoffIdx).replace(/[.,!?;:\s]+$/, '');

        // Close any unclosed markdown emphasis (* or ") opened in the visible portion after <think>
        const visiblePortion = truncated.slice(leadingThinkMatch ? leadingThinkMatch[0].length : 0);
        const quoteCount = (visiblePortion.match(/"/g) || []).length;
        const asteriskCount = (visiblePortion.match(/(?<!\*)\*(?!\*)/g) || []).length;
        let suffix = '—';
        if (quoteCount % 2 === 1) suffix += '"';
        if (asteriskCount % 2 === 1) suffix += '*';

        return `${truncated}${suffix}`;
    }

    private async drainRemainingAndPlay(): Promise<void> {
        const hasPendingSpeech =
            this.pendingSentences.length > 0 ||
            this.activeRequests > 0 ||
            SPEECH_CONTENT_REGEX.test(this.sentenceAccumulator) ||
            SPEECH_CONTENT_REGEX.test(this.buffer);

        if (hasPendingSpeech && this.hasVoiceConfigured && !this.isKilled) {
            markTrackerNarrating(this, true);
        }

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

        while (this.pendingSentences.length > 0 || this.activeRequests > 0 || this.inFlightPromises.length > 0) {
            if (this.isKilled) break;
            if (this.inFlightPromises.length > 0) {
                await Promise.allSettled([...this.inFlightPromises]);
            } else {
                this.processPendingQueue();
                if (this.inFlightPromises.length === 0) break;
            }
        }

        if (this.isKilled) return;

        this.processPlaybackQueue();
        if (this.enqueuedSequenceIds.size > 0) {
            await this.player.waitUntilFinished();
        }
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
        this.initAbortController.abort();
        this.passAbortController.abort();
        this.isActive = false;
        this.hasVoiceConfigured = false;
        this.isFirstChunkSent = false;
        this.player.stop();
        this.sentenceTextsBySequenceId.clear();
        this.enqueuedSequenceIds.clear();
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