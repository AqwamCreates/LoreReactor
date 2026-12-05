import { useState, useEffect, useRef } from 'react';
import type React from 'react';
import type { Character, deviceType } from '../types';
import { voiceGenerationEngine, type VoiceGenerationResult } from '../services/VoiceGenerationEngine';
import { uploadCharacterVoice } from '../storages/serverStorage';
import { EntitySelect } from './EntitySelect';
import '../main.css';

interface VoiceGenerationModalProps {
    onClose: () => void;
    allCharacters: Character[];
    onSaveCharacter: (character: Character) => void;
    addToast: (message: string, type: 'success' | 'error' | 'info') => void;
}

export function VoiceGenerationModal({
    onClose,
    allCharacters,
    onSaveCharacter,
    addToast,
}: VoiceGenerationModalProps) {
    const [voiceDescription, setVoiceDescription] = useState('A confident, warm female voice in her late 20s with clear articulation and a friendly tone.');
    const [textContent, setTextContent] = useState('Greetings! I am ready to assist you on our journey ahead.');
    const [language, setLanguage] = useState('en');
    const [devicePreference, setDevicePreference] = useState<deviceType>('auto');
    const [selectedCharacterId, setSelectedCharacterId] = useState<string | null>(allCharacters[0]?.id || null);
    const [characterSearchQuery, setCharacterSearchQuery] = useState('');

    const [engineStatus, setEngineStatus] = useState(voiceGenerationEngine.getStatus());
    const [generatedResult, setGeneratedResult] = useState<VoiceGenerationResult | null>(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [isAssigning, setIsAssigning] = useState(false);
    const [isConfirmingReplace, setIsConfirmingReplace] = useState(false);

    const audioRef = useRef<HTMLAudioElement | null>(null);
    const previewRef = useRef<HTMLDivElement | null>(null);

    const selectedCharacter = allCharacters.find(c => c.id === selectedCharacterId) || null;
    const hasExistingVoice = Boolean(selectedCharacter?.voice?.voiceFilename);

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
        setIsConfirmingReplace(false);
    }, [selectedCharacterId, generatedResult]);

    // Smoothly scroll down to preview and assignment area without compressing the inputs
    useEffect(() => {
        if (generatedResult && previewRef.current) {
            setTimeout(() => {
                previewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }, 60);
        }
    }, [generatedResult]);

    const handleDeviceChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const nextDevice = e.target.value as deviceType;
        setDevicePreference(nextDevice);
        voiceGenerationEngine.setDevicePreference(nextDevice);
    };

    const handleGenerate = async () => {
        if (!voiceDescription.trim()) {
            addToast('Please provide a voice description prompt.', 'error');
            return;
        }
        if (!textContent.trim()) {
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
                textContent: textContent.trim(),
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

    const executeAssignToCharacter = async (targetCharacter: Character) => {
        if (!generatedResult) return;

        setIsAssigning(true);
        setIsConfirmingReplace(false);
        try {
            const cleanCharName = targetCharacter.name.replace(/[^a-zA-Z0-9_-]/g, '_');
            const filename = `voice_${cleanCharName}_${Date.now()}.wav`;
            const voiceFile = new File([generatedResult.audioBlob], filename, { type: 'audio/wav' });

            const uploadedFilename = await uploadCharacterVoice(targetCharacter.id, voiceFile);

            const updatedCharacter: Character = {
                ...targetCharacter,
                voice: {
                    voiceFilename: uploadedFilename,
                    textContent: generatedResult.textContent,
                    language: generatedResult.language || language,
                },
                lastUpdatedTimestamp: Date.now(),
            };

            await onSaveCharacter(updatedCharacter);
            addToast(`Assigned voice & transcript to "${targetCharacter.name}"!`, 'success');
        } catch (err) {
            console.error('[VoiceGenerationModal] Assignment failed:', err);
            addToast(`Failed to assign voice: ${err instanceof Error ? err.message : String(err)}`, 'error');
        } finally {
            setIsAssigning(false);
        }
    };

    const handleAssignClick = () => {
        if (!generatedResult || !selectedCharacterId) {
            addToast('Please select a character to assign this voice to.', 'error');
            return;
        }

        if (!selectedCharacter) {
            addToast('Selected character not found.', 'error');
            return;
        }

        if (hasExistingVoice && !isConfirmingReplace) {
            setIsConfirmingReplace(true);
            return;
        }

        void executeAssignToCharacter(selectedCharacter);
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
                            <select
                                className="editor-select"
                                value={devicePreference}
                                onChange={handleDeviceChange}
                                disabled={isBusy}
                            >
                                <option value="auto">Auto (Best Available)</option>
                                <option value="gpu">WebGPU</option>
                                <option value="cpu">WASM (CPU)</option>
                            </select>
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                            <label className="editor-label">Language</label>
                            <select
                                className="editor-select"
                                value={language}
                                onChange={e => setLanguage(e.target.value)}
                                disabled={isBusy}
                            >
                                <option value="en">English (en)</option>
                                <option value="zh">Mandarin (zh)</option>
                                <option value="ja">Japanese (ja)</option>
                                <option value="ko">Korean (ko)</option>
                                <option value="de">German (de)</option>
                                <option value="fr">French (fr)</option>
                                <option value="es">Spanish (es)</option>
                                <option value="it">Italian (it)</option>
                                <option value="ru">Russian (ru)</option>
                                <option value="pt">Portuguese (pt)</option>
                            </select>
                        </div>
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
                            value={textContent}
                            onChange={e => setTextContent(e.target.value)}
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
                                    description="Select the character that will adopt this synthesized voice sample and transcript."
                                    items={allCharacters}
                                    selectedId={selectedCharacterId}
                                    onSelect={(id) => setSelectedCharacterId(id)}
                                    searchQuery={characterSearchQuery}
                                    onSearchChange={setCharacterSearchQuery}
                                    disabled={isAssigning}
                                    renderDescription={(char) => {
                                        const baseDesc = char.description || char.voice?.textContent || 'No description';
                                        return char.voice?.voiceFilename ? `🗣️ ${baseDesc}` : baseDesc;
                                    }}
                                />

                                {!isConfirmingReplace ? (
                                    <button
                                        type="button"
                                        className="editor-button editor-button-save"
                                        onClick={handleAssignClick}
                                        disabled={isAssigning || !selectedCharacterId}
                                        style={{ width: '100%', marginTop: '10px', minHeight: '38px', flexShrink: 0 }}
                                    >
                                        {isAssigning
                                            ? 'Saving...'
                                            : hasExistingVoice
                                            ? '🔄 Replace Character Voice...'
                                            : '💾 Assign Voice to Selected Character'}
                                    </button>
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
                                            ⚠️ "{selectedCharacter?.name}" already has a voice assigned. Replace it?
                                        </span>
                                        <div className="entity-action-buttons" style={{ marginTop: 0 }}>
                                            <button
                                                type="button"
                                                className="editor-button editor-button-save"
                                                onClick={handleAssignClick}
                                                disabled={isAssigning}
                                                style={{ background: '#ef4444', minHeight: '36px' }}
                                            >
                                                {isAssigning ? 'Replacing...' : '✓ Confirm Replace'}
                                            </button>
                                            <button
                                                type="button"
                                                className="editor-button editor-button-cancel"
                                                onClick={() => setIsConfirmingReplace(false)}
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