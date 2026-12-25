// src/frontend_src/utilities/interactionDataLogic.ts

import type {
    ApplicationProgrammingInterfaceMessage,
    Character,
    InteractionData,
    HistoryMessage,
    PromptBlock,
    TextMessage,
    RawInteractionData,
} from '../types';
import type { OpenAIMessage } from '../services/ProviderCacheStrategy';
import { generateInitialCharacterText } from './characterLogic';
import {
    compileTurnPrompt,
    prepareTurnPromptSnapshot,
    createInitialTurnWorkingState,
    type PreparedTurnPromptSnapshot,
    type TurnWorkingState,
} from './promptLogic';
import { findLatestMessage, getMessageById } from './messageLogic';
import {
    getGlobalMessageHistory,
    getLocalMessageHistory,
    getCharacterTimelineKey,
    normalizeTimelineId,
} from './timelineLogic';
import { timelineIdSeparator } from '../dictionaries/stringList';

// ─── Core Functions ────────────────────────────────────────────────

export function buildTurnRequestBody(
    snapshot: PreparedTurnPromptSnapshot,
    workingState: TurnWorkingState,
    existingCharacterText: string,
): {
    body: Record<string, unknown>;
    knownCharacterNames: Record<string, Record<string, boolean>>;
    fetchErrors: string[];
    characterClothingWearingStatuses: Record<string, boolean>;
} {
    const profile = snapshot.interactionData.profile;
    const {
        messages,
        stops,
        imagePayloads,
        characterClothingWearingStatuses,
        fetchErrors,
    } = compileTurnPrompt(snapshot, workingState, existingCharacterText);

    const languageModelTokenSampler = snapshot.character.languageModelTokenSampler;
    const finalMessages: OpenAIMessage[] = messages;
    const { stop: paramStops, ...otherParams } = languageModelTokenSampler?.parameters || {};

    const finalStops = [...(Array.isArray(paramStops) ? paramStops : []), ...stops];
    const uniqueStops = Array.from(new Set(finalStops)).filter(s => typeof s === 'string' && s.length > 0);

    const body: Record<string, unknown> = {
        ...otherParams,
        messages: finalMessages,
        n_predict: languageModelTokenSampler?.maximumNumberOfTokens ?? 2048,
        stream: true,
        stop: uniqueStops,
    };

    if (profile?.randomizeTextCharacterInjection) {
        const maxRetries = profile.maximumNumberOfTextCharacterRandomizationPerModel ?? 1;
        const injections: string[] = [];
        for (let i = 0; i < maxRetries; i++) injections.push(generateInitialCharacterText(snapshot.character));
        body._baseMessages = finalMessages.map(m => ({ ...m }));

        if (!profile.randomizeTextCharacterInjectionOnRetry && injections.length > 0) {
            const firstInjection = injections.shift();
            if (firstInjection !== undefined && finalMessages.length > 0) {
                finalMessages[0] = {
                    ...finalMessages[0],
                    content: firstInjection + (typeof finalMessages[0].content === 'string' ? finalMessages[0].content : ''),
                };
                body.messages = finalMessages;
            }
        }

        if (injections.length > 0) {
            body._injectionStrings = injections;
        }
    }

    if (imagePayloads && imagePayloads.length > 0) {
        body.image_data = imagePayloads;
    }
    body.session_id = snapshot.interactionData.id;

    return {
        body,
        knownCharacterNames: snapshot.knownNames,
        fetchErrors,
        characterClothingWearingStatuses,
    };
}

export async function buildRequestBody(
    interactionData: InteractionData,
    character: Character,
    knownCharacterNames: Record<string, Record<string, boolean>>,
    existingCharacterText: string,
    allPromptBlocks: PromptBlock[],
    modelId: string,
    isToolMessage: boolean,
    allRawInteractionDataShells: RawInteractionData[],
    timelineId?: number,
): Promise<{
    body: Record<string, unknown>;
    knownCharacterNames: Record<string, Record<string, boolean>>;
    fetchErrors: string[];
    characterClothingWearingStatuses: Record<string, boolean>;
}> {
    const snapshot = await prepareTurnPromptSnapshot(
        interactionData,
        character,
        knownCharacterNames,
        allPromptBlocks,
        modelId,
        isToolMessage,
        allRawInteractionDataShells,
        timelineId !== undefined ? { timelineId } : undefined,
    );

    const workingState = createInitialTurnWorkingState(
        interactionData,
        character,
        snapshot.characterClothingWearingStatuses,
        timelineId,
    );

    return buildTurnRequestBody(snapshot, workingState, existingCharacterText);
}

export function convertIdsToDisplayNames(
    text: string,
    interactionData: InteractionData,
    character: Character,
    timelineId?: number,
): string {
    let result = text;

    result = result.replace(/<memory>\}/g, '');
    result = result.replace(/<memory>[\s\S]*?\}/g, '');

    const localHistory = interactionData.interactionHistories
        ? getLocalMessageHistory(interactionData, character, undefined, undefined, timelineId)
        : [];

    const escapedSep = timelineIdSeparator.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    const resolveKnownNameForInstance = (p: Character, instanceTimelineId?: number): string | null => {
        const candidates = [p.name, ...(p.aliases ?? [])].filter(Boolean);
        const instanceKey = getCharacterTimelineKey(p.id, instanceTimelineId);

        for (let mi = localHistory.length - 1; mi >= 0; mi--) {
            const msg = localHistory[mi];
            const knownMap =
                msg.knownCharacterNames?.[instanceKey] ??
                msg.knownCharacterNames?.[p.id];
            if (knownMap) {
                for (const candidate of candidates) {
                    if (knownMap[candidate]) {
                        return candidate;
                    }
                }
            }
        }
        return null;
    };

    (interactionData.participants || []).forEach((p, i) => {
        const baseNum = i + 1;
        const tagRegex = new RegExp(`\\b(Character ${baseNum}(?:${escapedSep}(\\d+))?)\\b(?!\\s*\\()`, 'g');

        result = result.replace(tagRegex, (fullMatch, tagText: string, timelineDigits?: string) => {
            const parsedTimeline = timelineDigits !== undefined
                ? normalizeTimelineId(Number.parseInt(timelineDigits, 10))
                : undefined;
            const knownName = resolveKnownNameForInstance(p, parsedTimeline);
            return knownName ? `${tagText} (${knownName})` : fullMatch;
        });
    });

    return result;
}

// ─── Interaction Data Mutations ────────────────────────────────────

export function addMessageToInteractionData(
    interactionData: InteractionData,
    newInteractionMessage: HistoryMessage,
    locationId?: string,
): InteractionData {
    const targetLocationId = locationId || 'global';
    const newHistories = { ...interactionData.interactionHistories };
    if (!newHistories[targetLocationId]) {
        newHistories[targetLocationId] = [];
    }
    newHistories[targetLocationId] = [...newHistories[targetLocationId], newInteractionMessage];

    const totalMessages = Object.values(newHistories).reduce((acc, curr) => acc + curr.length, 0);

    return {
        ...interactionData,
        interactionHistories: newHistories,
        numberOfMessages: totalMessages,
        lastUpdatedTimestamp: Date.now(),
    };
}

export function editInteractionMessageInInteractionData(
    interactionData: InteractionData,
    messageId: string,
    newText: string,
    clearToolExecutionResults = false,
    characterNotSafeForWorkAction?: string | null,
): InteractionData {
    const newHistories = { ...interactionData.interactionHistories };
    let found = false;
    const now = Date.now();

    for (const [locId, messages] of Object.entries(newHistories)) {
        const index = messages.findIndex((m: HistoryMessage) => m.id === messageId);
        if (index !== -1) {
            newHistories[locId] = [...messages];
            const targetMsg = newHistories[locId][index];

            if (targetMsg.messageType === 'chat' || targetMsg.messageType === 'whisper') {
                const updatedMsg: TextMessage = {
                    ...targetMsg,
                    text: newText,
                    ...(clearToolExecutionResults ? { toolExecutionResults: [] } : {}),
                    kvCacheTextPaths: {},
                    kvCacheTextSummaryPaths: {},
                    kvCacheInteractionTextSummaries: {},
                    lastUpdatedTimestamp: now,
                };

                if (characterNotSafeForWorkAction !== undefined) {
                    if (characterNotSafeForWorkAction) {
                        updatedMsg.characterNotSafeForWorkAction = characterNotSafeForWorkAction;
                    } else {
                        delete updatedMsg.characterNotSafeForWorkAction;
                    }
                }

                newHistories[locId][index] = updatedMsg;
            }
            found = true;
            break;
        }
    }

    if (!found) return interactionData;

    const allMessages = getGlobalMessageHistory({ ...interactionData, interactionHistories: newHistories });
    const msgIndex = allMessages.findIndex((m: HistoryMessage) => m.id === messageId);

    if (msgIndex !== -1) {
        for (const [locId, messages] of Object.entries(newHistories)) {
            newHistories[locId] = messages.map((m: HistoryMessage) => {
                const globalIdx = allMessages.findIndex((am: HistoryMessage) => am.id === m.id);
                if (globalIdx > msgIndex && (m.messageType === 'chat' || m.messageType === 'whisper')) {
                    return {
                        ...m,
                        kvCacheTextPaths: {},
                        kvCacheTextSummaryPaths: {},
                        kvCacheInteractionTextSummaries: {},
                    } as TextMessage;
                }
                return m;
            });
        }
    }

    return {
        ...interactionData,
        interactionHistories: newHistories,
        lastUpdatedTimestamp: now,
    };
}

export function updatePartialMessageInInteractionData(
    interactionData: InteractionData,
    character: Character,
    newText: string,
    characterExpression?: string,
    targetMessageId?: string,
    timelineId?: number,
    characterNotSafeForWorkAction?: string | null,
): InteractionData {
    const target = targetMessageId
        ? getMessageById(interactionData, targetMessageId)
        : findLatestMessage(interactionData, character, undefined, timelineId);

    if (!target) return interactionData;

    const { message, locationId } = target;
    if (message.messageType !== 'chat' && message.messageType !== 'whisper') return interactionData;

    const locMessages = interactionData.interactionHistories[locationId];
    if (!locMessages) return interactionData;

    const index = locMessages.findIndex((m: HistoryMessage) => m.id === message.id);
    if (index === -1) return interactionData;

    const updatedMsg: TextMessage = {
        ...message,
        text: newText,
        characterExpression: characterExpression ?? message.characterExpression,
        lastUpdatedTimestamp: Date.now(),
    };

    if (characterNotSafeForWorkAction !== undefined) {
        if (characterNotSafeForWorkAction) {
            updatedMsg.characterNotSafeForWorkAction = characterNotSafeForWorkAction;
        } else {
            delete updatedMsg.characterNotSafeForWorkAction;
        }
    }

    const updatedLocMessages = [...locMessages];
    updatedLocMessages[index] = updatedMsg;

    return {
        ...interactionData,
        interactionHistories: {
            ...interactionData.interactionHistories,
            [locationId]: updatedLocMessages,
        },
        lastUpdatedTimestamp: Date.now(),
    };
}

export function resolveApplicationProgrammingInterfaceMessageInInteractionData(
    interactionData: InteractionData,
    messageId: string,
    resolvedText: string,
    sanitizedQuery?: string,
): { updatedData: InteractionData; updatedMessage: ApplicationProgrammingInterfaceMessage | null } {
    const target = getMessageById(interactionData, messageId);
    if (!target || target.message.messageType !== 'applicationProgrammingInterface') {
        return { updatedData: interactionData, updatedMessage: null };
    }

    const { message, locationId } = target;
    const locMessages = interactionData.interactionHistories[locationId];
    if (!locMessages) {
        return { updatedData: interactionData, updatedMessage: null };
    }

    const index = locMessages.findIndex((m: HistoryMessage) => m.id === message.id);
    if (index === -1) {
        return { updatedData: interactionData, updatedMessage: null };
    }

    const now = Date.now();
    const updatedMsg: ApplicationProgrammingInterfaceMessage = {
        ...(message as ApplicationProgrammingInterfaceMessage),
        text: resolvedText,
        ...(sanitizedQuery !== undefined ? { query: sanitizedQuery } : {}),
        lastUpdatedTimestamp: now,
    };

    const updatedLocMessages = [...locMessages];
    updatedLocMessages[index] = updatedMsg;

    return {
        updatedData: {
            ...interactionData,
            interactionHistories: {
                ...interactionData.interactionHistories,
                [locationId]: updatedLocMessages,
            },
            lastUpdatedTimestamp: now,
        },
        updatedMessage: updatedMsg,
    };
}