// src/frontend_src/components/DataManagerModal.tsx

import type React from 'react';
import { useState, useCallback, useMemo } from 'react';
import type {
    Character, Context, Location, AudioTrack, Transport, Event, World,
    LanguageModel, TextToSpeechModel, SpeechToTextModel, ImageGenerationModel, VideoGenerationModel, DecisionModel,
    PromptBlock, TokenSampler, StopPattern, Summarizer, RetrievalConfiguration, ApplicationProgrammingInterfaceKeyContainer,
    Profile, LanguageModelStrategy, TextToSpeechModelStrategy, SpeechToTextModelStrategy, ImageGenerationModelStrategy, VideoGenerationModelStrategy, DecisionModelStrategy,
    Account, MultiplayerData, EntityFolder, Memory, RawInteractionData
} from '../types';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { useToast } from '../contexts/ToastContext';
import { getZIndex } from '../styles/zIndexRegistry';
import { getLanguageModelEngine } from '../services/LanguageModelEngine';
import { saveRawSessionData, deleteSessionData, deleteMultiplayerJoinData, deleteActionFormatData, clearPreferencesCache, clearSaveQueue, deleteFormatPreferences } from '../storages/serverStorage';
import { entityIcons, entitySupersetIcons } from '../dictionaries/icons';
import { SelectDropdown, type DropdownOption } from './SelectDropdown';
import '../main.css';

export interface DataManagerModalProps {
    onDeleteMemory: (id: string) => void;
}

type TabId = 'storage' | 'cleanup' | 'integrity' | 'cache' | 'bulk' | 'danger';

type DataManagerSupersetId = 'all' | 'universe' | 'assets' | 'components' | 'models' | 'strategies' | 'others';

type EntityType =
    | 'character' | 'context' | 'location' | 'audioTrack' | 'transport' | 'event' | 'world'
    | 'languageModel' | 'textToSpeechModel' | 'speechToTextModel' | 'imageGenerationModel' | 'videoGenerationModel' | 'decisionModel'
    | 'promptBlock' | 'tokenSampler' | 'stopPattern' | 'summarizer' | 'retrievalConfiguration' | 'applicationProgrammingInterfaceKeyContainer'
    | 'profile'
    | 'languageModelStrategy' | 'textToSpeechModelStrategy' | 'speechToTextModelStrategy' | 'imageGenerationModelStrategy' | 'videoGenerationModelStrategy' | 'decisionModelStrategy'
    | 'account' | 'multiplayerData' | 'entityFolder'
    | 'memory' | 'interactionData';

type SortField = 'name' | 'type' | 'lastUpdated' | 'flags';
type SortDirection = 'asc' | 'desc';

interface CleanupItem {
    type: EntityType;
    id: string;
    name: string;
    lastUpdatedTimestamp: number;
    isOrphan: boolean;
    isHollow: boolean;
    isStale: boolean;
}

interface IntegrityIssue {
    entityType: string;
    entityName: string;
    issue: string;
    refType?: string;
    refId?: string;
}

interface StorageBreakdown {
    type: EntityType;
    wipeKey: string;
    superset: Exclude<DataManagerSupersetId, 'all'>;
    label: string;
    subtitle?: string;
    icon: string;
    count: number;
    sizeBytes: number;
}

type ExclusionEntityType = 'character' | 'context' | 'location' | 'audioTrack' | 'transport' | 'event' | 'profile';

interface ExclusionEntry {
    entityType: ExclusionEntityType;
    id: string;
    name: string;
}

const utf8Encoder = new TextEncoder();

function measureJsonBytes(data: unknown): number {
    if (data === null || data === undefined) return 0;
    if (Array.isArray(data) && data.length === 0) return 0;
    try {
        return utf8Encoder.encode(JSON.stringify(data)).byteLength;
    } catch (error) {
        console.debug('[DataManagerModal] Using the fallback in measureJsonBytes() after an error:', error);
        return 0;
    }
}

function formatBytes(bytes: number): string {
    if (bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    const kb = bytes / 1024;
    if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
    const mb = kb / 1024;
    return `${mb.toFixed(2)} MB`;
}

const SUPERSET_TABS: { id: DataManagerSupersetId; label: string; icon: string }[] = [
    { id: 'all', label: 'All', icon: '🔍' },
    { id: 'universe', label: 'Universe', icon: entitySupersetIcons.universe },
    { id: 'assets', label: 'Assets', icon: entitySupersetIcons.asset },
    { id: 'components', label: 'Components', icon: entitySupersetIcons.component },
    { id: 'models', label: 'Models', icon: entitySupersetIcons.model },
    { id: 'strategies', label: 'Strategies', icon: entitySupersetIcons.strategy },
    { id: 'others', label: 'Others', icon: '🗂️' },
];

const ENTITY_TYPE_META: Record<EntityType, { icon: string; label: string; superset: Exclude<DataManagerSupersetId, 'all'> }> = {
    // Universe (strict 1:1 with ContextBar 'universe')
    interactionData: { icon: entityIcons.interactionData, label: 'Sessions', superset: 'universe' },
    profile: { icon: entityIcons.profile, label: 'Profiles', superset: 'universe' },
    world: { icon: entityIcons.world, label: 'Worlds', superset: 'universe' },
    account: { icon: entityIcons.account, label: 'Accounts', superset: 'universe' },
    multiplayerData: { icon: entityIcons.multiplayerData, label: 'Multiplayer Data', superset: 'universe' },

    // Assets (strict 1:1 with ContextBar 'assets')
    character: { icon: entityIcons.character, label: 'Characters', superset: 'assets' },
    context: { icon: entityIcons.context, label: 'Contexts', superset: 'assets' },
    location: { icon: entityIcons.location, label: 'Locations', superset: 'assets' },
    audioTrack: { icon: entityIcons.audioTrack, label: 'Audio Tracks', superset: 'assets' },
    transport: { icon: entityIcons.transport, label: 'Transports', superset: 'assets' },
    event: { icon: entityIcons.event, label: 'Events', superset: 'assets' },

    // Components (strict 1:1 with ContextBar 'components')
    promptBlock: { icon: entityIcons.promptBlock, label: 'Prompt Blocks', superset: 'components' },
    tokenSampler: { icon: entityIcons.tokenSampler, label: 'Token Samplers', superset: 'components' },
    stopPattern: { icon: entityIcons.stopPattern, label: 'Stop Patterns', superset: 'components' },
    summarizer: { icon: entityIcons.summarizer, label: 'Summarizers', superset: 'components' },
    retrievalConfiguration: { icon: entityIcons.retrievalConfiguration, label: 'Retrieval Configurations', superset: 'components' },
    applicationProgrammingInterfaceKeyContainer: { icon: entityIcons.applicationProgrammingInterfaceKeyContainer, label: 'API Key Containers', superset: 'components' },

    // Models (strict 1:1 with ContextBar 'models')
    languageModel: { icon: entityIcons.languageModel, label: 'Language Models', superset: 'models' },
    textToSpeechModel: { icon: entityIcons.textToSpeechModel, label: 'Text-To-Speech Models', superset: 'models' },
    speechToTextModel: { icon: entityIcons.speechToTextModel, label: 'Speech-To-Text Models', superset: 'models' },
    imageGenerationModel: { icon: entityIcons.imageGenerationModel, label: 'Image Generation Models', superset: 'models' },
    videoGenerationModel: { icon: entityIcons.videoGenerationModel, label: 'Video Generation Models', superset: 'models' },
    decisionModel: { icon: entityIcons.decisionModel, label: 'Decision Models', superset: 'models' },

    // Strategies (strict 1:1 with ContextBar 'strategies')
    languageModelStrategy: { icon: entityIcons.languageModelStrategy, label: 'Language Model Strategies', superset: 'strategies' },
    textToSpeechModelStrategy: { icon: entityIcons.textToSpeechModelStrategy, label: 'Text-To-Speech Model Strategies', superset: 'strategies' },
    speechToTextModelStrategy: { icon: entityIcons.speechToTextModelStrategy, label: 'Speech-To-Text Model Strategies', superset: 'strategies' },
    imageGenerationModelStrategy: { icon: entityIcons.imageGenerationModelStrategy, label: 'Image Generation Model Strategies', superset: 'strategies' },
    videoGenerationModelStrategy: { icon: entityIcons.videoGenerationModelStrategy, label: 'Video Generation Model Strategies', superset: 'strategies' },
    decisionModelStrategy: { icon: entityIcons.decisionModelStrategy, label: 'Decision Model Strategies', superset: 'strategies' },

    // Others
    memory: { icon: '🧠', label: 'Memories', superset: 'others' },
    entityFolder: { icon: entityIcons.entityFolder, label: 'Folders', superset: 'others' },
};

const EXCLUSION_TYPE_META: Record<ExclusionEntityType, { icon: string; label: string }> = {
    character: { icon: entityIcons.character, label: 'Characters' },
    context: { icon: entityIcons.context, label: 'Contexts' },
    location: { icon: entityIcons.location, label: 'Locations' },
    audioTrack: { icon: entityIcons.audioTrack, label: 'Audio Tracks' },
    transport: { icon: entityIcons.transport, label: 'Transports' },
    event: { icon: entityIcons.event, label: 'Events' },
    profile: { icon: entityIcons.profile, label: 'Profiles' },
};

const EXCLUSION_OPTIONS: ReadonlyArray<DropdownOption<ExclusionEntityType>> = (
    Object.keys(EXCLUSION_TYPE_META) as ExclusionEntityType[]
).map(key => ({
    value: key,
    label: `${EXCLUSION_TYPE_META[key].icon} ${EXCLUSION_TYPE_META[key].label}`,
}));

function isEntityHollow(
    type: EntityType,
    entity: unknown,
    nameIsMeaningful: boolean,
    descriptionIsMeaningful: boolean,
): boolean {
    const e = entity as { name?: string; description?: string };
    if (nameIsMeaningful && e.name && e.name.length > 0) return false;
    if (descriptionIsMeaningful && e.description && e.description.length > 0) return false;

    switch (type) {
        case 'character': {
            const c = entity as Character;
            const hasTextInjections = c.textCharacterInjections && c.textCharacterInjections.length > 0;
            const hasNonEmptyTextInjection = hasTextInjections && c.textCharacterInjections.some(ti =>
                (ti.textCharacters && ti.textCharacters.length > 0) ||
                (ti.textCharacterInjectionBindings && ti.textCharacterInjectionBindings.length > 0) ||
                (ti.textCharacterWeights && Object.keys(ti.textCharacterWeights).length > 0)
            );
            const hasDialoguePrompts = c.dialoguePrompts && c.dialoguePrompts.length > 0;
            const hasNonEmptyDialoguePrompt = hasDialoguePrompts && c.dialoguePrompts?.some(dp => dp.text);
            const hasKnowledgePrompts = c.knowledgePrompts && c.knowledgePrompts.length > 0;
            const hasNonEmptyKnowledgePrompt = hasKnowledgePrompts && c.knowledgePrompts?.some(kp => kp.text);
            const hasStarterPrompts = c.starterPrompts && c.starterPrompts.length > 0;
            return !(c.systemPrompt || c.appearancePrompt || hasNonEmptyDialoguePrompt || hasNonEmptyKnowledgePrompt || c.thinkPrompt || hasStarterPrompts)
                && !(c.images && Object.keys(c.images).length > 0)
                && !(c.memories && Object.values(c.memories).some(arr => arr.length > 0))
                && !(c.tools && Object.values(c.tools).some(v => v))
                && !(c.clothings && c.clothings.length > 0)
                && !hasNonEmptyTextInjection;
        }
        case 'context': {
            const c = entity as Context;
            return !c.text && !(c.urls?.length) && !(c.searchTerms?.length) && !(c.images?.length) && !c.searchEngine;
        }
        case 'location': {
            const l = entity as Location;
            return !l.text && !(l.images?.length) && !(l.locationIdBindings?.length) && !(l.characterWeights && Object.keys(l.characterWeights).length > 0);
        }
        case 'audioTrack': {
            const a = entity as AudioTrack;
            return !a.filename;
        }
        case 'transport': {
            const t = entity as Transport;
            return !t.description
                && !(t.images?.length)
                && !(t.ownerIdBindings?.length)
                && !(t.regularExpressionActivationTriggers?.length);
        }
        case 'event': {
            const ev = entity as Event;
            return !ev.text
                && !(ev.images?.length)
                && !(ev.inventoryChange && Object.keys(ev.inventoryChange).length > 0)
                && !(ev.physicalKeyChange && Object.keys(ev.physicalKeyChange).length > 0)
                && !(ev.remoteKeyChange && Object.keys(ev.remoteKeyChange).length > 0)
                && !(ev.toolChange && Object.keys(ev.toolChange).length > 0)
                && !(ev.characterIdBindings?.length)
                && !(ev.locationIdBindings?.length)
                && !(ev.eventIdBindings?.length)
                && !(ev.regularExpressionActivationTriggers?.length);
        }
        case 'world': {
            const w = entity as World;
            return !w.characterIds?.length
                && !w.contextIds?.length
                && !w.locationIds?.length
                && !w.audioTrackIds?.length
                && !w.transportIds?.length
                && !w.eventIds?.length;
        }
        case 'languageModel': {
            const m = entity as LanguageModel;
            return !m.model && !m.apiKey;
        }
        case 'textToSpeechModel': {
            const m = entity as TextToSpeechModel;
            return !m.model && !m.apiKey;
        }
        case 'speechToTextModel': {
            const m = entity as SpeechToTextModel;
            return !m.model && !m.apiKey;
        }
        case 'imageGenerationModel': {
            const m = entity as ImageGenerationModel;
            return !m.model && !m.apiKey;
        }
        case 'videoGenerationModel': {
            const m = entity as VideoGenerationModel;
            return !m.model && !m.apiKey;
        }
        case 'decisionModel': {
            const m = entity as DecisionModel;
            return !m.model && !m.apiKey;
        }
        case 'promptBlock': {
            const p = entity as PromptBlock;
            return !p.text && !(p.images?.length);
        }
        case 'tokenSampler': {
            const s = entity as TokenSampler;
            const hasParams = s.parameters && Object.keys(s.parameters).length > 0;
            return !hasParams && !(s.stopPatterns?.length);
        }
        case 'stopPattern': {
            const sp = entity as StopPattern;
            return !sp.pattern;
        }
        case 'summarizer': {
            return false;
        }
        case 'retrievalConfiguration': {
            return false;
        }
        case 'applicationProgrammingInterfaceKeyContainer': {
            const c = entity as ApplicationProgrammingInterfaceKeyContainer;
            if (!c.applicationProgrammingInterfaceKeys) return true;
            return !Object.values(c.applicationProgrammingInterfaceKeys).some(
                arr => Array.isArray(arr) && arr.some(entry => Boolean(entry?.key?.trim()))
            );
        }
        case 'profile':
            return false;
        case 'languageModelStrategy': {
            const s = entity as LanguageModelStrategy;
            return !(s.languageModelIds?.length);
        }
        case 'textToSpeechModelStrategy': {
            const s = entity as TextToSpeechModelStrategy;
            return !(s.textToSpeechModelIds?.length);
        }
        case 'speechToTextModelStrategy': {
            const s = entity as SpeechToTextModelStrategy;
            return !(s.speechToTextModelIds?.length);
        }
        case 'imageGenerationModelStrategy': {
            const s = entity as ImageGenerationModelStrategy;
            return !(s.imageGenerationModelIds?.length);
        }
        case 'videoGenerationModelStrategy': {
            const s = entity as VideoGenerationModelStrategy;
            return !(s.videoGenerationModelIds?.length);
        }
        case 'decisionModelStrategy': {
            const s = entity as DecisionModelStrategy;
            return !(s.decisionModelIds?.length);
        }
        case 'account': {
            const a = entity as Account;
            return !a.username;
        }
        case 'multiplayerData': {
            const md = entity as MultiplayerData;
            return !(md.interactionDataIds?.length) && !(md.pendingAccountIds?.length) && Object.keys(md.multiplayerDataAccountConfigurations || {}).length === 0;
        }
        case 'entityFolder': {
            const f = entity as EntityFolder;
            return !f.itemIds?.length;
        }
        case 'memory': {
            const m = entity as Memory;
            return !m.text;
        }
        case 'interactionData':
            return false;
    }
}

function formatDate(ts: number): string {
    if (!ts) return '—';
    const d = new Date(ts);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function daysAgo(ts: number): number {
    if (!ts) return Number.POSITIVE_INFINITY;
    return Math.floor((Date.now() - ts) / 86400000);
}

export function DataManagerModal({
    onDeleteMemory,
}: DataManagerModalProps) {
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
        onDeleteEntityFolder,
    } = useRuntimeStore();

    const safeTransports = useMemo(() => allTransports || [], [allTransports]);
    const safeEvents = useMemo(() => allEvents || [], [allEvents]);
    const safeSummarizers = useMemo(() => allSummarizers || [], [allSummarizers]);
    const safeApplicationProgrammingInterfaceKeyContainers = useMemo(
        () => allApplicationProgrammingInterfaceKeyContainers || [],
        [allApplicationProgrammingInterfaceKeyContainers]
    );
    const onClose = modals.dataManager.onClose;

    const allMemories = useMemo<Memory[]>(() => {
        return allCharacters.flatMap(c => Object.values(c.memories || {}).flat());
    }, [allCharacters]);

    // Strip embedded memories when measuring character JSON bytes so memories aren't double-counted
    const allCharactersWithoutMemories = useMemo(() => {
        return allCharacters.map(c => ({ ...c, memories: undefined }));
    }, [allCharacters]);

    const [activeTab, setActiveTab] = useState<TabId>('storage');
    const [activeSuperset, setActiveSuperset] = useState<DataManagerSupersetId>('all');
    const [cleanupItems, setCleanupItems] = useState<CleanupItem[]>([]);
    const [integrityIssues, setIntegrityIssues] = useState<IntegrityIssue[]>([]);
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [searchQuery, setSearchQuery] = useState('');
    const [showOrphans, setShowOrphans] = useState(true);
    const [showHollows, setShowHollows] = useState(true);
    const [showStale, setShowStale] = useState(true);
    const [staleDaysCleanup, setStaleDaysCleanup] = useState(90);
    const [nameIsMeaningful, setNameIsMeaningful] = useState(false);
    const [descriptionIsMeaningful, setDescriptionIsMeaningful] = useState(false);
    const [sortField, setSortField] = useState<SortField>('name');
    const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
    const [staleDaysThreshold, setStaleDaysThreshold] = useState(30);
    const [minMessagesThreshold, setMinMessagesThreshold] = useState(3);
    const [includeStale, setIncludeStale] = useState(true);
    const [includeLowMessage, setIncludeLowMessage] = useState(false);
    const [exclusions, setExclusions] = useState<ExclusionEntry[]>([]);
    const [exclusionDropdownType, setExclusionDropdownType] = useState<ExclusionEntityType>('character');
    const [exclusionSearchQuery, setExclusionSearchQuery] = useState('');
    const [isExclusionDropdownOpen, setIsExclusionDropdownOpen] = useState(false);
    const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
    const [confirmDangerAction, setConfirmDangerAction] = useState<string | null>(null);
    const [isScanning, setIsScanning] = useState(false);
    const { addToast } = useToast();

    const [anchorTimeMs] = useState(() => Date.now());
    const staleCutoffMs = anchorTimeMs - staleDaysThreshold * 86400000;

    // ─── Delete function resolver via entityModals ───
    const getDeleteFn = useCallback((type: EntityType): ((id: string) => void) => {
        switch (type) {
            case 'character': return entityModals.getModalProperties<Character>('character').onDelete;
            case 'context': return entityModals.getModalProperties<Context>('context').onDelete;
            case 'location': return entityModals.getModalProperties<Location>('location').onDelete;
            case 'audioTrack': return entityModals.getModalProperties<AudioTrack>('audioTrack').onDelete;
            case 'transport': return entityModals.getModalProperties<Transport>('transport').onDelete;
            case 'event': return entityModals.getModalProperties<Event>('event').onDelete;
            case 'world': return entityModals.getModalProperties<World>('world').onDelete;
            case 'languageModel': return entityModals.getModalProperties<LanguageModel>('languageModel').onDelete;
            case 'textToSpeechModel': return entityModals.getModalProperties<TextToSpeechModel>('textToSpeechModel').onDelete;
            case 'speechToTextModel': return entityModals.getModalProperties<SpeechToTextModel>('speechToTextModel').onDelete;
            case 'imageGenerationModel': return entityModals.getModalProperties<ImageGenerationModel>('imageGenerationModel').onDelete;
            case 'videoGenerationModel': return entityModals.getModalProperties<VideoGenerationModel>('videoGenerationModel').onDelete;
            case 'decisionModel': return entityModals.getModalProperties<DecisionModel>('decisionModel').onDelete;
            case 'promptBlock': return entityModals.getModalProperties<PromptBlock>('promptBlock').onDelete;
            case 'tokenSampler': return entityModals.getModalProperties<TokenSampler>('tokenSampler').onDelete;
            case 'stopPattern': return entityModals.getModalProperties<StopPattern>('stopPattern').onDelete;
            case 'summarizer': return entityModals.getModalProperties<Summarizer>('summarizer').onDelete;
            case 'retrievalConfiguration': return entityModals.getModalProperties<RetrievalConfiguration>('retrievalConfiguration').onDelete;
            case 'applicationProgrammingInterfaceKeyContainer': return entityModals.getModalProperties<ApplicationProgrammingInterfaceKeyContainer>('applicationProgrammingInterfaceKeyContainer').onDelete;
            case 'profile': return entityModals.getModalProperties<Profile>('profile').onDelete;
            case 'languageModelStrategy': return entityModals.getModalProperties<LanguageModelStrategy>('languageModelStrategy').onDelete;
            case 'textToSpeechModelStrategy': return entityModals.getModalProperties<TextToSpeechModelStrategy>('textToSpeechModelStrategy').onDelete;
            case 'speechToTextModelStrategy': return entityModals.getModalProperties<SpeechToTextModelStrategy>('speechToTextModelStrategy').onDelete;
            case 'imageGenerationModelStrategy': return entityModals.getModalProperties<ImageGenerationModelStrategy>('imageGenerationModelStrategy').onDelete;
            case 'videoGenerationModelStrategy': return entityModals.getModalProperties<VideoGenerationModelStrategy>('videoGenerationModelStrategy').onDelete;
            case 'decisionModelStrategy': return entityModals.getModalProperties<DecisionModelStrategy>('decisionModelStrategy').onDelete;
            case 'account': return entityModals.getModalProperties<Account>('account').onDelete;
            case 'multiplayerData': return entityModals.getModalProperties<MultiplayerData>('multiplayerData').onDelete;
            case 'entityFolder': return onDeleteEntityFolder;
            case 'memory': return onDeleteMemory;
            case 'interactionData': return entityModals.getModalProperties('interactionData').onDelete;
            default: return () => {};
        }
    }, [entityModals, onDeleteMemory, onDeleteEntityFolder]);

    const isInteractionDataABranchStem = useCallback((id: string) => {
        return allRawInteractionDataShells.some(shell => shell.parentInteractionDataId === id);
    }, [allRawInteractionDataShells]);

    // ─── Real-Time Unique & Total Message IDs from Session Shells ───
    const messageStorageStats = useMemo(() => {
        const uniqueMessageIds = new Set<string>();
        let totalReferences = 0;

        for (const shell of allRawInteractionDataShells) {
            for (const msgIds of Object.values(shell.interactionHistories || {})) {
                if (!Array.isArray(msgIds)) continue;
                for (const id of msgIds) {
                    if (id) {
                        uniqueMessageIds.add(id);
                        totalReferences++;
                    }
                }
            }
        }

        const idIndexBytes = measureJsonBytes(Array.from(uniqueMessageIds));
        const estimatedPayloadBytes = uniqueMessageIds.size * 1536;

        return {
            uniqueCount: uniqueMessageIds.size,
            totalReferences,
            idIndexBytes,
            estimatedPayloadBytes,
            totalBytes: idIndexBytes + estimatedPayloadBytes,
        };
    }, [allRawInteractionDataShells]);

    const storageBreakdown = useMemo<StorageBreakdown[]>(() => {
        return [
            // Universe
            {
                type: 'interactionData',
                wipeKey: 'chats',
                superset: 'universe',
                label: 'Sessions (Shells & ID Maps)',
                subtitle: `${allRawInteractionDataShells.length} session${allRawInteractionDataShells.length === 1 ? '' : 's'} • ${messageStorageStats.totalReferences} message ref${messageStorageStats.totalReferences === 1 ? '' : 's'}`,
                icon: entityIcons.interactionData,
                count: allRawInteractionDataShells.length,
                sizeBytes: measureJsonBytes(allRawInteractionDataShells),
            },
            { type: 'profile', wipeKey: 'profiles', superset: 'universe', label: 'Profiles', icon: entityIcons.profile, count: allProfiles.length, sizeBytes: measureJsonBytes(allProfiles) },
            { type: 'world', wipeKey: 'worlds', superset: 'universe', label: 'Worlds', icon: entityIcons.world, count: allWorlds.length, sizeBytes: measureJsonBytes(allWorlds) },
            { type: 'account', wipeKey: 'accounts', superset: 'universe', label: 'Accounts', icon: entityIcons.account, count: allAccounts.length, sizeBytes: measureJsonBytes(allAccounts) },
            { type: 'multiplayerData', wipeKey: 'multiplayerData', superset: 'universe', label: 'Multiplayer Data', icon: entityIcons.multiplayerData, count: allMultiplayerData.length, sizeBytes: measureJsonBytes(allMultiplayerData) },

            // Assets
            { type: 'character', wipeKey: 'characters', superset: 'assets', label: 'Characters', icon: entityIcons.character, count: allCharacters.length, sizeBytes: measureJsonBytes(allCharactersWithoutMemories) },
            { type: 'context', wipeKey: 'contexts', superset: 'assets', label: 'Contexts', icon: entityIcons.context, count: allContexts.length, sizeBytes: measureJsonBytes(allContexts) },
            { type: 'location', wipeKey: 'locations', superset: 'assets', label: 'Locations', icon: entityIcons.location, count: allLocations.length, sizeBytes: measureJsonBytes(allLocations) },
            { type: 'audioTrack', wipeKey: 'audioTracks', superset: 'assets', label: 'Audio Tracks', icon: entityIcons.audioTrack, count: allAudioTracks.length, sizeBytes: measureJsonBytes(allAudioTracks) },
            { type: 'transport', wipeKey: 'transports', superset: 'assets', label: 'Transports', icon: entityIcons.transport, count: safeTransports.length, sizeBytes: measureJsonBytes(safeTransports) },
            { type: 'event', wipeKey: 'events', superset: 'assets', label: 'Events', icon: entityIcons.event, count: safeEvents.length, sizeBytes: measureJsonBytes(safeEvents) },

            // Components
            { type: 'promptBlock', wipeKey: 'promptBlocks', superset: 'components', label: 'Prompt Blocks', icon: entityIcons.promptBlock, count: allPromptBlocks.length, sizeBytes: measureJsonBytes(allPromptBlocks) },
            { type: 'tokenSampler', wipeKey: 'tokenSamplers', superset: 'components', label: 'Token Samplers', icon: entityIcons.tokenSampler, count: allTokenSamplers.length, sizeBytes: measureJsonBytes(allTokenSamplers) },
            { type: 'stopPattern', wipeKey: 'stopPatterns', superset: 'components', label: 'Stop Patterns', icon: entityIcons.stopPattern, count: allStopPatterns.length, sizeBytes: measureJsonBytes(allStopPatterns) },
            { type: 'summarizer', wipeKey: 'summarizers', superset: 'components', label: 'Summarizers', icon: entityIcons.summarizer, count: safeSummarizers.length, sizeBytes: measureJsonBytes(safeSummarizers) },
            { type: 'retrievalConfiguration', wipeKey: 'retrievalConfigurations', superset: 'components', label: 'Retrieval Configurations', icon: entityIcons.retrievalConfiguration, count: allRetrievalConfigurations.length, sizeBytes: measureJsonBytes(allRetrievalConfigurations) },
            { type: 'applicationProgrammingInterfaceKeyContainer', wipeKey: 'applicationProgrammingInterfaceKeyContainers', superset: 'components', label: 'API Key Containers', icon: entityIcons.applicationProgrammingInterfaceKeyContainer, count: safeApplicationProgrammingInterfaceKeyContainers.length, sizeBytes: measureJsonBytes(safeApplicationProgrammingInterfaceKeyContainers) },

            // Models
            { type: 'languageModel', wipeKey: 'models', superset: 'models', label: 'Language Models', icon: entityIcons.languageModel, count: allLanguageModels.length, sizeBytes: measureJsonBytes(allLanguageModels) },
            { type: 'textToSpeechModel', wipeKey: 'textToSpeechModels', superset: 'models', label: 'Text-To-Speech Models', icon: entityIcons.textToSpeechModel, count: allTextToSpeechModels.length, sizeBytes: measureJsonBytes(allTextToSpeechModels) },
            { type: 'speechToTextModel', wipeKey: 'speechToTextModels', superset: 'models', label: 'Speech-To-Text Models', icon: entityIcons.speechToTextModel, count: allSpeechToTextModels.length, sizeBytes: measureJsonBytes(allSpeechToTextModels) },
            { type: 'imageGenerationModel', wipeKey: 'imageGenerationModels', superset: 'models', label: 'Image Generation Models', icon: entityIcons.imageGenerationModel, count: allImageGenerationModels.length, sizeBytes: measureJsonBytes(allImageGenerationModels) },
            { type: 'videoGenerationModel', wipeKey: 'videoGenerationModels', superset: 'models', label: 'Video Generation Models', icon: entityIcons.videoGenerationModel, count: allVideoGenerationModels.length, sizeBytes: measureJsonBytes(allVideoGenerationModels) },
            { type: 'decisionModel', wipeKey: 'decisionModels', superset: 'models', label: 'Decision Models', icon: entityIcons.decisionModel, count: allDecisionModels.length, sizeBytes: measureJsonBytes(allDecisionModels) },

            // Strategies
            { type: 'languageModelStrategy', wipeKey: 'languageModelStrategies', superset: 'strategies', label: 'Language Model Strategies', icon: entityIcons.languageModelStrategy, count: allLanguageModelStrategies.length, sizeBytes: measureJsonBytes(allLanguageModelStrategies) },
            { type: 'textToSpeechModelStrategy', wipeKey: 'textToSpeechModelStrategies', superset: 'strategies', label: 'Text-To-Speech Model Strategies', icon: entityIcons.textToSpeechModelStrategy, count: allTextToSpeechModelStrategies.length, sizeBytes: measureJsonBytes(allTextToSpeechModelStrategies) },
            { type: 'speechToTextModelStrategy', wipeKey: 'speechToTextModelStrategies', superset: 'strategies', label: 'Speech-To-Text Model Strategies', icon: entityIcons.speechToTextModelStrategy, count: allSpeechToTextModelStrategies.length, sizeBytes: measureJsonBytes(allSpeechToTextModelStrategies) },
            { type: 'imageGenerationModelStrategy', wipeKey: 'imageGenerationModelStrategies', superset: 'strategies', label: 'Image Generation Model Strategies', icon: entityIcons.imageGenerationModelStrategy, count: allImageGenerationModelStrategies.length, sizeBytes: measureJsonBytes(allImageGenerationModelStrategies) },
            { type: 'videoGenerationModelStrategy', wipeKey: 'videoGenerationModelStrategies', superset: 'strategies', label: 'Video Generation Model Strategies', icon: entityIcons.videoGenerationModelStrategy, count: allVideoGenerationModelStrategies.length, sizeBytes: measureJsonBytes(allVideoGenerationModelStrategies) },
            { type: 'decisionModelStrategy', wipeKey: 'decisionModelStrategies', superset: 'strategies', label: 'Decision Model Strategies', icon: entityIcons.decisionModelStrategy, count: allDecisionModelStrategies.length, sizeBytes: measureJsonBytes(allDecisionModelStrategies) },

            // Others
            { type: 'memory', wipeKey: 'memories', superset: 'others', label: 'Memories', icon: '🧠', count: allMemories.length, sizeBytes: measureJsonBytes(allMemories) },
            { type: 'entityFolder', wipeKey: 'folders', superset: 'others', label: 'Folders', icon: entityIcons.entityFolder, count: allEntityFolders.length, sizeBytes: measureJsonBytes(allEntityFolders) },
        ];
    }, [
        allCharacters.length, allCharactersWithoutMemories, allContexts, allLocations, allAudioTracks, safeTransports, safeEvents, allWorlds,
        allLanguageModels, allTextToSpeechModels, allSpeechToTextModels, allImageGenerationModels,
        allVideoGenerationModels, allDecisionModels,
        allPromptBlocks, allTokenSamplers, allStopPatterns, safeSummarizers, allRetrievalConfigurations, safeApplicationProgrammingInterfaceKeyContainers,
        allProfiles,
        allLanguageModelStrategies, allTextToSpeechModelStrategies, allSpeechToTextModelStrategies,
        allImageGenerationModelStrategies, allVideoGenerationModelStrategies, allDecisionModelStrategies,
        allAccounts, allMultiplayerData, allEntityFolders, allMemories, allRawInteractionDataShells,
        messageStorageStats.totalReferences,
    ]);

    const filteredStorageBreakdown = useMemo(() => {
        if (activeSuperset === 'all') return storageBreakdown;
        return storageBreakdown.filter(item => item.superset === activeSuperset);
    }, [storageBreakdown, activeSuperset]);

    const showMessageStorageRow = activeSuperset === 'all' || activeSuperset === 'others';

    const scanCleanup = useCallback(() => {
        setIsScanning(true);
        const charIdSet = new Set(allCharacters.map(c => c.id));
        const ctxIdSet = new Set(allContexts.map(c => c.id));
        const locIdSet = new Set(allLocations.map(l => l.id));
        const audioIdSet = new Set(allAudioTracks.map(a => a.id));
        const transportIdSet = new Set(safeTransports.map(t => t.id));
        const eventIdSet = new Set(safeEvents.map(e => e.id));
        const modelIdSet = new Set(allLanguageModels.map(m => m.id));
        const textToSpeechModelIdSet = new Set(allTextToSpeechModels.map(m => m.id));
        const speechToTextModelIdSet = new Set(allSpeechToTextModels.map(m => m.id));
        const imageModelIdSet = new Set(allImageGenerationModels.map(m => m.id));
        const videoModelIdSet = new Set(allVideoGenerationModels.map(m => m.id));
        const decisionModelIdSet = new Set(allDecisionModels.map(m => m.id));
        const pbIdSet = new Set(allPromptBlocks.map(b => b.id));
        const tokenSamplerIdSet = new Set(allTokenSamplers.map(s => s.id));
        const stopPatternIdSet = new Set(allStopPatterns.map(sp => sp.id));
        const summarizerIdSet = new Set(safeSummarizers.map(s => s.id));
        const retrievalConfigIdSet = new Set(allRetrievalConfigurations.map(rc => rc.id));
        const profileIdSet = new Set(allProfiles.map(p => p.id));
        const memoryIdSet = new Set(allMemories.map(m => m.id));
        const accountIdSet = new Set(allAccounts.map(a => a.id));
        const chatIdSet = new Set(allRawInteractionDataShells.filter(s => s.id).map(s => s.id));

        const referencedCharIds = new Set<string>();
        const referencedCtxIds = new Set<string>();
        const referencedLocIds = new Set<string>();
        const referencedAudioIds = new Set<string>();
        const referencedTransportIds = new Set<string>();
        const referencedEventIds = new Set<string>();
        const referencedModelIds = new Set<string>();
        const referencedTextToSpeechModelIds = new Set<string>();
        const referencedSpeechToTextModelIds = new Set<string>();
        const referencedImageModelIds = new Set<string>();
        const referencedVideoModelIds = new Set<string>();
        const referencedDecisionModelIds = new Set<string>();
        const referencedPbIds = new Set<string>();
        const referencedTokenSamplerIds = new Set<string>();
        const referencedStopPatternIds = new Set<string>();
        const referencedSummarizerIds = new Set<string>();
        const referencedRetrievalConfigIds = new Set<string>();
        const referencedProfileIds = new Set<string>();
        const referencedMemoryIds = new Set<string>();
        const referencedAccountIds = new Set<string>();
        const referencedMultiplayerDataIds = new Set<string>();

        for (const world of allWorlds) {
            for (const id of world.characterIds) if (charIdSet.has(id)) referencedCharIds.add(id);
            for (const id of world.contextIds) if (ctxIdSet.has(id)) referencedCtxIds.add(id);
            for (const id of world.locationIds) if (locIdSet.has(id)) referencedLocIds.add(id);
            for (const id of world.audioTrackIds) if (audioIdSet.has(id)) referencedAudioIds.add(id);
            for (const id of (world.transportIds || [])) if (transportIdSet.has(id)) referencedTransportIds.add(id);
            for (const id of (world.eventIds || [])) if (eventIdSet.has(id)) referencedEventIds.add(id);
            if (world.profileId && profileIdSet.has(world.profileId)) referencedProfileIds.add(world.profileId);
        }

        for (const shell of allRawInteractionDataShells) {
            for (const id of (shell.participantIds || [])) if (charIdSet.has(id)) referencedCharIds.add(id);
            for (const id of (shell.contextIds || [])) if (ctxIdSet.has(id)) referencedCtxIds.add(id);
            for (const id of (shell.locationIds || [])) if (locIdSet.has(id)) referencedLocIds.add(id);
            for (const id of (shell.audioTrackIds || [])) if (audioIdSet.has(id)) referencedAudioIds.add(id);
            for (const id of (shell.transportIds || [])) if (transportIdSet.has(id)) referencedTransportIds.add(id);
            for (const id of (shell.eventIds || [])) if (eventIdSet.has(id)) referencedEventIds.add(id);
            if (shell.profileId && profileIdSet.has(shell.profileId)) referencedProfileIds.add(shell.profileId);
        }

        for (const c of allCharacters) {
            if (c.languageModelTokenSampler?.id && tokenSamplerIdSet.has(c.languageModelTokenSampler.id)) referencedTokenSamplerIds.add(c.languageModelTokenSampler.id);
            if (c.textToSpeechModelTokenSampler?.id && tokenSamplerIdSet.has(c.textToSpeechModelTokenSampler.id)) referencedTokenSamplerIds.add(c.textToSpeechModelTokenSampler.id);
            if (c.stopPatterns) {
                for (const sp of c.stopPatterns) {
                    if (stopPatternIdSet.has(sp.id)) referencedStopPatternIds.add(sp.id);
                }
            }
            if (c.dialogueRetrievalConfiguration?.id && retrievalConfigIdSet.has(c.dialogueRetrievalConfiguration.id)) referencedRetrievalConfigIds.add(c.dialogueRetrievalConfiguration.id);
            if (c.starterPromptRetrievalConfiguration?.id && retrievalConfigIdSet.has(c.starterPromptRetrievalConfiguration.id)) referencedRetrievalConfigIds.add(c.starterPromptRetrievalConfiguration.id);
            if (c.knowledgeRetrievalConfiguration?.id && retrievalConfigIdSet.has(c.knowledgeRetrievalConfiguration.id)) referencedRetrievalConfigIds.add(c.knowledgeRetrievalConfiguration.id);
            if (c.memoryRetrievalConfiguration?.id && retrievalConfigIdSet.has(c.memoryRetrievalConfiguration.id)) referencedRetrievalConfigIds.add(c.memoryRetrievalConfiguration.id);
            if (c.memories) {
                for (const memArr of Object.values(c.memories)) {
                    for (const mem of memArr) {
                        if (mem.id && memoryIdSet.has(mem.id)) referencedMemoryIds.add(mem.id);
                    }
                }
            }
        }

        for (const p of allProfiles) {
            for (const entry of (p.inputStrategy || [])) {
                if (pbIdSet.has(entry)) referencedPbIds.add(entry);
            }
            for (const s of (p.summarizers || [])) {
                if (s?.id && summarizerIdSet.has(s.id)) referencedSummarizerIds.add(s.id);
            }
            const tokenSamplerRefs = [
                p.characterLanguageModelTokenSampler?.id,
                p.characterTextToSpeechModelTokenSampler?.id,
                p.webpageSummarizationTokenSampler?.id,
                p.interactionDataSummarizationTokenSampler?.id,
            ];
            for (const sId of tokenSamplerRefs) {
                if (sId && tokenSamplerIdSet.has(sId)) referencedTokenSamplerIds.add(sId);
            }
            const stopPatternRefs = [
                p.characterStopPattern?.id,
                p.webpageSummarizationStopPattern?.id,
                p.interactionDataSummarizationStopPattern?.id,
            ];
            for (const spId of stopPatternRefs) {
                if (spId && stopPatternIdSet.has(spId)) referencedStopPatternIds.add(spId);
            }
            const rcRefs = [
                p.characterDialogueRetrievalConfiguration?.id,
                p.characterStarterPromptRetrievalConfiguration?.id,
                p.characterKnowledgeRetrievalConfiguration?.id,
                p.characterMemoryRetrievalConfiguration?.id,
            ];
            for (const rcId of rcRefs) {
                if (rcId && retrievalConfigIdSet.has(rcId)) referencedRetrievalConfigIds.add(rcId);
            }
        }

        for (const sm of safeSummarizers) {
            if (sm.summaryModelId && modelIdSet.has(sm.summaryModelId)) {
                referencedModelIds.add(sm.summaryModelId);
            }
        }

        for (const s of allTokenSamplers) {
            if (referencedTokenSamplerIds.has(s.id)) {
                for (const sp of (s.stopPatterns || [])) {
                    if (stopPatternIdSet.has(sp.id)) referencedStopPatternIds.add(sp.id);
                }
            }
        }

        for (const s of allLanguageModelStrategies) {
            for (const modelId of (s.languageModelIds || [])) {
                if (modelIdSet.has(modelId)) referencedModelIds.add(modelId);
            }
        }
        for (const s of allTextToSpeechModelStrategies) {
            for (const modelId of (s.textToSpeechModelIds || [])) {
                if (textToSpeechModelIdSet.has(modelId)) referencedTextToSpeechModelIds.add(modelId);
            }
        }
        for (const s of allSpeechToTextModelStrategies) {
            for (const modelId of (s.speechToTextModelIds || [])) {
                if (speechToTextModelIdSet.has(modelId)) referencedSpeechToTextModelIds.add(modelId);
            }
        }
        for (const s of allImageGenerationModelStrategies) {
            for (const modelId of (s.imageGenerationModelIds || [])) {
                if (imageModelIdSet.has(modelId)) referencedImageModelIds.add(modelId);
            }
        }
        for (const s of allVideoGenerationModelStrategies) {
            for (const modelId of (s.videoGenerationModelIds || [])) {
                if (videoModelIdSet.has(modelId)) referencedVideoModelIds.add(modelId);
            }
        }
        for (const s of allDecisionModelStrategies) {
            for (const modelId of (s.decisionModelIds || [])) {
                if (decisionModelIdSet.has(modelId)) referencedDecisionModelIds.add(modelId);
            }
        }

        for (const ctx of allContexts) {
            for (const binding of (ctx.characterIdBindings || [])) if (charIdSet.has(binding)) referencedCharIds.add(binding);
            for (const binding of (ctx.locationIdBindings || [])) if (locIdSet.has(binding)) referencedLocIds.add(binding);
            for (const binding of (ctx.transportIdBindings || [])) if (transportIdSet.has(binding)) referencedTransportIds.add(binding);
            for (const binding of (ctx.eventIdBindings || [])) if (eventIdSet.has(binding)) referencedEventIds.add(binding);
        }

        for (const loc of allLocations) {
            for (const binding of (loc.characterIdBindings || [])) if (charIdSet.has(binding)) referencedCharIds.add(binding);
            for (const binding of (loc.locationIdBindings || [])) if (locIdSet.has(binding)) referencedLocIds.add(binding);
            for (const binding of (loc.ownerIdBindings || [])) if (charIdSet.has(binding)) referencedCharIds.add(binding);
            if (loc.transportIdEnergyRegenerationRateMultiplier) {
                for (const tId of Object.keys(loc.transportIdEnergyRegenerationRateMultiplier)) {
                    if (transportIdSet.has(tId)) referencedTransportIds.add(tId);
                }
            }
            if (loc.transportIdEnergyRegenerationRate) {
                for (const tId of Object.keys(loc.transportIdEnergyRegenerationRate)) {
                    if (transportIdSet.has(tId)) referencedTransportIds.add(tId);
                }
            }
        }

        for (const at of allAudioTracks) {
            for (const binding of (at.locationIdBindings || [])) if (locIdSet.has(binding)) referencedLocIds.add(binding);
            for (const binding of (at.eventIdBindings || [])) if (eventIdSet.has(binding)) referencedEventIds.add(binding);
            for (const binding of (at.transportIdBindings || [])) if (transportIdSet.has(binding)) referencedTransportIds.add(binding);
            for (const binding of (at.contextIdBindings || [])) if (ctxIdSet.has(binding)) referencedCtxIds.add(binding);
            for (const binding of (at.characterIdBindings || [])) if (charIdSet.has(binding)) referencedCharIds.add(binding);
        }

        for (const tr of safeTransports) {
            for (const ownerId of (tr.ownerIdBindings || [])) {
                if (charIdSet.has(ownerId)) referencedCharIds.add(ownerId);
            }
        }

        for (const ev of safeEvents) {
            for (const cId of (ev.characterIdBindings || [])) if (charIdSet.has(cId)) referencedCharIds.add(cId);
            for (const lId of (ev.locationIdBindings || [])) if (locIdSet.has(lId)) referencedLocIds.add(lId);
            for (const eId of (ev.eventIdBindings || [])) if (eventIdSet.has(eId)) referencedEventIds.add(eId);
            if (ev.physicalKeyChange) {
                for (const keyId of Object.keys(ev.physicalKeyChange)) {
                    if (locIdSet.has(keyId)) referencedLocIds.add(keyId);
                    if (transportIdSet.has(keyId)) referencedTransportIds.add(keyId);
                }
            }
            if (ev.remoteKeyChange) {
                for (const keyId of Object.keys(ev.remoteKeyChange)) {
                    if (locIdSet.has(keyId)) referencedLocIds.add(keyId);
                    if (transportIdSet.has(keyId)) referencedTransportIds.add(keyId);
                }
            }
        }

        for (const pb of allPromptBlocks) {
            for (const binding of (pb.characterIdBindings || [])) if (charIdSet.has(binding)) referencedCharIds.add(binding);
            for (const binding of (pb.contextIdBindings || [])) if (ctxIdSet.has(binding)) referencedCtxIds.add(binding);
            for (const binding of (pb.locationIdBindings || [])) if (locIdSet.has(binding)) referencedLocIds.add(binding);
            for (const binding of (pb.transportIdBindings || [])) if (transportIdSet.has(binding)) referencedTransportIds.add(binding);
            for (const binding of (pb.eventIdBindings || [])) if (eventIdSet.has(binding)) referencedEventIds.add(binding);
        }

        for (const md of allMultiplayerData) {
            for (const id of md.pendingAccountIds || []) if (accountIdSet.has(id)) referencedAccountIds.add(id);
            for (const [acctId, cfg] of Object.entries(md.multiplayerDataAccountConfigurations || {})) {
                if (accountIdSet.has(acctId)) referencedAccountIds.add(acctId);
                if (cfg.protagonistCharacterId && charIdSet.has(cfg.protagonistCharacterId)) referencedCharIds.add(cfg.protagonistCharacterId);
                for (const cId of cfg.whitelistedCharacterIds || []) if (charIdSet.has(cId)) referencedCharIds.add(cId);
                for (const cId of cfg.blacklistedCharacterIds || []) if (charIdSet.has(cId)) referencedCharIds.add(cId);
                for (const cId of cfg.pendingCharacterIds || []) if (charIdSet.has(cId)) referencedCharIds.add(cId);
            }
        }

        for (const md of allMultiplayerData) {
            for (const chatId of md.interactionDataIds) {
                if (chatIdSet.has(chatId)) referencedMultiplayerDataIds.add(md.id);
            }
        }

        const staleCutoff = Date.now() - staleDaysCleanup * 86400000;
        const found: CleanupItem[] = [];

        const check = (type: EntityType, id: string, name: string, lastUpdated: number, isReferenced: boolean, entity: unknown) => {
            const isOrphan = !isReferenced;
            const isHollow = isEntityHollow(type, entity, nameIsMeaningful, descriptionIsMeaningful);
            const isStale = lastUpdated < staleCutoff;
            if (isOrphan || isHollow || isStale) {
                found.push({ type, id, name, lastUpdatedTimestamp: lastUpdated, isOrphan, isHollow, isStale });
            }
        };

        for (const c of allCharacters) check('character', c.id, c.name, c.lastUpdatedTimestamp, referencedCharIds.has(c.id), c);
        for (const c of allContexts) check('context', c.id, c.name, c.lastUpdatedTimestamp, referencedCtxIds.has(c.id), c);
        for (const l of allLocations) check('location', l.id, l.name, l.lastUpdatedTimestamp, referencedLocIds.has(l.id), l);
        for (const a of allAudioTracks) check('audioTrack', a.id, a.filename || a.name, a.lastUpdatedTimestamp, referencedAudioIds.has(a.id), a);
        for (const t of safeTransports) check('transport', t.id, t.name, t.lastUpdatedTimestamp, referencedTransportIds.has(t.id), t);
        for (const ev of safeEvents) check('event', ev.id, ev.name, ev.lastUpdatedTimestamp, referencedEventIds.has(ev.id), ev);
        for (const w of allWorlds) check('world', w.id, w.name, w.lastUpdatedTimestamp, true, w);
        for (const m of allLanguageModels) check('languageModel', m.id, m.name, m.lastUpdatedTimestamp, referencedModelIds.has(m.id), m);
        for (const m of allTextToSpeechModels) check('textToSpeechModel', m.id, m.name, m.lastUpdatedTimestamp, referencedTextToSpeechModelIds.has(m.id), m);
        for (const m of allSpeechToTextModels) check('speechToTextModel', m.id, m.name, m.lastUpdatedTimestamp, referencedSpeechToTextModelIds.has(m.id), m);
        for (const m of allImageGenerationModels) check('imageGenerationModel', m.id, m.name, m.lastUpdatedTimestamp, referencedImageModelIds.has(m.id), m);
        for (const m of allVideoGenerationModels) check('videoGenerationModel', m.id, m.name, m.lastUpdatedTimestamp, referencedVideoModelIds.has(m.id), m);
        for (const m of allDecisionModels) check('decisionModel', m.id, m.name, m.lastUpdatedTimestamp, referencedDecisionModelIds.has(m.id), m);
        for (const b of allPromptBlocks) check('promptBlock', b.id, b.name, b.lastUpdatedTimestamp, referencedPbIds.has(b.id), b);
        for (const s of allTokenSamplers) check('tokenSampler', s.id, s.name, s.lastUpdatedTimestamp, referencedTokenSamplerIds.has(s.id), s);
        for (const sp of allStopPatterns) check('stopPattern', sp.id, sp.name, sp.lastUpdatedTimestamp, referencedStopPatternIds.has(sp.id), sp);
        for (const sm of safeSummarizers) check('summarizer', sm.id, sm.name, sm.lastUpdatedTimestamp, referencedSummarizerIds.has(sm.id), sm);
        for (const rc of allRetrievalConfigurations) check('retrievalConfiguration', rc.id, rc.name, rc.lastUpdatedTimestamp, referencedRetrievalConfigIds.has(rc.id), rc);
        for (const kc of safeApplicationProgrammingInterfaceKeyContainers) check('applicationProgrammingInterfaceKeyContainer', kc.id, kc.name, kc.lastUpdatedTimestamp, true, kc);
        for (const p of allProfiles) check('profile', p.id, p.name, p.lastUpdatedTimestamp, referencedProfileIds.has(p.id), p);
        for (const s of allLanguageModelStrategies) check('languageModelStrategy', s.id, s.name, s.lastUpdatedTimestamp, true, s);
        for (const s of allTextToSpeechModelStrategies) check('textToSpeechModelStrategy', s.id, s.name, s.lastUpdatedTimestamp, true, s);
        for (const s of allSpeechToTextModelStrategies) check('speechToTextModelStrategy', s.id, s.name, s.lastUpdatedTimestamp, true, s);
        for (const s of allImageGenerationModelStrategies) check('imageGenerationModelStrategy', s.id, s.name, s.lastUpdatedTimestamp, true, s);
        for (const s of allVideoGenerationModelStrategies) check('videoGenerationModelStrategy', s.id, s.name, s.lastUpdatedTimestamp, true, s);
        for (const s of allDecisionModelStrategies) check('decisionModelStrategy', s.id, s.name, s.lastUpdatedTimestamp, true, s);
        for (const a of allAccounts) check('account', a.id, a.name, a.lastUpdatedTimestamp, referencedAccountIds.has(a.id), a);
        for (const md of allMultiplayerData) check('multiplayerData', md.id, md.name, md.lastUpdatedTimestamp, referencedMultiplayerDataIds.has(md.id), md);
        for (const f of allEntityFolders) check('entityFolder', f.id, f.name, f.lastUpdatedTimestamp, true, f);
        for (const m of allMemories) check('memory', m.id, m.name, m.lastUpdatedTimestamp, referencedMemoryIds.has(m.id), m);

        setCleanupItems(found);
        setSelectedIds(new Set());
        setSearchQuery('');
        setIsScanning(false);
    }, [
        allCharacters, allContexts, allLocations, allAudioTracks, safeTransports, safeEvents, allWorlds,
        allLanguageModels, allTextToSpeechModels, allSpeechToTextModels, allImageGenerationModels,
        allVideoGenerationModels, allDecisionModels,
        allPromptBlocks, allTokenSamplers, allStopPatterns, safeSummarizers, allRetrievalConfigurations, safeApplicationProgrammingInterfaceKeyContainers,
        allProfiles,
        allLanguageModelStrategies, allTextToSpeechModelStrategies, allSpeechToTextModelStrategies,
        allImageGenerationModelStrategies, allVideoGenerationModelStrategies, allDecisionModelStrategies,
        allAccounts, allMultiplayerData, allEntityFolders, allMemories, allRawInteractionDataShells,
        nameIsMeaningful, descriptionIsMeaningful, staleDaysCleanup,
    ]);

    const scanIntegrity = useCallback(() => {
        setIsScanning(true);
        const issues: IntegrityIssue[] = [];
        const charIdSet = new Set(allCharacters.map(c => c.id));
        const ctxIdSet = new Set(allContexts.map(c => c.id));
        const locIdSet = new Set(allLocations.map(l => l.id));
        const audioIdSet = new Set(allAudioTracks.map(a => a.id));
        const transportIdSet = new Set(safeTransports.map(t => t.id));
        const eventIdSet = new Set(safeEvents.map(e => e.id));
        const modelIdSet = new Set(allLanguageModels.map(m => m.id));
        const textToSpeechModelIdSet = new Set(allTextToSpeechModels.map(m => m.id));
        const speechToTextModelIdSet = new Set(allSpeechToTextModels.map(m => m.id));
        const imageModelIdSet = new Set(allImageGenerationModels.map(m => m.id));
        const videoModelIdSet = new Set(allVideoGenerationModels.map(m => m.id));
        const decisionModelIdSet = new Set(allDecisionModels.map(m => m.id));
        const tokenSamplerIdSet = new Set(allTokenSamplers.map(s => s.id));
        const stopPatternIdSet = new Set(allStopPatterns.map(sp => sp.id));
        const summarizerIdSet = new Set(safeSummarizers.map(s => s.id));
        const retrievalConfigIdSet = new Set(allRetrievalConfigurations.map(rc => rc.id));
        const profileIdSet = new Set(allProfiles.map(p => p.id));
        const memoryIdSet = new Set(allMemories.map(m => m.id));
        const accountIdSet = new Set(allAccounts.map(a => a.id));
        const chatIdSet = new Set(allRawInteractionDataShells.filter(s => s.id).map(s => s.id));

        const globalEntityIds = new Set<string>();
        for (const c of allCharacters) globalEntityIds.add(c.id);
        for (const c of allContexts) globalEntityIds.add(c.id);
        for (const l of allLocations) globalEntityIds.add(l.id);
        for (const a of allAudioTracks) globalEntityIds.add(a.id);
        for (const t of safeTransports) globalEntityIds.add(t.id);
        for (const ev of safeEvents) globalEntityIds.add(ev.id);
        for (const w of allWorlds) globalEntityIds.add(w.id);
        for (const m of allLanguageModels) globalEntityIds.add(m.id);
        for (const m of allTextToSpeechModels) globalEntityIds.add(m.id);
        for (const m of allSpeechToTextModels) globalEntityIds.add(m.id);
        for (const m of allImageGenerationModels) globalEntityIds.add(m.id);
        for (const m of allVideoGenerationModels) globalEntityIds.add(m.id);
        for (const m of allDecisionModels) globalEntityIds.add(m.id);
        for (const p of allPromptBlocks) globalEntityIds.add(p.id);
        for (const s of allTokenSamplers) globalEntityIds.add(s.id);
        for (const sp of allStopPatterns) globalEntityIds.add(sp.id);
        for (const sm of safeSummarizers) globalEntityIds.add(sm.id);
        for (const rc of allRetrievalConfigurations) globalEntityIds.add(rc.id);
        for (const kc of safeApplicationProgrammingInterfaceKeyContainers) globalEntityIds.add(kc.id);
        for (const p of allProfiles) globalEntityIds.add(p.id);
        for (const s of allLanguageModelStrategies) globalEntityIds.add(s.id);
        for (const s of allTextToSpeechModelStrategies) globalEntityIds.add(s.id);
        for (const s of allSpeechToTextModelStrategies) globalEntityIds.add(s.id);
        for (const s of allImageGenerationModelStrategies) globalEntityIds.add(s.id);
        for (const s of allVideoGenerationModelStrategies) globalEntityIds.add(s.id);
        for (const s of allDecisionModelStrategies) globalEntityIds.add(s.id);
        for (const a of allAccounts) globalEntityIds.add(a.id);
        for (const md of allMultiplayerData) globalEntityIds.add(md.id);
        for (const m of allMemories) globalEntityIds.add(m.id);
        for (const s of allRawInteractionDataShells) {
            if (s.id) globalEntityIds.add(s.id);
        }

        for (const ctx of allContexts) {
            for (const binding of (ctx.characterIdBindings || [])) {
                if (!charIdSet.has(binding)) issues.push({ entityType: 'Context', entityName: ctx.name, issue: 'References missing character binding', refType: 'Character', refId: binding });
            }
            for (const binding of (ctx.locationIdBindings || [])) {
                if (!locIdSet.has(binding)) issues.push({ entityType: 'Context', entityName: ctx.name, issue: 'References missing location binding', refType: 'Location', refId: binding });
            }
            for (const binding of (ctx.transportIdBindings || [])) {
                if (!transportIdSet.has(binding)) issues.push({ entityType: 'Context', entityName: ctx.name, issue: 'References missing transport binding', refType: 'Transport', refId: binding });
            }
            for (const binding of (ctx.eventIdBindings || [])) {
                if (!eventIdSet.has(binding)) issues.push({ entityType: 'Context', entityName: ctx.name, issue: 'References missing event binding', refType: 'Event', refId: binding });
            }
        }

        for (const loc of allLocations) {
            for (const binding of (loc.characterIdBindings || [])) {
                if (!charIdSet.has(binding)) issues.push({ entityType: 'Location', entityName: loc.name, issue: 'References missing character binding', refType: 'Character', refId: binding });
            }
            for (const binding of (loc.locationIdBindings || [])) {
                if (!locIdSet.has(binding)) issues.push({ entityType: 'Location', entityName: loc.name, issue: 'References missing location binding', refType: 'Location', refId: binding });
            }
            for (const ownerId of (loc.ownerIdBindings || [])) {
                if (!charIdSet.has(ownerId)) issues.push({ entityType: 'Location', entityName: loc.name, issue: 'References missing owner character', refType: 'Character', refId: ownerId });
            }
            if (loc.characterWeights) {
                for (const charId of Object.keys(loc.characterWeights)) {
                    if (!charIdSet.has(charId)) issues.push({ entityType: 'Location', entityName: loc.name, issue: 'characterWeights references missing character', refType: 'Character', refId: charId });
                }
            }
            if (loc.locationIdBindingRegularExpressionTriggers) {
                for (const locId of Object.keys(loc.locationIdBindingRegularExpressionTriggers)) {
                    if (!locIdSet.has(locId)) issues.push({ entityType: 'Location', entityName: loc.name, issue: 'locationIdBindingRegularExpressionTriggers references missing location', refType: 'Location', refId: locId });
                }
            }
            if (loc.playAudioTrackOnEnterWeights) {
                for (const audioId of Object.keys(loc.playAudioTrackOnEnterWeights)) {
                    if (!audioIdSet.has(audioId)) issues.push({ entityType: 'Location', entityName: loc.name, issue: 'playAudioTrackOnEnterWeights references missing audio track', refType: 'Audio Track', refId: audioId });
                }
            }
            if (loc.locationIdDistances) {
                for (const locId of Object.keys(loc.locationIdDistances)) {
                    if (!locIdSet.has(locId)) issues.push({ entityType: 'Location', entityName: loc.name, issue: 'locationIdDistances references missing location', refType: 'Location', refId: locId });
                }
            }
            if (loc.transportIdEnergyRegenerationRateMultiplier) {
                for (const tId of Object.keys(loc.transportIdEnergyRegenerationRateMultiplier)) {
                    if (!transportIdSet.has(tId)) issues.push({ entityType: 'Location', entityName: loc.name, issue: 'transportIdEnergyRegenerationRateMultiplier references missing transport', refType: 'Transport', refId: tId });
                }
            }
            if (loc.transportIdEnergyRegenerationRate) {
                for (const tId of Object.keys(loc.transportIdEnergyRegenerationRate)) {
                    if (!transportIdSet.has(tId)) issues.push({ entityType: 'Location', entityName: loc.name, issue: 'transportIdEnergyRegenerationRate references missing transport', refType: 'Transport', refId: tId });
                }
            }
        }

        for (const at of allAudioTracks) {
            for (const binding of (at.locationIdBindings || [])) {
                if (!locIdSet.has(binding)) issues.push({ entityType: 'Audio Track', entityName: at.filename || at.name, issue: 'References missing location binding', refType: 'Location', refId: binding });
            }
            for (const binding of (at.eventIdBindings || [])) {
                if (!eventIdSet.has(binding)) issues.push({ entityType: 'Audio Track', entityName: at.filename || at.name, issue: 'References missing event binding', refType: 'Event', refId: binding });
            }
            for (const binding of (at.transportIdBindings || [])) {
                if (!transportIdSet.has(binding)) issues.push({ entityType: 'Audio Track', entityName: at.filename || at.name, issue: 'References missing transport binding', refType: 'Transport', refId: binding });
            }
            for (const binding of (at.contextIdBindings || [])) {
                if (!ctxIdSet.has(binding)) issues.push({ entityType: 'Audio Track', entityName: at.filename || at.name, issue: 'References missing context binding', refType: 'Context', refId: binding });
            }
            for (const binding of (at.characterIdBindings || [])) {
                if (!charIdSet.has(binding)) issues.push({ entityType: 'Audio Track', entityName: at.filename || at.name, issue: 'References missing character binding', refType: 'Character', refId: binding });
            }
        }

        for (const tr of safeTransports) {
            for (const ownerId of (tr.ownerIdBindings || [])) {
                if (!charIdSet.has(ownerId)) {
                    issues.push({ entityType: 'Transport', entityName: tr.name, issue: 'References missing owner character', refType: 'Character', refId: ownerId });
                }
            }
        }

        for (const ev of safeEvents) {
            for (const cId of (ev.characterIdBindings || [])) {
                if (!charIdSet.has(cId)) {
                    issues.push({ entityType: 'Event', entityName: ev.name, issue: 'References missing character binding', refType: 'Character', refId: cId });
                }
            }
            for (const lId of (ev.locationIdBindings || [])) {
                if (!locIdSet.has(lId)) {
                    issues.push({ entityType: 'Event', entityName: ev.name, issue: 'References missing location binding', refType: 'Location', refId: lId });
                }
            }
            for (const eId of (ev.eventIdBindings || [])) {
                if (!eventIdSet.has(eId)) {
                    issues.push({ entityType: 'Event', entityName: ev.name, issue: 'References missing linked event binding', refType: 'Event', refId: eId });
                }
            }
            if (ev.physicalKeyChange) {
                for (const keyId of Object.keys(ev.physicalKeyChange)) {
                    if (!locIdSet.has(keyId) && !transportIdSet.has(keyId)) {
                        issues.push({ entityType: 'Event', entityName: ev.name, issue: 'physicalKeyChange references missing location or transport', refType: 'Location/Transport', refId: keyId });
                    }
                }
            }
            if (ev.remoteKeyChange) {
                for (const keyId of Object.keys(ev.remoteKeyChange)) {
                    if (!locIdSet.has(keyId) && !transportIdSet.has(keyId)) {
                        issues.push({ entityType: 'Event', entityName: ev.name, issue: 'remoteKeyChange references missing location or transport', refType: 'Location/Transport', refId: keyId });
                    }
                }
            }
        }

        for (const pb of allPromptBlocks) {
            for (const binding of (pb.characterIdBindings || [])) { if (!charIdSet.has(binding)) issues.push({ entityType: 'Prompt Block', entityName: pb.name, issue: 'References missing character binding', refType: 'Character', refId: binding }); }
            for (const binding of (pb.contextIdBindings || [])) { if (!ctxIdSet.has(binding)) issues.push({ entityType: 'Prompt Block', entityName: pb.name, issue: 'References missing context binding', refType: 'Context', refId: binding }); }
            for (const binding of (pb.locationIdBindings || [])) { if (!locIdSet.has(binding)) issues.push({ entityType: 'Prompt Block', entityName: pb.name, issue: 'References missing location binding', refType: 'Location', refId: binding }); }
            for (const binding of (pb.transportIdBindings || [])) { if (!transportIdSet.has(binding)) issues.push({ entityType: 'Prompt Block', entityName: pb.name, issue: 'References missing transport binding', refType: 'Transport', refId: binding }); }
            for (const binding of (pb.eventIdBindings || [])) { if (!eventIdSet.has(binding)) issues.push({ entityType: 'Prompt Block', entityName: pb.name, issue: 'References missing event binding', refType: 'Event', refId: binding }); }
        }

        for (const world of allWorlds) {
            for (const charId of world.characterIds) { if (!charIdSet.has(charId)) issues.push({ entityType: 'World', entityName: world.name, issue: 'References missing character', refType: 'Character', refId: charId }); }
            for (const ctxId of world.contextIds) { if (!ctxIdSet.has(ctxId)) issues.push({ entityType: 'World', entityName: world.name, issue: 'References missing context', refType: 'Context', refId: ctxId }); }
            for (const locId of world.locationIds) { if (!locIdSet.has(locId)) issues.push({ entityType: 'World', entityName: world.name, issue: 'References missing location', refType: 'Location', refId: locId }); }
            for (const audioId of world.audioTrackIds) { if (!audioIdSet.has(audioId)) issues.push({ entityType: 'World', entityName: world.name, issue: 'References missing audio track', refType: 'Audio Track', refId: audioId }); }
            for (const tId of (world.transportIds || [])) { if (!transportIdSet.has(tId)) issues.push({ entityType: 'World', entityName: world.name, issue: 'References missing transport', refType: 'Transport', refId: tId }); }
            for (const eId of (world.eventIds || [])) { if (!eventIdSet.has(eId)) issues.push({ entityType: 'World', entityName: world.name, issue: 'References missing event', refType: 'Event', refId: eId }); }
            if (world.profileId && !profileIdSet.has(world.profileId)) issues.push({ entityType: 'World', entityName: world.name, issue: 'References missing profile', refType: 'profile', refId: world.profileId });
        }

        for (const c of allCharacters) {
            if (c.languageModelTokenSampler?.id && !tokenSamplerIdSet.has(c.languageModelTokenSampler.id)) issues.push({ entityType: 'Character', entityName: c.name, issue: 'References missing language model tokenSampler', refType: 'Token Sampler', refId: c.languageModelTokenSampler.id });
            if (c.textToSpeechModelTokenSampler?.id && !tokenSamplerIdSet.has(c.textToSpeechModelTokenSampler.id)) issues.push({ entityType: 'Character', entityName: c.name, issue: 'References missing text-to-speech model tokenSampler', refType: 'Token Sampler', refId: c.textToSpeechModelTokenSampler.id });
            if (c.stopPatterns) {
                for (const sp of c.stopPatterns) {
                    if (!stopPatternIdSet.has(sp.id)) issues.push({ entityType: 'Character', entityName: c.name, issue: 'References missing stop pattern', refType: 'Stop Pattern', refId: sp.id });
                }
            }
            if (c.dialogueRetrievalConfiguration?.id && !retrievalConfigIdSet.has(c.dialogueRetrievalConfiguration.id)) issues.push({ entityType: 'Character', entityName: c.name, issue: 'References missing dialogue retrieval configuration', refType: 'Retrieval Configuration', refId: c.dialogueRetrievalConfiguration.id });
            if (c.starterPromptRetrievalConfiguration?.id && !retrievalConfigIdSet.has(c.starterPromptRetrievalConfiguration.id)) issues.push({ entityType: 'Character', entityName: c.name, issue: 'References missing starter prompt retrieval configuration', refType: 'Retrieval Configuration', refId: c.starterPromptRetrievalConfiguration.id });
            if (c.knowledgeRetrievalConfiguration?.id && !retrievalConfigIdSet.has(c.knowledgeRetrievalConfiguration.id)) issues.push({ entityType: 'Character', entityName: c.name, issue: 'References missing knowledge retrieval configuration', refType: 'Retrieval Configuration', refId: c.knowledgeRetrievalConfiguration.id });
            if (c.memoryRetrievalConfiguration?.id && !retrievalConfigIdSet.has(c.memoryRetrievalConfiguration.id)) issues.push({ entityType: 'Character', entityName: c.name, issue: 'References missing memory retrieval configuration', refType: 'Retrieval Configuration', refId: c.memoryRetrievalConfiguration.id });
            if (c.memories) {
                for (const [key, memArr] of Object.entries(c.memories)) {
                    for (const mem of memArr) {
                        if (mem.id && !memoryIdSet.has(mem.id)) issues.push({ entityType: 'Character', entityName: c.name, issue: `References missing memory in group "${key}"`, refType: 'Memory', refId: mem.id });
                    }
                }
            }
            if (c.clothings && c.clothings.length > 0) {
                const clothingIdSet = new Set(c.clothings.map(cl => cl.id));
                for (const clothing of c.clothings) {
                    for (const boundId of (clothing.clothingIdBindings || [])) {
                        if (!clothingIdSet.has(boundId)) issues.push({ entityType: 'Character', entityName: c.name, issue: `Clothing "${clothing.name}" references missing clothing binding`, refType: 'Clothing', refId: boundId });
                    }
                }
            }
            if (c.textCharacterInjections && c.textCharacterInjections.length > 0) {
                const injectionIdSet = new Set(c.textCharacterInjections.map(ti => ti.id));
                for (const injection of c.textCharacterInjections) {
                    for (const boundId of (injection.textCharacterInjectionBindings || [])) {
                        if (!injectionIdSet.has(boundId)) issues.push({ entityType: 'Character', entityName: c.name, issue: `Text injection "${injection.name}" references missing injection binding`, refType: 'Text Injection', refId: boundId });
                    }
                }
            }
            if (c.dialoguePrompts && c.dialoguePrompts.length > 0) {
                const dialoguePromptIdSet = new Set(c.dialoguePrompts.map(dp => dp.id));
                for (const dp of c.dialoguePrompts) {
                    for (const boundId of (dp.dialoguePromptBindings || [])) {
                        if (!dialoguePromptIdSet.has(boundId)) issues.push({ entityType: 'Character', entityName: c.name, issue: `Dialogue prompt "${dp.name}" references missing dialogue prompt binding`, refType: 'Dialogue Prompt', refId: boundId });
                    }
                }
            }
            if (c.knowledgePrompts && c.knowledgePrompts.length > 0) {
                const knowledgePromptIdSet = new Set(c.knowledgePrompts.map(kp => kp.id));
                for (const kp of c.knowledgePrompts) {
                    for (const boundId of (kp.knowledgePromptBindings || [])) {
                        if (!knowledgePromptIdSet.has(boundId)) issues.push({ entityType: 'Character', entityName: c.name, issue: `Knowledge prompt "${kp.name}" references missing knowledge prompt binding`, refType: 'Knowledge Prompt', refId: boundId });
                    }
                }
            }
            if (c.knownCharacterNames) {
                for (const charId of Object.keys(c.knownCharacterNames)) {
                    if (!charIdSet.has(charId)) issues.push({ entityType: 'Character', entityName: c.name, issue: 'knownCharacterNames references missing character', refType: 'Character', refId: charId });
                }
            }
        }

        for (const s of allTokenSamplers) {
            for (const sp of (s.stopPatterns || [])) {
                if (!stopPatternIdSet.has(sp.id)) issues.push({ entityType: 'Token Sampler', entityName: s.name, issue: 'References missing stop pattern', refType: 'Stop Pattern', refId: sp.id });
            }
        }

        for (const sm of safeSummarizers) {
            if (sm.summaryModelId && !modelIdSet.has(sm.summaryModelId)) {
                issues.push({ entityType: 'Summarizer', entityName: sm.name, issue: 'References missing summary language model', refType: 'Language Model', refId: sm.summaryModelId });
            }
        }

        for (const s of allLanguageModelStrategies) {
            for (const modelId of (s.languageModelIds || [])) {
                if (!modelIdSet.has(modelId)) issues.push({ entityType: 'Language Model Strategy', entityName: s.name, issue: 'References missing language model', refType: 'Language Model', refId: modelId });
            }
        }

        for (const s of allTextToSpeechModelStrategies) {
            for (const modelId of (s.textToSpeechModelIds || [])) {
                if (!textToSpeechModelIdSet.has(modelId)) issues.push({ entityType: 'Text-To-Speech Model Strategy', entityName: s.name, issue: 'References missing text-to-speech model', refType: 'Text-To-Speech Model', refId: modelId });
            }
        }

        for (const s of allSpeechToTextModelStrategies) {
            for (const modelId of (s.speechToTextModelIds || [])) {
                if (!speechToTextModelIdSet.has(modelId)) issues.push({ entityType: 'Speech-To-Text Model Strategy', entityName: s.name, issue: 'References missing speech-to-text model', refType: 'Speech-To-Text Model', refId: modelId });
            }
        }

        for (const s of allImageGenerationModelStrategies) {
            for (const modelId of (s.imageGenerationModelIds || [])) {
                if (!imageModelIdSet.has(modelId)) issues.push({ entityType: 'Image Model Strategy', entityName: s.name, issue: 'References missing image model', refType: 'Image Generation Model', refId: modelId });
            }
        }

        for (const s of allVideoGenerationModelStrategies) {
            for (const modelId of (s.videoGenerationModelIds || [])) {
                if (!videoModelIdSet.has(modelId)) issues.push({ entityType: 'Video Model Strategy', entityName: s.name, issue: 'References missing video model', refType: 'Video Generation Model', refId: modelId });
            }
        }

        for (const s of allDecisionModelStrategies) {
            for (const modelId of (s.decisionModelIds || [])) {
                if (!decisionModelIdSet.has(modelId)) issues.push({ entityType: 'Decision Model Strategy', entityName: s.name, issue: 'References missing decision model', refType: 'Decision Model', refId: modelId });
            }
        }

        for (const mem of allMemories) {
            const interactionId = mem.interactionDataId;
            if (interactionId && !chatIdSet.has(interactionId)) {
                issues.push({ entityType: 'Memory', entityName: mem.name, issue: 'References missing session', refType: 'Session', refId: interactionId });
            }
        }

        for (const md of allMultiplayerData) {
            for (const id of md.pendingAccountIds || []) { if (!accountIdSet.has(id)) issues.push({ entityType: 'Multiplayer Data', entityName: md.name, issue: 'References missing pending account', refType: 'Account', refId: id }); }
            for (const [acctId, cfg] of Object.entries(md.multiplayerDataAccountConfigurations || {})) {
                if (!accountIdSet.has(acctId)) issues.push({ entityType: 'Multiplayer Data', entityName: md.name, issue: 'References missing account configuration', refType: 'Account', refId: acctId });
                if (cfg.protagonistCharacterId && !charIdSet.has(cfg.protagonistCharacterId)) issues.push({ entityType: 'Multiplayer Data', entityName: md.name, issue: `Active character for account ${acctId.slice(0, 8)}... is missing`, refType: 'Character', refId: cfg.protagonistCharacterId });
                for (const cId of cfg.whitelistedCharacterIds || []) { if (!charIdSet.has(cId)) issues.push({ entityType: 'Multiplayer Data', entityName: md.name, issue: `Whitelisted character for account ${acctId.slice(0, 8)}... is missing`, refType: 'Character', refId: cId }); }
                for (const cId of cfg.blacklistedCharacterIds || []) { if (!charIdSet.has(cId)) issues.push({ entityType: 'Multiplayer Data', entityName: md.name, issue: `Blacklisted character for account ${acctId.slice(0, 8)}... is missing`, refType: 'Character', refId: cId }); }
                for (const cId of cfg.pendingCharacterIds || []) { if (!charIdSet.has(cId)) issues.push({ entityType: 'Multiplayer Data', entityName: md.name, issue: `Pending character for account ${acctId.slice(0, 8)}... is missing`, refType: 'Character', refId: cId }); }
            }
            for (const chatId of md.interactionDataIds) { if (!chatIdSet.has(chatId)) issues.push({ entityType: 'Multiplayer Data', entityName: md.name, issue: 'References missing session', refType: 'Session', refId: chatId }); }
        }

        for (const folder of allEntityFolders) {
            for (const itemId of folder.itemIds) {
                if (!globalEntityIds.has(itemId)) {
                    issues.push({ entityType: 'Folder', entityName: folder.name, issue: `References missing ${folder.entityType} entity`, refType: folder.entityType, refId: itemId });
                }
            }
        }

        for (const p of allProfiles) {
            for (const s of (p.summarizers || [])) {
                if (s?.id && !summarizerIdSet.has(s.id)) {
                    issues.push({ entityType: 'Profile', entityName: p.name, issue: 'References missing summarizer', refType: 'Summarizer', refId: s.id });
                }
            }

            const tokenSamplerChecks = [
                { tokenSampler: p.characterLanguageModelTokenSampler, label: 'language model tokenSampler' },
                { tokenSampler: p.characterTextToSpeechModelTokenSampler, label: 'text-to-speech model tokenSampler' },
                { tokenSampler: p.webpageSummarizationTokenSampler, label: 'web summarization tokenSampler' },
                { tokenSampler: p.interactionDataSummarizationTokenSampler, label: 'interaction data tokenSampler' },
            ];
            for (const check of tokenSamplerChecks) {
                if (check.tokenSampler?.id && !tokenSamplerIdSet.has(check.tokenSampler.id)) {
                    issues.push({ entityType: 'Profile', entityName: p.name, issue: `References missing ${check.label}`, refType: 'TokenSampler', refId: check.tokenSampler.id });
                }
            }

            const stopPatternChecks = [
                { sp: p.characterStopPattern, label: 'character stop pattern' },
                { sp: p.webpageSummarizationStopPattern, label: 'web summarization stop pattern' },
                { sp: p.interactionDataSummarizationStopPattern, label: 'interaction data stop pattern' },
            ];
            for (const check of stopPatternChecks) {
                if (check.sp?.id && !stopPatternIdSet.has(check.sp.id)) {
                    issues.push({ entityType: 'Profile', entityName: p.name, issue: `References missing ${check.label}`, refType: 'Stop Pattern', refId: check.sp.id });
                }
            }

            const rcChecks = [
                { rc: p.characterDialogueRetrievalConfiguration, label: 'dialogue retrieval configuration' },
                { rc: p.characterStarterPromptRetrievalConfiguration, label: 'starter prompt retrieval configuration' },
                { rc: p.characterKnowledgeRetrievalConfiguration, label: 'knowledge retrieval configuration' },
                { rc: p.characterMemoryRetrievalConfiguration, label: 'memory retrieval configuration' },
            ];
            for (const check of rcChecks) {
                if (check.rc?.id && !retrievalConfigIdSet.has(check.rc.id)) {
                    issues.push({ entityType: 'Profile', entityName: p.name, issue: `References missing ${check.label}`, refType: 'Retrieval Configuration', refId: check.rc.id });
                }
            }
        }

        setIntegrityIssues(issues);
        setIsScanning(false);
    }, [
        allCharacters, allContexts, allLocations, allAudioTracks, safeTransports, safeEvents, allWorlds,
        allLanguageModels, allTextToSpeechModels, allSpeechToTextModels, allImageGenerationModels,
        allVideoGenerationModels, allDecisionModels,
        allPromptBlocks, allTokenSamplers, allStopPatterns, safeSummarizers, allRetrievalConfigurations, safeApplicationProgrammingInterfaceKeyContainers,
        allProfiles,
        allLanguageModelStrategies, allTextToSpeechModelStrategies, allSpeechToTextModelStrategies,
        allImageGenerationModelStrategies, allVideoGenerationModelStrategies, allDecisionModelStrategies,
        allAccounts, allMultiplayerData, allEntityFolders, allMemories, allRawInteractionDataShells,
    ]);

    const filteredAndSorted = useMemo(() => {
        const query = searchQuery.toLowerCase();
        const filtered = cleanupItems.filter(item => {
            if (activeSuperset !== 'all' && ENTITY_TYPE_META[item.type].superset !== activeSuperset) return false;
            const matchesOrphan = showOrphans && item.isOrphan;
            const matchesHollow = showHollows && item.isHollow;
            const matchesStale = showStale && item.isStale;
            if (!matchesOrphan && !matchesHollow && !matchesStale) return false;
            if (query && !item.name.toLowerCase().includes(query)) return false;
            return true;
        });

        filtered.sort((a, b) => {
            let cmp = 0;
            switch (sortField) {
                case 'name': cmp = a.name.localeCompare(b.name); break;
                case 'type': cmp = a.type.localeCompare(b.type); break;
                case 'lastUpdated': cmp = a.lastUpdatedTimestamp - b.lastUpdatedTimestamp; break;
                case 'flags': {
                    const aFlags = (a.isOrphan ? 1 : 0) + (a.isHollow ? 1 : 0) + (a.isStale ? 1 : 0);
                    const bFlags = (b.isOrphan ? 1 : 0) + (b.isHollow ? 1 : 0) + (b.isStale ? 1 : 0);
                    cmp = bFlags - aFlags;
                    break;
                }
            }
            return sortDirection === 'asc' ? cmp : -cmp;
        });

        return filtered;
    }, [cleanupItems, activeSuperset, searchQuery, showOrphans, showHollows, showStale, sortField, sortDirection]);

    const handleSort = (field: SortField) => {
        if (sortField === field) setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
        else { setSortField(field); setSortDirection('asc'); }
    };

    const sortIndicator = (field: SortField) => {
        if (sortField !== field) return <span style={{ opacity: 0.2, fontSize: '0.6rem' }}>⇅</span>;
        return <span style={{ fontSize: '0.6rem' }}>{sortDirection === 'asc' ? '↑' : '↓'}</span>;
    };

    const handleDeleteSelected = () => {
        let deletedCount = 0;
        let skippedStems = 0;

        for (const item of cleanupItems) {
            if (!selectedIds.has(item.id)) continue;

            if (item.type === 'entityFolder') {
                const folder = allEntityFolders.find(f => f.id === item.id);
                if (folder && folder.entityType === 'interactionData') {
                    const deleteInteractionData = getDeleteFn('interactionData');
                    for (const dataId of folder.itemIds) {
                        if (isInteractionDataABranchStem(dataId)) {
                            skippedStems++;
                        } else {
                            deleteInteractionData(dataId);
                        }
                    }
                }
                onDeleteEntityFolder(item.id);
                deletedCount++;
                continue;
            }

            getDeleteFn(item.type)(item.id);
            deletedCount++;
        }

        if (skippedStems > 0) {
            addToast(`Deleted ${deletedCount} entit${deletedCount === 1 ? 'y' : 'ies'}. Preserved ${skippedStems} stem session${skippedStems === 1 ? '' : 's'} in root.`, 'info');
        } else {
            addToast(`Deleted ${deletedCount} entit${deletedCount === 1 ? 'y' : 'ies'}.`, 'success');
        }
        setSelectedIds(new Set());
        scanCleanup();
    };

    const toggleSelection = (id: string) => {
        setSelectedIds(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
    };

    const selectAllVisible = () => {
        const visibleIds = filteredAndSorted.map(i => i.id);
        const allSelected = visibleIds.every(id => selectedIds.has(id));
        if (allSelected) setSelectedIds(prev => { const next = new Set(prev); for (const id of visibleIds) next.delete(id); return next; });
        else setSelectedIds(prev => { const next = new Set(prev); for (const id of visibleIds) next.add(id); return next; });
    };

    const exclusionIdSet = useMemo(() => {
        const byType: Record<ExclusionEntityType, Set<string>> = {
            character: new Set(),
            context: new Set(),
            location: new Set(),
            audioTrack: new Set(),
            transport: new Set(),
            event: new Set(),
            profile: new Set(),
        };
        for (const ex of exclusions) byType[ex.entityType].add(ex.id);
        return byType;
    }, [exclusions]);

    const isShellExcluded = useCallback((shell: RawInteractionData): boolean => {
        if (exclusions.length === 0) return false;
        for (const id of (shell.participantIds || [])) { if (exclusionIdSet.character.has(id)) return true; }
        for (const id of (shell.contextIds || [])) { if (exclusionIdSet.context.has(id)) return true; }
        for (const id of (shell.locationIds || [])) { if (exclusionIdSet.location.has(id)) return true; }
        for (const id of (shell.audioTrackIds || [])) { if (exclusionIdSet.audioTrack.has(id)) return true; }
        for (const id of (shell.transportIds || [])) { if (exclusionIdSet.transport.has(id)) return true; }
        for (const id of (shell.eventIds || [])) { if (exclusionIdSet.event.has(id)) return true; }
        if (shell.profileId && exclusionIdSet.profile.has(shell.profileId)) return true;
        return false;
    }, [exclusions, exclusionIdSet]);

    const addExclusion = (entityType: ExclusionEntityType, id: string, name: string) => {
        if (exclusions.some(e => e.entityType === entityType && e.id === id)) return;
        setExclusions(prev => [...prev, { entityType, id, name }]);
        setExclusionSearchQuery('');
        setIsExclusionDropdownOpen(false);
        setConfirmBulkDelete(false);
    };

    const removeExclusion = (entityType: ExclusionEntityType, id: string) => {
        setExclusions(prev => prev.filter(e => !(e.entityType === entityType && e.id === id)));
        setConfirmBulkDelete(false);
    };

    const exclusionSearchResults = useMemo(() => {
        const q = exclusionSearchQuery.toLowerCase();
        if (!q) return [];
        let items: { id: string; name: string }[] = [];
        switch (exclusionDropdownType) {
            case 'character': items = allCharacters.map(c => ({ id: c.id, name: c.name })); break;
            case 'context': items = allContexts.map(c => ({ id: c.id, name: c.name })); break;
            case 'location': items = allLocations.map(l => ({ id: l.id, name: l.name })); break;
            case 'audioTrack': items = allAudioTracks.map(a => ({ id: a.id, name: a.filename || a.name })); break;
            case 'transport': items = safeTransports.map(t => ({ id: t.id, name: t.name })); break;
            case 'event': items = safeEvents.map(e => ({ id: e.id, name: e.name })); break;
            case 'profile': items = allProfiles.map(p => ({ id: p.id, name: p.name })); break;
        }
        const alreadyExcluded = new Set(exclusions.filter(e => e.entityType === exclusionDropdownType).map(e => e.id));
        return items.filter(i => !alreadyExcluded.has(i.id) && i.name.toLowerCase().includes(q)).slice(0, 20);
    }, [exclusionSearchQuery, exclusionDropdownType, allCharacters, allContexts, allLocations, allAudioTracks, safeTransports, safeEvents, allProfiles, exclusions]);

    const bulkCandidates = useMemo(() => {
        if (!includeStale && !includeLowMessage) return [];
        return allRawInteractionDataShells.filter(shell => {
            if (!shell.id) return false;
            if (isInteractionDataABranchStem(shell.id)) return false;
            const matchesStale = includeStale && (shell.lastUpdatedTimestamp ?? 0) < staleCutoffMs;
            const msgCount = Object.values(shell.interactionHistories || {}).reduce((sum, msgs) => sum + msgs.length, 0);
            const matchesLow = includeLowMessage && msgCount < minMessagesThreshold;
            if (!matchesStale && !matchesLow) return false;
            if (isShellExcluded(shell)) return false;
            return true;
        });
    }, [allRawInteractionDataShells, includeStale, includeLowMessage, staleCutoffMs, minMessagesThreshold, isShellExcluded, isInteractionDataABranchStem]);

    const handleBulkDeleteCandidates = () => {
        let deletedCount = 0;
        const deleteInteractionData = getDeleteFn('interactionData');
        for (const shell of bulkCandidates) {
            if (shell.id) {
                deleteInteractionData(shell.id);
                deletedCount++;
            }
        }
        addToast(`Deleted ${deletedCount} session${deletedCount !== 1 ? 's' : ''}.`, 'success');
        setConfirmBulkDelete(false);
    };

    const handleClearWebpageCache = async () => {
        try { const r = await fetch('/api/cache/webpage', { method: 'DELETE' }); addToast(r.ok ? 'Webpage cache cleared.' : 'Failed to clear webpage cache.', r.ok ? 'success' : 'error'); }
        catch { addToast('Failed to clear webpage cache.', 'error'); }
    };

    const handleClearImageCache = async () => {
        try { const r = await fetch('/api/cache/images', { method: 'DELETE' }); addToast(r.ok ? 'Image cache cleared.' : 'Failed to clear image cache.', r.ok ? 'success' : 'error'); }
        catch { addToast('Failed to clear image cache.', 'error'); }
    };

    const handleClearTokenCache = () => {
        getLanguageModelEngine().clearTokenCache();
        addToast('Token cache cleared.', 'success');
    };

    const handleClearActionFormatPreferences = async () => {
        try {
            await deleteActionFormatData();
            await deleteFormatPreferences();
            addToast('Action format preferences cleared.', 'success');
        } catch {
            addToast('Failed to clear action format preferences.', 'error');
        }
    };

    const handleFactoryReset = async () => {
        try {
            await saveRawSessionData({
                selectedCharacterId: null,
                selectedApplicationProgrammingInterfaceKeyContainerId: null,
                selectedLanguageModelId: null,
                selectedTextToSpeechModelId: null,
                selectedSpeechToTextModelId: null,
                selectedImageGenerationModelId: null,
                selectedVideoGenerationModelId: null,
                selectedDecisionModelId: null,
                selectedProfileId: null,
                selectedLanguageModelStrategyId: null,
                selectedTextToSpeechModelStrategyId: null,
                selectedSpeechToTextModelStrategyId: null,
                selectedImageGenerationModelStrategyId: null,
                selectedVideoGenerationModelStrategyId: null,
                selectedDecisionModelStrategyId: null,
                activeChatId: null,
                currentAccountId: null,
            });
            await deleteSessionData();
            await deleteMultiplayerJoinData();
            await deleteActionFormatData();
            await deleteFormatPreferences();
            clearPreferencesCache();
            clearSaveQueue();
            try {
                for (const key of Object.keys(localStorage).filter(k => k.startsWith('loreReactor_'))) {
                    localStorage.removeItem(key);
                }
            } catch (error) {
                /* ignore */
                console.warn('[DataManagerModal] Could not clear localStorage during factory reset:', error);
            }
            addToast('Factory reset complete. Reloading...', 'success');
            setTimeout(() => window.location.reload(), 1500);
        } catch { addToast('Factory reset failed.', 'error'); }
    };

    const handleSelectiveWipe = (entityType: string) => {
        let count = 0;
        switch (entityType) {
            case 'characters': for (const c of allCharacters) { getDeleteFn('character')(c.id); count++; } break;
            case 'contexts': for (const c of allContexts) { getDeleteFn('context')(c.id); count++; } break;
            case 'locations': for (const l of allLocations) { getDeleteFn('location')(l.id); count++; } break;
            case 'audioTracks': for (const a of allAudioTracks) { getDeleteFn('audioTrack')(a.id); count++; } break;
            case 'transports': for (const t of safeTransports) { getDeleteFn('transport')(t.id); count++; } break;
            case 'events': for (const ev of safeEvents) { getDeleteFn('event')(ev.id); count++; } break;
            case 'worlds': for (const w of allWorlds) { getDeleteFn('world')(w.id); count++; } break;
            case 'models': for (const m of allLanguageModels) { getDeleteFn('languageModel')(m.id); count++; } break;
            case 'textToSpeechModels': for (const m of allTextToSpeechModels) { getDeleteFn('textToSpeechModel')(m.id); count++; } break;
            case 'speechToTextModels': for (const m of allSpeechToTextModels) { getDeleteFn('speechToTextModel')(m.id); count++; } break;
            case 'imageGenerationModels': for (const m of allImageGenerationModels) { getDeleteFn('imageGenerationModel')(m.id); count++; } break;
            case 'videoGenerationModels': for (const m of allVideoGenerationModels) { getDeleteFn('videoGenerationModel')(m.id); count++; } break;
            case 'decisionModels': for (const m of allDecisionModels) { getDeleteFn('decisionModel')(m.id); count++; } break;
            case 'promptBlocks': for (const b of allPromptBlocks) { getDeleteFn('promptBlock')(b.id); count++; } break;
            case 'tokenSamplers': for (const s of allTokenSamplers) { getDeleteFn('tokenSampler')(s.id); count++; } break;
            case 'stopPatterns': for (const sp of allStopPatterns) { getDeleteFn('stopPattern')(sp.id); count++; } break;
            case 'summarizers': for (const sm of safeSummarizers) { getDeleteFn('summarizer')(sm.id); count++; } break;
            case 'retrievalConfigurations': for (const rc of allRetrievalConfigurations) { getDeleteFn('retrievalConfiguration')(rc.id); count++; } break;
            case 'applicationProgrammingInterfaceKeyContainers': for (const kc of safeApplicationProgrammingInterfaceKeyContainers) { getDeleteFn('applicationProgrammingInterfaceKeyContainer')(kc.id); count++; } break;
            case 'profiles': for (const p of allProfiles) { getDeleteFn('profile')(p.id); count++; } break;
            case 'languageModelStrategies': for (const s of allLanguageModelStrategies) { getDeleteFn('languageModelStrategy')(s.id); count++; } break;
            case 'textToSpeechModelStrategies': for (const s of allTextToSpeechModelStrategies) { getDeleteFn('textToSpeechModelStrategy')(s.id); count++; } break;
            case 'speechToTextModelStrategies': for (const s of allSpeechToTextModelStrategies) { getDeleteFn('speechToTextModelStrategy')(s.id); count++; } break;
            case 'imageGenerationModelStrategies': for (const s of allImageGenerationModelStrategies) { getDeleteFn('imageGenerationModelStrategy')(s.id); count++; } break;
            case 'videoGenerationModelStrategies': for (const s of allVideoGenerationModelStrategies) { getDeleteFn('videoGenerationModelStrategy')(s.id); count++; } break;
            case 'decisionModelStrategies': for (const s of allDecisionModelStrategies) { getDeleteFn('decisionModelStrategy')(s.id); count++; } break;
            case 'accounts': for (const a of allAccounts) { getDeleteFn('account')(a.id); count++; } break;
            case 'multiplayerData': for (const md of allMultiplayerData) { getDeleteFn('multiplayerData')(md.id); count++; } break;
            case 'memories': for (const m of allMemories) { onDeleteMemory(m.id); count++; } break;
            case 'folders': {
                let preservedStems = 0;
                const deleteInteractionData = getDeleteFn('interactionData');
                for (const f of allEntityFolders) {
                    if (f.entityType === 'interactionData') {
                        for (const dataId of f.itemIds) {
                            if (isInteractionDataABranchStem(dataId)) {
                                preservedStems++;
                            } else {
                                deleteInteractionData(dataId);
                            }
                        }
                    }
                    onDeleteEntityFolder(f.id);
                    count++;
                }
                if (preservedStems > 0) {
                    addToast(`Wiped ${count} folders. Preserved ${preservedStems} stem session${preservedStems === 1 ? '' : 's'} in root.`, 'info');
                } else {
                    addToast(`Wiped ${count} folders.`, 'success');
                }
                setConfirmDangerAction(null);
                return;
            }
            case 'chats': {
                const deleteInteractionData = getDeleteFn('interactionData');
                for (const s of allRawInteractionDataShells) {
                    if (s.id) {
                        deleteInteractionData(s.id);
                        count++;
                    }
                }
                break;
            }
        }
        addToast(`Wiped ${count} ${entityType}.`, 'success');
        setConfirmDangerAction(null);
    };

    const tabs: { id: TabId; icon: string; label: string }[] = [
        { id: 'storage', icon: '📊', label: 'Storage' },
        { id: 'cleanup', icon: '🧹', label: 'Cleanup' },
        { id: 'integrity', icon: '🔗', label: 'Integrity' },
        { id: 'cache', icon: '🗑️', label: 'Cache' },
        { id: 'bulk', icon: '📋', label: 'Bulk Ops' },
        { id: 'danger', icon: '⚠️', label: 'Danger Zone' },
    ];

    const exactEntityBytes = useMemo(
        () => storageBreakdown.reduce((sum, item) => sum + item.sizeBytes, 0),
        [storageBreakdown]
    );
    const totalStorageBytes = exactEntityBytes + messageStorageStats.totalBytes;

    const showSupersetBar = activeTab === 'storage' || activeTab === 'cleanup' || activeTab === 'danger';

    const thStyle: React.CSSProperties = {
        padding: '8px 10px',
        fontSize: '0.7rem',
        fontWeight: 'bold',
        textAlign: 'left',
        cursor: 'pointer',
        userSelect: 'none',
        whiteSpace: 'nowrap',
        borderBottom: '2px solid var(--border)',
        background: 'var(--social-bg)',
        position: 'sticky',
        top: 0,
        zIndex: getZIndex('ROOT', 'stage'),
    };
    const tdStyle: React.CSSProperties = { padding: '6px 10px', fontSize: '0.75rem', borderBottom: '1px solid var(--border)' };

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()} style={{ maxWidth: '800px' }}>
                <div className="modal-header">
                    <h2>Data Manager</h2>
                    <div className="editor-modal-actions">
                        <button type="button" className="editor-button editor-button-cancel" onClick={onClose}>Close</button>
                    </div>
                </div>

                {/* TIER 1: Main Feature Tab Bar */}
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
                    {tabs.map(tab => (
                        <button
                            key={tab.id}
                            type="button"
                            onClick={() => {
                                setActiveTab(tab.id);
                                setConfirmDangerAction(null);
                                setConfirmBulkDelete(false);
                            }}
                            className={`entity-tab-button ${activeTab === tab.id ? 'entity-tab-button-active' : ''}`}
                            style={{
                                flex: '1 1 calc(16.66% - 4px)',
                                minWidth: 'max-content',
                                gap: '5px',
                                fontSize: '0.72rem',
                                padding: '8px 10px',
                                whiteSpace: 'nowrap',
                            }}
                        >
                            <span style={{ flexShrink: 0 }}>{tab.icon}</span>
                            <span style={{ flexShrink: 0 }}>{tab.label}</span>
                        </button>
                    ))}
                </div>

                {/* TIER 2: Superset Filter Bar (Shown for Storage, Cleanup, and Danger Zone) */}
                {showSupersetBar && (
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
                        {SUPERSET_TABS.map(superset => {
                            const isActive = activeSuperset === superset.id;
                            return (
                                <button
                                    key={superset.id}
                                    type="button"
                                    onClick={() => {
                                        setActiveSuperset(superset.id);
                                        setConfirmDangerAction(null);
                                    }}
                                    className={`entity-tab-button ${isActive ? 'entity-tab-button-active' : ''}`}
                                    style={{
                                        flex: '1 1 calc(14.28% - 4px)',
                                        minWidth: 'max-content',
                                        gap: '5px',
                                        fontSize: '0.7rem',
                                        padding: '7px 8px',
                                        whiteSpace: 'nowrap',
                                    }}
                                >
                                    <span style={{ flexShrink: 0 }}>{superset.icon}</span>
                                    <span style={{ flexShrink: 0 }}>{superset.label}</span>
                                </button>
                            );
                        })}
                    </div>
                )}

                <div className="modal-body editor-modal-body">
                    {activeTab === 'storage' && (
                        <div>
                            <div style={{ textAlign: 'center', marginBottom: '16px' }}>
                                <div style={{ fontSize: '0.7rem', opacity: 0.6, textTransform: 'uppercase', letterSpacing: '0.5px' }}>Real-Time JSON & Message Storage</div>
                                <div style={{ fontSize: '1.5rem', fontWeight: 'bold', color: 'var(--accent)' }}>{formatBytes(totalStorageBytes)}</div>
                                <div style={{ fontSize: '0.62rem', opacity: 0.5, marginTop: '4px' }}>
                                    Exact In-Memory Entities: <strong>{formatBytes(exactEntityBytes)}</strong> • Messages ({messageStorageStats.uniqueCount} unique IDs): <strong>{formatBytes(messageStorageStats.totalBytes)}</strong>
                                </div>
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                {filteredStorageBreakdown.map(item => (
                                    <div key={item.type} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--border)', background: 'var(--social-bg)' }}>
                                        <span style={{ fontSize: '1.2rem' }}>{item.icon}</span>
                                        <div style={{ flex: 1, minWidth: 0 }}>
                                            <div style={{ fontWeight: 'bold', fontSize: '0.85rem' }}>{item.label}</div>
                                            <div style={{ fontSize: '0.65rem', opacity: 0.5 }}>
                                                {item.subtitle ?? `${item.count} entit${item.count === 1 ? 'y' : 'ies'}`}
                                            </div>
                                        </div>
                                        <div style={{ fontWeight: 'bold', fontSize: '0.85rem', fontFamily: 'monospace', whiteSpace: 'nowrap' }}>
                                            {formatBytes(item.sizeBytes)}
                                        </div>
                                    </div>
                                ))}

                                {/* Dedicated Messages Row (Shown in All and Others) */}
                                {showMessageStorageRow && (
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--border)', background: 'var(--social-bg)' }}>
                                        <span style={{ fontSize: '1.2rem' }}>💬</span>
                                        <div style={{ flex: 1, minWidth: 0 }}>
                                            <div style={{ fontWeight: 'bold', fontSize: '0.85rem' }}>Messages (Unique IDs & Est. Payloads)</div>
                                            <div style={{ fontSize: '0.65rem', opacity: 0.5 }}>
                                                {messageStorageStats.uniqueCount} unique message{messageStorageStats.uniqueCount === 1 ? '' : 's'} ({messageStorageStats.totalReferences} timeline ref{messageStorageStats.totalReferences === 1 ? '' : 's'}) • ID Index: {formatBytes(messageStorageStats.idIndexBytes)}
                                            </div>
                                        </div>
                                        <div style={{ fontWeight: 'bold', fontSize: '0.85rem', fontFamily: 'monospace', whiteSpace: 'nowrap' }}>
                                            {formatBytes(messageStorageStats.totalBytes)}
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {activeTab === 'cleanup' && (
                        <div>
                            <div style={{ fontSize: '0.75rem', opacity: 0.6, marginBottom: '12px', lineHeight: 1.5 }}>Find entities that are unreferenced (orphans), have no meaningful content (hollow), or haven't been updated recently (stale).</div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '12px', padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--border)', background: 'var(--social-bg)' }}>
                                <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', alignItems: 'center' }}>
                                    <label className="editor-checkbox-label" style={{ margin: 0 }}><input type="checkbox" checked={showOrphans} onChange={e => setShowOrphans(e.target.checked)} className="editor-checkbox-input" /><span style={{ fontSize: '0.75rem' }}>Orphans</span></label>
                                    <label className="editor-checkbox-label" style={{ margin: 0 }}><input type="checkbox" checked={showHollows} onChange={e => setShowHollows(e.target.checked)} className="editor-checkbox-input" /><span style={{ fontSize: '0.75rem' }}>Hollows</span></label>
                                    <label className="editor-checkbox-label" style={{ margin: 0 }}><input type="checkbox" checked={showStale} onChange={e => setShowStale(e.target.checked)} className="editor-checkbox-input" /><span style={{ fontSize: '0.75rem' }}>Stale (&gt;</span></label>
                                    <input type="number" min="1" max="365" value={staleDaysCleanup} onChange={e => setStaleDaysCleanup(Math.max(1, Math.min(365, Number(e.target.value) || 90)))} className="editor-input" style={{ width: '60px', textAlign: 'right', fontSize: '0.7rem', padding: '4px 6px' }} />
                                    <span style={{ fontSize: '0.75rem' }}>days)</span>
                                </div>
                                <div style={{ borderTop: '1px solid var(--border)', paddingTop: '8px', marginTop: '4px' }}>
                                    <div style={{ fontSize: '0.65rem', opacity: 0.5, marginBottom: '6px' }}>Hollow detection treats these as meaningful data:</div>
                                    <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', alignItems: 'center' }}>
                                        <label className="editor-checkbox-label" style={{ margin: 0 }}><input type="checkbox" checked={nameIsMeaningful} onChange={e => setNameIsMeaningful(e.target.checked)} className="editor-checkbox-input" /><span style={{ fontSize: '0.7rem' }}>Name</span></label>
                                        <label className="editor-checkbox-label" style={{ margin: 0 }}><input type="checkbox" checked={descriptionIsMeaningful} onChange={e => setDescriptionIsMeaningful(e.target.checked)} className="editor-checkbox-input" /><span style={{ fontSize: '0.7rem' }}>Description</span></label>
                                    </div>
                                </div>
                            </div>
                            <div style={{ display: 'flex', gap: '8px', marginBottom: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
                                <button type="button" className="editor-button editor-button-save" onClick={scanCleanup} disabled={isScanning} style={{ fontSize: '0.75rem', padding: '8px 16px' }}>{isScanning ? 'Scanning...' : 'Scan'}</button>
                                {cleanupItems.length > 0 && (
                                    <>
                                        <div style={{ position: 'relative', flex: 1, minWidth: '120px' }}>
                                            <input
                                                type="text"
                                                value={searchQuery}
                                                onChange={e => setSearchQuery(e.target.value)}
                                                placeholder="Search..."
                                                className="editor-input"
                                                style={{ width: '100%', fontSize: '0.75rem', padding: '8px 12px', paddingRight: searchQuery ? '36px' : '12px' }}
                                            />
                                            {searchQuery && (
                                                <button
                                                    type="button"
                                                    onClick={() => setSearchQuery('')}
                                                    style={{
                                                        position: 'absolute',
                                                        right: '8px',
                                                        top: '50%',
                                                        transform: 'translateY(-50%)',
                                                        background: 'transparent',
                                                        border: 'none',
                                                        color: 'var(--text-h)',
                                                        cursor: 'pointer',
                                                        fontSize: '0.9rem',
                                                        opacity: 0.5,
                                                        padding: '4px',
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
                                        <button type="button" className="editor-button editor-button-cancel" onClick={selectAllVisible} style={{ fontSize: '0.75rem', padding: '8px 16px' }}>{filteredAndSorted.length > 0 && filteredAndSorted.every(o => selectedIds.has(o.id)) ? 'Deselect Visible' : 'Select Visible'}</button>
                                        <button type="button" className="editor-button" onClick={handleDeleteSelected} disabled={selectedIds.size === 0} style={{ fontSize: '0.75rem', padding: '8px 16px', background: selectedIds.size > 0 ? '#ef4444' : undefined, color: selectedIds.size > 0 ? '#fff' : undefined, borderColor: selectedIds.size > 0 ? '#ef4444' : undefined }}>Delete Selected ({selectedIds.size})</button>
                                    </>
                                )}
                            </div>
                            {cleanupItems.length === 0 && !isScanning && (<div style={{ textAlign: 'center', padding: '30px', opacity: 0.5, fontSize: '0.8rem' }}>No issues found. Click "Scan" to check.</div>)}
                            {cleanupItems.length > 0 && filteredAndSorted.length === 0 && (<div style={{ textAlign: 'center', padding: '20px', opacity: 0.5, fontSize: '0.8rem' }}>{searchQuery ? `No results match "${searchQuery}"` : 'No items match current filters.'}</div>)}
                            {filteredAndSorted.length > 0 && (
                                <div style={{ overflowX: 'auto', maxHeight: '450px', border: '1px solid var(--border)', borderRadius: '8px' }}>
                                    <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '500px' }}>
                                        <thead>
                                            <tr>
                                                <th style={thStyle} onClick={() => handleSort('name')}>Name {sortIndicator('name')}</th>
                                                <th style={thStyle} onClick={() => handleSort('type')}>Type {sortIndicator('type')}</th>
                                                <th style={thStyle} onClick={() => handleSort('lastUpdated')}>Last Updated {sortIndicator('lastUpdated')}</th>
                                                <th style={thStyle} onClick={() => handleSort('flags')}>Flags {sortIndicator('flags')}</th>
                                                {/* ✅ Checkbox column positioned on the far right, closest to the vertical scrollbar */}
                                                <th
                                                    style={{ ...thStyle, width: '36px', textAlign: 'center', cursor: 'pointer' }}
                                                    onClick={selectAllVisible}
                                                    title="Toggle all visible items"
                                                >
                                                    <input
                                                        type="checkbox"
                                                        readOnly
                                                        checked={filteredAndSorted.length > 0 && filteredAndSorted.every(o => selectedIds.has(o.id))}
                                                        style={{ accentColor: 'var(--accent)', cursor: 'pointer' }}
                                                    />
                                                </th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {filteredAndSorted.map(item => (
                                                <tr
                                                    key={`${item.type}-${item.id}`}
                                                    onClick={() => toggleSelection(item.id)}
                                                    style={{
                                                        cursor: 'pointer',
                                                        background: selectedIds.has(item.id) ? 'var(--accent-bg)' : 'transparent',
                                                        transition: 'background 0.15s',
                                                    }}
                                                >
                                                    <td style={{ ...tdStyle, fontWeight: 'bold', maxWidth: '200px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</td>
                                                    <td style={tdStyle}><span style={{ fontSize: '0.7rem', opacity: 0.7 }}>{ENTITY_TYPE_META[item.type].icon} {ENTITY_TYPE_META[item.type].label.slice(0, -1)}</span></td>
                                                    <td style={{ ...tdStyle, fontFamily: 'monospace', fontSize: '0.7rem', whiteSpace: 'nowrap' }}>{formatDate(item.lastUpdatedTimestamp)}<span style={{ opacity: 0.4, marginLeft: '4px' }}>({daysAgo(item.lastUpdatedTimestamp)}d)</span></td>
                                                    <td style={tdStyle}>
                                                        <div style={{ display: 'flex', gap: '3px', flexWrap: 'wrap' }}>
                                                            {item.isOrphan && <span style={{ fontSize: '0.55rem', padding: '1px 4px', borderRadius: '3px', background: 'rgba(239,68,68,0.15)', color: '#ef4444', fontWeight: 'bold' }}>ORPHAN</span>}
                                                            {item.isHollow && <span style={{ fontSize: '0.55rem', padding: '1px 4px', borderRadius: '3px', background: 'rgba(234,179,8,0.15)', color: '#ca8a04', fontWeight: 'bold' }}>HOLLOW</span>}
                                                            {item.isStale && <span style={{ fontSize: '0.55rem', padding: '1px 4px', borderRadius: '3px', background: 'rgba(99,102,241,0.15)', color: '#6366f1', fontWeight: 'bold' }}>STALE</span>}
                                                        </div>
                                                    </td>
                                                    {/* ✅ Checkbox cell on the far right, closest to the vertical scrollbar */}
                                                    <td style={{ ...tdStyle, width: '36px', textAlign: 'center' }}>
                                                        <input
                                                            type="checkbox"
                                                            checked={selectedIds.has(item.id)}
                                                            readOnly
                                                            style={{ accentColor: 'var(--accent)', width: '14px', height: '14px', cursor: 'pointer' }}
                                                        />
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                            {filteredAndSorted.length > 0 && (<div style={{ fontSize: '0.65rem', opacity: 0.5, marginTop: '6px', textAlign: 'right' }}>Showing {filteredAndSorted.length} of {cleanupItems.length} flagged entities</div>)}
                        </div>
                    )}

                    {activeTab === 'integrity' && (
                        <div>
                            <div style={{ fontSize: '0.75rem', opacity: 0.6, marginBottom: '12px', lineHeight: 1.5 }}>Cross-reference integrity check. Finds broken bindings where entities reference deleted characters, contexts, locations, audio tracks, transports, events, worlds, prompt blocks, models, tokenSamplers, stop patterns, summarizers, retrieval configurations, API key containers, strategies, memories, sessions, accounts, folders, or profiles.</div>
                            <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
                                <button type="button" className="editor-button editor-button-save" onClick={scanIntegrity} disabled={isScanning} style={{ fontSize: '0.75rem', padding: '8px 16px' }}>{isScanning ? 'Checking...' : 'Run Integrity Check'}</button>
                            </div>
                            {integrityIssues.length === 0 && !isScanning && (<div style={{ textAlign: 'center', padding: '30px', opacity: 0.5, fontSize: '0.8rem' }}>✅ No integrity issues found.</div>)}
                            {integrityIssues.length > 0 && (
                                <div>
                                    <div style={{ fontSize: '0.75rem', fontWeight: 'bold', color: '#ef4444', marginBottom: '8px' }}>⚠️ {integrityIssues.length} issue{integrityIssues.length !== 1 ? 's' : ''} found</div>
                                    <div className="entity-error-list" style={{ maxHeight: '400px' }}>
                                        {integrityIssues.map((issue, idx) => (
                                            <div key={idx} className="entity-error-item" style={{ padding: '6px 8px', borderBottom: idx < integrityIssues.length - 1 ? '1px solid var(--border)' : 'none' }}>
                                                <div style={{ fontWeight: 'bold', fontSize: '0.7rem' }}>{issue.entityType}: {issue.entityName}</div>
                                                <div style={{ fontSize: '0.65rem', opacity: 0.7, marginTop: '2px' }}>{issue.issue}{issue.refId ? ` (${issue.refType} ID: ${issue.refId.slice(0, 8)}...)` : ''}</div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                    {activeTab === 'cache' && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                            <div style={{ fontSize: '0.75rem', opacity: 0.6, lineHeight: 1.5 }}>Purge cached data to free up disk space. Caches will be rebuilt automatically as needed.</div>
                            <div className="editor-section" style={{ margin: 0 }}><div className="editor-section-title">Webpage Cache</div><div style={{ fontSize: '0.75rem', opacity: 0.6, marginBottom: '8px' }}>Cached web pages fetched via context URLs and search terms.</div><button type="button" className="editor-button editor-button-cancel" onClick={handleClearWebpageCache} style={{ fontSize: '0.75rem', width: '100%' }}>🧹 Clear Webpage Cache</button></div>
                            <div className="editor-section" style={{ margin: 0 }}><div className="editor-section-title">Image Cache</div><div style={{ fontSize: '0.75rem', opacity: 0.6, marginBottom: '8px' }}>Cached character, context, location, transport, event, and prompt block images.</div><button type="button" className="editor-button editor-button-cancel" onClick={handleClearImageCache} style={{ fontSize: '0.75rem', width: '100%' }}>🧹 Clear Image Cache</button></div>
                            <div className="editor-section" style={{ margin: 0 }}><div className="editor-section-title">Token Cache</div><div style={{ fontSize: '0.75rem', opacity: 0.6, marginBottom: '8px' }}>In-memory token counting cache used by the language model engine.</div><button type="button" className="editor-button editor-button-cancel" onClick={handleClearTokenCache} style={{ fontSize: '0.75rem', width: '100%' }}>🧹 Clear Token Cache</button></div>
                            <div className="editor-section" style={{ margin: 0, borderColor: 'rgba(239,68,68,0.2)' }}>
                                <div className="editor-section-title" style={{ color: '#ef4444' }}>Action Format Preferences</div>
                                <div style={{ fontSize: '0.75rem', opacity: 0.6, marginBottom: '8px' }}>
                                    Resets the learned formatting matrix (e.g., Auto-Format, manual edit corrections) back to defaults. Useful if the engine learns incorrect patterns.
                                </div>
                                <button type="button" className="editor-button editor-button-cancel" onClick={handleClearActionFormatPreferences} style={{ fontSize: '0.75rem', width: '100%', color: '#ef4444', borderColor: 'rgba(239,68,68,0.3)' }}>
                                    🧹 Clear Action Format Preferences
                                </button>
                            </div>
                        </div>
                    )}

                    {activeTab === 'bulk' && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                            <div style={{ fontSize: '0.75rem', opacity: 0.6, lineHeight: 1.5 }}>Bulk delete sessions by inclusion criteria. Add exclusions to protect sessions containing specific entities. Branch stems are automatically protected.</div>
                            <div className="editor-section" style={{ margin: 0 }}>
                                <div className="editor-section-title">Inclusion Criteria</div>
                                <div style={{ fontSize: '0.7rem', opacity: 0.5, marginBottom: '10px' }}>Select which sessions to include for deletion. At least one must be enabled.</div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', padding: '8px 10px', borderRadius: '6px', border: `1px solid ${includeStale ? 'var(--accent)' : 'var(--border)'}`, background: includeStale ? 'var(--accent-bg)' : 'transparent', transition: 'all 0.15s' }}>
                                        <label className="editor-checkbox-label" style={{ margin: 0 }}><input type="checkbox" checked={includeStale} onChange={e => { setIncludeStale(e.target.checked); setConfirmBulkDelete(false); }} className="editor-checkbox-input" /><span style={{ fontSize: '0.75rem', fontWeight: 'bold' }}>Stale Sessions</span></label>
                                        <span style={{ fontSize: '0.7rem', opacity: 0.5 }}>— older than</span>
                                        <input type="number" min="1" max="365" value={staleDaysThreshold} onChange={e => { setStaleDaysThreshold(Math.max(1, Math.min(365, Number(e.target.value) || 30))); setConfirmBulkDelete(false); }} className="editor-input" style={{ width: '60px', textAlign: 'right', fontSize: '0.7rem', padding: '4px 6px' }} />
                                        <span style={{ fontSize: '0.7rem', opacity: 0.5 }}>days</span>
                                    </div>
                                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', padding: '8px 10px', borderRadius: '6px', border: `1px solid ${includeLowMessage ? 'var(--accent)' : 'var(--border)'}`, background: includeLowMessage ? 'var(--accent-bg)' : 'transparent', transition: 'all 0.15s' }}>
                                        <label className="editor-checkbox-label" style={{ margin: 0 }}><input type="checkbox" checked={includeLowMessage} onChange={e => { setIncludeLowMessage(e.target.checked); setConfirmBulkDelete(false); }} className="editor-checkbox-input" /><span style={{ fontSize: '0.75rem', fontWeight: 'bold' }}>Low Message Sessions</span></label>
                                        <span style={{ fontSize: '0.7rem', opacity: 0.5 }}>— fewer than</span>
                                        <input type="number" min="1" max="1000" value={minMessagesThreshold} onChange={e => { setMinMessagesThreshold(Math.max(1, Math.min(1000, Number(e.target.value) || 3))); setConfirmBulkDelete(false); }} className="editor-input" style={{ width: '60px', textAlign: 'right', fontSize: '0.7rem', padding: '4px 6px' }} />
                                        <span style={{ fontSize: '0.7rem', opacity: 0.5 }}>messages</span>
                                    </div>
                                </div>
                            </div>
                            <div className="editor-section" style={{ margin: 0 }}>
                                <div className="editor-section-title">Exclusion Criteria</div>
                                <div style={{ fontSize: '0.7rem', opacity: 0.5, marginBottom: '10px' }}>Sessions containing any excluded entity will be protected from deletion.</div>
                                <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginBottom: '10px', position: 'relative' }}>
                                    <div style={{ width: '165px', flexShrink: 0 }}>
                                        <SelectDropdown
                                            value={exclusionDropdownType}
                                            onChange={val => {
                                                setExclusionDropdownType(val);
                                                setExclusionSearchQuery('');
                                                setIsExclusionDropdownOpen(false);
                                            }}
                                            options={EXCLUSION_OPTIONS}
                                        />
                                    </div>
                                    <div style={{ flex: 1, position: 'relative' }}>
                                        <input
                                            type="text"
                                            value={exclusionSearchQuery}
                                            onChange={e => { setExclusionSearchQuery(e.target.value); setIsExclusionDropdownOpen(true); }}
                                            onFocus={() => { if (exclusionSearchQuery) setIsExclusionDropdownOpen(true); }}
                                            placeholder={`Search ${EXCLUSION_TYPE_META[exclusionDropdownType].label.toLowerCase()}...`}
                                            className="editor-input"
                                            style={{ width: '100%', fontSize: '0.7rem', padding: '6px 8px', paddingRight: exclusionSearchQuery ? '32px' : '8px' }}
                                        />
                                        {exclusionSearchQuery && (
                                            <button
                                                type="button"
                                                onClick={() => { setExclusionSearchQuery(''); setIsExclusionDropdownOpen(false); }}
                                                style={{
                                                    position: 'absolute',
                                                    right: '8px',
                                                    top: '50%',
                                                    transform: 'translateY(-50%)',
                                                    background: 'transparent',
                                                    border: 'none',
                                                    color: 'var(--text-h)',
                                                    cursor: 'pointer',
                                                    fontSize: '0.8rem',
                                                    opacity: 0.5,
                                                    padding: '4px',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                }}
                                                title="Clear search"
                                            >
                                                ✕
                                            </button>
                                        )}
                                        {isExclusionDropdownOpen && exclusionSearchResults.length > 0 && (
                                            <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: getZIndex('ROOT', 'dropdown'), maxHeight: '180px', overflowY: 'auto', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: '0 0 6px 6px', boxShadow: '0 4px 12px rgba(0,0,0,0.2)' }}>
                                                {exclusionSearchResults.map(item => (<div key={item.id} onClick={() => addExclusion(exclusionDropdownType, item.id, item.name)} style={{ padding: '6px 10px', fontSize: '0.7rem', cursor: 'pointer', borderBottom: '1px solid var(--border)', transition: 'background 0.1s' }} onMouseEnter={e => (e.currentTarget.style.background = 'var(--accent-bg)')} onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>{EXCLUSION_TYPE_META[exclusionDropdownType].icon} {item.name}</div>))}
                                            </div>
                                        )}
                                        {isExclusionDropdownOpen && exclusionSearchQuery && exclusionSearchResults.length === 0 && (<div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: getZIndex('ROOT', 'dropdown'), padding: '8px 10px', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: '0 0 6px 6px', fontSize: '0.65rem', opacity: 0.5 }}>No results found.</div>)}
                                    </div>
                                </div>
                                {exclusions.length > 0 && (
                                    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginBottom: '6px' }}>
                                        {exclusions.map(ex => (<span key={`${ex.entityType}-${ex.id}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.65rem', padding: '3px 8px', borderRadius: '12px', background: 'var(--accent-bg)', color: 'var(--accent)', border: '1px solid var(--accent)', fontWeight: 'bold', whiteSpace: 'nowrap' }}>{EXCLUSION_TYPE_META[ex.entityType].icon} {ex.name}<span onClick={() => removeExclusion(ex.entityType, ex.id)} style={{ cursor: 'pointer', marginLeft: '2px', opacity: 0.6, fontSize: '0.7rem', lineHeight: 1 }} onMouseEnter={e => (e.currentTarget.style.opacity = '1')} onMouseLeave={e => (e.currentTarget.style.opacity = '0.6')}>✕</span></span>))}
                                        <span onClick={() => { setExclusions([]); setConfirmBulkDelete(false); }} style={{ display: 'inline-flex', alignItems: 'center', fontSize: '0.6rem', padding: '3px 8px', borderRadius: '12px', border: '1px solid var(--border)', cursor: 'pointer', opacity: 0.5, transition: 'opacity 0.15s' }} onMouseEnter={e => (e.currentTarget.style.opacity = '1')} onMouseLeave={e => (e.currentTarget.style.opacity = '0.5')}>Clear All</span>
                                    </div>
                                )}
                                {exclusions.length === 0 && (<div style={{ fontSize: '0.65rem', opacity: 0.4, fontStyle: 'italic' }}>No exclusions set- all matching sessions will be eligible for deletion.</div>)}
                            </div>
                            <div className="editor-section" style={{ margin: 0, borderColor: bulkCandidates.length > 0 ? 'rgba(239,68,68,0.3)' : 'var(--border)' }}>
                                <div className="editor-section-title">Result</div>
                                <div style={{ display: 'flex', gap: '12px', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap' }}>
                                    <div style={{ flex: 1, minWidth: '150px' }}>
                                        <div style={{ fontSize: '1.2rem', fontWeight: 'bold', color: bulkCandidates.length > 0 ? '#ef4444' : 'var(--text-h)' }}>{bulkCandidates.length}</div>
                                        <div style={{ fontSize: '0.65rem', opacity: 0.5 }}>session{bulkCandidates.length !== 1 ? 's' : ''} will be deleted{exclusions.length > 0 && (<span> ({allRawInteractionDataShells.filter(s => s.id && isShellExcluded(s)).length} excluded)</span>)}</div>
                                    </div>
                                    {(!includeStale && !includeLowMessage) && (<div style={{ fontSize: '0.7rem', opacity: 0.5, fontStyle: 'italic' }}>Enable at least one inclusion criterion.</div>)}
                                </div>
                                {bulkCandidates.length > 0 && (
                                    <div style={{ maxHeight: '150px', overflowY: 'auto', border: '1px solid var(--border)', borderRadius: '6px', marginBottom: '10px' }}>
                                        {bulkCandidates.slice(0, 50).map(shell => {
                                            const msgCount = Object.values(shell.interactionHistories || {}).reduce((sum, msgs) => sum + msgs.length, 0);
                                            const age = daysAgo(shell.lastUpdatedTimestamp ?? 0);
                                            return (<div key={shell.id} style={{ padding: '4px 8px', fontSize: '0.65rem', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', gap: '8px' }}><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{shell.name || 'Untitled'}</span><span style={{ opacity: 0.5, whiteSpace: 'nowrap', flexShrink: 0 }}>{msgCount} msg • {age}d ago</span></div>);
                                        })}
                                        {bulkCandidates.length > 50 && (<div style={{ padding: '4px 8px', fontSize: '0.6rem', opacity: 0.4, textAlign: 'center' }}>...and {bulkCandidates.length - 50} more</div>)}
                                    </div>
                                )}
                                <button type="button" className="editor-button" disabled={bulkCandidates.length === 0} onClick={() => confirmBulkDelete ? handleBulkDeleteCandidates() : setConfirmBulkDelete(true)} style={{ fontSize: '0.75rem', width: '100%', color: confirmBulkDelete ? '#fff' : bulkCandidates.length > 0 ? '#ef4444' : undefined, background: confirmBulkDelete ? '#ef4444' : 'transparent', borderColor: bulkCandidates.length > 0 ? 'rgba(239,68,68,0.3)' : undefined }}>
                                    {confirmBulkDelete ? `⚠️ Confirm Delete ${bulkCandidates.length} Session${bulkCandidates.length !== 1 ? 's' : ''}` : `🗑️ Delete ${bulkCandidates.length} Session${bulkCandidates.length !== 1 ? 's' : ''}`}
                                </button>
                            </div>
                        </div>
                    )}

                    {activeTab === 'danger' && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                            <div style={{ padding: '12px', borderRadius: '8px', border: '1px solid rgba(239,68,68,0.3)', background: 'rgba(239,68,68,0.05)', fontSize: '0.75rem', color: '#ef4444', lineHeight: 1.5 }}>⚠️ These operations are <strong>irreversible</strong>. Data cannot be recovered after deletion. Export your data first.</div>
                            <div className="editor-section" style={{ margin: 0, borderColor: 'rgba(239,68,68,0.2)' }}>
                                <div className="editor-section-title" style={{ color: '#ef4444' }}>Selective Wipe</div>
                                <div style={{ fontSize: '0.75rem', opacity: 0.6, marginBottom: '8px' }}>Delete all entities of a specific type while preserving everything else. Deleting folders will cascade delete contents, except stem sessions which spill to root.</div>
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                                    {filteredStorageBreakdown.map(entity => (
                                        <button
                                            key={entity.wipeKey}
                                            type="button"
                                            className="editor-button"
                                            onClick={() =>
                                                confirmDangerAction === `wipe-${entity.wipeKey}`
                                                    ? handleSelectiveWipe(entity.wipeKey)
                                                    : setConfirmDangerAction(`wipe-${entity.wipeKey}`)
                                            }
                                            style={{
                                                fontSize: '0.7rem',
                                                padding: '8px',
                                                color: confirmDangerAction === `wipe-${entity.wipeKey}` ? '#fff' : '#ef4444',
                                                background: confirmDangerAction === `wipe-${entity.wipeKey}` ? '#ef4444' : 'transparent',
                                                borderColor: 'rgba(239,68,68,0.3)',
                                            }}
                                        >
                                            {confirmDangerAction === `wipe-${entity.wipeKey}`
                                                ? `Confirm (${entity.count})`
                                                : `${entity.icon} All ${ENTITY_TYPE_META[entity.type].label} (${entity.count})`}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div className="editor-section" style={{ margin: 0, borderColor: 'rgba(239,68,68,0.2)' }}>
                                <div className="editor-section-title" style={{ color: '#ef4444' }}>Factory Reset</div>
                                <div style={{ fontSize: '0.75rem', opacity: 0.6, marginBottom: '8px' }}>Wipe ALL local and server-persisted session data. The app will reload automatically.</div>
                                <button type="button" className="editor-button" onClick={() => confirmDangerAction === 'factory-reset' ? handleFactoryReset() : setConfirmDangerAction('factory-reset')} style={{ fontSize: '0.75rem', width: '100%', color: confirmDangerAction === 'factory-reset' ? '#fff' : '#ef4444', background: confirmDangerAction === 'factory-reset' ? '#ef4444' : 'transparent', borderColor: '#ef4444' }}>
                                    {confirmDangerAction === 'factory-reset' ? '⚠️ CONFIRM FACTORY RESET' : '🏭 Factory Reset Everything'}
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}