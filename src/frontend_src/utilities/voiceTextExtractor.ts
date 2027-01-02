// src/frontend_src/utilities/voiceTextExtractor.ts

import type { textType } from '../types';
import {
    segmentMarkerStartString,
    segmentMarkerEndString,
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
import { getModelThinkTokenPairs } from '../dictionaries/modelTemplates';

export interface NarratableSegment {
    text: string;
    textType: textType;
}

const isSpace = (ch: string | undefined): boolean => ch === undefined || /\s/.test(ch);
const isWordChar = (ch: string | undefined): boolean => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

// Scratch content (private reasoning) is never narrated and must be removed before anything else is parsed,
// because marker-like text inside it (an opening quote, an unclosed tool call...) could otherwise swallow the real reply.
// Closed blocks are removed from the inside out (so nesting is safe), then an unclosed tail (the stream is still
// inside the block), then any stray closing marker.
const escapeScratchToken = (token: string): string => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SCRATCH_START_ESCAPED = escapeScratchToken(draftStartString);
const SCRATCH_END_ESCAPED = escapeScratchToken(draftEndString);
// A closed block with no scratch marker inside it, so nested blocks are removed from the inside out.
const SCRATCH_INNER_BLOCK_REGEX = new RegExp(
    `${SCRATCH_START_ESCAPED}(?:(?!${SCRATCH_START_ESCAPED}|${SCRATCH_END_ESCAPED})[\\s\\S])*${SCRATCH_END_ESCAPED}`,
    'g'
);
const SCRATCH_UNCLOSED_TAIL_REGEX = new RegExp(`${SCRATCH_START_ESCAPED}[\\s\\S]*$`);
const SCRATCH_STRAY_END_REGEX = new RegExp(SCRATCH_END_ESCAPED, 'g');

function stripScratchContent(text: string): string {
    if (!text.includes(draftStartString) && !text.includes(draftEndString)) return text;
    let stripped = text;
    let previous: string;
    do {
        previous = stripped;
        stripped = stripped.replace(SCRATCH_INNER_BLOCK_REGEX, '');
    } while (stripped !== previous);
    return stripped.replace(SCRATCH_UNCLOSED_TAIL_REGEX, '').replace(SCRATCH_STRAY_END_REGEX, '');
}

/**
 * STREAMING NOTE: this function is always called with partial text that grows token by token.
 *  - Scratch (private reasoning) is removed first, even while its closer has not arrived yet, so it is never narrated.
 *  - Markers that have no closer yet in the LAST paragraph are treated optimistically (they open),
 *    because the closer may still be on its way.
 *  - Once a blank line follows a paragraph, that paragraph is final: an opener with no valid closer
 *    inside it is NOT honoured (mirrors the display formatter, which only styles matched pairs).
 *  - Ambiguous marker characters and partial multi-character markers at the very tail are never
 *    narrated; they are re-evaluated on the next call once more text has arrived.
 *  Note for the caller: the type of text inside a still-open tail marker is provisional, so avoid
 *  speaking the trailing segment until its paragraph has ended or the marker has closed.
 */
export function extractNarratableText(
    text: string | undefined,
    narrateTexts: Partial<Record<textType, boolean>> | undefined
): NarratableSegment[] {
    if (!text || !narrateTexts) return [];

    const escapeRegex = (stringToEscape: string) => stringToEscape.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    const thinkPairs = getModelThinkTokenPairs();
    const thinkPatterns = [
        `<think>[\\s\\S]*?(<\\/think>|$)`,
        ...thinkPairs
            .filter(p => p.start && p.end)
            .map(p => `${escapeRegex(p.start)}[\\s\\S]*?(${escapeRegex(p.end)}|$)`),
    ];

    // Difference command (⟮...⟯) is always stripped when followed by ⦃...⦄ (or still unclosed at the tail).
    // When code_difference narration is disabled (false or undefined), strip the entire ⟮...⟯⦃...⦄ block upfront.
    const diffCmdStartEsc = escapeRegex(differenceCommandStartString);
    const diffCmdEndEsc = escapeRegex(differenceCommandEndString);
    const diffInpStartEsc = escapeRegex(differenceInputStartString);
    const diffInpEndEsc = escapeRegex(differenceInputEndString);
    const shouldNarrateCodeDifference = Boolean(narrateTexts.code_difference);
    const codeDifferencePattern = !shouldNarrateCodeDifference
        ? `${diffCmdStartEsc}(?:[^${diffCmdEndEsc}\\r\\n]*(?:${diffCmdEndEsc}\\s*${diffInpStartEsc}[\\s\\S]*?(?:${diffInpEndEsc}|$)|$))|`
        : `${diffCmdStartEsc}(?:[^${diffCmdEndEsc}\\r\\n]*${diffCmdEndEsc}\\s*(?=${diffInpStartEsc}|$)|[^${diffCmdEndEsc}\\r\\n]*$)|`;

    // When hide narration is disabled (false or undefined), strip ⦅...⦆ (including unclosed streaming ⦅...)
    // upfront just like <think>...</think> so multi-paragraph hide blocks and inner quotes never leak to TTS.
    const shouldNarrateHidden = Boolean(narrateTexts.hide);
    const hidePattern = !shouldNarrateHidden
        ? `${escapeRegex(hideStartString)}[\\s\\S]*?(${escapeRegex(hideEndString)}|$)|`
        : '';

    // Invisible (⦉...⦊) is narrated by default unless explicitly disabled (narrateTexts.invisible === false).
    const shouldNarrateInvisible = narrateTexts.invisible !== false;
    const invisiblePattern = !shouldNarrateInvisible
        ? `${escapeRegex(invisibleStartString)}[\\s\\S]*?(${escapeRegex(invisibleEndString)}|$)|`
        : '';

    // Silent (⦇...⦈), Imperceptible (⦋...⦌) and Interrupted (⦑...⦒) can NEVER be narrated and are always stripped upfront.
    // Scratch (⦍...⦐) is never narrated either, but it is stripped even earlier (see stripScratchContent).
    const stripRegex = new RegExp(
        `(${codeDifferencePattern}` +
        `${hidePattern}` +
        `${invisiblePattern}` +
        `${escapeRegex(silentStartString)}[\\s\\S]*?(${escapeRegex(silentEndString)}|$)|` +
        `${escapeRegex(imperceptibleStartString)}[\\s\\S]*?(${escapeRegex(imperceptibleEndString)}|$)|` +
        `${escapeRegex(interruptStartString)}[\\s\\S]*?(${escapeRegex(interruptEndString)}|$)|` +
        `${escapeRegex(toolCallStartString)}[\\s\\S]*?(${escapeRegex(toolCallEndString)}|$)|` +
        `${escapeRegex(toolResultStartString)}[\\s\\S]*?(${escapeRegex(toolResultEndString)}|$)|` +
        `${escapeRegex(outputFileStartString)}[\\s\\S]*?(${escapeRegex(outputFileEndString)}|$)|` +
        `${escapeRegex(segmentMarkerStartString)}[\\s\\S]*?(${escapeRegex(segmentMarkerEndString)}|$)|` +
        `${thinkPatterns.join('|')})`,
        'gi'
    );

    let cleanText = stripScratchContent(text).replace(stripRegex, '');

    // Streaming: drop a trailing PARTIAL multi-character start marker (e.g. "<thi", half a tool-call
    // tag) so it is never narrated before the rest of the marker has arrived.
    const partialMarkerCandidates = [
        toolCallStartString,
        toolResultStartString,
        outputFileStartString,
        segmentMarkerStartString,
        differenceCommandStartString,
        differenceInputStartString,
        hideStartString,
        silentStartString,
        invisibleStartString,
        imperceptibleStartString,
        '<think>',
        ...thinkPairs.map(p => p.start),
    ]
        .filter((m): m is string => typeof m === 'string' && m.length > 1)
        .map(m => m.toLowerCase());

    const stripPartialMarkerTail = (s: string): string => {
        const lower = s.toLowerCase();
        let cut = 0;
        for (const marker of partialMarkerCandidates) {
            for (let len = Math.min(marker.length - 1, s.length); len > cut; len--) {
                if (lower.endsWith(marker.slice(0, len))) {
                    cut = len;
                    break;
                }
            }
        }
        return cut > 0 ? s.slice(0, s.length - cut) : s;
    };
    cleanText = stripPartialMarkerTail(cleanText);

    cleanText = cleanText.replace(/\r\n?/g, '\n');

    // Code: fenced blocks and Code. Unwrapped (and typed 'normal') when narrated, removed otherwise.
    // The last replace also handles an unclosed inline span / partial ``` fence at the tail of the stream.
    cleanText = cleanText
        .replace(/```(?:[a-zA-Z0-9_+-]+\n)?([\s\S]*?)(?:```|$)/g, narrateTexts.code_block ? '\$1' : '')
        .replace(/(?<!`)`([^`\n]+)`(?!`)/g, narrateTexts.code ? '\$1' : '')
        .replace(/`+[^`\n]*$/, m => (narrateTexts.code ? m.replace(/^`+/, '') : ''));

    cleanText = cleanText.replace(/(?:^|\n)[ \t]*[-*+•][ \t]+/g, '\n');
    // Prevent incomplete trailing line-start prefixes (#, >, or a lone bullet) from leaking into TTS mid-stream
    cleanText = cleanText.replace(/(?:^|\n)[ \t]*(?:#{1,6}|>(?:[ \t]*>)*|[-*+•])[ \t]*$/, '');

    // ── Pairing lookahead ────────────────────────────────────────────────────────────────────
    const blankLine = /\n[ \t]*\n/g;
    const paragraphEnd = (from: number): number => {
        blankLine.lastIndex = from;
        const m = blankLine.exec(cleanText);
        return m ? m.index : cleanText.length;
    };

    // Is there a valid closer for an opener, later in the SAME paragraph?
    // The last (still streaming) paragraph is exempt: its closer may not have arrived yet.
    const closerExists = (from: number, isCloser: (j: number) => boolean): boolean => {
        const end = paragraphEnd(from);
        if (end === cleanText.length) return true;
        for (let j = from; j < end; j++) {
            if (isCloser(j)) return true;
        }
        return false;
    };

    // Depth-counting version for distinct pairs ( ) [ ] { } “ ”, mirroring the display formatter.
    const distinctCloserExists = (from: number, open: string, close: string): boolean => {
        const end = paragraphEnd(from);
        if (end === cleanText.length) return true;
        let depth = 1;
        for (let j = from; j < end; j++) {
            const ch = cleanText[j];
            if (ch === open && !isSpace(cleanText[j + 1])) {
                depth++;
            } else if (ch === close && !isSpace(cleanText[j - 1])) {
                depth--;
                if (depth === 0) return true;
            }
        }
        return false;
    };

    const isQuoteCloser = (j: number) => cleanText[j] === '"' && !isSpace(cleanText[j - 1]);
    const isBoldItalicCloser = (j: number) =>
        cleanText.startsWith('***', j) && cleanText[j - 1] !== '*' && !isSpace(cleanText[j - 1]);
    const isBoldCloser = (j: number) => cleanText.startsWith('**', j) && !isSpace(cleanText[j - 1]);
    const isItalicCloser = (j: number) =>
        cleanText[j] === '*' && cleanText[j - 1] !== '*' && cleanText[j + 1] !== '*' && !isSpace(cleanText[j - 1]);
    const isUnderlineCloser = (j: number) =>
        cleanText[j] === '_' && cleanText[j - 1] !== '_' && cleanText[j + 1] !== '_' &&
        !isSpace(cleanText[j - 1]) && !isWordChar(cleanText[j + 1]);
    const isStrikeCloser = (j: number) => cleanText.startsWith('~~', j) && !isSpace(cleanText[j - 1]);

    const hasCodeDifferenceMarkers = differenceInputStartString.length > 0 && differenceInputEndString.length > 0;
    const hasHideMarkers = hideStartString.length > 0 && hideEndString.length > 0;
    const hasInvisibleMarkers = invisibleStartString.length > 0 && invisibleEndString.length > 0;

    const segments: NarratableSegment[] = [];
    let currentSegmentText = '';
    let i = 0;

    let insideQuote = false;
    let insideBold = false;
    let insideItalic = false;
    let insideUnderline = false;
    let parenthesisDepth = 0;
    let bracketDepth = 0;
    let braceDepth = 0;
    let insideStrikethrough = false;
    let codeDifferenceDepth = 0;
    let insideBlockQuote = false;
    let insideHeader = false;
    let hideDepth = 0;
    let invisibleDepth = 0;

    // Stack to track the chronological opening of formats.
    // Index 0 is always the "top level" (outermost) format.
    const activeFormats: textType[] = [];

    const pushFormat = (type: textType) => {
        if (!activeFormats.includes(type)) {
            activeFormats.push(type);
        }
    };

    const popFormat = (type: textType) => {
        const idx = activeFormats.indexOf(type);
        if (idx !== -1) {
            activeFormats.splice(idx, 1);
        }
    };

    const resetInlineFormats = () => {
        insideQuote = false;
        insideBold = false;
        insideItalic = false;
        insideUnderline = false;
        parenthesisDepth = 0;
        bracketDepth = 0;
        braceDepth = 0;
        insideStrikethrough = false;
        activeFormats.length = 0;
        // ⦃ ... ⦄ (code_difference), ⦅ ... ⦆ (hide), and ⦉ ... ⦊ (invisible) span multiple paragraphs; never reset their depth on \n\n paragraph breaks!
        if (codeDifferenceDepth > 0) activeFormats.push('code_difference');
        if (insideBlockQuote) activeFormats.push('block_quote');
        if (insideHeader) activeFormats.push('header');
        if (hideDepth > 0) activeFormats.push('hide');
        if (invisibleDepth > 0) activeFormats.push('invisible');
    };

    const getCurrentType = (): textType => {
        if (codeDifferenceDepth > 0) {
            return 'code_difference';
        }
        if (hideDepth > 0) {
            return 'hide';
        }
        if (invisibleDepth > 0) {
            return 'invisible';
        }
        if (activeFormats.length > 0) {
            return activeFormats[0]; // Locks strictly to the outermost format
        }
        return 'normal';
    };

    let lastType = getCurrentType();

    // Only a trailing comma is softened into a full stop (e.g. "Hello," she said → "Hello.").
    // ? and ! are kept so quoted questions / exclamations keep their intonation.
    const fixTrailingPunctuation = () => {
        currentSegmentText = currentSegmentText.replace(/,(\s*)$/, '.\$1');
    };

    const pushSegment = () => {
        const trimmed = currentSegmentText.replace(/\s+/g, ' ');
        if (trimmed.trim().length > 0) {
            segments.push({ text: trimmed, textType: lastType });
        }
        currentSegmentText = '';
    };

    const checkTypeChange = () => {
        const newType = getCurrentType();
        if (newType !== lastType) {
            if (lastType === 'quote' && narrateTexts.quote) fixTrailingPunctuation();
            else if (lastType === 'bold' && narrateTexts.bold) fixTrailingPunctuation();
            else if (lastType === 'italic' && narrateTexts.italic) fixTrailingPunctuation();
            else if (lastType === 'underline' && narrateTexts.underline) fixTrailingPunctuation();
            else if (lastType === 'parenthesis' && narrateTexts.parenthesis) fixTrailingPunctuation();
            else if (lastType === 'bracket' && narrateTexts.bracket) fixTrailingPunctuation();
            else if (lastType === 'brace' && narrateTexts.brace) fixTrailingPunctuation();
            else if (lastType === 'strikethrough' && narrateTexts.strikethrough) fixTrailingPunctuation();
            else if (lastType === 'code_difference' && shouldNarrateCodeDifference) fixTrailingPunctuation();
            else if (lastType === 'block_quote' && narrateTexts.block_quote) fixTrailingPunctuation();
            else if (lastType === 'header' && narrateTexts.header) fixTrailingPunctuation();
            else if (lastType === 'hide' && shouldNarrateHidden) fixTrailingPunctuation();
            else if (lastType === 'invisible' && shouldNarrateInvisible) fixTrailingPunctuation();

            pushSegment();
            lastType = newType;
        }
    };

    while (i < cleanText.length) {
        const isAtLineStart = i === 0 || cleanText[i - 1] === '\n';

        if (isAtLineStart) {
            const restOfText = cleanText.slice(i);
            const blockQuotePrefixMatch = restOfText.match(/^[ \t]*>(?:[ \t]*>)*(?:[ \t]+|(?=\n|$))/);

            if (blockQuotePrefixMatch) {
                if (!insideBlockQuote) {
                    insideBlockQuote = true;
                    pushFormat('block_quote');
                    checkTypeChange();
                }
                i += blockQuotePrefixMatch[0].length;

                const innerBulletMatch = cleanText.slice(i).match(/^[-*+•][ \t]+/);
                if (innerBulletMatch) {
                    i += innerBulletMatch[0].length;
                }

                const innerHeaderMatch = cleanText.slice(i).match(/^#{1,6}[ \t]+(?=[^\n\t ])/);
                if (innerHeaderMatch) {
                    insideHeader = true;
                    pushFormat('header');
                    checkTypeChange();
                    i += innerHeaderMatch[0].length;
                }
                continue;
            } else {
                if (insideBlockQuote) {
                    insideBlockQuote = false;
                    popFormat('block_quote');
                    resetInlineFormats();
                    checkTypeChange();
                }

                const headerPrefixMatch = restOfText.match(/^[ \t]*#{1,6}[ \t]+(?=[^\n\t ])/);
                if (headerPrefixMatch) {
                    insideHeader = true;
                    pushFormat('header');
                    checkTypeChange();
                    i += headerPrefixMatch[0].length;
                    continue;
                }
            }
        }

        if (insideHeader) {
            // (?=\n|$): while streaming, a trailing "##" at the very end of the text must not be narrated
            const trailingHashMatch = cleanText.slice(i).match(/^[ \t]+#+[ \t]*(?=\n|$)/);
            if (trailingHashMatch) {
                i += trailingHashMatch[0].length;
                continue;
            }
        }

        const currentCharacter = cleanText[i];
        const nextCharacter = cleanText[i + 1];
        const nextNextCharacter = cleanText[i + 2];
        const previousCharacter = cleanText[i - 1];

        if (currentCharacter === '\n') {
            if (insideHeader) {
                insideHeader = false;
                popFormat('header');
                checkTypeChange();
                if (!insideBlockQuote) {
                    i += 1;
                    continue;
                }
            }

            if (insideBlockQuote) {
                const afterNewline = cleanText.slice(i + 1);
                const nextIsBlockQuote = /^[ \t]*>(?:[ \t]*>)*(?:[ \t]+|\n|$)/.test(afterNewline);
                if (!nextIsBlockQuote) {
                    insideBlockQuote = false;
                    popFormat('block_quote');
                    resetInlineFormats();
                    checkTypeChange();
                    i += 1;
                    continue;
                }
                // Reset inline states if the next line is a blank ">" continuation line
                if (/^[ \t]*>(?:[ \t]*>)*[ \t]*(?:\n|$)/.test(afterNewline)) {
                    resetInlineFormats();
                }
            }

            let lookAheadIdx = i + 1;
            while (
                lookAheadIdx < cleanText.length &&
                (cleanText[lookAheadIdx] === ' ' || cleanText[lookAheadIdx] === '\t' || cleanText[lookAheadIdx] === '\r')
            ) {
                lookAheadIdx++;
            }
            if (lookAheadIdx < cleanText.length && cleanText[lookAheadIdx] === '\n') {
                resetInlineFormats();
                checkTypeChange();
            }
        }

        // 1. quote (“...”, "...")
        if (currentCharacter === '\u201C') {
            if (!insideQuote && !isSpace(nextCharacter) && distinctCloserExists(i + 1, '\u201C', '\u201D')) {
                insideQuote = true;
                pushFormat('quote');
                checkTypeChange();
            }
            i += 1;
            continue;
        }

        if (currentCharacter === '\u201D') {
            if (insideQuote) {
                insideQuote = false;
                popFormat('quote');
                checkTypeChange();
            }
            i += 1;
            continue;
        }

        if (currentCharacter === '"') {
            const canOpen = !isSpace(nextCharacter);
            const canClose = !isSpace(previousCharacter);

            if (insideQuote && canClose) {
                insideQuote = false;
                popFormat('quote');
                checkTypeChange();
                i += 1;
                continue;
            }
            if (!insideQuote && canOpen) {
                if (closerExists(i + 1, isQuoteCloser)) {
                    insideQuote = true;
                    pushFormat('quote');
                    checkTypeChange();
                }
                // Unpaired quote mark: skip it without opening anything
                i += 1;
                continue;
            }
            if (insideQuote && !canClose && canOpen) {
                checkTypeChange();
                i += 1;
                continue;
            }
            // Can neither open nor close (e.g. an inch mark 6" followed by a space, or a stray " at the end).
            // A lone quote mark must never START a quote; inside one it ends it.
            if (insideQuote) {
                insideQuote = false;
                popFormat('quote');
                checkTypeChange();
            }
            i += 1;
            continue;
        }

        // 2 & 3. bold_italic (***), bold (**), italic (*)
        if (
            currentCharacter === '*' && nextCharacter === '*' && nextNextCharacter === '*' &&
            previousCharacter !== '*' && cleanText[i + 3] !== '*'
        ) {
            const after = cleanText[i + 3];
            const canClose = (insideBold || insideItalic) && !isSpace(previousCharacter);
            const canOpen = !insideBold && !insideItalic && !isSpace(after);

            if (canClose) {
                if (insideBold) { insideBold = false; popFormat('bold'); }
                if (insideItalic) { insideItalic = false; popFormat('italic'); }
                checkTypeChange();
                i += 3;
                continue;
            }
            if (canOpen) {
                if (closerExists(i + 3, isBoldItalicCloser)) {
                    insideBold = true;
                    insideItalic = true;
                    pushFormat('bold');
                    pushFormat('italic');
                    checkTypeChange();
                }
                // Unpaired *** is markup noise: never narrate it
                i += 3;
                continue;
            }
        }

        if (currentCharacter === '*' && nextCharacter === '*') {
            const canOpen = !insideBold && !isSpace(nextNextCharacter);
            const canClose = insideBold && !isSpace(previousCharacter);

            if (canOpen) {
                if (closerExists(i + 2, isBoldCloser)) {
                    insideBold = true;
                    pushFormat('bold');
                    checkTypeChange();
                }
                // Unpaired ** is markup noise: never narrate it
                i += 2;
                continue;
            }
            if (canClose) {
                insideBold = false;
                popFormat('bold');
                checkTypeChange();
                i += 2;
                continue;
            }
        }

        if (currentCharacter === '*' && previousCharacter !== '*' && nextCharacter !== '*') {
            const canOpen = !isSpace(nextCharacter);
            const canClose = !isSpace(previousCharacter);

            if (insideItalic && canClose) {
                insideItalic = false;
                popFormat('italic');
                checkTypeChange();
                i += 1;
                continue;
            } else if (!insideItalic && canOpen) {
                if (closerExists(i + 1, isItalicCloser)) {
                    insideItalic = true;
                    pushFormat('italic');
                    checkTypeChange();
                    i += 1;
                    continue;
                }
                if (!canClose) {
                    // `*word` with nothing to close it: markup noise, drop it
                    i += 1;
                    continue;
                }
                // intra-word `*` (e.g. 2*3) with no closer stays a literal character: fall through
            } else if (insideItalic && !canClose && canOpen) {
                checkTypeChange();
                i += 1;
                continue;
            }
        }

        // 4. underline (_)
        if (currentCharacter === '_' && previousCharacter !== '_' && nextCharacter !== '_') {
            // Same rules as the display formatter: can open after a non-word char, close before a non-word char
            const canOpen = !isSpace(nextCharacter) && !isWordChar(previousCharacter);
            const canClose = !isSpace(previousCharacter) && !isWordChar(nextCharacter);

            if (insideUnderline && canClose) {
                insideUnderline = false;
                popFormat('underline');
                checkTypeChange();
                i += 1;
                continue;
            } else if (!insideUnderline && canOpen) {
                if (closerExists(i + 1, isUnderlineCloser)) {
                    insideUnderline = true;
                    pushFormat('underline');
                    checkTypeChange();
                }
                i += 1;
                continue;
            } else if (insideUnderline && !canClose && canOpen) {
                checkTypeChange();
                i += 1;
                continue;
            }
        }

        // 5. parenthesis (())
        if (currentCharacter === '(') {
            if (!isSpace(nextCharacter) && distinctCloserExists(i + 1, '(', ')')) {
                if (parenthesisDepth === 0) pushFormat('parenthesis');
                parenthesisDepth++;
                checkTypeChange();
            }
            i += 1;
            continue;
        }
        if (currentCharacter === ')') {
            if (parenthesisDepth > 0) {
                parenthesisDepth--;
                if (parenthesisDepth === 0) popFormat('parenthesis');
                checkTypeChange();
            }
            i += 1;
            continue;
        }

        // 6. bracket ([])
        if (currentCharacter === '[') {
            if (!isSpace(nextCharacter) && distinctCloserExists(i + 1, '[', ']')) {
                if (bracketDepth === 0) pushFormat('bracket');
                bracketDepth++;
                checkTypeChange();
            }
            i += 1;
            continue;
        }
        if (currentCharacter === ']') {
            if (bracketDepth > 0) {
                bracketDepth--;
                if (bracketDepth === 0) popFormat('bracket');
                checkTypeChange();
            }
            i += 1;
            continue;
        }

        // 7. brace ({})
        if (currentCharacter === '{') {
            if (!isSpace(nextCharacter) && distinctCloserExists(i + 1, '{', '}')) {
                if (braceDepth === 0) pushFormat('brace');
                braceDepth++;
                checkTypeChange();
            }
            i += 1;
            continue;
        }
        if (currentCharacter === '}') {
            if (braceDepth > 0) {
                braceDepth--;
                if (braceDepth === 0) popFormat('brace');
                checkTypeChange();
            }
            i += 1;
            continue;
        }

        // 8. strikethrough (~~)
        if (currentCharacter === '~' && nextCharacter === '~') {
            const canOpen = !insideStrikethrough && !isSpace(nextNextCharacter);
            const canClose = insideStrikethrough && !isSpace(previousCharacter);

            if (canOpen) {
                if (closerExists(i + 2, isStrikeCloser)) {
                    insideStrikethrough = true;
                    pushFormat('strikethrough');
                    checkTypeChange();
                }
                i += 2;
                continue;
            }
            if (canClose) {
                insideStrikethrough = false;
                popFormat('strikethrough');
                checkTypeChange();
                i += 2;
                continue;
            }
        }

        // 9. code_difference (⦃ ... ⦄)
        if (hasCodeDifferenceMarkers && cleanText.startsWith(differenceInputStartString, i)) {
            if (codeDifferenceDepth === 0) pushFormat('code_difference');
            codeDifferenceDepth++;
            checkTypeChange();
            i += differenceInputStartString.length;
            continue;
        }
        if (hasCodeDifferenceMarkers && cleanText.startsWith(differenceInputEndString, i)) {
            if (codeDifferenceDepth > 0) {
                codeDifferenceDepth--;
                if (codeDifferenceDepth === 0) popFormat('code_difference');
                checkTypeChange();
            }
            i += differenceInputEndString.length;
            continue;
        }

        // 10. hide (⦅ ... ⦆)
        if (hasHideMarkers && cleanText.startsWith(hideStartString, i)) {
            if (hideDepth === 0) pushFormat('hide');
            hideDepth++;
            checkTypeChange();
            i += hideStartString.length;
            continue;
        }
        if (hasHideMarkers && cleanText.startsWith(hideEndString, i)) {
            if (hideDepth > 0) {
                hideDepth--;
                if (hideDepth === 0) popFormat('hide');
                checkTypeChange();
            }
            i += hideEndString.length;
            continue;
        }

        // 11. invisible (⦉ ... ⦊)
        if (hasInvisibleMarkers && cleanText.startsWith(invisibleStartString, i)) {
            if (invisibleDepth === 0) pushFormat('invisible');
            invisibleDepth++;
            checkTypeChange();
            i += invisibleStartString.length;
            continue;
        }
        if (hasInvisibleMarkers && cleanText.startsWith(invisibleEndString, i)) {
            if (invisibleDepth > 0) {
                invisibleDepth--;
                if (invisibleDepth === 0) popFormat('invisible');
                checkTypeChange();
            }
            i += invisibleEndString.length;
            continue;
        }

        // Streaming: marker characters left over at the very tail are ambiguous (opener? closer? half of **?)
        // and will be resolved by the next chunk, so they are never narrated.
        if (
            (currentCharacter === '*' || currentCharacter === '_' || currentCharacter === '~') &&
            /^[*_~]+$/.test(cleanText.slice(i))
        ) {
            i += 1;
            continue;
        }

        const currentType = getCurrentType();
        let shouldIncludeCharacter = false;

        if (currentType === 'normal' && narrateTexts.normal) shouldIncludeCharacter = true;
        else if (currentType === 'quote' && narrateTexts.quote) shouldIncludeCharacter = true;
        else if (currentType === 'bold' && narrateTexts.bold) shouldIncludeCharacter = true;
        else if (currentType === 'italic' && narrateTexts.italic) shouldIncludeCharacter = true;
        else if (currentType === 'underline' && narrateTexts.underline) shouldIncludeCharacter = true;
        else if (currentType === 'parenthesis' && narrateTexts.parenthesis) shouldIncludeCharacter = true;
        else if (currentType === 'bracket' && narrateTexts.bracket) shouldIncludeCharacter = true;
        else if (currentType === 'brace' && narrateTexts.brace) shouldIncludeCharacter = true;
        else if (currentType === 'strikethrough' && narrateTexts.strikethrough) shouldIncludeCharacter = true;
        else if (currentType === 'code_difference' && shouldNarrateCodeDifference) shouldIncludeCharacter = true;
        else if (currentType === 'block_quote' && narrateTexts.block_quote) shouldIncludeCharacter = true;
        else if (currentType === 'header' && narrateTexts.header) shouldIncludeCharacter = true;
        else if (currentType === 'hide' && shouldNarrateHidden) shouldIncludeCharacter = true;
        else if (currentType === 'invisible' && shouldNarrateInvisible) shouldIncludeCharacter = true;

        if (shouldIncludeCharacter) currentSegmentText += currentCharacter;

        i += 1;
    }

    pushSegment();
    return segments;
}