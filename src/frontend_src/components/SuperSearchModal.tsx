// src/frontend_src/components/SuperSearchModal.tsx

import { useState, useEffect, useMemo, useRef } from 'react';
import type {
    Character,
    Memory,
    ObjectData,
    ChatMessage,
    entityType,
    Entity,
} from '../types';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { localURL } from '../../configurations';
import { entityIcons, entitySupersetIcons } from '../dictionaries/icons';
import '../main.css';

export type SearchTabId = 'all' | 'message' | 'memory' | entityType;
export type SearchSupersetId = 'all' | 'universe' | 'assets' | 'components' | 'models' | 'strategies' | 'others';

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

/** The least a search hit needs to be opened; full entities and messages satisfy it too. */
type SearchTarget = Pick<ObjectData, 'id'> & Partial<Pick<ObjectData, 'name'>>;

interface SearchMatchResult {
    tabId: SearchTabId;
    id: string;
    title: string;
    matches?: FieldMatch[];
    chats?: Array<{ chatId: string; chatName: string }>;
    rawEntity?: SearchTarget;
    parentEntity?: SearchTarget;
    isHosterOwned?: boolean;
    isReadOnly?: boolean;
}

interface SubTabDefinition {
    id: Exclude<SearchTabId, 'all'>;
    label: string;
    icon: string;
    superset: Exclude<SearchSupersetId, 'all'>;
}

interface SupersetDefinition {
    id: SearchSupersetId;
    label: string;
    icon: string;
    tabs: SubTabDefinition[];
}

const SUB_TABS: SubTabDefinition[] = [
    // Universe (strict 1:1 with ContextBar 'universe' entities)
    { id: 'interactionData', label: 'Sessions', icon: entityIcons.interactionData, superset: 'universe' },
    { id: 'profile', label: 'Profiles', icon: entityIcons.profile, superset: 'universe' },
    { id: 'world', label: 'Worlds', icon: entityIcons.world, superset: 'universe' },
    { id: 'account', label: 'Accounts', icon: entityIcons.account, superset: 'universe' },
    { id: 'multiplayerData', label: 'Multiplayer Data', icon: entityIcons.multiplayerData, superset: 'universe' },

    // Assets (strict 1:1 with ContextBar 'assets' entities)
    { id: 'character', label: 'Characters', icon: entityIcons.character, superset: 'assets' },
    { id: 'context', label: 'Contexts', icon: entityIcons.context, superset: 'assets' },
    { id: 'location', label: 'Locations', icon: entityIcons.location, superset: 'assets' },
    { id: 'audioTrack', label: 'Audio Tracks', icon: entityIcons.audioTrack, superset: 'assets' },
    { id: 'transport', label: 'Transports', icon: entityIcons.transport, superset: 'assets' },
    { id: 'event', label: 'Events', icon: entityIcons.event, superset: 'assets' },

    // Components (strict 1:1 with ContextBar 'components' entities)
    { id: 'promptBlock', label: 'Prompt Blocks', icon: entityIcons.promptBlock, superset: 'components' },
    { id: 'tokenSampler', label: 'Token Samplers', icon: entityIcons.tokenSampler, superset: 'components' },
    { id: 'stopPattern', label: 'Stop Patterns', icon: entityIcons.stopPattern, superset: 'components' },
    { id: 'summarizer', label: 'Summarizers', icon: entityIcons.summarizer, superset: 'components' },
    { id: 'retrievalConfiguration', label: 'Retrieval Configurations', icon: entityIcons.retrievalConfiguration, superset: 'components' },
    { id: 'applicationProgrammingInterfaceKeyContainer', label: 'API Key Containers', icon: entityIcons.applicationProgrammingInterfaceKeyContainer, superset: 'components' },

    // Models (strict 1:1 with ContextBar 'models' entities)
    { id: 'languageModel', label: 'Language Models', icon: entityIcons.languageModel, superset: 'models' },
    { id: 'textToSpeechModel', label: 'Text-To-Speech Models', icon: entityIcons.textToSpeechModel, superset: 'models' },
    { id: 'speechToTextModel', label: 'Speech-To-Text Models', icon: entityIcons.speechToTextModel, superset: 'models' },
    { id: 'imageGenerationModel', label: 'Image Generation Models', icon: entityIcons.imageGenerationModel, superset: 'models' },
    { id: 'videoGenerationModel', label: 'Video Generation Models', icon: entityIcons.videoGenerationModel, superset: 'models' },
    { id: 'decisionModel', label: 'Decision Models', icon: entityIcons.decisionModel, superset: 'models' },

    // Strategies (strict 1:1 with ContextBar 'strategies' entities)
    { id: 'languageModelStrategy', label: 'Language Model Strategies', icon: entityIcons.languageModelStrategy, superset: 'strategies' },
    { id: 'textToSpeechModelStrategy', label: 'Text-To-Speech Model Strategies', icon: entityIcons.textToSpeechModelStrategy, superset: 'strategies' },
    { id: 'speechToTextModelStrategy', label: 'Speech-To-Text Model Strategies', icon: entityIcons.speechToTextModelStrategy, superset: 'strategies' },
    { id: 'imageGenerationModelStrategy', label: 'Image Generation Model Strategies', icon: entityIcons.imageGenerationModelStrategy, superset: 'strategies' },
    { id: 'videoGenerationModelStrategy', label: 'Video Generation Model Strategies', icon: entityIcons.videoGenerationModelStrategy, superset: 'strategies' },
    { id: 'decisionModelStrategy', label: 'Decision Model Strategies', icon: entityIcons.decisionModelStrategy, superset: 'strategies' },

    // Others (Search targets not in ContextBar categories)
    { id: 'message', label: 'Messages', icon: '💬', superset: 'others' },
    { id: 'memory', label: 'Memories', icon: '🧠', superset: 'others' },
    { id: 'entityFolder', label: 'Folders', icon: entityIcons.entityFolder, superset: 'others' },
];

const SUB_TAB_MAP = new Map<SearchTabId, SubTabDefinition>(
    SUB_TABS.map(tab => [tab.id, tab])
);

const SUPERSET_CONFIG: SupersetDefinition[] = [
    {
        id: 'all',
        label: 'All',
        icon: '🔍',
        tabs: [],
    },
    {
        id: 'universe',
        label: 'Universe',
        icon: entitySupersetIcons.universe,
        tabs: SUB_TABS.filter(t => t.superset === 'universe'),
    },
    {
        id: 'assets',
        label: 'Assets',
        icon: entitySupersetIcons.asset,
        tabs: SUB_TABS.filter(t => t.superset === 'assets'),
    },
    {
        id: 'components',
        label: 'Components',
        icon: entitySupersetIcons.component,
        tabs: SUB_TABS.filter(t => t.superset === 'components'),
    },
    {
        id: 'models',
        label: 'Models',
        icon: entitySupersetIcons.model,
        tabs: SUB_TABS.filter(t => t.superset === 'models'),
    },
    {
        id: 'strategies',
        label: 'Strategies',
        icon: entitySupersetIcons.strategy,
        tabs: SUB_TABS.filter(t => t.superset === 'strategies'),
    },
    {
        id: 'others',
        label: 'Others',
        icon: '🗂️',
        tabs: SUB_TABS.filter(t => t.superset === 'others'),
    },
];

const IGNORED_FIELD_KEYS = new Set([
    'id',
    'firstCreatedTimestamp',
    'lastUpdatedTimestamp',
    'images',
    'base64',
    'apiKey',
    'key',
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

function findMatchingFields(obj: object, query: string): FieldMatch[] {
    const matches: FieldMatch[] = [];
    const visited = new Set();
    const lowerQuery = query.toLowerCase();

    function walk(val: unknown, path: string) {
        if (val === null || val === undefined) return;
        if (typeof val === 'string') {
            if (val.length < 5000 && !val.startsWith('data:image')) {
                if (val.toLowerCase().includes(lowerQuery)) {
                    const fieldName = cleanFieldPath(path);
                    if (!matches.some(m => m.field === fieldName && m.text === val)) {
                        matches.push({
                            field: fieldName,
                            text: val,
                            snippet: makeSnippet(val, query),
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
        allCharacters,
        allContexts,
        allLocations,
        allAudioTracks,
        allTransports,
        allEvents,
        allWorlds,
        allLanguageModels,
        allTextToSpeechModels,
        allSpeechToTextModels,
        allImageGenerationModels,
        allVideoGenerationModels,
        allDecisionModels,
        allPromptBlocks,
        allTokenSamplers,
        allStopPatterns,
        allSummarizers,
        allRetrievalConfigurations,
        allApplicationProgrammingInterfaceKeyContainers,
        allProfiles,
        allLanguageModelStrategies,
        allTextToSpeechModelStrategies,
        allSpeechToTextModelStrategies,
        allImageGenerationModelStrategies,
        allVideoGenerationModelStrategies,
        allDecisionModelStrategies,
        allAccounts,
        allMultiplayerData,
        allEntityFolders,
        allRawInteractionDataShells,
        addToast,
    } = useRuntimeStore();

    const onClose = modals.superSearch.onClose;
    const currentInteractionData = useRuntimeStore(state => state.interactionData);

    const [query, setQuery] = useState('');
    const [activeSuperset, setActiveSuperset] = useState<SearchSupersetId>('all');
    const [activeSubTab, setActiveSubTab] = useState<SearchTabId>('all');
    const [serverMessages, setServerMessages] = useState<ServerMessageResult[]>([]);
    const [isSearchingServer, setIsSearchingServer] = useState(false);
    const searchInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        searchInputRef.current?.focus();
    }, []);

    const lowerQuery = query.toLowerCase();

    const handleSupersetSelect = (supersetId: SearchSupersetId) => {
        setActiveSuperset(supersetId);
        setActiveSubTab('all');
    };

    const handleSelectEntity = (
        tabId: SearchTabId,
        entity: SearchTarget,
        parentEntity?: SearchTarget,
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
                    const messagesOnly = ((data.results || []) as Array<ServerMessageResult & { type?: string }>).filter((r) => r.type === 'message');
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
            all: [],
            character: [], context: [], location: [], audioTrack: [], transport: [], event: [], world: [],
            languageModel: [], textToSpeechModel: [], speechToTextModel: [],
            imageGenerationModel: [], videoGenerationModel: [], decisionModel: [],
            promptBlock: [], tokenSampler: [], stopPattern: [], summarizer: [], retrievalConfiguration: [], applicationProgrammingInterfaceKeyContainer: [],
            profile: [],
            languageModelStrategy: [], textToSpeechModelStrategy: [], speechToTextModelStrategy: [],
            imageGenerationModelStrategy: [], videoGenerationModelStrategy: [], decisionModelStrategy: [],
            account: [], multiplayerData: [], entityFolder: [],
            interactionData: [], memory: [], message: [],
        };

        if (!lowerQuery) return emptyMap;

        const scanEntities = <T extends { id?: string },>(
            items: T[],
            tabId: SearchTabId,
            getTitle: (item: T) => string,
            metadataHelper?: { hosterOwnedIds: Set<string> }
        ) => {
            const results: SearchMatchResult[] = [];
            if (!Array.isArray(items)) return results;

            for (const item of items) {
                if (!item || typeof item !== 'object') continue;
                const matches = findMatchingFields(item, lowerQuery);
                if (matches.length > 0) {
                    const isHosterOwned = metadataHelper ? metadataHelper.hosterOwnedIds.has(item.id as string) : false;
                    const isReadOnly = isHosterOwned;

                    results.push({
                        tabId,
                        id: String(item.id || ''),
                        title: String(getTitle(item) || ''),
                        matches,
                        rawEntity: item as SearchTarget,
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
        emptyMap.world = scanEntities(allWorlds, 'world', w => `${entityIcons.world} ${w.name}`);

        emptyMap.languageModel = scanEntities(allLanguageModels, 'languageModel', m => `${entityIcons.languageModel} ${m.name}`);
        emptyMap.textToSpeechModel = scanEntities(allTextToSpeechModels, 'textToSpeechModel', m => `${entityIcons.textToSpeechModel} ${m.name}`);
        emptyMap.speechToTextModel = scanEntities(allSpeechToTextModels, 'speechToTextModel', m => `${entityIcons.speechToTextModel} ${m.name}`);
        emptyMap.imageGenerationModel = scanEntities(allImageGenerationModels, 'imageGenerationModel', m => `${entityIcons.imageGenerationModel} ${m.name}`);
        emptyMap.videoGenerationModel = scanEntities(allVideoGenerationModels, 'videoGenerationModel', m => `${entityIcons.videoGenerationModel} ${m.name}`);
        emptyMap.decisionModel = scanEntities(allDecisionModels, 'decisionModel', m => `${entityIcons.decisionModel} ${m.name}`);

        emptyMap.promptBlock = scanEntities(allPromptBlocks, 'promptBlock', p => `${entityIcons.promptBlock} ${p.name}`);
        emptyMap.tokenSampler = scanEntities(allTokenSamplers, 'tokenSampler', s => `${entityIcons.tokenSampler} ${s.name}`);
        emptyMap.stopPattern = scanEntities(allStopPatterns, 'stopPattern', sp => `${entityIcons.stopPattern} ${sp.name}`);
        emptyMap.summarizer = scanEntities(allSummarizers, 'summarizer', s => `${entityIcons.summarizer} ${s.name}`);
        emptyMap.retrievalConfiguration = scanEntities(allRetrievalConfigurations, 'retrievalConfiguration', rc => `${entityIcons.retrievalConfiguration} ${rc.name}`);
        emptyMap.applicationProgrammingInterfaceKeyContainer = scanEntities(
            allApplicationProgrammingInterfaceKeyContainers,
            'applicationProgrammingInterfaceKeyContainer',
            kc => `${entityIcons.applicationProgrammingInterfaceKeyContainer} ${kc.name}`
        );

        emptyMap.profile = scanEntities(allProfiles, 'profile', p => `${entityIcons.profile} ${p.name}`);

        emptyMap.languageModelStrategy = scanEntities(allLanguageModelStrategies, 'languageModelStrategy', s => `${entityIcons.languageModelStrategy} ${s.name}`);
        emptyMap.textToSpeechModelStrategy = scanEntities(allTextToSpeechModelStrategies, 'textToSpeechModelStrategy', s => `${entityIcons.textToSpeechModelStrategy} ${s.name}`);
        emptyMap.speechToTextModelStrategy = scanEntities(allSpeechToTextModelStrategies, 'speechToTextModelStrategy', s => `${entityIcons.speechToTextModelStrategy} ${s.name}`);
        emptyMap.imageGenerationModelStrategy = scanEntities(allImageGenerationModelStrategies, 'imageGenerationModelStrategy', s => `${entityIcons.imageGenerationModelStrategy} ${s.name}`);
        emptyMap.videoGenerationModelStrategy = scanEntities(allVideoGenerationModelStrategies, 'videoGenerationModelStrategy', s => `${entityIcons.videoGenerationModelStrategy} ${s.name}`);
        emptyMap.decisionModelStrategy = scanEntities(allDecisionModelStrategies, 'decisionModelStrategy', s => `${entityIcons.decisionModelStrategy} ${s.name}`);

        emptyMap.account = scanEntities(allAccounts, 'account', a => `${entityIcons.account} ${a.name || a.username}`);
        emptyMap.multiplayerData = scanEntities(allMultiplayerData, 'multiplayerData', m => `${entityIcons.multiplayerData} ${m.name}`);
        emptyMap.entityFolder = scanEntities(allEntityFolders, 'entityFolder', f => `${entityIcons.entityFolder} ${f.name} (${f.entityType})`);

        emptyMap.interactionData = scanEntities(allRawInteractionDataShells, 'interactionData', s => `${entityIcons.interactionData} ${s.name || 'Untitled Session'}`);
        emptyMap.memory = scanEntities(allMemories, 'memory', m => `🧠 ${typeof m.name === 'string' ? m.name : 'Untitled Memory'}`);

        for (const res of emptyMap.memory) {
            const parentChar = searchableCharacters.items.find(c =>
                c.memories && Object.values(c.memories).some(arr => arr.some((m) => m.id === res.id))
            );
            if (parentChar) {
                res.parentEntity = parentChar;
                if (searchableCharacters.hosterOwnedIds.has(parentChar.id)) {
                    res.isHosterOwned = true;
                    res.isReadOnly = true;
                }
            }
        }

        const seenMessageIds = new Set<string>();
        const messageResults: SearchMatchResult[] = [];

        if (currentInteractionData) {
            const allMessages = Object.values(currentInteractionData.interactionHistories || {}).flat();
            for (const msg of allMessages) {
                if (msg.messageType === 'chat' && typeof (msg as ChatMessage).text === 'string' && (msg as ChatMessage).text.toLowerCase().includes(lowerQuery)) {
                    const chatMsg = msg as ChatMessage;
                    seenMessageIds.add(chatMsg.id);
                    const chats = messageToChatsMap.get(chatMsg.id) || [{ chatId: currentInteractionData.id, chatName: currentInteractionData.name || 'Untitled Session' }];
                    messageResults.push({
                        tabId: 'message',
                        id: chatMsg.id,
                        title: `${entityIcons.character} ${chatMsg.character.name}`,
                        matches: [{ field: 'text', text: chatMsg.text, snippet: makeSnippet(chatMsg.text, lowerQuery) }],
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

                let parentChat: SearchTarget | undefined;
                if (chats[0]?.chatId && chats[0].chatId !== 'unknown') {
                    if (currentInteractionData?.id === chats[0].chatId) {
                        parentChat = currentInteractionData;
                    } else {
                        parentChat = (allRawInteractionDataShells.find(s => s.id === chats[0].chatId) as SearchTarget | undefined) || { id: chats[0].chatId, name: chats[0].chatName };
                    }
                }

                messageResults.push({
                    tabId: 'message',
                    id: sMsg.id,
                    title: speaker ? `${entityIcons.character} ${speaker.name}` : `${entityIcons.character} Character`,
                    matches: [{ field: 'text', text: sMsg.snippet, snippet: typeof sMsg.snippet === 'string' ? sMsg.snippet : '' }],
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
            ...emptyMap.character.slice(0, 5),
            ...emptyMap.context.slice(0, 5),
            ...emptyMap.location.slice(0, 5),
            ...emptyMap.audioTrack.slice(0, 5),
            ...emptyMap.transport.slice(0, 5),
            ...emptyMap.event.slice(0, 5),
            ...emptyMap.world.slice(0, 5),
            ...emptyMap.languageModel.slice(0, 5),
            ...emptyMap.textToSpeechModel.slice(0, 5),
            ...emptyMap.speechToTextModel.slice(0, 5),
            ...emptyMap.imageGenerationModel.slice(0, 5),
            ...emptyMap.videoGenerationModel.slice(0, 5),
            ...emptyMap.decisionModel.slice(0, 5),
            ...emptyMap.promptBlock.slice(0, 5),
            ...emptyMap.tokenSampler.slice(0, 5),
            ...emptyMap.stopPattern.slice(0, 5),
            ...emptyMap.summarizer.slice(0, 5),
            ...emptyMap.retrievalConfiguration.slice(0, 5),
            ...emptyMap.applicationProgrammingInterfaceKeyContainer.slice(0, 5),
            ...emptyMap.profile.slice(0, 5),
            ...emptyMap.languageModelStrategy.slice(0, 5),
            ...emptyMap.textToSpeechModelStrategy.slice(0, 5),
            ...emptyMap.speechToTextModelStrategy.slice(0, 5),
            ...emptyMap.imageGenerationModelStrategy.slice(0, 5),
            ...emptyMap.videoGenerationModelStrategy.slice(0, 5),
            ...emptyMap.decisionModelStrategy.slice(0, 5),
            ...emptyMap.account.slice(0, 5),
            ...emptyMap.multiplayerData.slice(0, 5),
            ...emptyMap.entityFolder.slice(0, 5),
            ...emptyMap.memory.slice(0, 5),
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
        allWorlds,
        allLanguageModels,
        allTextToSpeechModels,
        allSpeechToTextModels,
        allImageGenerationModels,
        allVideoGenerationModels,
        allDecisionModels,
        allPromptBlocks,
        allTokenSamplers,
        allStopPatterns,
        allSummarizers,
        allRetrievalConfigurations,
        allApplicationProgrammingInterfaceKeyContainers,
        allProfiles,
        allLanguageModelStrategies,
        allTextToSpeechModelStrategies,
        allSpeechToTextModelStrategies,
        allImageGenerationModelStrategies,
        allVideoGenerationModelStrategies,
        allDecisionModelStrategies,
        allAccounts,
        allMultiplayerData,
        allEntityFolders,
        allRawInteractionDataShells,
        allMemories,
        currentInteractionData,
        messageToChatsMap,
        serverMessages,
        characterMap,
    ]);

    const totalResultsCount = useMemo(() => {
        return Object.values(categorizedResults).reduce((sum, arr) => sum + arr.length, 0) - categorizedResults.all.length;
    }, [categorizedResults]);

    const supersetCounts = useMemo<Record<SearchSupersetId, number>>(() => {
        const counts: Record<SearchSupersetId, number> = {
            all: totalResultsCount,
            universe: 0,
            assets: 0,
            components: 0,
            models: 0,
            strategies: 0,
            others: 0,
        };
        for (const superset of SUPERSET_CONFIG) {
            if (superset.id === 'all') continue;
            counts[superset.id] = superset.tabs.reduce(
                (sum, tab) => sum + (categorizedResults[tab.id]?.length || 0),
                0
            );
        }
        return counts;
    }, [categorizedResults, totalResultsCount]);

    const activeSupersetDef = useMemo(
        () => SUPERSET_CONFIG.find(s => s.id === activeSuperset) || SUPERSET_CONFIG[0],
        [activeSuperset]
    );

    const displayedResults = useMemo(() => {
        if (activeSuperset === 'all') {
            return categorizedResults.all || [];
        }
        if (activeSubTab !== 'all') {
            return categorizedResults[activeSubTab] || [];
        }
        return activeSupersetDef.tabs.flatMap(tab => categorizedResults[tab.id] || []);
    }, [categorizedResults, activeSuperset, activeSubTab, activeSupersetDef]);

    const emptyStateLabel = useMemo(() => {
        if (activeSuperset === 'all') return 'All Categories';
        if (activeSubTab === 'all') return activeSupersetDef.label;
        return SUB_TAB_MAP.get(activeSubTab)?.label || activeSupersetDef.label;
    }, [activeSuperset, activeSubTab, activeSupersetDef]);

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
                                    justifyContent: 'center',
                                }}
                                title="Clear search"
                            >
                                ✕
                            </button>
                        )}
                    </div>
                </div>

                {/* TIER 1: Superset Category Bar */}
                <div
                    className="entity-tab-bar"
                    style={{
                        padding: '0 20px',
                        marginBottom: 0,
                        borderBottom: '1px solid var(--border)',
                        background: 'var(--social-bg)',
                        flexShrink: 0,
                    }}
                >
                    {SUPERSET_CONFIG.map(superset => {
                        const count = supersetCounts[superset.id] || 0;
                        const isActive = activeSuperset === superset.id;
                        return (
                            <button
                                key={superset.id}
                                type="button"
                                onClick={() => handleSupersetSelect(superset.id)}
                                className={`entity-tab-button ${isActive ? 'entity-tab-button-active' : ''}`}
                                style={{
                                    flex: '1 1 calc(14.28% - 4px)',
                                    minWidth: 'max-content',
                                    gap: '5px',
                                    fontSize: '0.72rem',
                                    padding: '8px 8px',
                                    whiteSpace: 'nowrap',
                                }}
                            >
                                <span style={{ flexShrink: 0 }}>{superset.icon}</span>
                                <span style={{ flexShrink: 0 }}>{superset.label}</span>
                                {lowerQuery.length > 0 && count > 0 && (
                                    <span style={{ opacity: 0.8, fontSize: '0.65rem', marginLeft: '2px', flexShrink: 0 }}>
                                        ({count})
                                    </span>
                                )}
                            </button>
                        );
                    })}
                </div>

                {/* TIER 2: Sub-Tab Filter Bar */}
                {activeSuperset !== 'all' && activeSupersetDef.tabs.length > 0 && (
                    <div
                        className="entity-tab-bar"
                        style={{
                            padding: '0 20px',
                            marginBottom: 0,
                            borderBottom: '1px solid var(--border)',
                            background: 'rgba(0, 0, 0, 0.12)',
                            flexShrink: 0,
                        }}
                    >
                        <button
                            type="button"
                            onClick={() => setActiveSubTab('all')}
                            className={`entity-tab-button ${activeSubTab === 'all' ? 'entity-tab-button-active' : ''}`}
                            style={{
                                flex: '1 1 calc(25% - 4px)',
                                minWidth: 'max-content',
                                gap: '5px',
                                fontSize: '0.7rem',
                                padding: '8px 10px',
                                whiteSpace: 'nowrap',
                            }}
                        >
                            <span style={{ flexShrink: 0 }}>{activeSupersetDef.icon}</span>
                            <span style={{ flexShrink: 0 }}>All {activeSupersetDef.label}</span>
                            {lowerQuery.length > 0 && supersetCounts[activeSuperset] > 0 && (
                                <span style={{ opacity: 0.8, fontSize: '0.62rem', marginLeft: '2px', flexShrink: 0 }}>
                                    ({supersetCounts[activeSuperset]})
                                </span>
                            )}
                        </button>

                        {activeSupersetDef.tabs.map(subTab => {
                            const count = categorizedResults[subTab.id]?.length || 0;
                            const isSubActive = activeSubTab === subTab.id;
                            return (
                                <button
                                    key={subTab.id}
                                    type="button"
                                    onClick={() => setActiveSubTab(subTab.id)}
                                    className={`entity-tab-button ${isSubActive ? 'entity-tab-button-active' : ''}`}
                                    style={{
                                        flex: '1 1 calc(25% - 4px)',
                                        minWidth: 'max-content',
                                        gap: '5px',
                                        fontSize: '0.7rem',
                                        padding: '8px 10px',
                                        whiteSpace: 'nowrap',
                                    }}
                                >
                                    <span style={{ flexShrink: 0 }}>{subTab.icon}</span>
                                    <span style={{ flexShrink: 0 }}>{subTab.label}</span>
                                    {lowerQuery.length > 0 && count > 0 && (
                                        <span style={{ opacity: 0.8, fontSize: '0.62rem', marginLeft: '2px', flexShrink: 0 }}>
                                            ({count})
                                        </span>
                                    )}
                                </button>
                            );
                        })}
                    </div>
                )}

                {/* Results List */}
                <div className="modal-body editor-modal-body" style={{ flex: 1, padding: '16px 20px' }}>
                    {!lowerQuery ? (
                        <div style={{ textAlign: 'center', padding: '60px 20px', opacity: 0.5, fontSize: '0.85rem' }}>
                            Type to search across all lore, entities, prompts, and sessions.
                        </div>
                    ) : displayedResults.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '60px 20px', opacity: 0.5, fontSize: '0.85rem' }}>
                            No matches found for "{query}" in {emptyStateLabel}.
                        </div>
                    ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                            {displayedResults.map(item => {
                                const subTabMeta = SUB_TAB_MAP.get(item.tabId);
                                return (
                                    <div
                                        key={`${item.tabId}-${item.id}`}
                                        className="manager-item"
                                        style={{
                                            flexDirection: 'column',
                                            alignItems: 'flex-start',
                                            gap: '6px',
                                            padding: '12px 14px',
                                            cursor: 'default',
                                        }}
                                    >
                                        <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'baseline', gap: '8px' }}>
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
                                            <span style={{ fontSize: '0.65rem', opacity: 0.65, whiteSpace: 'nowrap' }}>
                                                {subTabMeta ? `${subTabMeta.icon} ${subTabMeta.label}` : item.tabId}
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
                                                            borderLeft: '3px solid var(--accent)',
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
                                                                    handleSelectEntity('message', item.rawEntity!, { id: c.chatId, name: c.chatName } as ObjectData, item.isReadOnly);
                                                                    onClose();
                                                                }}
                                                                style={{
                                                                    fontSize: '0.68rem',
                                                                    padding: '2px 8px',
                                                                    borderRadius: '10px',
                                                                    background: isCurrent ? 'var(--accent-bg)' : 'var(--social-bg)',
                                                                    color: isCurrent ? 'var(--accent)' : 'var(--text-h)',
                                                                    border: isCurrent ? '1px solid var(--accent)' : '1px solid var(--border)',
                                                                    cursor: 'pointer',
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
                                                            handleSelectEntity(item.tabId, item.rawEntity!, item.parentEntity, item.isReadOnly);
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
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}