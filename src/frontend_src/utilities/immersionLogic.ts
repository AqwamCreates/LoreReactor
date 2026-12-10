// src/frontend_src/utilities/immersionLogic.ts

import { useMemo, useState, useEffect } from 'react';
import type { Character, ChatMessage, InteractionData } from "../types";
import {
    getLocalMessageHistory,
    normalizeTimelineId,
    getMaxCharacterTimelineId,
    ensureParentInteractionDataChainLoaded,
} from './timelineLogic';

export interface DisplayNameCache {
    chatMessages: ChatMessage[];
    participantNameMap: Map<string, string>;
    participantAliasesMap: Map<string, string[]>;
    participantIndexMap: Map<string, number>;
    forceNameReveal: boolean;
    activeProtagonistId?: string | null;
    protagonistMaxTimelineId?: number;
}

function buildDisplayNameCache(interactionData: InteractionData, protagonistId?: string | null): DisplayNameCache {
    const participants = interactionData.participants;
    const forceNameReveal = interactionData.profile?.forceNameReveal ?? false;

    const participantNameMap = new Map<string, string>();
    const participantAliasesMap = new Map<string, string[]>();
    const participantIndexMap = new Map<string, number>();

    for (let i = 0; i < participants.length; i++) {
        participantNameMap.set(participants[i].id, participants[i].name);
        participantAliasesMap.set(participants[i].id, participants[i].aliases ?? []);
        participantIndexMap.set(participants[i].id, i);
    }

    // Use the protagonistId and their highest timelineId to trace the exact chronological thread.
    const activeProtagonistId = protagonistId ?? interactionData.protagonistIds?.[0] ?? null;
    const protagonistMaxTimelineId = activeProtagonistId
        ? getMaxCharacterTimelineId(interactionData, activeProtagonistId)
        : undefined;

    // getLocalMessageHistory only requires the `.id` property, so we pass a lightweight stub
    const activeProtagonistStub = activeProtagonistId ? { id: activeProtagonistId } as Character : null;

    const chatMessages = activeProtagonistStub
        ? getLocalMessageHistory(interactionData, activeProtagonistStub, ['chat'], undefined, protagonistMaxTimelineId) as ChatMessage[]
        : [];

    return {
        chatMessages,
        participantNameMap,
        participantAliasesMap,
        participantIndexMap,
        forceNameReveal,
        activeProtagonistId,
        protagonistMaxTimelineId,
    };
}

export function useDisplayNameCache(interactionData: InteractionData | null, protagonistId?: string | null): DisplayNameCache | null {
    const [ancestorRevision, setAncestorRevision] = useState(0);

    useEffect(() => {
        if (!interactionData?.parentInteractionDataId) return;
        let cancelled = false;
        ensureParentInteractionDataChainLoaded(interactionData, interactionData.participants)
            .then(() => {
                if (!cancelled) setAncestorRevision(r => r + 1);
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [interactionData?.id, interactionData?.parentInteractionDataId, interactionData]);

    return useMemo(() => {
        void ancestorRevision;
        if (!interactionData) return null;
        return buildDisplayNameCache(interactionData, protagonistId);
    }, [interactionData, protagonistId, ancestorRevision]);
}

/**
 * Formats a revealed name alongside its default participant tag so the user never loses track
 * of which "Character X" (or "Character X.T") a revealed name belongs to.
 */
function formatRevealedName(revealedName: string, defaultTag: string): string {
    if (!revealedName || revealedName === defaultTag) return defaultTag;
    if (defaultTag === 'Unknown') return revealedName;
    return `${revealedName} (${defaultTag})`;
}

/**
 * Resolve the display name for a character instance `(characterId, timelineId)` up to a given chat message index,
 * offset by one message so that the reveal takes effect strictly AFTER the message where it occurred.
 */
export function resolveDelayedDisplayNameFromCache(
    cache: DisplayNameCache | null,
    chatMessageIndex: number,
    characterId: string,
    timelineId?: number,
): string {
    if (!cache) return 'Unknown';

    const idx = cache.participantIndexMap.get(characterId);
    const normTimeline = normalizeTimelineId(timelineId);
    const defaultTag = idx !== undefined
        ? (normTimeline !== undefined ? `Character ${idx + 1}.${normTimeline}` : `Character ${idx + 1}`)
        : 'Unknown';
    const realName = cache.participantNameMap.get(characterId);

    const isExactActiveProtagonist = Boolean(
        cache.activeProtagonistId &&
        characterId === cache.activeProtagonistId &&
        normTimeline === cache.protagonistMaxTimelineId
    );

    // 1. Force reveal setting OR local protagonist (always knows their own name, including their past self)
    if (cache.forceNameReveal || (cache.activeProtagonistId && characterId === cache.activeProtagonistId) || isExactActiveProtagonist) {
        return realName ? formatRevealedName(realName, defaultTag) : defaultTag;
    }

    // We scan strictly UP TO `chatMessageIndex - 1` (one message behind)
    const maxIdx = Math.min(chatMessageIndex - 1, cache.chatMessages.length - 1);
    if (maxIdx < 0) return defaultTag;

    // 2. Build candidate list: [realName, ...aliases]
    const aliases = cache.participantAliasesMap.get(characterId) ?? [];
    const candidates: string[] = [];
    if (realName) candidates.push(realName);
    for (const alias of aliases) {
        if (alias && !candidates.includes(alias)) candidates.push(alias);
    }

    // 3. Scan chat history from message 0 up to maxIdx (one message behind)
    for (let i = 0; i <= maxIdx; i++) {
        const msg = cache.chatMessages[i];

        if (msg.knownCharacterNames?.[characterId]) {
            const knownMap = msg.knownCharacterNames[characterId];
            for (const candidate of candidates) {
                if (knownMap[candidate]) {
                    return formatRevealedName(candidate, defaultTag); // e.g. "Sakura (Character 2)" or "Sakura (Character 2.1)"
                }
            }
        }
    }

    return defaultTag;
}

export function getDelayedDisplayName(
    interactionData: InteractionData,
    character: Character,
    messageIndex: number,
    protagonistId?: string | null,
    timelineId?: number,
): string {
    const cache = buildDisplayNameCache(interactionData, protagonistId);
    return resolveDelayedDisplayNameFromCache(cache, messageIndex, character.id, timelineId);
}

// ─── Summon ─────────────────────────────────────────────────────────

function executeSummon(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(-1, 'action')?.toLowerCase();
    const allChars = useEntitiesStore.getState().allCharacters;

    if (action === 'list') {
        const participantIds = new Set((interactionData.participants || []).map(p => p.id));
        const summonable = allChars.filter(c => !participantIds.has(c.id)).map(c => ({ character_id: c.id, name: c.name }));
        return { toolType: 'summon', args, textContent: JSON.stringify({ summonable_characters: summonable }), displayReplacement: `[✨ ${summonable.length} summonable character(s)]` };
    }

    const charQuery = pArgs.get(0, 'character_id', 'character', 'target', 'name') || (!pArgs.isJson ? pArgs.positional.join(' ') : undefined);
    if (!charQuery) return helpResult('summon', 'character_id="..."', 'add a non-participant character to current session');

    const { characterId } = parseCharacterTimelineKey(charQuery);
    const q = characterId.toLowerCase();
    const targetChar =
        interactionData.participants.find(c => c.id.toLowerCase() === q || c.id.toLowerCase().startsWith(q)) ||
        allChars.find(c => c.id.toLowerCase() === q || c.id.toLowerCase().startsWith(q));
    if (!targetChar) return { toolType: 'summon', args, textContent: `[Error: Character "${charQuery}" does not exist]`, displayReplacement: '[Error: Character not found]' };
    appendPendingAction(nextMessage, { type: 'summon', payload: { characterId: targetChar.id, characterName: targetChar.name } });
    return { toolType: 'summon', args, textContent: `Summoned ${targetChar.name}.`, displayReplacement: `[✨ Summoned ${targetChar.name}]` };
}

// ─── Unsummon ───────────────────────────────────────────────────────

function executeUnsummon(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(-1, 'action')?.toLowerCase();
    const allChars = useEntitiesStore.getState().allCharacters;

    if (action === 'list') {
        const protagonistIds = new Set(interactionData.protagonistIds || []);
        const unsummonable = (interactionData.participants || [])
            .filter(c => !protagonistIds.has(c.id))
            .map(c => ({ character_id: c.id, name: c.name }));
        return {
            toolType: 'unsummon',
            args,
            textContent: JSON.stringify({ unsummonable_characters: unsummonable }),
            displayReplacement: `[💨 ${unsummonable.length} unsummonable character(s)]`
        };
    }

    const charQuery = pArgs.get(0, 'character_id', 'character', 'target', 'name') || (!pArgs.isJson ? pArgs.positional.join(' ') : undefined);
    if (!charQuery) return helpResult('unsummon', 'character_id="..."', 'remove a participant character from current session');

    const { characterId } = parseCharacterTimelineKey(charQuery);
    const q = characterId.toLowerCase();
    const targetChar = (interactionData.participants || []).find(c => c.id.toLowerCase() === q || c.id.toLowerCase().startsWith(q));
    if (!targetChar) {
        const exists = allChars.some(c => c.id.toLowerCase() === q || c.id.toLowerCase().startsWith(q));
        return {
            toolType: 'unsummon',
            args,
            textContent: exists
                ? `[Error: Character "${charQuery}" is not a participant in current session]`
                : `[Error: Character "${charQuery}" does not exist]`,
            displayReplacement: '[Error: Character not found]'
        };
    }
    if (interactionData.protagonistIds?.includes(targetChar.id)) {
        return { toolType: 'unsummon', args, textContent: '[Error: Cannot unsummon session protagonist]', displayReplacement: '[Error: Protected character]' };
    }
    appendPendingAction(nextMessage, { type: 'unsummon', payload: { characterId: targetChar.id, characterName: targetChar.name } });
    return { toolType: 'unsummon', args, textContent: `Unsummoned ${targetChar.name}.`, displayReplacement: `[💨 Unsummoned ${targetChar.name}]` };
}

// ─── Administrator ──────────────────────────────────────────────────

function executeAdministrator(
    args: string, nextMessage: BaseMessage, interactionData: InteractionData, context: ToolExecutionContext
): ToolResult {
    const store = useEntitiesStore.getState();
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase();

    if (!action) {
        return helpResult('administrator', 'action="list_entities|view_entity|edit_entity|add_to_entity_folder|switch_model|...", entity_type="...", entity_id="..."', 'manage and inspect all system entities and settings');
    }

    if (action === 'list_entities' || (action.startsWith('list_') && action !== 'list_chats' && action !== 'list_sessions')) {
        let rawType = pArgs.get(1, 'entity_type', 'type') || '';
        if (!rawType && action.startsWith('list_')) {
            rawType = action.slice(5);
        }
        const resolvedType = normalizeEntityType(rawType);
        if (!resolvedType) {
            return { toolType: 'administrator', args, textContent: `[Error: administrator(action="list_entities", entity_type="...") requires an entity type. Valid: ${VALID_ENTITY_TYPES.join(', ')}]`, displayReplacement: '[Error: Usage]' };
        }
        const entities = store.getEntitiesByType(resolvedType);
        if (entities.length === 0) {
            return { toolType: 'administrator', args, textContent: `No entities found for type "${resolvedType}".`, displayReplacement: `[📁 0 ${resolvedType}]` };
        }
        const lines = entities.map((item: any) => {
            const label = item.name || item.username || item.id;
            const extra = item.entityType ? ` (Type: ${item.entityType}, ${item.itemIds?.length ?? 0} items)`
                : item.backend ? ` (${item.backend})`
                : item.characterIds ? ` (${item.characterIds.length} characters)`
                : item.id === interactionData.id ? ' (current)' : '';
            return `• [${item.id}] "${label}"${extra}`;
        });
        return { toolType: 'administrator', args, textContent: `Entities for "${resolvedType}" (${entities.length}):\n${lines.join('\n')}`, displayReplacement: `[🔧 ${entities.length} ${resolvedType}(s)]` };
    }

    if (action === 'view_entity' || action === 'get_entity') {
        const rawType = pArgs.get(1, 'entity_type', 'type') || '';
        const query = pArgs.get(2, 'entity_id', 'id');
        const resolvedType = normalizeEntityType(rawType);
        if (!resolvedType || !query) {
            return { toolType: 'administrator', args, textContent: '[Error: administrator(action="view_entity", entity_type="...", entity_id="...") requires entity_type and entity_id]', displayReplacement: '[Error: Usage]' };
        }
        const entities = store.getEntitiesByType(resolvedType);
        const item = entities.find((x: any) =>
            x.id?.toLowerCase() === query.toLowerCase() ||
            x.id?.toLowerCase().startsWith(query.toLowerCase())
        );
        if (!item) {
            return { toolType: 'administrator', args, textContent: `[Error: ${resolvedType} entity "${query}" not found]`, displayReplacement: '[Error: Not found]' };
        }
        const { kvCacheTextContentPaths: _kp1, kvCacheInteractionTextContentSummaries: _kp2, ...displayItem } = item;
        return { toolType: 'administrator', args, textContent: `[Entity: ${resolvedType}]\n${JSON.stringify(displayItem, null, 2)}`, displayReplacement: `[🔧 View: ${item.name || item.username || item.id}]` };
    }

    if (action === 'edit_entity') {
        const rawType = pArgs.get(1, 'entity_type', 'type') || '';
        const entityId = pArgs.get(2, 'entity_id', 'id');
        const field = pArgs.get(3, 'field', 'key');
        const rawVal = pArgs.getValue(4, 'value', 'val');
        const resolvedType = normalizeEntityType(rawType);
        if (!resolvedType || !entityId || !field || rawVal === undefined) {
            return { toolType: 'administrator', args, textContent: '[Error: administrator(action="edit_entity", entity_type="...", entity_id="...", field="...", value="...") requires all arguments]', displayReplacement: '[Error: Usage]' };
        }
        const value = typeof rawVal === 'string'
            ? (pArgs.isJson ? rawVal : (pArgs.positional.slice(4).join(' ') || rawVal))
            : JSON.stringify(rawVal);

        const entities = store.getEntitiesByType(resolvedType);
        const item = entities.find((x: any) => x.id?.toLowerCase() === entityId.toLowerCase() || x.id?.toLowerCase().startsWith(entityId.toLowerCase()));
        const targetId = item ? item.id : entityId;
        const targetName = item?.name || item?.username || entityId;

        if (item) {
            let parsedVal: unknown = rawVal;
            if (typeof rawVal === 'string') {
                try { parsedVal = JSON.parse(rawVal); } catch { parsedVal = value; }
            }
            const updatedEntity = { ...item, [field]: parsedVal, lastUpdatedTimestamp: Date.now() };
            void store.saveEntity(resolvedType, updatedEntity as Entity);
        }

        appendPendingAction(nextMessage, { type: 'administrator_edit_entity', payload: { entityType: resolvedType, entityId: targetId, field, value } });
        context.addToast?.(`Administrator: Edited ${resolvedType} "${targetName}" [${field}].`, 'info');
        return { toolType: 'administrator', args, textContent: `Edited ${resolvedType} "${targetName}": set ${field} = "${value}".`, displayReplacement: `[🔧 Edit: ${targetName}.${field}]` };
    }

    if (action === 'add_to_entity_folder') {
        const entityFolderQuery = pArgs.get(1, 'entity_folder_id');
        const itemId = pArgs.get(2, 'item_id', 'id', 'item');
        if (!entityFolderQuery || !itemId) {
            return { toolType: 'administrator', args, textContent: '[Error: administrator(action="add_to_entity_folder", entity_folder_id="...", item_id="...") requires entity folder and item ID]', displayReplacement: '[Error: Usage]' };
        }
        const folders = store.allEntityFolders;
        const f = folders.find(x => x.id.toLowerCase() === entityFolderQuery.toLowerCase() || x.id.toLowerCase().startsWith(entityFolderQuery.toLowerCase()));
        const folderId = f ? f.id : entityFolderQuery;
        const folderName = f ? f.name : entityFolderQuery;

        if (f && !f.itemIds.includes(itemId)) {
            void store.saveEntityFolder({ ...f, itemIds: [...f.itemIds, itemId], lastUpdatedTimestamp: Date.now() });
        }

        appendPendingAction(nextMessage, { type: 'administrator_add_to_entity_folder', payload: { entityFolderId: folderId, entityFolderName: folderName, itemId } });
        return { toolType: 'administrator', args, textContent: `Added item "${itemId}" to entity folder "${folderName}".`, displayReplacement: `[🔧 Add to entity folder: ${folderName}]` };
    }

    if (action === 'remove_from_entity_folder') {
        const entityFolderQuery = pArgs.get(1, 'entity_folder_id');
        const itemId = pArgs.get(2, 'item_id', 'id', 'item');
        if (!entityFolderQuery || !itemId) {
            return { toolType: 'administrator', args, textContent: '[Error: administrator(action="remove_from_entity_folder", entity_folder_id="...", item_id="...") requires entity folder and item ID]', displayReplacement: '[Error: Usage]' };
        }
        const folders = store.allEntityFolders;
        const f = folders.find(x => x.id.toLowerCase() === entityFolderQuery.toLowerCase() || x.id.toLowerCase().startsWith(entityFolderQuery.toLowerCase()));
        const folderId = f ? f.id : entityFolderQuery;
        const folderName = f ? f.name : entityFolderQuery;

        if (f && f.itemIds.includes(itemId)) {
            void store.saveEntityFolder({ ...f, itemIds: f.itemIds.filter(id => id !== itemId), lastUpdatedTimestamp: Date.now() });
        }

        appendPendingAction(nextMessage, { type: 'administrator_remove_from_entity_folder', payload: { entityFolderId: folderId, entityFolderName: folderName, itemId } });
        return { toolType: 'administrator', args, textContent: `Removed item "${itemId}" from entity folder "${folderName}".`, displayReplacement: `[🔧 Remove from entity folder: ${folderName}]` };
    }

    switch (action) {
        case 'list_chats':
        case 'list_sessions': {
            const allShells = store.allRawInteractionDataShells;
            if (allShells.length === 0) {
                return { toolType: 'administrator', args, textContent: `Current Session: "${interactionData.name}" (${interactionData.id})`, displayReplacement: '[🔧 1 chat]' };
            }
            const lines = allShells.map(shell => {
                const isCurrent = shell.id === interactionData.id ? ' (current)' : '';
                return `• [${shell.id}] "${shell.name || 'Untitled Session'}"${isCurrent}`;
            });
            return { toolType: 'administrator', args, textContent: `Chat Sessions (${allShells.length}):\n${lines.join('\n')}`, displayReplacement: `[🔧 ${allShells.length} chat(s)]` };
        }
        case 'switch_model': {
            const modelName = pArgs.get(1, 'model_id', 'model_name', 'name', 'languageModel') || (!pArgs.isJson ? pArgs.positional.slice(1).join(' ') : undefined);
            if (!modelName) return { toolType: 'administrator', args, textContent: '[Error: administrator(action="switch_model", model_name="...") requires model name]', displayReplacement: '[Error: Usage]' };
            const matchedModel = store.allLanguageModels.find(m => m.id.toLowerCase() === modelName.toLowerCase() || m.id.toLowerCase().startsWith(modelName.toLowerCase()) || m.name.toLowerCase() === modelName.toLowerCase());
            if (matchedModel) {
                store.toggleLanguageModelLoad(matchedModel.id);
            }
            appendPendingAction(nextMessage, { type: 'administrator_switch_model', payload: { modelName: matchedModel?.name || modelName } });
            return { toolType: 'administrator', args, textContent: `Switched to model "${matchedModel?.name || modelName}".`, displayReplacement: `[🔧 Switch: ${matchedModel?.name || modelName}]` };
        }
        case 'toggle_account': {
            const accountId = pArgs.get(1, 'account_id', 'account', 'id');
            if (!accountId) return { toolType: 'administrator', args, textContent: '[Error: administrator(action="toggle_account", account_id="...") requires account ID]', displayReplacement: '[Error: Usage]' };
            appendPendingAction(nextMessage, { type: 'administrator_toggle_account', payload: { accountId } });
            return { toolType: 'administrator', args, textContent: `Toggle requested for account "${accountId}".`, displayReplacement: `[🔑 Toggle: ${accountId}]` };
        }
        case 'join_session': {
            const sessionId = pArgs.get(1, 'session_id', 'id', 'session');
            const password = pArgs.get(2, 'password', 'pwd') || '';
            if (!sessionId) return { toolType: 'administrator', args, textContent: '[Error: administrator(action="join_session", session_id="...", password="") requires session ID]', displayReplacement: '[Error: Usage]' };
            appendPendingAction(nextMessage, { type: 'administrator_join_session', payload: { sessionId, password } });
            return { toolType: 'administrator', args, textContent: `Join requested for session "${sessionId}".`, displayReplacement: `[👥 Join: ${sessionId}]` };
        }
        case 'leave_session':
            appendPendingAction(nextMessage, { type: 'administrator_leave_session', payload: {} });
            return { toolType: 'administrator', args, textContent: 'Leave session requested.', displayReplacement: '[👥 Leave session]' };
        case 'accept_join': {
            const accountId = pArgs.get(1, 'account_id', 'id');
            if (!accountId) return { toolType: 'administrator', args, textContent: '[Error: administrator(action="accept_join", account_id="...") requires account ID]', displayReplacement: '[Error: Usage]' };
            appendPendingAction(nextMessage, { type: 'administrator_accept_join', payload: { accountId } });
            return { toolType: 'administrator', args, textContent: `Accepted join for account "${accountId}".`, displayReplacement: `[👥 Accepted: ${accountId}]` };
        }
        case 'reject_join': {
            const accountId = pArgs.get(1, 'account_id', 'id');
            if (!accountId) return { toolType: 'administrator', args, textContent: '[Error: administrator(action="reject_join", account_id="...") requires account ID]', displayReplacement: '[Error: Usage]' };
            appendPendingAction(nextMessage, { type: 'administrator_reject_join', payload: { accountId } });
            return { toolType: 'administrator', args, textContent: `Rejected join for account "${accountId}".`, displayReplacement: `[👥 Rejected: ${accountId}]` };
        }
        default:
            return { toolType: 'administrator', args, textContent: `[Error: Unknown administrator action "${action}"]`, displayReplacement: '[Error: Unknown action]' };
    }
}

// ─── Creator ────────────────────────────────────────────────────────

function executeCreator(args: string, nextMessage: BaseMessage, interactionData: InteractionData, context: ToolExecutionContext): ToolResult {
    const store = useEntitiesStore.getState();
    const pArgs = parsePythonArgs(args);
    const rawType = pArgs.get(0, 'entity_type', 'type') || '';
    const entityName = pArgs.get(1, 'name', 'entity_name') || (!pArgs.isJson ? pArgs.positional.slice(1).join(' ') : undefined);
    const resolvedType = normalizeEntityType(rawType);

    if (!resolvedType || !entityName) {
        return helpResult('creator', 'entity_type="...", name="..."', `valid types: ${VALID_ENTITY_TYPES.join(', ')}`);
    }

    const newEntity = buildNewEntityInstance(resolvedType, entityName, interactionData);

    if (resolvedType === 'entityFolder') {
        void store.saveEntityFolder(newEntity as EntityFolder);
    } else {
        void store.saveEntity(resolvedType, newEntity as Entity);
    }

    appendPendingAction(nextMessage, {
        type: 'creator',
        payload: { entityType: resolvedType, entityId: newEntity.id, entityName },
    });
    context.addToast?.(`Creator: Created ${resolvedType} "${entityName}".`, 'success');
    return {
        toolType: 'creator',
        args,
        textContent: `Created ${resolvedType} "${entityName}" (ID: ${newEntity.id}).`,
        displayReplacement: `[🛠️ ${resolvedType}: "${entityName}"]`,
    };
}

// ─── Destroyer ──────────────────────────────────────────────────────

function executeDestroyer(args: string, nextMessage: BaseMessage, interactionData: InteractionData, context: ToolExecutionContext): ToolResult {
    const store = useEntitiesStore.getState();
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(-1, 'action')?.toLowerCase() || 'destroy';
    const rawType = pArgs.get(0, 'entity_type', 'type') || '';
    const resolvedType = normalizeEntityType(rawType);

    if (action === 'list') {
        if (!resolvedType) return helpResult('destroyer', 'entity_type="...", entity_id="..."', `valid types: ${VALID_ENTITY_TYPES.join(', ')}`);
        const list = store.getEntitiesByType(resolvedType).map((item: any) => ({ entity_id: item.id, name: item.name || item.username || item.id }));
        return { toolType: 'destroyer', args, textContent: JSON.stringify({ entity_type: resolvedType, entities: list }), displayReplacement: `[💀 ${list.length} ${resolvedType}(s)]` };
    }

    const rawEntityId = pArgs.get(1, 'entity_id', 'id') || (!pArgs.isJson ? pArgs.positional.slice(1).join(' ') : undefined);
    if (!resolvedType || !rawEntityId) {
        return helpResult('destroyer', 'entity_type="...", entity_id="..."', `valid types: ${VALID_ENTITY_TYPES.join(', ')}`);
    }

    const entityId = resolvedType === 'character' ? parseCharacterTimelineKey(rawEntityId).characterId : rawEntityId;

    const targetItem = store.getEntitiesByType(resolvedType).find((item: any) =>
        item.id?.toLowerCase() === entityId.toLowerCase() || item.id?.toLowerCase().startsWith(entityId.toLowerCase())
    );
    const resolvedId = targetItem?.id || entityId;
    const resolvedName = targetItem?.name || targetItem?.username || entityId;

    if (resolvedType === 'character' && interactionData.protagonistIds?.some(pid => pid.toLowerCase() === resolvedId.toLowerCase())) {
        return { toolType: 'destroyer', args, textContent: '[Error: Cannot destroy session protagonist]', displayReplacement: '[Error: Protected character]' };
    }

    if (resolvedType === 'entityFolder') {
        store.deleteEntityFolder(resolvedId);
    } else {
        void store.deleteEntity(resolvedType, resolvedId, true);
    }

    appendPendingAction(nextMessage, { type: 'destroyer', payload: { entityType: resolvedType, entityId: resolvedId, entityName: resolvedName } });
    context.addToast?.(`Destroyer: ${resolvedType} "${resolvedName}" deleted.`, 'info');
    return { toolType: 'destroyer', args, textContent: `Destroyed ${resolvedType} "${resolvedName}".`, displayReplacement: `[💀 Destroyed: "${resolvedName}"]` };
}

// ─── Schedule Response ──────────────────────────────────────────────

function executeScheduleResponse(args: string, nextMessage: BaseMessage, interactionData: InteractionData): ToolResult {
    const pArgs = parsePythonArgs(args);
    const durationRaw = pArgs.get(0, 'duration', 'time', 'delay');
    const thought = pArgs.get(1, 'thought', 'reason', 'prompt') || (!pArgs.isJson ? pArgs.positional.slice(1).join(' ') : undefined) || 'Checking in later';
    const durationMs = durationRaw ? parseDurationToMs(durationRaw) : null;

    if (!durationMs) {
        return helpResult('schedule_response', 'duration="2h", thought="Check if Sensei is awake"', 'schedule a delayed follow-up response from this character');
    }

    const activeActions = resolveActiveToolActions(nextMessage, interactionData);
    const scheduled = activeActions.scheduledResponses ? [...activeActions.scheduledResponses] : [];
    scheduled.push({
        characterId: formatCharacterInstanceId(nextMessage.character.id, nextMessage.timelineId),
        characterName: formatCharacterInstanceName(nextMessage.character.name, nextMessage.timelineId),
        durationMs,
        thought,
        createdAt: Date.now()
    });
    activeActions.scheduledResponses = scheduled;
    nextMessage.activeToolActions = activeActions;

    return {
        toolType: 'schedule_response', args,
        textContent: `Scheduled follow-up in ${formatDuration(durationMs)}: "${thought}"`,
        displayReplacement: `[⏰ Follow-up in ${formatDuration(durationMs)}]`
    };
}

// ─── Text to Speech ─────────────────────────────────────────────────

async function executeTextToSpeech(args: string): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const text = pArgs.get(0, 'text', 'message') || (!pArgs.isJson ? pArgs.positional.join(' ') : undefined);
    const voice = pArgs.get(1, 'voice');

    if (!text || text.toLowerCase() === 'stop') {
        await stopSpeech();
        return { toolType: 'text_to_speech', args, textContent: 'Speech playback stopped.', displayReplacement: '[🔇 Stopped speaking]' };
    }
    await speakText(text, voice);
    return { toolType: 'text_to_speech', args, textContent: `Speaking: "${text}"`, displayReplacement: `[🗣️ Speaking aloud]` };
}

interface GpuStatusResponse {
    vendor: string; utilizationPercent: number; memoryUsedMB: number; memoryTotalMB: number;
    temperatureC: number | null; powerWatts: number | null; name: string; timestamp: number;
}

async function executeGpu(args: string): Promise<ToolResult> {
    try {
        const response = await fetch(`${localURL}/gpu/status`);
        if (!response.ok) {
            return { toolType: 'gpu', args, textContent: `[Error: Failed to fetch GPU status (${response.status})]`, displayReplacement: '[❌ GPU Unavailable]' };
        }
        const data = await response.json() as GpuStatusResponse;
        const tempStr = data.temperatureC !== null ? `${data.temperatureC}°C` : null;
        const powerStr = data.powerWatts !== null ? `${data.powerWatts}W` : null;
        const vramPercent = data.memoryTotalMB > 0 ? ((data.memoryUsedMB / data.memoryTotalMB) * 100).toFixed(1) : '0.0';
        const telemetryParts = [
            `Model: ${data.name} (${data.vendor.toUpperCase()})`, `Utilization: ${data.utilizationPercent}%`,
            `VRAM: ${data.memoryUsedMB}MB / ${data.memoryTotalMB}MB (${vramPercent}%)`, tempStr ? `Temperature: ${tempStr}` : null,
            powerStr ? `Power Draw: ${powerStr}` : null,
        ].filter(Boolean);
        const vramUsedGB = (data.memoryUsedMB / 1024).toFixed(1);
        const vramTotalGB = (data.memoryTotalMB / 1024).toFixed(1);
        const tempBadge = data.temperatureC !== null ? ` | ${data.temperatureC}°C` : '';
        return { toolType: 'gpu', args, textContent: telemetryParts.join(', '), displayReplacement: `[📟 GPU: ${data.utilizationPercent}% | ${vramUsedGB}/${vramTotalGB}GB${tempBadge}]` };
    } catch (e) {
        return { toolType: 'gpu', args, textContent: `[Error: ${(e as Error).message}]`, displayReplacement: '[❌ GPU Unavailable]' };
    }
}

// ─── System Info / Telemetry ────────────────────────────────────────

async function executeSystemInfo(args: string): Promise<ToolResult> {
    const res = await getSystemInfo();
    if (!res.success || !res.data) {
        return { toolType: 'system_info', args, textContent: `[Error: ${res.error || 'Failed to fetch system info'}]`, displayReplacement: '[❌ system-info failed]' };
    }
    const d = res.data;
    const content = `CPU: ${d.cpuManufacturer} ${d.cpuBrand} (${d.cores} cores), Load: ${d.loadPercent}%, RAM: ${d.memoryUsedMB}MB / ${d.memoryTotalMB}MB`;
    return { toolType: 'system_info', args, textContent: content, displayReplacement: `[🖥️ CPU: ${d.loadPercent}% | RAM: ${Math.round(d.memoryUsedMB / 1024)}/${Math.round(d.memoryTotalMB / 1024)}GB]` };
}

// ─── Native OS Desktop Notifications ────────────────────────────────

async function executeNotify(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const title = pArgs.get(0, 'title', 'heading') || 'AI Assistant';
    const message = pArgs.get(1, 'message', 'text', 'content') || (!pArgs.isJson ? pArgs.positional.slice(1).join(' ') : undefined);

    if (!message) {
        return helpResult('notify', 'title="...", message="..."', 'send a native OS desktop notification');
    }
    const res = await sendDesktopNotification(title, message);
    if (!res.success) {
        return { toolType: 'notify', args, textContent: `[Error: ${res.error || 'Failed to send notification'}]`, displayReplacement: '[❌ Notification failed]' };
    }
    context.addToast?.(`Notification sent: ${title}`, 'success');
    return { toolType: 'notify', args, textContent: `Sent OS notification "${title}": ${message}`, displayReplacement: `[🔔 Notification sent]` };
}

// ─── Volume Control Tool ────────────────────────────────────────────

async function executeVolumeControl(args: string): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const action = (pArgs.get(0, 'action', 'command')?.toLowerCase() || 'get') as 'get' | 'set' | 'mute' | 'unmute';
    const level = pArgs.getNumber(1, 'level', 'volume', 'val');

    const res = await controlVolume(action, level);
    if (!res.success) {
        return { toolType: 'volume_control', args, textContent: `[Error: ${res.error}]`, displayReplacement: '[❌ Volume error]' };
    }
    if (action === 'get') {
        return { toolType: 'volume_control', args, textContent: `Master Volume: ${res.volume}% (Muted: ${res.muted})`, displayReplacement: `[🔊 Volume: ${res.volume}%]` };
    }
    if (action === 'set') {
        return { toolType: 'volume_control', args, textContent: `Master Volume set to ${res.volume}%`, displayReplacement: `[🔊 Set: ${res.volume}%]` };
    }
    if (action === 'mute' || action === 'unmute') {
        return { toolType: 'volume_control', args, textContent: `Audio ${action}d successfully.`, displayReplacement: action === 'mute' ? '[🔇 Muted]' : '[🔊 Unmuted]' };
    }
    return helpResult('volume_control', 'action="get|set|mute|unmute", level=50', 'adjust host system master volume');
}

// ─── Focus Window Tool ──────────────────────────────────────────────

async function executeFocusWindow(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const appName = pArgs.get(0, 'appname', 'app', 'name') || (!pArgs.isJson && pArgs.positional.length > 0 ? pArgs.positional[0] : undefined);
    const title = pArgs.get(1, 'title', 'window_title') || (!pArgs.isJson && pArgs.positional.length > 1 ? pArgs.positional[1] : undefined);
    const pid = pArgs.getNumber(2, 'pid', 'processid');

    if (!appName && !title && pid === undefined) {
        return helpResult('focus_window', 'appName="chrome", title="...", pid=1234', 'bring a specific desktop application or window to the foreground');
    }

    const res = await focusWindow({ appName, title, pid });
    if (!res.success) {
        return {
            toolType: 'focus_window',
            args,
            textContent: `[Error: ${res.error || 'Failed to focus window'}]`,
            displayReplacement: '[❌ Focus failed]',
        };
    }

    const targetDesc = appName || title || (pid !== undefined ? `PID ${pid}` : 'window');
    context.addToast?.(`Brought ${targetDesc} to foreground`, 'info');
    return {
        toolType: 'focus_window',
        args,
        textContent: res.message || `Successfully focused window for ${targetDesc}.`,
        displayReplacement: `[🪟 Focused: ${targetDesc}]`,
    };
}

// ─── Workstation Lock Screen Tool ───────────────────────────────────

async function executeLockScreen(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const res = await lockScreen();
    if (!res.success) {
        return { toolType: 'lock_screen', args, textContent: `[Error: ${res.error}]`, displayReplacement: '[❌ Lock failed]' };
    }
    context.addToast?.('Screen locked', 'info');
    return { toolType: 'lock_screen', args, textContent: 'Host workstation locked successfully.', displayReplacement: '[🔒 Screen Locked]' };
}

// ─── Power State Control Factory (Sleep, Shutdown, Restart) ─────────

function executePower(action: 'sleep' | 'shutdown' | 'restart') {
    return async (args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> => {
        const res = await setSystemPower(action);
        if (!res.success) {
            return { toolType: action, args, textContent: `[Error: ${res.error || `Failed to execute ${action}`}]`, displayReplacement: `[❌ System ${action} failed]` };
        }
        context.addToast?.(`⚠️ System power command executed: ${action}`, 'error');
        return { toolType: action, args, textContent: `Successfully triggered operating system ${action}.`, displayReplacement: `[⚡ SYSTEM ${action.toUpperCase()}]` };
    };
}

// ─── Clipboard Management ───────────────────────────────────────────

async function executeClipboard(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase() || 'read';
    const text = pArgs.get(1, 'text', 'content') || (!pArgs.isJson ? pArgs.positional.slice(1).join(' ') : undefined);

    if (action !== 'read' && action !== 'write') {
        return helpResult('clipboard', 'action="read|write", text="..."', 'read or write to the host OS clipboard');
    }
    const res = await clipboardAction(action, text);
    if (!res.success) {
        return { toolType: 'clipboard', args, textContent: `[Error: ${res.error || 'Clipboard action failed'}]`, displayReplacement: '[❌ Clipboard failed]' };
    }
    if (action === 'read') {
        return { toolType: 'clipboard', args, textContent: res.content || '', displayReplacement: `[📋 Clipboard read]` };
    } else {
        context.addToast?.('Text copied to clipboard', 'success');
        return { toolType: 'clipboard', args, textContent: `Successfully wrote text to host clipboard.`, displayReplacement: `[📋 Copied to clipboard]` };
    }
}

// ─── Screenshot Capture ─────────────────────────────────────────────

async function executeScreenshot(args: string, nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const res = await captureScreenshot(nextMessage.character?.id);
    if (!res.success || !res.base64) {
        return { toolType: 'screenshot', args, textContent: `[Error: ${res.error || 'Failed to capture screenshot'}]`, displayReplacement: '[❌ Screenshot failed]' };
    }
    const dataUrl = `data:${res.contentType || 'image/jpeg'};base64,${res.base64}`;
    if ('files' in nextMessage) {
        const msg = nextMessage as TextMessage;
        if (!msg.files) msg.files = [];
        msg.files.push(dataUrl);
    }
    pushEphemeralVisual(nextMessage, {
        source: 'screenshot',
        label: 'Screenshot Capture',
        dataUrl,
    });
    context.addToast?.('Screenshot captured and sent to the language model', 'success');
    return { toolType: 'screenshot', args, textContent: `Screenshot captured and attached to visual input.`, displayReplacement: `[📸 Screenshot captured]` };
}

// ─── front_camera Tool ──────────────────────────────────────────────

async function executeFrontCamera(args: string, nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    if (!context.captureFrontCameraImage) {
        return { toolType: 'front_camera', args, textContent: '[Error: Front camera capture is not available in this context.]', displayReplacement: '[❌ front_camera unavailable]' };
    }
    const dataUrl = await context.captureFrontCameraImage();
    if (!dataUrl) {
        return { toolType: 'front_camera', args, textContent: '[Error: Failed to capture front_camera snapshot. Permission denied or hardware error.]', displayReplacement: '[❌ front_camera error]' };
    }
    if ('files' in nextMessage) {
        const msg = nextMessage as TextMessage;
        if (!msg.files) msg.files = [];
        msg.files.push(dataUrl);
    }
    pushEphemeralVisual(nextMessage, {
        source: 'front_camera',
        label: 'Front Camera Snapshot',
        dataUrl,
    });
    context.addToast?.('Front camera snapshot captured and sent to language model', 'success');
    return { toolType: 'front_camera', args, textContent: 'Front camera snapshot captured and attached to visual input.', displayReplacement: '[📷 Front Camera Snapshot]' };
}

// ─── Local Network Scanner Tool ─────────────────────────────────────

async function executeNetworkScanner(args: string): Promise<ToolResult> {
    const res = await scanLocalNetwork();
    if (!res.success || !res.devices) {
        return { toolType: 'network_scanner', args, textContent: `[Error: ${res.error || 'Failed to scan network'}]`, displayReplacement: '[❌ Network error]' };
    }
    const deviceList = res.devices.map(d => `${d.name || 'Unknown'} (${d.ip}) - MAC: ${d.mac}`).join('\n');
    return { toolType: 'network_scanner', args, textContent: `Discovered ${res.devices.length} device(s) on local network:\n${deviceList}`, displayReplacement: `[🌐 ${res.devices.length} device(s) on LAN]` };
}

// ─── Safe Trash / Recycle Bin Tool ──────────────────────────────────

async function executeTrash(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const targetPath = pArgs.get(0, 'path', 'file_path', 'target') || (!pArgs.isJson ? pArgs.positional.join(' ') : undefined);
    if (!targetPath) {
        return helpResult('trash', 'path="..."', 'safely move a file or folder to OS recycle bin / trash');
    }
    const res = await moveToTrash(targetPath);
    if (!res.success) {
        return { toolType: 'trash', args, textContent: `[Error: ${res.error}]`, displayReplacement: '[❌ Trash error]' };
    }
    context.addToast?.(`Moved to Recycle Bin: ${targetPath}`, 'info');
    return { toolType: 'trash', args, textContent: `Moved "${res.path || targetPath}" to the operating system recycle bin.`, displayReplacement: `[🗑️ Trashed: "${targetPath}"]` };
}

// ─── File Watcher ───────────────────────────────────────────────────

async function executeFileWatcher(args: string): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase() || 'check';
    const targetPath = pArgs.get(1, 'path', 'dir') || '.';

    if (action === 'start') {
        const res = await startFileWatcher(targetPath);
        if (!res.success) return { toolType: 'file_watcher', args, textContent: `[Error: ${res.error}]`, displayReplacement: '[❌ Watcher failed]' };
        return { toolType: 'file_watcher', args, textContent: `Now watching folder: ${res.path}`, displayReplacement: `[📂 Watching: ${targetPath}]` };
    }
    if (action === 'check') {
        const res = await getFileWatcherEvents();
        if (!res.events || res.events.length === 0) {
            return { toolType: 'file_watcher', args, textContent: 'No new file events detected.', displayReplacement: '[📂 No file changes]' };
        }
        const summary = res.events.map((e: any) => `[${e.event.toUpperCase()}] ${e.path}`).join('\n');
        return { toolType: 'file_watcher', args, textContent: summary, displayReplacement: `[📂 ${res.events.length} file change(s)]` };
    }
    return helpResult('file_watcher', 'action="start|check", path="..."', 'monitor workspace folders for changes');
}

// ─── Process Monitor ────────────────────────────────────────────────

async function executeProcessMonitor(args: string): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const query = pArgs.get(0, 'query', 'name') || '';
    const limit = pArgs.getNumber(1, 'limit') ?? 5;

    const res = await getRunningProcesses(query, limit);
    if (!res.success || !res.processes) {
        return { toolType: 'process_monitor', args, textContent: '[Error: Failed to query processes]', displayReplacement: '[❌ Process error]' };
    }
    const summary = res.processes.map((p: any) => `${p.name} (PID: ${p.pid}, CPU: ${p.cpu}%, Mem: ${p.memPercent}%)`).join('\n');
    return { toolType: 'process_monitor', args, textContent: `Running (${res.runningCount}/${res.totalCount} active):\n${summary}`, displayReplacement: `[⚙️ ${res.processes.length} process(es)]` };
}

// ─── Active Window Monitor ──────────────────────────────────────────

async function executeWindowMonitor(args: string): Promise<ToolResult> {
    const res = await getActiveWindowInfo();
    if (!res.success || !res.window) {
        return { toolType: 'window_monitor', args, textContent: res.message || 'No active window detected', displayReplacement: '[🖥️ Window: none]' };
    }
    const { title, appName } = res.window;
    return { toolType: 'window_monitor', args, textContent: `Active Window: "${title}" (App: ${appName})`, displayReplacement: `[🖥️ App: ${appName}]` };
}

// ─── Open Browser ───────────────────────────────────────────────────

async function executeBrowser(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const input = pArgs.get(0, 'url_or_search_query', 'query_or_url', 'query', 'url', 'search') || (!pArgs.isJson ? pArgs.positional.join(' ') : undefined);
    if (!input) return helpResult('browser', 'url_or_search_query="..."', 'open webpage or web search in browser');

    const isDirectUrl = /^https?:\/\//i.test(input) || /^[\w-]+\.[\w-]+(\S*)/i.test(input);
    const finalUrl = isDirectUrl ? (/^https?:\/\//i.test(input) ? input : `https://${input}`) : buildSearchUrl([input], 'Google');
    const res = await readFile(finalUrl);
    if (!res.success) {
        return { toolType: 'browser', args, textContent: `[Error: ${res.error || 'Failed to open browser'}]`, displayReplacement: '[❌ Browser failed]' };
    }
    context.addToast?.(`Browser: ${input}`, 'info');
    return { toolType: 'browser', args, textContent: `Opened browser to: "${finalUrl}".`, displayReplacement: `[🌐 Browser: "${input}"]` };
}

// ─── Read File ──────────────────────────────────────────────────────

async function executeReadFile(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const target = pArgs.get(0, 'path_or_url', 'path', 'file_path', 'url') || (!pArgs.isJson ? pArgs.positional.join(' ') : undefined);
    if (!target) return helpResult('read_file', 'path_or_url="..."', 'open local file, video, or link in default app');

    const res = await readFile(target);
    if (!res.success) {
        return { toolType: 'read_file', args, textContent: `[Error: ${res.error || 'Failed to open target'}]`, displayReplacement: '[❌ Open failed]' };
    }
    context.addToast?.(`Opened: ${target}`, 'info');
    return { toolType: 'read_file', args, textContent: `Opened: "${res.target || target}".`, displayReplacement: `[🔗 Opened: "${target}"]` };
}

// ─── Write File ─────────────────────────────────────────────────────

async function executeWriteFile(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const filePath = pArgs.get(0, 'file_path', 'path', 'filename');
    let content = pArgs.get(1, 'content', 'text', 'data');
    if (content === undefined && !pArgs.isJson && pArgs.positional.length > 1) {
        content = pArgs.positional.slice(1).join(' ');
    }
    if (!filePath || content === undefined) {
        return helpResult('write_file', 'file_path="...", content="..."', 'write or create a file on local filesystem');
    }
    const res = await writeFile(filePath, content);
    if (!res.success) {
        return { toolType: 'write_file', args, textContent: `[Error: ${res.error || 'Failed to write file'}]`, displayReplacement: '[❌ Write failed]' };
    }
    context.addToast?.(`File written: ${filePath}`, 'success');
    return { toolType: 'write_file', args, textContent: `Successfully wrote file to "${res.path || filePath}".`, displayReplacement: `[📁 Saved: "${filePath}"]` };
}

// ─── Shell ──────────────────────────────────────────────────────────

async function executeShell(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const command = pArgs.get(0, 'command', 'cmd') || (!pArgs.isJson ? pArgs.positional.join(' ') : undefined);
    if (!command) {
        return helpResult('shell', 'command="..."', 'execute a terminal/shell command on the host OS');
    }
    const res = await runShellCommand(command);
    if (!res.success) {
        return { toolType: 'shell', args, textContent: `[Error: ${res.error || res.stderr || 'Command failed'}]`, displayReplacement: '[❌ Shell failed]' };
    }
    context.addToast?.(`Shell executed: ${command}`, 'success');
    const output = res.stdout || res.stderr || '[Command executed with no output]';
    return { toolType: 'shell', args, textContent: output, displayReplacement: `[💻 Shell: "${command}"]` };
}

// ─── Virtual Hearing Tool ───────────────────────────────────────────

async function executeVirtualHearing(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const rawAction = pArgs.get(0, 'action', 'command')?.toLowerCase();
    let action: string = rawAction || 'start';
    if (action === 'end') action = 'stop';
    const duration = pArgs.getNumber(1, 'duration', 'timeout', 'time') ?? 30;

    const res = await captureVirtualHearing({ action: action as any, duration });
    if (!res.success) {
        return { toolType: 'virtual_hearing', args, textContent: `[Error: ${res.error || 'Server audio perception failed'}]`, displayReplacement: '[❌ Hearing failed]' };
    }
    if (action === 'start') {
        context.addToast?.('🎧 Virtual hearing: Ears opened on server', 'info');
        return { toolType: 'virtual_hearing', args, textContent: res.message || `Virtual hearing started on host server (${duration}s).`, displayReplacement: `[🎧 Hearing Started (${duration}s)]` };
    }
    if (action === 'stop') {
        context.addToast?.('🎧 Virtual hearing: Ears closed & audio analyzed', 'info');
        const badgeText = res.melody?.length ? `🎵 ${res.melody[0]}` : res.events?.length ? res.events[0] : 'Analyzed';
        return { toolType: 'virtual_hearing', args, textContent: res.rawObservation || '[Virtual Hearing Perception]\n- Ambient silence.', displayReplacement: `[🎧 ${badgeText}]` };
    }
    return { toolType: 'virtual_hearing', args, textContent: res.message || (res.active ? 'Hearing is ACTIVE.' : 'Hearing is IDLE.'), displayReplacement: res.active ? '[🎧 Hearing: Active]' : '[🎧 Hearing: Idle]' };
}

// ─── Virtual Vision Tool ────────────────────────────────────────────

async function executeVirtualVision(args: string, nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const target = (pArgs.get(0, 'target', 'mode')?.toLowerCase() || 'active') as 'active' | 'fullscreen' | 'region';
    const appName = pArgs.get(1, 'app', 'appName');
    const title = pArgs.get(1, 'title');
    const x = pArgs.getNumber(1, 'x');
    const y = pArgs.getNumber(2, 'y');
    const width = pArgs.getNumber(3, 'width', 'w');
    const height = pArgs.getNumber(4, 'height', 'h');

    const res = await captureVirtualVision({ target, appName, title, x, y, width, height });
    if (!res.success || !res.base64) {
        return { toolType: 'virtual_vision', args, textContent: `[Error: ${res.error || 'Failed to capture targeted vision'}]`, displayReplacement: '[❌ Vision failed]' };
    }
    const dataUrl = `data:${res.contentType || 'image/png'};base64,${res.base64}`;
    pushEphemeralVisual(nextMessage, {
        source: 'virtual_vision',
        label: `Virtual Vision (${res.target || target})`,
        dataUrl,
    });
    const boundsDesc = res.bounds
        ? ` Window Offset: (X=${res.bounds.left}, Y=${res.bounds.top}, Width=${res.bounds.width}, Height=${res.bounds.height}). When clicking inside this target with virtual_input, translate relative coordinates by adding X+${res.bounds.left} and Y+${res.bounds.top}.`
        : '';
    context.addToast?.(`Captured target: ${res.target}`, 'info');
    return {
        toolType: 'virtual_vision',
        args,
        textContent: `Captured targeted vision (${res.target}) and attached to visual input.${boundsDesc}`,
        displayReplacement: `[👁️ Vision: ${res.target}]`
    };
}

// ─── Virtual Input Tool (Mouse & Keyboard) ──────────────────────────

async function executeVirtualInput(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase();
    if (!action) {
        return helpResult('virtual_input', 'action="move|click|type|press|scroll|screen_size", x=0, y=0, text="...", key="..."', 'control host mouse and keyboard');
    }
    const x = pArgs.getNumber(1, 'x');
    const y = pArgs.getNumber(2, 'y');
    const text = pArgs.get(1, 'text', 'content');
    const key = pArgs.get(1, 'key', 'button_name');
    const button = (pArgs.get(1, 'button')?.toLowerCase() || 'left') as 'left' | 'right' | 'middle';
    const modifier = pArgs.get(2, 'modifier', 'mod');
    const double = pArgs.getBoolean(2, 'double');

    const res = await sendVirtualInput({ action: action as any, x, y, text, key, button, modifier, double });
    if (!res.success) {
        return { toolType: 'virtual_input', args, textContent: `[Error: ${res.error || 'Input simulation failed'}]`, displayReplacement: '[❌ Input failed]' };
    }
    if (action === 'screen_size') {
        return { toolType: 'virtual_input', args, textContent: `Screen Resolution: ${res.width}x${res.height}`, displayReplacement: `[🖥️ Display: ${res.width}x${res.height}]` };
    }
    if (action === 'get_position') {
        return { toolType: 'virtual_input', args, textContent: `Current Mouse Position: (${res.x}, ${res.y})`, displayReplacement: `[🖱️ Cursor: (${res.x}, ${res.y})]` };
    }
    context.addToast?.(`Input executed: ${res.message}`, 'info');
    return { toolType: 'virtual_input', args, textContent: res.message || 'Action executed successfully.', displayReplacement: `[🖱️ ${action.toUpperCase()}]` };
}

// ─── Virtual Controller Tool (Xbox 360 / ViGEm) ─────────────────────

async function executeVirtualController(args: string, _nextMessage: BaseMessage, _interactionData: InteractionData, context: ToolExecutionContext): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const rawFirst = pArgs.get(0, 'action', 'command')?.toLowerCase();
    const BUTTON_SET = new Set([
        'a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'l1', 'r1', 'l2', 'r2', 'l3', 'r3',
        'ls', 'rs', 'start', 'back', 'select', 'menu', 'guide', 'home',
        'up', 'down', 'left', 'right', 'dpad_up', 'dpad_down', 'dpad_left', 'dpad_right'
    ]);

    let action = 'tap';
    let button: string | undefined;
    let stick: 'left' | 'right' = 'left';
    let trigger: 'left' | 'right' = 'right';
    let x: number | undefined;
    let y: number | undefined;
    let value: number | undefined;
    const durationMs = pArgs.getNumber(-1, 'durationms', 'duration', 'time', 'ms');

    if (pArgs.isJson) {
        action = rawFirst || 'tap';
        button = pArgs.get(-1, 'button', 'btn', 'key')?.toUpperCase();
        const stickRaw = pArgs.get(-1, 'stick', 'side')?.toLowerCase();
        if (stickRaw === 'left' || stickRaw === 'right') stick = stickRaw;
        const trigRaw = pArgs.get(-1, 'trigger', 'side')?.toLowerCase();
        if (trigRaw === 'left' || trigRaw === 'right') trigger = trigRaw;
        x = pArgs.getNumber(-1, 'x');
        y = pArgs.getNumber(-1, 'y');
        value = pArgs.getNumber(-1, 'value', 'val');
    } else if (rawFirst && BUTTON_SET.has(rawFirst) && pArgs.positional.length === 1 && Object.keys(pArgs.kwargs).length === 0) {
        action = 'tap';
        button = rawFirst.toUpperCase();
    } else if (rawFirst === 'stick') {
        action = 'stick';
        const arg1 = pArgs.get(1, 'stick', 'side')?.toLowerCase();
        if (arg1 === 'left' || arg1 === 'right') {
            stick = arg1;
            x = pArgs.getNumber(2, 'x');
            y = pArgs.getNumber(3, 'y');
        } else {
            stick = (pArgs.kwargs['stick']?.toLowerCase() === 'right') ? 'right' : 'left';
            x = pArgs.getNumber(1, 'x');
            y = pArgs.getNumber(2, 'y');
        }
    } else if (rawFirst === 'trigger') {
        action = 'trigger';
        const arg1 = pArgs.get(1, 'trigger', 'side')?.toLowerCase();
        if (arg1 === 'left' || arg1 === 'right') {
            trigger = arg1;
            value = pArgs.getNumber(2, 'value', 'val');
        } else {
            trigger = (pArgs.kwargs['trigger']?.toLowerCase() === 'left') ? 'left' : 'right';
            value = pArgs.getNumber(1, 'value', 'val');
        }
    } else if (rawFirst === 'reset' || rawFirst === 'status') {
        action = rawFirst;
    } else {
        action = rawFirst || 'tap';
        button = (pArgs.get(1, 'button', 'btn', 'key') || pArgs.kwargs['button'])?.toUpperCase();
    }

    if (!rawFirst && !button) {
        return helpResult('virtual_controller', 'action="tap|press|release|stick|trigger|reset", button="A", x=0.0, y=0.0, value=1.0', 'control host virtual Xbox 360 gamepad');
    }

    const res = await sendVirtualController({ action: action as any, button, stick, x, y, trigger, value, durationMs });
    if (!res.success) {
        return { toolType: 'virtual_controller', args, textContent: `[Error: ${res.error || 'Virtual controller action failed'}]`, displayReplacement: '[❌ Controller failed]' };
    }
    const label = action === 'stick' ? `STICK ${stick.toUpperCase()} (${x ?? 0}, ${y ?? 0})`
        : action === 'trigger' ? `TRIGGER ${trigger.toUpperCase()} (${value ?? 1.0})`
        : button ? `${action.toUpperCase()} ${button}` : action.toUpperCase();
    context.addToast?.(`Gamepad: ${label}`, 'info');
    return { toolType: 'virtual_controller', args, textContent: res.message || `Controller action ${label} executed successfully.`, displayReplacement: `[🎮 ${label}]` };
}

// ─── Hardware Control ───────────────────────────────────────────────

async function executeHardwareControl(args: string): Promise<ToolResult> {
    const pArgs = parsePythonArgs(args);
    const action = pArgs.get(0, 'action', 'command')?.toLowerCase() || 'list';
    const port = pArgs.get(1, 'port', 'path');
    const command = pArgs.get(2, 'command', 'cmd') || (!pArgs.isJson ? pArgs.positional.slice(2).join(' ') : undefined);

    if (action === 'list') {
        const res = await getHardwarePorts();
        if (!res.ports || res.ports.length === 0) return { toolType: 'hardware_control', args, textContent: 'No connected serial ports found.', displayReplacement: '[🔌 No ports]' };
        const list = res.ports.map((p: any) => `${p.path} (${p.manufacturer || 'Generic'})`).join(', ');
        return { toolType: 'hardware_control', args, textContent: `Available Ports: ${list}`, displayReplacement: `[🔌 ${res.ports.length} port(s)]` };
    }
    if (action === 'send') {
        if (!port || !command) return { toolType: 'hardware_control', args, textContent: '[Error: port and command required]', displayReplacement: '[Error: Missing args]' };
        const res = await sendHardwareCommand(port, command);
        if (!res.success) return { toolType: 'hardware_control', args, textContent: `[Error: ${res.error}]`, displayReplacement: '[❌ Hardware error]' };
        return { toolType: 'hardware_control', args, textContent: `Sent "${command}" to ${port}`, displayReplacement: `[🔌 Sent to ${port}]` };
    }
    return helpResult('hardware_control', 'action="list|send", port="...", command="..."', 'communicate with external USB/serial hardware');
}

export function processPendingToolActions(
    data: InteractionData,
    options?: { onToast?: (msg: string, type: 'success' | 'error' | 'info') => void }
): InteractionData {
    const history = getGlobalMessageHistory(data);
    const messagesWithPending = history.filter(m =>
        m.pendingToolActions &&
        m.pendingToolActions.some(a => a.type !== 'past_time_travel' && a.type !== 'future_time_travel')
    );
    if (messagesWithPending.length === 0) return data;

    const allCharacters = useEntitiesStore.getState().allCharacters;
    let updatedData: InteractionData = {
        ...data,
        interactionHistories: { ...data.interactionHistories },
        locationHistory: [...(data.locationHistory || [])],
        transportHistory: [...(data.transportHistory || [])],
    };
    let changed = false;

    const findPrevMsg = (d: InteractionData, charIdOrKey: string, explicitTimelineId?: number) => {
        const parsed = parseCharacterTimelineKey(charIdOrKey);
        const char = allCharacters.find(c => c.id === parsed.characterId) || d.participants.find(p => p.id === parsed.characterId);
        if (!char) return null;
        const resolvedTimeline = explicitTimelineId !== undefined
            ? explicitTimelineId
            : (parsed.explicitBaseTimeline ? undefined : parsed.timelineId);
        const hasTimelineArgument = explicitTimelineId !== undefined || parsed.explicitBaseTimeline || parsed.timelineId !== undefined;
        const latest = hasTimelineArgument
            ? findLatestMessage(d, char, undefined, resolvedTimeline)
            : findLatestMessage(d, char);
        return latest?.message || null;
    };

    let sequenceTime = Date.now();
    let currentLastMessageId = history.length > 0 ? history[history.length - 1].id : null;

    for (const targetMsg of messagesWithPending) {
        const actions = targetMsg.pendingToolActions!;
        const keptTimeTravelActions = actions.filter(
            a => a.type === 'past_time_travel' || a.type === 'future_time_travel'
        );

        for (const action of actions) {
            if (action.type === 'past_time_travel' || action.type === 'future_time_travel') {
                continue;
            }
            sequenceTime++;
            switch (action.type as string) {
                case 'move': {
                    const destLocId = action.payload.destinationLocationId;
                    const destLocName = action.payload.destinationLocationName || destLocId;
                    const isQuietLeave = action.payload.quietLeave === 'true';
                    const isQuietEnter = action.payload.quietEnter === 'true';

                    if (destLocId) {
                        const prevMsg = findPrevMsg(updatedData, targetMsg.character.id, targetMsg.timelineId);
                        let updatedActionStamina = prevMsg?.remainingActionStamina;
                        if (updatedActionStamina !== undefined) {
                            const currentLocId = getCurrentLocation(updatedData, targetMsg.character, targetMsg.timelineId)?.id;
                            if (currentLocId && currentLocId !== destLocId && updatedData.locations) {
                                const movementCost = computeMovementCost(currentLocId, destLocId, updatedData.locations);
                                updatedActionStamina = Math.max(0, updatedActionStamina - movementCost);
                            }
                        }

                        if (!updatedData.interactionHistories[destLocId]) {
                            updatedData.interactionHistories[destLocId] = [];
                        }
                        const moveMsg = createMessage(targetMsg.character, {
                            ...(isQuietEnter ? {} : { textContent: `[Entered "${destLocName}"]` }),
                            remainingActionStamina: updatedActionStamina,
                            timelineId: targetMsg.timelineId,
                            timestamp: sequenceTime,
                            parentMessageId: currentLastMessageId,
                            previousMessage: prevMsg,
                            interactionData: updatedData,
                        });
                        currentLastMessageId = moveMsg.id;
                        updatedData.interactionHistories[destLocId] = [...updatedData.interactionHistories[destLocId], moveMsg];
                        changed = true;

                        if (!isQuietLeave && !isQuietEnter) {
                            options?.onToast?.(`🚶 ${targetMsg.character.name} moved to ${destLocName}.`, 'info');
                        } else if (!isQuietLeave) {
                            options?.onToast?.(`🚶 ${targetMsg.character.name} left.`, 'info');
                        }
                    }
                    break;
                }
                case 'transport': {
                    const transportId = action.payload.transportId;
                    const destLocId = action.payload.destinationLocationId;
                    const destLocName = action.payload.destinationLocationName || destLocId;
                    const isQuietLeave = action.payload.quietLeave === 'true';
                    const isQuietEnter = action.payload.quietEnter === 'true';
                    const passengerIdList = (action.payload.passengerIds || '')
                        .split(',')
                        .map(s => s.trim())
                        .filter(Boolean);

                    const pullingTransport = (updatedData.transports || []).find(t => t.id === transportId);
                    if (!pullingTransport || !destLocId) break;

                    const originLocId = getTransportCurrentLocationId(updatedData, pullingTransport.id) ||
                        getCurrentLocation(updatedData, targetMsg.character, targetMsg.timelineId)?.id;
                    const distanceKm = (originLocId && originLocId !== destLocId && updatedData.locations)
                        ? computeMovementCost(originLocId, destLocId, updatedData.locations)
                        : 0;

                    const attachedList = getAttachedTransports(updatedData, pullingTransport);
                    const totalEnergyCost = computeTransportEnergyCost(updatedData, pullingTransport, distanceKm);
                    const pullingLiveEnergy = getLiveTransportEnergy(updatedData, pullingTransport, sequenceTime);
                    const nextPullingEnergy = Math.max(0, pullingLiveEnergy - totalEnergyCost);

                    // 1. Move attached transports in exact attachedTransportIds order first
                    for (const attached of attachedList) {
                        sequenceTime++;
                        const prevAttachedMsg = getLatestTransportMessage(updatedData, attached.id);
                        const attachedLiveEnergy = getLiveTransportEnergy(updatedData, attached, sequenceTime);
                        const attachedPhysLocks = getTransportPhysicalLockIds(updatedData, attached.id);
                        const attachedRemLocks = getTransportRemoteLockIds(updatedData, attached.id);
                        const timelineId = targetMsg.timelineId ?? prevAttachedMsg?.timelineId;

                        const attachedTransMsg: TransportMessage = {
                            transportId: attached.id,
                            locationId: destLocId,
                            currentEnergy: attachedLiveEnergy,
                            isLocked: prevAttachedMsg?.isLocked ?? false,
                            physicallockIds: attachedPhysLocks,
                            remotelockIds: attachedRemLocks,
                            attachedTransportIds: prevAttachedMsg?.attachedTransportIds ? [...prevAttachedMsg.attachedTransportIds] : [],
                            ...(timelineId !== undefined ? { timelineId } : {}),
                            firstCreatedTimestamp: sequenceTime,
                            lastUpdatedTimestamp: sequenceTime,
                        };
                        updatedData.transportHistory = [...(updatedData.transportHistory || []), attachedTransMsg];
                    }

                    // 2. Move pulling transport to destination with deducted energy
                    sequenceTime++;
                    const prevPullingMsg = getLatestTransportMessage(updatedData, pullingTransport.id);
                    const pullingPhysLocks = getTransportPhysicalLockIds(updatedData, pullingTransport.id);
                    const pullingRemLocks = getTransportRemoteLockIds(updatedData, pullingTransport.id);
                    const pullingTimelineId = targetMsg.timelineId ?? prevPullingMsg?.timelineId;

                    const pullingTransMsg: TransportMessage = {
                        transportId: pullingTransport.id,
                        locationId: destLocId,
                        currentEnergy: nextPullingEnergy,
                        isLocked: prevPullingMsg?.isLocked ?? false,
                        physicallockIds: pullingPhysLocks,
                        remotelockIds: pullingRemLocks,
                        attachedTransportIds: prevPullingMsg?.attachedTransportIds ? [...prevPullingMsg.attachedTransportIds] : [],
                        ...(pullingTimelineId !== undefined ? { timelineId: pullingTimelineId } : {}),
                        firstCreatedTimestamp: sequenceTime,
                        lastUpdatedTimestamp: sequenceTime,
                    };
                    updatedData.transportHistory = [...(updatedData.transportHistory || []), pullingTransMsg];

                    if (!updatedData.interactionHistories[destLocId]) {
                        updatedData.interactionHistories[destLocId] = [];
                    }

                    // 3. Move driver & deduct reduced action stamina
                    sequenceTime++;
                    const prevDriverMsg = findPrevMsg(updatedData, targetMsg.character.id, targetMsg.timelineId);
                    let driverActionStamina = prevDriverMsg?.remainingActionStamina;
                    if (driverActionStamina !== undefined && distanceKm > 0) {
                        const reductionMult = pullingTransport.actionStaminaConsumptionReductionMultiplier ?? 0.5;
                        const driverStaminaCost = distanceKm * Math.max(0, reductionMult);
                        driverActionStamina = Math.max(0, driverActionStamina - driverStaminaCost);
                    }

                    const driverMoveMsg = createMessage(targetMsg.character, {
                        ...(isQuietEnter ? {} : { textContent: `[Arrived at "${destLocName}" in "${pullingTransport.name}"]` }),
                        remainingActionStamina: driverActionStamina,
                        timelineId: targetMsg.timelineId,
                        timestamp: sequenceTime,
                        parentMessageId: currentLastMessageId,
                        previousMessage: prevDriverMsg,
                        interactionData: updatedData,
                    });
                    currentLastMessageId = driverMoveMsg.id;
                    updatedData.interactionHistories[destLocId] = [...updatedData.interactionHistories[destLocId], driverMoveMsg];

                    // 4. Move passengers & recover their action stamina (0 stamina cost)
                    const passengerRegenMult = Math.max(0, pullingTransport.actionStaminaRegenerationRateMultiplier ?? 1);
                    for (const rawPassengerKey of passengerIdList) {
                        const parsedPassenger = parseCharacterTimelineKey(rawPassengerKey);
                        const passengerChar = (updatedData.participants || []).find(p => p.id === parsedPassenger.characterId) ||
                            allCharacters.find(c => c.id === parsedPassenger.characterId);
                        if (!passengerChar) continue;

                        sequenceTime++;
                        const prevPassengerMsg = findPrevMsg(updatedData, rawPassengerKey);
                        const passengerTimelineId = parsedPassenger.explicitBaseTimeline
                            ? undefined
                            : (parsedPassenger.timelineId ?? prevPassengerMsg?.timelineId);
                        const maxActionStamina = getEffectiveMaximumActionStamina(passengerChar, updatedData.profile);
                        let passengerActionStamina = prevPassengerMsg?.remainingActionStamina ?? maxActionStamina;
                        if (passengerActionStamina !== undefined && distanceKm > 0) {
                            const recovered = distanceKm * passengerRegenMult;
                            passengerActionStamina = Math.min(maxActionStamina, passengerActionStamina + recovered);
                        }

                        const passengerMoveMsg = createMessage(passengerChar, {
                            ...(isQuietEnter ? {} : { textContent: `[Arrived at "${destLocName}" as a passenger in "${pullingTransport.name}"]` }),
                            remainingActionStamina: passengerActionStamina,
                            timelineId: passengerTimelineId,
                            timestamp: sequenceTime,
                            parentMessageId: currentLastMessageId,
                            previousMessage: prevPassengerMsg,
                            interactionData: updatedData,
                        });
                        currentLastMessageId = passengerMoveMsg.id;
                        updatedData.interactionHistories[destLocId] = [...updatedData.interactionHistories[destLocId], passengerMoveMsg];
                    }

                    changed = true;
                    if (!isQuietLeave && !isQuietEnter) {
                        options?.onToast?.(`🛞 ${targetMsg.character.name} traveled to ${destLocName} in ${pullingTransport.name}.`, 'info');
                    } else if (!isQuietLeave) {
                        options?.onToast?.(`🛞 ${targetMsg.character.name} departed in ${pullingTransport.name}.`, 'info');
                    }
                    break;
                }
                case 'teleport': {
                    const destLocId = action.payload.destinationLocationId;
                    const destLocName = action.payload.destinationLocationName || destLocId;
                    const isQuietLeave = action.payload.quietLeave === 'true';
                    const isQuietEnter = action.payload.quietEnter === 'true';

                    if (destLocId) {
                        const prevMsg = findPrevMsg(updatedData, targetMsg.character.id, targetMsg.timelineId);
                        if (!updatedData.interactionHistories[destLocId]) {
                            updatedData.interactionHistories[destLocId] = [];
                        }
                        const teleportMsg = createMessage(targetMsg.character, {
                            ...(isQuietEnter ? {} : { textContent: `[Entered "${destLocName}"]` }),
                            timelineId: targetMsg.timelineId,
                            timestamp: sequenceTime,
                            parentMessageId: currentLastMessageId,
                            previousMessage: prevMsg,
                            interactionData: updatedData,
                        });
                        currentLastMessageId = teleportMsg.id;
                        updatedData.interactionHistories[destLocId] = [...updatedData.interactionHistories[destLocId], teleportMsg];
                        changed = true;

                        if (!isQuietLeave && !isQuietEnter) {
                            options?.onToast?.(`⚡ ${targetMsg.character.name} teleported to ${destLocName}.`, 'info');
                        } else if (!isQuietLeave) {
                            options?.onToast?.(`⚡ ${targetMsg.character.name} vanished.`, 'info');
                        }
                    }
                    break;
                }
                case 'whisper': {
                    const targetIds = action.payload.targetCharacterIds
                        .split(',')
                        .map(id => parseCharacterTimelineKey(id).characterId)
                        .filter(Boolean);
                    const text = action.payload.text;
                    const senderLatest = findLatestMessage(updatedData, targetMsg.character, undefined, targetMsg.timelineId);
                    const locId = senderLatest?.locationId || 'global';
                    const prevMsg = findPrevMsg(updatedData, targetMsg.character.id, targetMsg.timelineId);
                    const whisperMsg = createMessage(targetMsg.character, {
                        textContent: text,
                        targetCharacterIds: targetIds,
                        timelineId: targetMsg.timelineId,
                        timestamp: sequenceTime,
                        parentMessageId: currentLastMessageId,
                        previousMessage: prevMsg,
                        interactionData: updatedData,
                    });
                    currentLastMessageId = whisperMsg.id;
                    if (!updatedData.interactionHistories[locId]) updatedData.interactionHistories[locId] = [];
                    updatedData.interactionHistories[locId] = [...updatedData.interactionHistories[locId], whisperMsg];
                    updatedData = { ...updatedData, lastUpdatedTimestamp: sequenceTime };
                    changed = true;
                    break;
                }
                case 'invite': {
                    const rawCharKey = action.payload.characterId;
                    const parsedInvite = parseCharacterTimelineKey(rawCharKey);
                    let invitedChar = (updatedData.participants || []).find(p => p.id === parsedInvite.characterId);
                    if (!invitedChar) invitedChar = allCharacters.find(c => c.id === parsedInvite.characterId);
                    if (invitedChar) {
                        const charToInvite = invitedChar;
                        const inviterLoc = getCurrentLocation(updatedData, targetMsg.character, targetMsg.timelineId);
                        const currentLocId = inviterLoc?.id;
                        const prevInvitedMsg = findPrevMsg(updatedData, rawCharKey);
                        const invitedTimelineId = parsedInvite.explicitBaseTimeline
                            ? undefined
                            : (parsedInvite.timelineId ?? prevInvitedMsg?.timelineId);
                        const inviteMsg = createMessage(charToInvite, {
                            timelineId: invitedTimelineId,
                            timestamp: sequenceTime,
                            parentMessageId: currentLastMessageId,
                            previousMessage: prevInvitedMsg,
                            interactionData: updatedData,
                        });
                        currentLastMessageId = inviteMsg.id;
                        if (currentLocId) {
                            if (!updatedData.interactionHistories[currentLocId]) updatedData.interactionHistories[currentLocId] = [];
                            updatedData.interactionHistories[currentLocId] = [...updatedData.interactionHistories[currentLocId], inviteMsg];
                        }
                        const isAlreadyPart = (updatedData.participants || []).some(p => p.id === charToInvite.id);
                        const newParticipants = isAlreadyPart ? (updatedData.participants || []) : [...(updatedData.participants || []), { ...charToInvite }];
                        updatedData = { ...updatedData, participants: newParticipants, lastUpdatedTimestamp: sequenceTime };
                        changed = true;
                        options?.onToast?.(`📨 ${action.payload.characterName} arrived.`, 'info');
                    }
                    break;
                }
                case 'kick': {
                    const rawCharKey = action.payload.characterId;
                    const parsedKick = parseCharacterTimelineKey(rawCharKey);
                    const sessionParticipants = updatedData.participants || [];
                    const kickedChar = sessionParticipants.find(p => p.id === parsedKick.characterId);
                    const isQuietLeave = action.payload.quietLeave === 'true';
                    const isQuietEnter = action.payload.quietEnter === 'true';

                    if (kickedChar) {
                        const destLocId = action.payload.destinationLocationId;
                        const destLocName = action.payload.destinationLocationName || destLocId;
                        const prevKickedMsg = findPrevMsg(updatedData, rawCharKey);
                        const kickedTimelineId = parsedKick.explicitBaseTimeline
                            ? undefined
                            : (parsedKick.timelineId ?? prevKickedMsg?.timelineId);
                        if (destLocId) {
                            if (!updatedData.interactionHistories[destLocId]) {
                                updatedData.interactionHistories[destLocId] = [];
                            }
                            const kickMsg = createMessage(kickedChar, {
                                ...(isQuietEnter ? {} : { textContent: `[Entered "${destLocName}"]` }),
                                timelineId: kickedTimelineId,
                                timestamp: sequenceTime,
                                parentMessageId: currentLastMessageId,
                                previousMessage: prevKickedMsg,
                                interactionData: updatedData,
                            });
                            currentLastMessageId = kickMsg.id;
                            updatedData.interactionHistories[destLocId] = [...updatedData.interactionHistories[destLocId], kickMsg];
                        }
                        updatedData = { ...updatedData, lastUpdatedTimestamp: sequenceTime };
                        changed = true;

                        if (!isQuietLeave && !isQuietEnter) {
                            options?.onToast?.(`👢 ${action.payload.characterName} kicked to ${destLocName}.`, 'info');
                        } else if (!isQuietLeave) {
                            options?.onToast?.(`👢 ${action.payload.characterName} was kicked out.`, 'info');
                        }
                    }
                    break;
                }
                case 'summon': {
                    const { characterId: charId } = parseCharacterTimelineKey(action.payload.characterId);
                    const sessionParticipants = updatedData.participants || [];
                    if (sessionParticipants.some(p => p.id === charId)) break;
                    const realCharacter = allCharacters.find(c => c.id === charId);
                    if (!realCharacter) { options?.onToast?.(`⚠️ Cannot summon "${action.payload.characterName}": not found.`, 'error'); break; }
                    updatedData = { ...updatedData, participants: [...sessionParticipants, { ...realCharacter }], lastUpdatedTimestamp: sequenceTime };
                    changed = true;
                    options?.onToast?.(`✨ ${realCharacter.name} joined.`, 'info');
                    break;
                }
                case 'unsummon': {
                    const { characterId: charId } = parseCharacterTimelineKey(action.payload.characterId);
                    const sessionParticipants = updatedData.participants || [];
                    const existingChar = sessionParticipants.find(p => p.id === charId);
                    if (!existingChar) {
                        options?.onToast?.(`⚠️ Cannot unsummon "${action.payload.characterName}": not in session.`, 'error');
                        break;
                    }
                    if (updatedData.protagonistIds?.includes(charId)) {
                        options?.onToast?.(`⚠️ Cannot unsummon session protagonist "${existingChar.name}".`, 'error');
                        break;
                    }
                    updatedData = {
                        ...updatedData,
                        participants: sessionParticipants.filter(p => p.id !== charId),
                        lastUpdatedTimestamp: sequenceTime
                    };
                    changed = true;
                    options?.onToast?.(`💨 ${existingChar.name} was unsummoned.`, 'info');
                    break;
                }
                case 'lock_location':
                case 'unlock_location': {
                    const locId = action.payload.locationId;
                    if (!locId) break;
                    const appliedAt = action.payload.appliedAt ? Number(action.payload.appliedAt) : undefined;
                    const prevLocMsg = getLatestLocationMessage(updatedData, locId);
                    const targetIsLocked = action.type === 'lock_location';

                    if (
                        prevLocMsg &&
                        ((appliedAt !== undefined && prevLocMsg.firstCreatedTimestamp >= appliedAt) ||
                            prevLocMsg.isLocked === targetIsLocked)
                    ) {
                        updatedData = { ...updatedData, lastUpdatedTimestamp: sequenceTime };
                        changed = true;
                        break;
                    }

                    const physicallockIds = getLocationPhysicalLockIds(updatedData, locId);
                    const remotelockIds = getLocationRemoteLockIds(updatedData, locId);
                    const timelineId = targetMsg.timelineId ?? prevLocMsg?.timelineId;
                    const locMsg: LocationMessage = {
                        locationId: locId,
                        isLocked: targetIsLocked,
                        physicallockIds,
                        remotelockIds,
                        ...(timelineId !== undefined ? { timelineId } : {}),
                        firstCreatedTimestamp: sequenceTime,
                        lastUpdatedTimestamp: sequenceTime,
                    };
                    updatedData.locationHistory = [...updatedData.locationHistory, locMsg];
                    updatedData = { ...updatedData, lastUpdatedTimestamp: sequenceTime };
                    changed = true;
                    break;
                }
                case 'lock_transport':
                case 'unlock_transport': {
                    const transportId = action.payload.transportId;
                    if (!transportId) break;
                    const transportObj = (updatedData.transports || []).find(t => t.id === transportId);
                    if (!transportObj) break;
                    const appliedAt = action.payload.appliedAt ? Number(action.payload.appliedAt) : undefined;
                    const prevTransMsg = getLatestTransportMessage(updatedData, transportId);
                    const targetIsLocked = (action.type as string) === 'lock_transport';

                    if (
                        prevTransMsg &&
                        ((appliedAt !== undefined && prevTransMsg.firstCreatedTimestamp >= appliedAt) ||
                            prevTransMsg.isLocked === targetIsLocked)
                    ) {
                        updatedData = { ...updatedData, lastUpdatedTimestamp: sequenceTime };
                        changed = true;
                        break;
                    }

                    const tLocId = prevTransMsg?.locationId || getCurrentLocation(updatedData, targetMsg.character, targetMsg.timelineId)?.id || 'global';
                    const liveEnergy = getLiveTransportEnergy(updatedData, transportObj, sequenceTime);
                    const physicallockIds = getTransportPhysicalLockIds(updatedData, transportId);
                    const remotelockIds = getTransportRemoteLockIds(updatedData, transportId);
                    const timelineId = targetMsg.timelineId ?? prevTransMsg?.timelineId;
                    const transMsg: TransportMessage = {
                        transportId,
                        locationId: tLocId,
                        currentEnergy: liveEnergy,
                        isLocked: targetIsLocked,
                        physicallockIds,
                        remotelockIds,
                        attachedTransportIds: prevTransMsg?.attachedTransportIds ? [...prevTransMsg.attachedTransportIds] : [],
                        ...(timelineId !== undefined ? { timelineId } : {}),
                        firstCreatedTimestamp: sequenceTime,
                        lastUpdatedTimestamp: sequenceTime,
                    };
                    updatedData.transportHistory = [...(updatedData.transportHistory || []), transMsg];
                    updatedData = { ...updatedData, lastUpdatedTimestamp: sequenceTime };
                    changed = true;
                    break;
                }
                case 'administrator_switch_model':
                    options?.onToast?.(`🔧 Switched to "${action.payload.modelName}".`, 'info');
                    break;
                case 'administrator_toggle_account': {
                    const curId = useChatStore.getState().currentAccountId;
                    const nextId = curId === action.payload.accountId ? null : action.payload.accountId;
                    useChatStore.getState().setCurrentAccountId(nextId);
                    options?.onToast?.(`🔑 Toggled account "${action.payload.accountId}".`, 'info');
                    break;
                }
                case 'administrator_join_session': options?.onToast?.(`👥 Join session "${action.payload.sessionId}" requested.`, 'info'); break;
                case 'administrator_leave_session': options?.onToast?.(`👥 Leave session requested.`, 'info'); break;
                case 'administrator_accept_join': options?.onToast?.(`👥 Accept join for "${action.payload.accountId}" requested.`, 'info'); break;
                case 'administrator_reject_join': options?.onToast?.(`👥 Reject join for "${action.payload.accountId}" requested.`, 'info'); break;
                case 'administrator_edit_entity':
                case 'administrator_add_to_entity_folder':
                case 'administrator_remove_from_entity_folder':
                case 'creator':
                case 'destroyer':
                    break;
            }
        }

        for (const [locId, msgs] of Object.entries(updatedData.interactionHistories)) {
            const targetMsgIdx = msgs.findIndex(m => m.id === targetMsg.id);
            if (targetMsgIdx !== -1) {
                const cleanedMsg = { ...msgs[targetMsgIdx] } as ChatMessage | ToolMessage | WhisperMessage;
                if (keptTimeTravelActions.length > 0) {
                    cleanedMsg.pendingToolActions = keptTimeTravelActions;
                } else {
                    delete cleanedMsg.pendingToolActions;
                }
                updatedData.interactionHistories[locId] = [...msgs];
                updatedData.interactionHistories[locId][targetMsgIdx] = cleanedMsg;
                changed = true;
                break;
            }
        }
    }

    if (!changed) return data;
    return { ...updatedData, lastUpdatedTimestamp: sequenceTime };
}

export interface FutureTimeTravelPendingDescriptor {
    traveler: Character;
    travelerTimelineId: number | undefined;
    departureMessageId: string;
    departureTimestamp: number;
    locationId: string;
    turns: number;
    transportId?: string;
    transportName?: string;
    passengers: { character: Character; timelineId: number | undefined; departureMessageId: string }[];
    quietLeave: boolean;
    quietEnter: boolean;
}

export interface TimeTravelActionOutcome {
    interactionData: InteractionData;
    branchedToNewSession: boolean;
    futureTimeTravelRequests: FutureTimeTravelPendingDescriptor[];
}

/**
 * Processes pending `past_time_travel` (branch & rewind) and `future_time_travel` (departure phase)
 * actions after saving the pre-jump state.
 */
export async function processTimeTravelPendingActions(
    data: InteractionData,
    options?: { onToast?: (msg: string, type: 'success' | 'error' | 'info') => void }
): Promise<TimeTravelActionOutcome> {
    const history = getGlobalMessageHistory(data);
    const messagesWithTimeTravel = history.filter(m =>
        m.pendingToolActions?.some(a => a.type === 'past_time_travel' || a.type === 'future_time_travel')
    );

    if (messagesWithTimeTravel.length === 0) {
        return { interactionData: data, branchedToNewSession: false, futureTimeTravelRequests: [] };
    }

    const allCharacters = useEntitiesStore.getState().allCharacters;
    let workingData: InteractionData = {
        ...data,
        interactionHistories: { ...data.interactionHistories },
        locationHistory: [...(data.locationHistory || [])],
        transportHistory: [...(data.transportHistory || [])],
    };
    let branchedToNewSession = false;
    const futureTimeTravelRequests: FutureTimeTravelPendingDescriptor[] = [];

    for (const triggerMsg of messagesWithTimeTravel) {
        const actions = triggerMsg.pendingToolActions || [];
        const remainingActions = actions.filter(
            a => a.type !== 'past_time_travel' && a.type !== 'future_time_travel'
        );

        // Strip time-travel pending actions from the trigger message first before saving/branching
        for (const [locId, msgs] of Object.entries(workingData.interactionHistories)) {
            const idx = msgs.findIndex(m => m.id === triggerMsg.id);
            if (idx !== -1) {
                const copy = { ...msgs[idx] };
                if (remainingActions.length > 0) {
                    copy.pendingToolActions = remainingActions;
                } else {
                    delete copy.pendingToolActions;
                }
                workingData.interactionHistories[locId] = [...msgs];
                workingData.interactionHistories[locId][idx] = copy;
                break;
            }
        }

        for (const action of actions) {
            if (action.type === 'past_time_travel') {
                const targetMessageId = action.payload.targetMessageId;
                const targetInfo = getMessageById(workingData, targetMessageId);
                if (!targetInfo) continue;

                const isQuietLeave = action.payload.quietLeave === 'true';
                const isQuietEnter = action.payload.quietEnter === 'true';
                const transportId = action.payload.transportId;
                const passengerIds = (action.payload.passengerIds || '')
                    .split(',')
                    .map(s => s.trim())
                    .filter(Boolean);

                const traveler = triggerMsg.character;
                const preJumpTravelerTimelineId = normalizeTimelineId(triggerMsg.timelineId);
                const nextTravelerTimelineId = (preJumpTravelerTimelineId ?? 0) + 1;

                // Capture pre-jump passenger states before branching rewinds the history
                const passengerSnapshots = passengerIds
                    .map(rawPid => {
                        const parsed = parseCharacterTimelineKey(rawPid);
                        const pChar = workingData.participants.find(p => p.id === parsed.characterId) || allCharacters.find(c => c.id === parsed.characterId);
                        if (!pChar) return null;
                        const hasExplicitTimeline = parsed.explicitBaseTimeline || parsed.timelineId !== undefined;
                        const pLatest = hasExplicitTimeline
                            ? findLatestMessage(workingData, pChar, undefined, parsed.explicitBaseTimeline ? undefined : parsed.timelineId)?.message
                            : findLatestMessage(workingData, pChar)?.message;
                        const preTimelineId = hasExplicitTimeline
                            ? (parsed.explicitBaseTimeline ? undefined : parsed.timelineId)
                            : normalizeTimelineId(pLatest?.timelineId);
                        return {
                            character: pChar,
                            preJumpMessage: pLatest ?? null,
                            nextTimelineId: (preTimelineId ?? 0) + 1,
                        };
                    })
                    .filter((x): x is NonNullable<typeof x> => x !== null);

                // Save current session to storage & register in memory BEFORE branching
                // so the branched session does NOT contain the arrival message before branching
                // and parentMessageId links back into the pre-jump session resolve 100% verbatim!
                await saveRawInteractionData(workingData);
                registerParentInteractionData(workingData);

                const branchedData = await branchMessage(workingData, targetMessageId);
                const arrivalLocId = targetInfo.locationId || 'global';
                const destLocObj = (branchedData.locations || []).find(l => l.id === arrivalLocId);
                const destLocName = destLocObj?.name || arrivalLocId;

                let sequenceTime = Math.max(Date.now(), targetInfo.message.firstCreatedTimestamp + 1);

                // Check if any non-time-traveling character has messages at this convergence point
                const travelingIds = new Set<string>([traveler.id, ...passengerSnapshots.map(p => p.character.id)]);
                const locMsgsInBranch = branchedData.interactionHistories[arrivalLocId] || [];
                const hasNonTravelerMessages = locMsgsInBranch.some(
                    m => m.messageType !== 'narration' && !travelingIds.has(m.character.id)
                );

                // If traveling with a transport, bring the transport (and any attached transports) into the past
                if (transportId) {
                    const pullingTransport = (branchedData.transports || []).find(t => t.id === transportId);
                    if (pullingTransport) {
                        const attachedList = getAttachedTransports(workingData, pullingTransport);
                        for (const attached of attachedList) {
                            sequenceTime++;
                            const prevAttached = getLatestTransportMessage(workingData, attached.id);
                            const attachedMsg: TransportMessage = {
                                transportId: attached.id,
                                locationId: arrivalLocId,
                                currentEnergy: getLiveTransportEnergy(workingData, attached),
                                isLocked: prevAttached?.isLocked ?? false,
                                physicallockIds: getTransportPhysicalLockIds(workingData, attached.id),
                                remotelockIds: getTransportRemoteLockIds(workingData, attached.id),
                                attachedTransportIds: prevAttached?.attachedTransportIds ? [...prevAttached.attachedTransportIds] : [],
                                timelineId: nextTravelerTimelineId,
                                firstCreatedTimestamp: sequenceTime,
                                lastUpdatedTimestamp: sequenceTime,
                            };
                            branchedData.transportHistory = [...(branchedData.transportHistory || []), attachedMsg];
                        }

                        sequenceTime++;
                        const prevPulling = getLatestTransportMessage(workingData, pullingTransport.id);
                        const pullingMsg: TransportMessage = {
                            transportId: pullingTransport.id,
                            locationId: arrivalLocId,
                            currentEnergy: getLiveTransportEnergy(workingData, pullingTransport),
                            isLocked: prevPulling?.isLocked ?? false,
                            physicallockIds: getTransportPhysicalLockIds(workingData, pullingTransport.id),
                            remotelockIds: getTransportRemoteLockIds(workingData, pullingTransport.id),
                            attachedTransportIds: prevPulling?.attachedTransportIds ? [...prevPulling.attachedTransportIds] : [],
                            timelineId: nextTravelerTimelineId,
                            firstCreatedTimestamp: sequenceTime,
                            lastUpdatedTimestamp: sequenceTime,
                        };
                        branchedData.transportHistory = [...(branchedData.transportHistory || []), pullingMsg];
                    }
                }

                // Inject traveler's arrival message into the branched past session
                sequenceTime++;
                const arrivalMsg = createMessage(traveler, {
                    ...(isQuietEnter
                        ? { messageType: 'interaction' }
                        : { textContent: `[Arrived from the future at "${destLocName}"]` }),
                    isPresent: true,
                    isConverged: hasNonTravelerMessages,
                    timelineId: nextTravelerTimelineId,
                    parentMessageId: triggerMsg.id,
                    previousMessage: triggerMsg,
                    timestamp: sequenceTime,
                    interactionData: branchedData,
                });

                if (!branchedData.interactionHistories[arrivalLocId]) {
                    branchedData.interactionHistories[arrivalLocId] = [];
                }
                branchedData.interactionHistories[arrivalLocId] = [
                    ...branchedData.interactionHistories[arrivalLocId],
                    arrivalMsg,
                ];

                // Inject any co-traveling passengers
                for (const passenger of passengerSnapshots) {
                    sequenceTime++;
                    const pArrivalMsg = createMessage(passenger.character, {
                        ...(isQuietEnter
                            ? { messageType: 'interaction' }
                            : { textContent: `[Arrived from the future at "${destLocName}"]` }),
                        isPresent: true,
                        isConverged: hasNonTravelerMessages,
                        timelineId: passenger.nextTimelineId,
                        parentMessageId: passenger.preJumpMessage?.id ?? targetMessageId,
                        previousMessage: passenger.preJumpMessage,
                        timestamp: sequenceTime,
                        interactionData: branchedData,
                    });
                    branchedData.interactionHistories[arrivalLocId] = [
                        ...branchedData.interactionHistories[arrivalLocId],
                        pArrivalMsg,
                    ];
                }

                branchedData.numberOfMessages = Object.values(branchedData.interactionHistories).reduce(
                    (sum, msgs) => sum + msgs.length,
                    0,
                );
                branchedData.lastUpdatedTimestamp = sequenceTime;

                await saveRawInteractionData(branchedData);
                const entitiesState = useEntitiesStore.getState();
                await entitiesState.saveEntity('interactionData', branchedData as unknown as Entity).catch(() => {});
                try {
                    const freshShells = await loadAllRawInteractionDataShells();
                    const sortedShells = [...freshShells].sort(
                        (a, b) => (b.lastUpdatedTimestamp ?? 0) - (a.lastUpdatedTimestamp ?? 0)
                    );
                    entitiesState.syncEntitiesStore({ allRawInteractionDataShells: sortedShells });
                } catch (e) {
                    console.warn('Failed to refresh interaction data shells after past time travel:', e);
                }

                workingData = branchedData;
                branchedToNewSession = true;

                if (!isQuietLeave && !isQuietEnter) {
                    options?.onToast?.(`⏪ ${traveler.name} traveled back in time to "${destLocName}".`, 'info');
                }
            } else if (action.type === 'future_time_travel') {
                const turns = Math.max(1, Number.parseInt(action.payload.turns || '1', 10) || 1);
                const isQuietLeave = action.payload.quietLeave === 'true';
                const isQuietEnter = action.payload.quietEnter === 'true';
                const transportId = action.payload.transportId;
                const transportName = action.payload.transportName;
                const passengerIds = (action.payload.passengerIds || '')
                    .split(',')
                    .map(s => s.trim())
                    .filter(Boolean);

                const traveler = triggerMsg.character;
                const travelerTimelineId = normalizeTimelineId(triggerMsg.timelineId);
                const currentLocId = getCurrentLocation(workingData, traveler, travelerTimelineId)?.id || 'global';

                let sequenceTime = Date.now();
                const departMsg = createMessage(traveler, {
                    messageType: 'interaction',
                    isPresent: false,
                    timelineId: travelerTimelineId,
                    parentMessageId: triggerMsg.id,
                    previousMessage: triggerMsg,
                    timestamp: sequenceTime,
                    interactionData: workingData,
                });

                if (!workingData.interactionHistories[currentLocId]) {
                    workingData.interactionHistories[currentLocId] = [];
                }
                workingData.interactionHistories[currentLocId] = [
                    ...workingData.interactionHistories[currentLocId],
                    departMsg,
                ];

                const passengerDescriptors: FutureTimeTravelPendingDescriptor['passengers'] = [];
                for (const rawPid of passengerIds) {
                    const parsed = parseCharacterTimelineKey(rawPid);
                    const pChar = workingData.participants.find(p => p.id === parsed.characterId) || allCharacters.find(c => c.id === parsed.characterId);
                    if (!pChar) continue;
                    const hasExplicitTimeline = parsed.explicitBaseTimeline || parsed.timelineId !== undefined;
                    const pLatest = hasExplicitTimeline
                        ? findLatestMessage(workingData, pChar, undefined, parsed.explicitBaseTimeline ? undefined : parsed.timelineId)?.message
                        : findLatestMessage(workingData, pChar)?.message;
                    const pTimelineId = hasExplicitTimeline
                        ? (parsed.explicitBaseTimeline ? undefined : parsed.timelineId)
                        : normalizeTimelineId(pLatest?.timelineId);

                    sequenceTime++;
                    const pDepartMsg = createMessage(pChar, {
                        messageType: 'interaction',
                        isPresent: false,
                        timelineId: pTimelineId,
                        parentMessageId: pLatest?.id ?? triggerMsg.id,
                        previousMessage: pLatest ?? null,
                        timestamp: sequenceTime,
                        interactionData: workingData,
                    });
                    workingData.interactionHistories[currentLocId] = [
                        ...workingData.interactionHistories[currentLocId],
                        pDepartMsg,
                    ];

                    passengerDescriptors.push({
                        character: pChar,
                        timelineId: pTimelineId,
                        departureMessageId: pDepartMsg.id,
                    });
                }

                workingData.numberOfMessages = Object.values(workingData.interactionHistories).reduce(
                    (sum, msgs) => sum + msgs.length,
                    0,
                );
                workingData.lastUpdatedTimestamp = sequenceTime;

                futureTimeTravelRequests.push({
                    traveler,
                    travelerTimelineId,
                    departureMessageId: departMsg.id,
                    departureTimestamp: departMsg.firstCreatedTimestamp,
                    locationId: currentLocId,
                    turns,
                    transportId,
                    transportName,
                    passengers: passengerDescriptors,
                    quietLeave: isQuietLeave,
                    quietEnter: isQuietEnter,
                });
            }
        }
    }

    return {
        interactionData: workingData,
        branchedToNewSession,
        futureTimeTravelRequests,
    };
}

/**
 * Completes a `future_time_travel` jump after the intervening turns have been simulated.
 * Sets `isConverged = true` if and only if a character who did not time travel spoke/acted
 * in that location between the start of the time travel and the end of the time travel.
 */
export function completeFutureTimeTravelArrival(
    data: InteractionData,
    descriptor: FutureTimeTravelPendingDescriptor,
    options?: { onToast?: (msg: string, type: 'success' | 'error' | 'info') => void }
): InteractionData {
    const updatedData: InteractionData = {
        ...data,
        interactionHistories: { ...data.interactionHistories },
        locationHistory: [...(data.locationHistory || [])],
        transportHistory: [...(data.transportHistory || [])],
    };

    const destLocId = descriptor.locationId || 'global';
    const destLocObj = (updatedData.locations || []).find(l => l.id === destLocId);
    const destLocName = destLocObj?.name || destLocId;

    const travelingKeys = new Set<string>([
        getCharacterTimelineKey(descriptor.traveler.id, descriptor.travelerTimelineId),
        ...descriptor.passengers.map(p => getCharacterTimelineKey(p.character.id, p.timelineId)),
    ]);

    const locHistory = updatedData.interactionHistories[destLocId] || [];
    const didNonTravelerSpeakInInterim = locHistory.some(
        m =>
            m.firstCreatedTimestamp > descriptor.departureTimestamp &&
            m.messageType !== 'narration' &&
            !travelingKeys.has(getCharacterTimelineKey(m.character.id, m.timelineId))
    );

    let sequenceTime = Date.now();
    const nextTravelerTimelineId = (descriptor.travelerTimelineId ?? 0) + 1;

    if (descriptor.transportId) {
        const pullingTransport = (updatedData.transports || []).find(t => t.id === descriptor.transportId);
        if (pullingTransport) {
            const attachedList = getAttachedTransports(updatedData, pullingTransport);
            for (const attached of attachedList) {
                sequenceTime++;
                const prevAttached = getLatestTransportMessage(updatedData, attached.id);
                const attachedMsg: TransportMessage = {
                    transportId: attached.id,
                    locationId: destLocId,
                    currentEnergy: prevAttached?.currentEnergy ?? attached.maximumEnergy,
                    isLocked: prevAttached?.isLocked ?? false,
                    physicallockIds: getTransportPhysicalLockIds(updatedData, attached.id),
                    remotelockIds: getTransportRemoteLockIds(updatedData, attached.id),
                    attachedTransportIds: prevAttached?.attachedTransportIds ? [...prevAttached.attachedTransportIds] : [],
                    timelineId: nextTravelerTimelineId,
                    firstCreatedTimestamp: sequenceTime,
                    lastUpdatedTimestamp: sequenceTime,
                };
                updatedData.transportHistory.push(attachedMsg);
            }

            sequenceTime++;
            const prevPulling = getLatestTransportMessage(updatedData, pullingTransport.id);
            const pullingMsg: TransportMessage = {
                transportId: pullingTransport.id,
                locationId: destLocId,
                currentEnergy: prevPulling?.currentEnergy ?? pullingTransport.maximumEnergy,
                isLocked: prevPulling?.isLocked ?? false,
                physicallockIds: getTransportPhysicalLockIds(updatedData, pullingTransport.id),
                remotelockIds: getTransportRemoteLockIds(updatedData, pullingTransport.id),
                attachedTransportIds: prevPulling?.attachedTransportIds ? [...prevPulling.attachedTransportIds] : [],
                timelineId: nextTravelerTimelineId,
                firstCreatedTimestamp: sequenceTime,
                lastUpdatedTimestamp: sequenceTime,
            };
            updatedData.transportHistory.push(pullingMsg);
        }
    }

    sequenceTime++;
    const departureMsg = getMessageById(updatedData, descriptor.departureMessageId)?.message ?? null;
    const arrivalMsg = createMessage(descriptor.traveler, {
        ...(descriptor.quietEnter
            ? { messageType: 'interaction' }
            : { textContent: `[Arrived from the past at "${destLocName}"]` }),
        isPresent: true,
        isConverged: didNonTravelerSpeakInInterim,
        timelineId: nextTravelerTimelineId,
        parentMessageId: descriptor.departureMessageId,
        previousMessage: departureMsg,
        timestamp: sequenceTime,
        interactionData: updatedData,
    });

    if (!updatedData.interactionHistories[destLocId]) {
        updatedData.interactionHistories[destLocId] = [];
    }
    updatedData.interactionHistories[destLocId] = [
        ...updatedData.interactionHistories[destLocId],
        arrivalMsg,
    ];

    for (const passenger of descriptor.passengers) {
        sequenceTime++;
        const pDepartMsg = getMessageById(updatedData, passenger.departureMessageId)?.message ?? null;
        const pArrivalMsg = createMessage(passenger.character, {
            ...(descriptor.quietEnter
                ? { messageType: 'interaction' }
                : { textContent: `[Arrived from the past at "${destLocName}"]` }),
            isPresent: true,
            isConverged: didNonTravelerSpeakInInterim,
            timelineId: (passenger.timelineId ?? 0) + 1,
            parentMessageId: passenger.departureMessageId,
            previousMessage: pDepartMsg,
            timestamp: sequenceTime,
            interactionData: updatedData,
        });
        updatedData.interactionHistories[destLocId] = [
            ...updatedData.interactionHistories[destLocId],
            pArrivalMsg,
        ];
    }

    updatedData.numberOfMessages = Object.values(updatedData.interactionHistories).reduce(
        (sum, msgs) => sum + msgs.length,
        0,
    );
    updatedData.lastUpdatedTimestamp = sequenceTime;

    if (!descriptor.quietLeave && !descriptor.quietEnter) {
        options?.onToast?.(`⏩ ${descriptor.traveler.name} arrived in the future at "${destLocName}".`, 'info');
    }

    return updatedData;
}