// src/frontend_src/services/InteractionOrchestrator.ts

import type {
    Character, InteractionData, HistoryMessage, InteractionMessage,
    ChatMessage, Location, Inventory, ActiveToolActions, PromptBlock, RawInteractionData, promptBlockType
} from '../types';
import {
    getEffectiveChatProbability, consumeChatStaminaForMessage,
    consumeActionStaminaForMessage, generateActionStaminaForInteractionData,
    generateChatStaminaForInteractionData, getEffectiveChatImpatienceSensitivity
} from '../utilities/characterLogic';
import {
    getCurrentLocationId, findReachableLocationByRegularExpression,
    getReachableLocationsByCharacter, sampleLocationForCharacter,
    assignInitialLocationsIfNeeded
} from '../utilities/locationLogic';
import { findLatestMessage } from '../utilities/messageLogic';
import { v4 as uuidv4 } from 'uuid';
import {
    countParagraphs,
    computeGlobalScore,
    computeChatScore,
    computeActionScore,
    weightedSample,
    computeModulatedStaminaRegenationAmounts,
    computeEffectiveSkip,
    computeChatStaminaConsumptionCost,
    computeMovementCost,
} from '../utilities/dynamicCharacterLogic';
import {
    buildPrompt,
    sanitizeThinkingSyntax,
    sanitizeToolSyntax,
} from '../utilities/promptLogic';
import { getDecisionModelEngine, type DecisionRequest } from './DecisionModelEngine';
import { getDecisionModelStrategyEngine } from './DecisionModelStrategyEngine';
import { useChatStore } from '../hooks/useChatStore';
import type { HandleServerResponseResult } from '../types';

type TurnExecutor = (data: InteractionData, character: Character, signal: AbortSignal) => Promise<HandleServerResponseResult | null>;

export interface TurnSequenceOptions {
    singleTurn?: boolean;
    excludeFromSequence?: Set<string>;
    allPromptBlocks?: PromptBlock[];
    allRawInteractionDataShells?: RawInteractionData[];
}

const MOVEMENT_DECISION_EXCLUDED_BLOCKS: ReadonlySet<promptBlockType | string> = new Set([
    'Chat History',
    'Text Injection',
    'Tool Instructions',
    'Tool Message Instructions',
    'Paragraph Count Instructions',
    'Anti-Repetition Nudge',
    'Dialogue Prompt',
    'Starter Prompt',
    'Meta Think Instructions',
    'Character Image Instructions',
    'Prompt Block Image Instructions',
    'Context Image Instructions',
    'Current Location Image Instructions',
    'Screenshot Image Instructions',
]);

function hasTextContent(msg: HistoryMessage): msg is ChatMessage {
    return msg.messageType === 'chat' || msg.messageType === 'whisper';
}

function isDecisionSystemReady(): boolean {
    const activeStrategy = useChatStore.getState().activeDecisionModelStrategy;
    if (activeStrategy && activeStrategy.decisionModelIds.length > 0) {
        try {
            getDecisionModelStrategyEngine();
            return true;
        } catch {
            // strategy engine not initialized yet
        }
    }
    return getDecisionModelEngine().isReady();
}

function formatCharacterNameWithAliases(char: Character): string {
    const aliases = (char.aliases || []).map(a => a.trim()).filter(Boolean);
    if (aliases.length === 0) return char.name;
    return `${char.name} (also known as: ${aliases.join(', ')})`;
}

async function computeNextSpeakerProbabilities(
    data: InteractionData,
    chatEligible: Character[],
    protagonistLocIds: Set<string>,
    hasLocations: boolean,
    signal: AbortSignal,
): Promise<Record<string, number> | null> {
    if (chatEligible.length === 0 || !isDecisionSystemReady()) return null;

    // N = number of co-located participants
    const coLocatedParticipants = hasLocations && protagonistLocIds.size > 0
        ? data.participants.filter(p => {
            const locId = getCurrentLocationId(data, p);
            return locId !== undefined && protagonistLocIds.has(locId);
        })
        : data.participants;

    const N = coLocatedParticipants.length;
    if (N <= 0) return null;

    const participantById = new Map<string, Character>(
        data.participants.map(p => [p.id, p])
    );

    const relevantMessages: ChatMessage[] = [];
    if (hasLocations && protagonistLocIds.size > 0) {
        for (const [locId, msgs] of Object.entries(data.interactionHistories || {})) {
            if (!protagonistLocIds.has(locId)) continue;
            for (const m of msgs) {
                if (hasTextContent(m)) relevantMessages.push(m);
            }
        }
        relevantMessages.sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);
    } else {
        const allMsgs = Object.values(data.interactionHistories || {})
            .flat()
            .sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);
        for (const m of allMsgs) {
            if (hasTextContent(m)) relevantMessages.push(m);
        }
    }

    const lastNMessages = relevantMessages.slice(-N);
    if (lastNMessages.length === 0) return null;

    const stateText = lastNMessages
        .map(m => {
            const clean = sanitizeToolSyntax(
                sanitizeThinkingSyntax(m.textContent),
                m.toolExecutionResults,
                true
            ).trim();
            const fullChar = participantById.get(m.character.id) || m.character;
            const speakerLabel = formatCharacterNameWithAliases(fullChar);
            return `[${speakerLabel}]: ${clean}`;
        })
        .join('\n');

    if (!stateText) return null;

    // 2M options: for each co-located non-protagonist character, one "speak" option and one "no_action" option
    const criteria: Record<string, string | null> = {};
    for (const char of chatEligible) {
        const fullChar = participantById.get(char.id) || char;
        const identityLabel = formatCharacterNameWithAliases(fullChar);
        criteria[`speak:${char.id}`] = `${identityLabel} — speaks or responds to the conversation`;
        criteria[`no_action:${char.id}`] = `${identityLabel} — takes no action and stays silent`;
    }

    const request: DecisionRequest = {
        state: stateText,
        signal,
        questions: {
            nextSpeaker: {
                type: 'choice',
                instructions: 'Based on the recent messages and each character\'s name and aliases, which character action (speaking/responding vs. taking no action and staying silent) is most natural next?',
                criteria,
            },
        },
    };

    try {
        const activeStrategy = useChatStore.getState().activeDecisionModelStrategy;
        let response;
        if (activeStrategy && activeStrategy.decisionModelIds.length > 0) {
            const dmse = getDecisionModelStrategyEngine();
            dmse.setStrategy(activeStrategy);
            response = await dmse.decide(request, { numberOfMessages: lastNMessages.length });
        } else {
            response = await getDecisionModelEngine().decide(request);
        }

        if (response.stateTruncated) return null;

        const ans = response.answers.nextSpeaker;
        if (ans && ans.type === 'choice' && ans.probabilities) {
            return ans.probabilities;
        }
    } catch (e) {
        if (!signal.aborted) {
            console.warn('[InteractionOrchestrator] Decision model turn probability evaluation failed:', e);
        }
    }

    return null;
}

async function computeMoverLocationProbabilities(
    data: InteractionData,
    mover: Character,
    currentLocation: Location | undefined,
    reachable: Location[],
    signal: AbortSignal,
    allPromptBlocks: PromptBlock[] = [],
    allRawInteractionDataShells: RawInteractionData[] = [],
): Promise<Record<string, number> | null> {
    const candidateLocations = [
        ...(currentLocation ? [currentLocation] : []),
        ...reachable,
    ].filter(loc => {
        const charWeight = loc.characterWeights?.[mover.id];
        const w = charWeight !== undefined ? charWeight : (loc.globalWeight || 0);
        return w > 0;
    });

    if (candidateLocations.length <= 1 || !isDecisionSystemReady()) return null;

    try {
        const latestMsg = findLatestMessage(data, mover)?.message;
        const knownNames = latestMsg?.knownCharacterNames ?? {};
        const modelId = getDecisionModelEngine().getSelectedModelId() || 'decision';

        const built = await buildPrompt(
            data,
            mover,
            knownNames,
            '',
            allPromptBlocks,
            modelId,
            false,
            allRawInteractionDataShells,
            { excludedBlockTypes: MOVEMENT_DECISION_EXCLUDED_BLOCKS },
        );

        const stateText = built.messages
            .map(m => (typeof m.content === 'string' ? m.content : ''))
            .filter(Boolean)
            .join('\n')
            .trim();

        const criteria: Record<string, string | null> = {};
        for (const loc of candidateLocations) {
            const locName = loc.name || 'Unknown Location';
            const isCurrent = currentLocation && loc.id === currentLocation.id;
            const labelPrefix = isCurrent ? `${locName} (Stay at current location)` : locName;
            criteria[loc.id] = loc.text ? `${labelPrefix} — ${loc.text}` : labelPrefix;
        }

        const moverIdentity = formatCharacterNameWithAliases(mover);
        const characterPromptParts = [
            `Character: ${moverIdentity}`,
            mover.systemPrompt ? `Character Prompt: ${mover.systemPrompt}` : '',
            mover.thinkPrompt ? `Character Thoughts: ${mover.thinkPrompt}` : '',
        ].filter(Boolean);

        const characterPromptContext = `${characterPromptParts.join('\n')}\n\n`;

        const instructions = `${characterPromptContext}Based on ${moverIdentity}'s character prompt, current location, environment, weather, sky view, and time, should ${mover.name} stay at their current location or travel to one of the reachable locations?`;

        const request: DecisionRequest = {
            state: stateText || `Character: ${moverIdentity}`,
            signal,
            questions: {
                nextLocation: {
                    type: 'choice',
                    instructions,
                    criteria,
                },
            },
        };

        const activeStrategy = useChatStore.getState().activeDecisionModelStrategy;
        let response;
        if (activeStrategy && activeStrategy.decisionModelIds.length > 0) {
            const dmse = getDecisionModelStrategyEngine();
            dmse.setStrategy(activeStrategy);
            response = await dmse.decide(request);
        } else {
            response = await getDecisionModelEngine().decide(request);
        }

        if (response.stateTruncated) return null;

        const ans = response.answers.nextLocation;
        if (ans && ans.type === 'choice' && ans.probabilities) {
            return ans.probabilities;
        }
    } catch (e) {
        if (!signal.aborted) {
            console.warn('[InteractionOrchestrator] Decision model movement probability evaluation failed:', e);
        }
    }

    return null;
}

function createSilentInteraction(
    character: Character,
    previousChatStamina: number | undefined,
    previousActionStamina: number | undefined,
    clothingWearingStatuses: Record<string, boolean>,
    lockedLocations: Record<string, boolean>,
    parentId: string | null | undefined,
    inventory?: Inventory,
    activeToolActions?: ActiveToolActions,
): InteractionMessage {
    const now = Date.now();
    return {
        messageType: 'interaction',
        id: uuidv4(),
        character: { ...character },
        remainingChatStamina: previousChatStamina,
        remainingActionStamina: previousActionStamina,
        characterClothingWearingStatuses: clothingWearingStatuses,
        characterLockedLocations: { ...lockedLocations },
        inventory: inventory ? { ...inventory } : undefined,
        activeToolActions: activeToolActions ? { ...activeToolActions } : undefined,
        parentMessageId: parentId ?? null,
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
    };
}

function isCoLocatedWithAnyProtagonist(
    data: InteractionData,
    characterId: string,
    protagonistLocIds: Set<string>,
    hasLocations: boolean,
): boolean {
    if (!hasLocations || protagonistLocIds.size === 0) return true;
    const charLoc = getCurrentLocationId(data, { id: characterId } as Character);
    return charLoc !== undefined && protagonistLocIds.has(charLoc);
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
        });
    };

    const profile = currentInteractionData.profile;
    
    const initialHistories: Record<string, HistoryMessage[]> = {};
    for (const [locId, msgs] of Object.entries(currentInteractionData.interactionHistories || {})) {
        initialHistories[locId] = [...msgs];
    }
    let workingData: InteractionData = { 
        ...currentInteractionData, 
        interactionHistories: initialHistories 
    };

    workingData = assignInitialLocationsIfNeeded(workingData);

    const allMessages = Object.values(workingData.interactionHistories || {}).flat().sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);
    const lastChatEntry = [...allMessages].reverse().find(m => hasTextContent(m));
    const triggeringMessageText = lastChatEntry && hasTextContent(lastChatEntry) ? (lastChatEntry as ChatMessage).textContent : undefined;

    const spokenThisSequence = new Set<string>(options?.excludeFromSequence || []);
    const actedThisSequence = new Set<string>(options?.excludeFromSequence || []);
    let sequenceCompleted = true;

    while (!abortController.signal.aborted) {
        const protagonistIds = new Set(workingData.protagonistIds || []);
        const allAI = workingData.participants.filter(p => !protagonistIds.has(p.id));

        const hasLocations = workingData.locations && workingData.locations.length > 0;
        const protagonistLocIds = new Set<string>();
        if (hasLocations) {
            for (const pId of (workingData.protagonistIds || [])) {
                const p = workingData.participants.find(part => part.id === pId);
                if (p) {
                    const locId = getCurrentLocationId(workingData, p);
                    if (locId !== undefined) protagonistLocIds.add(locId);
                }
            }
        }

        const remaining = allAI.filter(p => !spokenThisSequence.has(p.id) && !actedThisSequence.has(p.id));
        if (remaining.length === 0) break;

        const chatRefusedThisIteration = new Set<string>();

        for (const char of remaining) {
            const { chatRegen, actionRegen } = computeModulatedStaminaRegenationAmounts(char, workingData);
            if (chatRegen > 0) generateChatStaminaForInteractionData(workingData, chatRegen, char);
            if (actionRegen > 0) generateActionStaminaForInteractionData(workingData, actionRegen, char);
        }

        // ─── 1. PURE STAT-BASED GLOBAL LOTTERY ───
        // Every single AI in the world competes based on computeGlobalScore stats
        const globalPool: { item: Character; weight: number }[] = [];
        for (const char of remaining) {
            if (chatRefusedThisIteration.has(char.id)) continue;
            const score = computeGlobalScore(char, workingData);
            if (score > 0) globalPool.push({ item: char, weight: score });
        }

        const globalWinner = weightedSample(globalPool);
        if (!globalWinner) break;

        const effectiveSkip = computeEffectiveSkip(globalWinner, workingData, triggeringMessageText);
        if (Math.random() < effectiveSkip) {
            actedThisSequence.add(globalWinner.id);
            if (options?.singleTurn) break;
            continue;
        }

        // ─── 2. CHECK LOCATION OF THE STAT WINNER ───
        const winnerCoLocated = isCoLocatedWithAnyProtagonist(workingData, globalWinner.id, protagonistLocIds, !!hasLocations);

        if (winnerCoLocated) {
            // The stat winner is co-located: Dialogue Turn
            const chatEligible = remaining.filter(p => {
                if (spokenThisSequence.has(p.id)) return false;
                if (chatRefusedThisIteration.has(p.id)) return false;
                return isCoLocatedWithAnyProtagonist(workingData, p.id, protagonistLocIds, !!hasLocations);
            });

            if (chatEligible.length === 0) {
                actedThisSequence.add(globalWinner.id);
                if (options?.singleTurn) break;
                continue;
            }

            const dmProbabilities = await computeNextSpeakerProbabilities(
                workingData,
                chatEligible,
                protagonistLocIds,
                !!hasLocations,
                abortController.signal,
            );

            const chatPool: { item: { character: Character; shouldSpeak: boolean }; weight: number }[] = [];
            for (const char of chatEligible) {
                const score = computeChatScore(char, workingData);
                if (score <= 0) continue;

                if (dmProbabilities) {
                    const speakProb = dmProbabilities[`speak:${char.id}`] ?? 0;
                    const noActionProb = dmProbabilities[`no_action:${char.id}`] ?? 0;

                    const speakWeight = score * speakProb;
                    const noActionWeight = score * noActionProb;

                    if (speakWeight > 0) {
                        chatPool.push({ item: { character: char, shouldSpeak: true }, weight: speakWeight });
                    }
                    if (noActionWeight > 0) {
                        chatPool.push({ item: { character: char, shouldSpeak: false }, weight: noActionWeight });
                    }
                } else {
                    chatPool.push({ item: { character: char, shouldSpeak: true }, weight: score });
                }
            }

            const pickedDecision = weightedSample(chatPool);
            if (!pickedDecision) {
                actedThisSequence.add(globalWinner.id);
                if (options?.singleTurn) break;
                continue;
            }

            const speaker = pickedDecision.character;
            if (!pickedDecision.shouldSpeak) {
                actedThisSequence.add(speaker.id);
                chatRefusedThisIteration.add(speaker.id);
                if (options?.singleTurn) break;
                continue;
            }

            const chatProb = getEffectiveChatProbability(speaker, profile);
            if (chatProb < 1 && Math.random() >= chatProb) {
                chatRefusedThisIteration.add(speaker.id);
                if (options?.singleTurn) break;
                continue;
            }

            if (onSpeakerChange) onSpeakerChange(speaker);

            const result = await executor(workingData, speaker, abortController.signal);

            if (!result) {
                sequenceCompleted = false;
                break;
            }

            if (!result.isCompleted) {
                sequenceCompleted = false;
            }

            const resultData = result.interactionData;
            const allResultMessages = Object.values(resultData.interactionHistories || {}).flat().sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);
            const newLastEntry = allResultMessages.length > 0 ? allResultMessages[allResultMessages.length - 1] : undefined;
            
            if (newLastEntry && newLastEntry.character.id === speaker.id && hasTextContent(newLastEntry)) {
                const paragraphs = countParagraphs((newLastEntry as ChatMessage).textContent);
                const chatCost = computeChatStaminaConsumptionCost(speaker, resultData, paragraphs);
                
                if (chatCost > 0) {
                    for (const msgs of Object.values(resultData.interactionHistories || {})) {
                        const idx = msgs.findIndex(m => m.id === newLastEntry.id);
                        if (idx !== -1) {
                            consumeChatStaminaForMessage(msgs[idx], chatCost);
                            break;
                        }
                    }
                }

                if (hasLocations) {
                    const currentLocId = getCurrentLocationId(resultData, speaker);
                    const regexLoc = findReachableLocationByRegularExpression(resultData, (newLastEntry as ChatMessage).textContent, speaker);

                    if (regexLoc && currentLocId && regexLoc.id !== currentLocId) {
                        const movementCost = computeMovementCost(currentLocId, regexLoc.id, resultData.locations);
                        let finalActionStamina = newLastEntry.remainingActionStamina;

                        for (const msgs of Object.values(resultData.interactionHistories || {})) {
                            const idx = msgs.findIndex(m => m.id === newLastEntry.id);
                            if (idx !== -1) {
                                consumeActionStaminaForMessage(msgs[idx], movementCost);
                                finalActionStamina = msgs[idx].remainingActionStamina;
                                break;
                            }
                        }

                        const arrivalInteraction: InteractionMessage = {
                            messageType: 'interaction',
                            id: uuidv4(),
                            character: { ...speaker },
                            isPresent: true,
                            remainingChatStamina: newLastEntry.remainingChatStamina,
                            remainingActionStamina: finalActionStamina,
                            inventory: newLastEntry.inventory ? { ...newLastEntry.inventory } : undefined,
                            activeToolActions: newLastEntry.activeToolActions ? { ...newLastEntry.activeToolActions } : undefined,
                            characterClothingWearingStatuses: (newLastEntry as ChatMessage).characterClothingWearingStatuses ?? {},
                            characterLockedLocations: (newLastEntry as ChatMessage).characterLockedLocations ?? {},
                            parentMessageId: newLastEntry.id,
                            firstCreatedTimestamp: newLastEntry.firstCreatedTimestamp + 1,
                            lastUpdatedTimestamp: newLastEntry.firstCreatedTimestamp + 1,
                        };

                        if (!resultData.interactionHistories[regexLoc.id]) {
                            resultData.interactionHistories[regexLoc.id] = [];
                        }
                        resultData.interactionHistories[regexLoc.id] = [...resultData.interactionHistories[regexLoc.id], arrivalInteraction];
                    }
                }
            }

            workingData = resultData;
            spokenThisSequence.add(speaker.id);
            emitIntermediateData(workingData);

            if (options?.singleTurn) {
                break;
            }

            if (!sequenceCompleted) break;
        } else {
            // The stat winner is elsewhere: Ambient Action/Movement Turn
            const actionEligible = remaining.filter(p => {
                if (actedThisSequence.has(p.id)) return false;
                return !isCoLocatedWithAnyProtagonist(workingData, p.id, protagonistLocIds, !!hasLocations);
            });

            const actionPool: { item: Character; weight: number }[] = [];
            for (const char of actionEligible) {
                const score = computeActionScore(char, workingData, triggeringMessageText);
                if (score > 0) actionPool.push({ item: char, weight: score });
            }

            const mover = weightedSample(actionPool);
            if (!mover) {
                actedThisSequence.add(globalWinner.id);
                if (options?.singleTurn) break;
                continue;
            }

            const actionEffectiveSkip = computeEffectiveSkip(mover, workingData, triggeringMessageText);
            if (Math.random() < actionEffectiveSkip) {
                actedThisSequence.add(mover.id);
                if (options?.singleTurn) break;
                continue;
            }

            const moverLocId = getCurrentLocationId(workingData, mover);
            const coLocatedOthers = hasLocations && moverLocId !== undefined
                ? allAI.filter(p => p.id !== mover.id && getCurrentLocationId(workingData, p) === moverLocId)
                : [];

            if (coLocatedOthers.length > 0) {
                const leaveGroup = [mover, ...coLocatedOthers];
                const leavePool: { item: Character; weight: number }[] = [];
                for (const char of leaveGroup) {
                    const impatience = getEffectiveChatImpatienceSensitivity(char, profile);
                    const leaveWeight = impatience > 0 ? 1 / impatience : Number.POSITIVE_INFINITY;
                    leavePool.push({ item: char, weight: leaveWeight });
                }

                const leaver = weightedSample(leavePool);
                if (!leaver || leaver.id !== mover.id) {
                    actedThisSequence.add(mover.id);
                    if (options?.singleTurn) break;
                    continue;
                }

                const leavingSkip = computeEffectiveSkip(mover, workingData, triggeringMessageText);
                if (Math.random() < leavingSkip) {
                    actedThisSequence.add(mover.id);
                    if (options?.singleTurn) break;
                    continue;
                }
            }

            const allWorkingMsgs = Object.values(workingData.interactionHistories || {}).flat().sort((a, b) => b.firstCreatedTimestamp - a.firstCreatedTimestamp);
            const previousMessage = allWorkingMsgs.find(m => m.character.id === mover.id);
            
            const prevChatStamina = previousMessage?.remainingChatStamina;
            const prevActionStamina = previousMessage?.remainingActionStamina;
            const prevClothingStatuses = (previousMessage as ChatMessage)?.characterClothingWearingStatuses ?? {};
            const prevLockedLocations = previousMessage?.characterLockedLocations ?? {};
            const prevInventory = previousMessage?.inventory;
            const prevActiveToolActions = previousMessage?.activeToolActions;

            const currentLocation = moverLocId
                ? workingData.locations?.find(l => l.id === moverLocId)
                : undefined;
            const reachable = getReachableLocationsByCharacter(workingData, mover, triggeringMessageText);
            const candidateLocations = [
                ...(currentLocation ? [currentLocation] : []),
                ...reachable,
            ];
            const locationProbabilities = await computeMoverLocationProbabilities(
                workingData,
                mover,
                currentLocation,
                reachable,
                abortController.signal,
                options?.allPromptBlocks,
                options?.allRawInteractionDataShells,
            );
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
                    for (const msgs of Object.values(workingData.interactionHistories || {})) {
                        const idx = msgs.findIndex(m => m.id === previousMessage.id);
                        if (idx !== -1) {
                            postRegenMsg = msgs[idx];
                            if (postRegenMsg.remainingActionStamina !== undefined) {
                                consumeActionStaminaForMessage(postRegenMsg, totalActionCost);
                            }
                            break;
                        }
                    }
                }

                const flatSortedMsgs = Object.values(workingData.interactionHistories || {}).flat().sort((a, b) => a.firstCreatedTimestamp - b.firstCreatedTimestamp);
                const lastParentId = flatSortedMsgs.length > 0 ? flatSortedMsgs[flatSortedMsgs.length - 1].id : null;

                const silent = createSilentInteraction(
                    mover,
                    prevChatStamina,
                    postRegenMsg?.remainingActionStamina ?? prevActionStamina,
                    prevClothingStatuses,
                    prevLockedLocations,
                    lastParentId,
                    prevInventory,
                    prevActiveToolActions
                );

                if (!workingData.interactionHistories[newLoc.id]) {
                    workingData.interactionHistories[newLoc.id] = [];
                }
                workingData.interactionHistories[newLoc.id] = [...workingData.interactionHistories[newLoc.id], silent];
            }

            actedThisSequence.add(mover.id);
            emitIntermediateData(workingData);

            if (options?.singleTurn) {
                break;
            }
        }
    }

    return { interactionData: workingData, isCompleted: sequenceCompleted };
}