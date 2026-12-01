// src/frontend_src/services/ActionFormatEngine.ts
import { loadActionFormatData, saveActionFormatData } from '../storages/serverStorage';
import { getDecisionModelEngine } from './DecisionModelEngine';
import { detectFormatSegments } from '../utilities/textDisplayReformatter';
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

/**
 * Returns true if the message contains more than 1 distinct format category
 * (e.g., `normal` + `italic`, `quote` + `normal`, `normal` + `parenthesis`).
 */
export function hasMultipleDetectedFormats(text: string): boolean {
    const trimmed = text.trim();
    if (!trimmed) return false;
    const segments = detectFormatSegments(trimmed).filter(
        s => s.innerText.trim().length > 0 && s.category !== 'code_block' && s.category !== 'think_block'
    );
    const categories = new Set(segments.map(s => s.category));
    return categories.size > 1;
}

export function detectUserWrapFromText(text: string): ActionWrap | 'unknown' {
    const trimmed = text.trim();
    if (!trimmed) return 'unknown';
    if (/(?<!\*)\*(?!\s|\*)[^*]+(?<!\s|\*)\*(?!\*)/.test(trimmed)) return '*';
    if (/\((?!\s)[^)]+(?<!\s)\)/.test(trimmed)) return '()';
    if (hasMultipleDetectedFormats(trimmed)) return 'none';
    return 'unknown';
}

/**
 * Searches backward through message history for the most recent message sent by the protagonist
 * that contains more than one detected format category (`hasMultipleDetectedFormats`).
 * If none is found, returns `{ text: '', wrap: 'unknown' }` so the caller falls back to the learned matrix.
 */
export function findProtagonistReferenceMessage(
    messages: HistoryMessage[],
    protagonistIds: string[],
): { text: string; wrap: ActionWrap | 'unknown' } {
    const idSet = new Set(protagonistIds.filter(Boolean));
    for (let i = messages.length - 1; i >= 0; i--) {
        const msg = messages[i];
        if (!msg.character || !idSet.has(msg.character.id)) continue;
        if (msg.messageType !== 'chat' && msg.messageType !== 'whisper') continue;

        const text = (msg as TextMessage).textContent || '';
        if (hasMultipleDetectedFormats(text)) {
            return {
                text,
                wrap: detectUserWrapFromText(text),
            };
        }
    }
    return { text: '', wrap: 'unknown' };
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
        const dmEngine = getDecisionModelEngine();
        const fallbackPrediction = this.predict(label, prevWrap);
        const trimmedPrevMsg = (previousUserMessageText || '').trim();

        // Only query the Decision Model if we have a reference message from the protagonist
        // with more than one detected format category; otherwise fall back to the learned matrix.
        if (!dmEngine.isReady() || !trimmedPrevMsg || !hasMultipleDetectedFormats(trimmedPrevMsg)) {
            return fallbackPrediction;
        }

        try {
            const samplePhrase = targetCharacterName ? `${label} ${targetCharacterName}` : label;
            const priorLine = fallbackPrediction
                ? `\nLearned historical user preference for this context: wrap="${fallbackPrediction.wrap}", casing="${fallbackPrediction.casing}", punctuation="${fallbackPrediction.punctuation}".`
                : '';

            const stateText =
                `USER'S PREVIOUS MULTI-FORMAT MESSAGE:\n${trimmedPrevMsg}${priorLine}\n\n` +
                `RAW ACTION TO FORMAT:\n${samplePhrase}`;

            const res = await dmEngine.decide({
                state: stateText,
                signal,
                questions: {
                    wrap: {
                        type: 'choice',
                        instructions:
                            `Based on the formatting pattern in USER'S PREVIOUS MULTI-FORMAT MESSAGE (and learned preference, if any), which outer wrapper should be used for RAW ACTION TO FORMAT ("${samplePhrase}")?`,
                        criteria: {
                            '*': 'Wrapped in single asterisks: *text*',
                            '()': 'Wrapped in parentheses: (text)',
                            'none': 'Unwrapped plain text without surrounding delimiters: text',
                        },
                    },
                    casing: {
                        type: 'choice',
                        instructions:
                            `Based on the capitalization pattern in USER'S PREVIOUS MULTI-FORMAT MESSAGE (and learned preference, if any), which capitalization style should be applied to the action words in "${samplePhrase}"?`,
                        criteria: {
                            first: 'Sentence case: only the first letter of the phrase is capitalized',
                            pascal: 'Title/Pascal case: the first letter of every word is capitalized',
                            lower: 'All lowercase: every letter of the action verb is lowercase',
                        },
                    },
                    punctuation: {
                        type: 'choice',
                        instructions:
                            `Based on the ending punctuation pattern in USER'S PREVIOUS MULTI-FORMAT MESSAGE (and learned preference, if any), which trailing punctuation should be placed at the end of "${samplePhrase}"?`,
                        criteria: {
                            '.': 'Ends with a period (.)',
                            '-': 'Ends with a hyphen/dash (-)',
                            'none': 'No trailing punctuation at the end',
                        },
                    },
                },
            });

            const wrapAns = res.answers.wrap;
            const casingAns = res.answers.casing;
            const punctAns = res.answers.punctuation;

            const validWraps: ActionWrap[] = ['*', '()', 'none'];
            const validCases: ActionCase[] = ['first', 'pascal', 'lower'];
            const validPuncts: ActionPunctuation[] = ['.', '-', 'none'];

            const wrap = (wrapAns?.type === 'choice' && validWraps.includes(wrapAns.choice as ActionWrap))
                ? (wrapAns.choice as ActionWrap)
                : (fallbackPrediction?.wrap ?? (prevWrap !== 'unknown' ? prevWrap : this.uiState.actionWrap));

            const casing = (casingAns?.type === 'choice' && validCases.includes(casingAns.choice as ActionCase))
                ? (casingAns.choice as ActionCase)
                : (fallbackPrediction?.casing ?? this.uiState.actionCase);

            const punctuation = (punctAns?.type === 'choice' && validPuncts.includes(punctAns.choice as ActionPunctuation))
                ? (punctAns.choice as ActionPunctuation)
                : (fallbackPrediction?.punctuation ?? this.uiState.actionPunctuation);

            return { wrap, casing, punctuation };
        } catch (e) {
            console.warn('[ActionFormatEngine] Decision model prediction failed, falling back to frequency matrix:', e);
            return fallbackPrediction;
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

        // Only match unwrapped `none` actions if the message actually contains > 1 format categories
        // (e.g. `"Hello!" waves at her.`), preventing plain 1-format dialogue from falsely recording `wrap: 'none'`.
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

    // Fallback: if the user wrote an explicit *...* or (...) span that didn't start with a known action label,
    // still record the general `___ANY___` formatting style so `prevUserWrap` transitions learn naturally.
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