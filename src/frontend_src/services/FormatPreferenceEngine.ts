// src/frontend_src/services/FormatPreferenceEngine.ts

import { DIALOGUE_STEMS, getStemmedContentWords } from '../utilities/stemmerHelper';
import {
    loadRawFormatPreferences,
    saveRawFormatPreferences,
} from '../storages/serverStorage';
import { getDecisionModelEngine, type ChoiceQuestion, type DecisionRequest } from './DecisionModelEngine';
import { getDecisionModelStrategyEngine } from './DecisionModelStrategyEngine';
import { useChatStore } from '../hooks/useChatStore';
import type { textType } from '../types';
import { formatTextLabels } from '../dictionaries/texts';
import {
    segmentMarkerStartString,
    segmentMarkerEndString,
    silentStartString,
    silentEndString,
} from '../dictionaries/stringList';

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
    boundaryModeCounts: Record<textType, BoundaryModeCounts>;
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

function isDecisionSystemReady(): boolean {
    const activeStrategy = useChatStore.getState().activeDecisionModelStrategy;
    if (activeStrategy && activeStrategy.decisionModelIds.length > 0) {
        try {
            getDecisionModelStrategyEngine();
            return true;
        } catch {
            // strategy engine not initialized yet
        }
    }
    return getDecisionModelEngine().isReady();
}

function getDecisionCacheScopeId(): string {
    const activeStrategy = useChatStore.getState().activeDecisionModelStrategy;
    if (activeStrategy && activeStrategy.decisionModelIds.length > 0) {
        return `strategy:${activeStrategy.id}`;
    }
    return getDecisionModelEngine().getSelectedModelId() || 'default';
}

async function runDecisionRequest(request: DecisionRequest) {
    const activeStrategy = useChatStore.getState().activeDecisionModelStrategy;
    if (activeStrategy && activeStrategy.decisionModelIds.length > 0) {
        try {
            const dmse = getDecisionModelStrategyEngine();
            dmse.setStrategy(activeStrategy);
            return await dmse.decide(request);
        } catch {
            // fall through to direct engine
        }
    }
    return getDecisionModelEngine().decide(request);
}

const ALL_CATEGORIES: textType[] = [
    'normal',
    'quote',
    'bold',
    'italic',
    'underline',
    'parenthesis',
    'bracket',
    'brace',
    'strikethrough',
    'code_difference',
    'code',
    'code_block',
    'block_quote',
    'header',
    'hide',
    'invisible',
    'silent',
    'imperceptible',
    'think_block',
];

const SENTENCE_CATEGORIES: textType[] = [
    'normal',
    'quote',
    'bold',
    'italic',
    'underline',
    'parenthesis',
    'bracket',
    'brace',
    'strikethrough',
    'code',
    'block_quote',
    'header',
    'silent',
];

function isNonSentenceBlockCategory(category: textType): boolean {
    return (
        category === 'code_difference' ||
        category === 'code_block' ||
        category === 'hide' ||
        category === 'invisible' ||
        category === 'imperceptible' ||
        category === 'think_block'
    );
}

const escapeForCharClass = (str: string) => str.replace(/[-\\\]^]/g, '\\$&');
const TRAILING_WRAPPER_RE = new RegExp(`[\\*_\\)”"\\]\\}${escapeForCharClass(silentEndString)}\\s]+$`);
const EDGE_WRAPPER_RE = new RegExp(
    `^[\\*_\\(\\"\\[\\{“${escapeForCharClass(silentStartString)}\\s]+|[\\*_\\)”"\\]\\}${escapeForCharClass(silentEndString)}\\s]+$`,
    'g'
);

const FIRST_PERSON_REGEX = /\b(i|me|my|mine|myself|we|us|our|ours|ourselves|i'm|i've|i'll|i'd|we're|we've|we'll|we'd)\b/i;
const SECOND_PERSON_REGEX = /\b(you|your|yours|yourself|yourselves|you're|you've|you'll|you'd)\b/i;
const THIRD_PERSON_REGEX = /\b(he|him|his|himself|she|her|hers|herself|they|them|their|theirs|themselves|he's|he'd|he'll|she's|she'd|she'll|they're|they've|they'll|they'd)\b/i;
const ELLIPSIS_REGEX = /(?:\.{2,}|…)/;

const AUTO_APPLY_THRESHOLD = 0.75;
const VERIFIED_OVERRIDE_THRESHOLD = 0.80;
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
        const globalTransitions = {} as Record<textType, Record<textType, number>>;
        const boundaryModeCounts = {} as Record<textType, BoundaryModeCounts>;
        for (const cat of ALL_CATEGORIES) {
            globalTransitions[cat] = {} as Record<textType, number>;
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
        if (!data.globalTransitions) {
            data.globalTransitions = {} as Record<textType, Record<textType, number>>;
        }
        if (!data.boundaryModeCounts) {
            data.boundaryModeCounts = {} as Record<textType, BoundaryModeCounts>;
        }

        const boundaryCounts = data.boundaryModeCounts;

        for (const cat of ALL_CATEGORIES) {
            if (!data.globalTransitions[cat]) {
                data.globalTransitions[cat] = {} as Record<textType, number>;
            }
            for (const target of ALL_CATEGORIES) {
                if (typeof data.globalTransitions[cat][target] !== 'number') {
                    data.globalTransitions[cat][target] = 0;
                }
            }
            if (!boundaryCounts[cat]) {
                boundaryCounts[cat] = { span: 0, sentence: 0 };
            } else {
                if (typeof boundaryCounts[cat].span !== 'number') boundaryCounts[cat].span = 0;
                if (typeof boundaryCounts[cat].sentence !== 'number') boundaryCounts[cat].sentence = 0;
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

        const trimmedForPunct = segmentText.replace(TRAILING_WRAPPER_RE, '');

        if (trimmedForPunct.endsWith('...') || trimmedForPunct.endsWith('…')) punctuation = 'ellipsis';
        else if (trimmedForPunct.endsWith('—') || trimmedForPunct.endsWith('–') || trimmedForPunct.endsWith('--') || trimmedForPunct.endsWith('-')) punctuation = 'dash';
        else if (trimmedForPunct.endsWith('?')) punctuation = 'question';
        else if (trimmedForPunct.endsWith('!')) punctuation = 'exclamation';
        else if (trimmedForPunct.endsWith(',')) punctuation = 'comma';
        else if (trimmedForPunct.endsWith('.')) punctuation = 'period';
        else if (trimmedForPunct.endsWith(':')) punctuation = 'colon';
        else if (trimmedForPunct.endsWith(';')) punctuation = 'semicolon';

        const cleanSegmentWords = segmentText.replace(EDGE_WRAPPER_RE, '');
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
        if (!this.data.globalTransitions[detected]) {
            this.data.globalTransitions[detected] = {} as Record<textType, number>;
        }
        this.data.globalTransitions[detected][target] = (this.data.globalTransitions[detected][target] ?? 0) + 1;

        const activeFeatures = this.extractActiveFeatures(context);

        for (const feature of activeFeatures) {
            this.data.featureCounts[feature] = (this.data.featureCounts[feature] ?? 0) + 1;

            if (!this.data.featureTargetCounts[feature]) {
                this.data.featureTargetCounts[feature] = {} as Record<textType, number>;
                for (const cat of ALL_CATEGORIES) {
                    this.data.featureTargetCounts[feature][cat] = 0;
                }
            }
            this.data.featureTargetCounts[feature][target] = (this.data.featureTargetCounts[feature][target] ?? 0) + 1;
        }

        this.data.lastUpdatedTimestamp = Date.now();
        this.decisionCache.clear();
        this.scheduleSave();
    }

    recordBoundaryPreference(category: textType, mode: BoundaryWrapMode, count = 1): void {
        if (category === 'normal') return;
        if (!this.data.boundaryModeCounts) {
            this.data.boundaryModeCounts = {} as Record<textType, BoundaryModeCounts>;
        }
        const boundaryCounts = this.data.boundaryModeCounts;
        if (!boundaryCounts[category]) {
            boundaryCounts[category] = { span: 0, sentence: 0 };
        }
        boundaryCounts[category][mode] += count;
        this.data.lastUpdatedTimestamp = Date.now();
        this.scheduleSave();
    }

    predictBoundaryMode(category: textType, inMessageDefault: BoundaryWrapMode = 'span'): BoundaryWrapMode {
        if (category === 'normal') return 'sentence';
        const counts = this.data.boundaryModeCounts?.[category];
        if (!counts) return inMessageDefault;
        const total = counts.span + counts.sentence;
        if (total === 0) return inMessageDefault;
        if (counts.span === counts.sentence) return inMessageDefault;
        return counts.span > counts.sentence ? 'span' : 'sentence';
    }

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

        const targetTotals = {} as Record<textType, number>;
        for (const target of candidateCategories) {
            let sum = 0;
            for (const src of ALL_CATEGORIES) {
                sum += this.data.globalTransitions[src]?.[target] ?? 0;
            }
            targetTotals[target] = sum;
        }

        const logScores = {} as Record<textType, number>;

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

        const dist = {} as Record<textType, number>;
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
     * Narrows candidate categories to those present in `segments` (and optional `referenceSegments`)
     * plus any category recorded in `this.data.globalTransitions`. Falls back to core inline categories if < 2.
     */
    getRelevantSentenceCategories(
        segments: SegmentFormatCandidate[],
        explicitAllowed?: textType[],
        referenceSegments?: SegmentFormatCandidate[],
    ): textType[] {
        if (explicitAllowed && explicitAllowed.length > 0) return explicitAllowed;

        const active = new Set<textType>();
        for (const seg of segments) {
            if (!isNonSentenceBlockCategory(seg.category)) {
                active.add(seg.category);
            }
        }
        if (referenceSegments) {
            for (const seg of referenceSegments) {
                if (!isNonSentenceBlockCategory(seg.category)) {
                    active.add(seg.category);
                }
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
            return ['normal', 'quote', 'bold', 'italic', 'parenthesis'];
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

    private buildReferenceAnnotatedBlock(
        referenceText: string,
        referenceSegments: SegmentFormatCandidate[],
    ): string {
        const refNonEmpty: number[] = [];
        for (let i = 0; i < referenceSegments.length; i++) {
            const seg = referenceSegments[i];
            if (
                seg.innerText.trim().length > 0 &&
                !isNonSentenceBlockCategory(seg.category)
            ) {
                refNonEmpty.push(i);
            }
        }
        if (refNonEmpty.length === 0) return '';

        const isVerifiedRef = new Map<number, boolean>();
        let paraGroup: number[] = [];
        const flushRefPara = (group: number[]) => {
            if (group.length === 0) return;
            const paraHasNonNormal = group.some(idx => referenceSegments[idx].category !== 'normal');
            for (const idx of group) {
                if (referenceSegments[idx].category !== 'normal') {
                    isVerifiedRef.set(idx, true);
                } else {
                    isVerifiedRef.set(idx, paraHasNonNormal);
                }
            }
        };

        for (let k = 0; k < refNonEmpty.length; k++) {
            const idx = refNonEmpty[k];
            if (k > 0) {
                const prevEnd = referenceSegments[refNonEmpty[k - 1]].end;
                const currStart = referenceSegments[idx].start;
                if (/\r?\n/.test(referenceText.slice(prevEnd, currStart))) {
                    flushRefPara(paraGroup);
                    paraGroup = [];
                }
            }
            paraGroup.push(idx);
        }
        flushRefPara(paraGroup);

        let refNum = 1;
        const parts: string[] = [];
        for (let i = 0; i < referenceSegments.length; i++) {
            const seg = referenceSegments[i];
            if (!isVerifiedRef.get(i)) continue;
            const core = seg.innerText.trim();
            if (!core) continue;
            parts.push(`${segmentMarkerStartString}R${refNum++}:${seg.category}${segmentMarkerEndString}${core}`);
        }

        return parts.join(' ');
    }

    async predictSegmentTargetsWithDecisionModel(
        fullText: string,
        segments: SegmentFormatCandidate[],
        options?: {
            signal?: AbortSignal;
            allowedCategories?: textType[];
            referenceText?: string;
            referenceSegments?: SegmentFormatCandidate[];
        }
    ): Promise<SegmentFormatPrediction[]> {
        if (segments.length === 0) return [];

        const allowed = this.getRelevantSentenceCategories(
            segments,
            options?.allowedCategories,
            options?.referenceSegments,
        );

        const fallbackPredict = (): SegmentFormatPrediction[] =>
            segments.map(seg => {
                if (isNonSentenceBlockCategory(seg.category)) {
                    return {
                        start: seg.start,
                        end: seg.end,
                        detected: seg.category,
                        target: seg.category,
                        confidence: 1,
                        source: 'naive_bayes',
                    };
                }
                const ctx = this.extractContext(fullText, seg.start, seg.end, segments);
                const nb = this.predictTarget(seg.category, ctx);
                return {
                    start: seg.start,
                    end: seg.end,
                    detected: seg.category,
                    target: nb?.target ?? seg.category,
                    confidence: nb?.confidence ?? 0,
                    source: 'naive_bayes',
                };
            });

        if (!isDecisionSystemReady()) {
            return fallbackPredict();
        }

        const modelId = getDecisionCacheScopeId();
        const totalLearnedSamples = this.getTotalRecordedSamples();
        const criteria: Record<string, string> = {};
        for (const cat of allowed) {
            criteria[cat] = formatTextLabels[cat] ?? cat;
        }

        const nonEmptyIndices: number[] = [];
        const segmentContexts = new Map<number, FormatContext>();
        const segmentNbDists = new Map<number, Record<textType, number> | null>();
        const segmentMarkerNumber = new Map<number, number>();
        let nextMarkerNum = 1;

        for (let i = 0; i < segments.length; i++) {
            const seg = segments[i];
            if (
                seg.innerText.trim().length > 0 &&
                !isNonSentenceBlockCategory(seg.category)
            ) {
                nonEmptyIndices.push(i);
                segmentMarkerNumber.set(i, nextMarkerNum++);
                const ctx = this.extractContext(fullText, seg.start, seg.end, segments);
                segmentContexts.set(i, ctx);
                segmentNbDists.set(i, this.predictDistribution(seg.category, ctx, allowed));
            }
        }

        const hasAnyNonNormalInMessage = nonEmptyIndices.some(idx => segments[idx].category !== 'normal');
        const hasExternalReference = Boolean(
            options?.referenceText &&
            options?.referenceSegments &&
            options.referenceSegments.some(s => s.category !== 'normal' && !isNonSentenceBlockCategory(s.category))
        );

        const isVerifiedSegment = new Map<number, boolean>();
        const paragraphGroups: number[][] = [];

        let paraGroup: number[] = [];
        const flushParaGroup = (group: number[]) => {
            if (group.length === 0) return;
            paragraphGroups.push([...group]);
            const paraHasNonNormal = group.some(idx => segments[idx].category !== 'normal');
            for (const idx of group) {
                if (segments[idx].category !== 'normal') {
                    isVerifiedSegment.set(idx, true);
                } else {
                    isVerifiedSegment.set(
                        idx,
                        paraHasNonNormal || (!hasAnyNonNormalInMessage && !hasExternalReference),
                    );
                }
            }
        };

        for (let k = 0; k < nonEmptyIndices.length; k++) {
            const idx = nonEmptyIndices[k];
            if (k > 0) {
                const prevEnd = segments[nonEmptyIndices[k - 1]].end;
                const currStart = segments[idx].start;
                if (/\r?\n/.test(fullText.slice(prevEnd, currStart))) {
                    flushParaGroup(paraGroup);
                    paraGroup = [];
                }
            }
            paraGroup.push(idx);
        }
        flushParaGroup(paraGroup);

        const stateParts: string[] = [];
        for (let i = 0; i < segments.length; i++) {
            const seg = segments[i];
            const markerNum = segmentMarkerNumber.get(i);
            if (markerNum === undefined) {
                stateParts.push(seg.innerText);
                continue;
            }
            const verified = isVerifiedSegment.get(i) ?? false;
            const statusLabel = verified ? seg.category : '?';
            const tag = `${segmentMarkerStartString}${markerNum}:${statusLabel}${segmentMarkerEndString}`;

            const match = seg.innerText.match(/^(\s*)([\s\S]*?)(\s*)$/);
            const leading = match?.[1] ?? '';
            const core = match?.[2] ?? seg.innerText;
            const trailing = match?.[3] ?? '';

            const needsSpaceAfter =
                trailing.length === 0 &&
                i + 1 < segments.length &&
                segments[i + 1].innerText.length > 0 &&
                !/^\s/.test(segments[i + 1].innerText);

            stateParts.push(`${leading}${tag}${core}${trailing}${needsSpaceAfter ? ' ' : ''}`);
        }

        const referenceBlock = (options?.referenceText && options?.referenceSegments)
            ? this.buildReferenceAnnotatedBlock(options.referenceText, options.referenceSegments)
            : '';

        const annotatedState = referenceBlock
            ? `ESTABLISHED SPEAKER FORMATTING EXAMPLES:\n${referenceBlock}\n\nTARGET MESSAGE TO FORMAT:\n${stateParts.join('')}`
            : stateParts.join('');

        const results: Array<SegmentFormatPrediction | null> = new Array(segments.length).fill(null);
        const uncachedIndices: number[] = [];
        const segmentCacheKeys = new Map<number, string>();
        const questions: Record<string, ChoiceQuestion> = {};
        const rawProbabilitiesByIndex = new Map<number, Record<string, number>>();

        for (let i = 0; i < segments.length; i++) {
            const seg = segments[i];
            const trimmedInner = seg.innerText.trim();
            const markerNum = segmentMarkerNumber.get(i);
            if (
                !trimmedInner ||
                markerNum === undefined ||
                isNonSentenceBlockCategory(seg.category)
            ) {
                results[i] = {
                    start: seg.start,
                    end: seg.end,
                    detected: seg.category,
                    target: seg.category,
                    confidence: 1,
                    source: 'decision_model',
                };
                continue;
            }

            const verified = isVerifiedSegment.get(i) ?? false;
            const statusLabel = verified ? seg.category : '?';
            const markerTag = `${segmentMarkerStartString}${markerNum}:${statusLabel}${segmentMarkerEndString}`;
            const cacheKey = `${modelId}|v10|${allowed.join(',')}|${this.data.lastUpdatedTimestamp}|${referenceBlock.length}|${markerTag}|${trimmedInner}|${fullText.length}`;
            segmentCacheKeys.set(i, cacheKey);

            const cached = this.decisionCache.get(cacheKey);
            if (cached) {
                results[i] = {
                    start: seg.start,
                    end: seg.end,
                    detected: seg.category,
                    target: cached.target,
                    confidence: cached.confidence,
                    source: 'decision_model',
                };
                continue;
            }

            uncachedIndices.push(i);
            const qKey = `seg_${i}`;

            const nbDist = segmentNbDists.get(i);
            let priorHint = '';
            if (nbDist && totalLearnedSamples >= 2) {
                const topPriors = Object.entries(nbDist)
                    .sort((a, b) => b[1] - a[1])
                    .slice(0, 3)
                    .map(([cat, p]) => `${cat} (${Math.round(p * 100)}%)`)
                    .join(', ');
                priorHint = `\nLearned user preference prior for ${markerTag}: ${topPriors}.`;
            }

            questions[qKey] = {
                type: 'choice',
                instructions:
                    `Segments tagged with a category name (e.g. ${segmentMarkerStartString}N:italic${segmentMarkerEndString}, ${segmentMarkerStartString}N:normal${segmentMarkerEndString}) show the established formatting pattern, while segments tagged with ${segmentMarkerStartString}N:?${segmentMarkerEndString} are unverified. Which formatting category should segment ${markerTag} ("""${trimmedInner}""") have based on the established pattern of the tagged segments?${priorHint}`,
                criteria,
            };
        }

        if (uncachedIndices.length > 0) {
            try {
                const response = await runDecisionRequest({
                    state: annotatedState,
                    questions,
                    signal: options?.signal,
                });

                const nbWeight = Math.min(0.4, totalLearnedSamples / 20);

                for (const idx of uncachedIndices) {
                    const seg = segments[idx];
                    const qKey = `seg_${idx}`;
                    const ans = response?.answers?.[qKey];
                    const nbDist = segmentNbDists.get(idx);

                    if (ans && ans.type === 'choice' && ALL_CATEGORIES.includes(ans.choice as textType)) {
                        let finalTarget = ans.choice as textType;
                        const rawChoiceProb = ans.probabilities?.[finalTarget] ?? 0;
                        let finalConfidence = Math.max(ans.confidence, rawChoiceProb);

                        if (ans.probabilities) {
                            rawProbabilitiesByIndex.set(idx, ans.probabilities);
                        }

                        if (nbDist && nbWeight > 0 && ans.probabilities) {
                            let bestCombinedCat = finalTarget;
                            let bestCombinedProb = -1;
                            let sumCombined = 0;
                            const combinedProbs: Record<string, number> = {};

                            for (const cat of allowed) {
                                const dmP = ans.probabilities[cat] ?? 0;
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
                                const concentration = n > 1
                                    ? Math.max(0, Math.min(1, (n * bestCombinedProb - 1) / (n - 1)))
                                    : bestCombinedProb;
                                finalConfidence = Math.max(concentration, bestCombinedProb);
                                rawProbabilitiesByIndex.set(idx, combinedProbs);
                            }
                        }

                        const isVerified = isVerifiedSegment.get(idx) ?? false;
                        if (
                            isVerified &&
                            totalLearnedSamples === 0 &&
                            finalTarget !== seg.category &&
                            finalConfidence < VERIFIED_OVERRIDE_THRESHOLD
                        ) {
                            finalTarget = seg.category;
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

        // Intra-paragraph coherence smoothing for unverified ('?') paragraphs
        for (const group of paragraphGroups) {
            if (group.length < 2) continue;
            const isUnverifiedPara = group.every(idx => !(isVerifiedSegment.get(idx) ?? false));
            if (!isUnverifiedPara) continue;

            const nonNormalCounts = new Map<textType, { count: number; maxConf: number }>();
            for (const idx of group) {
                const r = results[idx];
                if (r && r.target !== 'normal' && r.confidence >= 0.55) {
                    const prev = nonNormalCounts.get(r.target) ?? { count: 0, maxConf: 0 };
                    nonNormalCounts.set(r.target, {
                        count: prev.count + 1,
                        maxConf: Math.max(prev.maxConf, r.confidence),
                    });
                }
            }

            if (nonNormalCounts.size !== 1) continue;
            const [dominantCat, stats] = Array.from(nonNormalCounts.entries())[0];
            if (stats.count < 1) continue;

            const dominantHas12 = group
                .filter(idx => results[idx]?.target === dominantCat)
                .some(idx => {
                    const c = segmentContexts.get(idx);
                    return Boolean(c?.hasFirstPerson || c?.hasSecondPerson);
                });

            for (const idx of group) {
                const r = results[idx];
                const ctx = segmentContexts.get(idx);
                if (!r || !ctx) continue;
                const segHas12 = Boolean(ctx.hasFirstPerson || ctx.hasSecondPerson);
                if (segHas12 !== dominantHas12) continue;

                const probs = rawProbabilitiesByIndex.get(idx);
                const domProb = probs?.[dominantCat] ?? (r.target === dominantCat ? r.confidence : 0.45);

                if (r.target === 'normal' && (domProb >= 0.35 || stats.count >= 2)) {
                    results[idx] = {
                        ...r,
                        target: dominantCat,
                        confidence: Math.max(r.confidence, stats.maxConf, 0.65),
                    };
                }
            }
        }

        // Persist final (smoothed) predictions into decisionCache
        for (const idx of uncachedIndices) {
            const r = results[idx];
            const cacheKey = segmentCacheKeys.get(idx);
            if (r && cacheKey) {
                this.setCachedDecision(cacheKey, { target: r.target, confidence: r.confidence });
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
        const result = {} as Record<textType, { target: textType; confidence: number } | null>;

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