// src/frontend_src/components/DataExporterModal.tsx

import type React from 'react';
import { useState, useMemo } from 'react';
import type { LoreReactorExport, ExportSelection } from '../services/DataPortabilityEngine';
import { exportSelectedData, exportLorePack, serializeExportJson } from '../services/DataPortabilityEngine';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { EntitySelectList } from './EntitySelectList';
import { entitySupersetIcons } from '../dictionaries/icons';
import type { RawInteractionData } from '../types';
import '../main.css';

type ExportSupersetId = 'all' | 'universe' | 'assets' | 'components' | 'models' | 'strategies' | 'others';

const EXPORT_SUPERSETS: { id: ExportSupersetId; label: string; icon: string }[] = [
    { id: 'all', label: 'All', icon: '🔍' },
    { id: 'universe', label: 'Universe', icon: entitySupersetIcons.universe },
    { id: 'assets', label: 'Assets', icon: entitySupersetIcons.asset },
    { id: 'components', label: 'Components', icon: entitySupersetIcons.component },
    { id: 'models', label: 'Models', icon: entitySupersetIcons.model },
    { id: 'strategies', label: 'Strategies', icon: entitySupersetIcons.strategy },
    { id: 'others', label: 'Others', icon: '🗂️' },
];

export function DataExporterModal() {
    const {
        modals,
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
        allMemories,
        allRawInteractionDataShells,
    } = useEntitiesStore();

    const onClose = modals.exportData.onClose;

    const [activeSuperset, setActiveSuperset] = useState<ExportSupersetId>('all');
    const [isExporting, setIsExporting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [summary, setSummary] = useState<LoreReactorExport | null>(null);
    const [exportedFormat, setExportedFormat] = useState<'lorepack' | 'json'>('lorepack');
    const [exportedAssetCount, setExportedAssetCount] = useState<number>(0);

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
    const [includeActions, setIncludeActions] = useState(true);
    const [includeActionFormatData, setIncludeActionFormatData] = useState(true);
    const [includeFormatPreferences, setIncludeFormatPreferences] = useState(true);
    const [includeSessionData, setIncludeSessionData] = useState(true);
    const [includeModelUsageData, setIncludeModelUsageData] = useState(true);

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
    const [tokenSamplerSearch, setTokenSamplerSearch] = useState('');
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
        if (isExporting) return;
        onClose();
    };

    // Go back from summary view to selection view while preserving selections
    const handleBack = () => {
        if (isExporting) return;
        if (summary) {
            setSummary(null);
            setError(null);
        }
    };

    const toggle = (_ids: string[], setIds: React.Dispatch<React.SetStateAction<string[]>>, id: string) => {
        setIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
    };

    const supersetSelectedCounts = useMemo<Record<ExportSupersetId, number>>(() => {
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

    const buildSelectionPayload = (): ExportSelection => ({
        chatIds: selectedChatIds,
        characterIds: selectedCharacterIds,
        contextIds: selectedContextIds,
        locationIds: selectedLocationIds,
        audioTrackIds: selectedAudioTrackIds,
        transportIds: selectedTransportIds,
        eventIds: selectedEventIds,
        worldIds: selectedWorldIds,
        languageModelIds: selectedLanguageModelIds,
        textToSpeechModelIds: selectedTextToSpeechModelIds,
        speechToTextModelIds: selectedSpeechToTextModelIds,
        imageGenerationModelIds: selectedImageGenerationModelIds,
        videoGenerationModelIds: selectedVideoGenerationModelIds,
        decisionModelIds: selectedDecisionModelIds,
        promptBlockIds: selectedPromptBlockIds,
        tokenSamplerIds: selectedTokenSamplerIds,
        stopPatternIds: selectedStopPatternIds,
        summarizerIds: selectedSummarizerIds,
        retrievalConfigurationIds: selectedRetrievalConfigurationIds,
        applicationProgrammingInterfaceKeyContainerIds: selectedApplicationProgrammingInterfaceKeyContainerIds,
        profileIds: selectedProfileIds,
        languageModelStrategyIds: selectedLanguageModelStrategyIds,
        textToSpeechModelStrategyIds: selectedTextToSpeechModelStrategyIds,
        speechToTextModelStrategyIds: selectedSpeechToTextModelStrategyIds,
        imageGenerationModelStrategyIds: selectedImageGenerationModelStrategyIds,
        videoGenerationModelStrategyIds: selectedVideoGenerationModelStrategyIds,
        decisionModelStrategyIds: selectedDecisionModelStrategyIds,
        accountIds: selectedAccountIds,
        multiplayerDataIds: selectedMultiplayerDataIds,
        entityFolderIds: selectedEntityFolderIds,
        memoryIds: selectedMemoryIds,
        includeActions,
        includeActionFormatData,
        includeFormatPreferences,
        includeSessionData,
        includeModelUsageData,
    });

    const triggerBlobDownload = (blob: Blob, filename: string) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    };

    const handleExport = async (format: 'lorepack' | 'json') => {
        if (totalSelected === 0) {
            setError('Select at least one item to export.');
            return;
        }
        setIsExporting(true);
        setError(null);
        setSummary(null);
        setExportedFormat(format);

        try {
            const selection = buildSelectionPayload();
            const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

            if (format === 'lorepack') {
                const { blob, summary: packSummary, assetCount } = await exportLorePack(selection);
                setSummary(packSummary);
                setExportedAssetCount(assetCount);
                triggerBlobDownload(blob, `LoreReactor_Export_${timestamp}.lorepack`);
            } else {
                const data = await exportSelectedData(selection);
                setSummary(data);
                setExportedAssetCount(0);
                const json = serializeExportJson(data);
                const blob = new Blob([json], { type: 'application/json' });
                triggerBlobDownload(blob, `LoreReactor_Export_${timestamp}.json`);
            }
        } catch (error) {
            setError(`Export failed: ${(error as Error).message}`);
        } finally {
            setIsExporting(false);
        }
    };

    const validChatShells = allRawInteractionDataShells.filter(
        (s): s is RawInteractionData & { id: string } => !!s.id
    );

    const showUniverse = activeSuperset === 'all' || activeSuperset === 'universe';
    const showAssets = activeSuperset === 'all' || activeSuperset === 'assets';
    const showComponents = activeSuperset === 'all' || activeSuperset === 'components';
    const showModels = activeSuperset === 'all' || activeSuperset === 'models';
    const showStrategies = activeSuperset === 'all' || activeSuperset === 'strategies';
    const showOthers = activeSuperset === 'all' || activeSuperset === 'others';

    return (
        <div className="modal-overlay" onClick={handleClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>Export Data</h2>
                    <div className="editor-modal-actions">
                        {summary && !isExporting && (
                            <button type="button" className="editor-button editor-button-cancel" onClick={handleBack}>
                                Back
                            </button>
                        )}
                        <button type="button" className="editor-button editor-button-cancel" onClick={handleClose} disabled={isExporting}>
                            {summary ? 'Close' : 'Cancel'}
                        </button>
                    </div>
                </div>

                <div className="modal-body editor-modal-body">
                    {error && <div className="editor-error-message editor-error-centered">{error}</div>}

                    {!summary && !isExporting && (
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
                                {EXPORT_SUPERSETS.map(superset => {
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
                                <span className="editor-section-title">Select Items to Export</span>
                                <div className="entity-ref-hint">Click items to select/deselect. Only selected items will be included in the export.</div>

                                {/* UNIVERSE */}
                                {showUniverse && (
                                    <>
                                        <EntitySelectList label="Chat Sessions" items={validChatShells} selectedIds={selectedChatIds}
                                            onToggle={(id) => toggle(selectedChatIds, setSelectedChatIds, id)} searchQuery={chatSearch} onSearchChange={setChatSearch} />
                                        <EntitySelectList label="Profiles" items={allProfiles} selectedIds={selectedProfileIds}
                                            onToggle={(id) => toggle(selectedProfileIds, setSelectedProfileIds, id)} searchQuery={profileSearch} onSearchChange={setProfileSearch} />
                                        <EntitySelectList label="Worlds" items={allWorlds} selectedIds={selectedWorldIds}
                                            onToggle={(id) => toggle(selectedWorldIds, setSelectedWorldIds, id)} searchQuery={worldSearch} onSearchChange={setWorldSearch} />
                                        <EntitySelectList label="Accounts" items={allAccounts} selectedIds={selectedAccountIds}
                                            onToggle={(id) => toggle(selectedAccountIds, setSelectedAccountIds, id)} searchQuery={accountSearch} onSearchChange={setAccountSearch} />
                                        <EntitySelectList label="Multiplayer Data" items={allMultiplayerData} selectedIds={selectedMultiplayerDataIds}
                                            onToggle={(id) => toggle(selectedMultiplayerDataIds, setSelectedMultiplayerDataIds, id)} searchQuery={multiplayerDataSearch} onSearchChange={setMultiplayerDataSearch} />
                                    </>
                                )}

                                {/* ASSETS */}
                                {showAssets && (
                                    <>
                                        <EntitySelectList label="Characters" items={allCharacters} selectedIds={selectedCharacterIds}
                                            onToggle={(id) => toggle(selectedCharacterIds, setSelectedCharacterIds, id)} searchQuery={characterSearch} onSearchChange={setCharacterSearch} />
                                        <EntitySelectList label="Contexts" items={allContexts} selectedIds={selectedContextIds}
                                            onToggle={(id) => toggle(selectedContextIds, setSelectedContextIds, id)} searchQuery={contextSearch} onSearchChange={setContextSearch} />
                                        <EntitySelectList label="Locations" items={allLocations} selectedIds={selectedLocationIds}
                                            onToggle={(id) => toggle(selectedLocationIds, setSelectedLocationIds, id)} searchQuery={locationSearch} onSearchChange={setLocationSearch} />
                                        <EntitySelectList label="Audio Tracks" items={allAudioTracks} selectedIds={selectedAudioTrackIds}
                                            onToggle={(id) => toggle(selectedAudioTrackIds, setSelectedAudioTrackIds, id)} searchQuery={audioTrackSearch} onSearchChange={setAudioTrackSearch} />
                                        <EntitySelectList label="Transports" items={allTransports ?? []} selectedIds={selectedTransportIds}
                                            onToggle={(id) => toggle(selectedTransportIds, setSelectedTransportIds, id)} searchQuery={transportSearch} onSearchChange={setTransportSearch} />
                                        <EntitySelectList label="Events" items={allEvents ?? []} selectedIds={selectedEventIds}
                                            onToggle={(id) => toggle(selectedEventIds, setSelectedEventIds, id)} searchQuery={eventSearch} onSearchChange={setEventSearch} />
                                    </>
                                )}

                                {/* COMPONENTS */}
                                {showComponents && (
                                    <>
                                        <EntitySelectList label="Prompt Blocks" items={allPromptBlocks} selectedIds={selectedPromptBlockIds}
                                            onToggle={(id) => toggle(selectedPromptBlockIds, setSelectedPromptBlockIds, id)} searchQuery={promptBlockSearch} onSearchChange={setPromptBlockSearch} />
                                        <EntitySelectList label="Token Samplers" items={allTokenSamplers} selectedIds={selectedTokenSamplerIds}
                                            onToggle={(id) => toggle(selectedTokenSamplerIds, setSelectedTokenSamplerIds, id)} searchQuery={tokenSamplerSearch} onSearchChange={setTokenSamplerSearch} />
                                        <EntitySelectList label="Stop Patterns" items={allStopPatterns} selectedIds={selectedStopPatternIds}
                                            onToggle={(id) => toggle(selectedStopPatternIds, setSelectedStopPatternIds, id)} searchQuery={stopPatternSearch} onSearchChange={setStopPatternSearch} />
                                        <EntitySelectList label="Summarizers" items={allSummarizers ?? []} selectedIds={selectedSummarizerIds}
                                            onToggle={(id) => toggle(selectedSummarizerIds, setSelectedSummarizerIds, id)} searchQuery={summarizerSearch} onSearchChange={setSummarizerSearch} />
                                        <EntitySelectList label="Retrieval Configurations" items={allRetrievalConfigurations} selectedIds={selectedRetrievalConfigurationIds}
                                            onToggle={(id) => toggle(selectedRetrievalConfigurationIds, setSelectedRetrievalConfigurationIds, id)} searchQuery={retrievalConfigurationSearch} onSearchChange={setRetrievalConfigurationSearch} />
                                        <EntitySelectList label="API Key Containers" items={allApplicationProgrammingInterfaceKeyContainers ?? []} selectedIds={selectedApplicationProgrammingInterfaceKeyContainerIds}
                                            onToggle={(id) => toggle(selectedApplicationProgrammingInterfaceKeyContainerIds, setSelectedApplicationProgrammingInterfaceKeyContainerIds, id)} searchQuery={applicationProgrammingInterfaceKeyContainerSearch} onSearchChange={setApplicationProgrammingInterfaceKeyContainerSearch} />
                                    </>
                                )}

                                {/* MODELS */}
                                {showModels && (
                                    <>
                                        <EntitySelectList label="Language Models" items={allLanguageModels} selectedIds={selectedLanguageModelIds}
                                            onToggle={(id) => toggle(selectedLanguageModelIds, setSelectedLanguageModelIds, id)} searchQuery={languageModelSearch} onSearchChange={setLanguageModelSearch} />
                                        <EntitySelectList label="Text-To-Speech Models" items={allTextToSpeechModels ?? []} selectedIds={selectedTextToSpeechModelIds}
                                            onToggle={(id) => toggle(selectedTextToSpeechModelIds, setSelectedTextToSpeechModelIds, id)} searchQuery={textToSpeechModelSearch} onSearchChange={setTextToSpeechModelSearch} />
                                        <EntitySelectList label="Speech-To-Text Models" items={allSpeechToTextModels ?? []} selectedIds={selectedSpeechToTextModelIds}
                                            onToggle={(id) => toggle(selectedSpeechToTextModelIds, setSelectedSpeechToTextModelIds, id)} searchQuery={speechToTextModelSearch} onSearchChange={setSpeechToTextModelSearch} />
                                        <EntitySelectList label="Image Generation Models" items={allImageGenerationModels} selectedIds={selectedImageGenerationModelIds}
                                            onToggle={(id) => toggle(selectedImageGenerationModelIds, setSelectedImageGenerationModelIds, id)} searchQuery={imageGenerationModelSearch} onSearchChange={setImageGenerationModelSearch} />
                                        <EntitySelectList label="Video Generation Models" items={allVideoGenerationModels ?? []} selectedIds={selectedVideoGenerationModelIds}
                                            onToggle={(id) => toggle(selectedVideoGenerationModelIds, setSelectedVideoGenerationModelIds, id)} searchQuery={videoGenerationModelSearch} onSearchChange={setVideoGenerationModelSearch} />
                                        <EntitySelectList label="Decision Models" items={allDecisionModels ?? []} selectedIds={selectedDecisionModelIds}
                                            onToggle={(id) => toggle(selectedDecisionModelIds, setSelectedDecisionModelIds, id)} searchQuery={decisionModelSearch} onSearchChange={setDecisionModelSearch} />
                                    </>
                                )}

                                {/* STRATEGIES */}
                                {showStrategies && (
                                    <>
                                        <EntitySelectList label="Language Model Strategies" items={allLanguageModelStrategies} selectedIds={selectedLanguageModelStrategyIds}
                                            onToggle={(id) => toggle(selectedLanguageModelStrategyIds, setSelectedLanguageModelStrategyIds, id)} searchQuery={languageModelStrategySearch} onSearchChange={setLanguageModelStrategySearch} />
                                        <EntitySelectList label="Text-To-Speech Model Strategies" items={allTextToSpeechModelStrategies ?? []} selectedIds={selectedTextToSpeechModelStrategyIds}
                                            onToggle={(id) => toggle(selectedTextToSpeechModelStrategyIds, setSelectedTextToSpeechModelStrategyIds, id)} searchQuery={textToSpeechModelStrategySearch} onSearchChange={setTextToSpeechModelStrategySearch} />
                                        <EntitySelectList label="Speech-To-Text Model Strategies" items={allSpeechToTextModelStrategies ?? []} selectedIds={selectedSpeechToTextModelStrategyIds}
                                            onToggle={(id) => toggle(selectedSpeechToTextModelStrategyIds, setSelectedSpeechToTextModelStrategyIds, id)} searchQuery={speechToTextModelStrategySearch} onSearchChange={setSpeechToTextModelStrategySearch} />
                                        <EntitySelectList label="Image Generation Model Strategies" items={allImageGenerationModelStrategies ?? []} selectedIds={selectedImageGenerationModelStrategyIds}
                                            onToggle={(id) => toggle(selectedImageGenerationModelStrategyIds, setSelectedImageGenerationModelStrategyIds, id)} searchQuery={imageGenerationModelStrategySearch} onSearchChange={setImageGenerationModelStrategySearch} />
                                        <EntitySelectList label="Video Generation Model Strategies" items={allVideoGenerationModelStrategies ?? []} selectedIds={selectedVideoGenerationModelStrategyIds}
                                            onToggle={(id) => toggle(selectedVideoGenerationModelStrategyIds, setSelectedVideoGenerationModelStrategyIds, id)} searchQuery={videoGenerationModelStrategySearch} onSearchChange={setVideoGenerationModelStrategySearch} />
                                        <EntitySelectList label="Decision Model Strategies" items={allDecisionModelStrategies ?? []} selectedIds={selectedDecisionModelStrategyIds}
                                            onToggle={(id) => toggle(selectedDecisionModelStrategyIds, setSelectedDecisionModelStrategyIds, id)} searchQuery={decisionModelStrategySearch} onSearchChange={setDecisionModelStrategySearch} />
                                    </>
                                )}

                                {/* OTHERS */}
                                {showOthers && (
                                    <>
                                        <EntitySelectList label="Memories" items={allMemories} selectedIds={selectedMemoryIds}
                                            onToggle={(id) => toggle(selectedMemoryIds, setSelectedMemoryIds, id)} searchQuery={memorySearch} onSearchChange={setMemorySearch} />
                                        <EntitySelectList label="Entity Folders" items={allEntityFolders} selectedIds={selectedEntityFolderIds}
                                            onToggle={(id) => toggle(selectedEntityFolderIds, setSelectedEntityFolderIds, id)} searchQuery={entityFolderSearch} onSearchChange={setEntityFolderSearch} />

                                        <div style={{ marginTop: '16px', paddingTop: '12px', borderTop: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                            <span className="editor-section-title" style={{ fontSize: '0.8rem' }}>Singleton Data</span>
                                            <label className="editor-checkbox-label" style={{ margin: 0 }}>
                                                <input type="checkbox" checked={includeActions} onChange={e => setIncludeActions(e.target.checked)} className="editor-checkbox-input" />
                                                <span>Interjectable Actions (List of available actions)</span>
                                            </label>
                                            <label className="editor-checkbox-label" style={{ margin: 0 }}>
                                                <input type="checkbox" checked={includeActionFormatData} onChange={e => setIncludeActionFormatData(e.target.checked)} className="editor-checkbox-input" />
                                                <span>Action Format Data (Bayesian learning matrix & UI state)</span>
                                            </label>
                                            <label className="editor-checkbox-label" style={{ margin: 0 }}>
                                                <input type="checkbox" checked={includeFormatPreferences} onChange={e => setIncludeFormatPreferences(e.target.checked)} className="editor-checkbox-input" />
                                                <span>Format Preferences (Text formatting rules)</span>
                                            </label>
                                            <label className="editor-checkbox-label" style={{ margin: 0 }}>
                                                <input type="checkbox" checked={includeSessionData} onChange={e => setIncludeSessionData(e.target.checked)} className="editor-checkbox-input" />
                                                <span>Session & Multiplayer Join Data</span>
                                            </label>
                                            <label className="editor-checkbox-label" style={{ margin: 0 }}>
                                                <input type="checkbox" checked={includeModelUsageData} onChange={e => setIncludeModelUsageData(e.target.checked)} className="editor-checkbox-input" />
                                                <span>Model Usage Data (Includes Factorization Machine state)</span>
                                            </label>
                                        </div>
                                    </>
                                )}
                            </div>

                            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                <button
                                    type="button"
                                    className="editor-button editor-button-save entity-generate-button"
                                    style={{ flex: 1 }}
                                    onClick={() => handleExport('lorepack')}
                                    disabled={totalSelected === 0}
                                >
                                    📦 Export .lorepack (With Assets) {totalSelected > 0 ? `(${totalSelected})` : ''}
                                </button>
                                <button
                                    type="button"
                                    className="editor-button editor-button-cancel entity-generate-button"
                                    style={{ flex: 1 }}
                                    onClick={() => handleExport('json')}
                                    disabled={totalSelected === 0}
                                >
                                    📄 Export .json (Pure JSON) {totalSelected > 0 ? `(${totalSelected})` : ''}
                                </button>
                            </div>
                        </>
                    )}

                    {isExporting && (
                        <div className="entity-loading-state">
                            <div className="entity-loading-icon">⏳</div>
                            <div className="entity-loading-text">
                                {exportedFormat === 'lorepack'
                                    ? 'Collecting entities, media assets, and packaging .lorepack...'
                                    : 'Collecting and packaging selected JSON data...'}
                            </div>
                        </div>
                    )}

                    {summary && !isExporting && (
                        <>
                            <div className="editor-section">
                                <span className="editor-section-title">
                                    Export Complete ({exportedFormat === 'lorepack' ? '.lorepack' : '.json'})
                                </span>
                                <div className="entity-preview-grid">
                                    <div><strong>Chats:</strong> {summary.chats.length}</div>
                                    <div><strong>Characters:</strong> {summary.characters.length}</div>
                                    <div><strong>Contexts:</strong> {summary.contexts.length}</div>
                                    <div><strong>Locations:</strong> {summary.locations.length}</div>
                                    <div><strong>Audio Tracks:</strong> {summary.audioTracks.length}</div>
                                    <div><strong>Transports:</strong> {summary.transports?.length ?? 0}</div>
                                    <div><strong>Events:</strong> {summary.events?.length ?? 0}</div>
                                    <div><strong>Worlds:</strong> {summary.worlds.length}</div>
                                    <div><strong>Language Models:</strong> {summary.languageModels.length}</div>
                                    <div><strong>Text-To-Speech Models:</strong> {summary.textToSpeechModels?.length ?? 0}</div>
                                    <div><strong>Speech-To-Text Models:</strong> {summary.speechToTextModels?.length ?? 0}</div>
                                    <div><strong>Image Models:</strong> {summary.imageGenerationModels?.length ?? 0}</div>
                                    <div><strong>Video Models:</strong> {summary.videoGenerationModels?.length ?? 0}</div>
                                    <div><strong>Decision Models:</strong> {summary.decisionModels?.length ?? 0}</div>
                                    <div><strong>Prompt Blocks:</strong> {summary.promptBlocks.length}</div>
                                    <div><strong>Samplers:</strong> {summary.tokenSamplers.length}</div>
                                    <div><strong>Stop Patterns:</strong> {summary.stopPatterns.length}</div>
                                    <div><strong>Summarizers:</strong> {summary.summarizers?.length ?? 0}</div>
                                    <div><strong>Retrieval Configurations:</strong> {summary.retrievalConfigurations?.length ?? 0}</div>
                                    <div><strong>API Key Containers:</strong> {summary.applicationProgrammingInterfaceKeyContainers?.length ?? 0}</div>
                                    <div><strong>Profiles:</strong> {summary.profiles.length}</div>
                                    <div><strong>Language Model Strategies:</strong> {summary.languageModelStrategies?.length ?? 0}</div>
                                    <div><strong>Text-To-Speech Model Strategies:</strong> {summary.textToSpeechModelStrategies?.length ?? 0}</div>
                                    <div><strong>Speech-To-Text Model Strategies:</strong> {summary.speechToTextModelStrategies?.length ?? 0}</div>
                                    <div><strong>Image Model Strategies:</strong> {summary.imageGenerationModelStrategies?.length ?? 0}</div>
                                    <div><strong>Video Model Strategies:</strong> {summary.videoGenerationModelStrategies?.length ?? 0}</div>
                                    <div><strong>Decision Model Strategies:</strong> {summary.decisionModelStrategies?.length ?? 0}</div>
                                    <div><strong>Accounts:</strong> {summary.accounts?.length ?? 0}</div>
                                    <div><strong>Multiplayer Data:</strong> {summary.multiplayerData?.length ?? 0}</div>
                                    <div><strong>Entity Folders:</strong> {summary.entityFolders?.length ?? 0}</div>
                                    <div><strong>Memories:</strong> {summary.memories?.length ?? 0}</div>
                                    <div><strong>Actions:</strong> {Object.keys(summary.interjectableActions || {}).length}</div>
                                    <div><strong>Action Format Data:</strong> {summary.actionFormatData ? 'Included' : 'Excluded'}</div>
                                    <div><strong>Format Preferences:</strong> {summary.formatPreferences ? 'Included' : 'Excluded'}</div>
                                    <div><strong>Session Data:</strong> {summary.sessionData ? 'Included' : 'Excluded'}</div>
                                    <div><strong>Model Usage Data:</strong> {summary.modelUsageData ? 'Included' : 'Excluded'}</div>
                                    {exportedFormat === 'lorepack' && (
                                        <div><strong>Media Assets:</strong> {exportedAssetCount}</div>
                                    )}
                                    <div><strong>Exported At:</strong> {new Date(summary.exportedAt).toLocaleString()}</div>
                                </div>
                            </div>
                            <div className="entity-export-done-hint">File has been downloaded. You can go back to adjust selections or close this dialog.</div>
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
            </div>
        </div>
    );
}