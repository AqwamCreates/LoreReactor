// src/frontend_src/components/DataExportModal.tsx

import { useState } from 'react';
import type { 
    Character, Context, Location, AudioTrack, World, 
    LanguageModel, TextToSpeechModel, SpeechToTextModel, ImageGenerationModel, VideoGenerationModel, DecisionModel, 
    TokenSampler, PromptBlock, StopPattern, RetrievalConfiguration, 
    LanguageModelStrategy, TextToSpeechModelStrategy, SpeechToTextModelStrategy, ImageGenerationModelStrategy, VideoGenerationModelStrategy, DecisionModelStrategy,
    Profile, Memory, Account, MultiplayerData, RawInteractionData, EntityFolder 
} from '../types';
import { exportSelectedData, type LoreReactorExport } from '../services/DataPortabilityEngine';
import { EntitySelectList } from './EntitySelectList';
import '../main.css';

interface DataExportModalProps {
    onClose: () => void;
    allCharacters: Character[];
    allContexts: Context[];
    allLocations: Location[];
    allAudioTracks: AudioTrack[];
    allWorlds: World[];
    allLanguageModels: LanguageModel[];
    allTextToSpeechModels?: TextToSpeechModel[];
    allSpeechToTextModels?: SpeechToTextModel[];
    allImageGenerationModels: ImageGenerationModel[];
    allVideoGenerationModels: VideoGenerationModel[];
    allDecisionModels: DecisionModel[];
    allTokenSamplers: TokenSampler[];
    allPromptBlocks: PromptBlock[];
    allStopPatterns: StopPattern[];
    allRetrievalConfigurations: RetrievalConfiguration[];
    allLanguageModelStrategies: LanguageModelStrategy[];
    allTextToSpeechModelStrategies?: TextToSpeechModelStrategy[];
    allSpeechToTextModelStrategies?: SpeechToTextModelStrategy[];
    allImageGenerationModelStrategies?: ImageGenerationModelStrategy[];
    allVideoGenerationModelStrategies?: VideoGenerationModelStrategy[];
    allDecisionModelStrategies?: DecisionModelStrategy[];
    allProfiles: Profile[];
    allMemories: Memory[];
    allAccounts: Account[];
    allMultiplayerData: MultiplayerData[];
    allEntityFolders: EntityFolder[];
    allRawInteractionDataShells: RawInteractionData[];
}

export function DataExportModal({
    onClose,
    allCharacters,
    allContexts,
    allLocations,
    allAudioTracks,
    allWorlds,
    allLanguageModels,
    allTextToSpeechModels = [],
    allSpeechToTextModels = [],
    allImageGenerationModels,
    allVideoGenerationModels,
    allDecisionModels, 
    allTokenSamplers,
    allPromptBlocks,
    allStopPatterns,
    allRetrievalConfigurations, 
    allLanguageModelStrategies,
    allTextToSpeechModelStrategies = [],
    allSpeechToTextModelStrategies = [],
    allImageGenerationModelStrategies = [],
    allVideoGenerationModelStrategies = [],
    allDecisionModelStrategies = [],
    allProfiles,
    allMemories,
    allAccounts,
    allMultiplayerData,
    allEntityFolders,
    allRawInteractionDataShells,
}: DataExportModalProps) {
    const [isExporting, setIsExporting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [summary, setSummary] = useState<LoreReactorExport | null>(null);

    const [selectedChatIds, setSelectedChatIds] = useState<string[]>([]);
    const [selectedCharacterIds, setSelectedCharacterIds] = useState<string[]>([]);
    const [selectedContextIds, setSelectedContextIds] = useState<string[]>([]);
    const [selectedLocationIds, setSelectedLocationIds] = useState<string[]>([]);
    const [selectedAudioTrackIds, setSelectedAudioTrackIds] = useState<string[]>([]);
    const [selectedWorldIds, setSelectedWorldIds] = useState<string[]>([]);
    const [selectedLanguageModelIds, setSelectedLanguageModelIds] = useState<string[]>([]);
    const [selectedTextToSpeechModelIds, setSelectedTextToSpeechModelIds] = useState<string[]>([]);
    const [selectedSpeechToTextModelIds, setSelectedSpeechToTextModelIds] = useState<string[]>([]);
    const [selectedImageGenerationModelIds, setSelectedImageGenerationModelIds] = useState<string[]>([]);
    const [selectedVideoGenerationModelIds, setSelectedVideoGenerationModelIds] = useState<string[]>([]);
    const [selectedDecisionModelIds, setSelectedDecisionModelIds] = useState<string[]>([]);
    const [selectedTokenSamplerIds, setSelectedTokenSamplerIds] = useState<string[]>([]);
    const [selectedPromptBlockIds, setSelectedPromptBlockIds] = useState<string[]>([]);
    const [selectedStopPatternIds, setSelectedStopPatternIds] = useState<string[]>([]);
    const [selectedRetrievalConfigurationIds, setSelectedRetrievalConfigurationIds] = useState<string[]>([]);
    const [selectedLanguageModelStrategyIds, setSelectedLanguageModelStrategyIds] = useState<string[]>([]);
    const [selectedTextToSpeechModelStrategyIds, setSelectedTextToSpeechModelStrategyIds] = useState<string[]>([]);
    const [selectedSpeechToTextModelStrategyIds, setSelectedSpeechToTextModelStrategyIds] = useState<string[]>([]);
    const [selectedImageGenerationModelStrategyIds, setSelectedImageGenerationModelStrategyIds] = useState<string[]>([]);
    const [selectedVideoGenerationModelStrategyIds, setSelectedVideoGenerationModelStrategyIds] = useState<string[]>([]);
    const [selectedDecisionModelStrategyIds, setSelectedDecisionModelStrategyIds] = useState<string[]>([]);
    const [selectedProfileIds, setSelectedProfileIds] = useState<string[]>([]);
    const [selectedMemoryIds, setSelectedMemoryIds] = useState<string[]>([]);
    const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
    const [selectedMultiplayerDataIds, setSelectedMultiplayerDataIds] = useState<string[]>([]);
    const [selectedEntityFolderIds, setSelectedEntityFolderIds] = useState<string[]>([]);
    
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
    const [worldSearch, setWorldSearch] = useState('');
    const [languageModelSearch, setLanguageModelSearch] = useState('');
    const [textToSpeechModelSearch, setTextToSpeechModelSearch] = useState('');
    const [speechToTextModelSearch, setSpeechToTextModelSearch] = useState('');
    const [imageGenerationModelSearch, setImageGenerationModelSearch] = useState('');
    const [videoGenerationModelSearch, setVideoGenerationModelSearch] = useState('');
    const [decisionModelSearch, setDecisionModelSearch] = useState('');
    const [tokenSamplerSearch, setTokenSamplerSearch] = useState('');
    const [promptBlockSearch, setPromptBlockSearch] = useState('');
    const [stopPatternSearch, setStopPatternSearch] = useState('');
    const [retrievalConfigurationSearch, setRetrievalConfigurationSearch] = useState('');
    const [languageModelStrategySearch, setLanguageModelStrategySearch] = useState('');
    const [textToSpeechModelStrategySearch, setTextToSpeechModelStrategySearch] = useState('');
    const [speechToTextModelStrategySearch, setSpeechToTextModelStrategySearch] = useState('');
    const [imageGenerationModelStrategySearch, setImageGenerationModelStrategySearch] = useState('');
    const [videoGenerationModelStrategySearch, setVideoGenerationModelStrategySearch] = useState('');
    const [decisionModelStrategySearch, setDecisionModelStrategySearch] = useState('');
    const [profileSearch, setProfileSearch] = useState('');
    const [memorySearch, setMemorySearch] = useState('');
    const [accountSearch, setAccountSearch] = useState('');
    const [multiplayerDataSearch, setMultiplayerDataSearch] = useState('');
    const [entityFolderSearch, setEntityFolderSearch] = useState('');

    const reset = () => {
        setSummary(null); setError(null); setIsExporting(false);
        setSelectedChatIds([]); setSelectedCharacterIds([]); setSelectedContextIds([]);
        setSelectedLocationIds([]); setSelectedAudioTrackIds([]); setSelectedWorldIds([]);
        setSelectedLanguageModelIds([]); setSelectedTextToSpeechModelIds([]); setSelectedSpeechToTextModelIds([]);
        setSelectedImageGenerationModelIds([]); setSelectedVideoGenerationModelIds([]); setSelectedDecisionModelIds([]); 
        setSelectedTokenSamplerIds([]); setSelectedPromptBlockIds([]); setSelectedStopPatternIds([]); setSelectedRetrievalConfigurationIds([]); 
        setSelectedLanguageModelStrategyIds([]); setSelectedTextToSpeechModelStrategyIds([]); setSelectedSpeechToTextModelStrategyIds([]);
        setSelectedImageGenerationModelStrategyIds([]); setSelectedVideoGenerationModelStrategyIds([]); setSelectedDecisionModelStrategyIds([]);
        setSelectedProfileIds([]); setSelectedMemoryIds([]); setSelectedAccountIds([]); setSelectedMultiplayerDataIds([]);
        setSelectedEntityFolderIds([]);
        setIncludeActions(true);
        setIncludeActionFormatData(true);
        setIncludeFormatPreferences(true);
        setIncludeSessionData(true);
        setIncludeModelUsageData(true);
        setChatSearch(''); setCharacterSearch(''); setContextSearch(''); setLocationSearch('');
        setAudioTrackSearch(''); setWorldSearch('');
        setLanguageModelSearch(''); setTextToSpeechModelSearch(''); setSpeechToTextModelSearch('');
        setImageGenerationModelSearch(''); setVideoGenerationModelSearch(''); setDecisionModelSearch('');
        setTokenSamplerSearch(''); setPromptBlockSearch(''); setStopPatternSearch(''); setRetrievalConfigurationSearch('');
        setLanguageModelStrategySearch(''); setTextToSpeechModelStrategySearch(''); setSpeechToTextModelStrategySearch('');
        setImageGenerationModelStrategySearch(''); setVideoGenerationModelStrategySearch(''); setDecisionModelStrategySearch('');
        setProfileSearch(''); setMemorySearch(''); setAccountSearch(''); setMultiplayerDataSearch(''); setEntityFolderSearch('');
    };

    const handleClose = () => { if (isExporting) return; reset(); onClose(); };

    const toggle = (_ids: string[], setIds: React.Dispatch<React.SetStateAction<string[]>>, id: string) => {
        setIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
    };

    const totalSelected = selectedChatIds.length + selectedCharacterIds.length + selectedContextIds.length +
        selectedLocationIds.length + selectedAudioTrackIds.length + selectedWorldIds.length +
        selectedLanguageModelIds.length + selectedTextToSpeechModelIds.length + selectedSpeechToTextModelIds.length +
        selectedImageGenerationModelIds.length + selectedVideoGenerationModelIds.length + selectedDecisionModelIds.length + 
        selectedTokenSamplerIds.length + selectedPromptBlockIds.length +
        selectedStopPatternIds.length + selectedRetrievalConfigurationIds.length + 
        selectedLanguageModelStrategyIds.length + selectedTextToSpeechModelStrategyIds.length + selectedSpeechToTextModelStrategyIds.length +
        selectedImageGenerationModelStrategyIds.length + selectedVideoGenerationModelStrategyIds.length + selectedDecisionModelStrategyIds.length +
        selectedProfileIds.length + selectedMemoryIds.length + selectedAccountIds.length + selectedMultiplayerDataIds.length +
        selectedEntityFolderIds.length +
        (includeActions ? 1 : 0) + (includeActionFormatData ? 1 : 0) + 
        (includeFormatPreferences ? 1 : 0) + (includeSessionData ? 1 : 0) + (includeModelUsageData ? 1 : 0);

    const handleExport = async () => {
        if (totalSelected === 0) { setError('Select at least one item to export.'); return; }
        setIsExporting(true); setError(null); setSummary(null);

        try {
            const data = await exportSelectedData({
                chatIds: selectedChatIds,
                characterIds: selectedCharacterIds, 
                contextIds: selectedContextIds, 
                locationIds: selectedLocationIds,
                audioTrackIds: selectedAudioTrackIds, 
                worldIds: selectedWorldIds, 
                languageModelIds: selectedLanguageModelIds,
                textToSpeechModelIds: selectedTextToSpeechModelIds,
                speechToTextModelIds: selectedSpeechToTextModelIds,
                imageGenerationModelIds: selectedImageGenerationModelIds,
                videoGenerationModelIds: selectedVideoGenerationModelIds,
                decisionModelIds: selectedDecisionModelIds,
                tokenSamplerIds: selectedTokenSamplerIds, 
                promptBlockIds: selectedPromptBlockIds,
                stopPatternIds: selectedStopPatternIds, 
                retrievalConfigurationIds: selectedRetrievalConfigurationIds, 
                languageModelStrategyIds: selectedLanguageModelStrategyIds,
                textToSpeechModelStrategyIds: selectedTextToSpeechModelStrategyIds,
                speechToTextModelStrategyIds: selectedSpeechToTextModelStrategyIds,
                imageGenerationModelStrategyIds: selectedImageGenerationModelStrategyIds,
                videoGenerationModelStrategyIds: selectedVideoGenerationModelStrategyIds,
                decisionModelStrategyIds: selectedDecisionModelStrategyIds,
                profileIds: selectedProfileIds, 
                memoryIds: selectedMemoryIds,
                accountIds: selectedAccountIds, 
                multiplayerDataIds: selectedMultiplayerDataIds,
                entityFolderIds: selectedEntityFolderIds,
                includeActions,
                includeActionFormatData,
                includeFormatPreferences,
                includeSessionData,
                includeModelUsageData,
            } as any);
            setSummary(data);

            const json = JSON.stringify(data, null, 2);
            const blob = new Blob([json], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
            a.href = url; a.download = `LoreReactor_Export_${timestamp}.json`;
            document.body.appendChild(a); a.click(); document.body.removeChild(a);
            URL.revokeObjectURL(url);
        } catch (error) {
            setError(`Export failed: ${(error as Error).message}`);
        } finally { setIsExporting(false); }
    };

    const validChatShells = allRawInteractionDataShells.filter((s): s is RawInteractionData & { id: string } => !!s.id);

    return (
        <div className="modal-overlay" onClick={handleClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>Export Data</h2>
                    <div className="editor-modal-actions">
                        <button type="button" className="editor-button editor-button-cancel" onClick={handleClose} disabled={isExporting}>
                            {summary ? 'Close' : 'Cancel'}
                        </button>
                    </div>
                </div>

                <div className="modal-body editor-modal-body">
                    {error && <div className="editor-error-message editor-error-centered">{error}</div>}

                    {!summary && !isExporting && (
                        <>
                            <div className="editor-section">
                                <span className="editor-section-title">Select Items to Export</span>
                                <div className="entity-ref-hint">Click items to select/deselect. Only selected items will be included in the export.</div>

                                <EntitySelectList label="Chat Sessions" items={validChatShells} selectedIds={selectedChatIds}
                                    onToggle={(id) => toggle(selectedChatIds, setSelectedChatIds, id)} searchQuery={chatSearch} onSearchChange={setChatSearch} />
                                <EntitySelectList label="Characters" items={allCharacters} selectedIds={selectedCharacterIds}
                                    onToggle={(id) => toggle(selectedCharacterIds, setSelectedCharacterIds, id)} searchQuery={characterSearch} onSearchChange={setCharacterSearch} />
                                <EntitySelectList label="Contexts" items={allContexts} selectedIds={selectedContextIds}
                                    onToggle={(id) => toggle(selectedContextIds, setSelectedContextIds, id)} searchQuery={contextSearch} onSearchChange={setContextSearch} />
                                <EntitySelectList label="Locations" items={allLocations} selectedIds={selectedLocationIds}
                                    onToggle={(id) => toggle(selectedLocationIds, setSelectedLocationIds, id)} searchQuery={locationSearch} onSearchChange={setLocationSearch} />
                                <EntitySelectList label="Audio Tracks" items={allAudioTracks} selectedIds={selectedAudioTrackIds}
                                    onToggle={(id) => toggle(selectedAudioTrackIds, setSelectedAudioTrackIds, id)} searchQuery={audioTrackSearch} onSearchChange={setAudioTrackSearch} />
                                <EntitySelectList label="Worlds" items={allWorlds} selectedIds={selectedWorldIds}
                                    onToggle={(id) => toggle(selectedWorldIds, setSelectedWorldIds, id)} searchQuery={worldSearch} onSearchChange={setWorldSearch} />
                                <EntitySelectList label="Language Models" items={allLanguageModels} selectedIds={selectedLanguageModelIds}
                                    onToggle={(id) => toggle(selectedLanguageModelIds, setSelectedLanguageModelIds, id)} searchQuery={languageModelSearch} onSearchChange={setLanguageModelSearch} />
                                <EntitySelectList label="Text-To-Speech Models" items={allTextToSpeechModels} selectedIds={selectedTextToSpeechModelIds}
                                    onToggle={(id) => toggle(selectedTextToSpeechModelIds, setSelectedTextToSpeechModelIds, id)} searchQuery={textToSpeechModelSearch} onSearchChange={setTextToSpeechModelSearch} />
                                <EntitySelectList label="Speech-To-Text Models" items={allSpeechToTextModels} selectedIds={selectedSpeechToTextModelIds}
                                    onToggle={(id) => toggle(selectedSpeechToTextModelIds, setSelectedSpeechToTextModelIds, id)} searchQuery={speechToTextModelSearch} onSearchChange={setSpeechToTextModelSearch} />
                                <EntitySelectList label="Image Models" items={allImageGenerationModels} selectedIds={selectedImageGenerationModelIds}
                                    onToggle={(id) => toggle(selectedImageGenerationModelIds, setSelectedImageGenerationModelIds, id)} searchQuery={imageGenerationModelSearch} onSearchChange={setImageGenerationModelSearch} />
                                <EntitySelectList label="Video Models" items={allVideoGenerationModels} selectedIds={selectedVideoGenerationModelIds}
                                    onToggle={(id) => toggle(selectedVideoGenerationModelIds, setSelectedVideoGenerationModelIds, id)} searchQuery={videoGenerationModelSearch} onSearchChange={setVideoGenerationModelSearch} />
                                <EntitySelectList label="Decision Models" items={allDecisionModels} selectedIds={selectedDecisionModelIds}
                                    onToggle={(id) => toggle(selectedDecisionModelIds, setSelectedDecisionModelIds, id)} searchQuery={decisionModelSearch} onSearchChange={setDecisionModelSearch} />
                                <EntitySelectList label="TokenSamplers" items={allTokenSamplers} selectedIds={selectedTokenSamplerIds}
                                    onToggle={(id) => toggle(selectedTokenSamplerIds, setSelectedTokenSamplerIds, id)} searchQuery={tokenSamplerSearch} onSearchChange={setTokenSamplerSearch} />
                                <EntitySelectList label="Prompt Blocks" items={allPromptBlocks} selectedIds={selectedPromptBlockIds}
                                    onToggle={(id) => toggle(selectedPromptBlockIds, setSelectedPromptBlockIds, id)} searchQuery={promptBlockSearch} onSearchChange={setPromptBlockSearch} />
                                <EntitySelectList label="Stop Patterns" items={allStopPatterns} selectedIds={selectedStopPatternIds}
                                    onToggle={(id) => toggle(selectedStopPatternIds, setSelectedStopPatternIds, id)} searchQuery={stopPatternSearch} onSearchChange={setStopPatternSearch} />
                                <EntitySelectList label="Retrieval Configurations" items={allRetrievalConfigurations} selectedIds={selectedRetrievalConfigurationIds}
                                    onToggle={(id) => toggle(selectedRetrievalConfigurationIds, setSelectedRetrievalConfigurationIds, id)} searchQuery={retrievalConfigurationSearch} onSearchChange={setRetrievalConfigurationSearch} />
                                <EntitySelectList label="Language Model Strategies" items={allLanguageModelStrategies} selectedIds={selectedLanguageModelStrategyIds}
                                    onToggle={(id) => toggle(selectedLanguageModelStrategyIds, setSelectedLanguageModelStrategyIds, id)} searchQuery={languageModelStrategySearch} onSearchChange={setLanguageModelStrategySearch} />
                                <EntitySelectList label="Text-To-Speech Model Strategies" items={allTextToSpeechModelStrategies} selectedIds={selectedTextToSpeechModelStrategyIds}
                                    onToggle={(id) => toggle(selectedTextToSpeechModelStrategyIds, setSelectedTextToSpeechModelStrategyIds, id)} searchQuery={textToSpeechModelStrategySearch} onSearchChange={setTextToSpeechModelStrategySearch} />
                                <EntitySelectList label="Speech-To-Text Model Strategies" items={allSpeechToTextModelStrategies} selectedIds={selectedSpeechToTextModelStrategyIds}
                                    onToggle={(id) => toggle(selectedSpeechToTextModelStrategyIds, setSelectedSpeechToTextModelStrategyIds, id)} searchQuery={speechToTextModelStrategySearch} onSearchChange={setSpeechToTextModelStrategySearch} />
                                <EntitySelectList label="Image Model Strategies" items={allImageGenerationModelStrategies} selectedIds={selectedImageGenerationModelStrategyIds}
                                    onToggle={(id) => toggle(selectedImageGenerationModelStrategyIds, setSelectedImageGenerationModelStrategyIds, id)} searchQuery={imageGenerationModelStrategySearch} onSearchChange={setImageGenerationModelStrategySearch} />
                                <EntitySelectList label="Video Model Strategies" items={allVideoGenerationModelStrategies} selectedIds={selectedVideoGenerationModelStrategyIds}
                                    onToggle={(id) => toggle(selectedVideoGenerationModelStrategyIds, setSelectedVideoGenerationModelStrategyIds, id)} searchQuery={videoGenerationModelStrategySearch} onSearchChange={setVideoGenerationModelStrategySearch} />
                                <EntitySelectList label="Decision Model Strategies" items={allDecisionModelStrategies} selectedIds={selectedDecisionModelStrategyIds}
                                    onToggle={(id) => toggle(selectedDecisionModelStrategyIds, setSelectedDecisionModelStrategyIds, id)} searchQuery={decisionModelStrategySearch} onSearchChange={setDecisionModelStrategySearch} />
                                <EntitySelectList label="Profiles" items={allProfiles} selectedIds={selectedProfileIds}
                                    onToggle={(id) => toggle(selectedProfileIds, setSelectedProfileIds, id)} searchQuery={profileSearch} onSearchChange={setProfileSearch} />
                                <EntitySelectList label="Memories" items={allMemories} selectedIds={selectedMemoryIds}
                                    onToggle={(id) => toggle(selectedMemoryIds, setSelectedMemoryIds, id)} searchQuery={memorySearch} onSearchChange={setMemorySearch} />
                                <EntitySelectList label="Accounts" items={allAccounts} selectedIds={selectedAccountIds}
                                    onToggle={(id) => toggle(selectedAccountIds, setSelectedAccountIds, id)} searchQuery={accountSearch} onSearchChange={setAccountSearch} />
                                <EntitySelectList label="Multiplayer Data" items={allMultiplayerData} selectedIds={selectedMultiplayerDataIds}
                                    onToggle={(id) => toggle(selectedMultiplayerDataIds, setSelectedMultiplayerDataIds, id)} searchQuery={multiplayerDataSearch} onSearchChange={setMultiplayerDataSearch} />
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
                            </div>

                            <button type="button" className="editor-button editor-button-save entity-generate-button"
                                onClick={handleExport} disabled={totalSelected === 0}>
                                ⬇️ Export {totalSelected > 0 ? `${totalSelected} Selected` : ''}
                            </button>
                            {error && <div className="editor-error-message editor-error-centered entity-error-below">{error}</div>}
                        </>
                    )}

                    {isExporting && (
                        <div className="entity-loading-state">
                            <div className="entity-loading-icon">⏳</div>
                            <div className="entity-loading-text">Collecting and packaging selected data...</div>
                        </div>
                    )}

                    {summary && !isExporting && (
                        <>
                            <div className="editor-section">
                                <span className="editor-section-title">Export Complete</span>
                                <div className="entity-preview-grid">
                                    <div><strong>Chats:</strong> {summary.chats.length}</div>
                                    <div><strong>Characters:</strong> {summary.characters.length}</div>
                                    <div><strong>Contexts:</strong> {summary.contexts.length}</div>
                                    <div><strong>Locations:</strong> {summary.locations.length}</div>
                                    <div><strong>Audio Tracks:</strong> {summary.audioTracks.length}</div>
                                    <div><strong>Worlds:</strong> {summary.worlds.length}</div>
                                    <div><strong>Language Models:</strong> {summary.languageModels.length}</div>
                                    <div><strong>Text-To-Speech Models:</strong> {(summary as any).textToSpeechModels?.length ?? 0}</div>
                                    <div><strong>Speech-To-Text Models:</strong> {(summary as any).speechToTextModels?.length ?? 0}</div>
                                    <div><strong>Image Models:</strong> {summary.imageGenerationModels?.length ?? 0}</div>
                                    <div><strong>Video Models:</strong> {(summary as any).videoGenerationModels?.length ?? 0}</div>
                                    <div><strong>Decision Models:</strong> {(summary as any).decisionModels?.length ?? 0}</div>
                                    <div><strong>Samplers:</strong> {summary.tokenSamplers.length}</div>
                                    <div><strong>Prompt Blocks:</strong> {summary.promptBlocks.length}</div>
                                    <div><strong>Stop Patterns:</strong> {summary.stopPatterns.length}</div>
                                    <div><strong>Retrieval Configurations:</strong> {summary.retrievalConfigurations?.length ?? 0}</div>
                                    <div><strong>Language Model Strategies:</strong> {(summary as any).languageModelStrategies?.length ?? 0}</div>
                                    <div><strong>Text-To-Speech Model Strategies:</strong> {(summary as any).textToSpeechModelStrategies?.length ?? 0}</div>
                                    <div><strong>Speech-To-Text Model Strategies:</strong> {(summary as any).speechToTextModelStrategies?.length ?? 0}</div>
                                    <div><strong>Image Model Strategies:</strong> {(summary as any).imageGenerationModelStrategies?.length ?? 0}</div>
                                    <div><strong>Video Model Strategies:</strong> {(summary as any).videoGenerationModelStrategies?.length ?? 0}</div>
                                    <div><strong>Decision Model Strategies:</strong> {(summary as any).decisionModelStrategies?.length ?? 0}</div>
                                    <div><strong>Profiles:</strong> {summary.profiles.length}</div>
                                    <div><strong>Memories:</strong> {summary.memories?.length ?? 0}</div>
                                    <div><strong>Accounts:</strong> {summary.accounts?.length ?? 0}</div>
                                    <div><strong>Multiplayer Data:</strong> {summary.multiplayerData?.length ?? 0}</div>
                                    <div><strong>Entity Folders:</strong> {summary.entityFolders?.length ?? 0}</div>
                                    <div><strong>Actions:</strong> {summary.interjectableActions.length}</div>
                                    <div><strong>Action Format Data:</strong> {summary.actionFormatData ? 'Included' : 'Excluded'}</div>
                                    <div><strong>Format Preferences:</strong> {summary.formatPreferences ? 'Included' : 'Excluded'}</div>
                                    <div><strong>Session Data:</strong> {summary.sessionData ? 'Included' : 'Excluded'}</div>
                                    <div><strong>Model Usage Data:</strong> {(summary.modelUsageData ? 'Included' : 'Excluded')}</div>
                                    <div><strong>Exported At:</strong> {new Date(summary.exportedAt).toLocaleString()}</div>
                                </div>
                            </div>
                            <div className="entity-export-done-hint">File has been downloaded. You can close this dialog.</div>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
