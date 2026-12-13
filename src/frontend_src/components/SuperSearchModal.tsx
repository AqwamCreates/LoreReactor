// src/frontend_src/components/SuperSearchModal.tsx

import { useState, useEffect, useMemo, useRef } from 'react';
import type { 
    Character, Memory, 
    ObjectData, ChatMessage, entityType, Entity
} from '../types';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { useChatStore } from '../hooks/useChatStore';
import { localURL } from '../../configurations';
import { entityIcons } from '../dictionaries/icons';
import '../main.css';

export type SearchTabId = 'all' | 'message' | 'memory' | entityType;

export interface SuperSearchModalProps {
    isMultiplayerClient?: boolean;
    onSwitchChat?: (identifier: string) => void;
}

interface ServerMessageResult {
    type: 'message';
    id: string;
    chats: Array<{ chatId: string; chatName: string }>;
    characterId?: string;
    snippet: string;
    timestamp: number;
}

interface FieldMatch {
    field: string;
    text: string;
    snippet: string;
}

interface SearchMatchResult {
    tabId: SearchTabId;
    id: string;
    title: string;
    matches?: FieldMatch[];
    chats?: Array<{ chatId: string; chatName: string }>;
    rawEntity?: any;
    parentEntity?: any;
    isHosterOwned?: boolean;
    isReadOnly?: boolean;
}

const TAB_CONFIG: { id: SearchTabId; label: string; icon: string }[] = [
    { id: 'all', label: 'All', icon: '🔍' },
    { id: 'message', label: 'Messages', icon: '💬' },
    { id: 'interactionData', label: 'Sessions', icon: entityIcons.interactionData },
    { id: 'entityFolder', label: 'Folders', icon: entityIcons.entityFolder },
    { id: 'character', label: 'Characters', icon: entityIcons.character },
    { id: 'context', label: 'Contexts', icon: entityIcons.context },
    { id: 'location', label: 'Locations', icon: entityIcons.location },
    { id: 'promptBlock', label: 'Prompts', icon: entityIcons.promptBlock },
    { id: 'audioTrack', label: 'Audio', icon: entityIcons.audioTrack },
    { id: 'transport', label: 'Transports', icon: entityIcons.transport },
    { id: 'event', label: 'Events', icon: entityIcons.event },
    { id: 'world', label: 'Worlds', icon: entityIcons.world },
    { id: 'languageModel', label: 'Language Models', icon: entityIcons.languageModel },
    { id: 'textToSpeechModel', label: 'Text-To-Speech Models', icon: entityIcons.textToSpeechModel },
    { id: 'speechToTextModel', label: 'Speech-To-Text Models', icon: entityIcons.speechToTextModel },
    { id: 'imageGenerationModel', label: 'Image Models', icon: entityIcons.imageGenerationModel },
    { id: 'videoGenerationModel', label: 'Video Models', icon: entityIcons.videoGenerationModel },
    { id: 'decisionModel', label: 'Decision Models', icon: entityIcons.decisionModel },
    { id: 'tokenSampler', label: 'Token Samplers', icon: entityIcons.tokenSampler },
    { id: 'stopPattern', label: 'Stop Patterns', icon: entityIcons.stopPattern },
    { id: 'summarizer', label: 'Summarizers', icon: entityIcons.summarizer },
    { id: 'retrievalConfiguration', label: 'Retrieval', icon: entityIcons.retrievalConfiguration },
    { id: 'languageModelStrategy', label: 'Language Strategies', icon: entityIcons.languageModelStrategy },
    { id: 'textToSpeechModelStrategy', label: 'Text-To-Speech Strategies', icon: entityIcons.textToSpeechModelStrategy },
    { id: 'speechToTextModelStrategy', label: 'Speech-To-Text Strategies', icon: entityIcons.speechToTextModelStrategy },
    { id: 'imageGenerationModelStrategy', label: 'Image Strategies', icon: entityIcons.imageGenerationModelStrategy },
    { id: 'videoGenerationModelStrategy', label: 'Video Strategies', icon: entityIcons.videoGenerationModelStrategy },
    { id: 'decisionModelStrategy', label: 'Decision Strategies', icon: entityIcons.decisionModelStrategy },
    { id: 'profile', label: 'Profiles', icon: entityIcons.profile },
    { id: 'memory', label: 'Memories', icon: '🧠' },
    { id: 'account', label: 'Accounts', icon: entityIcons.account },
    { id: 'multiplayerData', label: 'Multiplayer', icon: entityIcons.multiplayerData },
];

const IGNORED_FIELD_KEYS = new Set([
    'id',
    'firstCreatedTimestamp',
    'lastUpdatedTimestamp',
    'images',
    'base64',
    'apiKey',
    'password',
    'memories',
    'summarizers',
    'stopPatterns',
    'languageModelTokenSampler',
    'textToSpeechModelTokenSampler',
    'dialogueRetrievalConfiguration',
    'starterPromptRetrievalConfiguration',
    'knowledgeRetrievalConfiguration',
    'memoryRetrievalConfiguration',
    'characterLanguageModelTokenSampler',
    'characterTextToSpeechModelTokenSampler',
    'webpageSummarizationTokenSampler',
    'interactionDataSummarizationTokenSampler',
    'characterStopPattern',
    'webpageSummarizationStopPattern',
    'interactionDataSummarizationStopPattern',
    'characterDialogueRetrievalConfiguration',
    'characterStarterPromptRetrievalConfiguration',
    'characterKnowledgeRetrievalConfiguration',
    'characterMemoryRetrievalConfiguration',
]);

function mergeWithHosterOwned<T extends { id: string }>(
    localItems: T[] | undefined,
    hosterItems: T[] | undefined,
    isMultiplayerClient: boolean,
): { items: T[]; hosterOwnedIds: Set<string> } {
    const safeLocal = localItems || [];
    const localIds = new Set(safeLocal.map(item => item.id));
    const hosterOwned = isMultiplayerClient && hosterItems
        ? hosterItems.filter(item => !localIds.has(item.id))
        : [];
    return {
        items: [...safeLocal, ...hosterOwned],
        hosterOwnedIds: new Set(hosterOwned.map(item => item.id)),
    };
}

function makeSnippet(text: string, query: string, radius = 45): string {
    if (typeof text !== 'string') return '';
    const lower = text.toLowerCase();
    const idx = lower.indexOf(query.toLowerCase());
    if (idx === -1) return text.slice(0, radius * 2);

    const start = Math.max(0, idx - radius);
    const end = Math.min(text.length, idx + query.length + radius);
    const prefix = start > 0 ? '...' : '';
    const suffix = end < text.length ? '...' : '';
    return `${prefix}${text.slice(start, end)}${suffix}`;
}

function cleanFieldPath(path: string): string {
    return path
        .replace(/\[\d+\]/g, '')
        .replace(/^\./, '') || 'content';
}

function formatFieldName(field: string): string {
    return field
        .replace(/([A-Z])/g, ' $1')
        .replace(/[._]/g, ' ')
        .replace(/^./, str => str.toUpperCase());
}

function findMatchingFields(obj: any, query: string): FieldMatch[] {
    const matches: FieldMatch[] = [];
    const visited = new Set();
    const lowerQuery = query.toLowerCase();

    function walk(val: any, path: string) {
        if (val === null || val === undefined) return;
        if (typeof val === 'string') {
            if (val.length < 5000 && !val.startsWith('data:image')) {
                if (val.toLowerCase().includes(lowerQuery)) {
                    const fieldName = cleanFieldPath(path);
                    if (!matches.some(m => m.field === fieldName && m.text === val)) {
                        matches.push({
                            field: fieldName,
                            text: val,
                            snippet: makeSnippet(val, query)
                        });
                    }
                }
            }
            return;
        }

        if (typeof val !== 'object') return;
        if (visited.has(val)) return;
        visited.add(val);

        if (Array.isArray(val)) {
            for (const [index, item] of val.entries()) {
                walk(item, `${path}[${index}]`);
            }
        } else {
            for (const [key, v] of Object.entries(val)) {
                if (IGNORED_FIELD_KEYS.has(key) || key.includes('Cache') || key.includes('Path')) continue;
                const currentPath = path ? `${path}.${key}` : key;
                walk(v, currentPath);
            }
        }
    }

    walk(obj, '');
    return matches;
}

export function SuperSearchModal({
    isMultiplayerClient = false,
    onSwitchChat,
}: SuperSearchModalProps) {
    const {
        modals,
        entityModals,
        allRawInteractionDataShells,
        allCharacters,
        allContexts,
        allLocations,
        allAudioTracks,
        allTransports,
        allEvents,
        allWorlds,
        allPromptBlocks,
        allLanguageModels,
        allTextToSpeechModels,
        allSpeechToTextModels,
        allImageGenerationModels,
        allVideoGenerationModels,
        allDecisionModels,
        allTokenSamplers,
        allStopPatterns,
        allSummarizers,
        allRetrievalConfigurations,
        allLanguageModelStrategies,
        allTextToSpeechModelStrategies,
        allSpeechToTextModelStrategies,
        allImageGenerationModelStrategies,
        allVideoGenerationModelStrategies,
        allDecisionModelStrategies,
        allProfiles,
        allAccounts,
        allMultiplayerData,
        allEntityFolders,
        addToast,
    } = useEntitiesStore();

    const onClose = modals.superSearch.onClose;
    const currentInteractionData = useChatStore(state => state.interactionData);

    const [query, setQuery] = useState('');
    const [activeTab, setActiveTab] = useState<SearchTabId>('all');
    const [serverMessages, setServerMessages] = useState<ServerMessageResult[]>([]);
    const [isSearchingServer, setIsSearchingServer] = useState(false);
    const searchInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        searchInputRef.current?.focus();
    }, []);

    const lowerQuery = query.toLowerCase();

    const handleSelectEntity = (
        tabId: SearchTabId,
        entity: ObjectData,
        parentEntity?: ObjectData,
        isReadOnly = false,
    ) => {
        switch (tabId) {
            case 'interactionData':
                onSwitchChat?.(entity.id);
                break;
            case 'entityFolder':
                addToast(`Folder selected: ${entity.name}`, 'info');
                break;
            case 'memory':
                addToast('Memories are managed inside Character settings.', 'info');
                if (parentEntity) {
                    entityModals.getModalProperties<Character>('character').onOpen(parentEntity as Character, isReadOnly);
                }
                break;
            case 'message':
                if (currentInteractionData?.id !== parentEntity?.id && parentEntity) {
                    onSwitchChat?.(parentEntity.id);
                }
                if (entity?.id) {
                    const targetId = entity.id;
                    const observer = new MutationObserver(() => {
                        const el = document.querySelector(`[data-message-id="${targetId}"]`);
                        if (el) {
                            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            observer.disconnect();
                        }
                    });
                    observer.observe(document.body, { childList: true, subtree: true });
                    setTimeout(() => observer.disconnect(), 3000);
                }
                break;
            default:
                entityModals.getModalProperties(tabId as entityType)?.onOpen(entity as Entity, isReadOnly);
                break;
        }
    };

    const characterMap = useMemo(() => {
        const map = new Map<string, Character>();
        for (const c of allCharacters) map.set(c.id, c);
        if (currentInteractionData?.participants) {
            for (const c of currentInteractionData.participants) {
                if (!map.has(c.id)) map.set(c.id, c);
            }
        }
        return map;
    }, [allCharacters, currentInteractionData]);

    const messageToChatsMap = useMemo(() => {
        const map = new Map<string, Array<{ chatId: string; chatName: string }>>();

        for (const shell of allRawInteractionDataShells) {
            if (!shell.id) continue;
            const chatName = shell.name || 'Untitled Session';
            
            const allMsgIds = Object.values(shell.interactionHistories || {}).flat();
            for (const msgId of allMsgIds) {
                let list = map.get(msgId);
                if (!list) {
                    list = [];
                    map.set(msgId, list);
                }
                if (!list.some(c => c.chatId === shell.id)) {
                    list.push({ chatId: shell.id, chatName });
                }
            }
        }

        if (currentInteractionData?.id) {
            const activeId = currentInteractionData.id;
            const activeName = currentInteractionData.name || 'Untitled Session';
            
            const allMessages = Object.values(currentInteractionData.interactionHistories || {}).flat();
            for (const msg of allMessages) {
                let list = map.get(msg.id);
                if (!list) {
                    list = [];
                    map.set(msg.id, list);
                }
                if (!list.some(c => c.chatId === activeId)) {
                    list.push({ chatId: activeId, chatName: activeName });
                }
            }
        }

        return map;
    }, [allRawInteractionDataShells, currentInteractionData]);

    useEffect(() => {
        if (!lowerQuery) return;

        let ignore = false;
        const timer = setTimeout(async () => {
            setIsSearchingServer(true);
            try {
                const res = await fetch(`${localURL}/search?q=${encodeURIComponent(lowerQuery)}&limit=50`);
                if (res.ok && !ignore) {
                    const data = await res.json();
                    const messagesOnly = (data.results || []).filter((r: any) => r.type === 'message');
                    setServerMessages(messagesOnly);
                }
            } catch (e) {
                console.warn('[SuperSearch] Server query failed:', e);
            } finally {
                if (!ignore) {
                    setIsSearchingServer(false);
                }
            }
        }, 150);

        return () => {
            ignore = true;
            clearTimeout(timer);
        };
    }, [lowerQuery]);

    // ─── Merged Pools (Local Library + Hoster-Owned from active chat) ───
    const searchableCharacters = useMemo(
        () => mergeWithHosterOwned(allCharacters, currentInteractionData?.participants, isMultiplayerClient),
        [allCharacters, currentInteractionData?.participants, isMultiplayerClient]
    );
    const searchableContexts = useMemo(
        () => mergeWithHosterOwned(allContexts, currentInteractionData?.contexts, isMultiplayerClient),
        [allContexts, currentInteractionData?.contexts, isMultiplayerClient]
    );
    const searchableLocations = useMemo(
        () => mergeWithHosterOwned(allLocations, currentInteractionData?.locations, isMultiplayerClient),
        [allLocations, currentInteractionData?.locations, isMultiplayerClient]
    );
    const searchableAudioTracks = useMemo(
        () => mergeWithHosterOwned(allAudioTracks, currentInteractionData?.audioTracks, isMultiplayerClient),
        [allAudioTracks, currentInteractionData?.audioTracks, isMultiplayerClient]
    );
    const searchableTransports = useMemo(
        () => mergeWithHosterOwned(allTransports, currentInteractionData?.transports, isMultiplayerClient),
        [allTransports, currentInteractionData?.transports, isMultiplayerClient]
    );
    const searchableEvents = useMemo(
        () => mergeWithHosterOwned(allEvents, currentInteractionData?.events, isMultiplayerClient),
        [allEvents, currentInteractionData?.events, isMultiplayerClient]
    );

    const allMemories = useMemo<Memory[]>(() => {
        return searchableCharacters.items.flatMap(c => c.memories ? Object.values(c.memories).flat() : []);
    }, [searchableCharacters.items]);

    const categorizedResults = useMemo<Record<SearchTabId, SearchMatchResult[]>>(() => {
        const emptyMap: Record<SearchTabId, SearchMatchResult[]> = {
            all: [], message: [], interactionData: [], entityFolder: [], character: [], context: [],
            location: [], promptBlock: [], audioTrack: [], transport: [], event: [], world: [],
            languageModel: [], textToSpeechModel: [], speechToTextModel: [],
            imageGenerationModel: [], videoGenerationModel: [], decisionModel: [],
            tokenSampler: [], stopPattern: [], summarizer: [], retrievalConfiguration: [], 
            languageModelStrategy: [], textToSpeechModelStrategy: [], speechToTextModelStrategy: [],
            imageGenerationModelStrategy: [], videoGenerationModelStrategy: [], decisionModelStrategy: [], 
            profile: [], memory: [], account: [], multiplayerData: []
        };

        if (!lowerQuery) return emptyMap;

        const scanEntities = (
            items: any[], 
            tabId: SearchTabId, 
            getTitle: (item: any) => string,
            metadataHelper?: { hosterOwnedIds: Set<string> }
        ) => {
            const results: SearchMatchResult[] = [];
            if (!Array.isArray(items)) return results;

            for (const item of items) {
                if (!item || typeof item !== 'object') continue;
                const matches = findMatchingFields(item, lowerQuery);
                if (matches.length > 0) {
                    const isHosterOwned = metadataHelper ? metadataHelper.hosterOwnedIds.has(item.id) : false;
                    const isReadOnly = isHosterOwned;

                    results.push({
                        tabId,
                        id: String(item.id || ''),
                        title: String(getTitle(item) || ''),
                        matches,
                        rawEntity: item,
                        isHosterOwned,
                        isReadOnly,
                    });
                }
            }
            return results;
        };

        emptyMap.character = scanEntities(searchableCharacters.items, 'character', c => `${entityIcons.character} ${c.name}`, searchableCharacters);
        emptyMap.context = scanEntities(searchableContexts.items, 'context', c => `${entityIcons.context} ${c.name}`, searchableContexts);
        emptyMap.location = scanEntities(searchableLocations.items, 'location', l => `${entityIcons.location} ${l.name}`, searchableLocations);
        emptyMap.audioTrack = scanEntities(searchableAudioTracks.items, 'audioTrack', a => `${entityIcons.audioTrack} ${a.filename || a.name}`, searchableAudioTracks);
        emptyMap.transport = scanEntities(searchableTransports.items, 'transport', t => `${entityIcons.transport} ${t.name}`, searchableTransports);
        emptyMap.event = scanEntities(searchableEvents.items, 'event', e => `${entityIcons.event} ${e.name}`, searchableEvents);

        emptyMap.promptBlock = scanEntities(allPromptBlocks, 'promptBlock', p => `${entityIcons.promptBlock} ${p.name}`);
        emptyMap.world = scanEntities(allWorlds, 'world', w => `${entityIcons.world} ${w.name}`);
        emptyMap.languageModel = scanEntities(allLanguageModels, 'languageModel', m => `${entityIcons.languageModel} ${m.name}`);
        emptyMap.textToSpeechModel = scanEntities(allTextToSpeechModels, 'textToSpeechModel', m => `${entityIcons.textToSpeechModel} ${m.name}`);
        emptyMap.speechToTextModel = scanEntities(allSpeechToTextModels, 'speechToTextModel', m => `${entityIcons.speechToTextModel} ${m.name}`);
        emptyMap.imageGenerationModel = scanEntities(allImageGenerationModels, 'imageGenerationModel', m => `${entityIcons.imageGenerationModel} ${m.name}`);
        emptyMap.videoGenerationModel = scanEntities(allVideoGenerationModels, 'videoGenerationModel', m => `${entityIcons.videoGenerationModel} ${m.name}`);
        emptyMap.decisionModel = scanEntities(allDecisionModels, 'decisionModel', m => `${entityIcons.decisionModel} ${m.name}`);
        emptyMap.tokenSampler = scanEntities(allTokenSamplers, 'tokenSampler', s => `${entityIcons.tokenSampler} ${s.name}`);
        emptyMap.stopPattern = scanEntities(allStopPatterns, 'stopPattern', sp => `${entityIcons.stopPattern} ${sp.name}`);
        emptyMap.summarizer = scanEntities(allSummarizers, 'summarizer', s => `${entityIcons.summarizer} ${s.name}`);
        emptyMap.retrievalConfiguration = scanEntities(allRetrievalConfigurations, 'retrievalConfiguration', rc => `${entityIcons.retrievalConfiguration} ${rc.name}`);
        emptyMap.languageModelStrategy = scanEntities(allLanguageModelStrategies, 'languageModelStrategy', s => `${entityIcons.languageModelStrategy} ${s.name}`);
        emptyMap.textToSpeechModelStrategy = scanEntities(allTextToSpeechModelStrategies, 'textToSpeechModelStrategy', s => `${entityIcons.textToSpeechModelStrategy} ${s.name}`);
        emptyMap.speechToTextModelStrategy = scanEntities(allSpeechToTextModelStrategies, 'speechToTextModelStrategy', s => `${entityIcons.speechToTextModelStrategy} ${s.name}`);
        emptyMap.imageGenerationModelStrategy = scanEntities(allImageGenerationModelStrategies, 'imageGenerationModelStrategy', s => `${entityIcons.imageGenerationModelStrategy} ${s.name}`);
        emptyMap.videoGenerationModelStrategy = scanEntities(allVideoGenerationModelStrategies, 'videoGenerationModelStrategy', s => `${entityIcons.videoGenerationModelStrategy} ${s.name}`);
        emptyMap.decisionModelStrategy = scanEntities(allDecisionModelStrategies, 'decisionModelStrategy', s => `${entityIcons.decisionModelStrategy} ${s.name}`);
        emptyMap.profile = scanEntities(allProfiles, 'profile', p => `${entityIcons.profile} ${p.name}`);
        emptyMap.memory = scanEntities(allMemories, 'memory', m => `🧠 ${typeof m.name === 'string' ? m.name : 'Untitled Memory'}`);
        
        for (const res of emptyMap.memory) {
            const parentChar = searchableCharacters.items.find(c => 
                c.memories && Object.values(c.memories).some(arr => arr.some((m: any) => m.id === res.id))
            );
            if (parentChar) {
                res.parentEntity = parentChar;
                if (searchableCharacters.hosterOwnedIds.has(parentChar.id)) {
                    res.isHosterOwned = true;
                    res.isReadOnly = true;
                }
            }
        }

        emptyMap.account = scanEntities(allAccounts, 'account', a => `${entityIcons.account} ${a.name || a.username}`);
        emptyMap.multiplayerData = scanEntities(allMultiplayerData, 'multiplayerData', m => `${entityIcons.multiplayerData} ${m.name}`);
        
        emptyMap.entityFolder = scanEntities(allEntityFolders, 'entityFolder', f => `${entityIcons.entityFolder} ${f.name} (${f.entityType})`);
        emptyMap.interactionData = scanEntities(allRawInteractionDataShells, 'interactionData', s => `${entityIcons.interactionData} ${s.name || 'Untitled Session'}`);

        const seenMessageIds = new Set<string>();
        const messageResults: SearchMatchResult[] = [];

        if (currentInteractionData) {
            const allMessages = Object.values(currentInteractionData.interactionHistories || {}).flat();
            for (const msg of allMessages) {
                if (msg.messageType === 'chat' && typeof (msg as ChatMessage).textContent === 'string' && (msg as ChatMessage).textContent.toLowerCase().includes(lowerQuery)) {
                    const chatMsg = msg as ChatMessage;
                    seenMessageIds.add(chatMsg.id);
                    const chats = messageToChatsMap.get(chatMsg.id) || [{ chatId: currentInteractionData.id, chatName: currentInteractionData.name || 'Untitled Session' }];
                    messageResults.push({
                        tabId: 'message',
                        id: chatMsg.id,
                        title: `${entityIcons.character} ${chatMsg.character.name}`,
                        matches: [{ field: 'textContent', text: chatMsg.textContent, snippet: makeSnippet(chatMsg.textContent, lowerQuery) }],
                        chats,
                        rawEntity: chatMsg,
                        parentEntity: currentInteractionData,
                    });
                }
            }
        }

        for (const sMsg of serverMessages) {
            if (!seenMessageIds.has(sMsg.id)) {
                seenMessageIds.add(sMsg.id);
                const speaker = sMsg.characterId ? characterMap.get(sMsg.characterId) : null;
                const chats = (sMsg.chats && sMsg.chats.length > 0) 
                    ? sMsg.chats 
                    : (messageToChatsMap.get(sMsg.id) || [{ chatId: 'unknown', chatName: 'Unknown Session' }]);

                let parentChat: any = null;
                if (chats[0]?.chatId && chats[0].chatId !== 'unknown') {
                    if (currentInteractionData?.id === chats[0].chatId) {
                        parentChat = currentInteractionData;
                    } else {
                        parentChat = allRawInteractionDataShells.find(s => s.id === chats[0].chatId) || { id: chats[0].chatId, name: chats[0].chatName };
                    }
                }

                messageResults.push({
                    tabId: 'message',
                    id: sMsg.id,
                    title: speaker ? `${entityIcons.character} ${speaker.name}` : `${entityIcons.character} Character`,
                    matches: [{ field: 'textContent', text: sMsg.snippet, snippet: typeof sMsg.snippet === 'string' ? sMsg.snippet : '' }],
                    chats,
                    rawEntity: { id: sMsg.id },
                    parentEntity: parentChat,
                });
            }
        }

        emptyMap.message = messageResults;

        emptyMap.all = [
            ...emptyMap.message.slice(0, 10),
            ...emptyMap.interactionData.slice(0, 5),
            ...emptyMap.entityFolder.slice(0, 5),
            ...emptyMap.character.slice(0, 5),
            ...emptyMap.context.slice(0, 5),
            ...emptyMap.location.slice(0, 5),
            ...emptyMap.transport.slice(0, 5),
            ...emptyMap.event.slice(0, 5),
            ...emptyMap.promptBlock.slice(0, 5),
            ...emptyMap.world.slice(0, 5),
            ...emptyMap.languageModel.slice(0, 5),
            ...emptyMap.textToSpeechModel.slice(0, 5),
            ...emptyMap.speechToTextModel.slice(0, 5),
            ...emptyMap.imageGenerationModel.slice(0, 5),
            ...emptyMap.videoGenerationModel.slice(0, 5),
            ...emptyMap.decisionModel.slice(0, 5),
            ...emptyMap.tokenSampler.slice(0, 5),
            ...emptyMap.stopPattern.slice(0, 5),
            ...emptyMap.summarizer.slice(0, 5),
            ...emptyMap.retrievalConfiguration.slice(0, 5),
            ...emptyMap.languageModelStrategy.slice(0, 5),
            ...emptyMap.textToSpeechModelStrategy.slice(0, 5),
            ...emptyMap.speechToTextModelStrategy.slice(0, 5),
            ...emptyMap.imageGenerationModelStrategy.slice(0, 5),
            ...emptyMap.videoGenerationModelStrategy.slice(0, 5),
            ...emptyMap.decisionModelStrategy.slice(0, 5),
            ...emptyMap.profile.slice(0, 5),
            ...emptyMap.memory.slice(0, 5),
            ...emptyMap.account.slice(0, 5),
            ...emptyMap.multiplayerData.slice(0, 5),
            ...emptyMap.audioTrack.slice(0, 5),
        ];

        return emptyMap;
    }, [
        lowerQuery,
        searchableCharacters,
        searchableContexts,
        searchableLocations,
        searchableAudioTracks,
        searchableTransports,
        searchableEvents,
        allPromptBlocks,
        allWorlds,
        allLanguageModels,
        allTextToSpeechModels,
        allSpeechToTextModels,
        allImageGenerationModels,
        allVideoGenerationModels,
        allDecisionModels,
        allTokenSamplers,
        allStopPatterns,
        allSummarizers,
        allRetrievalConfigurations,
        allLanguageModelStrategies,
        allTextToSpeechModelStrategies,
        allSpeechToTextModelStrategies,
        allImageGenerationModelStrategies,
        allVideoGenerationModelStrategies,
        allDecisionModelStrategies,
        allProfiles,
        allMemories,
        allAccounts,
        allMultiplayerData,
        allEntityFolders,
        allRawInteractionDataShells,
        currentInteractionData,
        messageToChatsMap,
        serverMessages,
        characterMap,
    ]);

    const displayedResults = useMemo(() => {
        return categorizedResults[activeTab] || [];
    }, [categorizedResults, activeTab]);

    const totalResultsCount = useMemo(() => {
        return Object.values(categorizedResults).reduce((sum, arr) => sum + arr.length, 0) - categorizedResults.all.length;
    }, [categorizedResults]);

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div 
                className="modal-content editor-modal-content" 
                onClick={e => e.stopPropagation()} 
                style={{ maxWidth: '850px', height: '88vh', maxHeight: '88vh', display: 'flex', flexDirection: 'column' }}
            >
                {/* Modal Header */}
                <div className="modal-header">
                    <h2>Super Search</h2>
                    <div className="editor-modal-actions">
                        {isSearchingServer && <span style={{ fontSize: '0.75rem', opacity: 0.6 }}>Scanning disk...</span>}
                        <button type="button" className="editor-button editor-button-cancel" onClick={onClose}>Close</button>
                    </div>
                </div>

                {/* SEARCH BAR WITH CLEAR BUTTON */}
                <div className="modal-search-container" style={{ padding: '0 20px 12px 20px' }}>
                    <div style={{ position: 'relative' }}>
                        <input
                            ref={searchInputRef}
                            type="text"
                            placeholder="Search anything across all entities, lore, and messages..."
                            value={query}
                            onChange={e => setQuery(e.target.value)}
                            className="modal-search-input"
                            style={{ paddingRight: query ? '40px' : '14px' }}
                        />
                        {query && (
                            <button
                                type="button"
                                onClick={() => { setQuery(''); searchInputRef.current?.focus(); }}
                                style={{
                                    position: 'absolute',
                                    right: '8px',
                                    top: '50%',
                                    transform: 'translateY(-50%)',
                                    background: 'transparent',
                                    border: 'none',
                                    color: 'var(--text-h)',
                                    cursor: 'pointer',
                                    fontSize: '1rem',
                                    opacity: 0.5,
                                    padding: '4px 8px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center'
                                }}
                                title="Clear search"
                            >
                                ✕
                            </button>
                        )}
                    </div>
                </div>

                {/* Entity Tab Bar */}
                <div 
                    className="entity-tab-bar" 
                    style={{ 
                        padding: '0 20px', 
                        marginBottom: 0, 
                        borderBottom: '1px solid var(--border)', 
                        background: 'var(--social-bg)',
                        flexShrink: 0
                    }}
                >
                    {TAB_CONFIG.map(tab => {
                        const count = tab.id === 'all' ? totalResultsCount : (categorizedResults[tab.id]?.length || 0);
                        return (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => setActiveTab(tab.id)}
                                className={`entity-tab-button ${activeTab === tab.id ? 'entity-tab-button-active' : ''}`}
                                style={{ 
                                    flex: '1 1 calc(20% - 4px)',
                                    minWidth: 'calc(20% - 4px)',
                                    fontSize: '0.7rem', 
                                    padding: '8px 6px'
                                }}
                            >
                                <span>{tab.icon}</span>
                                <span>{tab.label}</span>
                                {lowerQuery.length > 0 && count > 0 && (
                                    <span style={{ opacity: 0.8, fontSize: '0.65rem', marginLeft: '2px' }}>
                                        ({count})
                                    </span>
                                )}
                            </button>
                        );
                    })}
                </div>

                {/* Results List */}
                <div className="modal-body editor-modal-body" style={{ flex: 1, padding: '16px 20px' }}>
                    {!lowerQuery ? (
                        <div style={{ textAlign: 'center', padding: '60px 20px', opacity: 0.5, fontSize: '0.85rem' }}>
                            Type to search across all lore, entities, prompts, and sessions.
                        </div>
                    ) : displayedResults.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '60px 20px', opacity: 0.5, fontSize: '0.85rem' }}>
                            No matches found for "{query}" in {TAB_CONFIG.find(t => t.id === activeTab)?.label}.
                        </div>
                    ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                            {displayedResults.map(item => (
                                <div 
                                    key={`${item.tabId}-${item.id}`}
                                    className="manager-item"
                                    style={{ 
                                        flexDirection: 'column', 
                                        alignItems: 'flex-start', 
                                        gap: '6px',
                                        padding: '12px 14px',
                                        cursor: 'default'
                                    }}
                                >
                                    <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'baseline' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                            <span style={{ fontWeight: 'bold', fontSize: '0.9rem', color: 'var(--text-h)' }}>
                                                {String(item.title || '')}
                                            </span>
                                            {isMultiplayerClient && (
                                                item.isHosterOwned ? (
                                                    <span style={{ fontSize: '0.65rem', padding: '2px 6px', borderRadius: '4px', background: 'rgba(59, 130, 246, 0.15)', color: '#3b82f6', border: '1px solid rgba(59, 130, 246, 0.3)', fontWeight: 'bold' }}>
                                                        🌐 Hoster-Owned
                                                    </span>
                                                ) : (
                                                    <span style={{ fontSize: '0.65rem', padding: '2px 6px', borderRadius: '4px', background: 'rgba(156, 163, 175, 0.15)', color: 'var(--text-muted, #888)', border: '1px solid var(--border)', fontWeight: 'bold' }}>
                                                        💾 Local Library
                                                    </span>
                                                )
                                            )}
                                        </div>
                                        <span style={{ fontSize: '0.65rem', opacity: 0.5, textTransform: 'uppercase' }}>
                                            {item.tabId}
                                        </span>
                                    </div>

                                    {/* Matches */}
                                    {item.matches && item.matches.length > 0 && (
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', width: '100%', marginTop: '4px' }}>
                                            {item.matches.map((m, idx) => (
                                                <div 
                                                    key={idx}
                                                    style={{ 
                                                        fontSize: '0.8rem', 
                                                        opacity: 0.9, 
                                                        background: 'rgba(0,0,0,0.15)', 
                                                        padding: '8px 10px', 
                                                        borderRadius: '6px', 
                                                        width: '100%', 
                                                        boxSizing: 'border-box', 
                                                        borderLeft: '3px solid var(--accent)' 
                                                    }}
                                                >
                                                    <div style={{ fontSize: '0.65rem', opacity: 0.8, fontWeight: 'bold', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '3px', color: 'var(--accent)' }}>
                                                        {formatFieldName(m.field)}
                                                    </div>
                                                    <div>"{m.snippet}"</div>
                                                </div>
                                            ))}
                                        </div>
                                    )}

                                    {/* Action Row */}
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', marginTop: '4px', flexWrap: 'wrap', gap: '6px' }}>
                                        {item.tabId === 'message' && item.chats && (
                                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', alignItems: 'center' }}>
                                                <span style={{ fontSize: '0.65rem', opacity: 0.5 }}>Belongs to:</span>
                                                {item.chats.map(c => {
                                                    const isCurrent = currentInteractionData?.id === c.chatId;
                                                    return (
                                                        <button
                                                            key={c.chatId}
                                                            type="button"
                                                            onClick={() => {
                                                                handleSelectEntity('message', item.rawEntity, { id: c.chatId, name: c.chatName } as ObjectData, item.isReadOnly);
                                                                onClose();
                                                            }}
                                                            style={{
                                                                fontSize: '0.68rem',
                                                                padding: '2px 8px',
                                                                borderRadius: '10px',
                                                                background: isCurrent ? 'var(--accent-bg)' : 'var(--social-bg)',
                                                                color: isCurrent ? 'var(--accent)' : 'var(--text-h)',
                                                                border: isCurrent ? '1px solid var(--accent)' : '1px solid var(--border)',
                                                                cursor: 'pointer'
                                                            }}
                                                        >
                                                            {entityIcons.interactionData} {c.chatName} {isCurrent ? '(Active)' : ''}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        )}

                                        {item.tabId !== 'message' && (
                                            <div style={{ marginLeft: 'auto' }}>
                                                <button
                                                    type="button"
                                                    className="editor-button editor-button-save"
                                                    onClick={() => {
                                                        handleSelectEntity(item.tabId, item.rawEntity, item.parentEntity, item.isReadOnly);
                                                    }}
                                                    style={{ minHeight: '26px', fontSize: '0.7rem', padding: '2px 10px' }}
                                                >
                                                    {item.tabId === 'interactionData' 
                                                        ? 'Open Session' 
                                                        : item.tabId === 'entityFolder'
                                                            ? 'View Folder'
                                                            : item.isReadOnly 
                                                                ? 'View Entity' 
                                                                : 'Edit Entity'}
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}