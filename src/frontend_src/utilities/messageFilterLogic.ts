// src/frontend_src/utilities/messageFilterLogic.ts

import type {
    RegularExpressionTrigger,
    HistoryMessage,
    TextMessage,
    ApplicationProgrammingInterfaceMessage,
    Context,
    Location,
    PromptBlock,
    InteractionData,
    Character,
} from '../types';
import {
    normalizeTimelineId,
    getCharacterTimelineKey,
    parseCharacterTimelineKey,
    getPerspectiveMessageHistory,
} from './timelineLogic';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';

function compileTriggerRegexes(triggers: RegularExpressionTrigger[] | undefined): RegExp[] {
  if (!triggers || triggers.length === 0) return [];
  const regexes: RegExp[] = [];
  for (const t of triggers) {
    if (!t.trigger) continue;
    try {
      regexes.push(new RegExp(t.trigger));
    } catch (error) {
      // skip invalid
      console.warn('[messageFilterLogic] Skipping invalid trigger regex:', error);
    }
  }
  return regexes;
}

export function isTextMessage(msg: HistoryMessage): msg is TextMessage {
  return msg.messageType === 'chat' || msg.messageType === 'whisper';
}

export function isApiMessageWithResult(msg: HistoryMessage): msg is ApplicationProgrammingInterfaceMessage {
  return (
    msg.messageType === 'applicationProgrammingInterface' &&
    Boolean(msg.text && msg.text.trim().length > 0)
  );
}

export function isCharacterBound(context: Context, selectedCharacterId: string, timelineId?: number): boolean {
  if (!context.characterIdBindings || context.characterIdBindings.length === 0) return true;
  const normTimeline = normalizeTimelineId(timelineId);
  const instanceKey = getCharacterTimelineKey(selectedCharacterId, normTimeline);
  return context.characterIdBindings.some(rawId => {
    if (rawId === instanceKey || rawId === selectedCharacterId) return true;
    const parsed = parseCharacterTimelineKey(rawId);
    if (parsed.characterId !== selectedCharacterId) return false;
    if (parsed.explicitBaseTimeline || parsed.timelineId !== undefined) {
      return parsed.timelineId === normTimeline;
    }
    return true;
  });
}

function isLocationCharacterBound(location: Location, selectedCharacterId: string, timelineId?: number): boolean {
  if (!location.characterIdBindings || location.characterIdBindings.length === 0) return true;
  const normTimeline = normalizeTimelineId(timelineId);
  const instanceKey = getCharacterTimelineKey(selectedCharacterId, normTimeline);
  return location.characterIdBindings.some(rawId => {
    if (rawId === instanceKey || rawId === selectedCharacterId) return true;
    const parsed = parseCharacterTimelineKey(rawId);
    if (parsed.characterId !== selectedCharacterId) return false;
    if (parsed.explicitBaseTimeline || parsed.timelineId !== undefined) {
      return parsed.timelineId === normTimeline;
    }
    return true;
  });
}

export function isPromptBlockCharacterBound(block: PromptBlock, selectedCharacterId: string, timelineId?: number): boolean {
  if (!block.characterIdBindings || block.characterIdBindings.length === 0) return true;
  const normTimeline = normalizeTimelineId(timelineId);
  const instanceKey = getCharacterTimelineKey(selectedCharacterId, normTimeline);
  return block.characterIdBindings.some(rawId => {
    if (rawId === instanceKey || rawId === selectedCharacterId) return true;
    const parsed = parseCharacterTimelineKey(rawId);
    if (parsed.characterId !== selectedCharacterId) return false;
    if (parsed.explicitBaseTimeline || parsed.timelineId !== undefined) {
      return parsed.timelineId === normTimeline;
    }
    return true;
  });
}

type WithMessageFilterExclusionTriggers = {
  messageFilterRegularExpressionExclusionActivationTriggers?: RegularExpressionTrigger[];
  messageFilterRegularExpressionExclusionDeactivationTriggers?: RegularExpressionTrigger[];
};

function matchesAnyRegex(regexes: RegExp[], text: string): boolean {
  if (!regexes || regexes.length === 0) return false;
  for (const regex of regexes) {
    regex.lastIndex = 0;
    if (regex.test(text)) return true;
  }
  return false;
}

function applyMessageFilterTriggers(
  textMessages: TextMessage[],
  excluded: boolean[],
  activationTriggers: RegularExpressionTrigger[] | undefined,
  deactivationTriggers: RegularExpressionTrigger[] | undefined,
  exclusionActivationTriggers?: RegularExpressionTrigger[] | undefined,
  exclusionDeactivationTriggers?: RegularExpressionTrigger[] | undefined,
): void {
  const activationRegexes = compileTriggerRegexes(activationTriggers);
  if (activationRegexes.length === 0) return;

  const deactivationRegexes = compileTriggerRegexes(deactivationTriggers);
  const exclusionActivationRegexes = compileTriggerRegexes(exclusionActivationTriggers);
  const exclusionDeactivationRegexes = compileTriggerRegexes(exclusionDeactivationTriggers);

  let including = false;
  let poisoned = false;
  let segmentStart = -1;

  const excludeRange = (start: number, end: number): void => {
    if (start < 0) return;
    const safeEnd = Math.min(end, textMessages.length - 1);
    for (let i = start; i <= safeEnd; i++) {
      excluded[i] = true;
    }
  };

  for (let i = 0; i < textMessages.length; i++) {
    const text = textMessages[i]?.text ?? '';

    if (!including) {
      let opensWindow = false;
      if (matchesAnyRegex(activationRegexes, text)) {
        opensWindow = true;
        including = true;
        segmentStart = i;
        poisoned = false;

        const exclusionActivated = matchesAnyRegex(exclusionActivationRegexes, text);
        const exclusionDeactivated = matchesAnyRegex(exclusionDeactivationTriggers ? exclusionDeactivationRegexes : [], text);
        if (exclusionActivated && !exclusionDeactivated) {
          poisoned = true;
        } else if (exclusionDeactivated) {
          poisoned = false;
        }
      }

      if (matchesAnyRegex(deactivationRegexes, text)) {
        including = false;
        if (poisoned) {
          excludeRange(segmentStart, i);
        }
        poisoned = false;
        segmentStart = -1;
      }

      if (!including && !opensWindow) {
        excluded[i] = true;
      }
      continue;
    }

    const exclusionActivated = matchesAnyRegex(exclusionActivationRegexes, text);
    const exclusionDeactivated = matchesAnyRegex(exclusionDeactivationRegexes, text);
    if (exclusionActivated && !exclusionDeactivated) {
      poisoned = true;
    } else if (exclusionDeactivated) {
      poisoned = false;
    }

    if (matchesAnyRegex(deactivationRegexes, text)) {
      including = false;
      if (poisoned) {
        excludeRange(segmentStart, i);
      }
      poisoned = false;
      segmentStart = -1;
    }
  }

  if (including && poisoned) {
    excludeRange(segmentStart, textMessages.length - 1);
  }
}

export function computeMessageFilterFlags(
  textMessages: TextMessage[],
  promptBlocks: PromptBlock[],
  contexts: Context[],
  locations: Location[],
  characterId?: string,
  timelineId?: number,
): boolean[] {
  const excluded = new Array(textMessages.length).fill(false);

  for (const context of contexts) {
    const isBound = characterId !== undefined
      ? isCharacterBound(context, characterId, timelineId)
      : (!context.characterIdBindings || context.characterIdBindings.length === 0);
    if (!isBound) continue;
    const source = context as Context & WithMessageFilterExclusionTriggers;
    applyMessageFilterTriggers(
      textMessages,
      excluded,
      source.messageFilterRegularExpressionActivationTriggers,
      source.messageFilterRegularExpressionDeactivationTriggers,
      source.messageFilterRegularExpressionExclusionActivationTriggers,
      source.messageFilterRegularExpressionExclusionDeactivationTriggers,
    );
  }

  for (const location of locations) {
    const isBound = characterId !== undefined
      ? isLocationCharacterBound(location, characterId, timelineId)
      : (!location.characterIdBindings || location.characterIdBindings.length === 0);
    if (!isBound) continue;
    const source = location as Location & WithMessageFilterExclusionTriggers;
    applyMessageFilterTriggers(
      textMessages,
      excluded,
      source.messageFilterRegularExpressionActivationTriggers,
      source.messageFilterRegularExpressionDeactivationTriggers,
      source.messageFilterRegularExpressionExclusionActivationTriggers,
      source.messageFilterRegularExpressionExclusionDeactivationTriggers,
    );
  }

  for (const block of promptBlocks) {
    const isBound = characterId !== undefined
      ? isPromptBlockCharacterBound(block, characterId, timelineId)
      : (!block.characterIdBindings || block.characterIdBindings.length === 0);
    if (!isBound) continue;
    const source = block as PromptBlock & WithMessageFilterExclusionTriggers;
    applyMessageFilterTriggers(
      textMessages,
      excluded,
      source.messageFilterRegularExpressionActivationTriggers,
      source.messageFilterRegularExpressionDeactivationTriggers,
      source.messageFilterRegularExpressionExclusionActivationTriggers,
      source.messageFilterRegularExpressionExclusionDeactivationTriggers,
    );
  }

  return excluded;
}

export function getMessageFilterFlags(
  textMessages: TextMessage[],
  contexts: Context[],
  locations: Location[],
  promptBlocks: PromptBlock[],
  characterId: string,
  timelineId?: number,
): boolean[] {
  return computeMessageFilterFlags(textMessages, promptBlocks, contexts, locations, characterId, timelineId);
}

export function getUniversalMessageFilterFlags(
  textMessages: TextMessage[],
  promptBlocks: PromptBlock[],
  contexts: Context[],
  locations: Location[],
): boolean[] {
  return computeMessageFilterFlags(textMessages, promptBlocks, contexts, locations);
}

export function getFilteredTextMessages(
  interactionData: InteractionData,
  characterId: string,
  allPromptBlocks: PromptBlock[],
  timelineId?: number,
): TextMessage[] {
  const charObj = interactionData.participants.find(p => p.id === characterId) || { id: characterId, name: 'Unknown' } as Character;
  const localHistory = getPerspectiveMessageHistory(
    interactionData,
    charObj,
    characterExternalTextMessageTypes,
    undefined,
    timelineId,
  ) as TextMessage[];
  if (localHistory.length === 0) return [];
  const contexts = interactionData.contexts || [];
  const locations = interactionData.locations || [];
  const filterFlags = getMessageFilterFlags(localHistory, contexts, locations, allPromptBlocks, characterId, timelineId);
  return localHistory.filter((_, i) => !filterFlags[i]);
}
