// src/frontend_src/utilities/characterLogic.ts

import type {
    Character,
    InteractionData,
    HistoryMessage,
    Profile,
    tool,
    ChatMessage,
    WhisperMessage,
} from "../types";
import { defaultCharacterTools } from "../dictionaries/defaults";
import { characterExternalTextMessageTypes } from "../dictionaries/messageTypes";
import { getModelThinkTokenPairs } from "../dictionaries/modelTemplates";
import {
    toolCallStartString,
    toolCallEndString,
    toolResultStartString,
    toolResultEndString,
    draftStartString,
    draftEndString,
    hideStartString,
    hideEndString,
    silentStartString,
    silentEndString,
    imperceptibleStartString,
    imperceptibleEndString,
} from "../dictionaries/stringList";
import { findLatestMessage } from "./messageLogic";
import {
    getPerspectiveMessageHistory,
    normalizeTimelineId,
    getMaxCharacterTimelineId,
} from "./timelineLogic";
import { traverseStochasticGraph, type StochasticGraphNode } from "./graphLogic";

// ─── Local Acyclic Weighted Sampler ─────────────────────────────────────────

function sampleByWeight<T>(pool: { item: T; weight: number }[]): T | null {
    if (pool.length === 0) return null;

    const cleanWeights = pool.map(e =>
        typeof e.weight !== "number" || Number.isNaN(e.weight) || e.weight <= 0 ? 0 : e.weight,
    );

    const infiniteIndices: number[] = [];
    for (let i = 0; i < cleanWeights.length; i++) {
        if (cleanWeights[i] === Number.POSITIVE_INFINITY) {
            infiniteIndices.push(i);
        }
    }
    if (infiniteIndices.length > 0) {
        return pool[infiniteIndices[Math.floor(Math.random() * infiniteIndices.length)]].item;
    }

    let weights = cleanWeights;
    let totalWeight = weights.reduce((sum, w) => sum + w, 0);

    if (!Number.isFinite(totalWeight)) {
        const maxW = Math.max(...weights);
        weights = weights.map(w => w / maxW);
        totalWeight = weights.reduce((sum, w) => sum + w, 0);
    }

    if (totalWeight <= 0) return null;

    let roll = Math.random() * totalWeight;
    for (let i = 0; i < pool.length; i++) {
        if (weights[i] <= 0) continue;
        roll -= weights[i];
        if (roll <= 0) return pool[i].item;
    }

    for (let i = pool.length - 1; i >= 0; i--) {
        if (weights[i] > 0) return pool[i].item;
    }
    return null;
}

// ─── Observable Text Sanitizer for Perceived Name Mentions ──────────────────

function escapeRegexLiteral(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripDelimitedSpan(text: string, start: string, end: string): string {
    if (!start || !end || (!text.includes(start) && !text.includes(end))) {
        return text;
    }
    const s = escapeRegexLiteral(start);
    const e = escapeRegexLiteral(end);
    const balanced =
        start.length === 1 && end.length === 1
            ? new RegExp(`${s}[^${s}${e}]*${e}`, "g")
            : new RegExp(`${s}(?:(?!${s}|${e})[\\s\\S])*${e}`, "g");
    let current = text;
    let prev: string;
    do {
        prev = current;
        current = current.replace(balanced, " ");
    } while (current !== prev);

    return current.replace(new RegExp(`${s}[\\s\\S]*$`), " ");
}

let cachedThinkRegex: { key: string; regex: RegExp } | null = null;

function getObservableThinkStripRegex(): RegExp {
    const pairs = getModelThinkTokenPairs().filter(p => p.start && p.end);
    const key = pairs.map(p => `${p.start}\u0000${p.end}`).join("\u0001");
    if (cachedThinkRegex && cachedThinkRegex.key === key) {
        return cachedThinkRegex.regex;
    }
    const patterns = [
        `<think>[\\s\\S]*?(?:<\\/think>|$)`,
        ...pairs.map(p => `${escapeRegexLiteral(p.start)}[\\s\\S]*?(?:${escapeRegexLiteral(p.end)}|$)`),
    ];
    const regex = new RegExp(`(?:${patterns.join("|")})`, "gi");
    cachedThinkRegex = { key, regex };
    return regex;
}

function extractPerceptibleTextForNameCheck(msg: ChatMessage | WhisperMessage): string {
    let text = msg.text || "";
    if (!text) return "";

    text = stripDelimitedSpan(text, draftStartString, draftEndString);

    if (msg.messageType === "chat" && msg.toolExecutionResults?.length) {
        for (const res of msg.toolExecutionResults) {
            if (res.rawMatch && text.includes(res.rawMatch)) {
                text = text.replace(res.rawMatch, () => " ");
            }
        }
    }

    text = text.replace(getObservableThinkStripRegex(), " ");
    text = stripDelimitedSpan(text, toolCallStartString, toolCallEndString);
    text = stripDelimitedSpan(text, toolResultStartString, toolResultEndString);
    text = stripDelimitedSpan(text, hideStartString, hideEndString);
    text = stripDelimitedSpan(text, silentStartString, silentEndString);
    text = stripDelimitedSpan(text, imperceptibleStartString, imperceptibleEndString);

    return text;
}

const CJK_CHAR_REGEX = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const WORD_CHAR_REGEX = /[\p{L}\p{N}_]/u;

const IGNORED_NAME_PART_STOPWORDS: ReadonlySet<string> = new Set([
    "the",
    "of",
    "and",
    "de",
    "da",
    "di",
    "du",
    "la",
    "le",
    "el",
    "al",
    "von",
    "van",
    "bin",
    "binti",
    "mr",
    "ms",
    "mrs",
    "dr",
    "prof",
    "sir",
    "lady",
    "lord",
    "saint",
    "st",
]);

function isSpacedScriptWordChar(ch: string | undefined): boolean {
    if (!ch) return false;
    return WORD_CHAR_REGEX.test(ch) && !CJK_CHAR_REGEX.test(ch);
}

function hasValidNameBoundaries(text: string, matchStart: number, matchLength: number): boolean {
    if (matchLength <= 0) return false;
    const matchEnd = matchStart + matchLength;
    const firstTermChar = text[matchStart];
    const lastTermChar = text[matchEnd - 1];

    if (isSpacedScriptWordChar(firstTermChar)) {
        const prevChar = matchStart > 0 ? text[matchStart - 1] : undefined;
        if (isSpacedScriptWordChar(prevChar)) return false;
    }

    if (isSpacedScriptWordChar(lastTermChar)) {
        const nextChar = matchEnd < text.length ? text[matchEnd] : undefined;
        if (isSpacedScriptWordChar(nextChar)) return false;
    }

    return true;
}

// ─── Effective Property Resolvers ───────────────────────────────────────────

function getEffectiveTriStateBoolean<K extends keyof Character>(
    key: K,
    character: Character,
    profile?: Profile,
): boolean {
    const characterValue = Boolean(character[key]);
    const profileValue = profile?.[key as keyof Profile] as number | undefined;
    if (profileValue === undefined || profileValue === 0) return characterValue;
    return profileValue > 0;
}

export function getEffectiveUseFrontCameraImage(character: Character, profile?: Profile): boolean {
    return getEffectiveTriStateBoolean("useFrontCameraImage", character, profile);
}

export function getCharacterNameVariants(character: Character, toLowerCase = false): string[] {
    const variants = new Set<string>();
    const trimmedName = character.name?.trim();
    if (trimmedName) {
        variants.add(toLowerCase ? trimmedName.toLowerCase() : trimmedName);
    }
    if (character.aliases) {
        for (const alias of character.aliases) {
            const trimmedAlias = alias?.trim();
            if (trimmedAlias) {
                variants.add(toLowerCase ? trimmedAlias.toLowerCase() : trimmedAlias);
            }
        }
    }
    return Array.from(variants);
}

function getEffectiveNumeric<K extends keyof Character>(
    key: K,
    character: Character,
    profile: Profile | undefined,
    fallbackValue: number,
): number {
    const profileValue = profile?.[key as keyof Profile] as number | undefined;
    if (typeof profileValue === "number" && !Number.isNaN(profileValue) && profileValue >= 0) {
        return profileValue;
    }
    const characterValue = character[key] as number | undefined;
    if (typeof characterValue === "number" && !Number.isNaN(characterValue)) {
        return characterValue;
    }
    return fallbackValue;
}

function getEffectiveRecordStringBoolean(
    key: string,
    character: Character,
    profile?: Profile,
    canonicalKeys?: readonly string[],
): Record<string, boolean> {
    const charAny = character as unknown as Record<string, unknown>;
    const characterRecord = (charAny[key] ?? {}) as Record<string, boolean>;
    const profAny = profile as unknown as Record<string, unknown> | undefined;
    const profileRecord = profAny?.[key] as Record<string, number> | undefined;

    const orderedKeys = new Set<string>([
        ...(canonicalKeys ?? []),
        ...Object.keys(characterRecord),
        ...Object.keys(profileRecord ?? {}),
    ]);

    const result = {} as Record<string, boolean>;
    for (const k of orderedKeys) {
        const charDefault = Boolean(characterRecord[k]);
        const profileValue = profileRecord?.[k];
        if (profileValue === undefined || profileValue === 0) {
            result[k] = charDefault;
        } else if (profileValue < 0) {
            result[k] = false;
        } else {
            result[k] = true;
        }
    }
    return result;
}

export function getEffectiveChatProbability(character: Character, profile?: Profile): number {
    return getEffectiveNumeric("chatProbability", character, profile, 1);
}
export function getEffectiveMaximumChatStamina(character: Character, profile?: Profile): number {
    return getEffectiveNumeric("maximumChatStamina", character, profile, Number.POSITIVE_INFINITY);
}
export function getEffectiveChatStaminaRegenerationRate(character: Character, profile?: Profile): number {
    return getEffectiveNumeric("chatStaminaRegenerationRate", character, profile, 1);
}
export function getEffectiveInitiativeWeight(character: Character, profile?: Profile): number {
    if (profile?.forceEqualInitiative) return 1;
    return getEffectiveNumeric("initiativeWeight", character, profile, 1);
}
export function getEffectiveNameSensitivity(character: Character, profile?: Profile): number {
    return getEffectiveNumeric("nameSensitivity", character, profile, 1);
}
export function getEffectiveChatImpatienceSensitivity(character: Character, profile?: Profile): number {
    return getEffectiveNumeric("chatImpatienceSensitivity", character, profile, 1);
}
export function getEffectiveVisualSensitivity(character: Character, profile?: Profile): number {
    return getEffectiveNumeric("visualSensitivity", character, profile, 1);
}
export function getEffectiveAudioSensitivity(character: Character, profile?: Profile): number {
    return getEffectiveNumeric("audioSensitivity", character, profile, 1);
}
export function getEffectiveSkipProbability(character: Character, profile?: Profile): number {
    return getEffectiveNumeric("skipProbability", character, profile, 0);
}
export function getEffectiveMemoryRetentionWeight(character: Character, profile?: Profile): number {
    return getEffectiveNumeric("memoryRetentionWeight", character, profile, 1);
}
export function getEffectiveContextSensitivity(character: Character, profile?: Profile): number {
    return getEffectiveNumeric("contextSensitivity", character, profile, 1);
}
export function getEffectiveMaximumActionStamina(character: Character, profile?: Profile): number {
    return getEffectiveNumeric("maximumActionStamina", character, profile, Number.POSITIVE_INFINITY);
}
export function getEffectiveActionStaminaRegenerationRate(character: Character, profile?: Profile): number {
    return getEffectiveNumeric("actionStaminaRegenerationRate", character, profile, 1);
}
export function getEffectiveMessagesToDisableThinkPrompt(character: Character, profile?: Profile): number {
    return getEffectiveNumeric("numberOfMessagesToDisableThinkPrompt", character, profile, 0);
}
export function getEffectiveMessagesToDisableMetaThinkInstructions(character: Character, profile?: Profile): number {
    return getEffectiveNumeric("numberOfMessagesToDisableMetaThinkInstructions", character, profile, 0);
}
export function getEffectiveMessagesToDisableDialoguePrompt(character: Character, profile?: Profile): number {
    return getEffectiveNumeric("numberOfMessagesToDisableDialoguePrompt", character, profile, 0);
}
export function getEffectiveMessagesToDisableStarterPrompt(character: Character, profile?: Profile): number {
    return getEffectiveNumeric("numberOfMessagesToDisableStarterPrompt", character, profile, 0);
}
export function getEffectiveTools(character: Character, profile?: Profile): Record<tool, boolean> {
    return getEffectiveRecordStringBoolean("tools", character, profile, Object.keys(defaultCharacterTools)) as Record<tool, boolean>;
}
export function isToolEnabled(character: Character, toolName: tool, profile?: Profile): boolean {
    return getEffectiveTools(character, profile)[toolName] ?? false;
}
export function getEnabledTools(character: Character, profile: Profile | undefined): string[] {
    const effectiveTools = getEffectiveTools(character, profile);
    return (Object.keys(effectiveTools) as tool[]).filter(t => effectiveTools[t]);
}

// ─── Name Mention Detection ─────────────────────────────────────────────────

export function getNameSensitivityMultiplier(
    character: Character,
    interactionData: InteractionData,
    ...timelineArg: [timelineId?: number]
): number {
    const sensitivity = getEffectiveNameSensitivity(character, interactionData.profile);
    if (sensitivity <= 0) return 1;
    const mentionCount =
        timelineArg.length > 0
            ? getNameMentionCount(character, interactionData, timelineArg[0])
            : getNameMentionCount(character, interactionData);
    return mentionCount * sensitivity + 1;
}

export function getNameMentionCount(
    character: Character,
    interactionData: InteractionData,
    ...timelineArg: [timelineId?: number]
): number {
    const sensitivity = getEffectiveNameSensitivity(character, interactionData.profile);
    if (sensitivity <= 0) return 0;

    // Preserve explicit `undefined` (base timeline) when 3rd arg is passed, while defaulting 2-arg calls to max timeline
    const resolvedTimelineId =
        timelineArg.length > 0
            ? normalizeTimelineId(timelineArg[0])
            : getMaxCharacterTimelineId(interactionData, character.id);

    const localHistory = getPerspectiveMessageHistory(
        interactionData,
        character,
        characterExternalTextMessageTypes,
        undefined,
        resolvedTimelineId,
    );
    if (localHistory.length === 0) return 0;

    const latestMessage = localHistory[localHistory.length - 1] as ChatMessage | WhisperMessage;
    if (
        latestMessage.character?.id === character.id &&
        normalizeTimelineId(latestMessage.timelineId) === resolvedTimelineId
    ) {
        return 0;
    }

    const perceptibleText = extractPerceptibleTextForNameCheck(latestMessage);
    if (!perceptibleText.trim()) return 0;
    const textLower = perceptibleText.toLowerCase();

    const ownExactVariants = getCharacterNameVariants(character, true);
    if (ownExactVariants.length === 0) return 0;
    const ownExactSet = new Set<string>(ownExactVariants);

    const candidateTerms = new Set<string>(ownExactVariants);
    const fullNameLower = character.name?.trim().toLowerCase() || "";
    if (fullNameLower) {
        for (const rawPart of fullNameLower.split(/\s+/)) {
            const cleanPart = rawPart.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
            if (
                cleanPart.length >= 2 &&
                cleanPart !== fullNameLower &&
                !IGNORED_NAME_PART_STOPWORDS.has(cleanPart)
            ) {
                candidateTerms.add(cleanPart);
            }
        }
    }

    const blockedRanges: { start: number; end: number }[] = [];
    const overlapsBlocked = (start: number, end: number): boolean => {
        for (const r of blockedRanges) {
            if (start < r.end && end > r.start) return true;
        }
        return false;
    };

    // Mask out other participants' names/aliases (longest first) so shared substrings like "Saber Alter" don't false-trigger "Saber"
    const otherTerms = new Set<string>();
    for (const participant of interactionData.participants || []) {
        if (participant.id === character.id) continue;
        for (const otherVariant of getCharacterNameVariants(participant, true)) {
            if (otherVariant && !ownExactSet.has(otherVariant)) {
                otherTerms.add(otherVariant);
            }
        }
    }

    const sortedOtherTerms = Array.from(otherTerms).sort((a, b) => b.length - a.length);
    for (const otherTerm of sortedOtherTerms) {
        let searchIndex = 0;
        while (searchIndex < textLower.length) {
            const foundIndex = textLower.indexOf(otherTerm, searchIndex);
            if (foundIndex === -1) break;
            const matchEnd = foundIndex + otherTerm.length;
            if (hasValidNameBoundaries(textLower, foundIndex, otherTerm.length)) {
                blockedRanges.push({ start: foundIndex, end: matchEnd });
            }
            searchIndex = foundIndex + Math.max(1, otherTerm.length);
        }
    }

    // Match own full name, aliases, and distinct name parts longest-first, consuming matched spans to prevent double-counting
    const sortedCandidateTerms = Array.from(candidateTerms)
        .filter(t => t.length > 0)
        .sort((a, b) => b.length - a.length);

    let mentionCount = 0;
    for (const term of sortedCandidateTerms) {
        let searchIndex = 0;
        while (searchIndex < textLower.length) {
            const foundIndex = textLower.indexOf(term, searchIndex);
            if (foundIndex === -1) break;
            const matchEnd = foundIndex + term.length;

            if (
                !overlapsBlocked(foundIndex, matchEnd) &&
                hasValidNameBoundaries(textLower, foundIndex, term.length)
            ) {
                mentionCount++;
                blockedRanges.push({ start: foundIndex, end: matchEnd });
            }
            searchIndex = foundIndex + Math.max(1, term.length);
        }
    }

    return mentionCount;
}

// ─── Stamina Consumption & Regeneration ─────────────────────────────────────

export function consumeChatStaminaForMessage(interactionMessage: HistoryMessage, amount: number): void {
    if (
        interactionMessage.remainingChatStamina === undefined ||
        !Number.isFinite(interactionMessage.remainingChatStamina) ||
        !(amount > 0) ||
        !Number.isFinite(amount)
    ) {
        return;
    }
    interactionMessage.remainingChatStamina = Math.max(
        0,
        interactionMessage.remainingChatStamina - amount,
    );
}

export function consumeActionStaminaForMessage(interactionMessage: HistoryMessage, amount: number): void {
    if (
        interactionMessage.remainingActionStamina === undefined ||
        !Number.isFinite(interactionMessage.remainingActionStamina) ||
        !(amount > 0) ||
        !Number.isFinite(amount)
    ) {
        return;
    }
    interactionMessage.remainingActionStamina = Math.max(
        0,
        interactionMessage.remainingActionStamina - amount,
    );
}

export function generateChatStaminaForInteractionData(
    data: InteractionData,
    amount: number,
    character: Character,
    timelineId?: number,
): void {
    if (!(amount > 0) || !Number.isFinite(amount)) return;
    const maximum = getEffectiveMaximumChatStamina(character, data.profile);
    if (!(maximum > 0) || !Number.isFinite(maximum)) return;

    const latestInfo = findLatestMessage(data, character, undefined, timelineId);
    const latest = latestInfo?.message;
    if (
        !latestInfo ||
        !latest ||
        latest.remainingChatStamina === undefined ||
        !Number.isFinite(latest.remainingChatStamina) ||
        latest.remainingChatStamina >= maximum
    ) {
        return;
    }

    const nextValue = Math.min(maximum, latest.remainingChatStamina + amount);
    const locMsgs = data.interactionHistories?.[latestInfo.locationId];
    if (locMsgs) {
        const idx = locMsgs.findIndex(m => m.id === latest.id);
        if (idx !== -1) {
            const clonedMsgs = [...locMsgs];
            clonedMsgs[idx] = {
                ...clonedMsgs[idx],
                remainingChatStamina: nextValue,
            };
            data.interactionHistories = {
                ...data.interactionHistories,
                [latestInfo.locationId]: clonedMsgs,
            };
            return;
        }
    }

    latest.remainingChatStamina = nextValue;
}

export function generateActionStaminaForInteractionData(
    data: InteractionData,
    amount: number,
    character: Character,
    timelineId?: number,
): void {
    if (!(amount > 0) || !Number.isFinite(amount)) return;
    const maximum = getEffectiveMaximumActionStamina(character, data.profile);
    if (!(maximum > 0) || !Number.isFinite(maximum)) return;

    const latestInfo = findLatestMessage(data, character, undefined, timelineId);
    const latest = latestInfo?.message;
    if (
        !latestInfo ||
        !latest ||
        latest.remainingActionStamina === undefined ||
        !Number.isFinite(latest.remainingActionStamina) ||
        latest.remainingActionStamina >= maximum
    ) {
        return;
    }

    const nextValue = Math.min(maximum, latest.remainingActionStamina + amount);
    const locMsgs = data.interactionHistories?.[latestInfo.locationId];
    if (locMsgs) {
        const idx = locMsgs.findIndex(m => m.id === latest.id);
        if (idx !== -1) {
            const clonedMsgs = [...locMsgs];
            clonedMsgs[idx] = {
                ...clonedMsgs[idx],
                remainingActionStamina: nextValue,
            };
            data.interactionHistories = {
                ...data.interactionHistories,
                [latestInfo.locationId]: clonedMsgs,
            };
            return;
        }
    }

    latest.remainingActionStamina = nextValue;
}

// ─── Initial Clothing, Starter & Character Text Generators ──────────────────

export function initializeClothingWearingStatuses(character: Character): Record<string, boolean> {
    const clothings = character.clothings;
    if (!clothings || clothings.length === 0) return {};
    const statuses: Record<string, boolean> = {};
    for (const clothing of clothings) {
        const prob = clothing.initialWearingProbability ?? 1;
        statuses[clothing.id] = prob >= 1 ? true : prob <= 0 ? false : Math.random() < prob;
    }
    return statuses;
}

export function getCharacterStarterMessage(character: Character): string {
    const starterPrompts = character.starterPrompts;
    if (!starterPrompts || starterPrompts.length === 0) {
        return `*${character.name} enters the scene.*`;
    }
    const entries = starterPrompts.filter(sp => sp.text && sp.text.length > 0);
    if (entries.length === 0) {
        return `*${character.name} enters the scene.*`;
    }

    const pool = entries.map(sp => ({
        item: sp.text,
        weight: typeof sp.weight === "number" && Number.isFinite(sp.weight) ? Math.max(0, sp.weight) : 1,
    }));
    const chosen = sampleByWeight(pool) ?? entries[0].text;
    return chosen.replace(/\{\{char\}\}/gi, character.name);
}

export function generateInitialCharacterText(character: Character): string {
    const injections = character.textCharacterInjections;
    if (!injections || injections.length === 0) return "";

    const nodes: StochasticGraphNode<string>[] = injections.map(inj => {
        let picked = "";
        if (inj.textCharacters && inj.textCharacters.length > 0) {
            const charPool = inj.textCharacters.map((text, idx) => ({
                item: text,
                weight: inj.textCharacterWeights?.[idx] ?? 1,
            }));
            picked = sampleByWeight(charPool) ?? inj.textCharacters[0];
        }
        return {
            id: inj.id,
            weight: inj.textCharacterInjectionWeight ?? 1,
            skipProbability: inj.textCharacterSkipProbability ?? 0,
            breakProbability: inj.textCharacterBreakProbability ?? 0,
            bindings: inj.textCharacterInjectionBindings,
            payload: picked,
        };
    });

    const segments = traverseStochasticGraph(nodes);
    return segments.join("");
}