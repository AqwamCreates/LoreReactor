// src/frontend_src/services/ActionFormatEngine.ts
import { loadActionFormatData, saveActionFormatData } from '../storages/serverStorage';
import { getDecisionModelEngine } from './DecisionModelEngine';
import type { ActionFormatData } from '../types';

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

        return null;
    }

    async predictWithDecisionModel(
        label: string,
        prevWrap: ActionWrap | 'unknown',
        recentContextText?: string,
        targetCharacterName?: string,
        signal?: AbortSignal,
    ): Promise<ActionFormatPrediction | null> {
        const dmEngine = getDecisionModelEngine();
        const fallbackPrediction = this.predict(label, prevWrap);

        if (!dmEngine.isReady()) {
            return fallbackPrediction;
        }

        try {
            const state = {
                actionLabel: label,
                targetCharacter: targetCharacterName || '',
                previousUserWrap: prevWrap,
                historicalUserPreference: fallbackPrediction ?? 'none',
                recentChatSample: (recentContextText || '').slice(-1500),
            };

            const res = await dmEngine.decide({
                state,
                signal,
                questions: {
                    wrap: {
                        type: 'choice',
                        instructions: 'Select the best action delimiter wrapper matching the recent chat style and user convention.',
                        criteria: {
                            '*': 'Wrap action in asterisks, e.g. *Waves Alice.*',
                            '()': 'Wrap action in parentheses, e.g. (Waves Alice.)',
                            'none': 'Plain un-wrapped action text, e.g. Waves Alice.',
                        },
                    },
                    casing: {
                        type: 'choice',
                        instructions: 'Select the capitalization casing for the action phrase.',
                        criteria: {
                            first: 'Sentence case: capitalize only the first character',
                            pascal: 'Title/Pascal case: capitalize every word',
                            lower: 'All lowercase',
                        },
                    },
                    punctuation: {
                        type: 'choice',
                        instructions: 'Select the trailing punctuation for the action phrase.',
                        criteria: {
                            '.': 'End with a period (.)',
                            '-': 'End with a trailing hyphen (-)',
                            'none': 'No trailing punctuation',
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
                : (fallbackPrediction?.wrap ?? this.uiState.actionWrap);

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
 * Scans a user's manual message for known action labels and extracts 
 * the formatting used. Feeds the engine to learn from free-typing.
 */
export function learnFromUserMessage(text: string, actionLabels: string[], prevUserWrap: ActionWrap | 'unknown'): void {
    const engine = getActionFormatEngine();
    
    for (const label of actionLabels) {
        const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const patterns = [
            { regex: new RegExp(`\\*(${escaped}[^\\*]*)\\*`, 'i'), wrap: '*' as ActionWrap },
            { regex: new RegExp(`\\((${escaped}[^\\)]*)\\)`, 'i'), wrap: '()' as ActionWrap },
            { regex: new RegExp(`(?:^|\\s)(${escaped}[^.*()“”\\n\\r-]*)(?:[.-])?(?:\\s|$)`, 'i'), wrap: 'none' as ActionWrap },
        ];

        for (const { regex, wrap } of patterns) {
            const match = regex.exec(text);
            if (match) {
                const inner = match[1];
                const firstChar = inner.charAt(0);
                const isPascal = inner.split(' ').every(w => w.length > 0 && w.charAt(0) === w.charAt(0).toUpperCase());
                
                let casing: ActionCase = 'lower';
                if (firstChar === firstChar.toUpperCase() && firstChar !== firstChar.toLowerCase()) {
                    casing = isPascal ? 'pascal' : 'first';
                }

                const fullMatch = match[0];
                let punct: ActionPunctuation = 'none';
                if (fullMatch.endsWith('.')) punct = '.';
                else if (fullMatch.endsWith('-')) punct = '-';

                engine.record(label, prevUserWrap, { wrap, casing, punctuation: punct });
                break; 
            }
        }
    }
}