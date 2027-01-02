// src/frontend_src/components/VoiceGenerationModal.tsx

import { useState, useEffect, useRef, useMemo } from 'react';
import { v4 as uuidv4 } from 'uuid';
import type { Character, Voice, deviceType } from '../types';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { voiceGenerationEngine, type VoiceGenerationResult } from '../services/VoiceGenerationEngine';
import { sentimentAnalysisEngine } from '../services/SentimentAnalysisEngine';
import { uploadCharacterVoice, deleteCharacterVoice } from '../storages/serverStorage';
import { EntitySelect } from './EntitySelect';
import { SelectDropdown, type DropdownOption } from './SelectDropdown';
import { emotions } from '../dictionaries/characterPresets';
import '../main.css';

const DEVICE_OPTIONS: ReadonlyArray<DropdownOption<deviceType>> = [
    { value: 'auto', label: 'Auto (Best Available)' },
    { value: 'gpu', label: 'WebGPU' },
    { value: 'cpu', label: 'WASM (CPU)' },
];

const LANGUAGE_OPTIONS: ReadonlyArray<DropdownOption<string>> = [
    { value: 'en', label: 'English (en)' },
    { value: 'zh', label: 'Mandarin (zh)' },
    { value: 'ja', label: 'Japanese (ja)' },
    { value: 'ko', label: 'Korean (ko)' },
    { value: 'de', label: 'German (de)' },
    { value: 'fr', label: 'French (fr)' },
    { value: 'es', label: 'Spanish (es)' },
    { value: 'it', label: 'Italian (it)' },
    { value: 'ru', label: 'Russian (ru)' },
    { value: 'pt', label: 'Portuguese (pt)' },
];

export function VoiceGenerationModal() {
    const { modals, entityModals, allCharacters, addToast } = useRuntimeStore();
    const onClose = modals.voiceGeneration.onClose;

    const [voiceDescription, setVoiceDescription] = useState('A confident, warm female voice in her late 20s with clear articulation and a friendly tone.');
    const [text, setText] = useState('Greetings! I am ready to assist you on our journey ahead.');
    const [language, setLanguage] = useState('en');
    const [expression, setExpression] = useState<string>('');
    const [devicePreference, setDevicePreference] = useState<deviceType>('auto');
    const [selectedCharacterId, setSelectedCharacterId] = useState<string | null>(allCharacters[0]?.id || null);
    const [characterSearchQuery, setCharacterSearchQuery] = useState('');

    const [engineStatus, setEngineStatus] = useState(voiceGenerationEngine.getStatus());
    const [generatedResult, setGeneratedResult] = useState<VoiceGenerationResult | null>(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [isAssigning, setIsAssigning] = useState(false);
    const [isConfirmingReplaceAll, setIsConfirmingReplaceAll] = useState(false);

    const audioRef = useRef<HTMLAudioElement | null>(null);
    const previewRef = useRef<HTMLDivElement | null>(null);

    const selectedCharacter = allCharacters.find(c => c.id === selectedCharacterId) || null;
    const existingVoiceCount = selectedCharacter?.voices?.length ?? 0;

    const expressionOptions = useMemo<DropdownOption<string>[]>(() => {
        const sortedEmotions = [
            'neutral',
            ...emotions.filter(e => e !== 'neutral').sort(),
        ];
        return [
            { value: '', label: 'Auto-Detect' },
            ...sortedEmotions.map(expr => ({
                value: expr,
                label: expr.charAt(0).toUpperCase() + expr.slice(1),
            })),
        ];
    }, []);

    // Keep model active while open; unload on exit
    useEffect(() => {
        const unsubscribe = voiceGenerationEngine.onStatusChange(setEngineStatus);
        voiceGenerationEngine.setDevicePreference(devicePreference);
        void voiceGenerationEngine.initialize();

        return () => {
            unsubscribe();
            void voiceGenerationEngine.unload();
        };
    }, []);

    // Reset replacement confirmation if selected character or generated result changes
    useEffect(() => {
        setIsConfirmingReplaceAll(false);
    }, [selectedCharacterId, generatedResult]);

    // Smoothly scroll down to preview and assignment area without compressing the inputs
    useEffect(() => {
        if (generatedResult && previewRef.current) {
            setTimeout(() => {
                previewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }, 60);
        }
    }, [generatedResult]);

    const handleDeviceChange = (nextDevice: deviceType) => {
        setDevicePreference(nextDevice);
        voiceGenerationEngine.setDevicePreference(nextDevice);
    };

    const handleGenerate = async () => {
        if (!voiceDescription.trim()) {
            addToast('Please provide a voice description prompt.', 'error');
            return;
        }
        if (!text.trim()) {
            addToast('Please provide the text content to speak.', 'error');
            return;
        }

        try {
            if (isPlaying && audioRef.current) {
                audioRef.current.pause();
                setIsPlaying(false);
            }

            const result = await voiceGenerationEngine.generate({
                voiceDescription: voiceDescription.trim(),
                text: text.trim(),
                language,
                devicePreference,
            });

            setGeneratedResult(result);
            addToast('Voice synthesized successfully!', 'success');
        } catch (err) {
            console.error('[VoiceGenerationModal] Synthesis failed:', err);
            addToast(`Generation failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
        }
    };

    const handleTogglePlay = () => {
        if (!audioRef.current || !generatedResult) return;
        if (isPlaying) {
            audioRef.current.pause();
            setIsPlaying(false);
        } else {
            audioRef.current.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
        }
    };

    const executeAssignToCharacter = async (targetCharacter: Character, mode: 'append' | 'replaceAll') => {
        if (!generatedResult) return;

        setIsAssigning(true);
        setIsConfirmingReplaceAll(false);
        try {
            const rawVoiceId = uuidv4();
            const voiceFile = new File([generatedResult.audioBlob], `${rawVoiceId}.wav`, { type: 'audio/wav' });

            const uploadedFilename = await uploadCharacterVoice(targetCharacter.id, voiceFile, rawVoiceId);

            let resolvedExpression = expression.trim();
            if (!resolvedExpression && generatedResult.text?.trim()) {
                try {
                    if (!sentimentAnalysisEngine.isReady()) {
                        await sentimentAnalysisEngine.initialize();
                    }
                    if (sentimentAnalysisEngine.isReady()) {
                        const sentiment = await sentimentAnalysisEngine.analyze(generatedResult.text.trim());
                        if (sentiment?.topEmotion) {
                            resolvedExpression = sentiment.topEmotion;
                        }
                    }
                } catch (error) {
                    // Ignore optional sentiment fallback errors
                    console.debug('[VoiceGenerationModal] Sentiment analysis unavailable, keeping the default expression:', error);
                }
            }

            const newVoiceEntry: Voice = {
                id: uploadedFilename,
                text: generatedResult.text,
                language: generatedResult.language || language,
                ...(resolvedExpression ? { expression: resolvedExpression } : {}),
            };

            if (mode === 'replaceAll' && targetCharacter.voices?.length) {
                for (const oldVoice of targetCharacter.voices) {
                    deleteCharacterVoice(targetCharacter.id, oldVoice.id).catch((error) => console.warn(`[VoiceGenerationModal] Failed to delete replaced voice sample ${oldVoice.id}:`, error));
                }
            }

            const nextVoices: Voice[] =
                mode === 'replaceAll'
                    ? [newVoiceEntry]
                    : [...(targetCharacter.voices ?? []), newVoiceEntry];

            const updatedCharacter: Character = {
                ...targetCharacter,
                voices: nextVoices,
                lastUpdatedTimestamp: Date.now(),
            };

            await entityModals.onSave(updatedCharacter, 'character');
            addToast(
                mode === 'replaceAll'
                    ? `Replaced voices on "${targetCharacter.name}" with synthesized voice line!`
                    : `Added synthesized voice line to "${targetCharacter.name}" (${nextVoices.length} total)!`,
                'success'
            );
        } catch (err) {
            console.error('[VoiceGenerationModal] Assignment failed:', err);
            addToast(`Failed to assign voice: ${err instanceof Error ? err.message : String(err)}`, 'error');
        } finally {
            setIsAssigning(false);
        }
    };

    const handleAppendVoiceClick = () => {
        if (!generatedResult || !selectedCharacterId) {
            addToast('Please select a character to assign this voice to.', 'error');
            return;
        }
        if (!selectedCharacter) {
            addToast('Selected character not found.', 'error');
            return;
        }
        void executeAssignToCharacter(selectedCharacter, 'append');
    };

    const handleReplaceAllVoicesClick = () => {
        if (!generatedResult || !selectedCharacter) return;
        if (existingVoiceCount > 0 && !isConfirmingReplaceAll) {
            setIsConfirmingReplaceAll(true);
            return;
        }
        void executeAssignToCharacter(selectedCharacter, 'replaceAll');
    };

    const isBusy = engineStatus === 'loading' || engineStatus === 'generating' || isAssigning;

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div
                className="modal-content modal-content-manager"
                onClick={e => e.stopPropagation()}
                style={{
                    maxHeight: '85vh',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden',
                }}
            >
                <div className="modal-header" style={{ flexShrink: 0 }}>
                    <h2>Voice Generation</h2>
                    <div className="modal-header-actions">
                        <button type="button" className="close-button close-button-spaced" onClick={onClose}>×</button>
                    </div>
                </div>

                {/* Body container with zero-shrink children to eliminate UI squeezing */}
                <div
                    className="modal-body"
                    style={{
                        padding: '20px',
                        overflowY: 'auto',
                        overflowX: 'hidden',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '16px',
                        flex: '1 1 auto',
                        minHeight: 0,
                    }}
                >
                    <div className="editor-row" style={{ flexShrink: 0, marginBottom: 0 }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                            <label className="editor-label">Execution Device</label>
                            <SelectDropdown
                                value={devicePreference}
                                onChange={handleDeviceChange}
                                options={DEVICE_OPTIONS}
                                disabled={isBusy}
                            />
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                            <label className="editor-label">Language</label>
                            <SelectDropdown
                                value={language}
                                onChange={setLanguage}
                                options={LANGUAGE_OPTIONS}
                                disabled={isBusy}
                            />
                        </div>
                    </div>

                    <div style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <label className="editor-label">Expression</label>
                        <SelectDropdown
                            value={expression}
                            onChange={setExpression}
                            options={expressionOptions}
                            disabled={isBusy}
                        />
                    </div>

                    <div style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <label className="editor-label">Voice Description / Style Prompt</label>
                        <textarea
                            className="editor-textarea"
                            rows={3}
                            placeholder="Describe tone, gender, timbre, age, and emotional persona..."
                            value={voiceDescription}
                            onChange={e => setVoiceDescription(e.target.value)}
                            disabled={isBusy}
                            style={{ minHeight: '84px', maxHeight: '130px', resize: 'vertical', flexShrink: 0 }}
                        />
                    </div>

                    <div style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <label className="editor-label">Speech Transcript (Target Text)</label>
                        <textarea
                            className="editor-textarea"
                            rows={3}
                            placeholder="Enter the speech line to synthesize..."
                            value={text}
                            onChange={e => setText(e.target.value)}
                            disabled={isBusy}
                            style={{ minHeight: '84px', maxHeight: '130px', resize: 'vertical', flexShrink: 0 }}
                        />
                    </div>

                    <div style={{ flexShrink: 0 }}>
                        <button
                            type="button"
                            className="create-new-button"
                            onClick={handleGenerate}
                            disabled={isBusy}
                            style={{ width: '100%', padding: '12px', fontSize: '0.9rem', minHeight: '44px', flexShrink: 0 }}
                        >
                            {engineStatus === 'loading'
                                ? '⏳ Warming Engine...'
                                : engineStatus === 'generating'
                                ? '⚙️ Generating Voice...'
                                : '✨ Synthesize Voice'}
                        </button>
                    </div>

                    {/* Preview & Assignment Section using EntitySelect with zero flex shrinkage */}
                    {generatedResult && (
                        <div
                            ref={previewRef}
                            className="editor-section"
                            style={{
                                flexShrink: 0,
                                marginTop: '4px',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '14px',
                                background: 'rgba(0, 0, 0, 0.03)',
                                border: '1px solid var(--accent-border)',
                                borderRadius: '8px',
                                padding: '16px',
                            }}
                        >
                            <span className="editor-section-title" style={{ color: 'var(--accent)', fontWeight: 'bold' }}>
                                Audio Preview
                            </span>

                            <audio
                                ref={audioRef}
                                src={generatedResult.audioUrl}
                                onEnded={() => setIsPlaying(false)}
                                style={{ display: 'none' }}
                            />

                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
                                <button
                                    type="button"
                                    className="editor-button editor-button-save"
                                    onClick={handleTogglePlay}
                                    style={{ flexShrink: 0, minWidth: '84px', minHeight: '36px' }}
                                >
                                    {isPlaying ? '⏸ Pause' : '▶ Play'}
                                </button>
                                <span style={{ fontSize: '0.75rem', opacity: 0.85, fontFamily: 'var(--mono)' }}>
                                    {generatedResult.durationSeconds.toFixed(1)}s • {generatedResult.sampleRate} Hz WAV
                                </span>
                            </div>

                            <div style={{ flexShrink: 0, borderTop: '1px solid var(--border)', paddingTop: '12px' }}>
                                <EntitySelect
                                    label="Assign to Character"
                                    description="Select the character that will receive this synthesized voice line and transcript."
                                    items={allCharacters}
                                    selectedId={selectedCharacterId}
                                    onSelect={(id) => setSelectedCharacterId(id)}
                                    searchQuery={characterSearchQuery}
                                    onSearchChange={setCharacterSearchQuery}
                                    disabled={isAssigning}
                                    renderDescription={(char) => {
                                        const count = char.voices?.length ?? 0;
                                        const firstTranscript = char.voices?.[0]?.text;
                                        const baseDesc = char.description || firstTranscript || 'No description';
                                        return count > 0 ? `🗣️ (${count}) ${baseDesc}` : baseDesc;
                                    }}
                                />

                                {!isConfirmingReplaceAll ? (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '10px' }}>
                                        <button
                                            type="button"
                                            className="editor-button editor-button-save"
                                            onClick={handleAppendVoiceClick}
                                            disabled={isAssigning || !selectedCharacterId}
                                            style={{ width: '100%', minHeight: '38px', flexShrink: 0 }}
                                        >
                                            {isAssigning
                                                ? 'Saving...'
                                                : existingVoiceCount > 0
                                                ? `➕ Add to Character Voices (${existingVoiceCount} existing)`
                                                : '💾 Assign Voice to Selected Character'}
                                        </button>

                                        {existingVoiceCount > 0 && (
                                            <button
                                                type="button"
                                                className="editor-button editor-button-cancel"
                                                onClick={handleReplaceAllVoicesClick}
                                                disabled={isAssigning || !selectedCharacterId}
                                                style={{ width: '100%', minHeight: '36px', flexShrink: 0 }}
                                            >
                                                🔄 Replace All Existing Voices ({existingVoiceCount})...
                                            </button>
                                        )}
                                    </div>
                                ) : (
                                    <div
                                        style={{
                                            marginTop: '10px',
                                            padding: '10px 12px',
                                            borderRadius: '8px',
                                            border: '1px solid rgba(239, 68, 68, 0.45)',
                                            background: 'rgba(239, 68, 68, 0.08)',
                                            display: 'flex',
                                            flexDirection: 'column',
                                            gap: '8px',
                                            flexShrink: 0,
                                        }}
                                    >
                                        <span style={{ fontSize: '0.75rem', color: 'var(--text-h)', fontWeight: 'bold' }}>
                                            ⚠️ "{selectedCharacter?.name}" already has {existingVoiceCount} voice line(s). Replace all of them with this one?
                                        </span>
                                        <div className="entity-action-buttons" style={{ marginTop: 0 }}>
                                            <button
                                                type="button"
                                                className="editor-button editor-button-save"
                                                onClick={handleReplaceAllVoicesClick}
                                                disabled={isAssigning}
                                                style={{ background: '#ef4444', minHeight: '36px' }}
                                            >
                                                {isAssigning ? 'Replacing...' : '✓ Confirm Replace All'}
                                            </button>
                                            <button
                                                type="button"
                                                className="editor-button editor-button-cancel"
                                                onClick={() => setIsConfirmingReplaceAll(false)}
                                                disabled={isAssigning}
                                                style={{ minHeight: '36px' }}
                                            >
                                                Cancel
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

export default VoiceGenerationModal;