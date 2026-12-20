// src/frontend_src/utilities/textDisplayCompiler.ts

import type {
    Character,
    InteractionData,
    TextMessage,
    ToolExecutionResult,
    toolUsageDisplayMode,
    toolUsageDisplayPlacementMode,
} from '../types';
import {
    toolCallStartString,
    toolCallEndString,
    toolResultStartString,
    toolResultEndString,
    outputFileStartString,
    outputFileEndString,
    scratchStartString,
    scratchEndString,
} from '../dictionaries/stringList';
import { useChatStore } from '../hooks/useChatStore';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { convertIdsToDisplayNames } from './interactionDataLogic';
import {
    parseCharacterTimelineKey,
    normalizeTimelineId,
    getMaxCharacterTimelineId,
} from './timelineLogic';
import { formatToolDisplay, getFallbackToolResult } from '../services/ToolExecutor';

interface ExtractedTool {
    display: string;
    originalIndex: number;
    /** Position in the original tool-call sequence; used as a tie-breaker so ordering is stable. */
    order: number;
}

/**
 * Resolves the active toolUsageDisplayMode and toolUsageDisplayPlacementMode
 * for a given speaker character and timelineId directly from useChatStore / useEntitiesStore.
 */
export function resolveToolUsageDisplay(
    character?: Character,
    timelineId?: number
): {
    displayMode: toolUsageDisplayMode;
    placementMode: toolUsageDisplayPlacementMode;
} {
    const { interactionData, localProtagonist, selectedProfileId } = useChatStore.getState();
    const profile =
        interactionData?.profile ??
        (selectedProfileId
            ? useEntitiesStore.getState().allProfiles.find(p => p.id === selectedProfileId)
            : undefined);

    const speakerId = character?.id ? parseCharacterTimelineKey(character.id).characterId : undefined;
    if (!speakerId) {
        return {
            displayMode: profile?.nonProtagonistToolUsageDisplayMode ?? 'icon',
            placementMode: profile?.nonProtagonistToolUsageDisplayPlacementMode ?? 'before sentence',
        };
    }

    const speakerTimelineId =
        timelineId !== undefined
            ? normalizeTimelineId(timelineId)
            : interactionData
              ? getMaxCharacterTimelineId(interactionData, speakerId)
              : undefined;

    const rawLocalProtagonistId = localProtagonist?.id ?? interactionData?.protagonistIds?.[0] ?? null;
    if (rawLocalProtagonistId) {
        const parsedLocal = parseCharacterTimelineKey(rawLocalProtagonistId);
        const localTimelineId =
            parsedLocal.timelineId !== undefined || parsedLocal.explicitBaseTimeline
                ? parsedLocal.timelineId
                : interactionData
                  ? getMaxCharacterTimelineId(interactionData, parsedLocal.characterId)
                  : undefined;

        if (speakerId === parsedLocal.characterId && speakerTimelineId === localTimelineId) {
            return {
                displayMode: profile?.selfProtagonistToolUsageDisplayMode ?? 'detailed',
                placementMode: profile?.selfProtagonistToolUsageDisplayPlacementMode ?? 'before sentence',
            };
        }
    }

    const protagonistIds = interactionData?.protagonistIds || [];
    const isNonSelfProtagonist = protagonistIds.some(rawKey => {
        const parsed = parseCharacterTimelineKey(rawKey);
        if (parsed.characterId !== speakerId) return false;
        if (parsed.timelineId !== undefined || parsed.explicitBaseTimeline) {
            return speakerTimelineId === parsed.timelineId;
        }
        const maxTimelineId = interactionData
            ? getMaxCharacterTimelineId(interactionData, parsed.characterId)
            : undefined;
        return speakerTimelineId === maxTimelineId;
    });

    if (isNonSelfProtagonist) {
        return {
            displayMode: profile?.nonSelfProtagonistToolUsageDisplayMode ?? 'icon',
            placementMode: profile?.nonSelfProtagonistToolUsageDisplayPlacementMode ?? 'before sentence',
        };
    }

    return {
        displayMode: profile?.nonProtagonistToolUsageDisplayMode ?? 'icon',
        placementMode: profile?.nonProtagonistToolUsageDisplayPlacementMode ?? 'before sentence',
    };
}

/**
 * Applies `fn` only to the parts of `text` that are NOT inside fenced code blocks
 * (including an unclosed fence at the tail while streaming), so code indentation and
 * blank lines are never touched by whitespace cleanup.
 */
function mapOutsideCodeFences(text: string, fn: (segment: string) => string): string {
    return text
        .split(/(```[\s\S]*?(?:```|$))/g)
        .map((part, i) => (i % 2 === 1 ? part : fn(part)))
        .join('');
}

/**
 * Calculates the exact string index to inject a tool based on the placement mode.
 * ✅ STRICT RULE: If the tool is on its own line, it counts as its own paragraph.
 * It will NOT be moved into adjacent paragraphs or break markdown formatting.
 */
function getInsertionIndex(
    cleanText: string,
    mappedIndex: number,
    mode: toolUsageDisplayPlacementMode
): number {
    if (mode === 'top') return 0;
    if (mode === 'bottom') return cleanText.length;
    if (mode === 'inline') return mappedIndex;

    const beforeSlice = cleanText.slice(0, mappedIndex);
    const afterSlice = cleanText.slice(mappedIndex);

    // ✅ Detect if the tool is isolated by newlines (i.e., on its own line)
    const isOnOwnLine =
        (beforeSlice.length === 0 || /\n\s*$/.test(beforeSlice)) &&
        (afterSlice.length === 0 || /^\s*\n/.test(afterSlice));

    if (isOnOwnLine) {
        // It stays exactly where it is, preserving the \n\n[tool]\n\n structure.
        return mappedIndex;
    }

    // Find the boundaries of the CURRENT paragraph (separated by \n\n)
    const paraStartSearch = cleanText.lastIndexOf('\n\n', mappedIndex - 1);
    const startIdx = paraStartSearch === -1 ? 0 : paraStartSearch + 2;

    const paraEndSearch = cleanText.indexOf('\n\n', mappedIndex);
    const endIdx = paraEndSearch === -1 ? cleanText.length : paraEndSearch;

    const currentParagraph = cleanText.slice(startIdx, endIdx);
    const isStandaloneInParagraph = currentParagraph.length === 0;

    // Paragraph-level placements
    if (mode === 'after paragraph') return endIdx;
    if (mode === 'before paragraph') return startIdx;

    // If the tool is completely isolated in its paragraph, fallback to paragraph edges
    if (isStandaloneInParagraph) {
        return mode === 'after sentence' ? endIdx : startIdx;
    }

    // Sentence-level placements (strictly bounded to the current paragraph)
    if (mode === 'after sentence') {
        const sliceBefore = cleanText.slice(startIdx, mappedIndex);
        const lastPunct = Math.max(
            sliceBefore.lastIndexOf('.'),
            sliceBefore.lastIndexOf('!'),
            sliceBefore.lastIndexOf('?')
        );
        if (lastPunct !== -1) {
            let idx = startIdx + lastPunct + 1;
            // Skip over whitespace and closing markdown tags (*, _, ~, ")
            while (idx < mappedIndex && /[\s*_~"]/.test(cleanText[idx])) {
                idx++;
            }
            return idx;
        }
        return startIdx;
    }

    if (mode === 'before sentence') {
        const sliceAfter = cleanText.slice(mappedIndex, endIdx);
        const match = sliceAfter.match(/[.!?](?:\s|$)/);
        if (match) {
            let idx = mappedIndex + (match.index ?? 0) + 1;
            while (idx < endIdx && /[\s*_~"]/.test(cleanText[idx])) {
                idx++;
            }
            return idx;
        }
        return endIdx;
    }

    return mappedIndex;
}

/**
 * Centralized compiler: Accepts either a TextMessage object directly OR a raw string.
 * Automatically resolves scope-based tool display mode, placement mode, and participants
 * from useChatStore.
 */
export function compileMessageDisplayText(
    target: TextMessage | string | null | undefined,
    character?: Character,
    toolExecutionResults?: ToolExecutionResult[],
    timelineId?: number
): string {
    if (!target) return '';

    const { interactionData } = useChatStore.getState();
    const participants =
        interactionData?.participants ?? useEntitiesStore.getState().allCharacters ?? [];

    if (typeof target === 'string') {
        const { displayMode, placementMode } = resolveToolUsageDisplay(character, timelineId);
        return compileRawString(
            target,
            displayMode,
            placementMode,
            participants,
            character,
            toolExecutionResults
        );
    }

    const char = target.character ?? character;
    const rawText = 'text' in target ? target.text : '';
    const execResults =
        ('toolExecutionResults' in target ? target.toolExecutionResults : undefined) ??
        toolExecutionResults;
    const msgTimelineId = target.timelineId !== undefined ? target.timelineId : timelineId;
    const { displayMode, placementMode } = resolveToolUsageDisplay(char, msgTimelineId);

    return compileRawString(
        rawText,
        displayMode,
        placementMode,
        participants,
        char,
        execResults
    );
}

function compileRawString(
    rawText: string,
    mode: toolUsageDisplayMode,
    placementMode: toolUsageDisplayPlacementMode,
    participants: Character[],
    character?: Character,
    toolExecutionResults?: ToolExecutionResult[]
): string {
    if (!rawText) return '';

    const escapeRegex = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    const resStartEsc = escapeRegex(toolResultStartString);
    const resEndEsc = escapeRegex(toolResultEndString);
    const callStartEsc = escapeRegex(toolCallStartString);
    const callEndEsc = escapeRegex(toolCallEndString);
    const outStartEsc = escapeRegex(outputFileStartString);
    const outEndEsc = escapeRegex(outputFileEndString);
    const scratchStartEsc = escapeRegex(scratchStartString);
    const scratchEndEsc = escapeRegex(scratchEndString);

    // 1. Strip observation results completely
    const resultRegex = new RegExp(`${resStartEsc}[\\s\\S]*?(${resEndEsc}|$) *`, 'g');
    let processed = rawText.replace(resultRegex, '');

    // 1b. Strip scratch (private reasoning) content: closed blocks from the inside out (so nesting is safe),
    //     then an unclosed tail while streaming, then any stray closing marker. It is normally already
    //     removed at generation time. It must also happen here, before tool placement below, so a tool's
    //     display can never be inserted inside a block that the formatter then hides.
    const scratchInnerRegex = new RegExp(
        `${scratchStartEsc}(?:(?!${scratchStartEsc}|${scratchEndEsc})[\\s\\S])*${scratchEndEsc}[ \\t]*\\r?\\n?`,
        'g'
    );
    const scratchTailRegex = new RegExp(`${scratchStartEsc}[\\s\\S]*$`);
    const scratchStrayEndRegex = new RegExp(scratchEndEsc, 'g');
    let scratchPrev: string;
    do {
        scratchPrev = processed;
        processed = processed.replace(scratchInnerRegex, '');
    } while (processed !== scratchPrev);
    processed = processed.replace(scratchTailRegex, '').replace(scratchStrayEndRegex, '');

    // 2. Strip orphan closing delimiters
    const orphanEndRegex = new RegExp(`^ *(${resEndEsc}|${callEndEsc}) *`, 'g');
    processed = processed.replace(orphanEndRegex, '');

    // 3. Build resultMap for executed tools
    const resultMap = new Map<string, ToolExecutionResult>();
    if (toolExecutionResults) {
        for (const res of toolExecutionResults) {
            resultMap.set(res.rawMatch, res);
        }
    }

    // 4. Extract and Strip tool calls (non-greedy to preserve individual calls)
    const toolRegex = new RegExp(`${callStartEsc}([\\s\\S]*?)${callEndEsc}`, 'g');
    const inlineOutputFileRegex = new RegExp(`${outStartEsc}[^${outEndEsc}\\r\\n]+${outEndEsc}`, 'g');

    const extractedTools: ExtractedTool[] = [];
    let cleanText = '';
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = toolRegex.exec(processed)) !== null) {
        const rawMatch = match[0];
        const innerString = match[1];
        const startIndex = match.index;

        const stored = resultMap.get(rawMatch);

        // Extract any ⟬...⟭ generated media tags so they ALWAYS stay inline and ALWAYS show
        // regardless of toolUsageDisplayMode or toolUsageDisplayPlacementMode.
        const inlineMediaTags = stored?.displayReplacement
            ? (stored.displayReplacement.match(inlineOutputFileRegex) || []).join('')
            : '';

        const storedWithoutMedia = stored
            ? {
                  ...stored,
                  displayReplacement: stored.displayReplacement.replace(inlineOutputFileRegex, '').trim(),
              }
            : undefined;

        const display = storedWithoutMedia
            ? formatToolDisplay(storedWithoutMedia, rawMatch, mode)
            : formatToolDisplay(getFallbackToolResult(innerString), rawMatch, mode);

        // If the tool display is empty (e.g. tool disabled / mode 'none') and has no inline media,
        // and the call sits on its own line, swallow the newlines AFTER it so we don't leave a
        // ghost paragraph. The text before it (and that text's own newlines) is always kept.
        if (!display && !inlineMediaTags) {
            const textBefore = processed.slice(lastIndex, startIndex);
            const trailingNewlines = processed
                .slice(startIndex + rawMatch.length)
                .match(/^(?:[ \t]*\r?\n)+/);

            if (/\r?\n[ \t]*$/.test(textBefore) && trailingNewlines) {
                cleanText += textBefore;
                lastIndex = startIndex + rawMatch.length + trailingNewlines[0].length;
                continue;
            }
        }

        cleanText += processed.slice(lastIndex, startIndex);

        if (display) {
            extractedTools.push({
                display,
                originalIndex: cleanText.length,
                order: extractedTools.length,
            });
        }

        if (inlineMediaTags) {
            cleanText += inlineMediaTags;
        }

        lastIndex = startIndex + rawMatch.length;
    }
    cleanText += processed.slice(lastIndex);

    // 5. Suppress unclosed tool calls at tail of stream
    const unclosedCallRegex = new RegExp(`${callStartEsc}[\\s\\S]*$`, 'g');
    cleanText = cleanText.replace(unclosedCallRegex, '');

    // ✅ Detect whether actual paragraph text (non-whitespace characters) exists
    const hasParagraphText = /\S/.test(cleanText);

    let finalText = cleanText;

    // ── CASE 1: NO PARAGRAPH TEXT ──────────────────────────────────────
    if (!hasParagraphText) {
        extractedTools.sort((a, b) => a.originalIndex - b.originalIndex || a.order - b.order);
        finalText = extractedTools.map(t => t.display).filter(Boolean).join(' ');
    }
    // ── CASE 2: PARAGRAPH TEXT DETECTED ────────────────────────────────
    else if (placementMode === 'top' || placementMode === 'bottom') {
        extractedTools.sort((a, b) => a.originalIndex - b.originalIndex || a.order - b.order);
        const toolDisplays = extractedTools.map(t => t.display).filter(Boolean);

        if (toolDisplays.length > 0) {
            const joinedTools = toolDisplays.join(' ');

            if (placementMode === 'top') {
                const separator = finalText.startsWith('\n\n')
                    ? ''
                    : finalText.startsWith('\n')
                      ? '\n'
                      : '\n\n';
                finalText = joinedTools + separator + finalText;
            } else {
                const separator = finalText.endsWith('\n\n')
                    ? ''
                    : finalText.endsWith('\n')
                      ? '\n'
                      : '\n\n';
                finalText = finalText + separator + joinedTools;
            }
        }
    } else {
        // Compute every insertion index against the UNTOUCHED text first, then insert from the
        // end of the string backwards. This keeps earlier indices valid and keeps tools in call
        // order even when several land on the same index (adjacent calls) or are pushed to the
        // same paragraph/sentence edge.
        const placements = extractedTools
            .map(t => ({
                ...t,
                insertIdx: getInsertionIndex(cleanText, t.originalIndex, placementMode),
            }))
            .sort((a, b) => b.insertIdx - a.insertIdx || b.order - a.order);

        for (const tool of placements) {
            const insertIdx = tool.insertIdx;

            if (tool.display) {
                const prefix =
                    insertIdx > 0 &&
                    finalText[insertIdx - 1] !== ' ' &&
                    finalText[insertIdx - 1] !== '\n'
                        ? ' '
                        : '';
                const suffix =
                    insertIdx < finalText.length &&
                    finalText[insertIdx] !== ' ' &&
                    finalText[insertIdx] !== '\n'
                        ? ' '
                        : '';
                finalText =
                    finalText.slice(0, insertIdx) +
                    prefix +
                    tool.display +
                    suffix +
                    finalText.slice(insertIdx);
            }
        }
    }

    // 7. Cleanup ghost formatting without using trim().
    //    Skips fenced code blocks and never touches leading indentation (nested lists, code).
    finalText = mapOutsideCodeFences(finalText, segment =>
        segment
            // 3+ consecutive newlines (whitespace-only lines allowed) → one blank line.
            // The next line's own indentation is preserved.
            .replace(/\r?\n(?:[ \t]*\r?\n){2,}/g, '\n\n')
            // Collapse repeated spaces only in the MIDDLE of a line (left behind by removed tools).
            .replace(/(\S) {2,}(?=\S)/g, '$1 ')
    );
    finalText = finalText.replace(/^\r?\n+/, '').replace(/\r?\n+$/, '');

    if (character) {
        const mockData = { participants } as InteractionData;
        return convertIdsToDisplayNames(finalText, mockData, character);
    }

    return finalText;
}