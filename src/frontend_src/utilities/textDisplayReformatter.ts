// src/frontend_src/utilities/textDisplayReformatter.ts

import type { textType, TextMessage } from '../types';
import {
    getFormatPreferenceEngine,
    type BoundaryWrapMode,
    type SegmentFormatPrediction,
} from '../services/FormatPreferenceEngine';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { getGlobalMessageHistory } from './timelineLogic';
import { DIALOGUE_STEMS, getStemmedContentWords } from './stemmerHelper';
import {
    toolCallStartString,
    toolCallEndString,
    toolResultStartString,
    toolResultEndString,
    outputFileStartString,
    outputFileEndString,
    differenceCommandStartString,
    differenceCommandEndString,
    differenceInputStartString,
    differenceInputEndString,
    hideStartString,
    hideEndString,
    silentStartString,
    silentEndString,
    invisibleStartString,
    invisibleEndString,
    imperceptibleStartString,
    imperceptibleEndString,
    draftStartString,
    draftEndString,
    interruptStartString,
    interruptEndString,
} from '../dictionaries/stringList';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';

export interface DetectedSegment {
    start: number;
    end: number;
    category: textType;
    innerText: string;
    rawMatch: string;
}

export interface CategoryConversion {
    detected: textType;
    label: string;
    target: textType;
    count: number;
}

export interface PerSentenceReformatResult {
    reformattedText: string;
    segments: DetectedSegment[];
    predictions: SegmentFormatPrediction[];
    usedDecisionModel: boolean;
}

export const CATEGORY_LABELS: Record<textType, string> = {
    normal: 'Normal',
    quote: 'Quotation Marks',
    bold: 'Bold',
    italic: 'Italic',
    underline: 'Underline',
    parenthesis: 'Parentheses',
    bracket: 'Square Brackets',
    brace: 'Curly Braces',
    strikethrough: 'Strikethrough',
    code_difference: 'Code Difference',
    code: 'Code',
    code_block: 'Code Block',
    block_quote: 'Block Quote',
    header: 'Header',
    hide: 'Hide',
    invisible: 'Invisible',
    silent: 'Silent',
    imperceptible: 'Imperceptible',
    draft: 'Draft',
    interrupt: 'Interrupted',
    think_block: 'Thinking',
};

export const TARGET_OPTIONS: { value: textType; label: string }[] = [
    { value: 'normal', label: 'Normal' },
    { value: 'quote', label: 'Quotation Marks' },
    { value: 'bold', label: 'Bold' },
    { value: 'italic', label: 'Italic' },
    { value: 'underline', label: 'Underline' },
    { value: 'parenthesis', label: 'Parentheses' },
    { value: 'bracket', label: 'Square Brackets' },
    { value: 'brace', label: 'Curly Braces' },
    { value: 'strikethrough', label: 'Strikethrough' },
    { value: 'code_difference', label: 'Code Difference' },
    { value: 'code', label: 'Code' },
    { value: 'code_block', label: 'Code Block' },
    { value: 'block_quote', label: 'Block Quote' },
    { value: 'header', label: 'Header' },
    { value: 'hide', label: 'Hide' },
    { value: 'invisible', label: 'Invisible' },
    { value: 'silent', label: 'Silent' },
    { value: 'imperceptible', label: 'Imperceptible' },
    { value: 'draft', label: 'Draft' },
    { value: 'interrupt', label: 'Interrupted' },
    { value: 'think_block', label: 'Thinking' },
];

export const DEFAULT_CONVERSIONS: Record<textType, textType> = {
    normal: 'normal',
    quote: 'quote',
    bold: 'bold',
    italic: 'italic',
    underline: 'underline',
    parenthesis: 'parenthesis',
    bracket: 'bracket',
    brace: 'brace',
    strikethrough: 'strikethrough',
    code_difference: 'code_difference',
    code: 'code',
    code_block: 'code_block',
    block_quote: 'block_quote',
    header: 'header',
    hide: 'hide',
    invisible: 'invisible',
    silent: 'silent',
    imperceptible: 'imperceptible',
    draft: 'draft',
    interrupt: 'interrupt',
    think_block: 'think_block',
};

interface RawMatch {
    start: number;
    end: number;
    category: textType;
    innerText: string;
    rawMatch: string;
}

const escapeForRegex = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const diffCmdStartEsc = escapeForRegex(differenceCommandStartString);
const diffCmdEndEsc = escapeForRegex(differenceCommandEndString);
const diffInpStartEsc = escapeForRegex(differenceInputStartString);
const diffInpEndEsc = escapeForRegex(differenceInputEndString);
const hideStartEsc = escapeForRegex(hideStartString);
const hideEndEsc = escapeForRegex(hideEndString);
const invisibleStartEsc = escapeForRegex(invisibleStartString);
const invisibleEndEsc = escapeForRegex(invisibleEndString);
const silentStartEsc = escapeForRegex(silentStartString);
const silentEndEsc = escapeForRegex(silentEndString);
const imperceptibleStartEsc = escapeForRegex(imperceptibleStartString);
const imperceptibleEndEsc = escapeForRegex(imperceptibleEndString);

const draftStartEsc = escapeForRegex(draftStartString);
const draftEndEsc = escapeForRegex(draftEndString);
const interruptStartEsc = escapeForRegex(interruptStartString);
const interruptEndEsc = escapeForRegex(interruptEndString);

const NO_PARAGRAPH_BREAK = '(?:[^\r\n]|(?<!\r?\n)\r?\n(?!\r?\n))+?';

// Case-insensitive honorifics, titles, and common abbreviations
const HONORIFIC_OR_ABBR_REGEX = /\b(?:mr|mrs|ms|mx|miss|dr|prof|sr|jr|st|mt|capt|lt|col|gen|maj|sgt|cpl|pvt|cmdr|adm|rev|fr|hon|pres|gov|sen|rep|amb|sec|supt|insp|det|esq|vs|etc|e\.g|i\.e|cf|al|no|vol|ch|pt|fig|inc|ltd|co|corp|st|ave|blvd|rd|sama|san|kun|chan|sensei|senpai|ssi|nim)\b$/i;

const FIRST_SECOND_PRONOUN_REGEX = /\b(i|me|my|mine|myself|we|us|our|ours|you|your|yours|yourself|i'm|i've|i'll|i'd|you're|you've|you'll|you'd)\b/i;
const THIRD_PRONOUN_REGEX = /\b(he|him|his|himself|she|her|hers|herself|they|them|their|theirs|themselves|he's|she's|they're)\b/i;

// Ordered strictly by textType in types.ts:
// quote -> bold -> italic -> underline -> parenthesis -> bracket -> brace -> strikethrough ->
// code_difference -> code -> code_block -> block_quote -> header -> hide -> invisible -> silent -> imperceptible -> draft -> interrupt -> think_block
// Note: detectFormatSegments collects all matches across all PATTERNS and sorts by (a.start - b.start || bLen - aLen),
// so ordering PATTERNS by textType does not alter greedy/earliest-match precedence.
const PATTERNS: { regex: RegExp; category: textType; innerGroup: number }[] = [
    // 1. quote ("..." and “...”)
    { regex: new RegExp(`"(?!\\s)(${NO_PARAGRAPH_BREAK})(?<!\\s)"`, 'g'), category: 'quote', innerGroup: 1 },
    { regex: new RegExp(`\\u201C(${NO_PARAGRAPH_BREAK})\\u201D`, 'g'), category: 'quote', innerGroup: 1 },
    // 2. bold (*** and **)
    { regex: new RegExp(`(?<!\\*)\\*\\*\\*(?!\\s|\\*)(${NO_PARAGRAPH_BREAK})(?<!\\s|\\*)\\*\\*\\*(?!\\*)`, 'g'), category: 'bold', innerGroup: 1 },
    { regex: new RegExp(`(?<!\\*)\\*\\*(?!\\s|\\*)(${NO_PARAGRAPH_BREAK})(?<!\\s|\\*)\\*\\*(?!\\*)`, 'g'), category: 'bold', innerGroup: 1 },
    // 3. italic (*)
    { regex: new RegExp(`(?<!\\*)\\*(?!\\s|\\*)(${NO_PARAGRAPH_BREAK})(?<!\\s|\\*)\\*(?!\\*)`, 'g'), category: 'italic', innerGroup: 1 },
    // 4. underline (_)
    { regex: new RegExp(`(?<!\\w)_(?!\\s|_)(${NO_PARAGRAPH_BREAK})(?<!\\s|_)_(?!\\w)`, 'g'), category: 'underline', innerGroup: 1 },
    // 5. parenthesis (())
    { regex: new RegExp(`\\((?!\\s)(${NO_PARAGRAPH_BREAK})(?<!\\s)\\)`, 'g'), category: 'parenthesis', innerGroup: 1 },
    // 6. bracket ([])
    { regex: new RegExp(`\\[(?!\\s)(${NO_PARAGRAPH_BREAK})(?<!\\s)\\]`, 'g'), category: 'bracket', innerGroup: 1 },
    // 7. brace ({})
    { regex: new RegExp(`\\{(?!\\s)(${NO_PARAGRAPH_BREAK})(?<!\\s)\\}`, 'g'), category: 'brace', innerGroup: 1 },
    // 8. strikethrough (~~)
    { regex: new RegExp(`~~(?!\\s)(${NO_PARAGRAPH_BREAK})(?<!\\s)~~`, 'g'), category: 'strikethrough', innerGroup: 1 },
    // 9. code_difference (⟮command⟯⦃input⦄ or standalone ⦃input⦄)
    {
        regex: new RegExp(`(?:${diffCmdStartEsc}[^${diffCmdEndEsc}\\r\\n]+${diffCmdEndEsc}\\s*)?${diffInpStartEsc}([\\s\\S]*?)(?:${diffInpEndEsc}|$)`, 'g'),
        category: 'code_difference',
        innerGroup: 1,
    },
    // 10. code (`...`)
    { regex: /(?<!`)`([^`]+)`(?!`)/g, category: 'code', innerGroup: 1 },
    // 11. code_block (```...```)
    { regex: /```(?:[a-zA-Z0-9_+-]+\r?\n)?([\s\S]*?)```/g, category: 'code_block', innerGroup: 1 },
    // 12. block_quote (> / >>)
    {
        regex: /^[ \t]*>(?:[ \t]*>)*(?:[ \t][^\r\n]*|(?=\r?\n|$))(?:\r?\n[ \t]*>(?:[ \t]*>)*(?:[ \t][^\r\n]*|(?=\r?\n|$)))*/gm,
        category: 'block_quote',
        innerGroup: 0,
    },
    // 13. header (# through ######)
    {
        regex: /^[ \t]*#{1,6}[ \t]+([^\r\n\t ][^\r\n]*)/gm,
        category: 'header',
        innerGroup: 1,
    },
    // 14. hide (⦅ ... ⦆)
    {
        regex: new RegExp(`${hideStartEsc}([\\s\\S]*?)(?:${hideEndEsc}|$)`, 'g'),
        category: 'hide',
        innerGroup: 1,
    },
    // 15. invisible (⦉ ... ⦊)
    {
        regex: new RegExp(`${invisibleStartEsc}([\\s\\S]*?)(?:${invisibleEndEsc}|$)`, 'g'),
        category: 'invisible',
        innerGroup: 1,
    },
    // 16. silent (⦇ ... ⦈)
    { regex: new RegExp(`${silentStartEsc}(?!\\s)(${NO_PARAGRAPH_BREAK})(?<!\\s)${silentEndEsc}`, 'g'), category: 'silent', innerGroup: 1 },
    // 17. imperceptible (⦋ ... ⦌)
    {
        regex: new RegExp(`${imperceptibleStartEsc}([\\s\\S]*?)(?:${imperceptibleEndEsc}|$)`, 'g'),
        category: 'imperceptible',
        innerGroup: 1,
    },
    // 18. draft (⦍ ... ⦐)
    {
        regex: new RegExp(`${draftStartEsc}([\\s\\S]*?)(?:${draftEndEsc}|$)`, 'g'),
        category: 'draft',
        innerGroup: 1,
    },
    // 19. interrupt (⦑ ... ⦒)
    {
        regex: new RegExp(`${interruptStartEsc}([\\s\\S]*?)(?:${interruptEndEsc}|$)`, 'g'),
        category: 'interrupt',
        innerGroup: 1,
    },
    // 20. think_block (DeepSeek <think>, Mistral [THINK], Gemma 4 <|channel>thought)
    {
        regex: /(?:<think>|\[THINK\]|<\|channel>thought)([\s\S]*?)(?:<\/think>|\[\/THINK\]|<channel\|>|$)/gi,
        category: 'think_block',
        innerGroup: 1,
    },
];

function findToolRanges(text: string): Array<{ start: number; end: number }> {
    const callStartEsc = escapeForRegex(toolCallStartString);
    const callEndEsc = escapeForRegex(toolCallEndString);
    const resStartEsc = escapeForRegex(toolResultStartString);
    const resEndEsc = escapeForRegex(toolResultEndString);
    const fileStartEsc = escapeForRegex(outputFileStartString);
    const fileEndEsc = escapeForRegex(outputFileEndString);

    const toolRegex = new RegExp(
        `(${callStartEsc}[\\s\\S]*?${callEndEsc}|${resStartEsc}[\\s\\S]*?${resEndEsc}|${fileStartEsc}[^${fileEndEsc}\\r\\n]+${fileEndEsc})`,
        'g'
    );

    const ranges: Array<{ start: number; end: number }> = [];
    let match: RegExpExecArray | null = toolRegex.exec(text);
    while (match !== null) {
        ranges.push({ start: match.index, end: match.index + match[0].length });
        match = toolRegex.exec(text);
    }

    return ranges;
}

export function detectFormatSegments(text: string): DetectedSegment[] {
    const toolRanges = findToolRanges(text);
    const allMatches: RawMatch[] = [];

    for (const { regex, category, innerGroup } of PATTERNS) {
        regex.lastIndex = 0;
        let match: RegExpExecArray | null = regex.exec(text);

        while (match !== null) {
            if (match[0].length === 0) {
                regex.lastIndex++;
                match = regex.exec(text);
                continue;
            }

            const matchStart = match.index;
            const matchEnd = match.index + match[0].length;

            let overlapsWithTool = false;
            for (const range of toolRanges) {
                if (matchStart < range.end && matchEnd > range.start) {
                    overlapsWithTool = true;
                    break;
                }
            }

            if (!overlapsWithTool) {
                let innerText = match[innerGroup] || '';
                if (category === 'block_quote') {
                    innerText = match[0]
                        .split(/\r?\n/)
                        .map(line => line.replace(/^[ \t]*>[ \t]?/, ''))
                        .join('\n');
                } else if (category === 'header') {
                    innerText = innerText.replace(/[ \t]+#+[ \t]*$/, '').replace(/[ \t]+$/, '');
                }

                allMatches.push({
                    start: match.index,
                    end: match.index + match[0].length,
                    category,
                    innerText,
                    rawMatch: match[0],
                });
            }

            match = regex.exec(text);
        }
    }

    allMatches.sort((a, b) => {
        if (a.start !== b.start) return a.start - b.start;
        return (b.end - b.start) - (a.end - a.start);
    });

    const accepted: RawMatch[] = [];
    let cursor = 0;

    // A match starting before a draft or interrupt block must not end inside it (e.g. an unclosed "**" at the cut).
    const blocks = allMatches.filter(m => m.category === 'draft' || m.category === 'interrupt');
    const candidates = allMatches.filter(
        m => !blocks.some(b => m.start < b.start && m.end > b.start && m.end < b.end),
    );

    for (const match of candidates) {
        if (match.start < cursor) continue;
        accepted.push(match);
        cursor = match.end;
    }

    const segments: DetectedSegment[] = [];
    let pos = 0;

    for (const match of accepted) {
        if (match.start > pos) {
            let gapPos = pos;

            while (gapPos < match.start) {
                let toolRange: { start: number; end: number } | null = null;
                for (const range of toolRanges) {
                    if (gapPos >= range.start && gapPos < range.end) {
                        toolRange = range;
                        break;
                    }
                }

                if (toolRange) {
                    gapPos = toolRange.end;
                } else {
                    let segmentEnd = match.start;
                    for (const range of toolRanges) {
                        if (range.start > gapPos && range.start < segmentEnd) {
                            segmentEnd = range.start;
                        }
                    }

                    const plainGap = text.slice(gapPos, segmentEnd);
                    if (plainGap.length > 0) {
                        segments.push({
                            start: gapPos,
                            end: segmentEnd,
                            category: 'normal',
                            innerText: plainGap,
                            rawMatch: plainGap,
                        });
                    }

                    gapPos = segmentEnd;
                }
            }
        }

        segments.push({
            start: match.start,
            end: match.end,
            category: match.category,
            innerText: match.innerText,
            rawMatch: match.rawMatch,
        });

        pos = match.end;
    }

    if (pos < text.length) {
        let gapPos = pos;

        while (gapPos < text.length) {
            let toolRange: { start: number; end: number } | null = null;
            for (const range of toolRanges) {
                if (gapPos >= range.start && gapPos < range.end) {
                    toolRange = range;
                    break;
                }
            }

            if (toolRange) {
                gapPos = toolRange.end;
            } else {
                let segmentEnd = text.length;
                for (const range of toolRanges) {
                    if (range.start > gapPos && range.start < segmentEnd) {
                        segmentEnd = range.start;
                    }
                }

                const trailing = text.slice(gapPos, segmentEnd);
                if (trailing.length > 0) {
                    segments.push({
                        start: gapPos,
                        end: segmentEnd,
                        category: 'normal',
                        innerText: trailing,
                        rawMatch: trailing,
                    });
                }

                gapPos = segmentEnd;
            }
        }
    }

    return segments;
}

/**
 * Shared helper: Filters out empty, `code_difference`, `code_block`, `hide`, `invisible`, `imperceptible`, `draft`, `interrupt`, and `think_block` segments.
 */
export function filterMeaningfulFormatSegments(segments: DetectedSegment[]): DetectedSegment[] {
    return segments.filter(
        s =>
            s.innerText.trim().length > 0 &&
            s.category !== 'code_difference' &&
            s.category !== 'code_block' &&
            s.category !== 'hide' &&
            s.category !== 'invisible' &&
            s.category !== 'imperceptible' &&
            s.category !== 'draft' &&
            s.category !== 'interrupt' &&
            s.category !== 'think_block'
    );
}

/**
 * Shared helper: Returns the total number of meaningful detected format segments ONLY if there is
 * more than 1 unique format category (`categories.size > 1`). Otherwise returns 0.
 */
export function countMultiCategoryFormatSegments(segments: DetectedSegment[]): number {
    const meaningful = filterMeaningfulFormatSegments(segments);
    const categories = new Set(meaningful.map(s => s.category));
    return categories.size > 1 ? meaningful.length : 0;
}

/**
 * Shared helper: Detects format segments in `text` and returns the multi-category count.
 */
export function getMultiCategoryFormatCount(text: string): number {
    const trimmed = text.trim();
    if (!trimmed) return 0;
    return countMultiCategoryFormatSegments(detectFormatSegments(trimmed));
}

export function hasMultipleDetectedFormats(text: string): boolean {
    return getMultiCategoryFormatCount(text) > 0;
}

/**
 * Finds the message from the same speaker (or in the active session if speaker is not matched)
 * that has the HIGHEST total format segment count (with > 1 unique format categories),
 * returning its text and pre-computed segments if it beats or ties `currentText`.
 */
function findBestFormattedReferenceForText(
    currentText: string,
    currentBaseSegments: DetectedSegment[],
    characterId?: string,
): {
    referenceText: string;
    referenceBaseSegments: DetectedSegment[];
    referenceSentenceSegments: DetectedSegment[];
} | null {
    const interactionData = useRuntimeStore.getState().interactionData;
    if (!interactionData) return null;

    const history = getGlobalMessageHistory(interactionData, characterExternalTextMessageTypes) as TextMessage[];
    if (history.length === 0) return null;

    const trimmedCurrent = currentText.trim();
    let targetCharId = characterId;
    if (!targetCharId) {
        const matchingMsg = history.find(m => (m.text || '').trim() === trimmedCurrent);
        if (matchingMsg?.character?.id) {
            targetCharId = matchingMsg.character.id;
        }
    }

    const currentCount = countMultiCategoryFormatSegments(currentBaseSegments);
    let bestCount = currentCount;
    let bestText = '';
    let bestBase: DetectedSegment[] = [];

    for (let i = 0; i < history.length; i++) {
        const msg = history[i];
        if (targetCharId && msg.character?.id !== targetCharId) continue;

        const msgText = (msg.text || '').trim();
        if (!msgText || msgText === trimmedCurrent) continue;

        const base = detectFormatSegments(msgText);
        const count = countMultiCategoryFormatSegments(base);

        if (count > 0 && count >= bestCount) {
            bestCount = count;
            bestText = msgText;
            bestBase = base;
        }
    }

    if (!bestText || bestBase.length === 0) return null;

    return {
        referenceText: bestText,
        referenceBaseSegments: bestBase,
        referenceSentenceSegments: splitSegmentsPerSentence(bestText, bestBase),
    };
}

function isDialogueOrClauseStopComma(str: string, clauseStart: number, commaIndex: number): boolean {
    const beforeClause = str.slice(clauseStart, commaIndex).trim();
    const afterClause = str.slice(commaIndex + 1).trim();

    if (!beforeClause || !afterClause) return false;

    const beforeWords = beforeClause.split(/\s+/).filter(Boolean);
    const afterWords = afterClause.split(/\s+/).filter(Boolean);

    if (beforeWords.length < 3 || afterWords.length < 3) return false;

    const nextRest = afterClause.match(/^[^.!?…\r\n]+/)?.[0] ?? afterClause;
    const beforeStems = getStemmedContentWords(beforeClause);
    const afterStems = getStemmedContentWords(nextRest.slice(0, 80));

    const hasDialogueStemBefore = beforeStems.some(w => DIALOGUE_STEMS.has(w));
    const hasDialogueStemAfter = afterStems.some(w => DIALOGUE_STEMS.has(w));

    const beforeHas12 = FIRST_SECOND_PRONOUN_REGEX.test(beforeClause);
    const beforeHas3 = THIRD_PRONOUN_REGEX.test(beforeClause);
    const afterHas12 = FIRST_SECOND_PRONOUN_REGEX.test(nextRest);
    const afterHas3 = THIRD_PRONOUN_REGEX.test(nextRest);

    const hasPerspectiveShift =
        (beforeHas12 && !beforeHas3 && afterHas3 && !afterHas12) ||
        (beforeHas3 && !beforeHas12 && afterHas12 && !afterHas3);

    if (hasPerspectiveShift) return true;
    if ((hasDialogueStemBefore || hasDialogueStemAfter) && (beforeHas12 !== afterHas12 || beforeHas3 !== afterHas3)) {
        return true;
    }

    return false;
}

export function splitStringIntoSentenceSlices(str: string): Array<{ text: string; index: number }> {
    const slices: Array<{ text: string; index: number }> = [];
    const len = str.length;
    let sliceStart = 0;
    let i = 0;

    while (i < len) {
        const ch = str[i];

        // 1. Line breaks (\r\n or \n) are always separate slices
        if (ch === '\r' || ch === '\n') {
            if (i > sliceStart) {
                slices.push({ text: str.slice(sliceStart, i), index: sliceStart });
            }
            const nlStart = i;
            while (i < len && (str[i] === '\r' || str[i] === '\n')) {
                i++;
            }
            slices.push({ text: str.slice(nlStart, i), index: nlStart });
            sliceStart = i;
            continue;
        }

        // 2. Ellipsis (... or …)
        if (ch === '…' || (ch === '.' && str[i + 1] === '.')) {
            let endEllipsis = i + 1;
            while (endEllipsis < len && (str[endEllipsis] === '.' || str[endEllipsis] === '…')) {
                endEllipsis++;
            }
            let lookahead = endEllipsis;
            while (lookahead < len && (str[lookahead] === ' ' || str[lookahead] === '\t')) {
                lookahead++;
            }
            const nextChar = str[lookahead];
            const isEndOfLine = lookahead >= len || nextChar === '\r' || nextChar === '\n';
            const restAfterEllipsis = str.slice(lookahead);
            const startsWithPronounI = /^I(?:\b|['’])/i.test(restAfterEllipsis) && restAfterEllipsis[0] === 'I';
            const beforeEllipsisText = str.slice(sliceStart, i);

            // Do not split on "I" after an ellipsis if the clause before the ellipsis is already 1st/2nd person speech
            const isSameSpeakerPauseBeforeI =
                startsWithPronounI &&
                (FIRST_SECOND_PRONOUN_REGEX.test(beforeEllipsisText) || beforeEllipsisText.trim().split(/\s+/).length <= 4);

            const isUppercaseStart =
                nextChar !== undefined &&
                /[A-ZÀ-ÖØ-Þ]/.test(nextChar) &&
                !isSameSpeakerPauseBeforeI;

            if (isEndOfLine || isUppercaseStart) {
                slices.push({ text: str.slice(sliceStart, endEllipsis), index: sliceStart });
                sliceStart = endEllipsis;
            }
            i = endEllipsis;
            continue;
        }

        // 3. Single Period (.)
        if (ch === '.') {
            const prevChar = i > 0 ? str[i - 1] : '';
            const nextChar = i + 1 < len ? str[i + 1] : '';

            if (/\d/.test(prevChar) && /\d/.test(nextChar)) {
                i++;
                continue;
            }

            const textUpToPeriod = str.slice(sliceStart, i).trimEnd();
            if (HONORIFIC_OR_ABBR_REGEX.test(textUpToPeriod)) {
                i++;
                continue;
            }

            if (/(?:^|\s)[A-Za-z]$/.test(textUpToPeriod) && nextChar === ' ') {
                i++;
                continue;
            }

            const endPunct = i + 1;
            slices.push({ text: str.slice(sliceStart, endPunct), index: sliceStart });
            sliceStart = endPunct;
            i = endPunct;
            continue;
        }

        // 4. Question mark (?) or Exclamation mark (!)
        if (ch === '?' || ch === '!') {
            let endPunct = i + 1;
            while (endPunct < len && (str[endPunct] === '?' || str[endPunct] === '!')) {
                endPunct++;
            }
            slices.push({ text: str.slice(sliceStart, endPunct), index: sliceStart });
            sliceStart = endPunct;
            i = endPunct;
            continue;
        }

        // 5. Em-dash (—) or double hyphen (--) when separating clauses
        if (ch === '—' || (ch === '-' && str[i + 1] === '-')) {
            let endDash = i + 1;
            while (endDash < len && (str[endDash] === '—' || str[endDash] === '-')) {
                endDash++;
            }
            const beforeWords = str.slice(sliceStart, i).trim().split(/\s+/).filter(Boolean);
            const afterWords = str.slice(endDash).trim().split(/\s+/).filter(Boolean);
            if (beforeWords.length >= 2 && afterWords.length >= 2) {
                slices.push({ text: str.slice(sliceStart, endDash), index: sliceStart });
                sliceStart = endDash;
            }
            i = endDash;
            continue;
        }

        // 6. Colon (:) or Semicolon (;) when not inside digits (e.g. 16:44)
        if (ch === ':' || ch === ';') {
            const prevChar = i > 0 ? str[i - 1] : '';
            const nextChar = i + 1 < len ? str[i + 1] : '';
            if (ch === ':' && /\d/.test(prevChar) && /\d/.test(nextChar)) {
                i++;
                continue;
            }
            const beforeWords = str.slice(sliceStart, i).trim().split(/\s+/).filter(Boolean);
            const afterWords = str.slice(i + 1).trim().split(/\s+/).filter(Boolean);
            if (beforeWords.length >= 2 && afterWords.length >= 2) {
                const endPunct = i + 1;
                slices.push({ text: str.slice(sliceStart, endPunct), index: sliceStart });
                sliceStart = endPunct;
                i = endPunct;
                continue;
            }
            i++;
            continue;
        }

        // 7. Dialogue-Stop Comma (,)
        if (ch === ',') {
            if (isDialogueOrClauseStopComma(str, sliceStart, i)) {
                const endComma = i + 1;
                slices.push({ text: str.slice(sliceStart, endComma), index: sliceStart });
                sliceStart = endComma;
                i = endComma;
                continue;
            }
            i++;
            continue;
        }

        i++;
    }

    if (sliceStart < len) {
        slices.push({ text: str.slice(sliceStart), index: sliceStart });
    }

    return slices;
}

export function splitSegmentsPerSentence(text: string, segments: DetectedSegment[]): DetectedSegment[] {
    const out: DetectedSegment[] = [];

    for (const seg of segments) {
        if (
            seg.category === 'code_difference' ||
            seg.category === 'code_block' ||
            seg.category === 'hide' ||
            seg.category === 'invisible' ||
            seg.category === 'imperceptible' ||
            seg.category === 'draft' ||
            seg.category === 'interrupt' ||
            seg.category === 'think_block' ||
            seg.innerText.trim().length === 0
        ) {
            out.push(seg);
            continue;
        }

        if (seg.category === 'normal') {
            const slices = splitStringIntoSentenceSlices(seg.rawMatch);
            if (slices.length <= 1) {
                out.push(seg);
                continue;
            }

            for (const s of slices) {
                if (s.text.length === 0) continue;
                const start = seg.start + s.index;
                const end = start + s.text.length;
                out.push({
                    start,
                    end,
                    category: 'normal',
                    innerText: s.text,
                    rawMatch: s.text,
                });
            }
            continue;
        }

        const innerOffsetInRaw = seg.rawMatch.indexOf(seg.innerText);
        const baseStart = innerOffsetInRaw !== -1 ? seg.start + innerOffsetInRaw : seg.start;

        const innerSentences = splitStringIntoSentenceSlices(seg.innerText);
        const meaningfulSentences = innerSentences.filter(s => s.text.trim().length > 0);

        if (meaningfulSentences.length <= 1) {
            out.push(seg);
            continue;
        }

        for (const s of innerSentences) {
            const start = baseStart + s.index;
            const end = start + s.text.length;
            const trimmed = s.text.trim();
            out.push({
                start,
                end,
                category: trimmed.length > 0 ? seg.category : 'normal',
                innerText: s.text,
                rawMatch: trimmed.length > 0 ? convertPlainSegmentPreservingSpacing(s.text, seg.category) : s.text,
            });
        }
    }

    return out.length > 0 ? out : detectFormatSegments(text);
}

export function wrapCoreText(core: string, target: textType): string {
    switch (target) {
        case 'quote': return `"${core}"`;
        case 'bold': return `**${core}**`;
        case 'italic': return `*${core}*`;
        case 'underline': return `_${core}_`;
        case 'parenthesis': return `(${core})`;
        case 'bracket': return `[${core}]`;
        case 'brace': return `{${core}}`;
        case 'strikethrough': return `~~${core}~~`;
        case 'code_difference': return `${differenceInputStartString}\n${core}\n${differenceInputEndString}`;
        case 'code': return `\`${core}\``;
        case 'code_block': return `\`\`\`\n${core}\n\`\`\``;
        case 'block_quote':
            return core
                .split(/\r?\n/)
                .map(line => (line.length > 0 ? `> ${line}` : '>'))
                .join('\n');
        case 'header':
            return core
                .split(/\r?\n/)
                .map(line => (line.trim().length > 0 ? `# ${line}` : line))
                .join('\n');
        case 'hide': return `${hideStartString}\n${core}\n${hideEndString}`;
        case 'invisible': return `${invisibleStartString}\n${core}\n${invisibleEndString}`;
        case 'silent': return `${silentStartString}${core}${silentEndString}`;
        case 'imperceptible': return `${imperceptibleStartString}\n${core}\n${imperceptibleEndString}`;
        case 'draft': return `${draftStartString}\n${core}\n${draftEndString}`;
        case 'interrupt': return `${interruptStartString}${core}${interruptEndString}`;
        case 'think_block': return `<think>\n${core}\n</think>`;
        default: return core;
    }
}

export function convertPlainSegmentPreservingSpacing(raw: string, target: textType): string {
    if (target === 'normal') return raw;

    const parts = raw.split(/(\r?\n)/);

    return parts.map(part => {
        if (part === '\n' || part === '\r\n') return part;
        if (part.length === 0) return part;

        const match = part.match(/^(\s*)([\s\S]*?)(\s*)$/);
        if (!match) return part;

        const leading = match[1] ?? '';
        const core = match[2] ?? '';
        const trailing = match[3] ?? '';

        if (!core) return part;

        return `${leading}${wrapCoreText(core, target)}${trailing}`;
    }).join('');
}

export function convertFormattedSegmentPreservingSpacing(seg: DetectedSegment, target: textType): string {
    if (target === seg.category) return seg.rawMatch;
    if (target === 'normal') return seg.innerText;

    const match = seg.innerText.match(/^(\s*)([\s\S]*?)(\s*)$/);
    if (!match) return wrapCoreText(seg.innerText, target);

    const leading = match[1] ?? '';
    const core = match[2] ?? '';
    const trailing = match[3] ?? '';

    return `${leading}${wrapCoreText(core, target)}${trailing}`;
}

export function applyConversions(
    text: string,
    conversions: Partial<Record<textType, textType>>,
): string {
    const segments = detectFormatSegments(text);
    if (segments.length === 0) return text;

    const replacements: { start: number; end: number; replacement: string }[] = [];

    for (const seg of segments) {
        const target = conversions[seg.category] ?? seg.category;
        if (target === seg.category) continue;

        const replacement = seg.category === 'normal'
            ? convertPlainSegmentPreservingSpacing(seg.rawMatch, target)
            : convertFormattedSegmentPreservingSpacing(seg, target);

        if (replacement !== seg.rawMatch) {
            replacements.push({ start: seg.start, end: seg.end, replacement });
        }
    }

    if (replacements.length === 0) return text;

    let output = text;
    for (let i = replacements.length - 1; i >= 0; i--) {
        const r = replacements[i];
        output = output.slice(0, r.start) + r.replacement + output.slice(r.end);
    }

    return output;
}

function resolveEffectiveBoundaryMode(
    category: textType,
    baseSegments: DetectedSegment[],
    referenceBaseSegments?: DetectedSegment[],
): BoundaryWrapMode {
    if (category === 'normal') return 'sentence';

    const countBoundaryStats = (segs: DetectedSegment[]) => {
        let spanCount = 0;
        let splitCount = 0;
        for (let i = 0; i < segs.length; i++) {
            const seg = segs[i];
            if (seg.category !== category) continue;

            const slices = splitStringIntoSentenceSlices(seg.innerText).filter(s => s.text.trim().length > 0);
            if (slices.length > 1) {
                spanCount++;
            }

            if (i + 1 < segs.length) {
                const nextSeg = segs[i + 1];
                if (nextSeg.category === category) {
                    splitCount++;
                } else if (
                    nextSeg.category === 'normal' &&
                    /^[ \t]+$/.test(nextSeg.rawMatch) &&
                    i + 2 < segs.length &&
                    segs[i + 2].category === category
                ) {
                    splitCount++;
                }
            }
        }
        return { spanCount, splitCount };
    };

    const inMsg = countBoundaryStats(baseSegments);
    const refMsg = referenceBaseSegments ? countBoundaryStats(referenceBaseSegments) : { spanCount: 0, splitCount: 0 };

    const totalSpan = inMsg.spanCount + refMsg.spanCount;
    const totalSplit = inMsg.splitCount + refMsg.splitCount;

    let inMessageDefault: BoundaryWrapMode = 'span';
    if (totalSplit > totalSpan) {
        inMessageDefault = 'sentence';
    }

    return getFormatPreferenceEngine().predictBoundaryMode(category, inMessageDefault);
}

function rebuildSentenceRunWithBoundaries(
    childIndices: number[],
    segments: DetectedSegment[],
    predictions: SegmentFormatPrediction[],
    minConfidence: number,
    boundaryModes: Map<textType, BoundaryWrapMode>,
): string {
    const resolvedTargets: textType[] = childIndices.map(idx => {
        const seg = segments[idx];
        const pred = predictions[idx];
        if (seg.innerText.trim().length === 0) return 'normal';
        return (pred && pred.confidence >= minConfidence) ? pred.target : seg.category;
    });

    const outParts: string[] = [];
    let i = 0;

    while (i < childIndices.length) {
        const segIdx = childIndices[i];
        const seg = segments[segIdx];
        const target = resolvedTargets[i];

        if (seg.innerText.trim().length === 0 || target === 'normal') {
            outParts.push(seg.innerText);
            i++;
            continue;
        }

        const mode = boundaryModes.get(target) ?? 'span';
        if (mode === 'sentence') {
            outParts.push(convertPlainSegmentPreservingSpacing(seg.innerText, target));
            i++;
            continue;
        }

        let runEnd = i;
        while (runEnd + 1 < childIndices.length) {
            const nextSeg = segments[childIndices[runEnd + 1]];
            const nextTarget = resolvedTargets[runEnd + 1];

            if (/[\r\n]/.test(nextSeg.innerText)) break;

            if (nextSeg.innerText.trim().length === 0) {
                if (
                    runEnd + 2 < childIndices.length &&
                    !/[\r\n]/.test(segments[childIndices[runEnd + 2]].innerText) &&
                    resolvedTargets[runEnd + 2] === target
                ) {
                    runEnd += 2;
                    continue;
                }
                break;
            }

            if (nextTarget === target) {
                runEnd++;
            } else {
                break;
            }
        }

        const combinedInner = childIndices
            .slice(i, runEnd + 1)
            .map(idx => segments[idx].innerText)
            .join('');

        outParts.push(convertPlainSegmentPreservingSpacing(combinedInner, target));
        i = runEnd + 1;
    }

    return outParts.join('');
}

export async function reformatTextPerSentenceAsync(
    text: string,
    options?: { minConfidence?: number; signal?: AbortSignal; characterId?: string }
): Promise<PerSentenceReformatResult> {
    const baseSegments = detectFormatSegments(text);
    const segments = splitSegmentsPerSentence(text, baseSegments);
    if (segments.length === 0) {
        return { reformattedText: text, segments: [], predictions: [], usedDecisionModel: false };
    }

    const bestRef = findBestFormattedReferenceForText(text, baseSegments, options?.characterId);

    const engine = getFormatPreferenceEngine();
    const predictions = await engine.predictSegmentTargetsWithDecisionModel(text, segments, {
        signal: options?.signal,
        referenceText: bestRef?.referenceText,
        referenceSegments: bestRef?.referenceSentenceSegments,
    });

    const usedDecisionModel = predictions.some(p => p.source === 'decision_model');
    const minConfidence = options?.minConfidence ?? (usedDecisionModel ? 0.55 : 0.75);

    const boundaryModes = new Map<textType, BoundaryWrapMode>();
    for (const opt of TARGET_OPTIONS) {
        boundaryModes.set(
            opt.value,
            resolveEffectiveBoundaryMode(opt.value, baseSegments, bestRef?.referenceBaseSegments),
        );
    }

    const replacements: { start: number; end: number; replacement: string }[] = [];

    for (const baseSeg of baseSegments) {
        const childIndices: number[] = [];
        for (let i = 0; i < segments.length; i++) {
            const s = segments[i];
            if (s.start >= baseSeg.start && s.end <= baseSeg.end) {
                childIndices.push(i);
            }
        }

        if (childIndices.length === 0) continue;

        let anyChanged = false;
        for (const idx of childIndices) {
            const seg = segments[idx];
            const pred = predictions[idx];
            if (pred && pred.target !== seg.category && pred.confidence >= minConfidence) {
                anyChanged = true;
                break;
            }
        }

        if (!anyChanged) continue;

        if (childIndices.length === 1 && segments[childIndices[0]].start === baseSeg.start && segments[childIndices[0]].end === baseSeg.end) {
            const idx = childIndices[0];
            const seg = segments[idx];
            const pred = predictions[idx];
            if (!pred || pred.target === seg.category || pred.confidence < minConfidence) continue;

            const replacement = seg.category === 'normal'
                ? convertPlainSegmentPreservingSpacing(seg.rawMatch, pred.target)
                : convertFormattedSegmentPreservingSpacing(seg, pred.target);

            if (replacement !== baseSeg.rawMatch) {
                replacements.push({ start: baseSeg.start, end: baseSeg.end, replacement });
            }
            continue;
        }

        const replacement = rebuildSentenceRunWithBoundaries(
            childIndices,
            segments,
            predictions,
            minConfidence,
            boundaryModes,
        );

        if (replacement !== baseSeg.rawMatch) {
            replacements.push({ start: baseSeg.start, end: baseSeg.end, replacement });
        }
    }

    if (replacements.length === 0) {
        return { reformattedText: text, segments, predictions, usedDecisionModel };
    }

    replacements.sort((a, b) => a.start - b.start);

    let output = text;
    for (let i = replacements.length - 1; i >= 0; i--) {
        const r = replacements[i];
        output = output.slice(0, r.start) + r.replacement + output.slice(r.end);
    }

    return { reformattedText: output, segments, predictions, usedDecisionModel };
}

export function buildCategoryConversions(segments: DetectedSegment[]): CategoryConversion[] {
    const counts: Record<textType, number> = {
        normal: 0,
        quote: 0,
        bold: 0,
        italic: 0,
        underline: 0,
        parenthesis: 0,
        bracket: 0,
        brace: 0,
        strikethrough: 0,
        code_difference: 0,
        code: 0,
        code_block: 0,
        block_quote: 0,
        header: 0,
        hide: 0,
        invisible: 0,
        silent: 0,
        imperceptible: 0,
        draft: 0,
        interrupt: 0,
        think_block: 0,
    };

    for (const seg of segments) counts[seg.category]++;

    const order: textType[] = [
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
        'draft',
        'interrupt',
        'think_block',
    ];

    return order
        .filter(category => counts[category] > 0)
        .map(category => ({
            detected: category,
            label: CATEGORY_LABELS[category],
            target: DEFAULT_CONVERSIONS[category],
            count: counts[category],
        }));
}

export function buildCategoryConversionsWithLearning(
    text: string,
    segments: DetectedSegment[]
): CategoryConversion[] {
    const baseConversions = buildCategoryConversions(segments);
    const engine = getFormatPreferenceEngine();

    return baseConversions.map(conv => {
        const seg = segments.find(s => s.category === conv.detected);
        // Never suggest converting these: it would expose the text inside.
        if (seg && conv.detected !== 'draft' && conv.detected !== 'interrupt') {
            const context = engine.extractContext(text, seg.start, seg.end, segments);
            const prediction = engine.predictTarget(conv.detected, context);
            if (prediction) {
                return { ...conv, target: prediction.target };
            }
        }
        return conv;
    });
}

export async function buildCategoryConversionsWithLearningAsync(
    text: string,
    segments: DetectedSegment[],
    signal?: AbortSignal,
): Promise<CategoryConversion[]> {
    const baseConversions = buildCategoryConversions(segments);
    const bestRef = findBestFormattedReferenceForText(text, segments);
    const engine = getFormatPreferenceEngine();
    const predictions = await engine.predictSegmentTargetsWithDecisionModel(text, segments, {
        signal,
        referenceText: bestRef?.referenceText,
        referenceSegments: bestRef?.referenceSentenceSegments,
    });

    return baseConversions.map(conv => {
        const votes = new Map<textType, number>();
        for (const pred of predictions) {
            if (pred.detected === conv.detected) {
                votes.set(pred.target, (votes.get(pred.target) ?? 0) + pred.confidence);
            }
        }
        let bestTarget = conv.target;
        let bestScore = 0;
        for (const [target, score] of votes.entries()) {
            if (score > bestScore) {
                bestScore = score;
                bestTarget = target;
            }
        }
        return { ...conv, target: bestTarget };
    });
}

export function recordCategoryCorrection(
    text: string,
    category: textType,
    target: textType,
): void {
    if (category === target) return;
    const baseSegments = detectFormatSegments(text);
    const segments = splitSegmentsPerSentence(text, baseSegments);
    const engine = getFormatPreferenceEngine();

    for (const seg of segments) {
        if (seg.category === category && seg.innerText.trim().length > 0) {
            const context = engine.extractContext(text, seg.start, seg.end, segments);
            engine.recordCorrection(category, target, context);
        }
    }
}

export function learnFromManualEdits(originalText: string, finalText: string): void {
    if (originalText === finalText) return;

    const origBase = detectFormatSegments(originalText);
    const finalBase = detectFormatSegments(finalText);
    const originalSegments = splitSegmentsPerSentence(originalText, origBase);
    const finalSegments = splitSegmentsPerSentence(finalText, finalBase);
    const engine = getFormatPreferenceEngine();

    for (const origSeg of originalSegments) {
        const origCore = origSeg.innerText.trim();
        if (!origCore || origSeg.category === 'draft' || origSeg.category === 'interrupt') continue;

        const matchingFinal = finalSegments.find(fSeg => fSeg.innerText.trim() === origCore);
        if (matchingFinal) {
            const context = engine.extractContext(
                originalText,
                origSeg.start,
                origSeg.end,
                originalSegments,
            );
            engine.recordCorrection(origSeg.category, matchingFinal.category, context);
        }
    }

    for (let i = 0; i < finalBase.length; i++) {
        const seg = finalBase[i];
        if (
            seg.category === 'normal' ||
            seg.category === 'code_difference' ||
            seg.category === 'code_block' ||
            seg.category === 'hide' ||
            seg.category === 'invisible' ||
            seg.category === 'imperceptible' ||
            seg.category === 'draft' ||
            seg.category === 'interrupt' ||
            seg.category === 'think_block'
        ) {
            continue;
        }

        const slices = splitStringIntoSentenceSlices(seg.innerText).filter(s => s.text.trim().length > 0);
        if (slices.length > 1) {
            engine.recordBoundaryPreference(seg.category, 'span', 1);
        }

        if (i + 1 < finalBase.length) {
            const nextSeg = finalBase[i + 1];
            if (nextSeg.category === seg.category) {
                engine.recordBoundaryPreference(seg.category, 'sentence', 1);
            } else if (
                nextSeg.category === 'normal' &&
                /^[ \t]+$/.test(nextSeg.rawMatch) &&
                i + 2 < finalBase.length &&
                finalBase[i + 2].category === seg.category
            ) {
                engine.recordBoundaryPreference(seg.category, 'sentence', 1);
            }
        }
    }
}