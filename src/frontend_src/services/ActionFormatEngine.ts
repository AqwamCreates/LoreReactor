// src/frontend_src/services/ActionFormatEngine.ts
import { loadActionFormatData, saveActionFormatData } from '../storages/serverStorage';
import { getDecisionModelEngine, type DecisionRequest } from './DecisionModelEngine';
import { getDecisionModelStrategyEngine } from './DecisionModelStrategyEngine';
import { useChatStore } from '../hooks/useChatStore';
import { detectFormatSegments, type DetectedSegment } from '../utilities/textDisplayReformatter';
import type { ActionFormatData, HistoryMessage, TextMessage } from '../types';

export type ActionWrap = '*' | '()' | 'none';
export type ActionCase = 'first' | 'pascal' | 'lower';
export type ActionPunctuation = '.' | '-' | 'none';

export interface ActionFormatPrediction {
    wrap: ActionWrap;
    casing: ActionCase;
    punctuation: ActionPunctuation;
}

export interface ActionFormatUIState {
    actionWrap: ActionWrap;
    actionCase: ActionCase;
    actionPunctuation: ActionPunctuation;
    isAutoFormat: boolean;
}

interface FormatCounts {
    [key: string]: number;
}

const MIN_SAMPLES = 2;
const CONFIDENCE_THRESHOLD = 0.6;
const SAVE_DEBOUNCE_MS = 3000;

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

/**
 * Returns the total number of detected format segments in `text` ONLY if there is
 * more than 1 unique format category (`categories.size > 1`). Otherwise returns 0.
 */
export function getMultiCategoryFormatCount(text: string): number {
    const trimmed = text.trim();
    if (!trimmed) return 0;
    const segments = detectFormatSegments(trimmed).filter(
        s => s.innerText.trim().length > 0 && s.category !== 'code_block' && s.category !== 'think_block'
    );
    const categories = new Set(segments.map(s => s.category));
    if (categories.size <= 1) return 0;
    return segments.length;
}

/**
 * Returns true if the message contains more than 1 distinct format category.
 */
export function hasMultipleDetectedFormats(text: string): boolean {
    return getMultiCategoryFormatCount(text) > 0;
}

/**
 * Extracts only the action segment(s) from a multi-format message so that
 * spoken dialogue segments (like `R-right?` in `R-right? *looks around*`) do not
 * pollute wrapper, casing, or punctuation detection.
 */
export function extractActionSegmentsFromMultiFormatMessage(text: string): {
    actionSegments: DetectedSegment[];
    detectedWrap: ActionWrap | 'unknown';
    formatCount: number;
} {
    const trimmed = text.trim();
    if (!trimmed) return { actionSegments: [], detectedWrap: 'unknown', formatCount: 0 };

    const segments = detectFormatSegments(trimmed).filter(
        s => s.innerText.trim().length > 0 && s.category !== 'code_block' && s.category !== 'think_block'
    );
    const categories = new Set(segments.map(s => s.category));
    if (categories.size <= 1) {
        return { actionSegments: [], detectedWrap: 'unknown', formatCount: 0 };
    }

    const formatCount = segments.length;

    // 1. If the multi-format message has `*...*` (italic) segments, those are the action segments
    const italicSegments = segments.filter(s => s.category === 'italic');
    if (italicSegments.length > 0) {
        return { actionSegments: italicSegments, detectedWrap: '*', formatCount };
    }

    // 2. If the multi-format message has `(...)` (parenthesis) segments, those are the action segments
    const parenSegments = segments.filter(s => s.category === 'parenthesis');
    if (parenSegments.length > 0) {
        return { actionSegments: parenSegments, detectedWrap: '()', formatCount };
    }

    // 3. If the multi-format message uses quotes `"..."` for speech and `normal` for actions
    const quoteSegments = segments.filter(s => s.category === 'quote');
    const normalSegments = segments.filter(s => s.category === 'normal');
    if (quoteSegments.length > 0 && normalSegments.length > 0) {
        return { actionSegments: normalSegments, detectedWrap: 'none', formatCount };
    }

    return { actionSegments: segments, detectedWrap: 'unknown', formatCount };
}

export function detectUserWrapFromText(text: string): ActionWrap | 'unknown' {
    const { detectedWrap } = extractActionSegmentsFromMultiFormatMessage(text);
    if (detectedWrap !== 'unknown') return detectedWrap;

    const trimmed = text.trim();
    if (!trimmed) return 'unknown';
    if (/(?<!\*)\*(?!\s|\*)[^*]+(?<!\s|\*)\*(?!\*)/.test(trimmed)) return '*';
    if (/\((?!\s)[^)]+(?<!\s)\)/.test(trimmed)) return '()';
    return 'unknown';
}

/**
 * Searches through message history for the protagonist message that has the
 * HIGHEST total format segment count (with > 1 unique format categories),
 * breaking ties by recency.
 * If none is found, returns `{ text: '', wrap: 'unknown' }` so the caller falls back to the learned matrix.
 */
export function findProtagonistReferenceMessage(
    messages: HistoryMessage[],
    protagonistIds: string[],
): { text: string; wrap: ActionWrap | 'unknown' } {
    const idSet = new Set(protagonistIds.filter(Boolean));
    let bestText = '';
    let bestWrap: ActionWrap | 'unknown' = 'unknown';
    let bestCount = 0;

    for (let i = 0; i < messages.length; i++) {
        const msg = messages[i];
        if (!msg.character || !idSet.has(msg.character.id)) continue;
        if (msg.messageType !== 'chat' && msg.messageType !== 'whisper') continue;

        const text = (msg as TextMessage).textContent || '';
        const { actionSegments, detectedWrap, formatCount } = extractActionSegmentsFromMultiFormatMessage(text);
        if (formatCount === 0 || actionSegments.length === 0 || detectedWrap === 'unknown') continue;

        if (formatCount >= bestCount) {
            bestCount = formatCount;
            bestText = text;
            bestWrap = detectedWrap;
        }
    }

    return { text: bestText, wrap: bestWrap };
}

function detectCasingFromInner(inner: string): ActionCase {
    const trimmed = inner.trim();
    if (!trimmed) return 'first';

    const firstChar = trimmed.charAt(0);
    const isFirstUpper = firstChar === firstChar.toUpperCase() && firstChar !== firstChar.toLowerCase();
    if (!isFirstUpper) return 'lower';

    const words = trimmed
        .replace(/[.,!?;:\-*()[\]{}"“”]+/g, ' ')
        .split(/\s+/)
        .filter(w => w.length > 0 && /[a-zA-ZÀ-ÖØ-öø-ÿ]/.test(w.charAt(0)));

    if (words.length >= 2) {
        const allWordsCapitalized = words.every(w => {
            const c = w.charAt(0);
            return c === c.toUpperCase() && c !== c.toLowerCase();
        });
        if (allWordsCapitalized) return 'pascal';
    }

    return 'first';
}

function detectPunctuationFromInner(inner: string): ActionPunctuation {
    const trimmed = inner.trimEnd();
    if (trimmed.endsWith('-')) return '-';
    if (trimmed.endsWith('.')) return '.';
    return 'none';
}

class ActionFormatEngine {
    private matrix: Record<string, FormatCounts> = {};
    private uiState: ActionFormatUIState = {
        actionWrap: '*',
        actionCase: 'first',
        actionPunctuation: '.',
        isAutoFormat: false,
    };
    private saveDebounceTimer: ReturnType<typeof setTimeout> | null = null;

    constructor() {}

    // ─── UI State Management ─────────────────────────────────────────

    setUIPreferences(state: Partial<ActionFormatUIState>): void {
        this.uiState = { ...this.uiState, ...state };
        this.scheduleSave();
    }

    getUIPreferences(): ActionFormatUIState {
        return { ...this.uiState };
    }

    // ─── Matrix Management ───────────────────────────────────────────

    private getContextKey(label: string, prevWrap: ActionWrap | 'unknown'): string {
        return `${label.toLowerCase()}|${prevWrap}`;
    }

    private getFallbackContextKey(prevWrap: ActionWrap | 'unknown'): string {
        return `___ANY___|${prevWrap}`;
    }

    record(label: string, prevWrap: ActionWrap | 'unknown', format: ActionFormatPrediction): void {
        const formatKey = `${format.wrap}|${format.casing}|${format.punctuation}`;
        
        const ctxKey = this.getContextKey(label, prevWrap);
        if (!this.matrix[ctxKey]) this.matrix[ctxKey] = {};
        this.matrix[ctxKey][formatKey] = (this.matrix[ctxKey][formatKey] || 0) + 1;

        const fallbackKey = this.getFallbackContextKey(prevWrap);
        if (!this.matrix[fallbackKey]) this.matrix[fallbackKey] = {};
        this.matrix[fallbackKey][formatKey] = (this.matrix[fallbackKey][formatKey] || 0) + 1;

        this.scheduleSave();
    }

    predict(label: string, prevWrap: ActionWrap | 'unknown'): ActionFormatPrediction | null {
        let counts = this.matrix[this.getContextKey(label, prevWrap)];
        let prediction = this.calculateBest(counts);
        if (prediction) return prediction;

        counts = this.matrix[this.getContextKey(label, 'unknown')];
        prediction = this.calculateBest(counts);
        if (prediction) return prediction;

        counts = this.matrix[this.getFallbackContextKey(prevWrap)];
        prediction = this.calculateBest(counts);
        if (prediction) return prediction;

        counts = this.matrix[this.getFallbackContextKey('unknown')];
        prediction = this.calculateBest(counts);
        if (prediction) return prediction;

        return null;
    }

    async predictWithDecisionModel(
        label: string,
        prevWrap: ActionWrap | 'unknown',
        previousUserMessageText?: string,
        targetCharacterName?: string,
        signal?: AbortSignal,
    ): Promise<ActionFormatPrediction | null> {
        const fallbackPrediction = this.predict(label, prevWrap);
        const trimmedPrevMsg = (previousUserMessageText || '').trim();

        const { actionSegments, detectedWrap } = extractActionSegmentsFromMultiFormatMessage(trimmedPrevMsg);

        // If no multi-format reference message exists for the protagonist, fall back to the learned matrix.
        if (actionSegments.length === 0) {
            return fallbackPrediction;
        }

        const lastActionInner = actionSegments[actionSegments.length - 1].innerText.trim();
        const deterministicWrap: ActionWrap = detectedWrap !== 'unknown'
            ? detectedWrap
            : (fallbackPrediction?.wrap ?? this.uiState.actionWrap);
        const deterministicCasing = detectCasingFromInner(lastActionInner);
        const deterministicPunct = detectPunctuationFromInner(lastActionInner);

        if (!isDecisionSystemReady()) {
            return fallbackPrediction ?? {
                wrap: deterministicWrap,
                casing: deterministicCasing,
                punctuation: deterministicPunct,
            };
        }

        try {
            const samplePhrase = targetCharacterName ? `${label} ${targetCharacterName}` : label;
            const extractedActionExamples = actionSegments.map(s => s.rawMatch.trim()).join(' | ');

            const priorLine = fallbackPrediction
                ? `\nLearned historical user preference: wrap="${fallbackPrediction.wrap}", casing="${fallbackPrediction.casing}", punctuation="${fallbackPrediction.punctuation}".`
                : '';

            const stateText =
                `USER'S REFERENCE MESSAGE:\n${trimmedPrevMsg}\n\n` +
                `EXTRACTED ACTION SPAN(S) FROM THAT MESSAGE:\n${extractedActionExamples}${priorLine}\n\n` +
                `RAW ACTION TO FORMAT:\n${samplePhrase}`;

            const res = await runDecisionRequest({
                state: stateText,
                signal,
                questions: {
                    wrap: {
                        type: 'choice',
                        instructions:
                            `Look at EXTRACTED ACTION SPAN(S) FROM THAT MESSAGE (${extractedActionExamples}). Which outer wrapper is used around the action span(s)?`,
                        criteria: {
                            '*': 'Wrapped in single asterisks: *text*',
                            '()': 'Wrapped in parentheses: (text)',
                            'none': 'Unwrapped plain text without surrounding asterisks or parentheses: text',
                        },
                    },
                    casing: {
                        type: 'choice',
                        instructions:
                            `Look ONLY at the words inside EXTRACTED ACTION SPAN(S) FROM THAT MESSAGE (${extractedActionExamples}), ignoring the spoken dialogue outside the action span. Which capitalization style is used at the start of the action span?`,
                        criteria: {
                            first: 'Sentence case: starts with an uppercase letter (e.g. *Looks around*)',
                            pascal: 'Title/Pascal case: every word starts with an uppercase letter (e.g. *Looks Around*)',
                            lower: 'All lowercase: starts with a lowercase letter (e.g. *looks around*)',
                        },
                    },
                    punctuation: {
                        type: 'choice',
                        instructions:
                            `Look ONLY at the end of the text inside EXTRACTED ACTION SPAN(S) FROM THAT MESSAGE (${extractedActionExamples}), just before the closing wrapper. Which trailing punctuation is used inside the action span?`,
                        criteria: {
                            '.': 'Ends with a period inside the action span (e.g. *looks around.*)',
                            '-': 'Ends with a hyphen/dash inside the action span (e.g. *looks around-*)',
                            'none': 'No trailing period or hyphen at the end of the action span (e.g. *looks around*)',
                        },
                    },
                },
            });

            const wrapAns = res?.answers?.wrap;
            const casingAns = res?.answers?.casing;
            const punctAns = res?.answers?.punctuation;

            const validWraps: ActionWrap[] = ['*', '()', 'none'];
            const validCases: ActionCase[] = ['first', 'pascal', 'lower'];
            const validPuncts: ActionPunctuation[] = ['.', '-', 'none'];

            const wrap = detectedWrap !== 'unknown'
                ? detectedWrap
                : (wrapAns?.type === 'choice' && validWraps.includes(wrapAns.choice as ActionWrap))
                    ? (wrapAns.choice as ActionWrap)
                    : (fallbackPrediction?.wrap ?? this.uiState.actionWrap);

            const casing = (casingAns?.type === 'choice' && validCases.includes(casingAns.choice as ActionCase))
                ? (casingAns.choice as ActionCase)
                : (fallbackPrediction?.casing ?? deterministicCasing);

            const punctuation = (punctAns?.type === 'choice' && validPuncts.includes(punctAns.choice as ActionPunctuation))
                ? (punctAns.choice as ActionPunctuation)
                : (fallbackPrediction?.punctuation ?? deterministicPunct);

            return { wrap, casing, punctuation };
        } catch (e) {
            console.warn('[ActionFormatEngine] Decision model prediction failed, falling back to frequency matrix:', e);
            return fallbackPrediction ?? {
                wrap: deterministicWrap,
                casing: deterministicCasing,
                punctuation: deterministicPunct,
            };
        }
    }

    private calculateBest(counts: FormatCounts | undefined): ActionFormatPrediction | null {
        if (!counts) return null;

        let total = 0;
        let bestKey = '';
        let bestCount = 0;

        for (const [key, count] of Object.entries(counts)) {
            total += count;
            if (count > bestCount) {
                bestCount = count;
                bestKey = key;
            }
        }

        if (total < MIN_SAMPLES || bestCount / total < CONFIDENCE_THRESHOLD) {
            return null;
        }

        const [wrap, casing, punctuation] = bestKey.split('|') as [ActionWrap, ActionCase, ActionPunctuation];
        return { wrap, casing, punctuation };
    }

    // ─── Unified Persistence ──────────────────────────────────────────

    private scheduleSave(): void {
        if (this.saveDebounceTimer !== null) clearTimeout(this.saveDebounceTimer);
        this.saveDebounceTimer = setTimeout(() => {
            this.saveDebounceTimer = null;
            const payload: ActionFormatData = {
                ...this.uiState,
                matrix: this.matrix,
            };
            saveActionFormatData(payload).catch(e =>
                console.warn('[ActionFormatEngine] Failed to save:', e)
            );
        }, SAVE_DEBOUNCE_MS);
    }

    static async load(): Promise<ActionFormatEngine> {
        const engine = new ActionFormatEngine();
        try {
            const data = await loadActionFormatData();
            if (data) {
                if (data.matrix) engine.matrix = data.matrix;
                if (data.actionWrap) engine.uiState.actionWrap = data.actionWrap;
                if (data.actionCase) engine.uiState.actionCase = data.actionCase;
                if (data.actionPunctuation) engine.uiState.actionPunctuation = data.actionPunctuation;
                if (typeof data.isAutoFormat === 'boolean') engine.uiState.isAutoFormat = data.isAutoFormat;
            }
        } catch (e) {
            console.warn('[ActionFormatEngine] Failed to load:', e);
        }
        return engine;
    }
}

let instance: ActionFormatEngine | null = null;

export function getActionFormatEngine(): ActionFormatEngine {
    if (!instance) instance = new ActionFormatEngine();
    return instance;
}

export async function initializeActionFormatEngine(): Promise<ActionFormatEngine> {
    if (!instance) {
        instance = await ActionFormatEngine.load();
    }
    return instance;
}

/**
 * Scans a user's manual message for known action labels (and general wrapped action spans)
 * and extracts the formatting used. Feeds the engine to learn from free-typing.
 */
export function learnFromUserMessage(text: string, actionLabels: string[], prevUserWrap: ActionWrap | 'unknown'): void {
    const engine = getActionFormatEngine();
    const isMultiFormat = hasMultipleDetectedFormats(text);
    let matchedAnyLabel = false;

    for (const label of actionLabels) {
        const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const patterns: Array<{ regex: RegExp; wrap: ActionWrap }> = [
            { regex: new RegExp(`(?<!\\*)\\*\\s*(${escaped}[^*]*)\\*(?!\\*)`, 'i'), wrap: '*' },
            { regex: new RegExp(`\\(\\s*(${escaped}[^)]*)\\)`, 'i'), wrap: '()' },
        ];

        if (isMultiFormat) {
            patterns.push({
                regex: new RegExp(`(?:^|\\s)(${escaped}[^.*()“”\\n\\r-]*[.-]?)(?=\\s|$)`, 'i'),
                wrap: 'none',
            });
        }

        for (const { regex, wrap } of patterns) {
            const match = regex.exec(text);
            if (match) {
                const inner = match[1].trim();
                const casing = detectCasingFromInner(inner);
                const punct = detectPunctuationFromInner(inner);

                engine.record(label, prevUserWrap, { wrap, casing, punctuation: punct });
                matchedAnyLabel = true;
                break;
            }
        }
    }

    if (!matchedAnyLabel) {
        const asteriskMatch = /(?<!\*)\*(?!\s|\*)([^*]+)(?<!\s|\*)\*(?!\*)/.exec(text);
        if (asteriskMatch) {
            const inner = asteriskMatch[1].trim();
            engine.record('___ANY___', prevUserWrap, {
                wrap: '*',
                casing: detectCasingFromInner(inner),
                punctuation: detectPunctuationFromInner(inner),
            });
            return;
        }

        const parenMatch = /\((?!\s)([^)]+)(?<!\s)\)/.exec(text);
        if (parenMatch) {
            const inner = parenMatch[1].trim();
            engine.record('___ANY___', prevUserWrap, {
                wrap: '()',
                casing: detectCasingFromInner(inner),
                punctuation: detectPunctuationFromInner(inner),
            });
        }
    }
}