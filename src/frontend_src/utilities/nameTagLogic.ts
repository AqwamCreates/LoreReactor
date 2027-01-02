// src/frontend_src/utilities/nameTagLogic.ts

// Models sometimes open a reply with their own speaker label, such as "Yvonne: ...".
// A naive check finds the label, then the decision model judges it in context.

import type { ChatMessage, Character, InteractionData, TextMessage } from '../types';
import { getDecisionModelEngine } from '../services/DecisionModelEngine';
import { getModelThinkTokenPairs } from '../dictionaries/modelTemplates';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';
import {
    hideStartString,
    hideEndString,
    draftStartString,
    draftEndString,
} from '../dictionaries/stringList';
import { sanitizeThinkingSyntax, sanitizeToolSyntax } from './promptSyntax';
import { getCoLocatedParticipants } from './locationLogic';
import { getLocalMessageHistory } from './timelineLogic';
import { getParticipantTag } from './participantNaming';
import { MESSAGE_TIMESTAMP_PATTERN } from './timeLogic';

const NOT_A_FIRST_NAME = new Set(['a', 'an', 'the', 'mr', 'mrs', 'ms', 'miss', 'dr', 'sir', 'lady', 'lord']);
const REMOVE_AT = 0.5;
const MESSAGE_TEXT_LIMIT = 600;
const REPLY_TEXT_LIMIT = 1500;
// A model given timestamped history may copy the time, with or without the name.
const LEADING_TIMESTAMP = new RegExp(`^${MESSAGE_TIMESTAMP_PATTERN}[ \\t]*`);
const PARTIAL_TIMESTAMP = /^\[(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),[^\]\n]{0,30}\]?[ \t]*$/;

export interface LeadingNameTag {
    tag: string;
    /** The reply without the tag. */
    cleaned: string;
}

/** Everything the speaker could label its own reply with. */
export function getNameTagLabels(
    character: Character,
    participants: Character[],
    timelineId?: number,
): string[] {
    const names = [character.name, ...(character.aliases ?? [])]
        .map((name) => name?.trim())
        .filter((name): name is string => Boolean(name));

    const firstNames = names
        .map((name) => name.split(/\s+/))
        .filter((words) => words.length > 1)
        .map((words) => words[0])
        .filter((word) => word.length > 1 && !NOT_A_FIRST_NAME.has(word.toLowerCase().replace(/\.$/, '')));

    const participantTags = [
        getParticipantTag(character, participants),
        getParticipantTag(character, participants, timelineId),
    ].filter((tag) => tag !== 'Unknown');

    // Longest first, so "Silver Wolf" is tried before "Silver".
    return [...new Set([...names, ...firstNames, ...participantTags])].sort((a, b) => b.length - a.length);
}

/** Where the visible reply begins, after any reasoning or hidden block. -1 while such a block is open. */
function findReplyStart(text: string): number {
    const thinkPairs = getModelThinkTokenPairs();
    const pairs = [
        ...thinkPairs,
        { start: hideStartString, end: hideEndString },
        { start: draftStartString, end: draftEndString },
    ];
    let position = 0;

    // A prompt that already opened the think block leaves only the end token in the reply.
    for (const { start, end } of thinkPairs) {
        const endAt = text.indexOf(end);
        if (endAt !== -1 && !text.slice(0, endAt).includes(start)) {
            position = Math.max(position, endAt + end.length);
        }
    }

    for (;;) {
        position += text.slice(position).length - text.slice(position).trimStart().length;
        const pair = pairs.find(({ start }) => text.startsWith(start, position));
        if (!pair) return position;
        const endAt = text.indexOf(pair.end, position + pair.start.length);
        if (endAt === -1) return -1;
        position = endAt + pair.end.length;
    }
}

function buildTagPattern(labels: string[]): RegExp {
    const names = labels.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    // Wrapper, name, optional "(also known as ...)" and "[Whisper]", wrapper, colon.
    return new RegExp(
        `^([*_\\[]{0,3})(?:${names})(?:[ \\t]*\\([^()\\n]{0,80}\\))?(?:[ \\t]*\\[(?:Whisper|Tool)\\])?([*_\\]]{0,3})[ \\t]*([:：])`,
        'i',
    );
}

/** Takes one tag off the front. `rest` keeps any opening markup that also covers later words. */
function takeTag(text: string, pattern: RegExp): { tag: string; rest: string } | null {
    const timestamp = LEADING_TIMESTAMP.exec(text)?.[0] ?? '';
    const body = text.slice(timestamp.length);
    const match = pattern.exec(body);
    if (!match) return timestamp ? { tag: timestamp.trim(), rest: body.trimStart() } : null;

    const [matched, opening, closing, colon] = match;
    const mirrored = [...opening].reverse().join('').replace(/\[/g, ']');
    let end = matched.length;
    let kept = '';
    let wrapped = false;

    if (closing) {
        if (closing !== mirrored) return null;
        wrapped = true;
    } else if (opening) {
        if (body.startsWith(mirrored, end)) {
            end += mirrored.length;
            wrapped = true;
        } else {
            kept = opening; // "*Yvonne: shrugs*" keeps its first asterisk.
        }
    }

    const after = body.slice(end);
    // Rejects "Yvonne:3". A wrapped label or a full-width colon needs no space.
    if (!wrapped && colon === ':' && after && !/^[\s"“'‘*_([「『]/.test(after)) return null;

    return { tag: timestamp + body.slice(kept.length, end), rest: kept + after.trimStart() };
}

function splitLeadingTags(
    text: string,
    labels: string[],
): { head: string; tags: string[]; rest: string } | null {
    if (labels.length === 0) return null;
    const start = findReplyStart(text);
    if (start === -1) return null;

    const pattern = buildTagPattern(labels);
    const tags: string[] = [];
    let rest = text.slice(start);
    for (let i = 0; i < 3; i++) {
        const taken = takeTag(rest, pattern);
        if (!taken) break;
        tags.push(taken.tag);
        rest = taken.rest;
    }
    return { head: text.slice(0, start), tags, rest };
}

/** The naive check. Returns null when removing the tag would leave no reply. */
export function findLeadingNameTag(text: string, labels: string[]): LeadingNameTag | null {
    const split = splitLeadingTags(text, labels);
    if (!split || split.tags.length === 0 || !split.rest.trim()) return null;
    return { tag: split.tags.join(' '), cleaned: split.head + split.rest };
}

function mayBecomeNameTag(text: string, labels: string[]): boolean {
    if (!text || text.length > 120) return false;
    const body = text.replace(/^[*_[]{1,3}/, '').toLowerCase();
    return labels.some((label) => {
        const name = label.toLowerCase();
        if (name.startsWith(body)) return true;
        return (
            body.startsWith(name) &&
            /^(?:[ \t]*\([^()\n]{0,80}\)?)?(?:[ \t]*\[[a-z]{0,7}\]?)?[*_\]]{0,3}[ \t]*$/.test(body.slice(name.length))
        );
    });
}

/**
 * For text that is still streaming: hides a leading tag, or the start of one,
 * so it is neither shown nor spoken before the decision model has judged it.
 */
export function hideLeadingNameTag(text: string, labels: string[]): string {
    const split = splitLeadingTags(text, labels);
    if (!split) return text;
    if (split.tags.length > 0) {
        // After a copied timestamp, the name may still be arriving.
        const waiting = LEADING_TIMESTAMP.test(split.tags[0]) && mayBecomeNameTag(split.rest, labels);
        return waiting ? split.head : split.head + split.rest;
    }
    return PARTIAL_TIMESTAMP.test(split.rest) || mayBecomeNameTag(split.rest, labels) ? split.head : text;
}

/** Asks the decision model about a tag the naive check found. Without an answer, the naive result stands. */
export async function isLeakedNameTag(params: {
    tag: string;
    reply: string;
    character: Character;
    interactionData: InteractionData;
    timelineId?: number;
    signal?: AbortSignal;
}): Promise<boolean> {
    const { tag, reply, character, interactionData, timelineId, signal } = params;
    const engine = getDecisionModelEngine();
    if (!engine.isReady() || signal?.aborted) return true;

    try {
        const participantsHere = interactionData.locations?.length
            ? getCoLocatedParticipants(interactionData, character, timelineId).length + 1
            : interactionData.participants.length;

        const recent = getLocalMessageHistory(
            interactionData,
            character,
            characterExternalTextMessageTypes,
            participantsHere * 2,
            timelineId,
        ) as TextMessage[];

        const proseOf = (text: string, message?: ChatMessage): string =>
            sanitizeToolSyntax(sanitizeThinkingSyntax(text), message?.toolExecutionResults, true);

        const turns = recent.map((message) => {
            const speaker = message.character.id === character.id ? 'AUTHOR' : message.character.name;
            const body = proseOf(message.text, message as ChatMessage).slice(-MESSAGE_TEXT_LIMIT);
            return `[${speaker}]: ${body}`;
        });
        turns.push(`[LATEST REPLY by AUTHOR]: ${proseOf(reply).slice(0, REPLY_TEXT_LIMIT)}`);

        const authorNames = getNameTagLabels(character, interactionData.participants, timelineId)
            .map((name) => `"${name}"`)
            .join(', ');

        const label = LEADING_TIMESTAMP.test(tag) ? 'a timestamp or speaker label' : 'a speaker label';
        const result = await engine.decide({
            state: turns.join('\n---\n'),
            signal,
            questions: {
                leakedTag: {
                    type: 'noul',
                    instructions: `AUTHOR is also called ${authorNames}. The LATEST REPLY begins with "${tag}". Is that opening ${label} added by mistake, which should be removed from the reply?`,
                    trueDescription: 'The opening only labels who is speaking or when, and the reply reads correctly without it',
                    falseDescription: 'The opening is part of the message itself, such as a line of a script or log being written out, a quotation, or words the sentence needs',
                },
            },
        });

        const answer = result?.answers.leakedTag;
        return answer?.type === 'noul' ? answer.noul >= REMOVE_AT : true;
    } catch (error) {
        if (!signal?.aborted) {
            console.warn('[NameTag] Decision model check failed, using the naive result:', error);
        }
        return true;
    }
}
