import { useState, useEffect, useRef } from 'react';
import type React from 'react';
import type { Character, deviceType } from '../types';
import {
    voiceGenerationEngine,
    DEFAULT_QWEN3_1_7B_Q8_URL,
    type VoiceGenerationResult,
} from '../services/VoiceGenerationEngine';
import { uploadCharacterVoice } from '../storages/serverStorage';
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
    const [selectedCharacterId, setSelectedCharacterId] = useState<string>(allCharacters[0]?.id || '');
    const [modelUrl, setModelUrl] = useState<string>(DEFAULT_QWEN3_1_7B_Q8_URL);
    const [showAdvancedUrl, setShowAdvancedUrl] = useState(false);

    const [engineStatus, setEngineStatus] = useState(voiceGenerationEngine.getStatus());
    const [generatedResult, setGeneratedResult] = useState<VoiceGenerationResult | null>(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [isAssigning, setIsAssigning] = useState(false);

    const audioRef = useRef<HTMLAudioElement | null>(null);
    const modelInfo = voiceGenerationEngine.getCurrentModelInfo();

    // Keep model active while open; unload on exit
    useEffect(() => {
        const unsubscribe = voiceGenerationEngine.onStatusChange(setEngineStatus);
        voiceGenerationEngine.setDevicePreference(devicePreference);
        void voiceGenerationEngine.initialize(modelUrl);

        return () => {
            unsubscribe();
            void voiceGenerationEngine.unload();
        };
    }, []);

    const handleDeviceChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const nextDevice = e.target.value as deviceType;
        setDevicePreference(nextDevice);
        voiceGenerationEngine.setDevicePreference(nextDevice);
    };

    const handleReloadModel = async () => {
        const trimmed = modelUrl.trim();
        if (!trimmed) {
            addToast('Model URL cannot be empty.', 'error');
            return;
        }
        await voiceGenerationEngine.unload();
        const success = await voiceGenerationEngine.initialize(trimmed);
        if (success) {
            addToast('Loaded voice model successfully.', 'success');
        } else {
            addToast('Failed to load model from specified URL.', 'error');
        }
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
                modelUrl: modelUrl.trim() || undefined,
            });

            setGeneratedResult(result);
            addToast('Voice synthesized successfully with 1.7B Q8 model!', 'success');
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

    const handleAssignToCharacter = async () => {
        if (!generatedResult || !selectedCharacterId) {
            addToast('Please select a character to assign this voice to.', 'error');
            return;
        }

        const targetCharacter = allCharacters.find(c => c.id === selectedCharacterId);
        if (!targetCharacter) {
            addToast('Selected character not found.', 'error');
            return;
        }

        setIsAssigning(true);
        try {
            const cleanCharName = targetCharacter.name.replace(/[^a-zA-Z0-9_-]/g, '_');
            const filename = `voice_${cleanCharName}_${Date.now()}.wav`;
            const voiceFile = new File([generatedResult.audioBlob], filename, { type: 'audio/wav' });

            // Uses existing centralized active storage without creating new storage functions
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

    const isBusy = engineStatus === 'loading' || engineStatus === 'generating' || isAssigning;

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content modal-content-manager" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <h2>🎙️ Voice Generation</h2>
                        <span style={{
                            fontSize: '0.62rem',
                            fontWeight: 'bold',
                            padding: '2px 8px',
                            borderRadius: '4px',
                            background: 'var(--accent-bg)',
                            color: 'var(--accent)',
                            border: '1px solid var(--accent-border)'
                        }}>
                            {modelInfo.parameters} • {modelInfo.quantization}
                        </span>
                    </div>
                    <div className="modal-header-actions">
                        <button type="button" className="close-button close-button-spaced" onClick={onClose}>×</button>
                    </div>
                </div>

                <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    <div className="editor-row">
                        <div>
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
                        <div>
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

                    {/* Model Endpoint (Configurable) */}
                    <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <label className="editor-label">Model Endpoint URL</label>
                            <button
                                type="button"
                                onClick={() => setShowAdvancedUrl(prev => !prev)}
                                style={{ background: 'transparent', border: 'none', color: 'var(--accent)', cursor: 'pointer', fontSize: '0.65rem' }}
                            >
                                {showAdvancedUrl ? 'Hide URL' : 'Edit URL'}
                            </button>
                        </div>
                        {showAdvancedUrl ? (
                            <div style={{ display: 'flex', gap: '6px', marginTop: '4px' }}>
                                <input
                                    type="text"
                                    className="editor-input"
                                    style={{ fontFamily: 'monospace', fontSize: '0.7rem' }}
                                    value={modelUrl}
                                    onChange={e => setModelUrl(e.target.value)}
                                    placeholder="Enter direct ONNX checkpoint URL..."
                                    disabled={isBusy}
                                />
                                <button
                                    type="button"
                                    className="editor-button editor-button-save"
                                    onClick={handleReloadModel}
                                    disabled={isBusy}
                                    style={{ flexShrink: 0, padding: '4px 10px', fontSize: '0.7rem' }}
                                >
                                    Reload
                                </button>
                            </div>
                        ) : (
                            <div style={{ fontSize: '0.65rem', opacity: 0.6, fontFamily: 'monospace', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {modelUrl}
                            </div>
                        )}
                    </div>

                    <div>
                        <label className="editor-label">Voice Description / Style Prompt</label>
                        <textarea
                            className="editor-textarea"
                            rows={3}
                            placeholder="Describe tone, gender, timbre, age, and emotional persona..."
                            value={voiceDescription}
                            onChange={e => setVoiceDescription(e.target.value)}
                            disabled={isBusy}
                        />
                    </div>

                    <div>
                        <label className="editor-label">Speech Transcript (Target Text)</label>
                        <textarea
                            className="editor-textarea"
                            rows={3}
                            placeholder="Enter the speech line to synthesize..."
                            value={textContent}
                            onChange={e => setTextContent(e.target.value)}
                            disabled={isBusy}
                        />
                    </div>

                    <button
                        type="button"
                        className="create-new-button"
                        onClick={handleGenerate}
                        disabled={isBusy}
                        style={{ width: '100%', padding: '12px', fontSize: '0.9rem' }}
                    >
                        {engineStatus === 'loading'
                            ? '⏳ Warming 1.7B Q8 Engine...'
                            : engineStatus === 'generating'
                            ? '⚙️ Generating Voice (1.7B Q8)...'
                            : '✨ Synthesize Voice'}
                    </button>

                    {generatedResult && (
                        <div className="editor-section" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                            <span className="editor-section-title">Audio Preview</span>

                            <audio
                                ref={audioRef}
                                src={generatedResult.audioUrl}
                                onEnded={() => setIsPlaying(false)}
                                style={{ display: 'none' }}
                            />

                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <button
                                    type="button"
                                    className="editor-button editor-button-save"
                                    onClick={handleTogglePlay}
                                    style={{ flexShrink: 0, minWidth: '80px' }}
                                >
                                    {isPlaying ? '⏸ Pause' : '▶ Play'}
                                </button>
                                <span style={{ fontSize: '0.75rem', opacity: 0.8 }}>
                                    Duration: {generatedResult.durationSeconds.toFixed(1)}s • {generatedResult.sampleRate} Hz WAV
                                </span>
                            </div>

                            <div style={{ marginTop: '8px' }}>
                                <label className="editor-label">Assign to Character</label>
                                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                    <select
                                        className="editor-select"
                                        value={selectedCharacterId}
                                        onChange={e => setSelectedCharacterId(e.target.value)}
                                        disabled={isAssigning}
                                        style={{ flex: 1 }}
                                    >
                                        {allCharacters.map(char => (
                                            <option key={char.id} value={char.id}>
                                                {char.name}
                                            </option>
                                        ))}
                                    </select>
                                    <button
                                        type="button"
                                        className="editor-button editor-button-save"
                                        onClick={handleAssignToCharacter}
                                        disabled={isAssigning || !selectedCharacterId}
                                        style={{ flexShrink: 0 }}
                                    >
                                        {isAssigning ? 'Saving...' : '💾 Assign Voice'}
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

export default VoiceGenerationModal;