// src/frontend_src/services/NotSafeForWorkEngine.ts

import { useSyncExternalStore } from 'react';
import { notSafeForWorkActions, type notSafeForWorkAction } from '../dictionaries/characterPresets';
import { sanitizeThinkingSyntax, sanitizeToolSyntax } from '../utilities/promptLogic';
import { getDecisionModelEngine } from './DecisionModelEngine';

const NSFW_STORAGE_KEY = 'lorereactor_nsfw_enabled';
const SHORTCUT_SEQUENCE = ['KeyN', 'KeyS', 'KeyF', 'KeyW'] as const;
const SHORTCUT_STEP_TIMEOUT_MS = 2500;
const DECISION_MODEL_TIMEOUT_MS = 4000;

const MODIFIER_CODES = new Set([
    'AltLeft', 'AltRight',
    'ShiftLeft', 'ShiftRight',
    'ControlLeft', 'ControlRight',
    'MetaLeft', 'MetaRight',
]);

const SEXUAL_ACTION_SET: ReadonlySet<string> = new Set(notSafeForWorkActions);

const DECISION_CHOICE_CRITERIA: Record<notSafeForWorkAction | 'none', string> = {
    none: 'No explicit sexual act from the list is actively taking place right now, or the sexual act has just stopped/finished',
    'vaginal sex': 'Active vaginal sex or penile-vaginal penetration/thrusting',
    'oral sex': 'Active oral sex (fellatio, blowjob, cunnilingus, licking/sucking genitals)',
    'anal sex': 'Active anal sex or anal penetration',
    'hand jobs': 'Active handjob (manually stroking, pumping, or jerking a penis/shaft with hand)',
    'fingering': 'Active fingering (inserting or curling fingers inside vagina or anus)',
    'humping': 'Active humping or dry humping (pelvic thrusting/rutting against someone without explicit penetration)',
    'grinding': 'Active grinding or scissoring (rubbing hips, pelvis, thighs, or groin rhythmically against someone)',
};

const CESSATION_REGEX = /\b(?:stops?|stopped|pull(?:s|ed|ing)?\s+(?:out|away|back|off)|slips?\s+out|withdraws?|withdrew|climbs?\s+off|rolls?\s+off|collapses?\s+(?:beside|next\s+to|onto)|afterglow|done\s+with|finishes?\s+and\s+pulls)\b/i;

const NEGATION_PREFIX_REGEX = /\b(?:not|never|no|without|don't|doesn't|didn't|won't|wouldn't|can't|couldn't|refuses?\s+to|instead\s+of|stop(?:s|ped)?)\s+(?:\w+\s+){0,2}$/i;

interface ActionPatternRule {
    action: notSafeForWorkAction;
    patterns: RegExp[];
}

const ACTION_REGEX_RULES: readonly ActionPatternRule[] = [
    {
        action: 'oral sex',
        patterns: [
            /\b(?:oral\s+sex|blow\s*jobs?|fellatio|cunnilingus|deep\s*throat(?:s|ed|ing)?|face\s*fuck(?:s|ed|ing)?)\b/gi,
            /\b(?:suck(?:s|ed|ing)?|lick(?:s|ed|ing)?|bob(?:s|bed|bing)?\s+(?:her|his|their)\s+head\s+on|wrap(?:s|ped|ping)?\s+(?:her|his|their)\s+lips\s+around)\s+(?:(?:\w+\s+){0,3})(?:cock|dick|shaft|penis|tip|glans|clit|clitoris|pussy|folds|slit|cunt)\b/gi,
            /\b(?:eat(?:s|ing)?|ate)\s+(?:her|him|them|you)\s+out\b/gi,
        ],
    },
    {
        action: 'anal sex',
        patterns: [
            /\b(?:anal\s+sex|anal\s+penetration|ass\s*fuck(?:s|ed|ing)?|sodomy)\b/gi,
            /\b(?:thrust(?:s|ing)?|push(?:es|ing)?|sink(?:s|ing)?|slide(?:s|ing)?|slid|pound(?:s|ing)?|ram(?:s|ming)?|fuck(?:s|ing)?|bur(?:y|ies|ying))\s+(?:(?:\w+\s+){0,5})(?:into|inside)\s+(?:her|his|their|your|my)\s+(?:tight\s+)?(?:ass|asshole|anus|rear|backdoor|butt)\b/gi,
        ],
    },
    {
        action: 'vaginal sex',
        patterns: [
            /\b(?:vaginal\s+sex|vaginal\s+penetration|creampie(?:s|d|ing)?|mating\s+press)\b/gi,
            /\b(?:thrust(?:s|ing)?|pound(?:s|ing)?|slam(?:s|ming)?|ram(?:s|ming)?|sink(?:s|ing)?|slide(?:s|ing)?|slid|push(?:es|ing)?|hilts?|hilting|sheath(?:es|ed|ing)|bur(?:y|ies|ying))\s+(?:(?:\w+\s+){0,5})(?:into|inside)\s+(?:her|their|your|my)\s+(?:wet\s+|tight\s+|warm\s+|slick\s+)?(?:pussy|vagina|cunt|folds|slit|core|walls|womb|heat)\b/gi,
            /\b(?:ride(?:s|ing)?|bounc(?:es|ing)?\s+on)\s+(?:(?:\w+\s+){0,3})(?:cock|dick|shaft|length|member)\b/gi,
        ],
    },
    {
        action: 'fingering',
        patterns: [
            /\b(?:fingering|finger\s*fuck(?:s|ed|ing)?)\b/gi,
            /\b(?:curl(?:s|ing)?|crook(?:s|ing)?|pump(?:s|ing)?|scissor(?:s|ing)?|slide(?:s|ing)?|slid|push(?:es|ing)?|slip(?:s|ping)?|thrust(?:s|ing)?|work(?:s|ing)?)\s+(?:(?:\w+\s+){0,3})fingers?\s+(?:deep\s+)?(?:into|inside|in\s+and\s+out\s+of)\b/gi,
            /\bfingers?\s+(?:her|his|their|your)\s+(?:wet\s+|tight\s+|slick\s+)?(?:pussy|vagina|cunt|slit|ass|asshole|entrance|folds)\b/gi,
        ],
    },
    {
        action: 'hand jobs',
        patterns: [
            /\b(?:hand\s*jobs?|jerk(?:s|ed|ing)?\s+(?:him|you|her|them|off)|jack(?:s|ed|ing)?\s+(?:him|you|off))\b/gi,
            /\b(?:stroke(?:s|d|ing)?|pump(?:s|ed|ing)?|work(?:s|ed|ing)?|rub(?:s|bed|bing)?|twist(?:s|ed|ing)?)\s+(?:her|his|their|your|my)?\s*(?:hand|fingers|fist|palm|grip)\s+(?:up\s+and\s+down|along|over|around)\s+(?:(?:\w+\s+){0,3})(?:cock|dick|shaft|length|erection|member|penis)\b/gi,
            /\b(?:wrap(?:s|ped|ping)?\s+(?:her|his|their|your)\s+(?:hand|fingers)\s+around)\s+(?:(?:\w+\s+){0,3})(?:cock|dick|shaft|length|erection|member)\s+and\s+(?:stroke|pump|jerk)/gi,
        ],
    },
    {
        action: 'grinding',
        patterns: [
            /\b(?:grinding|tribadism|scissoring)\b/gi,
            /\b(?:grind(?:s|ing)?|roll(?:s|ing)?\s+(?:her|his|their)\s+hips)\s+(?:down\s+|hard\s+|slowly\s+|rhythmically\s+)?(?:against|onto|on|into|over)\b/gi,
        ],
    },
    {
        action: 'humping',
        patterns: [
            /\b(?:dry\s*hump(?:s|ed|ing)?|humping)\b/gi,
            /\b(?:hump(?:s|ing)?|rut(?:s|ting)?)\s+(?:against|onto|into|on)\b/gi,
        ],
    },
];

function cleanActionCandidateText(rawText: string): string {
    if (!rawText) return '';
    return sanitizeToolSyntax(sanitizeThinkingSyntax(rawText), undefined, true).trim();
}

class NotSafeForWorkEngine {
    private isEnabled = false;
    private listeners = new Set<() => void>();
    private sequenceIndex = 0;
    private lastStepAt = 0;

    constructor() {
        this.isEnabled = this.readInitialState();
    }

    private readInitialState(): boolean {
        if (typeof window === 'undefined') return false;
        try {
            return window.localStorage.getItem(NSFW_STORAGE_KEY) === 'true';
        } catch {
            return false;
        }
    }

    private persistState(): void {
        if (typeof window === 'undefined') return;
        try {
            window.localStorage.setItem(NSFW_STORAGE_KEY, String(this.isEnabled));
        } catch {
            // Ignore storage quota / privacy mode errors
        }
    }

    private emitChange(): void {
        for (const listener of this.listeners) {
            listener();
        }
    }

    public getIsEnabled(): boolean {
        return this.isEnabled;
    }

    public setIsEnabled(enabled: boolean): void {
        if (this.isEnabled === enabled) return;
        this.isEnabled = enabled;
        this.persistState();
        this.emitChange();
    }

    public toggle(): boolean {
        const next = !this.isEnabled;
        this.setIsEnabled(next);
        return next;
    }

    public subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };

    public isSexualActionKey(key?: string | null): key is notSafeForWorkAction {
        return Boolean(key && SEXUAL_ACTION_SET.has(key));
    }

    public attachKeyboardShortcut(onToggle?: (enabled: boolean) => void): () => void {
        if (typeof window === 'undefined') return () => {};

        const resetSequence = () => {
            this.sequenceIndex = 0;
            this.lastStepAt = 0;
        };

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.repeat) return;
            if (MODIFIER_CODES.has(e.code)) return;

            if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) {
                resetSequence();
                return;
            }

            const now = Date.now();
            if (this.sequenceIndex > 0 && now - this.lastStepAt > SHORTCUT_STEP_TIMEOUT_MS) {
                resetSequence();
            }

            const expectedCode = SHORTCUT_SEQUENCE[this.sequenceIndex];
            if (e.code === expectedCode) {
                e.preventDefault();
                this.sequenceIndex++;
                this.lastStepAt = now;

                if (this.sequenceIndex >= SHORTCUT_SEQUENCE.length) {
                    resetSequence();
                    const nextEnabled = this.toggle();
                    onToggle?.(nextEnabled);
                }
                return;
            }

            if (e.code === SHORTCUT_SEQUENCE[0]) {
                e.preventDefault();
                this.sequenceIndex = 1;
                this.lastStepAt = now;
                return;
            }

            resetSequence();
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => {
            resetSequence();
            window.removeEventListener('keydown', handleKeyDown);
        };
    }

    public analyzeRegexFallback(rawText: string): notSafeForWorkAction | null {
        if (!this.isEnabled) return null;

        const clean = cleanActionCandidateText(rawText);
        if (!clean) return null;

        const tailWindow = clean.length > 600 ? clean.slice(-600) : clean;
        const lastSentence = tailWindow.split(/(?<=[.!?])\s+/).at(-1) ?? tailWindow;

        let latestMatchAction: notSafeForWorkAction | null = null;
        let latestMatchIndex = -1;

        for (const rule of ACTION_REGEX_RULES) {
            for (const pattern of rule.patterns) {
                pattern.lastIndex = 0;
                let match: RegExpExecArray | null;
                while ((match = pattern.exec(tailWindow)) !== null) {
                    const matchIdx = match.index;
                    const prefixSlice = tailWindow.slice(Math.max(0, matchIdx - 40), matchIdx);
                    if (NEGATION_PREFIX_REGEX.test(prefixSlice)) {
                        continue;
                    }

                    if (matchIdx >= latestMatchIndex) {
                        latestMatchIndex = matchIdx;
                        latestMatchAction = rule.action;
                    }
                }
            }
        }

        if (!latestMatchAction) return null;

        const afterMatchSlice = tailWindow.slice(latestMatchIndex);
        if (CESSATION_REGEX.test(lastSentence) && CESSATION_REGEX.test(afterMatchSlice)) {
            const cessationIdx = afterMatchSlice.search(CESSATION_REGEX);
            if (cessationIdx > 0) {
                return null;
            }
        }

        return latestMatchAction;
    }

    public async analyze(
        rawText: string,
        recentContextText?: string,
        signal?: AbortSignal,
    ): Promise<notSafeForWorkAction | null> {
        if (!this.isEnabled || signal?.aborted) return null;

        const cleanCurrent = cleanActionCandidateText(rawText);
        if (!cleanCurrent) return null;

        const dmEngine = getDecisionModelEngine();
        if (dmEngine.isReady()) {
            const cleanContext = recentContextText ? cleanActionCandidateText(recentContextText) : '';
            const stateText = [
                cleanContext ? `Recent Co-Located Context:\n${cleanContext}` : '',
                `Latest Message:\n${cleanCurrent}`,
            ].filter(Boolean).join('\n\n');

            const instructions =
                'Determine whether one of the listed physical sexual actions is ACTIVELY happening right now in the Latest Message (taking Recent Co-Located Context into account if the Latest Message is an ongoing physical/vocal reaction to an active act). If no sexual act from the list is currently taking place, if characters are only talking about it without doing it, or if the act has stopped/ended, select "none".';

            const timeoutCtrl = new AbortController();
            const onAbort = () => timeoutCtrl.abort();
            signal?.addEventListener('abort', onAbort, { once: true });
            const timeoutId = setTimeout(() => timeoutCtrl.abort(), DECISION_MODEL_TIMEOUT_MS);

            try {
                const ans = await dmEngine.askChoice(
                    stateText,
                    instructions,
                    DECISION_CHOICE_CRITERIA,
                    {
                        signal: timeoutCtrl.signal,
                        metadata: {
                            numberOfMessages: cleanContext ? 2 : 1,
                            numberOfImages: 0,
                        },
                    },
                );

                if (signal?.aborted) return null;

                if (ans?.choice) {
                    if (ans.choice === 'none') return null;
                    if (this.isSexualActionKey(ans.choice)) {
                        return ans.choice;
                    }
                }
            } catch {
                // Fall back to regex/keyword rules on timeout, abort, or inference failure
            } finally {
                clearTimeout(timeoutId);
                signal?.removeEventListener('abort', onAbort);
            }
        }

        if (signal?.aborted) return null;
        return this.analyzeRegexFallback(cleanCurrent);
    }
}

export const notSafeForWorkEngine = new NotSafeForWorkEngine();

export function useNotSafeForWorkEnabled(): boolean {
    return useSyncExternalStore(
        notSafeForWorkEngine.subscribe,
        () => notSafeForWorkEngine.getIsEnabled(),
        () => false,
    );
}