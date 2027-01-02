// src/frontend_src/components/DataImporterModal.tsx

import type React from 'react';
import { useState, useRef, useMemo } from 'react';
import type { entityType } from '../types';
import {
    getExportValidationErrors,
    normalizeExport,
    importSelectedData,
    parseLorePackFile,
    importLorePackData,
    type LoreReactorExport,
    type LorePackAssetMap,
    type ImportResult,
} from '../services/DataPortabilityEngine';
import { buildJsonSchema } from '../utilities/dataSchema';
import { parseJsonLenient, omitEmptyCollections } from '../utilities/importNormalization';
import { EntitySelectList } from './EntitySelectList';
import { FileDropArea } from './FileDropArea';
import { entityIcons, entitySupersetIcons } from '../dictionaries/icons';
import { dataPortabilityVersion } from '../dictionaries/versions';
import '../main.css';

interface DataImporterModalProps {
    onClose: () => void;
    onImportComplete: () => void;
}

type ImportSource = 'file' | 'paste' | 'schema';
type ImportSupersetId = 'all' | 'universe' | 'assets' | 'components' | 'models' | 'strategies' | 'others';

const IMPORT_SUPERSETS: { id: ImportSupersetId; label: string; icon: string }[] = [
    { id: 'all', label: 'All', icon: '🔍' },
    { id: 'universe', label: 'Universe', icon: entitySupersetIcons.universe },
    { id: 'assets', label: 'Assets', icon: entitySupersetIcons.asset },
    { id: 'components', label: 'Components', icon: entitySupersetIcons.component },
    { id: 'models', label: 'Models', icon: entitySupersetIcons.model },
    { id: 'strategies', label: 'Strategies', icon: entitySupersetIcons.strategy },
    { id: 'others', label: 'Others', icon: '🗂️' },
];

const SCHEMA_ENTITY_OPTIONS: { type: entityType; label: string; icon: string }[] = [
    // Universe
    { type: 'profile', label: 'Profile', icon: entityIcons.profile },
    { type: 'world', label: 'World', icon: entityIcons.world },
    { type: 'account', label: 'Account', icon: entityIcons.account },
    { type: 'multiplayerData', label: 'Multiplayer Data', icon: entityIcons.multiplayerData },

    // Assets
    { type: 'character', label: 'Character', icon: entityIcons.character },
    { type: 'context', label: 'Context', icon: entityIcons.context },
    { type: 'location', label: 'Location', icon: entityIcons.location },
    { type: 'audioTrack', label: 'Audio Track', icon: entityIcons.audioTrack },
    { type: 'transport', label: 'Transport', icon: entityIcons.transport },
    { type: 'event', label: 'Event', icon: entityIcons.event },

    // Components
    { type: 'promptBlock', label: 'Prompt Block', icon: entityIcons.promptBlock },
    { type: 'tokenSampler', label: 'Token Sampler', icon: entityIcons.tokenSampler },
    { type: 'stopPattern', label: 'Stop Pattern', icon: entityIcons.stopPattern },
    { type: 'summarizer', label: 'Summarizer', icon: entityIcons.summarizer },
    { type: 'retrievalConfiguration', label: 'Retrieval Config', icon: entityIcons.retrievalConfiguration },
    { type: 'applicationProgrammingInterfaceKeyContainer', label: 'API Key Container', icon: entityIcons.applicationProgrammingInterfaceKeyContainer },

    // Models
    { type: 'languageModel', label: 'Language Model', icon: entityIcons.languageModel },
    { type: 'textToSpeechModel', label: 'TTS Model', icon: entityIcons.textToSpeechModel },
    { type: 'speechToTextModel', label: 'STT Model', icon: entityIcons.speechToTextModel },
    { type: 'imageGenerationModel', label: 'Image Model', icon: entityIcons.imageGenerationModel },
    { type: 'videoGenerationModel', label: 'Video Model', icon: entityIcons.videoGenerationModel },
    { type: 'decisionModel', label: 'Decision Model', icon: entityIcons.decisionModel },

    // Strategies
    { type: 'languageModelStrategy', label: 'Language Strategy', icon: entityIcons.languageModelStrategy },
    { type: 'textToSpeechModelStrategy', label: 'TTS Strategy', icon: entityIcons.textToSpeechModelStrategy },
    { type: 'speechToTextModelStrategy', label: 'STT Strategy', icon: entityIcons.speechToTextModelStrategy },
    { type: 'imageGenerationModelStrategy', label: 'Image Strategy', icon: entityIcons.imageGenerationModelStrategy },
    { type: 'videoGenerationModelStrategy', label: 'Video Strategy', icon: entityIcons.videoGenerationModelStrategy },
    { type: 'decisionModelStrategy', label: 'Decision Strategy', icon: entityIcons.decisionModelStrategy },

    // Others
    { type: 'entityFolder', label: 'Entity Folder', icon: entityIcons.entityFolder },
];

function describeProblems(problems: string[]): string {
    return `Invalid LoreReactor export (${problems.length} problem${problems.length === 1 ? '' : 's'}):\n\u2022 ${problems.join('\n\u2022 ')}`;
}

export function DataImporterModal({ onClose, onImportComplete }: DataImporterModalProps) {
    const [parsedData, setParsedData] = useState<LoreReactorExport | null>(null);
    const [lorePackAssets, setLorePackAssets] = useState<LorePackAssetMap | null>(null);
    const [isImporting, setIsImporting] = useState(false);
    const [importResult, setImportResult] = useState<ImportResult | null>(null);
    const [error, setError] = useState<string | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const [activeSource, setActiveSource] = useState<ImportSource>('file');
    const [activeSuperset, setActiveSuperset] = useState<ImportSupersetId>('all');
    const [pasteText, setPasteText] = useState('');
    const [schemaEntities, setSchemaEntities] = useState<entityType[]>([]);
    const [schemaCopied, setSchemaCopied] = useState(false);

    // Selection state for filtering what to import from the parsed file
    const [selectedChatIds, setSelectedChatIds] = useState<string[]>([]);
    const [selectedCharacterIds, setSelectedCharacterIds] = useState<string[]>([]);
    const [selectedContextIds, setSelectedContextIds] = useState<string[]>([]);
    const [selectedLocationIds, setSelectedLocationIds] = useState<string[]>([]);
    const [selectedAudioTrackIds, setSelectedAudioTrackIds] = useState<string[]>([]);
    const [selectedTransportIds, setSelectedTransportIds] = useState<string[]>([]);
    const [selectedEventIds, setSelectedEventIds] = useState<string[]>([]);
    const [selectedWorldIds, setSelectedWorldIds] = useState<string[]>([]);
    const [selectedLanguageModelIds, setSelectedLanguageModelIds] = useState<string[]>([]);
    const [selectedTextToSpeechModelIds, setSelectedTextToSpeechModelIds] = useState<string[]>([]);
    const [selectedSpeechToTextModelIds, setSelectedSpeechToTextModelIds] = useState<string[]>([]);
    const [selectedImageGenerationModelIds, setSelectedImageGenerationModelIds] = useState<string[]>([]);
    const [selectedVideoGenerationModelIds, setSelectedVideoGenerationModelIds] = useState<string[]>([]);
    const [selectedDecisionModelIds, setSelectedDecisionModelIds] = useState<string[]>([]);
    const [selectedPromptBlockIds, setSelectedPromptBlockIds] = useState<string[]>([]);
    const [selectedTokenSamplerIds, setSelectedTokenSamplerIds] = useState<string[]>([]);
    const [selectedStopPatternIds, setSelectedStopPatternIds] = useState<string[]>([]);
    const [selectedSummarizerIds, setSelectedSummarizerIds] = useState<string[]>([]);
    const [selectedRetrievalConfigurationIds, setSelectedRetrievalConfigurationIds] = useState<string[]>([]);
    const [selectedApplicationProgrammingInterfaceKeyContainerIds, setSelectedApplicationProgrammingInterfaceKeyContainerIds] = useState<string[]>([]);
    const [selectedProfileIds, setSelectedProfileIds] = useState<string[]>([]);
    const [selectedLanguageModelStrategyIds, setSelectedLanguageModelStrategyIds] = useState<string[]>([]);
    const [selectedTextToSpeechModelStrategyIds, setSelectedTextToSpeechModelStrategyIds] = useState<string[]>([]);
    const [selectedSpeechToTextModelStrategyIds, setSelectedSpeechToTextModelStrategyIds] = useState<string[]>([]);
    const [selectedImageGenerationModelStrategyIds, setSelectedImageGenerationModelStrategyIds] = useState<string[]>([]);
    const [selectedVideoGenerationModelStrategyIds, setSelectedVideoGenerationModelStrategyIds] = useState<string[]>([]);
    const [selectedDecisionModelStrategyIds, setSelectedDecisionModelStrategyIds] = useState<string[]>([]);
    const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
    const [selectedMultiplayerDataIds, setSelectedMultiplayerDataIds] = useState<string[]>([]);
    const [selectedEntityFolderIds, setSelectedEntityFolderIds] = useState<string[]>([]);
    const [selectedMemoryIds, setSelectedMemoryIds] = useState<string[]>([]);

    // STRICT ORDER: Actions -> Action Format -> Format Preferences -> Session -> Model Usage
    const [includeActions, setIncludeActions] = useState(false);
    const [includeActionFormatData, setIncludeActionFormatData] = useState(false);
    const [includeFormatPreferences, setIncludeFormatPreferences] = useState(false);
    const [includeSessionData, setIncludeSessionData] = useState(false);
    const [includeModelUsageData, setIncludeModelUsageData] = useState(false);

    const [chatSearch, setChatSearch] = useState('');
    const [characterSearch, setCharacterSearch] = useState('');
    const [contextSearch, setContextSearch] = useState('');
    const [locationSearch, setLocationSearch] = useState('');
    const [audioTrackSearch, setAudioTrackSearch] = useState('');
    const [transportSearch, setTransportSearch] = useState('');
    const [eventSearch, setEventSearch] = useState('');
    const [worldSearch, setWorldSearch] = useState('');
    const [languageModelSearch, setLanguageModelSearch] = useState('');
    const [textToSpeechModelSearch, setTextToSpeechModelSearch] = useState('');
    const [speechToTextModelSearch, setSpeechToTextModelSearch] = useState('');
    const [imageGenerationModelSearch, setImageGenerationModelSearch] = useState('');
    const [videoGenerationModelSearch, setVideoGenerationModelSearch] = useState('');
    const [decisionModelSearch, setDecisionModelSearch] = useState('');
    const [promptBlockSearch, setPromptBlockSearch] = useState('');
    const [tokenSamplerSearch, setSamplerSearch] = useState('');
    const [stopPatternSearch, setStopPatternSearch] = useState('');
    const [summarizerSearch, setSummarizerSearch] = useState('');
    const [retrievalConfigurationSearch, setRetrievalConfigurationSearch] = useState('');
    const [applicationProgrammingInterfaceKeyContainerSearch, setApplicationProgrammingInterfaceKeyContainerSearch] = useState('');
    const [profileSearch, setProfileSearch] = useState('');
    const [languageModelStrategySearch, setLanguageModelStrategySearch] = useState('');
    const [textToSpeechModelStrategySearch, setTextToSpeechModelStrategySearch] = useState('');
    const [speechToTextModelStrategySearch, setSpeechToTextModelStrategySearch] = useState('');
    const [imageGenerationModelStrategySearch, setImageGenerationModelStrategySearch] = useState('');
    const [videoGenerationModelStrategySearch, setVideoGenerationModelStrategySearch] = useState('');
    const [decisionModelStrategySearch, setDecisionModelStrategySearch] = useState('');
    const [accountSearch, setAccountSearch] = useState('');
    const [multiplayerDataSearch, setMultiplayerDataSearch] = useState('');
    const [entityFolderSearch, setEntityFolderSearch] = useState('');
    const [memorySearch, setMemorySearch] = useState('');

    // Close modal without wiping state
    const handleClose = () => {
        if (isImporting) return;
        onClose();
    };

    // Step-by-step back navigation: Import Result -> Selection Preview -> Source Selection
    const handleBack = () => {
        if (isImporting) return;
        setError(null);
        if (importResult) {
            setImportResult(null);
            return;
        }
        if (parsedData) {
            setParsedData(null);
            setLorePackAssets(null);
        }
    };

    const toggle = (_ids: string[], setIds: React.Dispatch<React.SetStateAction<string[]>>, id: string) => {
        setIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
    };

    const toggleSchemaEntity = (type: entityType) => {
        setSchemaEntities(prev => (prev.includes(type) ? prev.filter(x => x !== type) : [...prev, type]));
    };

    const populateSelectionFromData = (json: LoreReactorExport) => {
        setActiveSuperset('all');
        setSelectedChatIds(json.chats.map((c: { id: string }) => c.id));
        setSelectedCharacterIds(json.characters.map((c: { id: string }) => c.id));
        setSelectedContextIds(json.contexts.map((c: { id: string }) => c.id));
        setSelectedLocationIds(json.locations.map((l: { id: string }) => l.id));
        setSelectedAudioTrackIds(json.audioTracks.map((t: { id: string }) => t.id));
        setSelectedTransportIds(json.transports?.map((t: { id: string }) => t.id) ?? []);
        setSelectedEventIds(json.events?.map((e: { id: string }) => e.id) ?? []);
        setSelectedWorldIds(json.worlds?.map(w => w.id) ?? []);
        setSelectedLanguageModelIds(json.languageModels.map((m: { id: string }) => m.id));
        setSelectedTextToSpeechModelIds(json.textToSpeechModels?.map((m: { id: string }) => m.id) ?? []);
        setSelectedSpeechToTextModelIds(json.speechToTextModels?.map((m: { id: string }) => m.id) ?? []);
        setSelectedImageGenerationModelIds(json.imageGenerationModels?.map((m: { id: string }) => m.id) ?? []);
        setSelectedVideoGenerationModelIds(json.videoGenerationModels?.map((m: { id: string }) => m.id) ?? []);
        setSelectedDecisionModelIds(json.decisionModels?.map((m: { id: string }) => m.id) ?? []);
        setSelectedPromptBlockIds(json.promptBlocks.map((b: { id: string }) => b.id));
        setSelectedTokenSamplerIds(json.tokenSamplers.map((s: { id: string }) => s.id));
        setSelectedStopPatternIds(json.stopPatterns.map((s: { id: string }) => s.id));
        setSelectedSummarizerIds(json.summarizers?.map((s: { id: string }) => s.id) ?? []);
        setSelectedRetrievalConfigurationIds(json.retrievalConfigurations?.map((rc: { id: string }) => rc.id) ?? []);
        setSelectedApplicationProgrammingInterfaceKeyContainerIds(json.applicationProgrammingInterfaceKeyContainers?.map((kc: { id: string }) => kc.id) ?? []);
        setSelectedProfileIds(json.profiles.map((p: { id: string }) => p.id));
        setSelectedLanguageModelStrategyIds(json.languageModelStrategies?.map((b: { id: string }) => b.id) ?? []);
        setSelectedTextToSpeechModelStrategyIds(json.textToSpeechModelStrategies?.map((s: { id: string }) => s.id) ?? []);
        setSelectedSpeechToTextModelStrategyIds(json.speechToTextModelStrategies?.map((s: { id: string }) => s.id) ?? []);
        setSelectedImageGenerationModelStrategyIds(json.imageGenerationModelStrategies?.map((s: { id: string }) => s.id) ?? []);
        setSelectedVideoGenerationModelStrategyIds(json.videoGenerationModelStrategies?.map((s: { id: string }) => s.id) ?? []);
        setSelectedDecisionModelStrategyIds(json.decisionModelStrategies?.map((s: { id: string }) => s.id) ?? []);
        setSelectedAccountIds(json.accounts?.map((a: { id: string }) => a.id) ?? []);
        setSelectedMultiplayerDataIds(json.multiplayerData?.map((md: { id: string }) => md.id) ?? []);
        setSelectedEntityFolderIds(json.entityFolders?.map((f: { id: string }) => f.id) ?? []);
        setSelectedMemoryIds(json.memories?.map((m: { id: string }) => m.id) ?? []);
        setIncludeActions(false);
        setIncludeActionFormatData(false);
        setIncludeFormatPreferences(false);
        setIncludeSessionData(false);
        setIncludeModelUsageData(false);
    };

    const isZipOrLorePackFile = async (file: File): Promise<boolean> => {
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.lorepack') || lower.endsWith('.zip')) return true;
        if (file.size >= 4) {
            const header = new Uint8Array(await file.slice(0, 4).arrayBuffer());
            if (header[0] === 0x50 && header[1] === 0x4b && header[2] === 0x03 && header[3] === 0x04) {
                return true;
            }
        }
        return false;
    };

    const processImportedFile = async (file: File) => {
        setError(null);
        setParsedData(null);
        setLorePackAssets(null);
        setImportResult(null);

        try {
            if (await isZipOrLorePackFile(file)) {
                const { exportData, assets } = await parseLorePackFile(file);
                setParsedData(exportData);
                setLorePackAssets(assets);
                populateSelectionFromData(exportData);
                setActiveSource('file');
            } else {
                const text = await file.text();
                const json = parseJsonLenient(text);
                const problems = getExportValidationErrors(json);
                if (problems.length > 0) {
                    setError(describeProblems(problems));
                    return;
                }
                const normalized = normalizeExport(json as LoreReactorExport);
                setParsedData(normalized);
                setLorePackAssets(null);
                populateSelectionFromData(normalized);
                setActiveSource('file');
            }
        } catch (err) {
            setError(`Failed to parse file: ${(err as Error).message}`);
        }
    };

    const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        e.target.value = '';
        await processImportedFile(file);
    };

    const handleDropFiles = async (files: File[]) => {
        const file = files[0];
        if (!file) return;
        await processImportedFile(file);
    };

    const handlePasteImport = () => {
        setError(null);
        setParsedData(null);
        setLorePackAssets(null);
        setImportResult(null);

        if (!pasteText) {
            setError('Paste JSON content first.');
            return;
        }

        try {
            const json = parseJsonLenient(pasteText);
            const problems = getExportValidationErrors(json);
            if (problems.length > 0) {
                setError(describeProblems(problems));
                return;
            }
            const normalized = normalizeExport(json as LoreReactorExport);
            setParsedData(normalized);
            populateSelectionFromData(normalized);
        } catch (error) {
            setError(`Failed to parse pasted JSON: ${(error as Error).message}`);
        }
    };

    const { text: wrappedSchemaText, error: schemaError } = useMemo(() => {
        if (schemaEntities.length === 0) return { text: '', error: null as string | null };
        try {
            const entitySchema = buildJsonSchema(schemaEntities);
            const wrapped = {
                version: dataPortabilityVersion,
                exportedAt: 'ISO timestamp string',
                chats: [],
                characters: schemaEntities.includes('character') ? '/* see _entitySchema */' : [],
                contexts: schemaEntities.includes('context') ? '/* see _entitySchema */' : [],
                locations: schemaEntities.includes('location') ? '/* see _entitySchema */' : [],
                audioTracks: schemaEntities.includes('audioTrack') ? '/* see _entitySchema */' : [],
                transports: schemaEntities.includes('transport') ? '/* see _entitySchema */' : [],
                events: schemaEntities.includes('event') ? '/* see _entitySchema */' : [],
                worlds: schemaEntities.includes('world') ? '/* see _entitySchema */' : [],
                languageModels: schemaEntities.includes('languageModel') ? '/* see _entitySchema */' : [],
                textToSpeechModels: schemaEntities.includes('textToSpeechModel') ? '/* see _entitySchema */' : [],
                speechToTextModels: schemaEntities.includes('speechToTextModel') ? '/* see _entitySchema */' : [],
                imageGenerationModels: schemaEntities.includes('imageGenerationModel') ? '/* see _entitySchema */' : [],
                videoGenerationModels: schemaEntities.includes('videoGenerationModel') ? '/* see _entitySchema */' : [],
                decisionModels: schemaEntities.includes('decisionModel') ? '/* see _entitySchema */' : [],
                promptBlocks: schemaEntities.includes('promptBlock') ? '/* see _entitySchema */' : [],
                tokenSamplers: schemaEntities.includes('tokenSampler') ? '/* see _entitySchema */' : [],
                stopPatterns: schemaEntities.includes('stopPattern') ? '/* see _entitySchema */' : [],
                summarizers: schemaEntities.includes('summarizer') ? '/* see _entitySchema */' : [],
                retrievalConfigurations: schemaEntities.includes('retrievalConfiguration') ? '/* see _entitySchema */' : [],
                applicationProgrammingInterfaceKeyContainers: schemaEntities.includes('applicationProgrammingInterfaceKeyContainer') ? '/* see _entitySchema */' : [],
                profiles: schemaEntities.includes('profile') ? '/* see _entitySchema */' : [],
                languageModelStrategies: schemaEntities.includes('languageModelStrategy') ? '/* see _entitySchema */' : [],
                textToSpeechModelStrategies: schemaEntities.includes('textToSpeechModelStrategy') ? '/* see _entitySchema */' : [],
                speechToTextModelStrategies: schemaEntities.includes('speechToTextModelStrategy') ? '/* see _entitySchema */' : [],
                imageGenerationModelStrategies: schemaEntities.includes('imageGenerationModelStrategy') ? '/* see _entitySchema */' : [],
                videoGenerationModelStrategies: schemaEntities.includes('videoGenerationModelStrategy') ? '/* see _entitySchema */' : [],
                decisionModelStrategies: schemaEntities.includes('decisionModelStrategy') ? '/* see _entitySchema */' : [],
                accounts: schemaEntities.includes('account') ? '/* see _entitySchema */' : [],
                multiplayerData: schemaEntities.includes('multiplayerData') ? '/* see _entitySchema */' : [],
                entityFolders: schemaEntities.includes('entityFolder') ? '/* see _entitySchema */' : [],
                memories: [],
                interjectableActions: {},
                actionFormatData: undefined,
                formatPreferences: undefined,
                sessionData: undefined,
                multiplayerJoinData: undefined,
                modelUsageData: undefined,
                _entitySchema: JSON.parse(entitySchema),
            };
            return { text: JSON.stringify(omitEmptyCollections(wrapped), null, 2), error: null as string | null };
        } catch (e) {
            return { text: '', error: (e as Error).message };
        }
    }, [schemaEntities]);

    const handleCopySchema = () => {
        if (!wrappedSchemaText) return;
        navigator.clipboard
            .writeText(wrappedSchemaText)
            .then(() => {
                setSchemaCopied(true);
                setError(null);
                setTimeout(() => setSchemaCopied(false), 2000);
            })
            .catch(() => {
                setError('Failed to copy to clipboard. Try selecting and copying manually.');
            });
    };

    const handleConfirmImport = async () => {
        if (!parsedData) return;
        setIsImporting(true);
        setError(null);

        const filteredInterjectableActions = includeActions ? parsedData.interjectableActions : {};

        const filtered: LoreReactorExport = {
            version: dataPortabilityVersion,
            exportedAt: parsedData.exportedAt,
            chats: parsedData.chats.filter(c => selectedChatIds.includes(c.id)),
            fileContents: parsedData.fileContents,
            characters: parsedData.characters.filter(c => selectedCharacterIds.includes(c.id)),
            contexts: parsedData.contexts.filter(c => selectedContextIds.includes(c.id)),
            locations: parsedData.locations.filter(l => selectedLocationIds.includes(l.id)),
            audioTracks: parsedData.audioTracks.filter(t => selectedAudioTrackIds.includes(t.id)),
            transports: (parsedData.transports ?? []).filter(t => selectedTransportIds.includes(t.id)),
            events: (parsedData.events ?? []).filter(e => selectedEventIds.includes(e.id)),
            worlds: parsedData.worlds?.filter(w => selectedWorldIds.includes(w.id)) ?? [],
            languageModels: parsedData.languageModels?.filter(m => selectedLanguageModelIds.includes(m.id)) ?? [],
            textToSpeechModels: parsedData.textToSpeechModels?.filter(m => selectedTextToSpeechModelIds.includes(m.id)) ?? [],
            speechToTextModels: parsedData.speechToTextModels?.filter(m => selectedSpeechToTextModelIds.includes(m.id)) ?? [],
            imageGenerationModels: parsedData.imageGenerationModels?.filter(m => selectedImageGenerationModelIds.includes(m.id)) ?? [],
            videoGenerationModels: parsedData.videoGenerationModels?.filter(m => selectedVideoGenerationModelIds.includes(m.id)) ?? [],
            decisionModels: parsedData.decisionModels?.filter(m => selectedDecisionModelIds.includes(m.id)) ?? [],
            promptBlocks: parsedData.promptBlocks.filter(b => selectedPromptBlockIds.includes(b.id)),
            tokenSamplers: parsedData.tokenSamplers.filter(s => selectedTokenSamplerIds.includes(s.id)),
            stopPatterns: parsedData.stopPatterns.filter(s => selectedStopPatternIds.includes(s.id)),
            summarizers: parsedData.summarizers?.filter(s => selectedSummarizerIds.includes(s.id)) ?? [],
            retrievalConfigurations: parsedData.retrievalConfigurations?.filter(rc => selectedRetrievalConfigurationIds.includes(rc.id)) ?? [],
            applicationProgrammingInterfaceKeyContainers: parsedData.applicationProgrammingInterfaceKeyContainers?.filter(kc => selectedApplicationProgrammingInterfaceKeyContainerIds.includes(kc.id)) ?? [],
            profiles: parsedData.profiles.filter(p => selectedProfileIds.includes(p.id)),
            languageModelStrategies: parsedData.languageModelStrategies?.filter(b => selectedLanguageModelStrategyIds.includes(b.id)) ?? [],
            textToSpeechModelStrategies: parsedData.textToSpeechModelStrategies?.filter(s => selectedTextToSpeechModelStrategyIds.includes(s.id)) ?? [],
            speechToTextModelStrategies: parsedData.speechToTextModelStrategies?.filter(s => selectedSpeechToTextModelStrategyIds.includes(s.id)) ?? [],
            imageGenerationModelStrategies: parsedData.imageGenerationModelStrategies?.filter(s => selectedImageGenerationModelStrategyIds.includes(s.id)) ?? [],
            videoGenerationModelStrategies: parsedData.videoGenerationModelStrategies?.filter(s => selectedVideoGenerationModelStrategyIds.includes(s.id)) ?? [],
            decisionModelStrategies: parsedData.decisionModelStrategies?.filter(s => selectedDecisionModelStrategyIds.includes(s.id)) ?? [],
            accounts: parsedData.accounts?.filter(a => selectedAccountIds.includes(a.id)) ?? [],
            multiplayerData: parsedData.multiplayerData?.filter(md => selectedMultiplayerDataIds.includes(md.id)) ?? [],
            entityFolders: parsedData.entityFolders?.filter(f => selectedEntityFolderIds.includes(f.id)) ?? [],
            memories: parsedData.memories?.filter(m => selectedMemoryIds.includes(m.id)) ?? [],
            interjectableActions: filteredInterjectableActions,
            actionFormatData: includeActionFormatData ? parsedData.actionFormatData : undefined,
            formatPreferences: includeFormatPreferences ? parsedData.formatPreferences : undefined,
            sessionData: includeSessionData ? parsedData.sessionData : undefined,
            multiplayerJoinData: includeSessionData ? parsedData.multiplayerJoinData : undefined,
            modelUsageData: includeModelUsageData ? parsedData.modelUsageData : undefined,
        };

        try {
            const result = lorePackAssets
                ? await importLorePackData(filtered, lorePackAssets)
                : await importSelectedData(filtered);
            setImportResult(result);
            if (result.success || result.errors.length === 0) onImportComplete();
        } catch (error) {
            setError(`Import failed: ${(error as Error).message}`);
        } finally {
            setIsImporting(false);
        }
    };

    const actionKeysCount = parsedData ? Object.keys(parsedData.interjectableActions || {}).length : 0;
    const hasSingletonData = Boolean(
        parsedData && (
            actionKeysCount > 0 ||
            parsedData.actionFormatData ||
            parsedData.formatPreferences ||
            parsedData.sessionData ||
            parsedData.multiplayerJoinData ||
            parsedData.modelUsageData
        )
    );

    const supersetSelectedCounts = useMemo<Record<ImportSupersetId, number>>(() => {
        const universe =
            selectedChatIds.length +
            selectedProfileIds.length +
            selectedWorldIds.length +
            selectedAccountIds.length +
            selectedMultiplayerDataIds.length;

        const assets =
            selectedCharacterIds.length +
            selectedContextIds.length +
            selectedLocationIds.length +
            selectedAudioTrackIds.length +
            selectedTransportIds.length +
            selectedEventIds.length;

        const components =
            selectedPromptBlockIds.length +
            selectedTokenSamplerIds.length +
            selectedStopPatternIds.length +
            selectedSummarizerIds.length +
            selectedRetrievalConfigurationIds.length +
            selectedApplicationProgrammingInterfaceKeyContainerIds.length;

        const models =
            selectedLanguageModelIds.length +
            selectedTextToSpeechModelIds.length +
            selectedSpeechToTextModelIds.length +
            selectedImageGenerationModelIds.length +
            selectedVideoGenerationModelIds.length +
            selectedDecisionModelIds.length;

        const strategies =
            selectedLanguageModelStrategyIds.length +
            selectedTextToSpeechModelStrategyIds.length +
            selectedSpeechToTextModelStrategyIds.length +
            selectedImageGenerationModelStrategyIds.length +
            selectedVideoGenerationModelStrategyIds.length +
            selectedDecisionModelStrategyIds.length;

        const others =
            selectedMemoryIds.length +
            selectedEntityFolderIds.length +
            (includeActions ? 1 : 0) +
            (includeActionFormatData ? 1 : 0) +
            (includeFormatPreferences ? 1 : 0) +
            (includeSessionData ? 1 : 0) +
            (includeModelUsageData ? 1 : 0);

        return {
            all: universe + assets + components + models + strategies + others,
            universe,
            assets,
            components,
            models,
            strategies,
            others,
        };
    }, [
        selectedChatIds.length,
        selectedCharacterIds.length,
        selectedContextIds.length,
        selectedLocationIds.length,
        selectedAudioTrackIds.length,
        selectedTransportIds.length,
        selectedEventIds.length,
        selectedWorldIds.length,
        selectedLanguageModelIds.length,
        selectedTextToSpeechModelIds.length,
        selectedSpeechToTextModelIds.length,
        selectedImageGenerationModelIds.length,
        selectedVideoGenerationModelIds.length,
        selectedDecisionModelIds.length,
        selectedPromptBlockIds.length,
        selectedTokenSamplerIds.length,
        selectedStopPatternIds.length,
        selectedSummarizerIds.length,
        selectedRetrievalConfigurationIds.length,
        selectedApplicationProgrammingInterfaceKeyContainerIds.length,
        selectedProfileIds.length,
        selectedLanguageModelStrategyIds.length,
        selectedTextToSpeechModelStrategyIds.length,
        selectedSpeechToTextModelStrategyIds.length,
        selectedImageGenerationModelStrategyIds.length,
        selectedVideoGenerationModelStrategyIds.length,
        selectedDecisionModelStrategyIds.length,
        selectedAccountIds.length,
        selectedMultiplayerDataIds.length,
        selectedEntityFolderIds.length,
        selectedMemoryIds.length,
        includeActions,
        includeActionFormatData,
        includeFormatPreferences,
        includeSessionData,
        includeModelUsageData,
    ]);

    const totalSelected = supersetSelectedCounts.all;
    const canGoBack = !isImporting && (!!importResult || !!parsedData);

    const showUniverse = activeSuperset === 'all' || activeSuperset === 'universe';
    const showAssets = activeSuperset === 'all' || activeSuperset === 'assets';
    const showComponents = activeSuperset === 'all' || activeSuperset === 'components';
    const showModels = activeSuperset === 'all' || activeSuperset === 'models';
    const showStrategies = activeSuperset === 'all' || activeSuperset === 'strategies';
    const showOthers = activeSuperset === 'all' || activeSuperset === 'others';

    return (
        <div className="modal-overlay" onClick={handleClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <FileDropArea
                    acceptedTypes={['lorepack', 'json', 'zip']}
                    disabled={isImporting || !!parsedData || !!importResult}
                    onDropFiles={handleDropFiles}
                    overlayTitle="Drop LoreReactor File"
                    overlaySubtitle="Drop a .lorepack or .json export file to inspect and import"
                >
                    <div className="modal-header">
                        <h2>Import Data</h2>
                        <div className="editor-modal-actions">
                            {canGoBack && (
                                <button type="button" className="editor-button editor-button-cancel" onClick={handleBack}>
                                    Back
                                </button>
                            )}
                            <button type="button" className="editor-button editor-button-cancel" onClick={handleClose} disabled={isImporting}>
                                {importResult ? 'Close' : 'Cancel'}
                            </button>
                        </div>
                    </div>

                    <div className="modal-body editor-modal-body">
                        {error && <div className="editor-error-message editor-error-centered" style={{ whiteSpace: 'pre-line' }}>{error}</div>}

                        {!parsedData && !importResult && (
                            <>
                                {/* Standardized Source Tab Bar */}
                                <div
                                    className="entity-tab-bar"
                                    style={{
                                        marginBottom: '16px',
                                        borderBottom: '1px solid var(--border)',
                                        background: 'var(--social-bg)',
                                    }}
                                >
                                    {[
                                        { id: 'file' as ImportSource, label: 'From File (.lorepack / .json)', icon: '📁' },
                                        { id: 'paste' as ImportSource, label: 'Paste JSON', icon: '📋' },
                                        { id: 'schema' as ImportSource, label: 'JSON Schema', icon: '📐' },
                                    ].map(tab => (
                                        <button
                                            key={tab.id}
                                            type="button"
                                            onClick={() => {
                                                setActiveSource(tab.id);
                                                setError(null);
                                            }}
                                            className={`entity-tab-button ${activeSource === tab.id ? 'entity-tab-button-active' : ''}`}
                                            style={{
                                                flex: '1 1 calc(33.33% - 4px)',
                                                minWidth: 'max-content',
                                                gap: '5px',
                                                fontSize: '0.73rem',
                                                padding: '8px 12px',
                                                whiteSpace: 'nowrap',
                                            }}
                                        >
                                            <span style={{ flexShrink: 0 }}>{tab.icon}</span>
                                            <span style={{ flexShrink: 0 }}>{tab.label}</span>
                                        </button>
                                    ))}
                                </div>

                                {activeSource === 'file' && (
                                    <div className="entity-upload-state">
                                        <div className="entity-upload-icon">📥</div>
                                        <div className="entity-upload-title">Import from .lorepack or .json File</div>
                                        <div className="entity-upload-hint">
                                            Load a previously exported LoreReactor <code>.lorepack</code> (with media assets) or <code>.json</code> file.<br />
                                            You can drag & drop the file directly or choose it below.<br />
                                            Existing entities with matching IDs will be overwritten.
                                        </div>
                                        <button
                                            type="button"
                                            className="editor-button editor-button-save entity-upload-button"
                                            onClick={() => fileInputRef.current?.click()}
                                        >
                                            Choose File
                                        </button>
                                        <input
                                            ref={fileInputRef}
                                            type="file"
                                            accept=".lorepack,.json,.zip,application/json,application/zip"
                                            hidden
                                            onChange={handleFileSelected}
                                        />
                                    </div>
                                )}

                                {activeSource === 'paste' && (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                        <div style={{ fontSize: '0.75rem', opacity: 0.7 }}>
                                            Paste a LoreReactor export JSON directly. Useful for quick transfers between instances or importing AI-generated text data that matches the export format.
                                        </div>
                                        <textarea
                                            value={pasteText}
                                            onChange={e => setPasteText(e.target.value)}
                                            placeholder={`{"version": ${dataPortabilityVersion}, "exportedAt": "...", "characters": [...], ...}`}
                                            className="editor-textarea"
                                            rows={12}
                                            style={{ fontFamily: 'monospace', fontSize: '0.7rem', resize: 'vertical' }}
                                        />
                                        <button
                                            type="button"
                                            className="editor-button editor-button-save"
                                            onClick={handlePasteImport}
                                            disabled={!pasteText}
                                        >
                                            Parse & Preview
                                        </button>
                                    </div>
                                )}

                                {activeSource === 'schema' && (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                        <div style={{ fontSize: '0.75rem', opacity: 0.7 }}>
                                            Generate a JSON schema wrapped in the LoreReactor export envelope. Copy and paste into an AI prompt to get correctly structured output that can be imported directly via the "Paste JSON" tab.
                                        </div>
                                        <div className="editor-section" style={{ margin: 0 }}>
                                            <span className="editor-section-title">Include Entity Types</span>
                                            <div className="entity-type-buttons">
                                                {SCHEMA_ENTITY_OPTIONS.map(opt => (
                                                    <button
                                                        key={opt.type}
                                                        type="button"
                                                        onClick={() => toggleSchemaEntity(opt.type)}
                                                        className={`editor-button ${schemaEntities.includes(opt.type) ? 'editor-button-save' : 'editor-button-cancel'} entity-type-button`}
                                                    >
                                                        {opt.icon} {opt.label}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                                            <button
                                                type="button"
                                                className="editor-button editor-button-save"
                                                onClick={handleCopySchema}
                                                disabled={schemaEntities.length === 0}
                                                style={{ flex: 1 }}
                                            >
                                                {schemaCopied ? '✅ Copied!' : '📋 Copy Schema to Clipboard'}
                                            </button>
                                        </div>

                                        {schemaEntities.length === 0 && (
                                            <div style={{ fontSize: '0.65rem', opacity: 0.5, fontStyle: 'italic' }}>
                                                Select at least one entity type to generate a schema.
                                            </div>
                                        )}

                                        {schemaError && (
                                            <div className="editor-error-message">Could not build the schema: {schemaError}</div>
                                        )}

                                        {wrappedSchemaText && (
                                            <pre
                                                style={{
                                                    background: 'var(--social-bg)',
                                                    border: '1px solid var(--border)',
                                                    borderRadius: '6px',
                                                    padding: '10px',
                                                    fontSize: '0.6rem',
                                                    fontFamily: 'monospace',
                                                    whiteSpace: 'pre-wrap',
                                                    wordBreak: 'break-word',
                                                    maxHeight: '400px',
                                                    overflowY: 'auto',
                                                    color: 'var(--text-h)',
                                                    margin: 0,
                                                }}
                                            >
                                                {wrappedSchemaText}
                                            </pre>
                                        )}
                                    </div>
                                )}
                            </>
                        )}

                        {parsedData && !importResult && !isImporting && (
                            <>
                                {/* Superset Filter Bar (Matches ContextBar + Others) */}
                                <div
                                    className="entity-tab-bar"
                                    style={{
                                        marginBottom: '12px',
                                        borderBottom: '1px solid var(--border)',
                                        background: 'var(--social-bg)',
                                    }}
                                >
                                    {IMPORT_SUPERSETS.map(superset => {
                                        const count = supersetSelectedCounts[superset.id] || 0;
                                        const isActive = activeSuperset === superset.id;
                                        return (
                                            <button
                                                key={superset.id}
                                                type="button"
                                                onClick={() => setActiveSuperset(superset.id)}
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
                                                {count > 0 && (
                                                    <span style={{ opacity: 0.8, fontSize: '0.65rem', marginLeft: '2px', flexShrink: 0 }}>
                                                        ({count})
                                                    </span>
                                                )}
                                            </button>
                                        );
                                    })}
                                </div>

                                <div className="editor-section">
                                    <span className="editor-section-title">Select Items to Import</span>
                                    <div className="entity-ref-hint">
                                        {lorePackAssets
                                            ? `Loaded .lorepack archive (${lorePackAssets.files.size} binary media assets found).`
                                            : activeSource === 'file'
                                                ? `Loaded pure JSON export (${new Date(parsedData.exportedAt).toLocaleString()}).`
                                                : 'Pasted JSON loaded.'}{' '}
                                        Click items to deselect. Only selected items will be imported.
                                    </div>

                                    {/* UNIVERSE */}
                                    {showUniverse && (
                                        <>
                                            {parsedData.chats.length > 0 && (
                                                <EntitySelectList label="Chat Sessions" items={parsedData.chats} selectedIds={selectedChatIds}
                                                    onToggle={id => toggle(selectedChatIds, setSelectedChatIds, id)} searchQuery={chatSearch} onSearchChange={setChatSearch} />
                                            )}
                                            {parsedData.profiles.length > 0 && (
                                                <EntitySelectList label="Profiles" items={parsedData.profiles} selectedIds={selectedProfileIds}
                                                    onToggle={id => toggle(selectedProfileIds, setSelectedProfileIds, id)} searchQuery={profileSearch} onSearchChange={setProfileSearch} />
                                            )}
                                            {(parsedData.worlds?.length ?? 0) > 0 && (
                                                <EntitySelectList label="Worlds" items={parsedData.worlds || []} selectedIds={selectedWorldIds}
                                                    onToggle={id => toggle(selectedWorldIds, setSelectedWorldIds, id)} searchQuery={worldSearch} onSearchChange={setWorldSearch} />
                                            )}
                                            {(parsedData.accounts?.length ?? 0) > 0 && (
                                                <EntitySelectList label="Accounts" items={parsedData.accounts || []} selectedIds={selectedAccountIds}
                                                    onToggle={id => toggle(selectedAccountIds, setSelectedAccountIds, id)} searchQuery={accountSearch} onSearchChange={setAccountSearch} />
                                            )}
                                            {(parsedData.multiplayerData?.length ?? 0) > 0 && (
                                                <EntitySelectList label="Multiplayer Data" items={parsedData.multiplayerData || []} selectedIds={selectedMultiplayerDataIds}
                                                    onToggle={id => toggle(selectedMultiplayerDataIds, setSelectedMultiplayerDataIds, id)} searchQuery={multiplayerDataSearch} onSearchChange={setMultiplayerDataSearch} />
                                            )}
                                        </>
                                    )}

                                    {/* ASSETS */}
                                    {showAssets && (
                                        <>
                                            {parsedData.characters.length > 0 && (
                                                <EntitySelectList label="Characters" items={parsedData.characters} selectedIds={selectedCharacterIds}
                                                    onToggle={id => toggle(selectedCharacterIds, setSelectedCharacterIds, id)} searchQuery={characterSearch} onSearchChange={setCharacterSearch} />
                                            )}
                                            {parsedData.contexts.length > 0 && (
                                                <EntitySelectList label="Contexts" items={parsedData.contexts} selectedIds={selectedContextIds}
                                                    onToggle={id => toggle(selectedContextIds, setSelectedContextIds, id)} searchQuery={contextSearch} onSearchChange={setContextSearch} />
                                            )}
                                            {parsedData.locations.length > 0 && (
                                                <EntitySelectList label="Locations" items={parsedData.locations} selectedIds={selectedLocationIds}
                                                    onToggle={id => toggle(selectedLocationIds, setSelectedLocationIds, id)} searchQuery={locationSearch} onSearchChange={setLocationSearch} />
                                            )}
                                            {parsedData.audioTracks.length > 0 && (
                                                <EntitySelectList label="Audio Tracks" items={parsedData.audioTracks} selectedIds={selectedAudioTrackIds}
                                                    onToggle={id => toggle(selectedAudioTrackIds, setSelectedAudioTrackIds, id)} searchQuery={audioTrackSearch} onSearchChange={setAudioTrackSearch} />
                                            )}
                                            {(parsedData.transports?.length ?? 0) > 0 && (
                                                <EntitySelectList label="Transports" items={parsedData.transports || []} selectedIds={selectedTransportIds}
                                                    onToggle={id => toggle(selectedTransportIds, setSelectedTransportIds, id)} searchQuery={transportSearch} onSearchChange={setTransportSearch} />
                                            )}
                                            {(parsedData.events?.length ?? 0) > 0 && (
                                                <EntitySelectList label="Events" items={parsedData.events || []} selectedIds={selectedEventIds}
                                                    onToggle={id => toggle(selectedEventIds, setSelectedEventIds, id)} searchQuery={eventSearch} onSearchChange={setEventSearch} />
                                            )}
                                        </>
                                    )}

                                    {/* COMPONENTS */}
                                    {showComponents && (
                                        <>
                                            {parsedData.promptBlocks.length > 0 && (
                                                <EntitySelectList label="Prompt Blocks" items={parsedData.promptBlocks} selectedIds={selectedPromptBlockIds}
                                                    onToggle={id => toggle(selectedPromptBlockIds, setSelectedPromptBlockIds, id)} searchQuery={promptBlockSearch} onSearchChange={setPromptBlockSearch} />
                                            )}
                                            {parsedData.tokenSamplers.length > 0 && (
                                                <EntitySelectList label="Token Samplers" items={parsedData.tokenSamplers} selectedIds={selectedTokenSamplerIds}
                                                    onToggle={id => toggle(selectedTokenSamplerIds, setSelectedTokenSamplerIds, id)} searchQuery={tokenSamplerSearch} onSearchChange={setSamplerSearch} />
                                            )}
                                            {parsedData.stopPatterns.length > 0 && (
                                                <EntitySelectList label="Stop Patterns" items={parsedData.stopPatterns} selectedIds={selectedStopPatternIds}
                                                    onToggle={id => toggle(selectedStopPatternIds, setSelectedStopPatternIds, id)} searchQuery={stopPatternSearch} onSearchChange={setStopPatternSearch} />
                                            )}
                                            {(parsedData.summarizers?.length ?? 0) > 0 && (
                                                <EntitySelectList label="Summarizers" items={parsedData.summarizers || []} selectedIds={selectedSummarizerIds}
                                                    onToggle={id => toggle(selectedSummarizerIds, setSelectedSummarizerIds, id)} searchQuery={summarizerSearch} onSearchChange={setSummarizerSearch} />
                                            )}
                                            {(parsedData.retrievalConfigurations?.length ?? 0) > 0 && (
                                                <EntitySelectList label="Retrieval Configurations" items={parsedData.retrievalConfigurations || []} selectedIds={selectedRetrievalConfigurationIds}
                                                    onToggle={id => toggle(selectedRetrievalConfigurationIds, setSelectedRetrievalConfigurationIds, id)} searchQuery={retrievalConfigurationSearch} onSearchChange={setRetrievalConfigurationSearch} />
                                            )}
                                            {(parsedData.applicationProgrammingInterfaceKeyContainers?.length ?? 0) > 0 && (
                                                <EntitySelectList label="API Key Containers" items={parsedData.applicationProgrammingInterfaceKeyContainers || []} selectedIds={selectedApplicationProgrammingInterfaceKeyContainerIds}
                                                    onToggle={id => toggle(selectedApplicationProgrammingInterfaceKeyContainerIds, setSelectedApplicationProgrammingInterfaceKeyContainerIds, id)} searchQuery={applicationProgrammingInterfaceKeyContainerSearch} onSearchChange={setApplicationProgrammingInterfaceKeyContainerSearch} />
                                            )}
                                        </>
                                    )}

                                    {/* MODELS */}
                                    {showModels && (
                                        <>
                                            {parsedData.languageModels.length > 0 && (
                                                <EntitySelectList label="Language Models" items={parsedData.languageModels} selectedIds={selectedLanguageModelIds}
                                                    onToggle={id => toggle(selectedLanguageModelIds, setSelectedLanguageModelIds, id)} searchQuery={languageModelSearch} onSearchChange={setLanguageModelSearch} />
                                            )}
                                            {(parsedData.textToSpeechModels?.length ?? 0) > 0 && (
                                                <EntitySelectList label="Text-To-Speech Models" items={parsedData.textToSpeechModels || []} selectedIds={selectedTextToSpeechModelIds}
                                                    onToggle={id => toggle(selectedTextToSpeechModelIds, setSelectedTextToSpeechModelIds, id)} searchQuery={textToSpeechModelSearch} onSearchChange={setTextToSpeechModelSearch} />
                                            )}
                                            {(parsedData.speechToTextModels?.length ?? 0) > 0 && (
                                                <EntitySelectList label="Speech-To-Text Models" items={parsedData.speechToTextModels || []} selectedIds={selectedSpeechToTextModelIds}
                                                    onToggle={id => toggle(selectedSpeechToTextModelIds, setSelectedSpeechToTextModelIds, id)} searchQuery={speechToTextModelSearch} onSearchChange={setSpeechToTextModelSearch} />
                                            )}
                                            {(parsedData.imageGenerationModels?.length ?? 0) > 0 && (
                                                <EntitySelectList label="Image Generation Models" items={parsedData.imageGenerationModels || []} selectedIds={selectedImageGenerationModelIds}
                                                    onToggle={id => toggle(selectedImageGenerationModelIds, setSelectedImageGenerationModelIds, id)} searchQuery={imageGenerationModelSearch} onSearchChange={setImageGenerationModelSearch} />
                                            )}
                                            {(parsedData.videoGenerationModels?.length ?? 0) > 0 && (
                                                <EntitySelectList label="Video Generation Models" items={parsedData.videoGenerationModels || []} selectedIds={selectedVideoGenerationModelIds}
                                                    onToggle={id => toggle(selectedVideoGenerationModelIds, setSelectedVideoGenerationModelIds, id)} searchQuery={videoGenerationModelSearch} onSearchChange={setVideoGenerationModelSearch} />
                                            )}
                                            {(parsedData.decisionModels?.length ?? 0) > 0 && (
                                                <EntitySelectList label="Decision Models" items={parsedData.decisionModels || []} selectedIds={selectedDecisionModelIds}
                                                    onToggle={id => toggle(selectedDecisionModelIds, setSelectedDecisionModelIds, id)} searchQuery={decisionModelSearch} onSearchChange={setDecisionModelSearch} />
                                            )}
                                        </>
                                    )}

                                    {/* STRATEGIES */}
                                    {showStrategies && (
                                        <>
                                            {(parsedData.languageModelStrategies?.length ?? 0) > 0 && (
                                                <EntitySelectList label="Language Model Strategies" items={parsedData.languageModelStrategies || []} selectedIds={selectedLanguageModelStrategyIds}
                                                    onToggle={id => toggle(selectedLanguageModelStrategyIds, setSelectedLanguageModelStrategyIds, id)} searchQuery={languageModelStrategySearch} onSearchChange={setLanguageModelStrategySearch} />
                                            )}
                                            {(parsedData.textToSpeechModelStrategies?.length ?? 0) > 0 && (
                                                <EntitySelectList label="Text-To-Speech Model Strategies" items={parsedData.textToSpeechModelStrategies || []} selectedIds={selectedTextToSpeechModelStrategyIds}
                                                    onToggle={id => toggle(selectedTextToSpeechModelStrategyIds, setSelectedTextToSpeechModelStrategyIds, id)} searchQuery={textToSpeechModelStrategySearch} onSearchChange={setTextToSpeechModelStrategySearch} />
                                            )}
                                            {(parsedData.speechToTextModelStrategies?.length ?? 0) > 0 && (
                                                <EntitySelectList label="Speech-To-Text Model Strategies" items={parsedData.speechToTextModelStrategies || []} selectedIds={selectedSpeechToTextModelStrategyIds}
                                                    onToggle={id => toggle(selectedSpeechToTextModelStrategyIds, setSelectedSpeechToTextModelStrategyIds, id)} searchQuery={speechToTextModelStrategySearch} onSearchChange={setSpeechToTextModelStrategySearch} />
                                            )}
                                            {(parsedData.imageGenerationModelStrategies?.length ?? 0) > 0 && (
                                                <EntitySelectList label="Image Generation Model Strategies" items={parsedData.imageGenerationModelStrategies || []} selectedIds={selectedImageGenerationModelStrategyIds}
                                                    onToggle={id => toggle(selectedImageGenerationModelStrategyIds, setSelectedImageGenerationModelStrategyIds, id)} searchQuery={imageGenerationModelStrategySearch} onSearchChange={setImageGenerationModelStrategySearch} />
                                            )}
                                            {(parsedData.videoGenerationModelStrategies?.length ?? 0) > 0 && (
                                                <EntitySelectList label="Video Generation Model Strategies" items={parsedData.videoGenerationModelStrategies || []} selectedIds={selectedVideoGenerationModelStrategyIds}
                                                    onToggle={id => toggle(selectedVideoGenerationModelStrategyIds, setSelectedVideoGenerationModelStrategyIds, id)} searchQuery={videoGenerationModelStrategySearch} onSearchChange={setVideoGenerationModelStrategySearch} />
                                            )}
                                            {(parsedData.decisionModelStrategies?.length ?? 0) > 0 && (
                                                <EntitySelectList label="Decision Model Strategies" items={parsedData.decisionModelStrategies || []} selectedIds={selectedDecisionModelStrategyIds}
                                                    onToggle={id => toggle(selectedDecisionModelStrategyIds, setSelectedDecisionModelStrategyIds, id)} searchQuery={decisionModelStrategySearch} onSearchChange={setDecisionModelStrategySearch} />
                                            )}
                                        </>
                                    )}

                                    {/* OTHERS */}
                                    {showOthers && (
                                        <>
                                            {(parsedData.memories?.length ?? 0) > 0 && (
                                                <EntitySelectList label="Memories" items={parsedData.memories || []} selectedIds={selectedMemoryIds}
                                                    onToggle={id => toggle(selectedMemoryIds, setSelectedMemoryIds, id)} searchQuery={memorySearch} onSearchChange={setMemorySearch} />
                                            )}
                                            {(parsedData.entityFolders?.length ?? 0) > 0 && (
                                                <EntitySelectList label="Entity Folders" items={parsedData.entityFolders || []} selectedIds={selectedEntityFolderIds}
                                                    onToggle={id => toggle(selectedEntityFolderIds, setSelectedEntityFolderIds, id)} searchQuery={entityFolderSearch} onSearchChange={setEntityFolderSearch} />
                                            )}

                                            {hasSingletonData && (
                                                <div style={{ marginTop: '16px', paddingTop: '12px', borderTop: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                                    <span className="editor-section-title" style={{ fontSize: '0.8rem' }}>Singleton Data</span>
                                                    {actionKeysCount > 0 && (
                                                        <label className="editor-checkbox-label" style={{ margin: 0 }}>
                                                            <input type="checkbox" checked={includeActions} onChange={e => setIncludeActions(e.target.checked)} className="editor-checkbox-input" />
                                                            <span>Interjectable Actions ({actionKeysCount})</span>
                                                        </label>
                                                    )}
                                                    {parsedData.actionFormatData && (
                                                        <label className="editor-checkbox-label" style={{ margin: 0 }}>
                                                            <input type="checkbox" checked={includeActionFormatData} onChange={e => setIncludeActionFormatData(e.target.checked)} className="editor-checkbox-input" />
                                                            <span>Action Format Data</span>
                                                        </label>
                                                    )}
                                                    {parsedData.formatPreferences && (
                                                        <label className="editor-checkbox-label" style={{ margin: 0 }}>
                                                            <input type="checkbox" checked={includeFormatPreferences} onChange={e => setIncludeFormatPreferences(e.target.checked)} className="editor-checkbox-input" />
                                                            <span>Format Preferences</span>
                                                        </label>
                                                    )}
                                                    {(parsedData.sessionData || parsedData.multiplayerJoinData) && (
                                                        <label className="editor-checkbox-label" style={{ margin: 0 }}>
                                                            <input type="checkbox" checked={includeSessionData} onChange={e => setIncludeSessionData(e.target.checked)} className="editor-checkbox-input" />
                                                            <span>Session & Multiplayer Join Data</span>
                                                        </label>
                                                    )}
                                                    {parsedData.modelUsageData && (
                                                        <label className="editor-checkbox-label" style={{ margin: 0 }}>
                                                            <input type="checkbox" checked={includeModelUsageData} onChange={e => setIncludeModelUsageData(e.target.checked)} className="editor-checkbox-input" />
                                                            <span>Model Usage Data (Includes Factorization Machine state)</span>
                                                        </label>
                                                    )}
                                                </div>
                                            )}
                                        </>
                                    )}
                                </div>

                                <div className="entity-action-buttons">
                                    <button type="button" className="editor-button editor-button-cancel" onClick={handleBack}>
                                        ← Back to Source
                                    </button>
                                    <button type="button" className="editor-button editor-button-save" onClick={handleConfirmImport} disabled={totalSelected === 0}>
                                        Import {totalSelected > 0 ? `${totalSelected} Selected` : ''}
                                    </button>
                                </div>
                            </>
                        )}

                        {isImporting && (
                            <div className="entity-loading-state">
                                <div className="entity-loading-icon">⏳</div>
                                <div className="entity-loading-text">Importing selected data...</div>
                            </div>
                        )}

                        {importResult && !isImporting && (
                            <>
                                <div className="editor-section">
                                    <span className="editor-section-title">
                                        {importResult.success ? '✅ Import Successful' : '⚠️ Import Completed with Errors'}
                                    </span>
                                    <div className="entity-preview-grid">
                                        <div><strong>Chats:</strong> {importResult.counts.chats}</div>
                                        <div><strong>Characters:</strong> {importResult.counts.characters}</div>
                                        <div><strong>Contexts:</strong> {importResult.counts.contexts}</div>
                                        <div><strong>Locations:</strong> {importResult.counts.locations}</div>
                                        <div><strong>Audio Tracks:</strong> {importResult.counts.audioTracks}</div>
                                        <div><strong>Transports:</strong> {importResult.counts.transports ?? 0}</div>
                                        <div><strong>Events:</strong> {importResult.counts.events ?? 0}</div>
                                        <div><strong>Worlds:</strong> {importResult.counts.worlds}</div>
                                        <div><strong>Language Models:</strong> {importResult.counts.languageModels}</div>
                                        <div><strong>Text-To-Speech Models:</strong> {importResult.counts.textToSpeechModels ?? 0}</div>
                                        <div><strong>Speech-To-Text Models:</strong> {importResult.counts.speechToTextModels ?? 0}</div>
                                        <div><strong>Image Models:</strong> {importResult.counts.imageGenerationModels ?? 0}</div>
                                        <div><strong>Video Models:</strong> {importResult.counts.videoGenerationModels ?? 0}</div>
                                        <div><strong>Decision Models:</strong> {importResult.counts.decisionModels ?? 0}</div>
                                        <div><strong>Prompt Blocks:</strong> {importResult.counts.promptBlocks}</div>
                                        <div><strong>Samplers:</strong> {importResult.counts.tokenSamplers}</div>
                                        <div><strong>Stop Patterns:</strong> {importResult.counts.stopPatterns}</div>
                                        <div><strong>Summarizers:</strong> {importResult.counts.summarizers ?? 0}</div>
                                        <div><strong>Retrieval Configurations:</strong> {importResult.counts.retrievalConfigurations ?? 0}</div>
                                        <div><strong>API Key Containers:</strong> {importResult.counts.applicationProgrammingInterfaceKeyContainers ?? 0}</div>
                                        <div><strong>Profiles:</strong> {importResult.counts.profiles}</div>
                                        <div><strong>Language Model Strategies:</strong> {importResult.counts.languageModelStrategies ?? 0}</div>
                                        <div><strong>Text-To-Speech Model Strategies:</strong> {importResult.counts.textToSpeechModelStrategies ?? 0}</div>
                                        <div><strong>Speech-To-Text Model Strategies:</strong> {importResult.counts.speechToTextModelStrategies ?? 0}</div>
                                        <div><strong>Image Model Strategies:</strong> {importResult.counts.imageGenerationModelStrategies ?? 0}</div>
                                        <div><strong>Video Model Strategies:</strong> {importResult.counts.videoGenerationModelStrategies ?? 0}</div>
                                        <div><strong>Decision Model Strategies:</strong> {importResult.counts.decisionModelStrategies ?? 0}</div>
                                        <div><strong>Accounts:</strong> {importResult.counts.accounts ?? 0}</div>
                                        <div><strong>Multiplayer Data:</strong> {importResult.counts.multiplayerData ?? 0}</div>
                                        <div><strong>Entity Folders:</strong> {importResult.counts.entityFolders ?? 0}</div>
                                        <div><strong>Memories:</strong> {importResult.counts.memories ?? 0}</div>
                                        <div><strong>Actions:</strong> {importResult.counts.interjectableActions}</div>
                                        <div><strong>Format Preferences:</strong> {importResult.counts.formatPreferences}</div>
                                        <div><strong>Media Assets:</strong> {importResult.counts.assets ?? 0}</div>
                                    </div>
                                </div>

                                {importResult.errors.length > 0 && (
                                    <div className="editor-section">
                                        <span className="editor-section-title">Errors ({importResult.errors.length})</span>
                                        <div className="entity-error-list">
                                            {importResult.errors.map((err, i) => (
                                                <div key={i} className="entity-error-item">• {err}</div>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                <div className="entity-import-done-hint">Refresh the page or reopen managers to see imported data.</div>

                                <div className="entity-action-buttons" style={{ marginTop: '12px' }}>
                                    <button type="button" className="editor-button editor-button-cancel" onClick={handleBack}>
                                        ← Back to Selection
                                    </button>
                                    <button type="button" className="editor-button editor-button-save" onClick={handleClose}>
                                        Close
                                    </button>
                                </div>
                            </>
                        )}
                    </div>
                </FileDropArea>
            </div>
        </div>
    );
}