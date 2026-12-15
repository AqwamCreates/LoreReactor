// src/frontend_src/utilities/dynamicCharacterLogic.ts

import type { Character, InteractionData, HistoryMessage, ChatMessage, Location } from '../types';
import {
    getEffectiveInitiativeWeight,
    getEffectiveNameSensitivity,
    getNameMentionCount,
    getEffectiveSkipProbability,
    getEffectiveChatImpatienceSensitivity,
    getEffectiveMaximumChatStamina,
    getEffectiveMaximumActionStamina,
    getEffectiveChatStaminaRegenerationRate,
    getEffectiveActionStaminaRegenerationRate,
    getEffectiveVisualSensitivity,
    getEffectiveAudioSensitivity,
} from './characterLogic';
import { findLatestMessage, getCharacterTimelineInstances } from './messageLogic';
import { getCurrentLocationId, getCurrentLocation, getReachableLocations, isLocationOwner } from './locationLogic';
import {
    getLocalMessageHistory,
    getLocationMessageHistory,
    normalizeTimelineId,
    getMaxCharacterTimelineId,
    getCharacterTimelineKey,
} from './timelineLogic';
import { visualPerceptionEngine } from '../services/VisualPerceptionEngine';
import { audioPerceptionEngine } from '../services/AudioPerceptionEngine';
import { screenPerceptionEngine } from '../services/ScreenPerceptionEngine';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';

function hasTextContent(msg: HistoryMessage): msg is ChatMessage {
    return msg.messageType === 'chat' || msg.messageType === 'whisper';
}

function isSameActorMessage(msg: HistoryMessage, characterId: string, timelineId?: number): boolean {
    if (msg.character.id !== characterId) return false;
    return normalizeTimelineId(msg.timelineId) === normalizeTimelineId(timelineId);
}

function isCoLocatedWithProtagonist(character: Character, data: InteractionData, timelineId?: number): boolean {
    const hasLocations = Boolean(data.locations && data.locations.length > 0);
    const protagIds = data.protagonistIds || [];
    if (!hasLocations || protagIds.length === 0) return true;

    const charLocId = getCurrentLocationId(data, character, timelineId);
    if (charLocId === undefined) return false;

    return protagIds.some(pId => {
        const p = data.participants.find(part => part.id === pId);
        if (!p) return false;
        const pMaxTimeline = getMaxCharacterTimelineId(data, p.id);
        return getCurrentLocationId(data, p, pMaxTimeline) === charLocId;
    });
}

/**
 * Computes live read-only chat stamina ratio (including passive elapsed regen)
 * for external pre-turn evaluators like ChatSessionCoordinator.sampleRealTimeObserver.
 */
export function getLiveChatStaminaRatio(character: Character, data: InteractionData, timelineId?: number): number {
    const profile = data.profile;
    const maxChat = getEffectiveMaximumChatStamina(character, profile);
    if (maxChat <= 0 || maxChat === Number.POSITIVE_INFINITY) {
        return 1.0;
    }

    const latest = findLatestMessage(data, character, undefined, timelineId);
    const savedChat = latest?.message?.remainingChatStamina ?? maxChat;
    const { chatRegen } = computeModulatedStaminaRegenationAmounts(character, data, timelineId);
    const liveChat = Math.min(maxChat, Math.max(0, savedChat + chatRegen));

    return liveChat / maxChat;
}

function getRealTimeSensoryBoost(
    character: Character,
    data: InteractionData,
    timelineId?: number,
): number {
    const profile = data.profile;
    if (!profile?.realTimeMode) return 1;
    if (!isCoLocatedWithProtagonist(character, data, timelineId)) return 1;

    const hasScreenshotPerception = Boolean(profile.entityImageTypes?.includes('screenshot'));

    const gaze = visualPerceptionEngine.getGazeState();
    const isFreshGaze = gaze.updatedAt > 0 && (Date.now() - gaze.updatedAt <= 5000);

    let gazeVisualMultiplier = 1.0;
    let gazeAudioMultiplier = 1.0;
    if (isFreshGaze) {
        if (gaze.mode === 'eye_contact') {
            gazeVisualMultiplier = 1.6;
            gazeAudioMultiplier = 1.5;
        } else if (gaze.mode === 'looking_down') {
            gazeVisualMultiplier = 0.35;
            // When screenshot perception is enabled, looking down at the keyboard/screen is active engagement
            gazeAudioMultiplier = hasScreenshotPerception ? 1.0 : 0.5;
        } else if (gaze.mode === 'looking_away') {
            gazeVisualMultiplier = 0.6;
            gazeAudioMultiplier = 0.7;
        }
    }

    const visualSensitivity = getEffectiveVisualSensitivity(character, profile);
    const accumulatedMotion = visualPerceptionEngine.getAccumulatedMotion();
    const accumulatedScreenMotion = hasScreenshotPerception
        ? screenPerceptionEngine.getAccumulatedScreenMotion()
        : 0;

    // Screen motion is not penalized by looking_down at the keyboard/monitor
    const screenGazeMultiplier = (isFreshGaze && gaze.mode === 'eye_contact') ? 1.25 : 1.0;
    const combinedVisualExcitation =
        (accumulatedMotion * gazeVisualMultiplier) +
        (accumulatedScreenMotion * screenGazeMultiplier);
    const visualBoost = Math.log1p(combinedVisualExcitation * visualSensitivity);

    const audioSensitivity = getEffectiveAudioSensitivity(character, profile);
    const accumulatedAudio = audioPerceptionEngine.getAccumulatedAudio();
    // When screen motion and acoustic excitation co-occur, they reinforce each other
    const screenAudioSynergy = hasScreenshotPerception && accumulatedScreenMotion > 0.1
        ? 1 + Math.min(0.5, accumulatedScreenMotion * 0.15)
        : 1.0;
    const audioBoost = Math.log1p(accumulatedAudio * gazeAudioMultiplier * screenAudioSynergy * audioSensitivity);

    return 1 + visualBoost + audioBoost;
}

export function countParagraphs(text: string): number {
    if (!text) return 0;
    return (text.match(/\n\n/g) || []).length + 1;
}

export function getTurnsSinceLastSpoken(history: HistoryMessage[], characterId: string, timelineId?: number): number {
    let turns = 0;
    for (let i = history.length - 1; i >= 0; i--) {
        const msg = history[i];
        if (!hasTextContent(msg)) continue;
        if (isSameActorMessage(msg, characterId, timelineId)) return turns;
        turns++;
    }
    return turns;
}

export function getConsecutiveTurnsByCharacter(
    history: HistoryMessage[],
    characterId: string,
    timelineId?: number,
): number {
    let count = 0;
    for (let i = history.length - 1; i >= 0; i--) {
        if (isSameActorMessage(history[i], characterId, timelineId)) {
            count++;
        } else {
            break;
        }
    }
    return count;
}

export function getTimeSinceLastActionMs(data: InteractionData, character: Character, timelineId?: number): number {
    const latest = findLatestMessage(data, character, undefined, timelineId);
    if (!latest) return Number.POSITIVE_INFINITY;
    const stamp = latest.message.firstCreatedTimestamp || latest.message.lastUpdatedTimestamp;
    return Math.max(0, Date.now() - stamp);
}

export function getParticipationMomentum(history: HistoryMessage[], charId: string, timelineId?: number): number {
    let recentWeight = 0;
    let totalWeight = 0;
    for (let i = history.length - 1; i >= 0; i--) {
        const age = history.length - 1 - i;
        const decay = 1 / (1 + age);
        totalWeight += decay;
        if (isSameActorMessage(history[i], charId, timelineId)) recentWeight += decay;
    }
    return totalWeight === 0 ? 1 : recentWeight / totalWeight;
}

export function getLocalInitiativeRank(character: Character, data: InteractionData, timelineId?: number): number {
    const targetTimeline = timelineId !== undefined
        ? normalizeTimelineId(timelineId)
        : getMaxCharacterTimelineId(data, character.id);
    const charLocId = getCurrentLocationId(data, character, targetTimeline);
    if (!charLocId) return 1;

    const allInstances = getCharacterTimelineInstances(data);
    const coLocated = allInstances.filter(inst => {
        if (inst.character.id === character.id && inst.timelineId === targetTimeline) return false;
        const pLocId = getCurrentLocationId(data, inst.character, inst.timelineId);
        return pLocId === charLocId;
    });

    if (coLocated.length === 0) return 1;

    const locObj = getCurrentLocation(data, character, targetTimeline);
    const instanceKey = getCharacterTimelineKey(character.id, targetTimeline);
    let exclusivityBoost = 0;
    if (locObj?.characterIdBindings && locObj.characterIdBindings.length > 0) {
        const totalParticipants = data.participants.length + 1;
        const boundCount = locObj.characterIdBindings.length;
        const exclusivity = 1 - (boundCount / totalParticipants);
        if (locObj.characterIdBindings.includes(instanceKey) || locObj.characterIdBindings.includes(character.id)) {
            exclusivityBoost = exclusivity;
        }
    }

    if (isLocationOwner(character, locObj, targetTimeline)) {
        const totalParticipants = data.participants.length + 1;
        const ownerCount = locObj?.ownerIdBindings?.length ?? 0;
        const ownerExclusivity = ownerCount > 0 ? 1 - (ownerCount / totalParticipants) : 0;
        exclusivityBoost = Math.max(exclusivityBoost, ownerExclusivity);
    }

    const charInit = getEffectiveInitiativeWeight(character, data.profile);
    let outrankedBy = 0;
    for (const other of coLocated) {
        if (getEffectiveInitiativeWeight(other.character, data.profile) > charInit) outrankedBy++;
    }

    return 1 / (1 + outrankedBy * (1 - exclusivityBoost));
}

/**
 * Global Score: Pure Stat Calculation
 * Used by the global lottery pool across ALL AI in the world.
 */
export function computeGlobalScore(character: Character, data: InteractionData, timelineId?: number): number {
    const profile = data.profile;
    const resolvedTimeline = timelineId !== undefined
        ? normalizeTimelineId(timelineId)
        : getMaxCharacterTimelineId(data, character.id);
    const latest = findLatestMessage(data, character, undefined, resolvedTimeline);
    const lastMsg = latest?.message;

    const maxAction = getEffectiveMaximumActionStamina(character, profile);
    const maxChat = getEffectiveMaximumChatStamina(character, profile);
    const remainingAction = lastMsg?.remainingActionStamina ?? maxAction;
    const remainingChat = lastMsg?.remainingChatStamina ?? maxChat;

    const maxTotal = maxAction + maxChat;
    const staminaRatio = (maxTotal <= 0 || maxTotal === Number.POSITIVE_INFINITY)
        ? 1.0
        : Math.max(0, (remainingAction + remainingChat) / maxTotal);

    if (staminaRatio <= 0) return 0;

    const baseInitiative = getEffectiveInitiativeWeight(character, profile);
    const localRank = getLocalInitiativeRank(character, data, resolvedTimeline);
    const localChatMsgs = getLocalMessageHistory(data, character, ['chat'], undefined, resolvedTimeline);
    const momentum = getParticipationMomentum(localChatMsgs, character.id, resolvedTimeline);
    const effectiveInitiative = baseInitiative * localRank * (1 + momentum);

    const timeSince = getTimeSinceLastActionMs(data, character, resolvedTimeline);
    const timeMultiplier = 1 + Math.log1p(timeSince / 1000);

    const sensoryBoost = getRealTimeSensoryBoost(character, data, resolvedTimeline);

    return staminaRatio * effectiveInitiative * timeMultiplier * sensoryBoost;
}

/**
 * Continuous Exhaustion Curve:
 * Decays with output volume, consecutive turns, and stamina.
 */
export function computeChatScore(character: Character, data: InteractionData, timelineId?: number): number {
    const profile = data.profile;
    const resolvedTimeline = timelineId !== undefined
        ? normalizeTimelineId(timelineId)
        : getMaxCharacterTimelineId(data, character.id);
    const latest = findLatestMessage(data, character, undefined, resolvedTimeline);
    const lastMsg = latest?.message;

    const maxChat = getEffectiveMaximumChatStamina(character, profile);
    const remainingChat = lastMsg?.remainingChatStamina ?? maxChat;

    if (maxChat > 0 && maxChat !== Number.POSITIVE_INFINITY && remainingChat <= 0) {
        return 0;
    }

    const rawStaminaRatio = (maxChat <= 0 || maxChat === Number.POSITIVE_INFINITY)
        ? 1.0
        : Math.max(0, Math.min(1, remainingChat / maxChat));

    const staminaWillingness = Math.pow(rawStaminaRatio, 1.5);

    const thread = getLocalMessageHistory(data, character, characterExternalTextMessageTypes, undefined, resolvedTimeline);
    const consecutiveTurns = getConsecutiveTurnsByCharacter(thread, character.id, resolvedTimeline);
    const impatience = getEffectiveChatImpatienceSensitivity(character, profile);
    const monologueResistance = 0.8 + (impatience * 0.4);
    const monologueFatigue = 1 / (1 + (consecutiveTurns * 1.5) / monologueResistance);

    const baseInitiative = getEffectiveInitiativeWeight(character, profile);
    const localRank = getLocalInitiativeRank(character, data, resolvedTimeline);
    const localChatMsgs = getLocalMessageHistory(data, character, ['chat'], undefined, resolvedTimeline);
    const momentum = getParticipationMomentum(localChatMsgs, character.id, resolvedTimeline);
    const effectiveInitiative = baseInitiative * localRank * (1 + momentum);

    const timeSince = getTimeSinceLastActionMs(data, character, resolvedTimeline);
    const timeMultiplier = 1 + Math.log1p(timeSince / 1000);

    const turnsSince = getTurnsSinceLastSpoken(localChatMsgs, character.id, resolvedTimeline);

    const charLocId = getCurrentLocationId(data, character, resolvedTimeline);
    let localActivityDensity = 0;

    if (charLocId) {
        const locHistory = getLocationMessageHistory(data, charLocId, ['chat']);
        for (let i = locHistory.length - 1; i >= 0; i--) {
            const msg = locHistory[i];
            if (!hasTextContent(msg)) continue;
            if (isSameActorMessage(msg, character.id, resolvedTimeline)) continue;
            const age = locHistory.length - 1 - i;
            localActivityDensity += 1 / (1 + age);
        }
    }

    const patienceBoost = Math.log1p(localActivityDensity);
    const effectiveImpatience = impatience / (1 + patienceBoost);
    const compressedImpatience = 1 + Math.log1p((turnsSince + 0.5) * effectiveImpatience);

    const mentionCount = getNameMentionCount(character, data, resolvedTimeline);
    const nameSensitivity = getEffectiveNameSensitivity(character, profile);
    const nameMentionBoost = 1 + Math.log1p(mentionCount * nameSensitivity);

    // Real-Time Visual & Acoustic Reactiveness (strictly gated by profile.realTimeMode & co-location)
    const sensoryEngagementBoost = getRealTimeSensoryBoost(character, data, resolvedTimeline);

    return staminaWillingness * monologueFatigue * effectiveInitiative *
           timeMultiplier * compressedImpatience * nameMentionBoost * sensoryEngagementBoost;
}

export function computeActionScore(
    character: Character,
    data: InteractionData,
    triggeringMessageText?: string,
    timelineId?: number,
): number {
    const profile = data.profile;
    const resolvedTimeline = timelineId !== undefined
        ? normalizeTimelineId(timelineId)
        : getMaxCharacterTimelineId(data, character.id);
    const latest = findLatestMessage(data, character, undefined, resolvedTimeline);
    const lastMsg = latest?.message;

    const maxAction = getEffectiveMaximumActionStamina(character, profile);
    const remainingAction = lastMsg?.remainingActionStamina ?? maxAction;

    if (maxAction > 0 && maxAction !== Number.POSITIVE_INFINITY && remainingAction <= 0) {
        return 0;
    }

    const staminaRatio = (maxAction <= 0 || maxAction === Number.POSITIVE_INFINITY)
        ? 1.0
        : remainingAction / maxAction;

    const baseInitiative = getEffectiveInitiativeWeight(character, profile);
    const localRank = getLocalInitiativeRank(character, data, resolvedTimeline);
    const localChatMsgs = getLocalMessageHistory(data, character, ['chat'], undefined, resolvedTimeline);
    const momentum = getParticipationMomentum(localChatMsgs, character.id, resolvedTimeline);
    const effectiveInitiative = baseInitiative * localRank * (1 + momentum);

    const timeSince = getTimeSinceLastActionMs(data, character, resolvedTimeline);
    const timeMultiplier = 1 + Math.log1p(timeSince / 1000);

    const moverLocId = getCurrentLocationId(data, character, resolvedTimeline);
    const reachable = getReachableLocations(data.locations || [], moverLocId, triggeringMessageText);
    const totalLocs = data.locations?.length ?? 1;
    const reachabilitySignal = Math.log1p(reachable.length) / Math.log1p(totalLocs);

    return staminaRatio * effectiveInitiative * timeMultiplier * (0.5 + reachabilitySignal);
}

export function weightedSample<T>(pool: { item: T; weight: number }[]): T | null {
    if (pool.length === 0) return null;

    const cleanWeights = pool.map(e =>
        Number.isNaN(e.weight) ? 0 : Math.max(0, e.weight)
    );

    // Entries with +Infinity strictly dominate finite entries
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
    if (totalWeight <= 0) return pool[pool.length - 1].item;

    let roll = Math.random() * totalWeight;
    for (let i = 0; i < pool.length; i++) {
        roll -= weights[i];
        if (roll <= 0) return pool[i].item;
    }
    return pool[pool.length - 1].item;
}

export function computeModulatedStaminaRegenationAmounts(
    character: Character,
    data: InteractionData,
    timelineId?: number,
): { chatRegen: number; actionRegen: number } {
    const profile = data.profile;
    const maxChat = getEffectiveMaximumChatStamina(character, profile);
    const maxAction = getEffectiveMaximumActionStamina(character, profile);
    const latest = findLatestMessage(data, character, undefined, timelineId);
    const lastMsg = latest?.message;

    if (!lastMsg) {
        return { chatRegen: Math.max(1, maxChat), actionRegen: Math.max(1, maxAction) };
    }

    const stamp = lastMsg.firstCreatedTimestamp || lastMsg.lastUpdatedTimestamp;
    const elapsedSeconds = Math.max(0, (Date.now() - stamp) / 1000);

    if (elapsedSeconds <= 0) {
        return { chatRegen: 0, actionRegen: 0 };
    }

    const baseChatRate = getEffectiveChatStaminaRegenerationRate(character, profile);
    const baseActionRate = getEffectiveActionStaminaRegenerationRate(character, profile);

    const currentLocation = getCurrentLocation(data, character, timelineId);
    const chatMultiplier = currentLocation?.chatStaminaRegenerationRateMultiplier ?? 1;
    const actionMultiplier = currentLocation?.actionStaminaRegenerationRateMultiplier ?? 1;

    const effectiveChatRate = baseChatRate * chatMultiplier;
    const effectiveActionRate = baseActionRate * actionMultiplier;

    return {
        chatRegen: elapsedSeconds * effectiveChatRate,
        actionRegen: elapsedSeconds * effectiveActionRate,
    };
}

export function computeEffectiveSkip(
    character: Character,
    data: InteractionData,
    triggeringMessageText?: string,
    timelineId?: number,
): number {
    const profile = data.profile;
    const resolvedTimeline = timelineId !== undefined
        ? normalizeTimelineId(timelineId)
        : getMaxCharacterTimelineId(data, character.id);
    const baseSkip = getEffectiveSkipProbability(character, profile);

    const maxChat = getEffectiveMaximumChatStamina(character, profile);
    const latest = findLatestMessage(data, character, undefined, resolvedTimeline);
    const lastMsg = latest?.message;
    const currentChat = lastMsg?.remainingChatStamina ?? maxChat;
    const staminaRatio = maxChat > 0 ? currentChat / maxChat : 1;

    const thread = getLocalMessageHistory(data, character, characterExternalTextMessageTypes, undefined, resolvedTimeline);
    const consecutiveTurns = getConsecutiveTurnsByCharacter(thread, character.id, resolvedTimeline);
    const monologuePause = consecutiveTurns > 0 ? Math.min(0.55, consecutiveTurns * 0.25) : 0;

    const depletion = staminaRatio < 0.25 ? (0.25 - staminaRatio) * 1.5 : 0;

    const winnerLocId = getCurrentLocationId(data, character, resolvedTimeline);
    const instanceKey = getCharacterTimelineKey(character.id, resolvedTimeline);
    let weightedEscapeValue = 0;
    if (winnerLocId && data.locations) {
        const reachable = getReachableLocations(data.locations, winnerLocId, triggeringMessageText);
        for (const location of reachable) {
            const charWeight =
                location.characterWeights?.[instanceKey] ??
                location.characterWeights?.[character.id];
            const weight = charWeight !== undefined ? charWeight : (location.globalWeight ?? 0);
            weightedEscapeValue += Math.max(0, weight);
        }
    }
    const escapeModifier = Math.min(0.2, Math.log1p(weightedEscapeValue) * 0.05);

    const impatience = getEffectiveChatImpatienceSensitivity(character, profile);
    const patienceModifier = (1 - impatience) * 0.25;

    return Math.min(0.85, Math.max(0, baseSkip + depletion + monologuePause + escapeModifier + patienceModifier));
}

export function computeChatStaminaConsumptionCost(
    speaker: Character,
    data: InteractionData,
    paragraphs: number,
    timelineId?: number,
): number {
    if (paragraphs <= 0) return 0;

    const hasLocations = data.locations && data.locations.length > 0;
    const allInstances = getCharacterTimelineInstances(data);
    const targetTimeline = timelineId !== undefined
        ? normalizeTimelineId(timelineId)
        : getMaxCharacterTimelineId(data, speaker.id);
    let coLocatedCount: number;

    if (!hasLocations) {
        coLocatedCount = Math.max(
            1,
            allInstances.filter(inst => !(inst.character.id === speaker.id && inst.timelineId === targetTimeline)).length
        );
    } else {
        const speakerLocId = getCurrentLocationId(data, speaker, targetTimeline);
        coLocatedCount = speakerLocId
            ? Math.max(
                1,
                allInstances.filter(inst =>
                    !(inst.character.id === speaker.id && inst.timelineId === targetTimeline) &&
                    getCurrentLocationId(data, inst.character, inst.timelineId) === speakerLocId
                ).length
            )
            : 1;
    }

    return Math.max(1, Math.round((paragraphs * 0.5) * Math.sqrt(coLocatedCount)));
}

export function computeMovementCost(fromId: string, toId: string, locations: Location[]): number {
    if (fromId === toId) return 0;
    const fromLoc = locations.find(l => l.id === fromId);
    const distance = fromLoc?.locationIdDistances?.[toId];
    if (!distance) return 1;
    return distance;
}

export function computeAutonomousTickDelay(character: Character, data: InteractionData, timelineId?: number): number {
    const profile = data.profile;
    const resolvedTimeline = timelineId !== undefined
        ? normalizeTimelineId(timelineId)
        : getMaxCharacterTimelineId(data, character.id);

    const baseInterval = profile?.autonomousInteractionIntervalMs && profile.autonomousInteractionIntervalMs > 0
        ? profile.autonomousInteractionIntervalMs
        : 1000;

    const initiative = Math.max(0.1, getEffectiveInitiativeWeight(character, profile));
    const impatience = Math.max(0, getEffectiveChatImpatienceSensitivity(character, profile));

    // Unbounded-safe neutral 1.0 at impatience = 1 (avoids Infinity at 0 and NaN below 0)
    const impatienceFactor = (1 + Math.log1p(1)) / (1 + Math.log1p(impatience));

    const mentionCount = getNameMentionCount(character, data, resolvedTimeline);
    const nameSensitivity = getEffectiveNameSensitivity(character, profile);
    const nameMentionBoost = 1 + Math.log1p(mentionCount * nameSensitivity * 2);
    const nameFactor = 1 / nameMentionBoost;

    // Real-Time Visual & Acoustic Motion Acceleration (only when realTimeMode is active & co-located)
    const sensoryBoost = getRealTimeSensoryBoost(character, data, resolvedTimeline);
    const sensoryFactor = 1 / sensoryBoost;

    const thread = getLocalMessageHistory(data, character, characterExternalTextMessageTypes, undefined, resolvedTimeline);
    const consecutiveTurns = getConsecutiveTurnsByCharacter(thread, character.id, resolvedTimeline);
    const cadenceHesitation = 1 + (consecutiveTurns * 0.4);

    const humanJitter = 0.85 + Math.random() * 0.3;

    const minFloor = Math.max(400, baseInterval * 0.3);
    const maxBaseCeiling = baseInterval * 4;
    const clampedBaseDelay = Math.max(
        minFloor,
        Math.min(maxBaseCeiling, (baseInterval / initiative) * impatienceFactor * nameFactor * sensoryFactor)
    );

    // Apply cadenceHesitation after base clamping so repeated unreciprocated turns space out naturally
    return Math.max(minFloor, clampedBaseDelay * cadenceHesitation * humanJitter);
}