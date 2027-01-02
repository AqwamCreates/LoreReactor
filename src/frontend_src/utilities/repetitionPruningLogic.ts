// src/frontend_src/utilities/repetitionPruningLogic.ts

import { escapeSyntaxToken, getSyntaxDelimiterPattern } from './promptSyntax';
import {
    hideStartString,
    hideEndString,
    silentStartString,
    silentEndString,
    invisibleStartString,
    invisibleEndString,
    imperceptibleStartString,
    imperceptibleEndString,
    toolCallStartString,
    toolCallEndString,
    toolResultStartString,
    toolResultEndString,
} from '../dictionaries/stringList';
import { getModelThinkTokenPairs } from '../dictionaries/modelTemplates';
import { getStemmedContentWords, stemWord, STOP_STEMS } from './stemmerHelper';

const SPACELESS_SCRIPT_CLASS = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}';
const SPACELESS_SCRIPT_RE = new RegExp(`[${SPACELESS_SCRIPT_CLASS}]`, 'u');
const SPACELESS_RUN_RE = new RegExp(`[${SPACELESS_SCRIPT_CLASS}]+|[^${SPACELESS_SCRIPT_CLASS}\\s]+`, 'gu');
const SPACELESS_PUNCTUATION_RE = /[\p{P}\p{S}]+/gu;

const ESCAPED_HIDE_START = escapeSyntaxToken(hideStartString);
const ESCAPED_HIDE_END = escapeSyntaxToken(hideEndString);
const ESCAPED_SILENT_START = escapeSyntaxToken(silentStartString);
const ESCAPED_SILENT_END = escapeSyntaxToken(silentEndString);
const ESCAPED_INVISIBLE_START = escapeSyntaxToken(invisibleStartString);
const ESCAPED_INVISIBLE_END = escapeSyntaxToken(invisibleEndString);
const ESCAPED_IMPERCEPTIBLE_START = escapeSyntaxToken(imperceptibleStartString);
const ESCAPED_IMPERCEPTIBLE_END = escapeSyntaxToken(imperceptibleEndString);

const SPECIAL_MARKER_ALL_ESCAPED = `${ESCAPED_HIDE_START}${ESCAPED_HIDE_END}${ESCAPED_SILENT_START}${ESCAPED_SILENT_END}${ESCAPED_INVISIBLE_START}${ESCAPED_INVISIBLE_END}${ESCAPED_IMPERCEPTIBLE_START}${ESCAPED_IMPERCEPTIBLE_END}`;
const SPECIAL_MARKER_END_ESCAPED = `${ESCAPED_HIDE_END}${ESCAPED_SILENT_END}${ESCAPED_INVISIBLE_END}${ESCAPED_IMPERCEPTIBLE_END}`;

const MARKUP_PUNCTUATION_RE = new RegExp(`[*_~"\u201C\u201D\u2018\u2019()[\\]{}.,!;:${SPECIAL_MARKER_ALL_ESCAPED}]`, 'g');

function stripSpecialMarkersAndThinkTokens(text: string): string {
  let result = text.replace(MARKUP_PUNCTUATION_RE, ' ');
  for (const { start, end } of getModelThinkTokenPairs()) {
    if (start) result = result.split(start.toLowerCase()).join(' ');
    if (end) result = result.split(end.toLowerCase()).join(' ');
  }
  return result;
}

const INNER_SENTENCE_SPLIT_RE = new RegExp(`((?<=[.!?]["'\u201D\u2019)\\]}${SPECIAL_MARKER_END_ESCAPED}]*)\\s+|(?<=[\u3002\uFF01\uFF1F][\u201D\u2019)\\]}${SPECIAL_MARKER_END_ESCAPED}]*)\\s*)`);

interface WordSegmenter {
  segment(input: string): Iterable<{ segment: string; isWordLike?: boolean }>;
}

const wordSegmenter: WordSegmenter | null = (() => {
  try {
    const SegmenterCtor = (Intl as unknown as {
      Segmenter?: new (locales?: string | string[], options?: { granularity: 'word' }) => WordSegmenter;
    }).Segmenter;
    return SegmenterCtor ? new SegmenterCtor(undefined, { granularity: 'word' }) : null;
  } catch (error) {
    console.debug('[repetitionPruningLogic] Intl.Segmenter is unavailable:', error);
    return null;
  }
})();

export function splitIntoWords(text: string, stripPunctuation = false): string[] {
  let lowered = text.toLowerCase();
  if (stripPunctuation) lowered = stripSpecialMarkersAndThinkTokens(lowered).replace(/\s+/g, ' ');
  if (!SPACELESS_SCRIPT_RE.test(lowered)) return stripPunctuation ? lowered.split(' ') : lowered.split(/\s+/);

  const words: string[] = [];
  if (wordSegmenter) {
    for (const part of wordSegmenter.segment(lowered)) {
      if (part.isWordLike) words.push(part.segment);
    }
    return words;
  }
  for (const chunk of lowered.replace(SPACELESS_PUNCTUATION_RE, ' ').split(/\s+/)) {
    for (const run of chunk.match(SPACELESS_RUN_RE) ?? []) {
      if (!SPACELESS_SCRIPT_RE.test(run)) {
        words.push(run);
        continue;
      }
      const chars = Array.from(run);
      if (chars.length <= 2) {
        words.push(run);
        continue;
      }
      for (let i = 0; i < chars.length - 1; i++) words.push(chars[i] + chars[i + 1]);
    }
  }
  return words;
}

export function hasMinWordLength(word: string, minLength: number): boolean {
  if (SPACELESS_SCRIPT_RE.test(word)) return Array.from(word).length >= 2;
  return word.length >= minLength;
}

export function stemContentWord(word: string): string[] {
  return SPACELESS_SCRIPT_RE.test(word) ? [word] : getStemmedContentWords(word);
}

// Grammar words only. STOP_STEMS is not used here: it also drops tics such as "whisper" and "murmur".
const OVERUSED_WORD_EXCLUSIONS: ReadonlySet<string> = new Set((
    'the and but for nor you your yours yourself she her hers herself his him himself its itself ' +
    'they them their theirs themselves our ours ourselves mine myself this that these those what which who whom whose ' +
    'all any both each some such are was were been being have has had having does did doing ' +
    'will would could should can may might must shall with from into onto upon than then ' +
    'about against between through during before after while until because though although ' +
    'here there when where why how not out off over under ' +
    'don didn doesn isn wasn aren weren won couldn wouldn shouldn haven hasn hadn ain'
).split(' '));

const WORD_MOMENTUM_BETA = 0.75;
const WORD_MOMENTUM_THRESHOLD = 0.4;
const WORD_MOMENTUM_MAX_WORDS = 5;

/**
 * Words whose momentum reaches the threshold, strongest first. Momentum is a moving average of
 * uses per reply, with longer-than-average replies scaled down. Forms of a word are counted together.
 * ownReplies run from oldest to newest. Words found in otherMessages belong to the scene and are left out.
 */
export function findOverusedWords(
    ownReplies: readonly string[],
    otherMessages: readonly string[],
    names: readonly string[],
): string[] {
    const toBaseWords = (text: string): string[] => toEchoWords(text)
        .flatMap(word => word.split(/[\u2013\u2014\u2026]+/))
        .map(word => word.split("'")[0]);
    const toStem = (word: string): string => stemWord(word).replace(/e$/, '');

    const nameWords = new Set(names.flatMap(toBaseWords));
    const otherStems = new Set(otherMessages.flatMap(toBaseWords).map(toStem));
    const replies = ownReplies.map(toBaseWords);
    const averageLength = replies.reduce((sum, words) => sum + words.length, 0) / replies.length;

    const usageByStem = new Map<string, { momentum: number; forms: Map<string, number> }>();
    for (const words of replies) {
        for (const usage of usageByStem.values()) usage.momentum *= WORD_MOMENTUM_BETA;
        const useValue = (1 - WORD_MOMENTUM_BETA) / Math.max(1, words.length / averageLength);
        for (const word of words) {
            if (!hasMinWordLength(word, 3) || OVERUSED_WORD_EXCLUSIONS.has(word) || nameWords.has(word)) continue;
            const stem = toStem(word);
            if (otherStems.has(stem)) continue;
            const usage = usageByStem.get(stem) ?? { momentum: 0, forms: new Map<string, number>() };
            usage.momentum += useValue;
            usage.forms.set(word, (usage.forms.get(word) ?? 0) + 1);
            usageByStem.set(stem, usage);
        }
    }

    return Array.from(usageByStem.values())
        .filter(usage => usage.momentum >= WORD_MOMENTUM_THRESHOLD)
        .sort((a, b) => b.momentum - a.momentum)
        .slice(0, WORD_MOMENTUM_MAX_WORDS)
        .map(({ forms }) => Array.from(forms).sort((a, b) => b[1] - a[1])[0][0]);
}

const ECHO_PHRASE_WORDS = 6;
const ECHO_MIN_SHARED_WORDS = 12;
const ECHO_MIN_SHARED_RATIO = 0.08;

const ECHO_WORD_EDGE_RE = /^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu;

function toEchoWords(text: string): string[] {
  return splitIntoWords(text, true)
    .map(word => word.replace(ECHO_WORD_EDGE_RE, ''))
    .filter(word => word.length > 0);
}

function collectEchoPhrases(words: string[]): Set<string> {
  const phrases = new Set<string>();
  for (let i = 0; i + ECHO_PHRASE_WORDS <= words.length; i++) {
    phrases.add(words.slice(i, i + ECHO_PHRASE_WORDS).join(' '));
  }
  return phrases;
}

function countEchoedWords(words: string[], phrases: ReadonlySet<string>): number {
  const covered = new Array<boolean>(words.length).fill(false);
  for (let i = 0; i + ECHO_PHRASE_WORDS <= words.length; i++) {
    if (!phrases.has(words.slice(i, i + ECHO_PHRASE_WORDS).join(' '))) continue;
    for (let j = i; j < i + ECHO_PHRASE_WORDS; j++) covered[j] = true;
  }
  return covered.filter(Boolean).length;
}

export interface EchoSource {
  kind: 'self' | 'shared' | 'other';
  text: string;
}

export function hasCrossCharacterEcho(latestOwnText: string, earlier: readonly EchoSource[]): boolean {
  const latestWords = toEchoWords(latestOwnText);
  if (latestWords.length < ECHO_PHRASE_WORDS) return false;

  const latestPhrases = collectEchoPhrases(latestWords);
  const sharedPhrases = new Set<string>();
  const myEarlierPhrases = new Set<string>();
  const borrowedPerReply: Set<string>[] = [];

  for (const source of earlier) {
    const phrases = [...collectEchoPhrases(toEchoWords(source.text))].filter(phrase => latestPhrases.has(phrase));
    if (phrases.length === 0) continue;
    if (source.kind === 'self') {
      for (const phrase of phrases) myEarlierPhrases.add(phrase);
    } else if (source.kind === 'shared') {
      for (const phrase of phrases) sharedPhrases.add(phrase);
    } else {
      const borrowed = new Set(phrases.filter(phrase => !myEarlierPhrases.has(phrase)));
      if (borrowed.size > 0) borrowedPerReply.push(borrowed);
    }
  }

  for (const borrowed of borrowedPerReply) {
    for (const phrase of sharedPhrases) borrowed.delete(phrase);
    const shared = countEchoedWords(latestWords, borrowed);
    if (shared >= ECHO_MIN_SHARED_WORDS && shared / latestWords.length >= ECHO_MIN_SHARED_RATIO) return true;
  }
  return false;
}

export function extractSingleSentenceShingles(sentence: string): Set<string> {
  const words = splitIntoWords(sentence, true)
    .filter(w => hasMinWordLength(w, 2))
    .flatMap(stemContentWord)
    .filter(w => !STOP_STEMS.has(w));
  const shingles = new Set<string>();
  if (words.length < 3) return shingles;
  for (let i = 0; i < words.length - 2; i++) {
    shingles.add(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  }
  return shingles;
}

export function calculateShingleJaccard(setA: ReadonlySet<string>, setB: ReadonlySet<string>): number {
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const shingle of setA) {
    if (setB.has(shingle)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

export const SENTENCE_DUPLICATE_JACCARD = 0.45;
const CLAUSE_DROP_COVERAGE = 0.6;
const MIN_WORDS_KEPT_FROM_DUPLICATE = 2;
const REPETITION_PRUNE_LOOKBACK = 8;
const REPETITION_PRUNE_CACHE_LIMIT = 4000;
let repetitionPruneCacheCapacity = REPETITION_PRUNE_CACHE_LIMIT;

export interface RepetitionPruneState {
  seenSentenceShingles: Set<string>[];
  seenShortActions: Set<string>;
  seenEchoPhrases: Set<string>;
}

export function createEmptyRepetitionPruneState(): RepetitionPruneState {
  return {
    seenSentenceShingles: [],
    seenShortActions: new Set<string>(),
    seenEchoPhrases: new Set<string>(),
  };
}

type FormattedSpanKind = 'action' | 'quote' | 'plain';

interface FormattedSpan {
  openWrapper: string;
  innerText: string;
  closeWrapper: string;
  kind: FormattedSpanKind;
}

let formatSpanRegexCache: { key: string; regex: RegExp; wrappers: (readonly [string, string, FormattedSpanKind])[] } | null = null;

function getFormatSpanConfig(): { regex: RegExp; wrappers: readonly (readonly [string, string, FormattedSpanKind])[] } {
  const thinkPairs = getModelThinkTokenPairs().filter(p => p.start.length > 0 && p.end.length > 0);
  const key = thinkPairs.map(p => `${p.start}\u0000${p.end}`).join('\u0001');
  if (formatSpanRegexCache && formatSpanRegexCache.key === key) {
    return formatSpanRegexCache;
  }

  const thinkPatterns = thinkPairs.map(
    ({ start, end }) => `${escapeSyntaxToken(start)}[^\n]*?${escapeSyntaxToken(end)}`,
  );

  const patternParts = [
    `\\*\\*[^*\n]+\\*\\*`,
    `(?<![\\p{L}\\p{N}])\\*[^*\n]+\\*(?![\\p{L}\\p{N}])`,
    `(?<![\\p{L}\\p{N}_])__[^_\n]+__(?![\\p{L}\\p{N}_])`,
    `~~[^~\n]+~~`,
    `(?<![\\p{L}\\p{N}_])_[^_\n]+_(?![\\p{L}\\p{N}_])`,
    `"[^"\n]+"`,
    `\\u201C[^\\u201D\n]+\\u201D`,
    `\\([^()\n]+\\)`,
    `\\[[^[\n]+\\]`,
    `\\{[^{}\n]+\\}`,
    `${ESCAPED_HIDE_START}[^${ESCAPED_HIDE_START}${ESCAPED_HIDE_END}\n]+${ESCAPED_HIDE_END}`,
    `${ESCAPED_SILENT_START}[^${ESCAPED_SILENT_START}${ESCAPED_SILENT_END}\n]+${ESCAPED_SILENT_END}`,
    `${ESCAPED_INVISIBLE_START}[^${ESCAPED_INVISIBLE_START}${ESCAPED_INVISIBLE_END}\n]+${ESCAPED_INVISIBLE_END}`,
    `${ESCAPED_IMPERCEPTIBLE_START}[^${ESCAPED_IMPERCEPTIBLE_START}${ESCAPED_IMPERCEPTIBLE_END}\n]+${ESCAPED_IMPERCEPTIBLE_END}`,
    ...thinkPatterns,
  ];

  const wrappers: (readonly [string, string, FormattedSpanKind])[] = [
    ...thinkPairs.map(p => [p.start, p.end, 'plain'] as const),
    ['**', '**', 'plain'],
    ['__', '__', 'plain'],
    ['~~', '~~', 'plain'],
    ['*', '*', 'action'],
    ['_', '_', 'action'],
    ['"', '"', 'quote'],
    ['\u201C', '\u201D', 'quote'],
    ['(', ')', 'plain'],
    ['[', ']', 'plain'],
    ['{', '}', 'plain'],
    [hideStartString, hideEndString, 'plain'],
    [silentStartString, silentEndString, 'plain'],
    [invisibleStartString, invisibleEndString, 'plain'],
    [imperceptibleStartString, imperceptibleEndString, 'plain'],
  ];

  const regex = new RegExp(`(${patternParts.join('|')})`, 'gu');
  formatSpanRegexCache = { key, regex, wrappers };
  return formatSpanRegexCache;
}

function parseFormattedSpan(rawSpan: string): FormattedSpan {
  const { wrappers } = getFormatSpanConfig();
  for (const [open, close, kind] of wrappers) {
    if (rawSpan.length > open.length + close.length && rawSpan.startsWith(open) && rawSpan.endsWith(close)) {
      return { openWrapper: open, innerText: rawSpan.slice(open.length, -close.length), closeWrapper: close, kind };
    }
  }
  return { openWrapper: '', innerText: rawSpan, closeWrapper: '', kind: 'plain' };
}

function tokenizeLineFormatSpans(line: string): FormattedSpan[] {
  if (!line) return [];
  const { regex } = getFormatSpanConfig();
  const spans: FormattedSpan[] = [];
  let lastIdx = 0;
  for (const match of line.matchAll(regex)) {
    const start = match.index ?? 0;
    if (start > lastIdx) {
      spans.push({ openWrapper: '', innerText: line.slice(lastIdx, start), closeWrapper: '', kind: 'plain' });
    }
    spans.push(parseFormattedSpan(match[0]));
    lastIdx = start + match[0].length;
  }
  if (lastIdx < line.length) {
    spans.push({ openWrapper: '', innerText: line.slice(lastIdx), closeWrapper: '', kind: 'plain' });
  }
  return spans;
}

let protectedSegmentRegexCache: { key: string; regex: RegExp } | null = null;

function getProtectedSegmentRegex(): RegExp {
  const thinkPairs = getModelThinkTokenPairs();
  const key: string = thinkPairs.map(p => `${p.start}\u0000${p.end}`).join('\u0001');
  const cached = protectedSegmentRegexCache;
  if (cached && cached.key === key) return cached.regex;

  const delimitedBlocks: [string, string][] = [
    [getSyntaxDelimiterPattern([toolCallStartString], 'toolCallStart'), getSyntaxDelimiterPattern([toolCallEndString], 'toolCallEnd')],
    [getSyntaxDelimiterPattern([toolResultStartString], 'toolResultStart'), getSyntaxDelimiterPattern([toolResultEndString], 'toolResultEnd')],
  ];

  const parts: string[] = [];
  for (const [start, end] of delimitedBlocks) {
    parts.push(`${start}[\\s\\S]*?(?:${end}|$)`);
  }
  parts.push(
    '```[\\s\\S]*?(?:```|$)',
    '`[^\n]+`',
    '\\{\\{[^{}\n]*\\}\\}',
    '(?:https?:\\/\\/|www\\.)[^\\s<>"\'`]+',
  );

  if (protectedSegmentRegexCache) clearRepetitionPruneCaches();
  const regex = new RegExp(parts.join('|'), 'gi');
  protectedSegmentRegexCache = { key, regex };
  return regex;
}

interface TextSegment {
  text: string;
  isProse: boolean;
}

function splitProtectedSegments(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let lastIdx = 0;
  for (const match of text.matchAll(getProtectedSegmentRegex())) {
    const start = match.index ?? 0;
    if (match[0].length === 0) continue;
    if (start > lastIdx) segments.push({ text: text.slice(lastIdx, start), isProse: true });
    segments.push({ text: match[0], isProse: false });
    lastIdx = start + match[0].length;
  }
  if (lastIdx < text.length) segments.push({ text: text.slice(lastIdx), isProse: true });
  return segments;
}

const ABBREVIATION_END_RE = /(?:^|[\s("'\u201C\u2018])(?:Mr|Mrs|Ms|Mx|Dr|Prof|Sr|Jr|St|Mt|Lt|Col|Gen|Capt|Sgt|Rev|vs|etc|approx|e\.g|i\.e|[A-Z])\.$/;

function splitSentencesKeepingDelimiters(text: string): string[] {
  const parts = text.split(INNER_SENTENCE_SPLIT_RE);
  for (let i = 0; i + 2 < parts.length;) {
    if (ABBREVIATION_END_RE.test(parts[i])) {
      parts.splice(i, 3, parts[i] + parts[i + 1] + parts[i + 2]);
    } else {
      i += 2;
    }
  }
  return parts;
}

// STOP FUCKING FIXING THIS! IF YOU TRY TO CHANGE THIS, THE FUCKING REST OF THE CODE WILL BREAK!
const CLAUSE_END_TOKEN_RE = new RegExp(`(?:[,;:\\u2014\\u2013]|--)["'\\u201D\\u2019)\\\\\\]}*_~${SPECIAL_MARKER_END_ESCAPED}]*$|^-$`, 'u');
const SENTENCE_TERMINAL_RE = new RegExp(`[.!?\\u2026\\u3002\\uFF01\\uFF1F]+["'\\u201D\\u2019)\\\\\\]}*_~${SPECIAL_MARKER_END_ESCAPED}]*$`, 'u');

function normalizeEchoToken(token: string): string {
  let cleaned = token.toLowerCase().replace(MARKUP_PUNCTUATION_RE, '');
  for (const { start, end } of getModelThinkTokenPairs()) {
    if (start) cleaned = cleaned.split(start.toLowerCase()).join('');
    if (end) cleaned = cleaned.split(end.toLowerCase()).join('');
  }
  return cleaned.replace(ECHO_WORD_EDGE_RE, '');
}

function getWrapperBalance(text: string): string {
  const count = (ch: string): number => (ch ? text.split(ch).length - 1 : 0);
  const thinkBalances = getModelThinkTokenPairs()
    .filter(p => p.start && p.end && p.start !== p.end)
    .map(p => count(p.start) - count(p.end));
  return [
    count('"') % 2,
    count('*') % 2,
    count('_') % 2,
    count('~~') % 2,
    count('\u201C') - count('\u201D'),
    count('(') - count(')'),
    count('[') - count(']'),
    count('{') - count('}'),
    count(hideStartString) - count(hideEndString),
    count(silentStartString) - count(silentEndString),
    count(invisibleStartString) - count(invisibleEndString),
    count(imperceptibleStartString) - count(imperceptibleEndString),
    ...thinkBalances,
  ].join(',');
}

function dropRepeatedClauses(
  sentence: string,
  tokens: RegExpMatchArray[],
  words: string[],
  wordTokenIndex: number[],
  seenPhrases: ReadonlySet<string>,
  phraseWords: number = ECHO_PHRASE_WORDS,
): string {
  if (words.length < phraseWords || seenPhrases.size === 0) return sentence;

  const coveredTokens = new Set<number>();
  for (let i = 0; i + phraseWords <= words.length; i++) {
    if (!seenPhrases.has(words.slice(i, i + phraseWords).join(' '))) continue;
    for (let j = i; j < i + phraseWords; j++) coveredTokens.add(wordTokenIndex[j]);
  }
  if (coveredTokens.size === 0) return sentence;

  const wordTokens = new Set(wordTokenIndex);
  const clauses: { start: number; end: number; words: number; covered: number }[] = [];
  let clause = { start: 0, end: 0, words: 0, covered: 0 };

  tokens.forEach((token, i) => {
    clause.end = i;
    if (wordTokens.has(i)) {
      clause.words++;
      if (coveredTokens.has(i)) clause.covered++;
    }
    if (i < tokens.length - 1 && CLAUSE_END_TOKEN_RE.test(token[0])) {
      clauses.push(clause);
      clause = { start: i + 1, end: i + 1, words: 0, covered: 0 };
    }
  });
  clauses.push(clause);

  const drop = clauses.map(c => c.words > 0 && c.covered / c.words >= CLAUSE_DROP_COVERAGE);
  for (let c = 1; c < clauses.length; c++) {
    if (clauses[c].words === 0) drop[c] = drop[c - 1];
  }
  if (!drop.some(Boolean)) return sentence;
  if (drop.every(Boolean)) return '';

  const tokenStart = (i: number): number => tokens[i].index ?? 0;
  const tokenEnd = (i: number): number => tokenStart(i) + tokens[i][0].length;

  let result = clauses
    .filter((_, c) => !drop[c])
    .map(c => sentence.slice(tokenStart(c.start), tokenEnd(c.end)))
    .join(' ');

  if (drop[drop.length - 1]) {
    const terminal = SENTENCE_TERMINAL_RE.exec(sentence.trimEnd())?.[0] ?? '';
    result = result.replace(/[\s,;:\u2014\u2013-]+$/u, '') + terminal;
  }
  if (drop[0]) {
    result = result.replace(/^[\s,;:\u2014\u2013-]+/u, '');
    if (/^\P{L}*\p{Lu}/u.test(sentence)) {
      result = result.replace(/^(\P{L}*)(\p{Ll})/u, (_m, before: string, letter: string) => before + letter.toUpperCase());
    }
  }

  return getWrapperBalance(result) === getWrapperBalance(sentence) ? result : sentence;
}

function processSentence(
  sentence: string,
  kind: FormattedSpanKind,
  state: RepetitionPruneState,
  speakerKey: string,
  prune: boolean,
): string {
  const shingles = extractSingleSentenceShingles(sentence);
  let isDuplicate = false;

  if (shingles.size > 0) {
    if (prune) {
      for (const seen of state.seenSentenceShingles) {
        if (calculateShingleJaccard(shingles, seen) > SENTENCE_DUPLICATE_JACCARD) {
          isDuplicate = true;
          break;
        }
      }
    }
    state.seenSentenceShingles.push(shingles);
  } else if (kind === 'action') {
    const normalized = splitIntoWords(sentence, true).filter(Boolean).join(' ');
    if (normalized) {
      const key = `${speakerKey}\u0000${normalized}`;
      if (prune && state.seenShortActions.has(key)) isDuplicate = true;
      state.seenShortActions.add(key);
    }
  }

  if (SPACELESS_SCRIPT_RE.test(sentence)) {
    for (const phrase of collectEchoPhrases(toEchoWords(sentence))) state.seenEchoPhrases.add(phrase);
    return isDuplicate ? '' : sentence;
  }

  const tokens = Array.from(sentence.matchAll(/\S+/g));
  const words: string[] = [];
  const wordTokenIndex: number[] = [];
  tokens.forEach((token, i) => {
    const word = normalizeEchoToken(token[0]);
    if (word) {
      words.push(word);
      wordTokenIndex.push(i);
    }
  });

  let result = sentence;
  if (prune) {
    const trimmed = dropRepeatedClauses(sentence, tokens, words, wordTokenIndex, state.seenEchoPhrases);
    if (isDuplicate) {
      const keptWords = trimmed.split(/\s+/).filter(token => normalizeEchoToken(token)).length;
      result = trimmed !== sentence && keptWords >= MIN_WORDS_KEPT_FROM_DUPLICATE ? trimmed : '';
    } else {
      result = trimmed;
    }
  }

  for (const phrase of collectEchoPhrases(words)) state.seenEchoPhrases.add(phrase);
  return result;
}

type SentenceHandler = (sentence: string, kind: FormattedSpanKind) => string;

function processSpanText(
  innerText: string,
  kind: FormattedSpanKind,
  handleSentence: SentenceHandler,
): { text: string; changed: boolean } {
  const core = innerText.trim();
  const lead = innerText.slice(0, innerText.indexOf(core));
  const trail = innerText.slice(lead.length + core.length);
  const parts = splitSentencesKeepingDelimiters(core);
  let changed = false;
  const kept: string[] = [];

  for (let i = 0; i < parts.length; i += 2) {
    const sentence = parts[i] ?? '';
    const delimiter = parts[i + 1] ?? '';
    if (!sentence.trim()) {
      kept.push(sentence + delimiter);
      continue;
    }
    const result = handleSentence(sentence, kind);
    if (result !== sentence) changed = true;
    if (result) kept.push(result + delimiter);
  }

  if (!changed) return { text: innerText, changed: false };
  const rebuilt = kept.join('').trim();
  return { text: rebuilt ? `${lead}${rebuilt}${trail}` : '', changed: true };
}

const REMOVED_SPAN = '\u0000';

function processProseSegment(
  segment: string,
  handleSentence: SentenceHandler,
): { text: string; changed: boolean } {
  let changed = false;
  const lines = segment.split('\n').map((line): string | null => {
    if (!line.trim()) return line;
    let lineChanged = false;
    const pieces = tokenizeLineFormatSpans(line).map(span => {
      const raw = `${span.openWrapper}${span.innerText}${span.closeWrapper}`;
      if (!span.innerText.trim()) return raw;
      const result = processSpanText(span.innerText, span.kind, handleSentence);
      if (!result.changed) return raw;
      lineChanged = true;
      return result.text ? `${span.openWrapper}${result.text}${span.closeWrapper}` : REMOVED_SPAN;
    });
    if (!lineChanged) return line;
    changed = true;
    const indent = /^[ \t]*/.exec(line)?.[0] ?? '';
    const rebuilt = pieces.join('')
      .replace(/^[ \t]*\u0000[\s,;:\u2014\u2013-]*/u, '')
      .replace(/[ \t]*\u0000[ \t]*$/u, '')
      .replace(/[ \t]*\u0000[ \t]*(?=[,.!?;:\u2026])/gu, '')
      .replace(/[ \t]*\u0000[ \t]*/gu, ' ')
      .trimEnd();
    return rebuilt.trim() ? `${indent}${rebuilt.trimStart()}` : null;
  });

  if (!changed) return { text: segment, changed: false };
  const text = lines
    .filter((line): line is string => line !== null)
    .join('\n')
    .replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, '\n\n');
  return { text, changed: true };
}

function getFirstNonEmptySpan(text: string): string | null {
  for (const line of text.split('\n')) {
    for (const span of tokenizeLineFormatSpans(line)) {
      if (span.innerText.trim()) return `${span.openWrapper}${span.innerText.trim()}${span.closeWrapper}`;
    }
  }
  return null;
}

export function recordRepetitionSources(text: string, state: RepetitionPruneState, speakerKey = ''): void {
  if (!text) return;
  for (const segment of splitProtectedSegments(text)) {
    if (segment.isProse) {
      processProseSegment(segment.text, (sentence, kind) => processSentence(sentence, kind, state, speakerKey, false));
    }
  }
}

export function pruneRepeatingSentencesAndPhrases(
  text: string,
  state: RepetitionPruneState,
  allowEmptyResult = false,
  speakerKey = '',
): string {
  return pruneProseSentences(
    text,
    (sentence, kind) => processSentence(sentence, kind, state, speakerKey, true),
    allowEmptyResult,
  );
}

function pruneProseSentences(
  text: string,
  handleSentence: SentenceHandler,
  allowEmptyResult = false,
): string {
  if (!text) return text;
  const segments = splitProtectedSegments(text);
  let changed = false;
  const output = segments.map(segment => {
    if (!segment.isProse) return segment.text;
    const result = processProseSegment(segment.text, handleSentence);
    if (result.changed) changed = true;
    return result.text;
  });
  if (!changed) return text;

  const proseLeft = segments.some((segment, i) => segment.isProse && output[i].trim().length > 0);
  if (!proseLeft && !allowEmptyResult) {
    const firstIdx = segments.findIndex(segment => segment.isProse && segment.text.trim().length > 0);
    const firstSpan = firstIdx === -1 ? null : getFirstNonEmptySpan(segments[firstIdx].text);
    if (firstSpan) {
      const lead = /^\s*/.exec(segments[firstIdx].text)?.[0] ?? '';
      output[firstIdx] = `${lead}${firstSpan}`;
    }
  }
  return output.join('').trim();
}

export interface RepetitionStreamEntry {
  id: string;
  versionKey: string;
  speakerKey: string;
  locationId: string;
  text: string;
}

const repetitionFingerprintCache = new Map<string, RepetitionPruneState>();
const prunedReplyTextCache = new Map<string, string>();
const phrasePatternFingerprintCache = new Map<string, Set<string>>();
const prunedPhrasePatternTextCache = new Map<string, string>();

function clearRepetitionPruneCaches(): void {
  repetitionFingerprintCache.clear();
  prunedReplyTextCache.clear();
  phrasePatternFingerprintCache.clear();
  prunedPhrasePatternTextCache.clear();
}

function rememberInCache<T>(cache: Map<string, T>, key: string, value: T): T {
  if (cache.size >= repetitionPruneCacheCapacity) cache.clear();
  cache.set(key, value);
  return value;
}

function getRepetitionFingerprint(entry: RepetitionStreamEntry): RepetitionPruneState {
  const key = `${entry.versionKey}\u0000${entry.speakerKey}`;
  const cached = repetitionFingerprintCache.get(key);
  if (cached) return cached;
  const state = createEmptyRepetitionPruneState();
  recordRepetitionSources(entry.text, state, entry.speakerKey);
  return rememberInCache(repetitionFingerprintCache, key, state);
}

function mergeRepetitionFingerprints(fingerprints: RepetitionPruneState[]): RepetitionPruneState {
  const state = createEmptyRepetitionPruneState();
  for (const fingerprint of fingerprints) {
    state.seenSentenceShingles.push(...fingerprint.seenSentenceShingles);
    for (const key of fingerprint.seenShortActions) state.seenShortActions.add(key);
    for (const phrase of fingerprint.seenEchoPhrases) state.seenEchoPhrases.add(phrase);
  }
  return state;
}

export function pruneRepetitionStream(
  stream: readonly RepetitionStreamEntry[],
  targetIds: ReadonlySet<string>,
): Map<string, string> {
  getProtectedSegmentRegex();
  repetitionPruneCacheCapacity = Math.max(REPETITION_PRUNE_CACHE_LIMIT, stream.length * 2);
  const changedTexts = new Map<string, string>();
  const seenByLocation = new Map<string, RepetitionStreamEntry[]>();

  for (const entry of stream) {
    let earlier = seenByLocation.get(entry.locationId);
    if (!earlier) seenByLocation.set(entry.locationId, (earlier = []));
    const sources = earlier.slice(-REPETITION_PRUNE_LOOKBACK);
    earlier.push(entry);

    if (!targetIds.has(entry.id) || !entry.text) continue;

    const cacheKey = [entry.versionKey, entry.speakerKey, ...sources.map(s => s.versionKey)].join('\u0000');
    let pruned = prunedReplyTextCache.get(cacheKey);
    if (pruned === undefined) {
      const state = mergeRepetitionFingerprints(sources.map(getRepetitionFingerprint));
      pruned = rememberInCache(
        prunedReplyTextCache,
        cacheKey,
        pruneRepeatingSentencesAndPhrases(entry.text, state, false, entry.speakerKey),
      );
    }
    if (pruned !== entry.text) changedTexts.set(entry.id, pruned);
  }
  return changedTexts;
}

const PHRASE_PATTERN_WORDS = 4;
const PHRASE_PATTERN_MAX_USES = 3;
const PHRASE_PATTERN_LOOKBACK = REPETITION_PRUNE_LOOKBACK;

function tokenizeSentenceWords(sentence: string): {
  tokens: RegExpMatchArray[];
  words: string[];
  wordTokenIndex: number[];
} {
  const tokens = Array.from(sentence.matchAll(/\S+/g));
  const words: string[] = [];
  const wordTokenIndex: number[] = [];
  tokens.forEach((token, i) => {
    const word = normalizeEchoToken(token[0]);
    if (word) {
      words.push(word);
      wordTokenIndex.push(i);
    }
  });
  return { tokens, words, wordTokenIndex };
}

function collectPhrasePatterns(text: string): Set<string> {
  const phrases = new Set<string>();
  if (!text) return phrases;
  const collect: SentenceHandler = sentence => {
    if (SPACELESS_SCRIPT_RE.test(sentence)) return sentence;
    const { words } = tokenizeSentenceWords(sentence);
    for (let i = 0; i + PHRASE_PATTERN_WORDS <= words.length; i++) {
      phrases.add(words.slice(i, i + PHRASE_PATTERN_WORDS).join(' '));
    }
    return sentence;
  };
  for (const segment of splitProtectedSegments(text)) {
    if (segment.isProse) processProseSegment(segment.text, collect);
  }
  return phrases;
}

function getPhrasePatternFingerprint(entry: RepetitionStreamEntry): ReadonlySet<string> {
  const cached = phrasePatternFingerprintCache.get(entry.versionKey);
  if (cached) return cached;
  return rememberInCache(phrasePatternFingerprintCache, entry.versionKey, collectPhrasePatterns(entry.text));
}

export interface PhrasePatternExemptions {
  key: string;
  phrases: ReadonlySet<string>;
}

const phrasePatternExemptionCache = new Map<string, ReadonlySet<string>>();
const PHRASE_PATTERN_EXEMPTION_CACHE_LIMIT = 64;

function fingerprintText(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${(hash >>> 0).toString(36)}:${text.length}`;
}

export function getPhrasePatternExemptions(prompts: readonly string[]): PhrasePatternExemptions {
  const text = prompts.filter(prompt => !!prompt).join('\n');
  const key = fingerprintText(text);
  let phrases = phrasePatternExemptionCache.get(key);
  if (!phrases) {
    const words = text.split(/\s+/).map(normalizeEchoToken).filter(word => word.length > 0);
    const found = new Set<string>();
    for (let i = 0; i + PHRASE_PATTERN_WORDS <= words.length; i++) {
      found.add(words.slice(i, i + PHRASE_PATTERN_WORDS).join(' '));
    }
    if (phrasePatternExemptionCache.size >= PHRASE_PATTERN_EXEMPTION_CACHE_LIMIT) phrasePatternExemptionCache.clear();
    phrasePatternExemptionCache.set(key, found);
    phrases = found;
  }
  return { key, phrases };
}

function findBlockedPhrases(
  sources: readonly RepetitionStreamEntry[],
  speakerKey: string,
  exempt: ReadonlySet<string>,
): Set<string> {
  const blocked = new Set<string>();
  if (sources.length < PHRASE_PATTERN_MAX_USES) return blocked;

  const totalUses = new Map<string, number>();
  const ownUses = new Map<string, number>();
  const owner = new Map<string, string>();

  for (const source of sources) {
    const isOwn = source.speakerKey === speakerKey;
    for (const phrase of getPhrasePatternFingerprint(source)) {
      totalUses.set(phrase, (totalUses.get(phrase) ?? 0) + 1);
      if (!owner.has(phrase)) owner.set(phrase, source.speakerKey);
      if (isOwn) ownUses.set(phrase, (ownUses.get(phrase) ?? 0) + 1);
    }
  }

  for (const [phrase, total] of totalUses) {
    if (exempt.has(phrase)) continue;
    const uses = owner.get(phrase) === speakerKey ? (ownUses.get(phrase) ?? 0) : total;
    if (uses >= PHRASE_PATTERN_MAX_USES) blocked.add(phrase);
  }
  return blocked;
}

function prunePhrasePatterns(text: string, blocked: ReadonlySet<string>): string {
  if (blocked.size === 0) return text;
  return pruneProseSentences(text, sentence => {
    if (SPACELESS_SCRIPT_RE.test(sentence)) return sentence;
    const { tokens, words, wordTokenIndex } = tokenizeSentenceWords(sentence);
    return dropRepeatedClauses(sentence, tokens, words, wordTokenIndex, blocked, PHRASE_PATTERN_WORDS);
  });
}

export function prunePhrasePatternStream(
  stream: readonly RepetitionStreamEntry[],
  targetIds: ReadonlySet<string>,
  exemptions: PhrasePatternExemptions,
  inputTexts: ReadonlyMap<string, string> = new Map<string, string>(),
): Map<string, string> {
  getProtectedSegmentRegex();
  repetitionPruneCacheCapacity = Math.max(REPETITION_PRUNE_CACHE_LIMIT, stream.length * 2);
  const changedTexts = new Map<string, string>();
  const seenByLocation = new Map<string, RepetitionStreamEntry[]>();

  for (const entry of stream) {
    let earlier = seenByLocation.get(entry.locationId);
    if (!earlier) seenByLocation.set(entry.locationId, (earlier = []));
    const sources = earlier.slice(-PHRASE_PATTERN_LOOKBACK);
    earlier.push(entry);

    if (!targetIds.has(entry.id) || !entry.text) continue;

    const input = inputTexts.get(entry.id) ?? entry.text;
    const cacheKey = [
      exemptions.key,
      input.length,
      entry.versionKey,
      entry.speakerKey,
      ...sources.map(s => s.versionKey),
    ].join('\u0000');

    let pruned = prunedPhrasePatternTextCache.get(cacheKey);
    if (pruned === undefined) {
      const blocked = findBlockedPhrases(sources, entry.speakerKey, exemptions.phrases);
      pruned = rememberInCache(prunedPhrasePatternTextCache, cacheKey, prunePhrasePatterns(input, blocked));
    }
    if (pruned !== entry.text) changedTexts.set(entry.id, pruned);
  }
  return changedTexts;
}
