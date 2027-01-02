// src/frontend_src/utilities/nameDetection.ts

import type { Character, TextMessage } from '../types';
import { sanitizeToolSyntax, sanitizeThinkingSyntax } from './promptSyntax';

// A name is unlocked only by explicit evidence: a self-introduction, someone
// addressing or introducing the character, or a confirmed answer/guess.
// Merely mentioning a name is not evidence.

const RECENT_MESSAGE_WINDOW = 6;

interface Utterance {
    speakerId: string;
    text: string;
}

// ─── Patterns ─────────────────────────────────────────────────────
// "§" stands for the name being tested (see `toSentences`).

// What may follow a name. Rejects "I'm Nilou's friend" and "that's silver wolf fur".
const END = String.raw`(?=\s*(?:[.,!?;:…"()–—]|-\s|$|(?:and|but|though|from|by the way)\b))`;
const TITLE = String.raw`(?:(?:mr|mrs|ms|miss|master|lady|lord|dr)\.? )?`;

const pattern = (source: string): RegExp => new RegExp(source, 'iu');

// Said by the character about themselves.
const SELF_INTRODUCTION = [
    pattern(String.raw`\b(?:i am|i'm|im|it's|it is|this is)(?: just)? §${END}`),
    pattern(String.raw`\b(?:it's|it is) me,? §${END}`),
    pattern(String.raw`\b(?:my name is|my name's|the name is|the name's|name's) §${END}`),
    pattern(String.raw`(?<!\b(?:don't|never|not) )\bcall me §${END}`),
    pattern(String.raw`\b(?:i go by|(?:i am|i'm) (?:known as|called)) §${END}`),
    pattern(String.raw`^\W*(?:(?:hey|hi|hello|yo),? )?§ here${END}`),
    pattern(String.raw`§(?:'s| is) (?:my|the) name\b`),
];

// Said by someone else, using the name for the character.
const ADDRESS_OR_INTRODUCTION = [
    pattern(String.raw`^["'(]*${TITLE}§\s*[,!]`),                       // "Nilou, wait."
    pattern(String.raw`,\s*${TITLE}§["')]*[.!?]*["')]*$`),              // "Thanks, Nilou."
    pattern(String.raw`\b(?:hey|hi|hello|yo|greetings|thanks|thank you|sorry|excuse me|wait|listen),? ${TITLE}§${END}`),
    pattern(String.raw`\b(?:this is|that's|that is|meet|(?:his|her|their) name is|(?:his|her|their) name's) §${END}`),
    pattern(String.raw`\b(?:you're|you are|your name is|your name's) §${END}`),
];

// Said by someone else, but unsure. Needs the character's confirmation.
const GUESS = [
    pattern(String.raw`^["'(]*§\s*\?`),
    pattern(String.raw`\b(?:(?:are|r|aren't|were|weren't) (?:you|u)|could you be|is (?:this|that|it)(?: you,?)?) §.*\?`),
    pattern(String.raw`\b(?:you're|you are|youre|ur|u r|your name is|your name's) §.*\?`),
    pattern(String.raw`§,? (?:right|correct|is it|isn't it|was it|wasn't it|yes|yeah|huh|eh|no)\s*\?`),
    pattern(String.raw`\b(?:you must be|i thought you were|you look like) §${END}`),
];

const CONFIRMATION = /^["'(]*(?:yes|yeah|yea|yep|yup|correct|indeed|exactly|precisely|that's (?:me|right|correct|my name)|that is (?:me|right|correct)|it's me|it is me|the one and only|in the flesh|you got it|i am(?=\s*(?:[.!,]|$)))(?![\p{L}\p{N}])(?!\s*\?)/iu;
const NEGATION = /\b(?:no|not|nope|nah|wrong|incorrect|isn't)\b/i;

const ASKS_FOR_NAME = /\b(?:what(?:'s| is) (?:your|ur) name|who (?:are you|might you be|is this)|(?:tell me|may i (?:have|know|ask)) your name|what (?:should|can|do|may) i call you|and you are\s*\?|your name\s*\?)/i;
const OFFERS_NAME = /\b(?:(?:do|would) you (?:want|like) to (?:know|hear) my name|(?:shall|should|can|may) i (?:tell|give) you my name)\b/i;
const BARE_NAME = /^["'(]*(?:(?:it's|it is|i'm|i am|just|the name's) )?§["')]*[.!]*$/i;
const HYPOTHETICAL_OR_QUESTION = /^(?:if\b|(?:do|does|did|is|am|are|what|why|who|how|would|could|can|will|should|have|has)\b.*\?$)/i;

// ─── Text Preparation ─────────────────────────────────────────────

function cleanText(text: string): string {
    return text
        // Put a leading *stage direction* on its own line
        .replace(/(^|[.!?…"\n]\s*)\*([^*\n]+)\*/g, '$1$2\n')
        .replace(/[*_~`]+/g, ' ')
        .replace(/[\u2018\u2019\u201B]/g, "'")
        .replace(/[\u201C\u201D\u201F]/g, '"')
        .replace(/§/g, ' ')
        .replace(/[^\S\n]+/g, ' ')
        .trim();
}

// What others can perceive. Reasoning and tool calls can't reveal a name.
function observableText(text: string, message?: TextMessage): string {
    return sanitizeToolSyntax(sanitizeThinkingSyntax(text), message?.toolExecutionResults, true);
}

// The name is replaced before splitting, so "Dr. Ratio" survives the split.
function toSentences(text: string, nameRegex: RegExp): string[] {
    return cleanText(text)
        .replace(nameRegex, '§')
        .split(/\n+|(?<=[.!?…]["')]?)(?<!\b(?:mr|mrs|ms|dr)\.)\s+/i)
        .map((sentence) => sentence.trim())
        .filter(Boolean);
}

// ─── Logic Helpers ────────────────────────────────────────────────

const matchesAny = (text: string, patterns: RegExp[]): boolean =>
    patterns.some((p) => p.test(text));

function getAllNameVariants(character: Character): string[] {
    const variants = new Map<string, string>();
    for (const name of [character.name, ...(character.aliases ?? [])]) {
        const trimmed = name?.trim();
        if (trimmed) variants.set(trimmed.toLowerCase(), trimmed);
    }
    return [...variants.values()];
}

function isNameRevealed(characterId: string, name: string, messages: Utterance[]): boolean {
    const escaped = cleanText(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!escaped) return false;
    // Unicode-aware word boundaries, so accented and non-Latin names work
    const nameRegex = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'giu');

    let guessed = false;       // Someone asked "Are you X?"
    let nameExpected = false;  // The character was asked, or offered, their name

    for (const { speakerId, text } of messages) {
        const sentences = toSentences(text, nameRegex);

        if (speakerId === characterId) {
            const introduced = sentences.some(
                (s) => !HYPOTHETICAL_OR_QUESTION.test(s) && matchesAny(s, SELF_INTRODUCTION),
            );
            const answered = nameExpected && sentences.some((s) => BARE_NAME.test(s));
            const confirmed = guessed
                && sentences.some((s) => CONFIRMATION.test(s))
                && !sentences.some((s) => NEGATION.test(s));
            if (introduced || answered || confirmed) return true;

            // A guess or question only applies to the character's next reply
            guessed = false;
            nameExpected = sentences.some((s) => OFFERS_NAME.test(s));
        } else {
            for (const sentence of sentences) {
                if (matchesAny(sentence, GUESS)) guessed = true;
                else if (matchesAny(sentence, ADDRESS_OR_INTRODUCTION)) return true;
                if (ASKS_FOR_NAME.test(sentence)) nameExpected = true;
            }
        }
    }

    return false;
}

/**
 * Adds the character's own names. Use it for prompts and tools, not for the
 * record stored on a message, where an own name means "has revealed it".
 */
export function withOwnNames(
    knownNames: Record<string, Record<string, boolean>>,
    character: Character,
): Record<string, Record<string, boolean>> {
    const ownNames = Object.fromEntries(getAllNameVariants(character).map((name) => [name, true]));
    return { ...knownNames, [character.id]: { ...knownNames[character.id], ...ownNames } };
}

// ─── Main Detection Function ──────────────────────────────────────

/**
 * Returns the names `authorCharacter` has learned: stored knowledge plus any
 * reveal in the recent messages. The author's own name appears only once they
 * have actually revealed it. `currentMessageText` is assumed to be theirs.
 */
export function detectName(
    authorCharacter: Character,
    filteredMessages: TextMessage[],
    currentMessageText?: string,
): Record<string, Record<string, boolean>> {
    const result: Record<string, Record<string, boolean>> = {};

    const unlockName = (charId: string, nameVariant: string) => {
        if (!charId || !nameVariant) return;
        (result[charId] ??= {})[nameVariant] = true;
    };

    // 1. Carry over what the author already knew
    for (const [charId, names] of Object.entries(authorCharacter.knownCharacterNames ?? {})) {
        for (const name of names) unlockName(charId, name);
    }
    for (const msg of filteredMessages) {
        if (msg.character?.id !== authorCharacter.id) continue;
        for (const [charId, nameMap] of Object.entries(msg.knownCharacterNames ?? {})) {
            for (const [name, isKnown] of Object.entries(nameMap)) {
                if (isKnown) unlockName(charId, name);
            }
        }
    }

    // 2. Look for new reveals in the recent conversation
    const messages: Utterance[] = filteredMessages
        .slice(-RECENT_MESSAGE_WINDOW)
        .map((m) => ({ speakerId: m.character?.id ?? '', text: observableText(m.text ?? '', m) }));
    if (currentMessageText && currentMessageText !== filteredMessages[filteredMessages.length - 1]?.text) {
        messages.push({ speakerId: authorCharacter.id, text: observableText(currentMessageText) });
    }

    const characters = new Map<string, Character>([[authorCharacter.id, authorCharacter]]);
    for (const msg of filteredMessages) {
        if (msg.character) characters.set(msg.character.id, msg.character);
    }

    for (const [charId, character] of characters) {
        for (const name of getAllNameVariants(character)) {
            if (isNameRevealed(charId, name, messages)) unlockName(charId, name);
        }
    }

    return result;
}