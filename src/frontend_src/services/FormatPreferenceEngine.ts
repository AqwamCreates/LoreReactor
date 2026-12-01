// src/frontend_src/services/FormatPreferenceEngine.ts
import { DIALOGUE_STEMS, getStemmedContentWords } from '../utilities/stemmerHelper';
import {
    loadRawFormatPreferences,
    saveRawFormatPreferences,
} from '../storages/serverStorage';
import { getDecisionModelEngine, type ChoiceQuestion } from './DecisionModelEngine';
import type { textType } from '../types';

type position = 'start' | 'start middle' | 'middle' | 'middle end' | 'end';
type lengthCategory = 'one' | 'very short' | 'short' | 'medium' | 'long' | 'very long';
type punctuationType = 'none' | 'comma' | 'period' | 'question' | 'exclamation' | 'dash' | 'ellipsis' | 'colon' | 'semicolon';

export interface FormatContext {
    position: position;
    previousFormat?: textType;
    nextFormat?: textType;
    insideQuote: boolean;
    afterDialogueTag: boolean;
    lengthCategory: lengthCategory;
    punctuation: punctuationType;
}

export interface FormatPreferenceData {
    globalTransitions: Record<textType, Record<textType, number>>;
    featureCounts: Record<string, number>;
    featureTargetCounts: Record<string, Record<textType, number>>;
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

const TEXT_TYPE_DESCRIPTIONS: Record<textType, string> = {
    normal: 'Plain unformatted narrative prose or descriptive text',
    italic: 'Roleplay actions, stage cues, internal emphasis, or italicized narration',
    bold: 'Strong emphasis, shouted words, or bolded key actions/labels',
    underline: 'Underlined emphasis or distinct stressed phrase',
    strikethrough: 'Crossed-out self-correction or redacted/cancelled statement',
    quote: 'Spoken character dialogue enclosed in quotation marks',
    parenthesis: 'OOC notes, quiet asides, stage directions, or parenthetical actions',
    bracket: 'Bracketed metadata, system tags, or sound/action markers',
    brace: 'Curly-braced placeholders, structured tags, or special modifiers',
    inline_code: 'Short inline code identifier, command, or literal token',
    code_block: 'Multi-line source code, configuration, or terminal output block',
    think_block: 'Internal reasoning, hidden chain-of-thought, or private reflection',
    block_quote: 'Quoted excerpt, letter, message log, or block-indented passage',
    header: 'Section title or markdown heading',
};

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
        for (const cat of ALL_CATEGORIES) {
            globalTransitions[cat] = {} as any;
            for (const target of ALL_CATEGORIES) {
                globalTransitions[cat][target] = 0;
            }
        }

        return {
            globalTransitions,
            featureCounts: {},
            featureTargetCounts: {},
            lastUpdatedTimestamp: Date.now(),
        };
    }

    private ensureCategoryIntegrity(data: FormatPreferenceData): FormatPreferenceData {
        if (!data.globalTransitions) data.globalTransitions = {} as any;
        
        for (const cat of ALL_CATEGORIES) {
            if (!data.globalTransitions[cat]) {
                data.globalTransitions[cat] = {} as any;
            }
            for (const target of ALL_CATEGORIES) {
                if (typeof data.globalTransitions[cat][target] !== 'number') {
                    data.globalTransitions[cat][target] = 0;
                }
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

        const currentSegmentIndex = segments.findIndex(
            s => s.start === segmentStart && s.end === segmentEnd
        );
        
        const previousFormat = currentSegmentIndex > 0
            ? segments[currentSegmentIndex - 1].category
            : undefined;
            
        const nextFormat = currentSegmentIndex < segments.length - 1
            ? segments[currentSegmentIndex + 1].category
            : undefined;

        const textBefore = text.slice(0, segmentStart);
        const quoteMatches = textBefore.match(/["“”]/g) || [];
        const insideQuote = quoteMatches.length % 2 !== 0;

        const beforeSegment = text.slice(Math.max(0, segmentStart - 100), segmentStart);
        const words = getStemmedContentWords(beforeSegment);
        const lastWord = words.length > 0 ? words[words.length - 1] : '';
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
        else if (trimmedForPunct.endsWith('—') || trimmedForPunct.endsWith('--') || trimmedForPunct.endsWith('-')) punctuation = 'dash';
        else if (trimmedForPunct.endsWith('?')) punctuation = 'question';
        else if (trimmedForPunct.endsWith('!')) punctuation = 'exclamation';
        else if (trimmedForPunct.endsWith(',')) punctuation = 'comma';
        else if (trimmedForPunct.endsWith('.')) punctuation = 'period';
        else if (trimmedForPunct.endsWith(':')) punctuation = 'colon';
        else if (trimmedForPunct.endsWith(';')) punctuation = 'semicolon';

        return {
            position,
            previousFormat,
            nextFormat,
            insideQuote,
            afterDialogueTag,
            lengthCategory,
            punctuation,
        };
    }

    private extractActiveFeatures(context: FormatContext): string[] {
        const features: string[] = [];
        features.push(`position:${context.position}`);
        if (context.previousFormat) features.push(`previous:${context.previousFormat}`);
        if (context.nextFormat) features.push(`next:${context.nextFormat}`);
        if (context.insideQuote) features.push('inQuote');
        if (context.afterDialogueTag) features.push('afterTag');
        features.push(`length:${context.lengthCategory}`);
        if (context.punctuation !== 'none') features.push(`punctuation:${context.punctuation}`);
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

    predictTarget(
        detected: textType,
        context: FormatContext,
    ): { target: textType; confidence: number } | null {
        const activeFeatures = this.extractActiveFeatures(context);
        const NUM_CATEGORIES = ALL_CATEGORIES.length;

        let totalGlobal = 0;
        for (const cat of ALL_CATEGORIES) {
            totalGlobal += this.data.globalTransitions[detected][cat];
        }

        if (totalGlobal === 0) return null;

        const logScores: Record<textType, number> = {} as any;
        
        for (const target of ALL_CATEGORIES) {
            const globalCount = this.data.globalTransitions[detected][target];
            const prior = (globalCount + LAPLACE_ALPHA) / (totalGlobal + LAPLACE_ALPHA * NUM_CATEGORIES);
            logScores[target] = Math.log(prior);
        }

        for (const target of ALL_CATEGORIES) {
            for (const feature of activeFeatures) {
                const featCount = this.data.featureCounts[feature] ?? 0;
                const featTargetCount = this.data.featureTargetCounts[feature]?.[target] ?? 0;
                
                const weight = (featTargetCount + LAPLACE_ALPHA) / (featCount + LAPLACE_ALPHA * NUM_CATEGORIES);
                logScores[target] += Math.log(weight);
            }
        }

        const maxLogScore = Math.max(...Object.values(logScores));
        let sumExp = 0;
        for (const target of ALL_CATEGORIES) {
            sumExp += Math.exp(logScores[target] - maxLogScore);
        }

        let bestTarget: textType | null = null;
        let bestConfidence = 0;

        for (const target of ALL_CATEGORIES) {
            const prob = Math.exp(logScores[target] - maxLogScore) / sumExp;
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

    private buildPreferencePriorSummary(): string {
        const strongPairs: string[] = [];
        for (const src of ALL_CATEGORIES) {
            const row = this.data.globalTransitions[src];
            if (!row) continue;
            let rowTotal = 0;
            for (const dst of ALL_CATEGORIES) rowTotal += row[dst] || 0;
            if (rowTotal === 0) continue;
            for (const dst of ALL_CATEGORIES) {
                if (src !== dst && row[dst] > 0 && row[dst] / rowTotal >= 0.4) {
                    strongPairs.push(`${src}->${dst}(${row[dst]}/${rowTotal})`);
                }
            }
        }
        return strongPairs.length > 0 ? strongPairs.join(', ') : 'none yet';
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
        const fallbackPredict = (): SegmentFormatPrediction[] =>
            segments.map(seg => {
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

        if (!dmEngine.isReady()) {
            return fallbackPredict();
        }

        const modelId = dmEngine.getSelectedModelId() || 'default';
        const allowed = options?.allowedCategories ?? ALL_CATEGORIES;
        const criteria: Record<string, string> = {};
        for (const cat of allowed) {
            criteria[cat] = TEXT_TYPE_DESCRIPTIONS[cat] ?? cat;
        }

        const results: Array<SegmentFormatPrediction | null> = new Array(segments.length).fill(null);
        const uncachedIndices: number[] = [];
        const segmentCacheKeys = new Map<number, string>();
        const segmentDescriptors: Record<string, unknown> = {};
        const questions: Record<string, ChoiceQuestion> = {};

        for (let i = 0; i < segments.length; i++) {
            const seg = segments[i];
            const trimmedInner = seg.innerText.trim();
            if (!trimmedInner || seg.category === 'code_block' || seg.category === 'think_block') {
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

            const ctx = this.extractContext(fullText, seg.start, seg.end, segments);
            const cacheKey = `${modelId}|${seg.category}|${ctx.previousFormat ?? ''}|${ctx.insideQuote}|${trimmedInner}`;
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
            segmentDescriptors[qKey] = {
                currentFormat: seg.category,
                position: ctx.position,
                previousFormat: ctx.previousFormat ?? 'none',
                nextFormat: ctx.nextFormat ?? 'none',
                text: seg.rawMatch.slice(0, 400),
            };
            questions[qKey] = {
                type: 'choice',
                instructions: `Classify the best display formatting category for segment "${qKey}" (currently "${seg.category}"). Keep "${seg.category}" unless reformatting clearly improves consistency with roleplay conventions or learned user preferences.`,
                criteria,
            };
        }

        if (uncachedIndices.length > 0) {
            try {
                const state = {
                    fullMessagePreview: fullText.length > 2500 ? `${fullText.slice(0, 1200)}\n...\n${fullText.slice(-1200)}` : fullText,
                    learnedUserPreferences: this.buildPreferencePriorSummary(),
                    segmentsToClassify: segmentDescriptors,
                };

                const response = await dmEngine.decide({
                    state,
                    questions,
                    signal: options?.signal,
                });

                for (const idx of uncachedIndices) {
                    const seg = segments[idx];
                    const qKey = `seg_${idx}`;
                    const ans = response.answers[qKey];
                    if (ans && ans.type === 'choice' && ALL_CATEGORIES.includes(ans.choice as textType)) {
                        const target = ans.choice as textType;
                        const cacheKey = segmentCacheKeys.get(idx);
                        if (cacheKey) {
                            this.setCachedDecision(cacheKey, { target, confidence: ans.confidence });
                        }
                        results[idx] = {
                            start: seg.start,
                            end: seg.end,
                            detected: seg.category,
                            target,
                            confidence: ans.confidence,
                            source: 'decision_model',
                        };
                    } else {
                        const ctx = this.extractContext(fullText, seg.start, seg.end, segments);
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
                insideQuote: false,
                afterDialogueTag: false,
                lengthCategory: 'medium',
                punctuation: 'none',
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