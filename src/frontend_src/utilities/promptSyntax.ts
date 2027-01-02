// src/frontend_src/utilities/promptSyntax.ts

import type { ToolExecutionResult, PromptDelimiters } from '../types';
import {
    toolResultStartString,
    toolResultEndString,
    toolCallStartString,
    toolCallEndString,
    invisibleStartString,
    invisibleEndString,
    imperceptibleStartString,
    imperceptibleEndString,
    draftStartString,
    draftEndString,
    interruptStartString,
    interruptEndString,
    hideStartString,
    hideEndString,
} from '../dictionaries/stringList';
import { getModelThinkTokenPairs, type ModelTemplate } from '../dictionaries/modelTemplates';

export const escapeSyntaxToken = (str: string): string => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function getSyntaxDelimiterPattern(literals: readonly string[], keyName: string): string {
  const keyPattern = `\\{\\{${keyName}(?:\\[(?:-?\\d+)?(?::(?:-?\\d+)?)?\\])?!?(?:%[a-zA-Z+\\-]+)?[\\^*]?(?:\\?\\d+)?>?\\}\\}`;
  return `(?:${[...literals.filter(literal => literal.length > 0).map(escapeSyntaxToken), keyPattern].join('|')})`;
}

export function sanitizeToolSyntax(
  text: string,
  toolExecutionResults: ToolExecutionResult[] | undefined,
  stripTools: boolean
): string {
  if (!text) return text;

  let sanitized = text;
  if (toolExecutionResults && toolExecutionResults.length > 0) {
    for (const res of toolExecutionResults) {
      if (!sanitized.includes(res.rawMatch)) continue;
      const stringReplacement = stripTools ? '' : res.text;
      sanitized = sanitized.replace(res.rawMatch, () => stringReplacement);
    }
  }

  const obsStart = getSyntaxDelimiterPattern([toolResultStartString], 'toolResultStart');
  const obsEnd = getSyntaxDelimiterPattern([toolResultEndString], 'toolResultEnd');
  const callStart = getSyntaxDelimiterPattern([toolCallStartString], 'toolCallStart');
  const callEnd = getSyntaxDelimiterPattern([toolCallEndString], 'toolCallEnd');

  const observationRegex = new RegExp(`${obsStart}[\\s\\S]*?${obsEnd}`, 'g');
  sanitized = sanitized.replace(observationRegex, '');

  const callRegex = new RegExp(`${callStart}[\\s\\S]*?${callEnd}`, 'g');
  sanitized = sanitized.replace(callRegex, '');

  if (stripTools) return sanitized.replace(/\s{2,}/g, ' ');
  if (sanitized === text) return text;
  return sanitized.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n');
}

export function sanitizeInvisibleSyntax(text: string): string {
  if (!text) return text;
  const startPattern = getSyntaxDelimiterPattern([invisibleStartString], 'invisibleStart');
  const endPattern = getSyntaxDelimiterPattern([invisibleEndString], 'invisibleEnd');
  const invisibleRegex = new RegExp(`${startPattern}[\\s\\S]*?(?:${endPattern}|$)[ \t]*\r?\n?`, 'g');
  return text.replace(invisibleRegex, '').trim();
}

export function sanitizeImperceptibleSyntax(text: string): string {
  if (!text) return text;
  const startPattern = getSyntaxDelimiterPattern([imperceptibleStartString], 'imperceptibleStart');
  const endPattern = getSyntaxDelimiterPattern([imperceptibleEndString], 'imperceptibleEnd');
  const imperceptibleRegex = new RegExp(`${startPattern}[\\s\\S]*?(?:${endPattern}|$)[ \t]*\r?\n?`, 'g');
  return text.replace(imperceptibleRegex, '').trim();
}

/** Removes the unsaid rest of an interrupted sentence. Only its speaker keeps it, so don't call this on their own history. */
export function sanitizeInterruptSyntax(text: string): string {
  if (!text) return text;
  const startPattern = getSyntaxDelimiterPattern([interruptStartString], 'interruptStart');
  const endPattern = getSyntaxDelimiterPattern([interruptEndString], 'interruptEnd');
  const interruptRegex = new RegExp(`${startPattern}[\\s\\S]*?(?:${endPattern}|$)[ \\t]*\\r?\\n?`, 'g');
  return text.replace(interruptRegex, '').trim();
}

const DRAFT_START_PATTERN = getSyntaxDelimiterPattern([draftStartString], 'draftStart');
const DRAFT_END_PATTERN = getSyntaxDelimiterPattern([draftEndString], 'draftEnd');
// A closed block with no draft marker inside it, so nested blocks are removed from the inside out.
const DRAFT_INNER_BLOCK_REGEX = new RegExp(
  `${DRAFT_START_PATTERN}(?:(?!${DRAFT_START_PATTERN}|${DRAFT_END_PATTERN})[\\s\\S])*${DRAFT_END_PATTERN}[ \t]*\r?\n?`,
  'g'
);
// Whatever is still open after that is an unclosed block (e.g. a stream cut mid-thought).
const DRAFT_UNCLOSED_TAIL_REGEX = new RegExp(`${DRAFT_START_PATTERN}[\\s\\S]*$`);
const DRAFT_STRAY_END_REGEX = new RegExp(DRAFT_END_PATTERN, 'g');

/**
 * Removes draft (private reasoning) blocks: closed blocks from the inside out (so nesting is safe),
 * then an unclosed tail, then any stray closing marker. Returns `text` untouched when there is nothing
 * to strip, so it is safe to call on every history message.
 *
 * Call this on the raw model output as soon as generation completes (before tool-call parsing and
 * before the message is stored) so draft content never reaches history, display, or later prompts.
 */
export function sanitizeDraftSyntax(text: string): string {
  if (!text) return text;
  let stripped = text;
  let previous: string;
  do {
    previous = stripped;
    stripped = stripped.replace(DRAFT_INNER_BLOCK_REGEX, '');
  } while (stripped !== previous);
  stripped = stripped.replace(DRAFT_UNCLOSED_TAIL_REGEX, '').replace(DRAFT_STRAY_END_REGEX, '');
  return stripped === text ? text : stripped.trim();
}

export function sanitizeHiddenSyntax(text: string): string {
  if (!text) return text;
  const hideStart = getSyntaxDelimiterPattern([hideStartString], 'hideStart');
  const hideEnd = getSyntaxDelimiterPattern([hideEndString], 'hideEnd');
  const hideRegex = new RegExp(`${hideStart}[\\s\\S]*?(?:${hideEnd}|$)[ \t]*\r?\n?`, 'g');
  let result = text.replace(hideRegex, '');
  result = sanitizeInvisibleSyntax(result);
  result = sanitizeImperceptibleSyntax(result);
  result = sanitizeDraftSyntax(result);
  result = sanitizeInterruptSyntax(result);
  return result.trim();
}

export function sanitizeThinkingSyntax(text: string): string {
  if (!text) return text;
  let result = sanitizeHiddenSyntax(text);
  const pairs = getModelThinkTokenPairs();
  const startPattern = getSyntaxDelimiterPattern(pairs.map(p => p.start), 'thinkStart');
  const endPattern = getSyntaxDelimiterPattern(pairs.map(p => p.end), 'thinkEnd');
  const thinkRegex = new RegExp(`${startPattern}[\\s\\S]*?(?:${endPattern}|$)[ \t]*\r?\n?`, 'gi');
  return result.replace(thinkRegex, '').trim();
}

export function deriveDelimiters(template?: ModelTemplate): PromptDelimiters {
  const thinkStart = template?.thinkStart || '';
  const thinkEnd = template?.thinkEnd || '';
  const chatTemplate = template?.chatTemplate;
  if (!chatTemplate) {
    return {
      blockStart: () => '',
      blockEnd: "\n",
      turnStart: (role) => `${role}:`,
      turnEnd: "\n",
      thinkStart,
      thinkEnd,
    };
  }
  const contentPlaceholder = chatTemplate.includes('{content}') ? '{content}' : '{Content}';
  const parts = chatTemplate.split(contentPlaceholder);
  const beforeContent = parts[0] || '';
  const afterContent = parts[1] || '';
  const hasRole = /{role}/i.test(beforeContent);
  const blockStart = (role: string) => {
    if (hasRole) return beforeContent.replace(/{role}/gi, () => role);
    return beforeContent;
  };
  return {
    blockStart,
    blockEnd: afterContent,
    turnStart: blockStart,
    turnEnd: afterContent,
    thinkStart,
    thinkEnd,
  };
}