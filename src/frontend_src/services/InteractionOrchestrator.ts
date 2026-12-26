// src/frontend_src/services/InteractionOrchestrator.ts

import type {
    Character, InteractionData, HistoryMessage, InteractionMessage,
    ChatMessage, Location, PromptBlock, RawInteractionData, promptBlockType, Profile,
    HandleServerResponseResult, wakeReason,
} from '../types';
import {
    getEffectiveChatProbability, consumeChatStaminaForMessage,
    consumeActionStaminaForMessage, generateActionStaminaForInteractionData,
    generateChatStaminaForInteractionData, getEffectiveChatImpatienceSensitivity,
    getEffectiveMaximumChatStamina, getEffectiveMaximumActionStamina,
} from '../utilities/characterLogic';
import {
    getCurrentLocationId, findReachableLocationByRegularExpression,
    getReachableLocationsByCharacter, sampleLocationForCharacter,
    assignInitialLocationsIfNeeded, getCoLocatedParticipants,
    cloneLocationHistories,
} from '../utilities/locationLogic';
import { cloneTransportHistories } from '../utilities/transportLogic';
import {
    findLatestMessage,
    createMessage,
    resolveInitialCurrentTools,
    getCharacterTimelineInstances,
    type CharacterTimelineInstance,
} from '../utilities/messageLogic';
import {
    getCharacterTimelineKey,
    getMaxCharacterTimelineId,
    normalizeTimelineId,
    parseCharacterTimelineKey,
} from '../utilities/timelineLogic';
import { timelineIdSeparator } from '../dictionaries/stringList';
import { v4 as uuidv4 } from 'uuid';
import {
    countParagraphs,
    computeGlobalScore,
    computeChatScore,
    computeActionScore,
    weightedSample,
    computeModulatedStaminaRegenerationAmounts,
    computeEffectiveSkip,
    computeChatStaminaConsumptionCost,
    computeMovementCost,
    computeEffectiveWakeSkip,
    computeStimulusWakeProbability,
    computeSleepStimulusSalience,
    getLiveTotalStaminaRatio,
    computeInterSpeakerTurnOffsetMs,
    getCompletedMessageTimestamp,
} from '../utilities/characterRealismLogic';
import {
    buildDecisionMultimodalContext,
    getParticipantTag,
    sanitizeThinkingSyntax,
    sanitizeToolSyntax,
} from '../utilities/promptLogic';
import { cloneFileHistories } from '../utilities/fileHistoryLogic';
import { getDecisionModelEngine } from './DecisionModelEngine';

export interface TurnExecutionOutcome extends HandleServerResponseResult {
    wasVoiced?: boolean;
}

type TurnExecutor = (
    data: InteractionData,
    character: Character,
    signal: AbortSignal,
    timelineId?: number
) => Promise<TurnExecutionOutcome | null>;

export interface TurnSequenceOptions {
    singleTurn?: boolean;
    proactiveFollowUp?: boolean;
    excludeFromSequence?: Set<string>;
    allPromptBlocks?: PromptBlock[];
    allRawInteractionDataShells?: RawInteractionData[];
    precedingDeliveredTurn?: {
        observableText: string;
        wasVoiced: boolean;
    };
}

const DECISION_MODEL_TIMEOUT_MS = 5000;

const DECISION_EXCLUDED_BLOCKS: ReadonlySet<promptBlockType | string> = new Set([
    'Chat History',
    'Text Injection',
    'Tool Instructions',
    'Tool Message Instructions',
    'Paragraph Count Instructions',
    'Pattern Removal',
    'Repetition Removal',
    'Anti-Repetition Nudge',
    'Dialogue Prompt',
    'Starter Prompt',
    'Meta Think Instructions',
]);

function hasText(msg: HistoryMessage): msg is ChatMessage {
    return msg.messageType === 'chat' || msg.messageType === 'whisper';
}

function formatCharacterNameWithAliases(char: Character, timelineId?: number): string {
    const aliases = (char.aliases || []).map(a => a.trim()).filter(Boolean);
    const base = aliases.length === 0 ? char.name : `${char.name} (also known as: ${aliases.join(', ')})`;
    const norm = normalizeTimelineId(timelineId);
    return norm !== undefined ? `${base} (${timelineIdSeparator}${norm})` : base;
}

function normalizePoolWeights<T>(entries: { item: T; weight: number }[]): { item: T; weight: number }[] {
    const positive = entries.filter(e => e.weight > 0);
    if (positive.length === 0) return [];
    const hasInfinite = positive.some(e => e.weight === Number.POSITIVE_INFINITY);
    if (!hasInfinite) return positive;
    return positive
        .filter(e => e.weight === Number.POSITIVE_INFINITY)
        .map(e => ({ item: e.item, weight: 1 }));
}

function waitAbortableMs(ms: number, signal: AbortSignal): Promise<void> {
    if (!(ms > 0) || signal.aborted) return Promise.resolve();
    return new Promise<void>((resolve) => {
        const onAbort = () => {
            clearTimeout(timer);
            resolve();
        };
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal.addEventListener('abort', onAbort, { once: true });
    });
}

async function computeNextSpeakerProbabilities(
    data: InteractionData,
    chatEligible: CharacterTimelineInstance[],
    protagonistLocIds: Set<string>,
    hasLocations: boolean,
    signal: AbortSignal,
    allPromptBlocks: PromptBlock[] = [],
    allRawInteractionDataShells: RawInteractionData[] = [],
    proactiveFollowUp = false,
): Promise<Record<string, number> | undefined> {
    const dmEngine = getDecisionModelEngine();
    if (chatEligible.length === 0 || !dmEngine.isReady() || signal.aborted) return undefined;

    const allInstances = getCharacterTimelineInstances(data);
    const coLocatedInstances = hasLocations && protagonistLocIds.size > 0
        ? allInstances.filter(inst => {
            const locId = getCurrentLocationId(data, inst.character, inst.timelineId);
            return locId !== undefined && protagonistLocIds.has(locId);
        })
        : allInstances;

    const N = coLocatedInstances.length;
    if (N <= 0) return undefined;

    const participantById = new Map<string, Character>(
        data.participants.map(p => [p.id, p])
    );

    const relevantMessages: ChatMessage[] = [];
    if (hasLocations && protagonistLocIds.size > 0) {
        for (const [locId, msgs] of Object.entries(data.interactionHistories || {})) {
            if (!protagonistLocIds.has(locId)) continue;
            for (const m of msgs) {
                if (hasText(m)) relevantMessages.push(m);
            }
        }
        relevantMessages.sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);
    } else {
        const allMsgs = Object.values(data.interactionHistories || {})
            .flat()
            .sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);
        for (const m of allMsgs) {
            if (hasText(m)) relevantMessages.push(m);
        }
    }

    const lastNMessages = relevantMessages.slice(-N);
    if (lastNMessages.length === 0) return undefined;

    const recentMessagesText = lastNMessages
        .map(m => {
            const clean = sanitizeToolSyntax(
                sanitizeThinkingSyntax(m.text),
                m.toolExecutionResults,
                true
            ).trim();
            const fullChar = participantById.get(m.character.id) || m.character;
            const speakerLabel = formatCharacterNameWithAliases(fullChar, m.timelineId);
            return `[${speakerLabel}]: ${clean}`;
        })
        .join('\n');

    if (!recentMessagesText) return undefined;

    const latestRelevantMsg = lastNMessages[lastNMessages.length - 1];
    const lastCompletedAt = getCompletedMessageTimestamp(latestRelevantMsg);
    const elapsedSilenceSec = Math.max(0, (Date.now() - lastCompletedAt) / 1000);

    const anchorInst = chatEligible[0];
    const anchorChar = participantById.get(anchorInst.character.id) || anchorInst.character;
    const { envStateText, images } = await buildDecisionMultimodalContext({
        data,
        character: anchorChar,
        timelineId: anchorInst.timelineId,
        modelId: dmEngine.getSelectedModelId() || 'decision',
        allPromptBlocks,
        allRawInteractionDataShells,
        excludedBlockTypes: DECISION_EXCLUDED_BLOCKS,
        signal,
        includeActiveWorkspaceImages: true,
    });

    if (signal.aborted) return undefined;

    const participantMappingLines: string[] = [];
    for (const inst of coLocatedInstances) {
        if (!inst.isProtagonistInstance) continue;
        const fullProtagonist = participantById.get(inst.character.id) || inst.character;
        const tag = getParticipantTag(fullProtagonist, data.participants, inst.timelineId);
        participantMappingLines.push(`${tag}: ${formatCharacterNameWithAliases(fullProtagonist, inst.timelineId)} (Protagonist)`);
    }

    const characterPromptParts: string[] = [];
    const criteria: Record<string, string | null> = {};
    for (const inst of chatEligible) {
        const char = inst.character;
        const key = getCharacterTimelineKey(char.id, inst.timelineId);
        const fullChar = participantById.get(char.id) || char;
        const identityLabel = formatCharacterNameWithAliases(fullChar, inst.timelineId);
        const tag = getParticipantTag(fullChar, data.participants, inst.timelineId);

        const hasSystemPromptInEnv = envStateText.includes(`${tag} Prompt:`);
        const hasThinkPromptInEnv = Boolean(fullChar.thinkPrompt && envStateText.includes(fullChar.thinkPrompt));

        const charParts = [
            `Candidate Character (${tag}): ${identityLabel}`,
            !hasSystemPromptInEnv && fullChar.systemPrompt ? `Character Prompt: ${fullChar.systemPrompt}` : '',
            !hasThinkPromptInEnv && fullChar.thinkPrompt ? `Character Thoughts: ${fullChar.thinkPrompt}` : '',
        ].filter(Boolean);
        characterPromptParts.push(charParts.join('\n'));

        criteria[`speak:${key}`] = proactiveFollowUp
            ? `${identityLabel} - follows up proactively after ${elapsedSilenceSec.toFixed(1)}s of silence`
            : `${identityLabel} - speaks or responds to the conversation`;
        criteria[`no_action:${key}`] = proactiveFollowUp
            ? `${identityLabel} - stays silent and gives more space`
            : `${identityLabel} - takes no action and stays silent`;
    }

    const stateText = [
        envStateText,
        `Recent Messages:\n${recentMessagesText}`,
        proactiveFollowUp
            ? `Elapsed Silence Since Last Message: ${elapsedSilenceSec.toFixed(1)}s with no reply from the listener.`
            : '',
    ].filter(Boolean).join('\n\n');

    const instructions = [
        participantMappingLines.length > 0 ? participantMappingLines.join('\n') : '',
        characterPromptParts.length > 0 ? characterPromptParts.join('\n\n') : '',
        proactiveFollowUp
            ? `A conversational silence of ${elapsedSilenceSec.toFixed(1)}s has elapsed without a reply. Based on the environment, time, images, each character's prompt, name/aliases, and the recent messages, should the character follow up proactively now or stay silent and give more space?`
            : "Based on the environment, time, images, each character's prompt, name/aliases, and the recent messages, which character action (speaking/responding vs. taking no action and staying silent) is most natural next?",
    ].filter(Boolean).join('\n\n');

    const timeoutCtrl = new AbortController();
    const onAbort = () => timeoutCtrl.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    const timeoutId = setTimeout(() => timeoutCtrl.abort(), DECISION_MODEL_TIMEOUT_MS);

    try {
        const probs = await dmEngine.askChoiceProbabilities(
            stateText,
            instructions,
            criteria,
            {
                ...(images.length > 0 ? { images } : {}),
                signal: timeoutCtrl.signal,
                metadata: {
                    numberOfMessages: lastNMessages.length,
                    numberOfImages: images.length,
                },
            },
        );
        return probs;
    } catch (e) {
        if (!signal.aborted) {
            console.warn('[InteractionOrchestrator] Decision model turn probability evaluation failed/timed out:', e);
        }
        return undefined;
    } finally {
        clearTimeout(timeoutId);
        signal.removeEventListener('abort', onAbort);
    }
}

async function computeMoverLocationProbabilities(
    data: InteractionData,
    mover: Character,
    moverTimelineId: number | undefined,
    currentLocation: Location | undefined,
    reachable: Location[],
    signal: AbortSignal,
    allPromptBlocks: PromptBlock[] = [],
    allRawInteractionDataShells: RawInteractionData[] = [],
): Promise<Record<string, number> | undefined> {
    const dmEngine = getDecisionModelEngine();
    const candidateLocations = [
        ...(currentLocation ? [currentLocation] : []),
        ...reachable,
    ].filter(loc => {
        const charWeight = loc.characterWeights?.[mover.id];
        const w = charWeight !== undefined ? charWeight : (loc.globalWeight || 0);
        return w > 0;
    });

    if (candidateLocations.length <= 1 || !dmEngine.isReady() || signal.aborted) return undefined;

    const { envStateText, images } = await buildDecisionMultimodalContext({
        data,
        character: mover,
        timelineId: moverTimelineId,
        modelId: dmEngine.getSelectedModelId() || 'decision',
        allPromptBlocks,
        allRawInteractionDataShells,
        excludedBlockTypes: DECISION_EXCLUDED_BLOCKS,
        signal,
        includeActiveWorkspaceImages: false,
    });

    if (signal.aborted) return undefined;

    const criteria: Record<string, string | null> = {};
    for (const loc of candidateLocations) {
        const locName = loc.name || 'Unknown Location';
        const isCurrent = currentLocation && loc.id === currentLocation.id;
        const labelPrefix = isCurrent ? `${locName} (Stay at current location)` : locName;
        criteria[loc.id] = loc.text ? `${labelPrefix} - ${loc.text}` : labelPrefix;
    }

    const coLocatedOthers = currentLocation ? getCoLocatedParticipants(data, mover, moverTimelineId) : [];
    const participantMappingLines: string[] = [];
    for (const other of coLocatedOthers) {
        const otherMaxT = getMaxCharacterTimelineId(data, other.id);
        const tag = getParticipantTag(other, data.participants, otherMaxT);
        participantMappingLines.push(`${tag}: ${formatCharacterNameWithAliases(other, otherMaxT)}`);
    }

    const moverIdentity = formatCharacterNameWithAliases(mover, moverTimelineId);
    const moverTag = getParticipantTag(mover, data.participants, moverTimelineId);
    const hasSystemPromptInEnv = envStateText.includes(`${moverTag} Prompt:`);
    const hasThinkPromptInEnv = Boolean(mover.thinkPrompt && envStateText.includes(mover.thinkPrompt));

    const characterPromptParts = [
        participantMappingLines.length > 0 ? participantMappingLines.join('\n') : '',
        `Character (${moverTag}): ${moverIdentity}`,
        !hasSystemPromptInEnv && mover.systemPrompt ? `Character Prompt: ${mover.systemPrompt}` : '',
        !hasThinkPromptInEnv && mover.thinkPrompt ? `Character Thoughts: ${mover.thinkPrompt}` : '',
    ].filter(Boolean);

    const instructions = `${characterPromptParts.join('\n')}\n\nBased on ${moverIdentity}'s character prompt, current location, images, environment, weather, sky view, and time, should ${mover.name} stay at their current location or travel to one of the reachable locations?`;

    const timeoutCtrl = new AbortController();
    const onAbort = () => timeoutCtrl.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    const timeoutId = setTimeout(() => timeoutCtrl.abort(), DECISION_MODEL_TIMEOUT_MS);

    try {
        return await dmEngine.askChoiceProbabilities(
            envStateText || `Character (${moverTag}): ${moverIdentity}`,
            instructions,
            criteria,
            {
                ...(images.length > 0 ? { images } : {}),
                signal: timeoutCtrl.signal,
                ...(images.length > 0 ? { metadata: { numberOfImages: images.length } } : {}),
            },
        );
    } catch (e) {
        if (!signal.aborted) {
            console.warn('[InteractionOrchestrator] Decision model movement probability evaluation failed/timed out:', e);
        }
        return undefined;
    } finally {
        clearTimeout(timeoutId);
        signal.removeEventListener('abort', onAbort);
    }
}

function isInstanceCoLocatedWithAnyProtagonist(
    data: InteractionData,
    inst: CharacterTimelineInstance,
    protagonistLocIds: Set<string>,
    hasLocations: boolean,
): boolean {
    if (!hasLocations || protagonistLocIds.size === 0) return true;
    const charLoc = getCurrentLocationId(data, inst.character, inst.timelineId);
    return charLoc !== undefined && protagonistLocIds.has(charLoc);
}

function isExcludedKey(excludeSet: Set<string> | undefined, characterId: string, timelineId?: number): boolean {
    if (!excludeSet || excludeSet.size === 0) return false;
    return excludeSet.has(getCharacterTimelineKey(characterId, normalizeTimelineId(timelineId)));
}

function isInstanceUnconscious(
    data: InteractionData,
    inst: CharacterTimelineInstance,
): boolean {
    const latest = findLatestMessage(data, inst.character, undefined, inst.timelineId)?.message;
    return latest?.unconsciousDuration !== undefined && latest.unconsciousDuration > 0;
}

async function computeSleepWakeDmProbability(
    data: InteractionData,
    inst: CharacterTimelineInstance,
    stimulusText: string,
    signal: AbortSignal,
    options?: TurnSequenceOptions,
): Promise<number | undefined> {
    const dmEngine = getDecisionModelEngine();
    if (!dmEngine.isReady() || signal.aborted) return undefined;
    const { envStateText, images } = await buildDecisionMultimodalContext({
        data,
        character: inst.character,
        timelineId: inst.timelineId,
        modelId: dmEngine.getSelectedModelId() || 'decision',
        allPromptBlocks: options?.allPromptBlocks ?? [],
        allRawInteractionDataShells: options?.allRawInteractionDataShells ?? [],
        excludedBlockTypes: DECISION_EXCLUDED_BLOCKS,
        signal,
        includeActiveWorkspaceImages: false,
    });
    if (signal.aborted) return undefined;
    const latest = findLatestMessage(data, inst.character, undefined, inst.timelineId)?.message;
    const remaining = latest?.unconsciousDuration ?? 0;
    const r = getLiveTotalStaminaRatio(inst.character, data, inst.timelineId);
    const sleeperLabel = formatCharacterNameWithAliases(inst.character, inst.timelineId);
    const stateText = [
        envStateText,
        `Sleeper Status: ${sleeperLabel} is asleep with ${remaining} turn(s) remaining and ${Math.round(r * 100)}% stamina.`,
        `Recent Disturbance:\n${stimulusText}`,
    ].filter(Boolean).join('\n\n');
    const instructions = `Based on ${sleeperLabel}'s character prompt, sleep depth, stamina, and the disturbance, should ${inst.character.name} wake up now or stay asleep?`;
    const timeoutCtrl = new AbortController();
    const onAbort = () => timeoutCtrl.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    const timeoutId = setTimeout(() => timeoutCtrl.abort(), DECISION_MODEL_TIMEOUT_MS);
    try {
        const probs = await dmEngine.askChoiceProbabilities(
            stateText,
            instructions,
            {
                wake: `${sleeperLabel} wakes up from the disturbance`,
                stay_asleep: `${sleeperLabel} stays asleep despite the disturbance`,
            },
            { ...(images.length > 0 ? { images } : {}), signal: timeoutCtrl.signal },
        );
        return probs?.wake;
    } catch {
        return undefined;
    } finally {
        clearTimeout(timeoutId);
        signal.removeEventListener('abort', onAbort);
    }
}

async function decrementUnconsciousDurations(
    data: InteractionData,
    signal: AbortSignal,
    options?: TurnSequenceOptions,
): Promise<InteractionData> {
    const instances = getCharacterTimelineInstances(data);
    let updatedHistories: Record<string, HistoryMessage[]> | null = null;
    let sequenceTime = Date.now();

    for (const inst of instances) {
        if (signal.aborted) break;
        const latest = findLatestMessage(data, inst.character, undefined, inst.timelineId);
        const currentDuration = latest?.message.unconsciousDuration;
        if (!latest || currentDuration === undefined || currentDuration <= 0) continue;

        if (!updatedHistories) {
            updatedHistories = {};
            for (const [locId, msgs] of Object.entries(data.interactionHistories || {})) {
                updatedHistories[locId] = [...msgs];
            }
        }

        const profile = data.profile;
        const maxChat = getEffectiveMaximumChatStamina(inst.character, profile);
        const maxAction = getEffectiveMaximumActionStamina(inst.character, profile);
        const { chatRegen, actionRegen } = computeModulatedStaminaRegenerationAmounts(inst.character, data, inst.timelineId);
        const bankedChat = Math.min(maxChat, (latest.message.remainingChatStamina ?? maxChat) + chatRegen);
        const bankedAction = Math.min(maxAction, (latest.message.remainingActionStamina ?? maxAction) + actionRegen);

        const locId = latest.locationId || 'global';
        const since = latest.message.lastUpdatedTimestamp || latest.message.firstCreatedTimestamp;
        const instNormTimeline = normalizeTimelineId(inst.timelineId);
        const stimulusTexts: string[] = [];
        let stimulusScore = 0;

        for (const m of (data.interactionHistories?.[locId] || [])) {
            const mStamp = m.lastUpdatedTimestamp || m.firstCreatedTimestamp;
            if (mStamp <= since) continue;
            if (m.messageType !== 'chat' && m.messageType !== 'whisper' && m.messageType !== 'narration') continue;
            if (m.character?.id === inst.character.id && normalizeTimelineId(m.timelineId) === instNormTimeline) continue;
            if (m.messageType === 'whisper') {
                const targeted = (m.targetCharacterIds || []).some(tid => {
                    const parsed = parseCharacterTimelineKey(tid);
                    if (parsed.characterId !== inst.character.id) return false;
                    if (parsed.timelineId === undefined && !parsed.explicitBaseTimeline) return true;
                    return normalizeTimelineId(parsed.timelineId) === instNormTimeline;
                });
                if (!targeted) continue;
            }
            const clean = sanitizeToolSyntax(sanitizeThinkingSyntax(m.text), (m as ChatMessage).toolExecutionResults, true);
            const salience = computeSleepStimulusSalience(clean);
            if (salience > stimulusScore) stimulusScore = salience;
            if (clean.trim()) stimulusTexts.push(clean.trim());
        }

        let nextDuration = currentDuration > 1 ? currentDuration - 1 : 0;
        let wakeReasonValue: wakeReason | undefined;

        if (stimulusScore > 0) {
            const dmProb = await computeSleepWakeDmProbability(data, inst, stimulusTexts.slice(-6).join('\n'), signal, options);
            const wakeProb = computeStimulusWakeProbability(inst.character, data, currentDuration, stimulusScore, dmProb, inst.timelineId);
            if (Math.random() < wakeProb) {
                nextDuration = 0;
                wakeReasonValue = 'disturbed';
            }
        }
        if (nextDuration > 0) {
            const wakeSkip = computeEffectiveWakeSkip(inst.character, data, currentDuration, inst.timelineId);
            if (Math.random() >= wakeSkip) {
                nextDuration = 0;
                wakeReasonValue = 'rested';
            }
        }
        if (nextDuration === 0 && wakeReasonValue === undefined) wakeReasonValue = 'natural';

        sequenceTime++;
        const tickMsg = createMessage(inst.character, {
            messageType: 'interaction',
            unconsciousDuration: nextDuration,
            ...(nextDuration === 0 && wakeReasonValue !== undefined ? { wakeReason: wakeReasonValue } : {}),
            remainingChatStamina: bankedChat,
            remainingActionStamina: bankedAction,
            timelineId: inst.timelineId,
            timestamp: sequenceTime,
            previousMessage: latest.message,
            interactionData: { ...data, interactionHistories: updatedHistories },
        });

        if (!updatedHistories[locId]) updatedHistories[locId] = [];
        updatedHistories[locId].push(tickMsg);
    }

    if (!updatedHistories) return data;
    const totalMessages = Object.values(updatedHistories).reduce((sum, msgs) => sum + msgs.length, 0);
    return { ...data, interactionHistories: updatedHistories, numberOfMessages: totalMessages, lastUpdatedTimestamp: sequenceTime };
}

export async function runTurnSequence(
    currentInteractionData: InteractionData,
    executor: TurnExecutor,
    abortController: AbortController,
    onSpeakerChange?: (char: Character | null) => void,
    onIntermediateData?: (data: InteractionData) => void,
    options?: TurnSequenceOptions
): Promise<{ interactionData: InteractionData; isCompleted: boolean } | null> {

    const emitIntermediateData = (data: InteractionData) => {
        if (!onIntermediateData || abortController.signal.aborted) return;
        const newHistories: Record<string, HistoryMessage[]> = {};
        for (const [locId, msgs] of Object.entries(data.interactionHistories || {})) {
            newHistories[locId] = [...msgs];
        }
        onIntermediateData({
            ...data,
            interactionHistories: newHistories,
            locationHistories: cloneLocationHistories(data.locationHistories),
            transportHistories: cloneTransportHistories(data.transportHistories),
            fileHistories: cloneFileHistories(data.fileHistories),
        });
    };

    const profile: Profile | undefined = currentInteractionData.profile;
    const isProactiveFollowUp = Boolean(options?.proactiveFollowUp);

    // Clone individual HistoryMessage wrappers so stamina regeneration/consumption never mutates
    // Zustand store references in-place or clobbers `deliveredAt` timestamps on aborted/silent ticks.
    const initialHistories: Record<string, HistoryMessage[]> = {};
    let initialTotalMessages = 0;
    for (const [locId, msgs] of Object.entries(currentInteractionData.interactionHistories || {})) {
        initialHistories[locId] = msgs.map(m => ({ ...m }));
        initialTotalMessages += msgs.length;
    }

    let workingData: InteractionData = {
        ...currentInteractionData,
        interactionHistories: initialHistories,
        locationHistories: cloneLocationHistories(currentInteractionData.locationHistories),
        transportHistories: cloneTransportHistories(currentInteractionData.transportHistories),
        fileHistories: cloneFileHistories(currentInteractionData.fileHistories),
    };

    const preAssignData = workingData;
    workingData = assignInitialLocationsIfNeeded(workingData);
    const postAssignTotalMessages = Object.values(workingData.interactionHistories || {}).reduce(
        (sum, msgs) => sum + msgs.length,
        0,
    );
    let didAnyTurnOrMovementOccur =
        workingData !== preAssignData || postAssignTotalMessages !== initialTotalMessages;

    const allMessages = Object.values(workingData.interactionHistories || {})
        .flat()
        .sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);
    const lastChatEntry = [...allMessages].reverse().find(m => hasText(m));
    let triggeringMessageText = lastChatEntry && hasText(lastChatEntry) ? (lastChatEntry as ChatMessage).text : undefined;

    const spokenThisSequence = new Set<string>(options?.excludeFromSequence || []);
    const actedThisSequence = new Set<string>(options?.excludeFromSequence || []);
    const chatRefusedThisSequence = new Set<string>();
    const regeneratedStaminaKeys = new Set<string>();

    let lastDeliveredAiTurn: { observableText: string; wasVoiced: boolean } | null =
        options?.precedingDeliveredTurn ?? null;
    let sequenceCompleted = true;

    while (!abortController.signal.aborted) {
        const allInstances = getCharacterTimelineInstances(workingData);
        const allAI = allInstances.filter(inst => !inst.isProtagonistInstance);

        const hasLocations = Boolean(workingData.locations && workingData.locations.length > 0);
        const protagonistLocIds = new Set<string>();
        if (hasLocations) {
            for (const inst of allInstances) {
                if (!inst.isProtagonistInstance) continue;
                const locId = getCurrentLocationId(workingData, inst.character, inst.timelineId);
                if (locId !== undefined) protagonistLocIds.add(locId);
            }
            if (protagonistLocIds.size === 0) {
                for (const pId of (workingData.protagonistIds || [])) {
                    const baseId = parseCharacterTimelineKey(pId).characterId;
                    const p = workingData.participants.find(part => part.id === baseId);
                    if (p) {
                        const maxTimeline = getMaxCharacterTimelineId(workingData, p.id);
                        const locId = getCurrentLocationId(workingData, p, maxTimeline);
                        if (locId !== undefined) protagonistLocIds.add(locId);
                    }
                }
            }
        }

        const remaining = allAI.filter(inst => {
            const k = getCharacterTimelineKey(inst.character.id, normalizeTimelineId(inst.timelineId));
            return (
                !isExcludedKey(spokenThisSequence, inst.character.id, inst.timelineId) &&
                !isExcludedKey(actedThisSequence, inst.character.id, inst.timelineId) &&
                !chatRefusedThisSequence.has(k) &&
                !isInstanceUnconscious(workingData, inst)
            );
        });
        if (remaining.length === 0) break;

        // Regenerate stamina at most once per (characterId, timelineId) per sequence, preserving prior `lastUpdatedTimestamp`
        for (const inst of remaining) {
            const instKey = getCharacterTimelineKey(inst.character.id, normalizeTimelineId(inst.timelineId));
            if (regeneratedStaminaKeys.has(instKey)) continue;
            regeneratedStaminaKeys.add(instKey);

            const latestBeforeRegen = findLatestMessage(workingData, inst.character, undefined, inst.timelineId)?.message;
            const preservedStamp = latestBeforeRegen?.lastUpdatedTimestamp;

            const { chatRegen, actionRegen } = computeModulatedStaminaRegenerationAmounts(
                inst.character,
                workingData,
                inst.timelineId,
            );
            if (chatRegen > 0) generateChatStaminaForInteractionData(workingData, chatRegen, inst.character, inst.timelineId);
            if (actionRegen > 0) generateActionStaminaForInteractionData(workingData, actionRegen, inst.character, inst.timelineId);

            if (latestBeforeRegen && preservedStamp !== undefined) {
                latestBeforeRegen.lastUpdatedTimestamp = preservedStamp;
            }
        }

        // ─── 1. PURE STAT-BASED GLOBAL LOTTERY ───
        const rawGlobalPool: { item: CharacterTimelineInstance; weight: number }[] = [];
        for (const inst of remaining) {
            const instKey = getCharacterTimelineKey(inst.character.id, normalizeTimelineId(inst.timelineId));
            if (chatRefusedThisSequence.has(instKey)) continue;
            const score = computeGlobalScore(inst.character, workingData, inst.timelineId);
            if (score > 0) rawGlobalPool.push({ item: inst, weight: score });
        }

        const globalWinner = weightedSample(normalizePoolWeights(rawGlobalPool));
        if (!globalWinner) break;

        const winnerKey = getCharacterTimelineKey(globalWinner.character.id, normalizeTimelineId(globalWinner.timelineId));
        const effectiveSkip = computeEffectiveSkip(
            globalWinner.character,
            workingData,
            triggeringMessageText,
            globalWinner.timelineId,
            isProactiveFollowUp ? { proactiveFollowUp: true } : undefined,
        );
        if (Math.random() < effectiveSkip) {
            actedThisSequence.add(winnerKey);
            if (options?.singleTurn) break;
            continue;
        }

        // ─── 2. CHECK LOCATION OF THE STAT WINNER ───
        const winnerCoLocated = isInstanceCoLocatedWithAnyProtagonist(
            workingData,
            globalWinner,
            protagonistLocIds,
            hasLocations,
        );

        if (winnerCoLocated) {
            const chatEligible = remaining.filter(inst => {
                const k = getCharacterTimelineKey(inst.character.id, normalizeTimelineId(inst.timelineId));
                if (isExcludedKey(spokenThisSequence, inst.character.id, inst.timelineId)) return false;
                if (chatRefusedThisSequence.has(k)) return false;
                return isInstanceCoLocatedWithAnyProtagonist(workingData, inst, protagonistLocIds, hasLocations);
            });

            if (chatEligible.length === 0) {
                actedThisSequence.add(winnerKey);
                if (options?.singleTurn) break;
                continue;
            }

            const decisionStartedAt = Date.now();
            const dmProbabilities = await computeNextSpeakerProbabilities(
                workingData,
                chatEligible,
                protagonistLocIds,
                hasLocations,
                abortController.signal,
                options?.allPromptBlocks,
                options?.allRawInteractionDataShells,
                isProactiveFollowUp,
            );
            const decisionElapsedMs = Date.now() - decisionStartedAt;

            if (abortController.signal.aborted) break;

            const scoredChatCandidates = chatEligible
                .map(inst => ({ inst, score: computeChatScore(inst.character, workingData, inst.timelineId) }))
                .filter(entry => entry.score > 0);

            const hasInfiniteChatScore = scoredChatCandidates.some(
                entry => entry.score === Number.POSITIVE_INFINITY
            );
            const activeChatCandidates = hasInfiniteChatScore
                ? scoredChatCandidates.filter(entry => entry.score === Number.POSITIVE_INFINITY)
                : scoredChatCandidates;

            const chatPool: {
                item: {
                    instance: CharacterTimelineInstance;
                    shouldSpeak: boolean;
                    speakProb?: number;
                    noActionProb?: number;
                };
                weight: number;
            }[] = [];

            for (const { inst, score } of activeChatCandidates) {
                const effectiveScore = hasInfiniteChatScore ? 1 : score;
                const key = getCharacterTimelineKey(inst.character.id, inst.timelineId);

                if (dmProbabilities && Object.keys(dmProbabilities).length > 0) {
                    const speakProb =
                        dmProbabilities[`speak:${key}`] ??
                        dmProbabilities[`speak:${inst.character.id}`] ??
                        dmProbabilities[inst.character.name] ??
                        dmProbabilities[inst.character.id] ??
                        0.5;
                    const noActionProb =
                        dmProbabilities[`no_action:${key}`] ??
                        dmProbabilities[`no_action:${inst.character.id}`] ??
                        (1 - speakProb);

                    const speakWeight = effectiveScore * speakProb;
                    const noActionWeight = effectiveScore * noActionProb;

                    if (speakWeight > 0) {
                        chatPool.push({
                            item: { instance: inst, shouldSpeak: true, speakProb, noActionProb },
                            weight: speakWeight,
                        });
                    }
                    if (noActionWeight > 0) {
                        chatPool.push({
                            item: { instance: inst, shouldSpeak: false, speakProb, noActionProb },
                            weight: noActionWeight,
                        });
                    }
                } else {
                    chatPool.push({ item: { instance: inst, shouldSpeak: true }, weight: effectiveScore });
                }
            }

            if (chatPool.length === 0 && activeChatCandidates.length > 0) {
                for (const { inst, score } of activeChatCandidates) {
                    const effectiveScore = hasInfiniteChatScore ? 1 : score;
                    chatPool.push({ item: { instance: inst, shouldSpeak: true }, weight: effectiveScore });
                }
            }

            const pickedDecision = weightedSample(chatPool);
            if (!pickedDecision) {
                actedThisSequence.add(winnerKey);
                if (options?.singleTurn) break;
                continue;
            }

            const speakerInst = pickedDecision.instance;
            const speaker = speakerInst.character;
            const speakerKey = getCharacterTimelineKey(speaker.id, normalizeTimelineId(speakerInst.timelineId));

            if (!pickedDecision.shouldSpeak) {
                actedThisSequence.add(speakerKey);
                chatRefusedThisSequence.add(speakerKey);
                if (options?.singleTurn) break;
                continue;
            }

            const chatProb = getEffectiveChatProbability(speaker, profile);
            const failedChatProb = isProactiveFollowUp
                ? chatProb <= 0
                : (chatProb < 1 && Math.random() >= chatProb);
            if (failedChatProb) {
                actedThisSequence.add(speakerKey);
                chatRefusedThisSequence.add(speakerKey);
                if (options?.singleTurn) break;
                continue;
            }

            // ─── FLOOR-TRANSFER OFFSET (FTO) BETWEEN CONSECUTIVE AI SPEAKERS ───
            if (lastDeliveredAiTurn) {
                const targetFtoMs = computeInterSpeakerTurnOffsetMs({
                    speaker,
                    data: workingData,
                    timelineId: speakerInst.timelineId,
                    precedingObservableText: lastDeliveredAiTurn.observableText,
                    wasPrecedingTurnVoiced: lastDeliveredAiTurn.wasVoiced,
                    speakProbability: pickedDecision.speakProb,
                    noActionProbability: pickedDecision.noActionProb,
                });
                const remainingFtoMs = targetFtoMs - decisionElapsedMs;
                if (remainingFtoMs > 0) {
                    await waitAbortableMs(remainingFtoMs, abortController.signal);
                }
                if (abortController.signal.aborted) break;
            }

            if (onSpeakerChange) onSpeakerChange(speaker);

            const preExecMsgIds = new Set<string>();
            for (const msgs of Object.values(workingData.interactionHistories || {})) {
                for (const m of msgs) preExecMsgIds.add(m.id);
            }

            const result = await executor(workingData, speaker, abortController.signal, speakerInst.timelineId);

            if (!result) {
                sequenceCompleted = false;
                break;
            }

            didAnyTurnOrMovementOccur = true;

            if (!result.isCompleted) {
                sequenceCompleted = false;
            }

            // Clone history arrays & target message before post-turn stamina/arrival updates so Zustand state stays immutable
            const nextHistories: Record<string, HistoryMessage[]> = {};
            for (const [locId, msgs] of Object.entries(result.interactionData.interactionHistories || {})) {
                nextHistories[locId] = [...msgs];
            }
            const resultData: InteractionData = {
                ...result.interactionData,
                interactionHistories: nextHistories,
            };

            const speakerNormTimeline = normalizeTimelineId(speakerInst.timelineId);
            const allResultMessages = Object.values(resultData.interactionHistories || {})
                .flat()
                .sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);

            // Locate the speaker's newly added ChatMessage/WhisperMessage even if pending tools appended 'interaction' messages after it
            const newlyAddedSpeakerChatMsg = [...allResultMessages]
                .reverse()
                .find(
                    (m): m is ChatMessage =>
                        !preExecMsgIds.has(m.id) &&
                        hasText(m) &&
                        m.character?.id === speaker.id &&
                        normalizeTimelineId(m.timelineId) === speakerNormTimeline,
                );

            if (newlyAddedSpeakerChatMsg) {
                const deliveredCleanText = sanitizeToolSyntax(
                    sanitizeThinkingSyntax(newlyAddedSpeakerChatMsg.text),
                    newlyAddedSpeakerChatMsg.toolExecutionResults,
                    true,
                ).trim();
                triggeringMessageText = newlyAddedSpeakerChatMsg.text;

                const isVoiceEnabledInProfile = profile?.narrateTexts
                    ? Object.values(profile.narrateTexts).some(Boolean)
                    : false;
                lastDeliveredAiTurn = {
                    observableText: deliveredCleanText,
                    wasVoiced: result.wasVoiced ?? isVoiceEnabledInProfile,
                };

                const paragraphs = countParagraphs(newlyAddedSpeakerChatMsg.text);
                const chatCost = computeChatStaminaConsumptionCost(speaker, resultData, paragraphs, speakerInst.timelineId);

                let targetChatMsgRef: ChatMessage = newlyAddedSpeakerChatMsg;
                if (chatCost > 0) {
                    for (const [locId, msgs] of Object.entries(resultData.interactionHistories || {})) {
                        const idx = msgs.findIndex(m => m.id === newlyAddedSpeakerChatMsg.id);
                        if (idx !== -1) {
                            const clonedChatMsg: ChatMessage = { ...(msgs[idx] as ChatMessage) };
                            const preservedDeliveryStamp = clonedChatMsg.lastUpdatedTimestamp;
                            consumeChatStaminaForMessage(clonedChatMsg, chatCost);
                            clonedChatMsg.lastUpdatedTimestamp = preservedDeliveryStamp;
                            resultData.interactionHistories[locId][idx] = clonedChatMsg;
                            targetChatMsgRef = clonedChatMsg;
                            break;
                        }
                    }
                }

                if (hasLocations) {
                    const currentLocId = getCurrentLocationId(resultData, speaker, speakerInst.timelineId);
                    const regexLoc = findReachableLocationByRegularExpression(
                        resultData,
                        targetChatMsgRef.text,
                        speaker,
                        speakerInst.timelineId,
                    );

                    if (regexLoc && currentLocId && regexLoc.id !== currentLocId) {
                        const movementCost = computeMovementCost(currentLocId, regexLoc.id, resultData.locations);
                        const latestSpeakerStateMsg =
                            findLatestMessage(resultData, speaker, undefined, speakerInst.timelineId)?.message ??
                            targetChatMsgRef;
                        let finalActionStamina = latestSpeakerStateMsg.remainingActionStamina;

                        for (const [locId, msgs] of Object.entries(resultData.interactionHistories || {})) {
                            const idx = msgs.findIndex(m => m.id === latestSpeakerStateMsg.id);
                            if (idx !== -1) {
                                const clonedStateMsg = { ...msgs[idx] };
                                const preservedStamp = clonedStateMsg.lastUpdatedTimestamp;
                                consumeActionStaminaForMessage(clonedStateMsg, movementCost);
                                clonedStateMsg.lastUpdatedTimestamp = preservedStamp;
                                resultData.interactionHistories[locId][idx] = clonedStateMsg;
                                finalActionStamina = clonedStateMsg.remainingActionStamina;
                                break;
                            }
                        }

                        const completionStamp =
                            latestSpeakerStateMsg.lastUpdatedTimestamp ||
                            latestSpeakerStateMsg.firstCreatedTimestamp;
                        const destMsgs = resultData.interactionHistories[regexLoc.id] ?? [];
                        const arrivalInteraction: InteractionMessage = {
                            messageType: 'interaction',
                            id: uuidv4(),
                            character: { ...speaker },
                            isPresent: true,
                            isConverged: destMsgs.length > 0,
                            timelineId: latestSpeakerStateMsg.timelineId,
                            ...(latestSpeakerStateMsg.characterAppearance ? { characterAppearance: latestSpeakerStateMsg.characterAppearance } : {}),
                            ...(latestSpeakerStateMsg.mindControlPrompts ? { mindControlPrompts: latestSpeakerStateMsg.mindControlPrompts } : {}),
                            ...(latestSpeakerStateMsg.unconsciousDuration !== undefined && latestSpeakerStateMsg.unconsciousDuration > 0
                                ? { unconsciousDuration: latestSpeakerStateMsg.unconsciousDuration }
                                : {}),
                            characterExpression: latestSpeakerStateMsg.characterExpression ?? targetChatMsgRef.characterExpression,
                            remainingChatStamina: targetChatMsgRef.remainingChatStamina,
                            remainingActionStamina: finalActionStamina,
                            knownCharacterNames: latestSpeakerStateMsg.knownCharacterNames
                                ? Object.fromEntries(Object.entries(latestSpeakerStateMsg.knownCharacterNames).map(([k, v]) => [k, { ...v }]))
                                : undefined,
                            ...(latestSpeakerStateMsg.physicalKeyIds !== undefined ? { physicalKeyIds: [...latestSpeakerStateMsg.physicalKeyIds] } : {}),
                            ...(latestSpeakerStateMsg.remoteKeyIds !== undefined ? { remoteKeyIds: [...latestSpeakerStateMsg.remoteKeyIds] } : {}),
                            inventory: latestSpeakerStateMsg.inventory ? { ...latestSpeakerStateMsg.inventory } : undefined,
                            activeToolActions: latestSpeakerStateMsg.activeToolActions ? { ...latestSpeakerStateMsg.activeToolActions } : undefined,
                            characterClothingWearingStatuses: latestSpeakerStateMsg.characterClothingWearingStatuses && { ...latestSpeakerStateMsg.characterClothingWearingStatuses },
                            characterSuppressions: latestSpeakerStateMsg.characterSuppressions && { ...latestSpeakerStateMsg.characterSuppressions },
                            currentTools: {
                                ...(latestSpeakerStateMsg.currentTools ?? resolveInitialCurrentTools(speaker, resultData.profile)),
                            },
                            parentMessageId: latestSpeakerStateMsg.id,
                            firstCreatedTimestamp: completionStamp + 1,
                            lastUpdatedTimestamp: completionStamp + 1,
                        };

                        if (!resultData.interactionHistories[regexLoc.id]) {
                            resultData.interactionHistories[regexLoc.id] = [];
                        }
                        resultData.interactionHistories[regexLoc.id] = [
                            ...resultData.interactionHistories[regexLoc.id],
                            arrivalInteraction,
                        ];
                    }
                }
            }

            workingData = resultData;
            spokenThisSequence.add(speakerKey);
            emitIntermediateData(workingData);

            if (options?.singleTurn) {
                break;
            }

            if (!sequenceCompleted) break;
        } else {
            if (isProactiveFollowUp) {
                actedThisSequence.add(winnerKey);
                if (options?.singleTurn) break;
                continue;
            }

            // The stat winner is elsewhere: Ambient Action/Movement Turn
            const actionEligible = remaining.filter(inst => {
                if (isExcludedKey(actedThisSequence, inst.character.id, inst.timelineId)) return false;
                return !isInstanceCoLocatedWithAnyProtagonist(workingData, inst, protagonistLocIds, hasLocations);
            });

            const rawActionPool: { item: CharacterTimelineInstance; weight: number }[] = [];
            for (const inst of actionEligible) {
                const score = computeActionScore(inst.character, workingData, triggeringMessageText, inst.timelineId);
                if (score > 0) rawActionPool.push({ item: inst, weight: score });
            }

            const moverInst = weightedSample(normalizePoolWeights(rawActionPool));
            if (!moverInst) {
                actedThisSequence.add(winnerKey);
                if (options?.singleTurn) break;
                continue;
            }

            const mover = moverInst.character;
            const moverNormTimeline = normalizeTimelineId(moverInst.timelineId);
            const moverKey = getCharacterTimelineKey(mover.id, moverNormTimeline);

            const actionEffectiveSkip = computeEffectiveSkip(mover, workingData, triggeringMessageText, moverInst.timelineId);
            if (Math.random() < actionEffectiveSkip) {
                actedThisSequence.add(moverKey);
                if (options?.singleTurn) break;
                continue;
            }

            const moverLocId = getCurrentLocationId(workingData, mover, moverInst.timelineId);
            const coLocatedOthers = hasLocations && moverLocId !== undefined
                ? allAI.filter(
                    inst =>
                        !(inst.character.id === mover.id && normalizeTimelineId(inst.timelineId) === moverNormTimeline) &&
                        !isInstanceUnconscious(workingData, inst) &&
                        getCurrentLocationId(workingData, inst.character, inst.timelineId) === moverLocId
                )
                : [];

            if (coLocatedOthers.length > 0) {
                const leaveGroup = [moverInst, ...coLocatedOthers];
                const rawLeavePool: { item: CharacterTimelineInstance; weight: number }[] = [];
                for (const inst of leaveGroup) {
                    const impatience = getEffectiveChatImpatienceSensitivity(inst.character, profile);
                    const leaveWeight = impatience > 0 ? 1 / impatience : Number.POSITIVE_INFINITY;
                    rawLeavePool.push({ item: inst, weight: leaveWeight });
                }

                const leaver = weightedSample(normalizePoolWeights(rawLeavePool));
                if (
                    !leaver ||
                    leaver.character.id !== mover.id ||
                    normalizeTimelineId(leaver.timelineId) !== moverNormTimeline
                ) {
                    actedThisSequence.add(moverKey);
                    if (options?.singleTurn) break;
                    continue;
                }

                const leavingSkip = computeEffectiveSkip(mover, workingData, triggeringMessageText, moverInst.timelineId);
                if (Math.random() < leavingSkip) {
                    actedThisSequence.add(moverKey);
                    if (options?.singleTurn) break;
                    continue;
                }
            }

            const previousMessage = findLatestMessage(workingData, mover, undefined, moverInst.timelineId)?.message;
            const prevChatStamina = previousMessage?.remainingChatStamina;
            const prevActionStamina = previousMessage?.remainingActionStamina;
            const prevTimelineId = previousMessage?.timelineId ?? moverInst.timelineId;

            const currentLocation = moverLocId
                ? workingData.locations?.find(l => l.id === moverLocId)
                : undefined;
            const reachable = getReachableLocationsByCharacter(workingData, mover, triggeringMessageText, moverInst.timelineId);
            const candidateLocations = [
                ...(currentLocation ? [currentLocation] : []),
                ...reachable,
            ];
            const locationProbabilities = await computeMoverLocationProbabilities(
                workingData,
                mover,
                moverInst.timelineId,
                currentLocation,
                reachable,
                abortController.signal,
                options?.allPromptBlocks,
                options?.allRawInteractionDataShells,
            );

            if (abortController.signal.aborted) break;

            const newLoc: Location | undefined = sampleLocationForCharacter(
                locationProbabilities ? candidateLocations : reachable,
                mover,
                { probabilities: locationProbabilities },
            );

            if (newLoc !== undefined && moverLocId && newLoc.id !== moverLocId) {
                const currentLocExists = workingData.locations.some(l => l.id === moverLocId);
                const newLocExists = workingData.locations.some(l => l.id === newLoc.id);

                let totalActionCost = 0;
                if (currentLocExists && newLocExists) {
                    totalActionCost = computeMovementCost(moverLocId, newLoc.id, workingData.locations);
                }

                let postRegenMsg: HistoryMessage | undefined = undefined;
                if (previousMessage) {
                    for (const [locId, msgs] of Object.entries(workingData.interactionHistories || {})) {
                        const idx = msgs.findIndex(m => m.id === previousMessage.id);
                        if (idx !== -1) {
                            const clonedPrev = { ...msgs[idx] };
                            const preservedStamp = clonedPrev.lastUpdatedTimestamp;
                            if (clonedPrev.remainingActionStamina !== undefined) {
                                consumeActionStaminaForMessage(clonedPrev, totalActionCost);
                            }
                            clonedPrev.lastUpdatedTimestamp = preservedStamp;
                            workingData.interactionHistories[locId][idx] = clonedPrev;
                            postRegenMsg = clonedPrev;
                            break;
                        }
                    }
                }

                const flatSortedMsgs = Object.values(workingData.interactionHistories || {})
                    .flat()
                    .sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);
                const lastParentId = flatSortedMsgs.length > 0 ? flatSortedMsgs[flatSortedMsgs.length - 1].id : null;
                const destMsgs = workingData.interactionHistories[newLoc.id] ?? [];

                const silent = createMessage(mover, {
                    messageType: 'interaction',
                    remainingChatStamina: prevChatStamina,
                    remainingActionStamina: postRegenMsg?.remainingActionStamina ?? prevActionStamina,
                    isConverged: destMsgs.length > 0,
                    timelineId: prevTimelineId,
                    parentMessageId: lastParentId,
                    previousMessage: postRegenMsg ?? previousMessage,
                    interactionData: workingData,
                });

                if (!workingData.interactionHistories[newLoc.id]) {
                    workingData.interactionHistories[newLoc.id] = [];
                }
                workingData.interactionHistories[newLoc.id] = [
                    ...workingData.interactionHistories[newLoc.id],
                    silent,
                ];

                didAnyTurnOrMovementOccur = true;
                emitIntermediateData(workingData);
            }

            actedThisSequence.add(moverKey);

            if (options?.singleTurn) {
                break;
            }
        }
    }

    // Only decrement unconscious durations when a full turn sequence ran or an actual autonomous turn/movement occurred
    if (!abortController.signal.aborted && (!options?.singleTurn || didAnyTurnOrMovementOccur)) {
        const preWakeData = workingData;
        workingData = await decrementUnconsciousDurations(workingData, abortController.signal, options);
        if (workingData !== preWakeData) {
            didAnyTurnOrMovementOccur = true;
            emitIntermediateData(workingData);
        }
    }

    if (options?.singleTurn && !didAnyTurnOrMovementOccur) {
        return { interactionData: currentInteractionData, isCompleted: sequenceCompleted };
    }

    return { interactionData: workingData, isCompleted: sequenceCompleted };
}