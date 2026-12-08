// src/frontend_src/utilities/messageLogic.ts

import { deleteRawMessage, saveRawInteractionData, loadAllRawInteractionDataShells } from '../storages/serverStorage';
import type {
    InteractionData, HistoryMessage, ChatMessage, Character, Profile, messageType,
    ActiveToolActions, BaseMessage, InteractionMessage, Inventory,
    NarrationMessage, PendingToolAction, ToolExecutionResult, ToolMessage, WhisperMessage, TextMessage
} from '../types';
import { v4 as uuidv4 } from 'uuid';
import { getGlobalMessageHistory } from './timelineLogic';
import { getEffectiveMaximumChatStamina, getEffectiveMaximumActionStamina, initializeClothingWearingStatuses } from './characterLogic';
import { getCharacterPhysicalKeyIds, getCharacterRemoteKeyIds } from './securityLogic';
import { isToolMessageText } from './interactionDataLogic';
import { defaultCharacterTools } from '../dictionaries/defaults';

async function getParentMessageIds(chatId: string): Promise<Set<string>> {
    const allChats = await loadAllRawInteractionDataShells();
    const points = new Set<string>();
    for (const c of allChats) {
        if (c?.parentInteractionDataId === chatId && c.parentMessageId) points.add(c.parentMessageId);
    }
    return points;
}

export function resolveInitialCurrentTools(
    character: Character,
    profile?: Profile
): Record<string, boolean> {
    const resolved: Record<string, boolean> = {
        ...defaultCharacterTools,
        ...(character.tools || {}),
    };

    if (profile?.tools) {
        for (const [toolName, override] of Object.entries(profile.tools)) {
            if (override === 1) {
                resolved[toolName] = true;
            } else if (override === -1) {
                resolved[toolName] = false;
            }
        }
    }

    return resolved;
}

export function findLatestMessage(
    interactionData: InteractionData,
    character: Character,
    messageTypes?: messageType[]
): { message: HistoryMessage; locationId: string } | undefined {
    let latestMessage: HistoryMessage | undefined = undefined;
    let latestLocationId: string | undefined = undefined;
    let maxTime = -1;

    for (const [locationId, messages] of Object.entries(interactionData.interactionHistories || {})) {
        for (let i = messages.length - 1; i >= 0; i--) {
            const msg = messages[i];
            if (msg.character.id === character.id) {
                if (messageTypes && messageTypes.length > 0 && !messageTypes.includes(msg.messageType)) continue;
                if (msg.firstCreatedTimestamp > maxTime) {
                    maxTime = msg.firstCreatedTimestamp;
                    latestMessage = msg;
                    latestLocationId = locationId;
                }
                break;
            }
        }
    }

    if (latestMessage && latestMessage.isPresent !== false && latestLocationId) {
        return { message: latestMessage, locationId: latestLocationId };
    }
    return undefined;
}

export async function clearPartialFlag(interactionData: InteractionData, messageId: string): Promise<InteractionData> {
    const updatedHistories = { ...interactionData.interactionHistories };
    let found = false;

    for (const [locId, messages] of Object.entries(updatedHistories)) {
        const index = messages.findIndex(m => m.id === messageId);
        if (index !== -1) {
            const msg = messages[index];
            if (msg.messageType === 'chat') {
                updatedHistories[locId] = [...messages];
                updatedHistories[locId][index] = { ...msg };
            }
            found = true;
            break;
        }
    }

    if (!found) return interactionData;

    const updatedChat = {
        ...interactionData,
        interactionHistories: updatedHistories,
        lastUpdatedTimestamp: Date.now(),
    };

    await saveRawInteractionData(updatedChat);
    return updatedChat;
}

export async function editChatMessage(
    interactionData: InteractionData,
    messageId: string,
    newText: string
): Promise<InteractionData> {
    const parentInteractionMessageIds = await getParentMessageIds(interactionData.id);
    if (parentInteractionMessageIds.has(messageId)) {
        throw new Error("Cannot edit: Other chat sessions branch from this message.");
    }

    const newHistories = { ...interactionData.interactionHistories };
    let found = false;

    for (const [locId, messages] of Object.entries(newHistories)) {
        const index = messages.findIndex((m: HistoryMessage) => m.id === messageId);
        if (index !== -1) {
            newHistories[locId] = [...messages];
            const targetMsg = newHistories[locId][index];
            if (targetMsg.messageType === 'chat' || targetMsg.messageType === 'whisper') {
                newHistories[locId][index] = {
                    ...targetMsg,
                    textContent: newText,
                    toolExecutionResults: [],
                    kvCacheTextContentPaths: {},
                    kvCacheTextContentSummaryPaths: {},
                    kvCacheInteractionTextContentSummaries: {},
                    lastUpdatedTimestamp: Date.now()
                } as TextMessage;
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
                        kvCacheTextContentPaths: {},
                        kvCacheTextContentSummaryPaths: {},
                        kvCacheInteractionTextContentSummaries: {}
                    } as TextMessage;
                }
                return m;
            });
        }
    }

    const updatedChat: InteractionData = {
        ...interactionData,
        interactionHistories: newHistories,
        lastUpdatedTimestamp: Date.now(),
    };

    await saveRawInteractionData(updatedChat);
    return updatedChat;
}

export async function deleteMessage(currentChat: InteractionData, messageId: string): Promise<InteractionData> {
    const parentInteractionMessageIds = await getParentMessageIds(currentChat.id);
    if (parentInteractionMessageIds.has(messageId)) {
        throw new Error("Cannot delete: Other chat sessions branch from this message.");
    }

    await deleteRawMessage(messageId);
    const updatedHistories = { ...currentChat.interactionHistories };
    let found = false;

    for (const [locId, messages] of Object.entries(updatedHistories)) {
        const index = messages.findIndex(m => m.id === messageId);
        if (index !== -1) {
            updatedHistories[locId] = messages.filter(m => m.id !== messageId);
            found = true;
            break;
        }
    }

    if (!found) return currentChat;

    const updatedChat: InteractionData = {
        ...currentChat,
        interactionHistories: updatedHistories,
        numberOfMessages: Object.values(updatedHistories).reduce((acc, curr) => acc + curr.length, 0),
        lastUpdatedTimestamp: Date.now(),
    };

    await saveRawInteractionData(updatedChat);
    return updatedChat;
}

export async function massDeleteMessages(interactionData: InteractionData, messageId: string): Promise<InteractionData> {
    const parentInteractionMessageIds = await getParentMessageIds(interactionData.id);
    const globalHistory = getGlobalMessageHistory(interactionData);
    const targetGlobalIndex = globalHistory.findIndex(m => m.id === messageId);

    if (targetGlobalIndex === -1) {
        throw new Error("Message not found.");
    }

    const messagesToDelete = globalHistory.slice(targetGlobalIndex);
    for (const msg of messagesToDelete) {
        if (parentInteractionMessageIds.has(msg.id)) {
            throw new Error("Cannot delete: Other chats branch from this message.");
        }
    }

    await Promise.all(messagesToDelete.map(m => deleteRawMessage(m.id)));

    const updatedHistories: Record<string, HistoryMessage[]> = {};
    for (const [locId, messages] of Object.entries(interactionData.interactionHistories || {})) {
        updatedHistories[locId] = messages.filter(m => {
            const globalIdx = globalHistory.findIndex(hm => hm.id === m.id);
            return globalIdx !== -1 && globalIdx < targetGlobalIndex;
        });
    }

    const totalMessages = Object.values(updatedHistories).reduce((acc, curr) => acc + curr.length, 0);

    return {
        ...interactionData,
        interactionHistories: updatedHistories,
        numberOfMessages: totalMessages,
        lastUpdatedTimestamp: Date.now(),
    };
}

export async function branchMessage(interactionData: InteractionData, messageId: string): Promise<InteractionData> {
    const target = getMessageById(interactionData, messageId);
    if (!target) throw new Error("Message not found");

    const locationId = target.locationId;
    const messages = interactionData.interactionHistories[locationId] || [];
    const branchIndex = messages.findIndex(m => m.id === messageId);
    if (branchIndex === -1) throw new Error("Message not found in this location");

    const branchTimestamp = target.message.firstCreatedTimestamp;

    const branchedHistories: Record<string, HistoryMessage[]> = {};
    for (const [locId, msgs] of Object.entries(interactionData.interactionHistories)) {
        if (locId === locationId) {
            branchedHistories[locId] = msgs.slice(0, branchIndex + 1);
        } else {
            branchedHistories[locId] = [...msgs];
        }
    }

    const branchedLocationHistory = (interactionData.locationHistory || [])
        .filter(lh => lh.firstCreatedTimestamp <= branchTimestamp)
        .map(lh => ({
            ...lh,
            ...(lh.physicallockIds ? { physicallockIds: [...lh.physicallockIds] } : {}),
            ...(lh.remotelockIds ? { remotelockIds: [...lh.remotelockIds] } : {}),
        }));

    const branchedTransportHistory = (interactionData.transportHistory || [])
        .filter(th => th.firstCreatedTimestamp <= branchTimestamp)
        .map(th => ({
            ...th,
            ...(th.physicallockIds ? { physicallockIds: [...th.physicallockIds] } : {}),
            ...(th.remotelockIds ? { remotelockIds: [...th.remotelockIds] } : {}),
            attachedTransportIds: [...(th.attachedTransportIds || [])],
        }));

    const totalMessages = Object.values(branchedHistories).reduce((acc, curr) => acc + curr.length, 0);

    const branchedChat: InteractionData = {
        ...interactionData,
        id: uuidv4(),
        name: `${interactionData.name} (Branch)`,
        transports: (interactionData.transports || []).map(t => ({ ...t })),
        events: (interactionData.events || []).map(ev => ({ ...ev })),
        locationHistory: branchedLocationHistory,
        transportHistory: branchedTransportHistory,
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

export async function cloneChatUpToMessage(interactionData: InteractionData, messageId: string): Promise<InteractionData> {
    const globalHistory = getGlobalMessageHistory(interactionData);
    const targetGlobalIndex = globalHistory.findIndex(m => m.id === messageId);
    if (targetGlobalIndex === -1) throw new Error("Message not found in global timeline.");

    const cutoffTimestamp = globalHistory[targetGlobalIndex].firstCreatedTimestamp;
    const now = Date.now();
    const clonedHistories: Record<string, HistoryMessage[]> = {};
    const idMapping: Record<string, string> = {};
    const keptMessagesByLocation: Record<string, HistoryMessage[]> = {};

    for (const [locId, messages] of Object.entries(interactionData.interactionHistories || {})) {
        const keptMsgs = messages.filter(m => {
            const globalIdx = globalHistory.findIndex(hm => hm.id === m.id);
            return globalIdx !== -1 && globalIdx <= targetGlobalIndex;
        });
        keptMessagesByLocation[locId] = keptMsgs;
        for (const msg of keptMsgs) idMapping[msg.id] = uuidv4();
    }

    for (const [locId, keptMsgs] of Object.entries(keptMessagesByLocation)) {
        clonedHistories[locId] = keptMsgs.map(msg => ({
            ...msg,
            id: idMapping[msg.id],
            character: { ...msg.character },
            ...(msg.physicalKeyIds ? { physicalKeyIds: [...msg.physicalKeyIds] } : {}),
            ...(msg.remoteKeyIds ? { remoteKeyIds: [...msg.remoteKeyIds] } : {}),
            characterClothingWearingStatuses: { ...(msg.characterClothingWearingStatuses || {}) },
            currentTools: {
                ...(msg.currentTools || resolveInitialCurrentTools(msg.character, interactionData.profile)),
            },
            firstCreatedTimestamp: now,
            lastUpdatedTimestamp: now,
            parentMessageId: msg.parentMessageId && idMapping[msg.parentMessageId] ? idMapping[msg.parentMessageId] : null,
        }));
    }

    const clonedLocationHistory = (interactionData.locationHistory || [])
        .filter(lh => lh.firstCreatedTimestamp <= cutoffTimestamp)
        .map(lh => ({
            ...lh,
            ...(lh.physicallockIds ? { physicallockIds: [...lh.physicallockIds] } : {}),
            ...(lh.remotelockIds ? { remotelockIds: [...lh.remotelockIds] } : {}),
            firstCreatedTimestamp: now,
            lastUpdatedTimestamp: now,
        }));

    const clonedTransportHistory = (interactionData.transportHistory || [])
        .filter(th => th.firstCreatedTimestamp <= cutoffTimestamp)
        .map(th => ({
            ...th,
            ...(th.physicallockIds ? { physicallockIds: [...th.physicallockIds] } : {}),
            ...(th.remotelockIds ? { remotelockIds: [...th.remotelockIds] } : {}),
            attachedTransportIds: [...(th.attachedTransportIds || [])],
            firstCreatedTimestamp: now,
            lastUpdatedTimestamp: now,
        }));

    const totalMessages = Object.values(clonedHistories).reduce((acc, curr) => acc + curr.length, 0);

    const clonedChat: InteractionData = {
        ...interactionData, // 👈 Captures worldIds and future properties
        id: uuidv4(),
        name: `${interactionData.name} (Clone)`,
        protagonistIds: [...(interactionData.protagonistIds || [])],
        participants: interactionData.participants.map(p => ({ ...p })),
        contexts: (interactionData.contexts || []).map(c => ({ ...c })),
        locations: (interactionData.locations || []).map(l => ({ ...l })),
        audioTracks: (interactionData.audioTracks || []).map(a => ({ ...a })),
        transports: (interactionData.transports || []).map(t => ({ ...t })),
        events: (interactionData.events || []).map(ev => ({ ...ev })),
        locationHistory: clonedLocationHistory,
        transportHistory: clonedTransportHistory,
        worldIds: [...(interactionData.worldIds || [])], // 👈 Fresh array reference
        interactionHistories: clonedHistories,
        numberOfMessages: totalMessages, // 👈 Truncated accurate count
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
        parentInteractionDataId: null,
        parentMessageId: null,
    };

    await saveRawInteractionData(clonedChat);
    return clonedChat;
}

export function getMessageById(interactionData: InteractionData, messageId: string): { message: HistoryMessage; locationId: string } | undefined {
    for (const [locationId, messages] of Object.entries(interactionData.interactionHistories || {})) {
        const msg = messages.find(m => m.id === messageId);
        if (msg) return { message: msg, locationId };
    }
    return undefined;
}

export interface CreateMessageOptions {
    messageType?: messageType;
    textContent?: string;
    files?: string[];
    frontCameraImage?: string;
    targetCharacterIds?: string[];
    toolExecutionResults?: ToolExecutionResult[];
    knownCharacterNames?: Record<string, Record<string, boolean>>;
    clothingWearingStatuses?: Record<string, boolean>;
    physicalKeyIds?: string[];
    remoteKeyIds?: string[];
    currentTools?: Record<string, boolean>;
    pendingToolActions?: PendingToolAction[];
    activeToolActions?: ActiveToolActions;
    inventory?: Inventory;
    characterExpression?: string;
    isPresent?: boolean;
    isConverged?: boolean;
    timelineId?: number;
    remainingChatStamina?: number;
    remainingActionStamina?: number;
    parentMessageId?: string | null;
    timestamp?: number;
    interactionData?: InteractionData;
    previousMessage?: HistoryMessage | null;
    doNotRespond?: boolean;
}

function inferMessageType(options?: CreateMessageOptions): messageType {
    if (options?.messageType) return options.messageType;
    if (options?.targetCharacterIds && options.targetCharacterIds.length > 0) return 'whisper';
    if (options?.textContent === undefined) return 'interaction';
    if (isToolMessageText(options.textContent)) return 'tool';
    return 'chat';
}

export function createMessage(character: Character, options?: CreateMessageOptions): HistoryMessage {
    const interactionData = options?.interactionData;
    const prev = options?.previousMessage !== undefined
        ? options.previousMessage
        : (interactionData ? findLatestMessage(interactionData, character)?.message : undefined);

    const effectiveMaxChatStamina = getEffectiveMaximumChatStamina(character, interactionData?.profile);
    const effectiveMaxActionStamina = getEffectiveMaximumActionStamina(character, interactionData?.profile);
    const remainingChatStamina = options?.remainingChatStamina ?? prev?.remainingChatStamina ?? effectiveMaxChatStamina;
    const remainingActionStamina = options?.remainingActionStamina ?? prev?.remainingActionStamina ?? effectiveMaxActionStamina;

    const globalMessages = interactionData ? getGlobalMessageHistory(interactionData) : [];
    const defaultParentId = globalMessages.length > 0 ? globalMessages[globalMessages.length - 1].id : null;
    const parentMessageId = options?.parentMessageId !== undefined ? options.parentMessageId : defaultParentId;
    const now = options?.timestamp ?? Date.now();

    const knownCharacterNames = options?.knownCharacterNames ??
        (prev?.knownCharacterNames
            ? Object.fromEntries(
                Object.entries(prev.knownCharacterNames).map(([charId, map]) => [charId, { ...map }])
              )
            : (character.knownCharacterNames
                ? Object.fromEntries(
                    Object.entries(character.knownCharacterNames).map(([charId, names]) => [
                        charId,
                        Object.fromEntries(names.map(n => [n, true] as const))
                    ])
                  )
                : {}));

    const prevClothing = prev?.characterClothingWearingStatuses;
    const clothingWearingStatuses = options?.clothingWearingStatuses
        ? { ...options.clothingWearingStatuses }
        : (prevClothing ? { ...prevClothing } : initializeClothingWearingStatuses(character));

    const physicalKeyIds = options?.physicalKeyIds !== undefined
        ? [...options.physicalKeyIds]
        : (prev?.physicalKeyIds !== undefined
            ? [...prev.physicalKeyIds]
            : (interactionData ? getCharacterPhysicalKeyIds(interactionData, character) : undefined));

    const remoteKeyIds = options?.remoteKeyIds !== undefined
        ? [...options.remoteKeyIds]
        : (prev?.remoteKeyIds !== undefined
            ? [...prev.remoteKeyIds]
            : (interactionData ? getCharacterRemoteKeyIds(interactionData, character) : undefined));

    const currentTools = options?.currentTools
        ? { ...options.currentTools }
        : (prev?.currentTools
            ? { ...prev.currentTools }
            : resolveInitialCurrentTools(character, interactionData?.profile));

    const inventory = options?.inventory ?? (prev?.inventory ? { ...prev.inventory } : undefined);
    const activeToolActions = options?.activeToolActions ?? (prev?.activeToolActions ? { ...prev.activeToolActions } : undefined);
    const timelineId = options?.timelineId ?? prev?.timelineId;

    const resolvedType = inferMessageType(options);
    const textContent = options?.textContent ?? '';

    const baseMessage: BaseMessage = {
        id: uuidv4(),
        character: { ...character },
        isPresent: options?.isPresent ?? true,
        isConverged: options?.isConverged,
        timelineId,
        characterExpression: options?.characterExpression ?? prev?.characterExpression,
        remainingChatStamina,
        remainingActionStamina,
        knownCharacterNames,
        ...(physicalKeyIds !== undefined ? { physicalKeyIds } : {}),
        ...(remoteKeyIds !== undefined ? { remoteKeyIds } : {}),
        characterClothingWearingStatuses: clothingWearingStatuses,
        currentTools,
        inventory,
        activeToolActions,
        pendingToolActions: options?.pendingToolActions,
        parentMessageId,
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
    };

    switch (resolvedType) {
        case 'interaction':
            return { ...baseMessage, messageType: 'interaction' } as InteractionMessage;
        case 'whisper':
            return {
                ...baseMessage,
                messageType: 'whisper',
                textContent,
                targetCharacterIds: options?.targetCharacterIds ?? [],
                files: options?.files ?? [],
                frontCameraImage: options?.frontCameraImage,
                toolExecutionResults: options?.toolExecutionResults,
                doNotRespond: options?.doNotRespond,
                modelTextContentSummaries: {},
                modelInteractionTextContentSummaries: {},
                kvCacheTextContentPaths: {},
                kvCacheTextContentSummaryPaths: {},
                kvCacheInteractionTextContentSummaries: {},
            } as WhisperMessage;
        case 'tool':
            return {
                ...baseMessage,
                messageType: 'tool',
                textContent,
                files: options?.files ?? [],
                frontCameraImage: options?.frontCameraImage,
                toolExecutionResults: options?.toolExecutionResults,
            } as ToolMessage;
        case 'narration':
            return { ...baseMessage, messageType: 'narration', textContent } as NarrationMessage;
        default:
            return {
                ...baseMessage,
                messageType: 'chat',
                textContent,
                files: options?.files ?? [],
                frontCameraImage: options?.frontCameraImage,
                toolExecutionResults: options?.toolExecutionResults,
                doNotRespond: options?.doNotRespond,
                modelTextContentSummaries: {},
                modelInteractionTextContentSummaries: {},
                kvCacheTextContentPaths: {},
                kvCacheTextContentSummaryPaths: {},
                kvCacheInteractionTextContentSummaries: {},
            } as ChatMessage;
    }
}