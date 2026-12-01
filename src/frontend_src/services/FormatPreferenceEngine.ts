// src/frontend_src/services/FormatPreferenceEngine.ts
import { DIALOGUE_STEMS, getStemmedContentWords } from '../utilities/stemmerHelper';
import {
    loadRawFormatPreferences,
    saveRawFormatPreferences,
} from '../storages/serverStorage';
import { getDecisionModelEngine, type ChoiceQuestion } from './DecisionModelEngine';
import type { textType } from '../types';
import { formatTextLabels } from '../dictionaries/texts';

type position = 'start' | 'start middle' | 'middle' | 'middle end' | 'end';
type paragraphPosition = 'single' | 'start' | 'middle' | 'end';
type lengthCategory = 'one' | 'very short' | 'short' | 'medium' | 'long' | 'very long';
type punctuationType = 'none' | 'comma' | 'period' | 'question' | 'exclamation' | 'dash' | 'ellipsis' | 'colon' | 'semicolon';
export type BoundaryWrapMode = 'span' | 'sentence';

export interface FormatContext {
    position: position;
    paragraphPosition: paragraphPosition;
    previousFormat?: textType;
    nextFormat?: textType;
    insideQuote: boolean;
    afterDialogueTag: boolean;
    lengthCategory: lengthCategory;
    punctuation: punctuationType;
    hasFirstPerson: boolean;
    hasSecondPerson: boolean;
    hasThirdPerson: boolean;
    hasDialogueStemInside: boolean;
    hasEllipsis: boolean;
}

export interface BoundaryModeCounts {
    span: number;
    sentence: number;
}

export interface FormatPreferenceData {
    globalTransitions: Record<textType, Record<textType, number>>;
    featureCounts: Record<string, number>;
    featureTargetCounts: Record<string, Record<textType, number>>;
    boundaryModeCounts?: Record<textType, BoundaryModeCounts>;
    lastUpdatedTimestamp: number;
}

export interface SegmentFormatCandidate {
    start: number;
    end: number;
    category: textType;
    innerText: string;
    rawMatch: string;
}

export interface SegmentFormatPrediction {
    start: number;
    end: number;
    detected: textType;
    target: textType;
    confidence: number;
    source: 'decision_model' | 'naive_bayes';
}

const ALL_CATEGORIES: textType[] = [
    'normal', 'italic', 'bold', 'underline', 'strikethrough',
    'quote', 'parenthesis', 'bracket', 'brace',
    'inline_code', 'code_block', 'think_block',
    'block_quote', 'header',
];

const SENTENCE_CATEGORIES: textType[] = [
    'normal', 'italic', 'bold', 'underline', 'strikethrough',
    'quote', 'parenthesis', 'bracket', 'brace',
    'inline_code', 'block_quote', 'header',
];

const SYNTACTIC_FORMAT_CRITERIA: Record<textType, string> = {
    normal: 'Unwrapped plain text without surrounding delimiters: text',
    italic: 'Wrapped in single asterisks: *text*',
    bold: 'Wrapped in double asterisks: **text**',
    underline: 'Wrapped in underscores: _text_',
    strikethrough: 'Wrapped in double tildes: ~~text~~',
    quote: 'Wrapped in double quotation marks: "text"',
    parenthesis: 'Wrapped in parentheses: (text)',
    bracket: 'Wrapped in square brackets: [text]',
    brace: 'Wrapped in curly braces: {text}',
    inline_code: 'Wrapped in single backticks: `text`',
    code_block: 'Wrapped in triple backtick code fence: ```text```',
    think_block: 'Wrapped in thinking tags: <think>text</think>',
    block_quote: 'Prefixed with angle bracket: > text',
    header: 'Prefixed with hash heading: # text',
};

const FIRST_PERSON_REGEX = /\b(i|me|my|mine|myself|we|us|our|ours|ourselves|i'm|i've|i'll|i'd|we're|we've|we'll|we'd)\b/i;
const SECOND_PERSON_REGEX = /\b(you|your|yours|yourself|yourselves|you're|you've|you'll|you'd)\b/i;
const THIRD_PERSON_REGEX = /\b(he|him|his|himself|she|her|hers|herself|they|them|their|theirs|themselves|he's|he'd|he'll|she's|she'd|she'll|they're|they've|they'll|they'd)\b/i;
const ELLIPSIS_REGEX = /(?:\.{2,}|…)/;

const AUTO_APPLY_THRESHOLD = 0.75;
const DECISION_CACHE_MAX_SIZE = 400;
const SAVE_DEBOUNCE_MS = 3000;
const LAPLACE_ALPHA = 1;

export class FormatPreferenceEngine {
    private data: FormatPreferenceData;
    private saveDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    private decisionCache = new Map<string, { target: textType; confidence: number }>();

    constructor(initialData?: FormatPreferenceData) {
        this.data = initialData ? this.ensureCategoryIntegrity(initialData) : this.createEmptyData();
    }

    private createEmptyData(): FormatPreferenceData {
        const globalTransitions: Record<textType, Record<textType, number>> = {} as any;
        const boundaryModeCounts: Record<textType, BoundaryModeCounts> = {} as any;
        for (const cat of ALL_CATEGORIES) {
            globalTransitions[cat] = {} as any;
            for (const target of ALL_CATEGORIES) {
                globalTransitions[cat][target] = 0;
            }
            boundaryModeCounts[cat] = { span: 0, sentence: 0 };
        }

        return {
            globalTransitions,
            featureCounts: {},
            featureTargetCounts: {},
            boundaryModeCounts,
            lastUpdatedTimestamp: Date.now(),
        };
    }

    private ensureCategoryIntegrity(data: FormatPreferenceData): FormatPreferenceData {
        if (!data.globalTransitions) data.globalTransitions = {} as any;
        if (!data.boundaryModeCounts) data.boundaryModeCounts = {} as any;
        
        for (const cat of ALL_CATEGORIES) {
            if (!data.globalTransitions[cat]) {
                data.globalTransitions[cat] = {} as any;
            }
            for (const target of ALL_CATEGORIES) {
                if (typeof data.globalTransitions[cat][target] !== 'number') {
                    data.globalTransitions[cat][target] = 0;
                }
            }
            if (!data.boundaryModeCounts[cat]) {
                data.boundaryModeCounts[cat] = { span: 0, sentence: 0 };
            } else {
                if (typeof data.boundaryModeCounts[cat].span !== 'number') data.boundaryModeCounts[cat].span = 0;
                if (typeof data.boundaryModeCounts[cat].sentence !== 'number') data.boundaryModeCounts[cat].sentence = 0;
            }
        }

        if (!data.featureCounts) data.featureCounts = {};
        if (!data.featureTargetCounts) data.featureTargetCounts = {};

        for (const feat of Object.keys(data.featureTargetCounts)) {
            for (const cat of ALL_CATEGORIES) {
                if (typeof data.featureTargetCounts[feat][cat] !== 'number') {
                    data.featureTargetCounts[feat][cat] = 0;
                }
            }
        }

        return data;
    }

    extractContext(
        text: string,
        segmentStart: number,
        segmentEnd: number,
        segments: { start: number; end: number; category: textType }[],
    ): FormatContext {
        const totalLength = text.length;
        const segmentLength = segmentEnd - segmentStart;

        let position: position = 'middle';
        if (segmentStart < totalLength * 0.2) {
            position = 'start';
        } else if (segmentStart < totalLength * 0.4) {
            position = 'start middle';
        } else if (segmentEnd > totalLength * 0.8) {
            position = 'end';
        } else if (segmentStart > totalLength * 0.6) {
            position = 'middle end';
        }

        // Determine paragraph-relative position (start of paragraph, middle, end, or single-sentence paragraph)
        const beforeTextFull = text.slice(0, segmentStart);
        const afterTextFull = text.slice(segmentEnd);
        const atParagraphStart = /^\s*$/.test(beforeTextFull) || /(?:\r?\n)\s*(?:\r?\n)\s*$/.test(beforeTextFull) || /\r?\n[ \t]*$/.test(beforeTextFull);
        const atParagraphEnd = /^\s*$/.test(afterTextFull) || /^\s*(?:\r?\n)/.test(afterTextFull);

        let paragraphPosition: paragraphPosition = 'middle';
        if (atParagraphStart && atParagraphEnd) paragraphPosition = 'single';
        else if (atParagraphStart) paragraphPosition = 'start';
        else if (atParagraphEnd) paragraphPosition = 'end';

        const currentSegmentIndex = segments.findIndex(
            s => s.start === segmentStart && s.end === segmentEnd
        );
        
        const previousFormat = currentSegmentIndex > 0
            ? segments[currentSegmentIndex - 1].category
            : undefined;
            
        const nextFormat = currentSegmentIndex >= 0 && currentSegmentIndex < segments.length - 1
            ? segments[currentSegmentIndex + 1].category
            : undefined;

        const quoteMatches = beforeTextFull.match(/["“”]/g) || [];
        const insideQuote = quoteMatches.length % 2 !== 0;

        const beforeSegment = text.slice(Math.max(0, segmentStart - 100), segmentStart);
        const beforeWords = getStemmedContentWords(beforeSegment);
        const lastWord = beforeWords.length > 0 ? beforeWords[beforeWords.length - 1] : '';
        const afterDialogueTag = DIALOGUE_STEMS.has(lastWord);

        let lengthCategory: lengthCategory = 'medium';
        if (segmentLength < 1) lengthCategory = 'one';
        else if (segmentLength < 5) lengthCategory = 'very short';
        else if (segmentLength < 10) lengthCategory = 'short';
        else if (segmentLength > 100) lengthCategory = 'very long';
        else if (segmentLength > 50) lengthCategory = 'long';

        const segmentText = text.slice(segmentStart, segmentEnd);
        let punctuation: punctuationType = 'none';
        
        const trimmedForPunct = segmentText.replace(/[\*_\)\"\]”\}\s]+$/, '');
        
        if (trimmedForPunct.endsWith('...') || trimmedForPunct.endsWith('…')) punctuation = 'ellipsis';
        else if (trimmedForPunct.endsWith('—') || trimmedForPunct.endsWith('–') || trimmedForPunct.endsWith('--') || trimmedForPunct.endsWith('-')) punctuation = 'dash';
        else if (trimmedForPunct.endsWith('?')) punctuation = 'question';
        else if (trimmedForPunct.endsWith('!')) punctuation = 'exclamation';
        else if (trimmedForPunct.endsWith(',')) punctuation = 'comma';
        else if (trimmedForPunct.endsWith('.')) punctuation = 'period';
        else if (trimmedForPunct.endsWith(':')) punctuation = 'colon';
        else if (trimmedForPunct.endsWith(';')) punctuation = 'semicolon';

        // Surface lexical/structural features inside the segment (100% meaning-agnostic)
        const cleanSegmentWords = segmentText.replace(/^[\*_\(\"\[\{“\s]+|[\*_\)\"\]\}”\s]+$/g, '');
        const hasFirstPerson = FIRST_PERSON_REGEX.test(cleanSegmentWords);
        const hasSecondPerson = SECOND_PERSON_REGEX.test(cleanSegmentWords);
        const hasThirdPerson = THIRD_PERSON_REGEX.test(cleanSegmentWords);
        const innerStemmedWords = getStemmedContentWords(cleanSegmentWords);
        const hasDialogueStemInside = innerStemmedWords.some(w => DIALOGUE_STEMS.has(w));
        const hasEllipsis = ELLIPSIS_REGEX.test(cleanSegmentWords);

        return {
            position,
            paragraphPosition,
            previousFormat,
            nextFormat,
            insideQuote,
            afterDialogueTag,
            lengthCategory,
            punctuation,
            hasFirstPerson,
            hasSecondPerson,
            hasThirdPerson,
            hasDialogueStemInside,
            hasEllipsis,
        };
    }

    private extractActiveFeatures(context: FormatContext): string[] {
        const features: string[] = [];
        features.push(`position:${context.position}`);
        features.push(`paraPos:${context.paragraphPosition}`);
        if (context.previousFormat) features.push(`previous:${context.previousFormat}`);
        if (context.nextFormat) features.push(`next:${context.nextFormat}`);
        if (context.insideQuote) features.push('inQuote');
        if (context.afterDialogueTag) features.push('afterTag');
        features.push(`length:${context.lengthCategory}`);
        if (context.punctuation !== 'none') features.push(`punctuation:${context.punctuation}`);

        if (context.hasFirstPerson) features.push('person:first');
        if (context.hasSecondPerson) features.push('person:second');
        if (context.hasThirdPerson) features.push('person:third');
        if (!context.hasFirstPerson && !context.hasSecondPerson && context.hasThirdPerson) {
            features.push('person:pure_third');
        }
        if ((context.hasFirstPerson || context.hasSecondPerson) && !context.hasThirdPerson) {
            features.push('person:pure_first_or_second');
        }
        if (context.hasDialogueStemInside) features.push('hasDialogueStemInside');
        if (context.hasEllipsis) features.push('hasEllipsis');

        return features;
    }

    recordCorrection(
        detected: textType,
        target: textType,
        context: FormatContext,
    ): void {
        this.data.globalTransitions[detected][target]++;

        const activeFeatures = this.extractActiveFeatures(context);
        
        for (const feature of activeFeatures) {
            this.data.featureCounts[feature] = (this.data.featureCounts[feature] ?? 0) + 1;
            
            if (!this.data.featureTargetCounts[feature]) {
                this.data.featureTargetCounts[feature] = {} as any;
                for (const cat of ALL_CATEGORIES) {
                    this.data.featureTargetCounts[feature][cat] = 0;
                }
            }
            this.data.featureTargetCounts[feature][target]++;
        }

        this.data.lastUpdatedTimestamp = Date.now();
        this.decisionCache.clear();
        this.scheduleSave();
    }

    /**
     * Records whether a given format category wraps multi-sentence runs with a single
     * opening symbol at the start of the run and closing symbol at the end of the paragraph/run ('span'),
     * or closes and reopens at every sentence boundary ('sentence').
     */
    recordBoundaryPreference(category: textType, mode: BoundaryWrapMode, count = 1): void {
        if (category === 'normal') return;
        if (!this.data.boundaryModeCounts) {
            this.data.boundaryModeCounts = {} as any;
        }
        if (!this.data.boundaryModeCounts[category]) {
            this.data.boundaryModeCounts[category] = { span: 0, sentence: 0 };
        }
        this.data.boundaryModeCounts[category][mode] += count;
        this.data.lastUpdatedTimestamp = Date.now();
        this.scheduleSave();
    }

    /**
     * Predicts whether `category` should open at the start of a consecutive run and close at the end
     * of the paragraph/run ('span') or open/close on every individual sentence ('sentence').
     */
    predictBoundaryMode(category: textType, inMessageDefault: BoundaryWrapMode = 'span'): BoundaryWrapMode {
        if (category === 'normal') return 'sentence';
        const counts = this.data.boundaryModeCounts?.[category];
        if (!counts) return inMessageDefault;
        const total = counts.span + counts.sentence;
        if (total === 0) return inMessageDefault;
        if (counts.span === counts.sentence) return inMessageDefault;
        return counts.span > counts.sentence ? 'span' : 'sentence';
    }

    /**
     * Computes the Naive Bayes probability distribution over `candidateCategories` for a segment.
     */
    predictDistribution(
        detected: textType,
        context: FormatContext,
        candidateCategories: textType[] = ALL_CATEGORIES,
    ): Record<textType, number> | null {
        const activeFeatures = this.extractActiveFeatures(context);
        const numCandidates = candidateCategories.length;
        if (numCandidates === 0) return null;

        let totalGlobalForDetected = 0;
        let totalAllTransitions = 0;
        for (const src of ALL_CATEGORIES) {
            for (const dst of ALL_CATEGORIES) {
                const c = this.data.globalTransitions[src]?.[dst] ?? 0;
                totalAllTransitions += c;
                if (src === detected) totalGlobalForDetected += c;
            }
        }

        if (totalAllTransitions === 0) return null;

        // Sum target counts across all source categories as a fallback prior when `detected` has few samples
        const targetTotals: Record<textType, number> = {} as any;
        for (const target of candidateCategories) {
            let sum = 0;
            for (const src of ALL_CATEGORIES) {
                sum += this.data.globalTransitions[src]?.[target] ?? 0;
            }
            targetTotals[target] = sum;
        }

        const logScores: Record<textType, number> = {} as any;

        for (const target of candidateCategories) {
            const specificCount = this.data.globalTransitions[detected]?.[target] ?? 0;
            const prior = totalGlobalForDetected >= 2
                ? (specificCount + LAPLACE_ALPHA) / (totalGlobalForDetected + LAPLACE_ALPHA * numCandidates)
                : (targetTotals[target] + LAPLACE_ALPHA) / (totalAllTransitions + LAPLACE_ALPHA * numCandidates);
            logScores[target] = Math.log(prior);
        }

        for (const target of candidateCategories) {
            for (const feature of activeFeatures) {
                const featCount = this.data.featureCounts[feature] ?? 0;
                if (featCount === 0) continue;
                const featTargetCount = this.data.featureTargetCounts[feature]?.[target] ?? 0;
                const weight = (featTargetCount + LAPLACE_ALPHA) / (featCount + LAPLACE_ALPHA * numCandidates);
                logScores[target] += Math.log(weight);
            }
        }

        const maxLogScore = Math.max(...Object.values(logScores));
        let sumExp = 0;
        for (const target of candidateCategories) {
            sumExp += Math.exp(logScores[target] - maxLogScore);
        }

        const dist: Record<textType, number> = {} as any;
        for (const target of candidateCategories) {
            dist[target] = Math.exp(logScores[target] - maxLogScore) / sumExp;
        }
        return dist;
    }

    predictTarget(
        detected: textType,
        context: FormatContext,
    ): { target: textType; confidence: number } | null {
        const dist = this.predictDistribution(detected, context, ALL_CATEGORIES);
        if (!dist) return null;

        let bestTarget: textType | null = null;
        let bestConfidence = 0;

        for (const [target, prob] of Object.entries(dist) as [textType, number][]) {
            if (prob > bestConfidence) {
                bestConfidence = prob;
                bestTarget = target;
            }
        }

        if (bestTarget && bestConfidence >= AUTO_APPLY_THRESHOLD) {
            return { target: bestTarget, confidence: bestConfidence };
        }

        return null;
    }

    private getTotalRecordedSamples(): number {
        let total = 0;
        for (const src of ALL_CATEGORIES) {
            for (const dst of ALL_CATEGORIES) {
                total += this.data.globalTransitions[src]?.[dst] ?? 0;
            }
        }
        return total;
    }

    /**
     * Narrows candidate categories for a message to:
     * 1. Categories present in `segments`, plus
     * 2. Categories that have ever been used as a target in `this.data.globalTransitions`.
     * If fewer than 2 categories are found, falls back to core inline categories.
     */
    getRelevantSentenceCategories(segments: SegmentFormatCandidate[], explicitAllowed?: textType[]): textType[] {
        if (explicitAllowed && explicitAllowed.length > 0) return explicitAllowed;

        const active = new Set<textType>();
        for (const seg of segments) {
            if (seg.category !== 'code_block' && seg.category !== 'think_block') {
                active.add(seg.category);
            }
        }

        for (const src of ALL_CATEGORIES) {
            for (const dst of SENTENCE_CATEGORIES) {
                if ((this.data.globalTransitions[src]?.[dst] ?? 0) > 0) {
                    active.add(dst);
                }
            }
        }

        if (active.size < 2) {
            return ['normal', 'italic', 'quote', 'bold', 'parenthesis'];
        }

        return SENTENCE_CATEGORIES.filter(cat => active.has(cat));
    }

    private setCachedDecision(key: string, value: { target: textType; confidence: number }): void {
        if (this.decisionCache.size >= DECISION_CACHE_MAX_SIZE && !this.decisionCache.has(key)) {
            const oldest = this.decisionCache.keys().next().value;
            if (oldest !== undefined) this.decisionCache.delete(oldest);
        }
        this.decisionCache.set(key, value);
    }

    async predictSegmentTargetsWithDecisionModel(
        fullText: string,
        segments: SegmentFormatCandidate[],
        options?: { signal?: AbortSignal; allowedCategories?: textType[] }
    ): Promise<SegmentFormatPrediction[]> {
        if (segments.length === 0) return [];

        const dmEngine = getDecisionModelEngine();
        const allowed = this.getRelevantSentenceCategories(segments, options?.allowedCategories);

        const fallbackPredict = (): SegmentFormatPrediction[] =>
            segments.map(seg => {
                const ctx = this.extractContext(fullText, seg.start, seg.end, segments);
                const dist = this.predictDistribution(seg.category, ctx, allowed);
                if (dist) {
                    let bestCat = seg.category;
                    let bestProb = 0;
                    for (const [cat, p] of Object.entries(dist) as [textType, number][]) {
                        if (p > bestProb) {
                            bestProb = p;
                            bestCat = cat;
                        }
                    }
                    if (bestProb >= AUTO_APPLY_THRESHOLD) {
                        return {
                            start: seg.start,
                            end: seg.end,
                            detected: seg.category,
                            target: bestCat,
                            confidence: bestProb,
                            source: 'naive_bayes',
                        };
                    }
                }
                return {
                    start: seg.start,
                    end: seg.end,
                    detected: seg.category,
                    target: seg.category,
                    confidence: 0,
                    source: 'naive_bayes',
                };
            });

        if (!dmEngine.isReady()) {
            return fallbackPredict();
        }

        const modelId = dmEngine.getSelectedModelId() || 'default';
        const totalLearnedSamples = this.getTotalRecordedSamples();
        const criteria: Record<string, string> = {};
        for (const cat of allowed) {
            criteria[cat] = SYNTACTIC_FORMAT_CRITERIA[cat] ?? formatTextLabels[cat] ?? cat;
        }

        // Pre-compute non-empty neighbor indices and Naive Bayes priors per segment
        const nonEmptyIndices: number[] = [];
        const segmentContexts = new Map<number, FormatContext>();
        const segmentNbDists = new Map<number, Record<textType, number> | null>();

        for (let i = 0; i < segments.length; i++) {
            const s = segments[i];
            if (s.innerText.trim().length > 0 && s.category !== 'code_block' && s.category !== 'think_block') {
                nonEmptyIndices.push(i);
                const ctx = this.extractContext(fullText, s.start, s.end, segments);
                segmentContexts.set(i, ctx);
                segmentNbDists.set(i, this.predictDistribution(s.category, ctx, allowed));
            }
        }

        // Build a reference state from the ALREADY-FORMATTED (non-normal) segments in the message
        // plus any learned Naive Bayes patterns, so unformatted (normal) mistakes in Paragraph 1
        // do not bias the Decision Model into thinking Paragraph 1's sentences are supposed to be normal.
        const formattedExamples: string[] = [];
        for (const idx of nonEmptyIndices) {
            const s = segments[idx];
            if (s.category !== 'normal') {
                formattedExamples.push(`[${s.category}]: ${s.rawMatch.trim()}`);
            }
        }

        const stateSections: string[] = [];
        if (formattedExamples.length > 0) {
            stateSections.push(
                `ESTABLISHED FORMATTED SEGMENTS IN THIS MESSAGE (showing which sentence patterns use explicit delimiters vs unwrapped normal text):\n${formattedExamples.join('\n')}`
            );
        }
        stateSections.push(`FULL MESSAGE CONTEXT:\n${fullText}`);
        const decisionState = stateSections.join('\n\n');

        const results: Array<SegmentFormatPrediction | null> = new Array(segments.length).fill(null);
        const uncachedIndices: number[] = [];
        const segmentCacheKeys = new Map<number, string>();
        const questions: Record<string, ChoiceQuestion> = {};

        for (let pos = 0; pos < segments.length; pos++) {
            const seg = segments[pos];
            const trimmedInner = seg.innerText.trim();
            if (!trimmedInner || seg.category === 'code_block' || seg.category === 'think_block') {
                results[pos] = {
                    start: seg.start,
                    end: seg.end,
                    detected: seg.category,
                    target: seg.category,
                    confidence: 1,
                    source: 'decision_model',
                };
                continue;
            }

            const orderIdx = nonEmptyIndices.indexOf(pos);
            const prevIdx = orderIdx > 0 ? nonEmptyIndices[orderIdx - 1] : -1;
            const nextIdx = orderIdx >= 0 && orderIdx < nonEmptyIndices.length - 1 ? nonEmptyIndices[orderIdx + 1] : -1;

            const prevSentence = prevIdx !== -1 ? segments[prevIdx].innerText.trim() : '';
            const nextSentence = nextIdx !== -1 ? segments[nextIdx].innerText.trim() : '';

            const cacheKey = `${modelId}|${allowed.join(',')}|${ this.data.lastUpdatedTimestamp}|${seg.category}|${prevSentence}|${trimmedInner}|${nextSentence}|${fullText.length}`;
            segmentCacheKeys.set(pos, cacheKey);

            const cached = this.decisionCache.get(cacheKey);
            if (cached) {
                results[pos] = {
                    start: seg.start,
                    end: seg.end,
                    detected: seg.category,
                    target: cached.target,
                    confidence: cached.confidence,
                    source: 'decision_model',
                };
                continue;
            }

            uncachedIndices.push(pos);
            const qKey = `seg_${pos}`;

            const neighborLines: string[] = [];
            if (prevSentence) {
                neighborLines.push(`Preceding sentence: """${prevSentence}"""`);
            } else {
                neighborLines.push('Position: First sentence of the message.');
            }
            if (nextSentence) {
                neighborLines.push(`Following sentence: """${nextSentence}"""`);
            } else {
                neighborLines.push('Position: Last sentence of the message.');
            }

            const nbDist = segmentNbDists.get(pos);
            if (nbDist && totalLearnedSamples >= 2) {
                const sortedNb = Object.entries(nbDist)
                    .sort((a, b) => b[1] - a[1])
                    .map(([cat, p]) => `${cat}=${Math.round(p * 100)}%`)
                    .join(', ');
                neighborLines.push(`Learned user preference prior for this sentence's structural features: ${sortedNb}`);
            }

            questions[qKey] = {
                type: 'choice',
                instructions:
                    `${neighborLines.join('\n')}\nTarget clause/sentence (delimiters stripped):\n"""\n${trimmedInner}\n"""\nCompare the structural and stylistic pattern of this target sentence against the ESTABLISHED FORMATTED SEGMENTS IN THIS MESSAGE (and any learned user preference prior above). If this target sentence matches the pattern of the explicitly formatted segments (e.g. ${allowed.filter(c => c !== 'normal').join(', ')}) rather than the remaining unwrapped sentences, select that formatting category; otherwise select normal.`,
                criteria,
            };
        }

        if (uncachedIndices.length > 0) {
            try {
                const response = await dmEngine.decide({
                    state: decisionState,
                    questions,
                    signal: options?.signal,
                });

                // Weight of Naive Bayes learned prior scales smoothly with recorded samples (0 up to 0.45)
                const nbWeight = Math.min(0.45, totalLearnedSamples / 20);

                for (const idx of uncachedIndices) {
                    const seg = segments[idx];
                    const qKey = `seg_${idx}`;
                    const ans = response.answers[qKey];
                    const nbDist = segmentNbDists.get(idx);

                    if (ans && ans.type === 'choice' && ALL_CATEGORIES.includes(ans.choice as textType)) {
                        let finalTarget = ans.choice as textType;
                        let finalConfidence = ans.confidence;

                        // Fuse Decision Model probabilities with learned Naive Bayes distribution if available
                        if (nbDist && nbWeight > 0 && ans.probabilities) {
                            let bestCombinedCat = finalTarget;
                            let bestCombinedProb = -1;
                            let sumCombined = 0;
                            const combinedProbs: Record<string, number> = {};

                            for (const cat of allowed) {
                                const dmP = ans.probabilities[cat] ?? (ans.choice === cat ? ans.confidence : 0);
                                const nbP = nbDist[cat] ?? 0;
                                const blended = (1 - nbWeight) * dmP + nbWeight * nbP;
                                combinedProbs[cat] = blended;
                                sumCombined += blended;
                            }

                            if (sumCombined > 0) {
                                for (const cat of allowed) {
                                    const normP = combinedProbs[cat] / sumCombined;
                                    if (normP > bestCombinedProb) {
                                        bestCombinedProb = normP;
                                        bestCombinedCat = cat;
                                    }
                                }
                                finalTarget = bestCombinedCat;
                                const n = allowed.length;
                                finalConfidence = n > 1
                                    ? Math.max(0, Math.min(1, (n * bestCombinedProb - 1) / (n - 1)))
                                    : bestCombinedProb;
                            }
                        }

                        const cacheKey = segmentCacheKeys.get(idx);
                        if (cacheKey) {
                            this.setCachedDecision(cacheKey, { target: finalTarget, confidence: finalConfidence });
                        }
                        results[idx] = {
                            start: seg.start,
                            end: seg.end,
                            detected: seg.category,
                            target: finalTarget,
                            confidence: finalConfidence,
                            source: 'decision_model',
                        };
                    } else {
                        const ctx = segmentContexts.get(idx) ?? this.extractContext(fullText, seg.start, seg.end, segments);
                        const nb = this.predictTarget(seg.category, ctx);
                        results[idx] = {
                            start: seg.start,
                            end: seg.end,
                            detected: seg.category,
                            target: nb?.target ?? seg.category,
                            confidence: nb?.confidence ?? 0,
                            source: 'naive_bayes',
                        };
                    }
                }
            } catch (e) {
                console.warn('[FormatPreferenceEngine] Decision model classification failed, falling back to Naive Bayes:', e);
                return fallbackPredict();
            }
        }

        return results.map((r, i) => r ?? {
            start: segments[i].start,
            end: segments[i].end,
            detected: segments[i].category,
            target: segments[i].category,
            confidence: 0,
            source: 'naive_bayes',
        });
    }

    getPreferenceData(): FormatPreferenceData {
        return { ...this.data };
    }

    getAutoConversions(): Record<textType, { target: textType; confidence: number } | null> {
        const result: Record<textType, { target: textType; confidence: number } | null> = {} as any;

        for (const cat of ALL_CATEGORIES) {
            const defaultContext: FormatContext = {
                position: 'middle',
                paragraphPosition: 'middle',
                insideQuote: false,
                afterDialogueTag: false,
                lengthCategory: 'medium',
                punctuation: 'none',
                hasFirstPerson: false,
                hasSecondPerson: false,
                hasThirdPerson: false,
                hasDialogueStemInside: false,
                hasEllipsis: false,
            };
            result[cat] = this.predictTarget(cat, defaultContext);
        }

        return result;
    }

    reset(): void {
        this.data = this.createEmptyData();
        this.decisionCache.clear();
        this.scheduleSave();
    }

    private scheduleSave(): void {
        if (this.saveDebounceTimer !== null) {
            clearTimeout(this.saveDebounceTimer);
        }
        this.saveDebounceTimer = setTimeout(() => {
            this.saveDebounceTimer = null;
            saveRawFormatPreferences(this.data).catch(e =>
                console.warn('[FormatPreferenceEngine] Failed to save preferences:', e)
            );
        }, SAVE_DEBOUNCE_MS);
    }

    async persist(): Promise<void> {
        if (this.saveDebounceTimer !== null) {
            clearTimeout(this.saveDebounceTimer);
            this.saveDebounceTimer = null;
        }
        await saveRawFormatPreferences(this.data);
    }

    static async load(): Promise<FormatPreferenceEngine> {
        try {
            const data = await loadRawFormatPreferences();
            return new FormatPreferenceEngine(data ?? undefined);
        } catch (e) {
            console.warn('[FormatPreferenceEngine] Failed to load preferences:', e);
            return new FormatPreferenceEngine();
        }
    }
}

let instance: FormatPreferenceEngine | null = null;

export function getFormatPreferenceEngine(): FormatPreferenceEngine {
    if (!instance) {
        instance = new FormatPreferenceEngine();
    }
    return instance;
}

export async function initializeFormatPreferenceEngine(): Promise<FormatPreferenceEngine> {
    instance = await FormatPreferenceEngine.load();
    return instance;
}

export function resetFormatPreferenceEngine(): void {
    instance = null;
}