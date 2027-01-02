// src/frontend_src/utilities/interactionDataLogic.ts

import { v4 as uuidv4 } from 'uuid';
import type {
    ApplicationProgrammingInterfaceMessage,
    Character,
    InteractionData,
    HistoryMessage,
    TextMessage,
} from '../types';
import {
    getGlobalMessageHistory,
    getLocalMessageHistory,
    getCharacterTimelineKey,
    normalizeTimelineId,
    registerParentInteractionData,
    getMessageByIdFromInteractionData,
    findLatestMessageFromInteractionData,
} from './timelineLogic';
import { timelineIdSeparator } from '../dictionaries/stringList';
import {
    deleteRawMessage,
    loadAllRawInteractionDataShells,
    saveRawInteractionData,
} from '../storages/serverStorage';
import { sliceFileHistoriesUpToTimestamp } from './fileHistoryLogic';
import { sliceLocationHistoriesUpToTimestamp } from './locationLogic';
import { sliceTransportHistoriesUpToTimestamp } from './transportLogic';

export type MessageNsfwAnalyzer = (
    text: string,
    getRecentContextText: () => string | undefined,
) => Promise<string | null | undefined>;

let registeredNsfwAnalyzer: MessageNsfwAnalyzer | null = null;

export function registerMessageNsfwAnalyzer(analyzer: MessageNsfwAnalyzer | null): void {
    registeredNsfwAnalyzer = analyzer;
}

// ─── Core Functions ────────────────────────────────────────────────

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

    const resolveKnownNameForInstance = (
        p: Character,
        instanceTimelineId?: number,
    ): string | null => {
        const candidates = [p.name, ...(p.aliases ?? [])].filter(Boolean);
        const instanceKey = getCharacterTimelineKey(p.id, instanceTimelineId);

        for (let mi = localHistory.length - 1; mi >= 0; mi--) {
            const msg = localHistory[mi];
            const knownMap =
                msg.knownCharacterNames?.[instanceKey] ?? msg.knownCharacterNames?.[p.id];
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
        const tagRegex = new RegExp(
            `\\b(Character ${baseNum}(?:${escapedSep}(\\d+))?)\\b(?!\\s*\\()`,
            'g',
        );

        result = result.replace(
            tagRegex,
            (fullMatch, tagText: string, timelineDigits?: string) => {
                const parsedTimeline =
                    timelineDigits !== undefined
                        ? normalizeTimelineId(Number.parseInt(timelineDigits, 10))
                        : undefined;
                const knownName = resolveKnownNameForInstance(p, parsedTimeline);
                return knownName ? `${tagText} (${knownName})` : fullMatch;
            },
        );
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

    const totalMessages = Object.values(newHistories).reduce(
        (acc, curr) => acc + curr.length,
        0,
    );

    return {
        ...interactionData,
        interactionHistories: newHistories,
        numberOfMessages: totalMessages,
        lastUpdatedTimestamp: Date.now(),
    };
}

async function getParentMessageIds(interactionDataId: string): Promise<Set<string>> {
    const allChats = await loadAllRawInteractionDataShells();
    const points = new Set<string>();
    for (const c of allChats) {
        if (c?.parentInteractionDataId === interactionDataId && c.parentMessageId) {
            points.add(c.parentMessageId);
        }
    }
    return points;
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

    const allMessages = getGlobalMessageHistory({
        ...interactionData,
        interactionHistories: newHistories,
    });
    const msgIndex = allMessages.findIndex((m: HistoryMessage) => m.id === messageId);

    if (msgIndex !== -1) {
        for (const [locId, messages] of Object.entries(newHistories)) {
            newHistories[locId] = messages.map((m: HistoryMessage) => {
                const globalIdx = allMessages.findIndex((am: HistoryMessage) => am.id === m.id);
                if (
                    globalIdx > msgIndex &&
                    (m.messageType === 'chat' || m.messageType === 'whisper')
                ) {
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

export async function editChatMessageInInteractionData(
    interactionData: InteractionData,
    messageId: string,
    newText: string,
): Promise<InteractionData> {
    const parentInteractionMessageIds = await getParentMessageIds(interactionData.id);
    if (parentInteractionMessageIds.has(messageId)) {
        throw new Error('Cannot edit: Other chat sessions branch from this message.');
    }

    let updatedNotSafeForWorkAction: string | null | undefined = undefined;
    if (registeredNsfwAnalyzer) {
        updatedNotSafeForWorkAction = await registeredNsfwAnalyzer(newText, () => {
            const target = getMessageByIdFromInteractionData(interactionData, messageId);
            if (!target) return undefined;

            const locMessages = interactionData.interactionHistories[target.locationId] || [];
            const idx = locMessages.findIndex((m) => m.id === messageId);
            if (idx <= 0) return undefined;

            const prevTextMsgs = locMessages
                .slice(0, idx)
                .filter(
                    (m): m is TextMessage =>
                        m.messageType === 'chat' || m.messageType === 'whisper',
                )
                .slice(-2);

            return prevTextMsgs.length > 0
                ? prevTextMsgs.map((m) => m.text).join('\n')
                : undefined;
        });
    }

    const updatedChat = editInteractionMessageInInteractionData(
        interactionData,
        messageId,
        newText,
        true,
        updatedNotSafeForWorkAction,
    );

    if (updatedChat === interactionData) return interactionData;

    await saveRawInteractionData(updatedChat);
    return updatedChat;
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
        ? getMessageByIdFromInteractionData(interactionData, targetMessageId)
        : findLatestMessageFromInteractionData(
              interactionData,
              character,
              undefined,
              timelineId,
          );

    if (!target) return interactionData;

    const { message, locationId } = target;
    if (message.messageType !== 'chat' && message.messageType !== 'whisper') {
        return interactionData;
    }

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

export async function massDeleteMessagesInInteractionData(
    interactionData: InteractionData,
    messageId: string,
): Promise<InteractionData> {
    const parentInteractionMessageIds = await getParentMessageIds(interactionData.id);
    const globalHistory = getGlobalMessageHistory(interactionData);
    const targetGlobalIndex = globalHistory.findIndex((m) => m.id === messageId);

    if (targetGlobalIndex === -1) {
        throw new Error('Message not found.');
    }

    const messagesToDelete = globalHistory.slice(targetGlobalIndex);
    for (const msg of messagesToDelete) {
        if (parentInteractionMessageIds.has(msg.id)) {
            throw new Error('Cannot delete: Other chats branch from this message.');
        }
    }

    await Promise.all(messagesToDelete.map((m) => deleteRawMessage(m.id)));

    const cutoffTimestamp = globalHistory[targetGlobalIndex].firstCreatedTimestamp;

    const updatedHistories: Record<string, HistoryMessage[]> = {};
    for (const [locId, messages] of Object.entries(
        interactionData.interactionHistories || {},
    )) {
        updatedHistories[locId] = messages.filter((m) => {
            const globalIdx = globalHistory.findIndex((hm) => hm.id === m.id);
            return globalIdx !== -1 && globalIdx < targetGlobalIndex;
        });
    }

    const updatedLocationHistories = sliceLocationHistoriesUpToTimestamp(
        interactionData.locationHistories,
        cutoffTimestamp,
        { inclusive: false },
    );
    const updatedTransportHistories = sliceTransportHistoriesUpToTimestamp(
        interactionData.transportHistories,
        cutoffTimestamp,
        { inclusive: false },
    );
    const updatedFileHistories = sliceFileHistoriesUpToTimestamp(
        interactionData.fileHistories,
        cutoffTimestamp,
        { inclusive: false },
    );

    const totalMessages = Object.values(updatedHistories).reduce(
        (acc, curr) => acc + curr.length,
        0,
    );

    return {
        ...interactionData,
        interactionHistories: updatedHistories,
        locationHistories: updatedLocationHistories,
        transportHistories: updatedTransportHistories,
        fileHistories: updatedFileHistories,
        numberOfMessages: totalMessages,
        lastUpdatedTimestamp: Date.now(),
    };
}

export async function deleteMessageInInteractionData(
    currentChat: InteractionData,
    messageId: string,
): Promise<InteractionData> {
    const parentInteractionMessageIds = await getParentMessageIds(currentChat.id);
    if (parentInteractionMessageIds.has(messageId)) {
        throw new Error('Cannot delete: Other chat sessions branch from this message.');
    }

    await deleteRawMessage(messageId);
    const updatedHistories = { ...currentChat.interactionHistories };
    let found = false;

    for (const [locId, messages] of Object.entries(updatedHistories)) {
        const index = messages.findIndex((m) => m.id === messageId);
        if (index !== -1) {
            updatedHistories[locId] = messages.filter((m) => m.id !== messageId);
            found = true;
            break;
        }
    }

    if (!found) return currentChat;

    const updatedChat: InteractionData = {
        ...currentChat,
        interactionHistories: updatedHistories,
        numberOfMessages: Object.values(updatedHistories).reduce(
            (acc, curr) => acc + curr.length,
            0,
        ),
        lastUpdatedTimestamp: Date.now(),
    };

    await saveRawInteractionData(updatedChat);
    return updatedChat;
}

export async function branchMessageFromInteractionData(
    interactionData: InteractionData,
    messageId: string,
    options?: { rewindAllLocations?: boolean },
): Promise<InteractionData> {
    const target = getMessageByIdFromInteractionData(interactionData, messageId);
    if (!target) throw new Error('Message not found');

    registerParentInteractionData(interactionData);

    const locationId = target.locationId;
    const messages = interactionData.interactionHistories[locationId] || [];
    const branchIndex = messages.findIndex((m) => m.id === messageId);
    if (branchIndex === -1) throw new Error('Message not found in this location');

    const branchTimestamp = target.message.firstCreatedTimestamp;

    const branchedHistories: Record<string, HistoryMessage[]> = {};
    for (const [locId, msgs] of Object.entries(interactionData.interactionHistories)) {
        if (locId === locationId) {
            branchedHistories[locId] = msgs.slice(0, branchIndex + 1);
        } else if (options?.rewindAllLocations) {
            // Going back to a moment rewinds the whole world, not only the room arrived in.
            branchedHistories[locId] = msgs.filter(m => m.firstCreatedTimestamp <= branchTimestamp);
        } else {
            branchedHistories[locId] = [...msgs];
        }
    }

    const branchedLocationHistories = sliceLocationHistoriesUpToTimestamp(
        interactionData.locationHistories,
        branchTimestamp,
        { inclusive: true },
    );

    const branchedTransportHistories = sliceTransportHistoriesUpToTimestamp(
        interactionData.transportHistories,
        branchTimestamp,
        { inclusive: true },
    );

    const branchedFileHistories = sliceFileHistoriesUpToTimestamp(
        interactionData.fileHistories,
        branchTimestamp,
        { inclusive: true },
    );

    const totalMessages = Object.values(branchedHistories).reduce(
        (acc, curr) => acc + curr.length,
        0,
    );

    const branchedChat: InteractionData = {
        ...interactionData,
        id: uuidv4(),
        name: `${interactionData.name} (Branch)`,
        transports: (interactionData.transports || []).map((t) => ({ ...t })),
        events: (interactionData.events || []).map((ev) => ({ ...ev })),
        locationHistories: branchedLocationHistories,
        transportHistories: branchedTransportHistories,
        fileHistories: branchedFileHistories,
        interactionHistories: branchedHistories,
        numberOfMessages: totalMessages,
        parentInteractionDataId: interactionData.id,
        parentMessageId: messageId,
        firstCreatedTimestamp: Date.now(),
        lastUpdatedTimestamp: Date.now(),
    };

    await saveRawInteractionData(branchedChat);
    return branchedChat;
}

export function resolveApplicationProgrammingInterfaceMessageInInteractionData(
    interactionData: InteractionData,
    messageId: string,
    resolvedText: string,
    sanitizedQuery?: string,
): { updatedData: InteractionData; updatedMessage: ApplicationProgrammingInterfaceMessage | null } {
    const target = getMessageByIdFromInteractionData(interactionData, messageId);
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