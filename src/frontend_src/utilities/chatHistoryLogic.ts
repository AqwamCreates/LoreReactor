// src/frontend_src/utilities/chatHistoryLogic.ts

import { isTextMessage, isApiMessageWithResult, getMessageFilterFlags } from './messageFilterLogic';
import { normalizeTimelineId, getMaxCharacterTimelineId, getCharacterTimelineKey } from './timelineLogic';
import {
    type RepetitionStreamEntry,
    pruneRepetitionStream,
    getPhrasePatternExemptions,
    prunePhrasePatternStream,
    splitIntoWords,
    hasMinWordLength,
} from './repetitionPruningLogic';
import type {
    Character,
    TextMessage,
    ChatMessage,
    PromptBuildContext,
    PromptHistoryMessage,
} from '../types';
import { selectModelSummary, resolveInnerText, hashStringTo01 } from './promptTemplateLogic';
import { calculateEntropyPruningCutoff } from './entropyPruningLogic';
import { getFullDisplayName, getResolvedDisplayName } from './participantNaming';
import { sanitizeThinkingSyntax, sanitizeToolSyntax } from './promptSyntax';
import { formatMessageTimestamp } from './timeLogic';

export const RECENT_INTERACTION_WINDOW = 20;

interface HistoryPruneBlocks {
  repetitionRemoval: boolean;
  patternRemoval: boolean;
}

function pruneHistoryRepetitions(
  ctx: PromptBuildContext,
  visibleMessages: readonly PromptHistoryMessage[],
  messageLocationMap: ReadonlyMap<string, string>,
  targets: readonly { msg: PromptHistoryMessage; text: string }[],
  blocks: HistoryPruneBlocks,
): Map<string, string> {
  const protagonistIds = new Set<string>([...ctx.protagonistIds, ...(ctx.interactionData.protagonistIds ?? [])]);
  const takesPart = (m: PromptHistoryMessage): boolean => {
    if (!isTextMessage(m)) return false;
    const msgTimelineId = normalizeTimelineId(m.timelineId);
    if (m.character.id === ctx.characterId && msgTimelineId === ctx.timelineId) return true;
    return !(
      protagonistIds.has(m.character.id) &&
      msgTimelineId === getMaxCharacterTimelineId(ctx.interactionData, m.character.id)
    );
  };

  const stream: RepetitionStreamEntry[] = visibleMessages.filter(takesPart).map(m => {
    const rawText = m.text ?? '';
    return {
      id: m.id,
      versionKey: `${m.id}:${m.lastUpdatedTimestamp}:${rawText.length}`,
      speakerKey: getCharacterTimelineKey(m.character.id, m.timelineId),
      locationId: messageLocationMap.get(m.id) ?? '',
      text: rawText,
    };
  });

  const targetIds = new Set(
    targets.filter(t => takesPart(t.msg) && t.text === (t.msg.text ?? '')).map(t => t.msg.id),
  );
  const changedTexts = blocks.repetitionRemoval ? pruneRepetitionStream(stream, targetIds) : new Map<string, string>();
  if (!blocks.patternRemoval) return changedTexts;

  const promptOwners = new Map<string, Character>();
  for (const character of [ctx.character, ...ctx.coLocatedParticipants, ...ctx.coLocatedProtagonists]) {
    promptOwners.set(character.id, character);
  }
  const exemptions = getPhrasePatternExemptions([...promptOwners.values()].map(character => character.systemPrompt ?? ''));
  for (const [id, text] of prunePhrasePatternStream(stream, targetIds, exemptions, changedTexts)) {
    changedTexts.set(id, text);
  }
  return changedTexts;
}

export async function createChatHistoryArray(
  ctx: PromptBuildContext,
  shouldPruneRepetitions = false,
  shouldPrunePhrasePatterns = false,
  timeZone = 'system',
): Promise<{
  chatHistoryArray: string[];
  /** The same lines, with the time each message was sent before its name tag. */
  timestampedChatHistoryArray: string[];
  hasBeenSummarized: boolean;
  outputMessages: { msg: PromptHistoryMessage; locationId?: string; text: string }[];
  prunedMessageTextMap: Map<string, string>;
}> {
  const profile = ctx.profile;
  const interactionData = ctx.interactionData;
  const contexts = interactionData.contexts || [];
  const locations = interactionData.locations || [];
  const protagonistIds = ctx.protagonistIds;
  const localHistory = ctx.localHistory;

  const messageLocationMap = new Map<string, string>();
  for (const [locId, messages] of Object.entries(interactionData.interactionHistories || {})) {
    for (const msg of messages) messageLocationMap.set(msg.id, locId);
  }

  const prunedMessageTextMap = new Map<string, string>();
  const visibleMessages = localHistory.filter(
    (m): m is PromptHistoryMessage =>
      isTextMessage(m) || m.messageType === 'tool' || isApiMessageWithResult(m)
  );
  if (visibleMessages.length === 0) {
    return { chatHistoryArray: [], timestampedChatHistoryArray: [], hasBeenSummarized: false, outputMessages: [], prunedMessageTextMap };
  }

  const textMessagesOnly = visibleMessages.filter((m): m is TextMessage => isTextMessage(m));
  const filterFlags = getMessageFilterFlags(textMessagesOnly, contexts, locations, ctx.allPromptBlocks, ctx.characterId, ctx.timelineId);
  const excludedIds = new Set<string>();
  textMessagesOnly.forEach((m, idx) => {
    if (filterFlags[idx]) excludedIds.add(m.id);
  });

  const filteredMessages = visibleMessages.filter(m => !excludedIds.has(m.id));
  if (filteredMessages.length === 0) {
    return { chatHistoryArray: [], timestampedChatHistoryArray: [], hasBeenSummarized: false, outputMessages: [], prunedMessageTextMap };
  }

  const activeSummarizers = profile?.summarizers || [];
  let processedMessages = filteredMessages.map((msg) => ({
    msg,
    locationId: messageLocationMap.get(msg.id),
    text: selectModelSummary(msg, ctx.modelId),
  }));

  let hasBeenSummarized = false;
  for (const step of activeSummarizers) {
    if (step.strategyType === 'Sliding Window Replace') {
      const windowSize = step.slidingWindowSize ?? 10;
      const cutoff = Math.max(0, processedMessages.length - windowSize);
      for (let i = 0; i < processedMessages.length; i++) {
        const msg = processedMessages[i].msg;
        if (
          i < cutoff &&
          'modelTextSummaries' in msg &&
          msg.modelTextSummaries?.[ctx.modelId]
        ) {
          processedMessages[i].text = msg.modelTextSummaries[ctx.modelId];
          hasBeenSummarized = true;
        }
      }
    }

    if (step.strategyType === 'Observation Masking') {
      const threshold = step.maskingRelevanceThreshold ?? 0.3;
      const keywordWeight = step.maskingKeywordWeight ?? 0.7;
      const recencyWeight = 1 - keywordWeight;
      const recentText = processedMessages.slice(-5).map(p => p.text.toLowerCase()).join(' ');
      const keywords = new Set(splitIntoWords(recentText).filter(w => hasMinWordLength(w, 4)));

      processedMessages = processedMessages.filter((p, i) => {
        if (p.msg.messageType === 'applicationProgrammingInterface') return true;
        const totalMessages = processedMessages.length;
        const recencyScore = (i + 1) / totalMessages;
        let keywordScore = 0;
        const words = splitIntoWords(p.text);
        for (const word of words) {
          if (keywords.has(word)) keywordScore++;
        }
        keywordScore = words.length > 0 ? keywordScore / words.length : 0;
        const combinedScore = (keywordWeight * keywordScore) + (recencyWeight * recencyScore);
        return combinedScore >= threshold;
      });
    }

    if (step.strategyType === 'Entropy Pruning') {
      const chunkSize = step.entropyPruningChunkSize ?? 3;
      const threshold = step.entropyPruningThreshold ?? 0.35;
      const maxRawTokens = step.entropyPruningTokenBudget ?? 2000;
      const candidates = processedMessages.map(p => ({
        id: p.msg.id,
        text: p.text,
        locationId: p.locationId,
      }));
      const cutoffIndex = await calculateEntropyPruningCutoff(candidates, chunkSize, threshold, maxRawTokens);
      for (let i = 0; i < processedMessages.length; i++) {
        const msg = processedMessages[i].msg;
        if (i < cutoffIndex && 'modelTextSummaries' in msg && msg.modelTextSummaries?.[ctx.modelId]) {
          processedMessages[i].text = msg.modelTextSummaries[ctx.modelId];
          hasBeenSummarized = true;
        }
      }
    }
  }

  const currentLocationId = ctx.currentLocationId;
  const locs = ctx.interactionData.locations;
  const recentInteractors = new Set<string>();
  const recentSlice = filteredMessages
    .filter((m): m is TextMessage => isTextMessage(m))
    .slice(-RECENT_INTERACTION_WINDOW);

  for (let ri = 0; ri < recentSlice.length; ri++) {
    const msg = recentSlice[ri];
    if (msg.character.id === ctx.characterId) {
      if (ri > 0) recentInteractors.add(recentSlice[ri - 1].character.id);
      if (ri < recentSlice.length - 1) recentInteractors.add(recentSlice[ri + 1].character.id);
    } else {
      if (ri > 0 && recentSlice[ri - 1].character.id === ctx.characterId) recentInteractors.add(msg.character.id);
      if (ri < recentSlice.length - 1 && recentSlice[ri + 1].character.id === ctx.characterId) recentInteractors.add(msg.character.id);
    }
  }

  const hasLocationData = !!locs && locs.length > 0 && currentLocationId !== undefined;
  const locationVisitSummaries: { characterName: string; locationName: string; summary: string }[] = [];
  if (hasLocationData) {
    const seenSummaries = new Set<string>();
    for (const msg of visibleMessages) {
      if (msg.messageType === 'applicationProgrammingInterface' || !msg.character?.id) continue;
      if (protagonistIds.has(msg.character.id)) continue;
      if (msg.character.id === ctx.characterId && normalizeTimelineId(msg.timelineId) === ctx.timelineId) continue;

      const summary = (msg as ChatMessage).modelInteractionTextSummaries?.[ctx.modelId];
      if (!summary) continue;
      if (seenSummaries.has(msg.id)) continue;
      seenSummaries.add(msg.id);

      const msgLoc = messageLocationMap.get(msg.id);
      if (msgLoc !== undefined && msgLoc !== currentLocationId) {
        const loc = locs.find(l => l.id === msgLoc);
        const locName = resolveInnerText(loc?.name || 'Unknown Location', ctx, ctx.delimiters);
        locationVisitSummaries.push({
          characterName: getFullDisplayName(
            msg.character,
            ctx.participants,
            ctx.knownNames,
            ctx.characterId,
            msg.timelineId,
            ctx.timelineId,
            ctx.interactionData,
          ),
          locationName: locName,
          summary,
        });
      }
    }
  }

  const outputMessages = processedMessages.filter((p) => {
    if (p.msg.messageType === 'applicationProgrammingInterface') {
      if (hasLocationData && p.locationId !== undefined && p.locationId !== currentLocationId && p.locationId !== 'global') {
        return false;
      }
      return true;
    }
    if (hasLocationData) {
      const charLocationId = p.locationId;
      if (charLocationId !== undefined && charLocationId !== currentLocationId) {
        return false;
      }
    }
    if (protagonistIds.has(p.msg.character.id)) return true;
    if (p.msg.character.id === ctx.characterId) return true;
    if (recentInteractors.has(p.msg.character.id)) return true;
    if (hasLocationData && p.locationId === undefined) return true;
    if (!hasLocationData) return true;
    return false;
  });

  // ─── AMNESIA: RIBOT'S LAW (HISTORY SUPPRESSION) ───────────────────────────────
  // Recent messages are forgotten first. Deterministic per message ID so results
  // stay stable across turns (no cache invalidation, no narrative flickering).
  const historySuppression = ctx.characterSuppressions?.history ?? 0;
  if (historySuppression > 0 && outputMessages.length > 0) {
    const N = outputMessages.length;
    for (let i = N - 1; i >= 0; i--) {
      // i=0 is oldest (lowest forget chance), i=N-1 is newest (highest forget chance)
      const recencyWeight = (i + 1) / N;
      const forgetChance = historySuppression * recencyWeight;
      const roll = hashStringTo01(outputMessages[i].msg.id);
      if (roll < forgetChance) {
        outputMessages.splice(i, 1);
      }
    }
  }

  if ((shouldPruneRepetitions || shouldPrunePhrasePatterns) && outputMessages.length > 0) {
    const prunedTexts = pruneHistoryRepetitions(ctx, filteredMessages, messageLocationMap, outputMessages, {
      repetitionRemoval: shouldPruneRepetitions,
      patternRemoval: shouldPrunePhrasePatterns,
    });
    for (const entry of outputMessages) {
      const pruned = prunedTexts.get(entry.msg.id);
      if (pruned === undefined) continue;
      entry.text = pruned;
      prunedMessageTextMap.set(entry.msg.id, pruned);
    }
  }

  const chatHistoryArray: string[] = [];
  const timestampedChatHistoryArray: string[] = [];
  const pushLine = (line: string, timestampedLine = line) => {
    chatHistoryArray.push(line);
    timestampedChatHistoryArray.push(timestampedLine);
  };
  // Some templates ([INST]) have no name tag, so the time leads the message itself.
  const hasNameTags = ctx.delimiters.turnStart('\u0000').includes('\u0000');

  if (locationVisitSummaries.length > 0) {
    for (const lvs of locationVisitSummaries) {
      pushLine(`${ctx.delimiters.blockStart('system')}[Memory of ${lvs.locationName}] As ${lvs.characterName}: ${lvs.summary}${ctx.delimiters.blockEnd}`);
    }
    hasBeenSummarized = true;
  }

  const currentLocation = ctx.currentLocation;
  if (currentLocation) {
    const sceneName = resolveInnerText(currentLocation.name || 'Unknown Location', ctx, ctx.delimiters);
    pushLine(`${ctx.delimiters.turnStart('system')}[Scene: ${sceneName}]${ctx.delimiters.turnEnd}`);
  }

  for (const p of outputMessages) {
    if (p.msg.messageType === 'applicationProgrammingInterface') {
      const cleanApiText = p.text.trim();
      if (!cleanApiText) continue;
      const replacedApiText = resolveInnerText(cleanApiText, ctx, ctx.delimiters);
      const apiLabel = `${p.msg.applicationProgrammingInterfaceOrganization} — ${p.msg.applicationProgrammingInterface}`;
      pushLine(
        `${ctx.delimiters.blockStart('system')}[API Result: ${apiLabel}]\n${replacedApiText}${ctx.delimiters.blockEnd}`
      );
      continue;
    }

    const msgTimelineId = normalizeTimelineId(p.msg.timelineId);
    const isSelf = p.msg.character.id === ctx.characterId && msgTimelineId === ctx.timelineId;
    if (p.msg.messageType === 'tool' && !isSelf) continue;

    const roleStr = getResolvedDisplayName(p.msg.character, ctx, undefined, msgTimelineId);
    const isWhisper = p.msg.messageType === 'whisper';
    const isTool = p.msg.messageType === 'tool';
    const whisperSuffix = isWhisper ? ' [Whisper]' : isTool ? ' [Tool]' : '';
    const finalRoleStr = `${roleStr}${whisperSuffix}`;

    let historyText = p.text;
    if (!isSelf) {
      historyText = sanitizeThinkingSyntax(historyText);
      historyText = sanitizeToolSyntax(
        historyText,
        (p.msg as ChatMessage).toolExecutionResults,
        false
      );
    }
    const replacedText = resolveInnerText(historyText, ctx, ctx.delimiters);
    const toTurn = (speaker: string, lead = '') =>
      `${ctx.delimiters.turnStart(speaker)}${lead}${replacedText}${ctx.delimiters.turnEnd}`;
    const plainTurn = toTurn(finalRoleStr);
    const timestamp = formatMessageTimestamp(p.msg.firstCreatedTimestamp, timeZone);
    if (!timestamp) pushLine(plainTurn);
    else if (hasNameTags) pushLine(plainTurn, toTurn(`${timestamp} ${finalRoleStr}`));
    else pushLine(plainTurn, toTurn(finalRoleStr, `${timestamp} `));
  }

  return { chatHistoryArray, timestampedChatHistoryArray, hasBeenSummarized, outputMessages, prunedMessageTextMap };
}
