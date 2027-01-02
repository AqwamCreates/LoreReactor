// src/frontend_src/utilities/messageLogic.ts

import {
    saveRawInteractionData,
} from '../storages/serverStorage';
import type {
    InteractionData,
    HistoryMessage,
    ChatMessage,
    Character,
    Profile,
    messageType,
    ActiveToolActions,
    BaseMessage,
    InteractionMessage,
    Inventory,
    NarrationMessage,
    PendingToolAction,
    ToolExecutionResult,
    ToolMessage,
    WhisperMessage,
    ApplicationProgrammingInterfaceMessage,
    ApplicationProgrammingInterfaceOrganization,
    ApplicationProgrammingInterface,
    characterSuppressionType,
    wakeReason,
} from '../types';
import { v4 as uuidv4 } from 'uuid';
import {
    getGlobalMessageHistory,
    normalizeTimelineId,
    findLatestMessageFromInteractionData,
} from './timelineLogic';
import {
    getEffectiveCharacterStatistics,
    initializeClothingWearingStatuses,
} from './characterLogic';
import { getCharacterPhysicalKeyIds, getCharacterRemoteKeyIds } from './securityLogic';
import { sliceLocationHistoriesUpToTimestamp } from './locationLogic';
import { sliceTransportHistoriesUpToTimestamp } from './transportLogic';
import { sliceFileHistoriesUpToTimestamp } from './fileHistoryLogic';
import { defaultCharacterTools } from '../dictionaries/defaults';
import { toolCallStartString, toolCallEndString } from '../dictionaries/stringList';

function cloneMindControlPrompts(
    source?: Record<string, string[]>,
): Record<string, string[]> | undefined {
    if (!source) return undefined;
    const out: Record<string, string[]> = {};
    for (const [controllerId, prompts] of Object.entries(source)) {
        if (Array.isArray(prompts) && prompts.length > 0) {
            out[controllerId] = [...prompts];
        }
    }
    return Object.keys(out).length > 0 ? out : undefined;
}

function cloneCharacterSuppressions(
    source?:
        | Partial<Record<characterSuppressionType, number>>
        | Record<string, number | undefined>,
): Partial<Record<characterSuppressionType, number>> | undefined {
    if (!source) return undefined;
    const out: Partial<Record<characterSuppressionType, number>> = {};
    for (const [type, value] of Object.entries(source)) {
        if (typeof value === 'number' && value > 0) {
            out[type as characterSuppressionType] = value;
        }
    }
    return Object.keys(out).length > 0 ? out : undefined;
}

export function resolveInitialCurrentTools(
    character: Character,
    profile?: Profile,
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

export async function clearPartialFlag(
    interactionData: InteractionData,
    messageId: string,
): Promise<InteractionData> {
    const updatedHistories = { ...interactionData.interactionHistories };
    let found = false;

    for (const [locId, messages] of Object.entries(updatedHistories)) {
        const index = messages.findIndex((m) => m.id === messageId);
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

export async function cloneChatUpToMessage(
    interactionData: InteractionData,
    messageId: string,
): Promise<InteractionData> {
    const globalHistory = getGlobalMessageHistory(interactionData);
    const targetGlobalIndex = globalHistory.findIndex((m) => m.id === messageId);
    if (targetGlobalIndex === -1) throw new Error('Message not found in global timeline.');

    const cutoffTimestamp = globalHistory[targetGlobalIndex].firstCreatedTimestamp;
    const now = Date.now();
    const clonedHistories: Record<string, HistoryMessage[]> = {};
    const idMapping: Record<string, string> = {};
    const keptMessagesByLocation: Record<string, HistoryMessage[]> = {};

    for (const [locId, messages] of Object.entries(
        interactionData.interactionHistories || {},
    )) {
        const keptMsgs = messages.filter((m) => {
            const globalIdx = globalHistory.findIndex((hm) => hm.id === m.id);
            return globalIdx !== -1 && globalIdx <= targetGlobalIndex;
        });
        keptMessagesByLocation[locId] = keptMsgs;
        for (const msg of keptMsgs) idMapping[msg.id] = uuidv4();
    }

    for (const [locId, keptMsgs] of Object.entries(keptMessagesByLocation)) {
        clonedHistories[locId] = keptMsgs.map((msg) => {
            const clonedMindControl = cloneMindControlPrompts(msg.mindControlPrompts);
            const clonedSuppressions = cloneCharacterSuppressions(msg.characterSuppressions);
            const clonedMsg: HistoryMessage = {
                ...msg,
                id: idMapping[msg.id],
                character: {
                    ...msg.character,
                    ...(cloneMindControlPrompts(msg.character.mindControlPrompts)
                        ? {
                              mindControlPrompts: cloneMindControlPrompts(
                                  msg.character.mindControlPrompts,
                              ),
                          }
                        : {}),
                    ...(cloneCharacterSuppressions(msg.character.characterSuppressions)
                        ? {
                              characterSuppressions: cloneCharacterSuppressions(
                                  msg.character.characterSuppressions,
                              ),
                          }
                        : {}),
                },
                ...(msg.characterAppearance
                    ? { characterAppearance: { ...msg.characterAppearance } }
                    : {}),
                ...(clonedMindControl ? { mindControlPrompts: clonedMindControl } : {}),
                ...(clonedSuppressions ? { characterSuppressions: clonedSuppressions } : {}),
                ...(msg.unconsciousDuration !== undefined
                    ? { unconsciousDuration: msg.unconsciousDuration }
                    : {}),
                ...(msg.physicalKeyIds ? { physicalKeyIds: [...msg.physicalKeyIds] } : {}),
                ...(msg.remoteKeyIds ? { remoteKeyIds: [...msg.remoteKeyIds] } : {}),
                characterClothingWearingStatuses: {
                    ...(msg.characterClothingWearingStatuses || {}),
                },
                currentTools: {
                    ...(msg.currentTools ||
                        resolveInitialCurrentTools(msg.character, interactionData.profile)),
                },
                firstCreatedTimestamp: now,
                lastUpdatedTimestamp: now,
                parentMessageId:
                    msg.parentMessageId && idMapping[msg.parentMessageId]
                        ? idMapping[msg.parentMessageId]
                        : null,
            };
            if (!clonedMindControl) delete clonedMsg.mindControlPrompts;
            if (!clonedSuppressions) delete clonedMsg.characterSuppressions;
            return clonedMsg;
        });
    }

    const rawSlicedLocationHistories = sliceLocationHistoriesUpToTimestamp(
        interactionData.locationHistories,
        cutoffTimestamp,
        { inclusive: true },
    );
    const clonedLocationHistories: InteractionData['locationHistories'] = {};
    for (const [locId, msgs] of Object.entries(rawSlicedLocationHistories)) {
        clonedLocationHistories[locId] = msgs.map((lh) => ({
            ...lh,
            ...(lh.physicallockIds ? { physicallockIds: [...lh.physicallockIds] } : {}),
            ...(lh.remotelockIds ? { remotelockIds: [...lh.remotelockIds] } : {}),
            firstCreatedTimestamp: now,
            lastUpdatedTimestamp: now,
        }));
    }

    const rawSlicedTransportHistories = sliceTransportHistoriesUpToTimestamp(
        interactionData.transportHistories,
        cutoffTimestamp,
        { inclusive: true },
    );
    const clonedTransportHistories: InteractionData['transportHistories'] = {};
    for (const [transId, msgs] of Object.entries(rawSlicedTransportHistories)) {
        clonedTransportHistories[transId] = msgs.map((th) => ({
            ...th,
            ...(th.physicallockIds ? { physicallockIds: [...th.physicallockIds] } : {}),
            ...(th.remotelockIds ? { remotelockIds: [...th.remotelockIds] } : {}),
            attachedTransportIds: [...(th.attachedTransportIds || [])],
            firstCreatedTimestamp: now,
            lastUpdatedTimestamp: now,
        }));
    }

    const clonedFileHistories = sliceFileHistoriesUpToTimestamp(
        interactionData.fileHistories,
        cutoffTimestamp,
        { inclusive: true, timestampOverride: now },
    );

    const clonedScenes: InteractionData['scenes'] = {};
    for (const [endMessageId, scene] of Object.entries(interactionData.scenes || {})) {
        const newEndId = idMapping[endMessageId];
        const newStartId = idMapping[scene.startMessageId];
        if (newEndId && newStartId) {
            clonedScenes[newEndId] = { ...scene, startMessageId: newStartId };
        }
    }

    const totalMessages = Object.values(clonedHistories).reduce(
        (acc, curr) => acc + curr.length,
        0,
    );

    const clonedChat: InteractionData = {
        ...interactionData,
        id: uuidv4(),
        name: `${interactionData.name} (Clone)`,
        protagonistIds: [...(interactionData.protagonistIds || [])],
        participants: interactionData.participants.map((p) => ({
            ...p,
            ...(cloneMindControlPrompts(p.mindControlPrompts)
                ? { mindControlPrompts: cloneMindControlPrompts(p.mindControlPrompts) }
                : {}),
            ...(cloneCharacterSuppressions(p.characterSuppressions)
                ? { characterSuppressions: cloneCharacterSuppressions(p.characterSuppressions) }
                : {}),
        })),
        contexts: (interactionData.contexts || []).map((c) => ({ ...c })),
        locations: (interactionData.locations || []).map((l) => ({ ...l })),
        audioTracks: (interactionData.audioTracks || []).map((a) => ({ ...a })),
        transports: (interactionData.transports || []).map((t) => ({ ...t })),
        events: (interactionData.events || []).map((ev) => ({ ...ev })),
        locationHistories: clonedLocationHistories,
        transportHistories: clonedTransportHistories,
        fileHistories: clonedFileHistories,
        worldIds: [...(interactionData.worldIds || [])],
        interactionHistories: clonedHistories,
        scenes: clonedScenes,
        numberOfMessages: totalMessages,
        firstCreatedTimestamp: now,
        lastUpdatedTimestamp: now,
        parentInteractionDataId: null,
        parentMessageId: null,
    };

    await saveRawInteractionData(clonedChat);
    return clonedChat;
}

export interface CreateMessageOptions {
    messageType?: messageType;
    text?: string;
    query?: string;
    applicationProgrammingInterfaceOrganization?: ApplicationProgrammingInterfaceOrganization;
    applicationProgrammingInterface?: ApplicationProgrammingInterface;
    frontCameraImage?: string;
    targetCharacterIds?: string[];
    toolExecutionResults?: ToolExecutionResult[];
    knownCharacterNames?: Record<string, Record<string, boolean>>;
    characterAppearance?: Character;
    mindControlPrompts?: Record<string, string[]>;
    characterSuppressions?:
        | Partial<Record<characterSuppressionType, number>>
        | Record<string, number | undefined>;
    unconsciousDuration?: number;
    wakeReason?: wakeReason;
    clothingWearingStatuses?: Record<string, boolean>;
    physicalKeyIds?: string[];
    remoteKeyIds?: string[];
    currentTools?: Record<string, boolean>;
    pendingToolActions?: PendingToolAction[];
    activeToolActions?: ActiveToolActions;
    inventory?: Inventory;
    characterExpression?: string;
    characterNotSafeForWorkAction?: string;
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
    if (
        options?.applicationProgrammingInterfaceOrganization &&
        options?.applicationProgrammingInterface
    ) {
        return 'applicationProgrammingInterface';
    }
    if (options?.targetCharacterIds && options?.targetCharacterIds.length > 0) return 'whisper';
    if (options?.text === undefined) return 'interaction';
    if (isToolMessageText(options.text)) return 'tool';
    return 'chat';
}

export function createMessage(
    character: Character,
    options?: CreateMessageOptions,
): HistoryMessage {
    const interactionData = options?.interactionData;
    // `timelineId: undefined` means the original self; no `timelineId` at all means the newest.
    const timelineArg: [timelineId?: number] = options && 'timelineId' in options ? [options.timelineId] : [];
    const prev =
        options?.previousMessage !== undefined
            ? options.previousMessage
            : interactionData
              ? findLatestMessageFromInteractionData(
                    interactionData,
                    character,
                    undefined,
                    ...timelineArg,
                )?.message
              : undefined;

    const rawTimelineId = timelineArg.length > 0 ? timelineArg[0] : prev?.timelineId;
    const timelineId = normalizeTimelineId(rawTimelineId);

    const effectiveStats = getEffectiveCharacterStatistics(
        character,
        interactionData?.profile,
    );
    const effectiveMaxChatStamina = effectiveStats.maximumChatStamina;
    const effectiveMaxActionStamina = effectiveStats.maximumActionStamina;
    const remainingChatStamina =
        options?.remainingChatStamina ?? prev?.remainingChatStamina ?? effectiveMaxChatStamina;
    const remainingActionStamina =
        options?.remainingActionStamina ??
        prev?.remainingActionStamina ??
        effectiveMaxActionStamina;

    const globalMessages = interactionData ? getGlobalMessageHistory(interactionData) : [];
    const defaultParentId =
        globalMessages.length > 0 ? globalMessages[globalMessages.length - 1].id : null;
    const parentMessageId =
        options?.parentMessageId !== undefined ? options.parentMessageId : defaultParentId;
    const now = options?.timestamp ?? Date.now();

    const knownCharacterNames =
        options?.knownCharacterNames ??
        (prev?.knownCharacterNames
            ? Object.fromEntries(
                  Object.entries(prev.knownCharacterNames).map(([charId, map]) => [
                      charId,
                      { ...map },
                  ]),
              )
            : character.knownCharacterNames
              ? Object.fromEntries(
                    Object.entries(character.knownCharacterNames).map(([charId, names]) => [
                        charId,
                        Object.fromEntries(names.map((n) => [n, true] as const)),
                    ]),
                )
              : {});

    const characterAppearance =
        options !== undefined && 'characterAppearance' in options
            ? options.characterAppearance
            : prev?.characterAppearance;

    const mindControlPrompts =
        options !== undefined && 'mindControlPrompts' in options
            ? cloneMindControlPrompts(options.mindControlPrompts)
            : prev != null
              ? cloneMindControlPrompts(prev.mindControlPrompts)
              : cloneMindControlPrompts(character.mindControlPrompts);

    const characterSuppressions =
        options !== undefined && 'characterSuppressions' in options
            ? cloneCharacterSuppressions(options.characterSuppressions)
            : prev != null
              ? cloneCharacterSuppressions(prev.characterSuppressions)
              : cloneCharacterSuppressions(character.characterSuppressions);

    const unconsciousDuration =
        options !== undefined && 'unconsciousDuration' in options
            ? options.unconsciousDuration
            : prev?.unconsciousDuration !== undefined && prev.unconsciousDuration > 0
              ? prev.unconsciousDuration
              : undefined;

    const prevClothing = prev?.characterClothingWearingStatuses;
    const clothingWearingStatuses = options?.clothingWearingStatuses
        ? { ...options.clothingWearingStatuses }
        : prevClothing
          ? { ...prevClothing }
          : initializeClothingWearingStatuses(character);

    const physicalKeyIds =
        options?.physicalKeyIds !== undefined
            ? [...options.physicalKeyIds]
            : prev?.physicalKeyIds !== undefined
              ? [...prev.physicalKeyIds]
              : interactionData
                ? getCharacterPhysicalKeyIds(interactionData, character, timelineId)
                : undefined;

    const remoteKeyIds =
        options?.remoteKeyIds !== undefined
            ? [...options.remoteKeyIds]
            : prev?.remoteKeyIds !== undefined
              ? [...prev.remoteKeyIds]
              : interactionData
                ? getCharacterRemoteKeyIds(interactionData, character, timelineId)
                : undefined;

    const currentTools = options?.currentTools
        ? { ...options.currentTools }
        : prev?.currentTools
          ? { ...prev.currentTools }
          : resolveInitialCurrentTools(character, interactionData?.profile);

    const inventory =
        options?.inventory ?? (prev?.inventory ? { ...prev.inventory } : undefined);
    const activeToolActions =
        options?.activeToolActions ??
        (prev?.activeToolActions ? { ...prev.activeToolActions } : undefined);

    const resolvedType = inferMessageType(options);
    const text = options?.text ?? '';

    const baseMessage: BaseMessage = {
        id: uuidv4(),
        character: { ...character },
        isPresent: options?.isPresent ?? true,
        isConverged: options?.isConverged,
        ...(timelineId !== undefined ? { timelineId } : {}),
        ...(characterAppearance ? { characterAppearance } : {}),
        ...(mindControlPrompts ? { mindControlPrompts } : {}),
        ...(characterSuppressions ? { characterSuppressions } : {}),
        ...(unconsciousDuration !== undefined ? { unconsciousDuration } : {}),
        ...(options?.wakeReason !== undefined ? { wakeReason: options.wakeReason } : {}),
        characterExpression: options?.characterExpression ?? prev?.characterExpression,
        ...(options?.characterNotSafeForWorkAction
            ? { characterNotSafeForWorkAction: options.characterNotSafeForWorkAction }
            : {}),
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
                text,
                targetCharacterIds: options?.targetCharacterIds ?? [],
                frontCameraImage: options?.frontCameraImage,
                toolExecutionResults: options?.toolExecutionResults,
                doNotRespond: options?.doNotRespond,
                modelTextSummaries: {},
                modelInteractionTextSummaries: {},
                kvCacheTextPaths: {},
                kvCacheTextSummaryPaths: {},
                kvCacheInteractionTextSummaries: {},
            } as WhisperMessage;
        case 'tool':
            return {
                ...baseMessage,
                messageType: 'tool',
                text,
                frontCameraImage: options?.frontCameraImage,
                toolExecutionResults: options?.toolExecutionResults,
            } as ToolMessage;
        case 'narration':
            return { ...baseMessage, messageType: 'narration', text } as NarrationMessage;
        case 'applicationProgrammingInterface':
            return {
                ...baseMessage,
                id: `api-${now}-${uuidv4().slice(0, 8)}`,
                messageType: 'applicationProgrammingInterface',
                applicationProgrammingInterfaceOrganization:
                    options?.applicationProgrammingInterfaceOrganization ?? 'Open-Meteo',
                applicationProgrammingInterface:
                    options?.applicationProgrammingInterface ?? 'Weather Forecast',
                query: options?.query ?? '',
                ...(options?.text !== undefined ? { text: options.text } : {}),
            } as ApplicationProgrammingInterfaceMessage;
        default:
            return {
                ...baseMessage,
                messageType: 'chat',
                text,
                frontCameraImage: options?.frontCameraImage,
                toolExecutionResults: options?.toolExecutionResults,
                doNotRespond: options?.doNotRespond,
                modelTextSummaries: {},
                modelInteractionTextSummaries: {},
                kvCacheTextPaths: {},
                kvCacheTextSummaryPaths: {},
                kvCacheInteractionTextSummaries: {},
            } as ChatMessage;
    }
}

function escapeRegExp(string: string) {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function isToolMessageText(text: string): boolean {
    const trimmed = text;
    const bracketedPattern = new RegExp(
        `^\\s*${escapeRegExp(toolCallStartString)}\\s*tool\\s*\\(\\s*\\)\\s*${escapeRegExp(toolCallEndString)}`,
        'i',
    );
    const plainPattern = /^tool\s*\(\s*\)/i;
    return bracketedPattern.test(trimmed) || plainPattern.test(trimmed);
}