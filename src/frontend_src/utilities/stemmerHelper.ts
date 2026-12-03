// src/frontend_src/utilities/stemmerHelper.ts

export const STOP_STEMS = new Set([
    'he', 'she', 'they', 'i', 'you', 'we', 'it', 'him', 'her', 'them', 'me', 'us',
    'say', 'ask', 'repl', 'whisper', 'mut', 'shout', 'yell', 'think', 'respond',
    'answer', 'call', 'cri', 'exclaim', 'murmur', 'mumbl', 'state', 'remark',
    'comment', 'not', 'observ', 'mention', 'add', 'continu', 'be', 'have', 'do',
    'will', 'would', 'could', 'should', 'can', 'may', 'might', 'must', 'in', 'on',
    'at', 'to', 'from', 'with', 'by', 'for', 'of', 'the', 'a', 'an', 'and', 'but',
    'or', 'so', 'if', 'then', 'than', 'this', 'that', 'these', 'those', 'here',
    'there', 'when', 'where', 'how', 'what', 'which', 'who', 'whom', 'my', 'your',
    'hi', 'our', 'their',
]);

// Comprehensive set of dialogue tag stems and their common 4-letter variants
export const DIALOGUE_STEMS = new Set([
    'say', 'said', 'ask', 'asked', 'repl', 'reply', 'replied', 'whisper', 'whispered',
    'shout', 'shouted', 'yell', 'yelled', 'think', 'thought', 'respond', 'responded',
    'answer', 'answered', 'call', 'called', 'cri', 'cried', 'cry', 'exclaim', 'exclaimed',
    'murmur', 'murmured', 'mumbl', 'mumbled', 'state', 'stated', 'remark', 'remarked',
    'comment', 'commented', 'observ', 'observed', 'mention', 'mentioned', 'sigh', 'sighed',
    'gasp', 'gasped', 'mut', 'mutter', 'muttered', 'add', 'added', 'continu', 'continued',
]);

// Fast movement/pacing stems (matches both adjectives and -ly adverbs via stemWord, e.g. quick/quickly -> quick)
export const FAST_PACING_STEMS = new Set([
    'quick', 'swift', 'brief', 'hurri', 'hurry', 'rapid', 'sudden', 'abrupt',
    'instant', 'hasti', 'hasty', 'brisk', 'frantic', 'sharp', 'deft', 'nimbl',
    'fleet', 'prompt', 'immediat', 'fast', 'dart', 'rush', 'dash', 'bolt', 'snap',
]);

// Slow movement/pacing stems (matches both adjectives and -ly adverbs via stemWord, e.g. slow/slowly -> slow)
export const SLOW_PACING_STEMS = new Set([
    'slow', 'sluggish', 'gradual', 'leisur', 'hesitant', 'hesitat', 'care', 'careful',
    'lazi', 'lazy', 'cautious', 'deliberat', 'linger', 'steadi', 'steady', 'gentl',
    'weari', 'weary', 'heavi', 'heavy', 'reluctant', 'aimless', 'calm', 'patient',
]);

// Audio/acoustic stems
export const AUDIO_ACTION_STEMS = new Set([
    'loud', 'soft', 'quiet', 'silent', 'noisi', 'noisy', 'faint', 'hoars',
    'breathless', 'audibl', 'boom', 'echo', 'muffl', 'raspi', 'raspy', 'shrill',
    'resonant', 'groan', 'laugh', 'chuckl', 'giggl', 'sob', 'deafen', 'clap',
    'slam', 'knock', 'ring', 'creak', 'rustl', 'footstep',
]);

export function stemWord(word: string): string {
    let w = word.toLowerCase();
    if (w.length < 3) return w;
    if (w.endsWith('ies') && w.length > 4) w = `${w.slice(0, -3)}y`;
    else if (w.endsWith('es') && w.length > 3) w = w.slice(0, -2);
    else if (w.endsWith('s') && w.length > 3) w = w.slice(0, -1);
    if (w.endsWith('ing') && w.length > 4) { w = w.slice(0, -3); if (w.endsWith('e')) w = w.slice(0, -1); }
    else if (w.endsWith('ed') && w.length > 4) { w = w.slice(0, -2); if (w.endsWith('e')) w = w.slice(0, -1); }
    else if (w.endsWith('ly') && w.length > 4) { w = w.slice(0, -2); }
    if (w.endsWith('bb') || w.endsWith('dd') || w.endsWith('ff') || w.endsWith('gg') || w.endsWith('mm') || w.endsWith('nn') || w.endsWith('pp') || w.endsWith('rr') || w.endsWith('tt')) w = w.slice(0, -1);
    if (w.endsWith('tion') && w.length > 5) w = w.slice(0, -4);
    else if (w.endsWith('ness') && w.length > 5) w = w.slice(0, -4);
    else if (w.endsWith('ment') && w.length > 5) w = w.slice(0, -4);
    else if (w.endsWith('ful') && w.length > 4) w = w.slice(0, -3);
    else if (w.endsWith('able') && w.length > 5) w = w.slice(0, -4);
    return w;
}

export function getStemmedWords(text: string): string[] {
    return text
        .toLowerCase()
        .replace(/[*_~"()[\]{}.,!;:]/g, ' ')
        .replace(/\s+/g, ' ')
        .split(' ')
        .filter(w => w.length > 2)
        .map(stemWord);
}

export function getStemmedContentWords(text: string): string[] {
    return getStemmedWords(text).filter(w => !STOP_STEMS.has(w));
}