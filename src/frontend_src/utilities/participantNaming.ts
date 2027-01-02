// src/frontend_src/utilities/participantNaming.ts

import type {
    Character,
    InteractionData,
    TemplateContext,
    PromptBuildContext,
} from '../types';
import { normalizeTimelineId, getCharacterTimelineKey, getCharacterTimelineIds } from './timelineLogic';
import { timelineIdSeparator } from '../dictionaries/stringList';

export function joinInlineList(arr: string[]): string {
  if (!arr || arr.length === 0) return '';
  if (arr.length === 1) return arr[0];
  if (arr.length === 2) return `${arr[0]} and ${arr[1]}`;
  return `${arr.slice(0, -1).join(', ')} and ${arr[arr.length - 1]}`;
}

export function getParticipantId(character: Character, participants: Character[]): number {
  return participants.findIndex(p => p.id === character.id);
}

export function getParticipantTag(character: Character, participants: Character[], timelineId?: number): string {
  const participantId = getParticipantId(character, participants);
  if (participantId === -1) return 'Unknown';
  const normTimeline = normalizeTimelineId(timelineId);
  return normTimeline !== undefined
    ? `Character ${participantId + 1}${timelineIdSeparator}${normTimeline}`
    : `Character ${participantId + 1}`;
}

type NamingContext = Pick<PromptBuildContext, 'participants' | 'knownNames' | 'characterId'> & {
  timelineId?: number;
  interactionData?: InteractionData;
};

function getKnownNameList(
  target: Character,
  knownNames: Record<string, Record<string, boolean>>,
  targetTimelineId?: number,
): string[] {
  const instanceKey = getCharacterTimelineKey(target.id, targetTimelineId);
  const knownMap = knownNames[instanceKey] ?? knownNames[target.id];
  return knownMap ? Object.keys(knownMap).filter(k => knownMap[k]) : [];
}

export function getKnownDisplayName(
  targetChar: Character,
  knownNames: Record<string, Record<string, boolean>>,
  targetTimelineId?: number,
): string | null {
  return getKnownNameList(targetChar, knownNames, targetTimelineId)[0] ?? null;
}

export function pickDisplayNames(
  participant: Character,
  ctx: NamingContext,
  limit: number | undefined,
  participantTimelineId?: number,
): string[] {
  if (limit === 0) return [];
  const isSelfCharacter = participant.id === ctx.characterId;
  const names = isSelfCharacter
    ? [participant.name, ...(participant.aliases ?? [])].filter((v): v is string => Boolean(v))
    : getKnownNameList(participant, ctx.knownNames, participantTimelineId);
  return names.slice(0, limit !== undefined && limit > 0 ? limit : 1);
}

function isNameShared(name: string, participant: Character, ctx: NamingContext): boolean {
  const wanted = name.trim().toLowerCase();
  return ctx.participants.some(other =>
    other.id !== participant.id &&
    pickDisplayNames(other, ctx, Number.MAX_SAFE_INTEGER).some(otherName => otherName.trim().toLowerCase() === wanted)
  );
}

export function getResolvedDisplayName(
  participant: Character,
  ctx: NamingContext,
  limit: number | undefined,
  participantTimelineId?: number,
): string {
  const normParticipantTimeline = normalizeTimelineId(participantTimelineId);
  const normViewerTimeline = normalizeTimelineId(ctx.timelineId);
  const tag = getParticipantTag(participant, ctx.participants, normParticipantTimeline);
  const names = pickDisplayNames(participant, ctx, limit, normParticipantTimeline);
  if (names.length === 0) return tag;

  const [primary, ...aliases] = names;
  const isExactSelf =
    participant.id === ctx.characterId &&
    normParticipantTimeline === normViewerTimeline;
  const hasMultipleTimelinesInSession = ctx.interactionData
    ? getCharacterTimelineIds(ctx.interactionData, participant.id).length > 1
    : false;
  const hasTemporalSibling =
    (participant.id === ctx.characterId && normParticipantTimeline !== normViewerTimeline) ||
    (!isExactSelf && (normParticipantTimeline !== undefined || hasMultipleTimelinesInSession));

  if ((!isExactSelf && isNameShared(primary, participant, ctx)) || hasTemporalSibling) {
    return `${tag} (${joinInlineList(names)})`;
  }
  return aliases.length > 0 ? `${primary} (also known as ${joinInlineList(aliases)})` : primary;
}

export function getDisplayName(
  participant: Character,
  ctx: PromptBuildContext,
  limit: number | undefined,
  participantTimelineId?: number,
): string {
  return getResolvedDisplayName(participant, ctx, limit, participantTimelineId);
}

export function getFullDisplayName(
  targetChar: Character,
  participants: Character[],
  knownNames: Record<string, Record<string, boolean>>,
  currentCharId: string,
  targetTimelineId?: number,
  currentTimelineId?: number,
  interactionData?: InteractionData,
): string {
  return getResolvedDisplayName(
    targetChar,
    { participants, knownNames, characterId: currentCharId, timelineId: currentTimelineId, interactionData },
    undefined,
    targetTimelineId,
  );
}

export function buildNameTemplateFields(
  ctx: NamingContext & Pick<PromptBuildContext, 'coLocatedProtagonists'>,
): Pick<TemplateContext, 'protagonistDisplayString' | 'protagonists' | 'characters'> {
  const display = (p: Character) => getResolvedDisplayName(p, ctx, undefined);
  const firstProtagonist = ctx.coLocatedProtagonists[0];
  return {
    protagonistDisplayString: firstProtagonist ? display(firstProtagonist) : '',
    protagonists: ctx.coLocatedProtagonists.map(display),
    characters: ctx.participants.map(display),
  };
}
