// src/frontend_src/services/InteractionOrchestrator.ts

import type {
    Character, InteractionData, HistoryMessage, InteractionMessage,
    ChatMessage, Location, Inventory, ActiveToolActions, PromptBlock, RawInteractionData, promptBlockType, Profile
} from '../types';
import {
    getEffectiveChatProbability, consumeChatStaminaForMessage,
    consumeActionStaminaForMessage, generateActionStaminaForInteractionData,
    generateChatStaminaForInteractionData, getEffectiveChatImpatienceSensitivity
} from '../utilities/characterLogic';
import {
    getCurrentLocationId, findReachableLocationByRegularExpression,
    getReachableLocationsByCharacter, sampleLocationForCharacter,
    assignInitialLocationsIfNeeded, getCoLocatedParticipants
} from '../utilities/locationLogic';
import { findLatestMessage, resolveInitialCurrentTools } from '../utilities/messageLogic';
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
    getParticipantTag,
    parseAttachmentDataUrl,
    sanitizeThinkingSyntax,
    sanitizeToolSyntax,
} from '../utilities/promptLogic';
import { getDecisionModelEngine, type DecisionImageInput } from './DecisionModelEngine';
import type { HandleServerResponseResult } from '../types';

type TurnExecutor = (data: InteractionData, character: Character, signal: AbortSignal) => Promise<HandleServerResponseResult | null>;

export interface TurnSequenceOptions {
    singleTurn?: boolean;
    excludeFromSequence?: Set<string>;
    allPromptBlocks?: PromptBlock[];
    allRawInteractionDataShells?: RawInteractionData[];
}

const DECISION_MODEL_TIMEOUT_MS = 5000;

const DECISION_EXCLUDED_BLOCKS: ReadonlySet<promptBlockType | string> = new Set([
    'Chat History',
    'Text Injection',
    'Tool Instructions',
    'Tool Message Instructions',
    'Paragraph Count Instructions',
    'Anti-Repetition Nudge',
    'Dialogue Prompt',
    'Starter Prompt',
    'Meta Think Instructions',
]);

function hasTextContent(msg: HistoryMessage): msg is ChatMessage {
    return msg.messageType === 'chat' || msg.messageType === 'whisper';
}

function formatCharacterNameWithAliases(char: Character): string {
    const aliases = (char.aliases || []).map(a => a.trim()).filter(Boolean);
    if (aliases.length === 0) return char.name;
    return `${char.name} (also known as: ${aliases.join(', ')})`;
}

function extractBuiltMessagesText(messages: { content?: unknown }[]): string {
    return messages
        .map(m => {
            if (typeof m.content === 'string') return m.content;
            if (Array.isArray(m.content)) {
                return m.content
                    .map((part: any) => (part && typeof part === 'object' && part.type === 'text' ? String(part.text || '') : ''))
                    .filter(Boolean)
                    .join('\n');
            }
            return '';
        })
        .filter(Boolean)
        .join('\n')
        .trim();
}

function inferImageMimeType(base64Data: string): string {
    if (base64Data.startsWith('/9j/')) return 'image/jpeg';
    if (base64Data.startsWith('iVBOR')) return 'image/png';
    if (base64Data.startsWith('UklGR')) return 'image/webp';
    if (base64Data.startsWith('R0lGOD')) return 'image/gif';
    return 'image/jpeg';
}

function toDecisionImageInput(dataOrUrl: string, mimeType?: string): DecisionImageInput | null {
    if (!dataOrUrl) return null;
    if (dataOrUrl.startsWith('data:') || dataOrUrl.startsWith('http://') || dataOrUrl.startsWith('https://')) {
        return { dataUrl: dataOrUrl, ...(mimeType ? { mimeType } : {}) };
    }
    const inferredMime = mimeType || inferImageMimeType(dataOrUrl);
    return {
        dataUrl: `data:${inferredMime};base64,${dataOrUrl}`,
        mimeType: inferredMime,
    };
}

async function computeNextSpeakerProbabilities(
    data: InteractionData,
    chatEligible: Character[],
    protagonistLocIds: Set<string>,
    hasLocations: boolean,
    signal: AbortSignal,
    allPromptBlocks: PromptBlock[] = [],
    allRawInteractionDataShells: RawInteractionData[] = [],
): Promise<Record<string, number> | undefined> {
    const dmEngine = getDecisionModelEngine();
    if (chatEligible.length === 0 || !dmEngine.isReady() || signal.aborted) return undefined;

    // N = number of co-located participants
    const coLocatedParticipants = hasLocations && protagonistLocIds.size > 0
        ? data.participants.filter(p => {
            const locId = getCurrentLocationId(data, p);
            return locId !== undefined && protagonistLocIds.has(locId);
        })
        : data.participants;

    const N = coLocatedParticipants.length;
    if (N <= 0) return undefined;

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
    if (lastNMessages.length === 0) return undefined;

    const recentMessagesText = lastNMessages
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

    if (!recentMessagesText) return undefined;

    let envStateText = '';
    const seenImagePayloads = new Set<string>();
    const images: DecisionImageInput[] = [];

    try {
        const anchorChar = participantById.get(chatEligible[0].id) || chatEligible[0];
        const latestMsg = findLatestMessage(data, anchorChar)?.message;
        const knownNames = latestMsg?.knownCharacterNames ?? {};
        const modelId = dmEngine.getSelectedModelId() || 'decision';

        const built = await buildPrompt(
            data,
            anchorChar,
            knownNames,
            '',
            allPromptBlocks,
            modelId,
            false,
            allRawInteractionDataShells,
            { excludedBlockTypes: DECISION_EXCLUDED_BLOCKS },
        );

        if (signal.aborted) return undefined;

        envStateText = extractBuiltMessagesText(built.messages);

        for (const payload of built.imagePayloads) {
            if (!payload.data || seenImagePayloads.has(payload.data)) continue;
            seenImagePayloads.add(payload.data);
            const input = toDecisionImageInput(payload.data);
            if (input) images.push(input);
        }
    } catch (e) {
        if (signal.aborted) return undefined;
        console.warn('[InteractionOrchestrator] Failed to build prompt context for speaker decision:', e);
    }

    if (signal.aborted) return undefined;

    // Also include any image attachments from recent messages (since Chat History was excluded from buildPrompt)
    for (const m of lastNMessages) {
        if (!m.files || m.files.length === 0) continue;
        m.files.forEach((rawFile, idx) => {
            const parsed = parseAttachmentDataUrl(rawFile, `attachment_${idx + 1}`);
            if (!parsed || !parsed.isImage || !parsed.base64Data) return;
            if (seenImagePayloads.has(parsed.base64Data)) return;
            seenImagePayloads.add(parsed.base64Data);
            const input = toDecisionImageInput(rawFile, parsed.mimeType);
            if (input) images.push(input);
        });
    }

    const protagonistIdSet = new Set(data.protagonistIds || []);
    const participantMappingLines: string[] = [];
    for (const p of coLocatedParticipants) {
        if (!protagonistIdSet.has(p.id)) continue;
        const fullProtagonist = participantById.get(p.id) || p;
        const tag = getParticipantTag(fullProtagonist, data.participants);
        participantMappingLines.push(`${tag}: ${formatCharacterNameWithAliases(fullProtagonist)} (Protagonist)`);
    }

    const characterPromptParts: string[] = [];
    const criteria: Record<string, string | null> = {};
    for (const char of chatEligible) {
        const fullChar = participantById.get(char.id) || char;
        const identityLabel = formatCharacterNameWithAliases(fullChar);
        const tag = getParticipantTag(fullChar, data.participants);

        const hasSystemPromptInEnv = envStateText.includes(`${tag} Prompt:`);
        const hasThinkPromptInEnv = Boolean(fullChar.thinkPrompt && envStateText.includes(fullChar.thinkPrompt));

        const charParts = [
            `Candidate Character (${tag}): ${identityLabel}`,
            !hasSystemPromptInEnv && fullChar.systemPrompt ? `Character Prompt: ${fullChar.systemPrompt}` : '',
            !hasThinkPromptInEnv && fullChar.thinkPrompt ? `Character Thoughts: ${fullChar.thinkPrompt}` : '',
        ].filter(Boolean);
        characterPromptParts.push(charParts.join('\n'));

        criteria[`speak:${char.id}`] = `${identityLabel} — speaks or responds to the conversation`;
        criteria[`no_action:${char.id}`] = `${identityLabel} — takes no action and stays silent`;
    }

    const stateText = [
        envStateText,
        `Recent Messages:\n${recentMessagesText}`,
    ].filter(Boolean).join('\n\n');

    const instructions = [
        participantMappingLines.length > 0 ? participantMappingLines.join('\n') : '',
        characterPromptParts.length > 0 ? characterPromptParts.join('\n\n') : '',
        'Based on the environment, time, images, each character\'s prompt, name/aliases, and the recent messages, which character action (speaking/responding vs. taking no action and staying silent) is most natural next?',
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
        if (probs) {
            console.log('[InteractionOrchestrator] DM speaker probabilities:', probs);
        }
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

    let envStateText = '';
    const seenImagePayloads = new Set<string>();
    const images: DecisionImageInput[] = [];

    try {
        const latestMsg = findLatestMessage(data, mover)?.message;
        const knownNames = latestMsg?.knownCharacterNames ?? {};
        const modelId = dmEngine.getSelectedModelId() || 'decision';

        const built = await buildPrompt(
            data,
            mover,
            knownNames,
            '',
            allPromptBlocks,
            modelId,
            false,
            allRawInteractionDataShells,
            { excludedBlockTypes: DECISION_EXCLUDED_BLOCKS },
        );

        if (signal.aborted) return undefined;

        envStateText = extractBuiltMessagesText(built.messages);

        for (const payload of built.imagePayloads) {
            if (!payload.data || seenImagePayloads.has(payload.data)) continue;
            seenImagePayloads.add(payload.data);
            const input = toDecisionImageInput(payload.data);
            if (input) images.push(input);
        }
    } catch (e) {
        if (signal.aborted) return undefined;
        console.warn('[InteractionOrchestrator] Failed to build prompt context for movement decision:', e);
    }

    if (signal.aborted) return undefined;

    const criteria: Record<string, string | null> = {};
    for (const loc of candidateLocations) {
        const locName = loc.name || 'Unknown Location';
        const isCurrent = currentLocation && loc.id === currentLocation.id;
        const labelPrefix = isCurrent ? `${locName} (Stay at current location)` : locName;
        criteria[loc.id] = loc.text ? `${labelPrefix} — ${loc.text}` : labelPrefix;
    }

    const coLocatedOthers = currentLocation ? getCoLocatedParticipants(data, mover) : [];
    const participantMappingLines: string[] = [];
    for (const other of coLocatedOthers) {
        const tag = getParticipantTag(other, data.participants);
        participantMappingLines.push(`${tag}: ${formatCharacterNameWithAliases(other)}`);
    }

    const moverIdentity = formatCharacterNameWithAliases(mover);
    const moverTag = getParticipantTag(mover, data.participants);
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

function createSilentInteraction(
    character: Character,
    previousChatStamina: number | undefined,
    previousActionStamina: number | undefined,
    clothingWearingStatuses: Record<string, boolean>,
    currentTools: Record<string, boolean>,
    parentId: string | null | undefined,
    physicalKeyIds?: string[],
    remoteKeyIds?: string[],
    inventory?: Inventory,
    activeToolActions?: ActiveToolActions,
    knownCharacterNames?: Record<string, Record<string, boolean>>,
    isConverged?: boolean,
    timelineId?: number,
): InteractionMessage {
    const now = Date.now();
    return {
        messageType: 'interaction',
        id: uuidv4(),
        character: { ...character },
        isPresent: true,
        isConverged,
        timelineId,
        remainingChatStamina: previousChatStamina,
        remainingActionStamina: previousActionStamina,
        knownCharacterNames: knownCharacterNames
            ? Object.fromEntries(Object.entries(knownCharacterNames).map(([k, v]) => [k, { ...v }]))
            : undefined,
        ...(physicalKeyIds !== undefined ? { physicalKeyIds: [...physicalKeyIds] } : {}),
        ...(remoteKeyIds !== undefined ? { remoteKeyIds: [...remoteKeyIds] } : {}),
        characterClothingWearingStatuses: { ...clothingWearingStatuses },
        currentTools: { ...currentTools },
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
            locationHistory: data.locationHistory ? [...data.locationHistory] : [],
            transportHistory: data.transportHistory ? [...data.transportHistory] : [],
        });
    };

    const profile: Profile | undefined = currentInteractionData.profile;

    const initialHistories: Record<string, HistoryMessage[]> = {};
    for (const [locId, msgs] of Object.entries(currentInteractionData.interactionHistories || {})) {
        initialHistories[locId] = [...msgs];
    }
    let workingData: InteractionData = {
        ...currentInteractionData,
        interactionHistories: initialHistories,
        locationHistory: currentInteractionData.locationHistory ? [...currentInteractionData.locationHistory] : [],
        transportHistory: currentInteractionData.transportHistory ? [...currentInteractionData.transportHistory] : [],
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
                options?.allPromptBlocks,
                options?.allRawInteractionDataShells,
            );

            const scoredChatCandidates = chatEligible
                .map(char => ({ char, score: computeChatScore(char, workingData) }))
                .filter(entry => entry.score > 0);

            const hasInfiniteChatScore = scoredChatCandidates.some(
                entry => entry.score === Number.POSITIVE_INFINITY
            );
            const activeChatCandidates = hasInfiniteChatScore
                ? scoredChatCandidates.filter(entry => entry.score === Number.POSITIVE_INFINITY)
                : scoredChatCandidates;

            const chatPool: { item: { character: Character; shouldSpeak: boolean }; weight: number }[] = [];
            for (const { char, score } of activeChatCandidates) {
                const effectiveScore = hasInfiniteChatScore ? 1 : score;

                if (dmProbabilities && Object.keys(dmProbabilities).length > 0) {
                    const speakProb = dmProbabilities[`speak:${char.id}`] ?? dmProbabilities[char.name] ?? dmProbabilities[char.id] ?? 0.5;
                    const noActionProb = dmProbabilities[`no_action:${char.id}`] ?? (1 - speakProb);

                    const speakWeight = effectiveScore * speakProb;
                    const noActionWeight = effectiveScore * noActionProb;

                    if (speakWeight > 0) {
                        chatPool.push({ item: { character: char, shouldSpeak: true }, weight: speakWeight });
                    }
                    if (noActionWeight > 0) {
                        chatPool.push({ item: { character: char, shouldSpeak: false }, weight: noActionWeight });
                    }
                } else {
                    chatPool.push({ item: { character: char, shouldSpeak: true }, weight: effectiveScore });
                }
            }

            // SAFETY NET: If DM returned unmappable keys resulting in an empty pool, fallback to standard stats
            if (chatPool.length === 0 && activeChatCandidates.length > 0) {
                for (const { char, score } of activeChatCandidates) {
                    const effectiveScore = hasInfiniteChatScore ? 1 : score;
                    chatPool.push({ item: { character: char, shouldSpeak: true }, weight: effectiveScore });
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

                        const destMsgs = resultData.interactionHistories[regexLoc.id] ?? [];
                        const arrivalInteraction: InteractionMessage = {
                            messageType: 'interaction',
                            id: uuidv4(),
                            character: { ...speaker },
                            isPresent: true,
                            isConverged: destMsgs.length > 0,
                            timelineId: newLastEntry.timelineId,
                            characterExpression: newLastEntry.characterExpression,
                            remainingChatStamina: newLastEntry.remainingChatStamina,
                            remainingActionStamina: finalActionStamina,
                            knownCharacterNames: newLastEntry.knownCharacterNames
                                ? Object.fromEntries(Object.entries(newLastEntry.knownCharacterNames).map(([k, v]) => [k, { ...v }]))
                                : undefined,
                            ...(newLastEntry.physicalKeyIds !== undefined ? { physicalKeyIds: [...newLastEntry.physicalKeyIds] } : {}),
                            ...(newLastEntry.remoteKeyIds !== undefined ? { remoteKeyIds: [...newLastEntry.remoteKeyIds] } : {}),
                            inventory: newLastEntry.inventory ? { ...newLastEntry.inventory } : undefined,
                            activeToolActions: newLastEntry.activeToolActions ? { ...newLastEntry.activeToolActions } : undefined,
                            characterClothingWearingStatuses: {
                                ...(newLastEntry.characterClothingWearingStatuses ?? {}),
                            },
                            currentTools: {
                                ...(newLastEntry.currentTools ?? resolveInitialCurrentTools(speaker, resultData.profile)),
                            },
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
            const prevClothingStatuses = previousMessage?.characterClothingWearingStatuses ?? {};
            const prevPhysicalKeyIds = previousMessage?.physicalKeyIds;
            const prevRemoteKeyIds = previousMessage?.remoteKeyIds;
            const prevCurrentTools = previousMessage?.currentTools ?? resolveInitialCurrentTools(mover, profile);
            const prevKnownNames = previousMessage?.knownCharacterNames;
            const prevTimelineId = previousMessage?.timelineId;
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
                const destMsgs = workingData.interactionHistories[newLoc.id] ?? [];

                const silent = createSilentInteraction(
                    mover,
                    prevChatStamina,
                    postRegenMsg?.remainingActionStamina ?? prevActionStamina,
                    prevClothingStatuses,
                    prevCurrentTools,
                    lastParentId,
                    prevPhysicalKeyIds,
                    prevRemoteKeyIds,
                    prevInventory,
                    prevActiveToolActions,
                    prevKnownNames,
                    destMsgs.length > 0,
                    prevTimelineId,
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