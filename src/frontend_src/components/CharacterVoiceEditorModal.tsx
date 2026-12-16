// src/frontend_src/components/CharacterVoiceEditorModal.tsx

import type React from 'react';
import { useState, useRef, useMemo, useEffect } from 'react';
import { v4 as uuidv4 } from 'uuid';
import type { Voice } from '../types';
import {
    uploadCharacterVoice,
    getCharacterVoiceURL,
    deleteCharacterVoice,
} from '../storages/serverStorage';
import { FileDropArea } from './FileDropArea';
import { SelectDropdown, type DropdownOption } from './SelectDropdown';
import { emotions } from '../dictionaries/characterPresets';
import '../main.css';

const MAX_VOICE_FILE_SIZE = 5 * 1024 * 1024;

export const VOICE_LANGUAGE_OPTIONS: ReadonlyArray<DropdownOption<string>> = [
    { value: '', label: 'Auto / Unspecified Language' },
    { value: 'ja', label: 'Japanese (ja)' },
    { value: 'en', label: 'English (en)' },
    { value: 'zh', label: 'Chinese (zh)' },
    { value: 'ko', label: 'Korean (ko)' },
    { value: 'es', label: 'Spanish (es)' },
    { value: 'fr', label: 'French (fr)' },
    { value: 'de', label: 'German (de)' },
    { value: 'ru', label: 'Russian (ru)' },
];

export interface PendingVoiceTranscription {
    voiceId: string;
    file: File;
    language?: string;
    expression?: string;
}

interface CharacterVoiceEditorModalProps {
    isReadOnly?: boolean;
    characterId: string;
    voices: Voice[];
    onClose: () => void;
    onSave: (voices: Voice[], pendingTranscriptions: PendingVoiceTranscription[]) => void;
}

export function CharacterVoiceEditorModal({
    isReadOnly = false,
    characterId,
    voices,
    onClose,
    onSave,
}: CharacterVoiceEditorModalProps) {
    const [localVoices, setLocalVoices] = useState<Voice[]>(() =>
        voices.map(v => ({ ...v }))
    );
    const [removedVoiceIds, setRemovedVoiceIds] = useState<string[]>([]);
    const [pendingFilesByVoiceId, setPendingFilesByVoiceId] = useState<Record<string, File>>({});

    // Staging inputs for newly added voice files
    const [newLanguage, setNewLanguage] = useState<string>('');
    const [newExpression, setNewExpression] = useState<string>('');
    const [newText, setNewText] = useState<string>('');

    const [isUploading, setIsUploading] = useState(false);
    const [uploadError, setUploadError] = useState<string | null>(null);
    const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);

    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const audioPlayerRef = useRef<HTMLAudioElement | null>(null);

    const expressionOptions = useMemo<DropdownOption<string>[]>(() => {
        const extraExpressions = localVoices
            .map(v => v.expression)
            .filter((expr): expr is string => Boolean(expr && !emotions.includes(expr as any)));
        const uniqueExtras = Array.from(new Set(extraExpressions)).sort();

        const sortedBase = [
            'neutral',
            ...emotions.filter(e => e !== 'neutral').sort(),
            ...uniqueExtras,
        ];

        return [
            { value: '', label: 'Auto-Detect / Unspecified Expression' },
            ...sortedBase.map(expr => ({
                value: expr,
                label: expr.charAt(0).toUpperCase() + expr.slice(1),
            })),
        ];
    }, [localVoices]);

    useEffect(() => {
        return () => {
            if (audioPlayerRef.current) {
                audioPlayerRef.current.pause();
                audioPlayerRef.current = null;
            }
        };
    }, []);

    const stopAudioPreview = () => {
        if (audioPlayerRef.current) {
            audioPlayerRef.current.pause();
            audioPlayerRef.current.currentTime = 0;
            audioPlayerRef.current = null;
        }
        setPlayingVoiceId(null);
    };

    const handleTogglePlay = (voiceId: string) => {
        if (playingVoiceId === voiceId) {
            stopAudioPreview();
            return;
        }

        stopAudioPreview();
        const url = getCharacterVoiceURL(characterId, voiceId);
        if (!url) return;

        const audio = new Audio(url);
        audioPlayerRef.current = audio;
        setPlayingVoiceId(voiceId);

        audio.onended = () => {
            if (audioPlayerRef.current === audio) {
                setPlayingVoiceId(null);
                audioPlayerRef.current = null;
            }
        };
        audio.onerror = () => {
            if (audioPlayerRef.current === audio) {
                setPlayingVoiceId(null);
                audioPlayerRef.current = null;
            }
        };
        audio.play().catch(() => {
            setPlayingVoiceId(null);
            audioPlayerRef.current = null;
        });
    };

    const uploadVoiceFiles = async (files: File[]) => {
        if (isReadOnly || files.length === 0) return;
        setUploadError(null);

        const validFiles: File[] = [];
        for (const file of files) {
            if (file.size > MAX_VOICE_FILE_SIZE) {
                setUploadError(
                    `Voice file "${file.name}" is too large (${(file.size / 1024 / 1024).toFixed(1)}MB). Maximum is 5MB.`
                );
                continue;
            }
            validFiles.push(file);
        }

        if (validFiles.length === 0) return;

        setIsUploading(true);
        try {
            const addedVoices: Voice[] = [];
            const addedFilesMap: Record<string, File> = {};
            const manualText = newText.trim();

            for (const file of validFiles) {
                const rawUuid = uuidv4();
                const storedFilename = await uploadCharacterVoice(characterId, file, rawUuid);

                const newVoice: Voice = {
                    id: storedFilename,
                    ...(manualText ? { text: manualText } : {}),
                    ...(newLanguage ? { language: newLanguage } : {}),
                    ...(newExpression ? { expression: newExpression } : {}),
                };

                addedVoices.push(newVoice);
                addedFilesMap[storedFilename] = file;
            }

            setLocalVoices(prev => [...prev, ...addedVoices]);
            setPendingFilesByVoiceId(prev => ({ ...prev, ...addedFilesMap }));

            if (manualText) {
                setNewText('');
            }
        } catch (err) {
            console.error('Failed to upload voice sample(s):', err);
            setUploadError('Failed to upload voice file(s).');
        } finally {
            setIsUploading(false);
        }
    };

    const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const fileList = e.target.files;
        if (!fileList || fileList.length === 0) return;
        const files = Array.from(fileList);
        e.target.value = '';
        void uploadVoiceFiles(files);
    };

    const handleDropFiles = (files: File[]) => {
        const audioFiles = files.filter(
            f =>
                f.type.startsWith('audio/') ||
                ['.wav', '.mp3', '.flac', '.ogg', '.m4a', '.aac'].some(ext =>
                    f.name.toLowerCase().endsWith(ext)
                )
        );
        if (audioFiles.length > 0) {
            void uploadVoiceFiles(audioFiles);
        }
    };

    const handleUpdateVoiceField = (
        voiceId: string,
        field: 'language' | 'expression' | 'text',
        value: string
    ) => {
        if (isReadOnly) return;
        setLocalVoices(prev =>
            prev.map(v => {
                if (v.id !== voiceId) return v;
                const next: Voice = { ...v };
                if (value) {
                    next[field] = value;
                } else {
                    delete next[field];
                }
                return next;
            })
        );
    };

    const handleRemoveVoice = (voiceId: string) => {
        if (isReadOnly) return;
        if (playingVoiceId === voiceId) {
            stopAudioPreview();
        }
        setLocalVoices(prev => prev.filter(v => v.id !== voiceId));
        setRemovedVoiceIds(prev => (prev.includes(voiceId) ? prev : [...prev, voiceId]));
        setPendingFilesByVoiceId(prev => {
            const next = { ...prev };
            delete next[voiceId];
            return next;
        });
    };

    const handleSave = () => {
        stopAudioPreview();

        for (const removedId of removedVoiceIds) {
            deleteCharacterVoice(characterId, removedId).catch(() => {});
        }

        // Only queue transcription for newly uploaded files where the user did NOT enter custom text
        const pendingTranscriptions: PendingVoiceTranscription[] = [];
        for (const voice of localVoices) {
            const file = pendingFilesByVoiceId[voice.id];
            const hasManualText = Boolean(voice.text && voice.text.trim().length > 0);
            if (file && !hasManualText) {
                pendingTranscriptions.push({
                    voiceId: voice.id,
                    file,
                    language: voice.language || undefined,
                    expression: voice.expression || undefined,
                });
            }
        }

        onSave(localVoices, pendingTranscriptions);
        onClose();
    };

    const handleCancel = () => {
        stopAudioPreview();
        for (const tempVoiceId of Object.keys(pendingFilesByVoiceId)) {
            deleteCharacterVoice(characterId, tempVoiceId).catch(() => {});
        }
        onClose();
    };

    return (
        <div className="modal-overlay modal-overlay-nested" onClick={handleCancel}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <FileDropArea
                    acceptedTypes={['audio']}
                    disabled={isUploading || isReadOnly}
                    onDropFiles={handleDropFiles}
                    overlayTitle="Drop Voice Line Audio"
                    overlaySubtitle="WAV, MP3, FLAC, OGG up to 5MB each"
                >
                    <div className="modal-header">
                        <h2>{isReadOnly ? 'View Character Voices' : 'Character Voice Lines'}</h2>
                        <div className="editor-modal-actions">
                            <button
                                type="button"
                                className="editor-button editor-button-cancel"
                                onClick={handleCancel}
                                disabled={isUploading}
                            >
                                {isReadOnly ? 'Close' : 'Cancel'}
                            </button>
                            {!isReadOnly && (
                                <button
                                    type="button"
                                    className="editor-button editor-button-save"
                                    onClick={handleSave}
                                    disabled={isUploading}
                                >
                                    Save
                                </button>
                            )}
                        </div>
                    </div>

                    <div className="modal-body editor-modal-body">
                        {uploadError && (
                            <div className="editor-error-message editor-error-centered">
                                {uploadError}
                            </div>
                        )}

                        <div className="context-binding-hint" style={{ marginBottom: '12px' }}>
                            {isReadOnly
                                ? 'Multiple voice reference clips used by the Decision Model for dynamic zero-shot voice cloning.'
                                : 'Upload multiple voice lines for dynamic zero-shot voice cloning. The Decision Model selects the most fitting reference clip based on expression, language, and transcript. If you enter custom transcript text below, background speech-to-text transcription will be skipped for that clip.'}
                        </div>

                        {!isReadOnly && (
                            <div className="editor-section" style={{ marginBottom: '16px' }}>
                                <span className="editor-section-title">Add New Voice Line</span>
                                <div className="editor-row" style={{ marginBottom: '8px' }}>
                                    <div>
                                        <label className="editor-label">Language (Optional)</label>
                                        <SelectDropdown
                                            value={newLanguage}
                                            onChange={setNewLanguage}
                                            options={VOICE_LANGUAGE_OPTIONS}
                                            placeholder="Auto / Unspecified Language"
                                            disabled={isUploading || isReadOnly}
                                            style={{ fontSize: '0.75rem', width: '100%' }}
                                        />
                                    </div>
                                    <div>
                                        <label className="editor-label">Expression (Optional)</label>
                                        <SelectDropdown
                                            value={newExpression}
                                            onChange={setNewExpression}
                                            options={expressionOptions}
                                            placeholder="Auto-Detect / Unspecified Expression"
                                            disabled={isUploading || isReadOnly}
                                            style={{ fontSize: '0.75rem', width: '100%' }}
                                        />
                                    </div>
                                </div>

                                <div className="editor-field-wrapper" style={{ marginBottom: '10px' }}>
                                    <label className="editor-label">
                                        Transcript Text <span className="optional-label">(Leave blank to auto-transcribe, or enter text to skip transcription)</span>
                                    </label>
                                    <textarea
                                        value={newText}
                                        onChange={e => setNewText(e.target.value)}
                                        className="editor-textarea editor-textarea-voice"
                                        placeholder="Optional spoken transcript of the audio clip..."
                                        disabled={isUploading || isReadOnly}
                                    />
                                </div>

                                <button
                                    type="button"
                                    onClick={() => !isUploading && fileInputRef.current?.click()}
                                    disabled={isUploading}
                                    className={`editor-button editor-button-cancel editor-voice-upload-button ${isUploading ? 'uploading' : ''}`}
                                >
                                    {isUploading ? '⏳ Uploading Voice Sample...' : '🎙️ Upload Voice Sample(s)'}
                                </button>
                                <input
                                    ref={fileInputRef}
                                    type="file"
                                    accept="audio/*,.wav,.mp3,.flac,.ogg"
                                    multiple
                                    hidden
                                    onChange={handleFileInputChange}
                                    disabled={isUploading || isReadOnly}
                                />
                            </div>
                        )}

                        <div className="editor-section" style={{ marginBottom: 0 }}>
                            <span className="editor-section-title">
                                Configured Voice Lines ({localVoices.length})
                            </span>

                            {localVoices.length === 0 ? (
                                <div className="empty-state" style={{ padding: '16px 0', fontSize: '0.75rem' }}>
                                    No voice lines added yet.{!isReadOnly && ' Upload or drop audio files above.'}
                                </div>
                            ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                    {localVoices.map((voice, idx) => {
                                        const isPlaying = playingVoiceId === voice.id;
                                        const isPendingFile = Boolean(pendingFilesByVoiceId[voice.id]);
                                        const hasTranscript = Boolean(voice.text && voice.text.trim().length > 0);

                                        return (
                                            <div
                                                key={voice.id}
                                                style={{
                                                    padding: '10px 12px',
                                                    borderRadius: '8px',
                                                    border: '1px solid var(--border)',
                                                    background: 'var(--social-bg)',
                                                    display: 'flex',
                                                    flexDirection: 'column',
                                                    gap: '8px',
                                                }}
                                            >
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1 }}>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleTogglePlay(voice.id)}
                                                            className="toolbar-button"
                                                            title={isPlaying ? 'Stop Preview' : 'Play Preview'}
                                                            style={{
                                                                border: '1px solid var(--border)',
                                                                background: isPlaying ? 'var(--accent-bg)' : 'var(--bg)',
                                                                color: isPlaying ? 'var(--accent)' : 'var(--text-h)',
                                                                flexShrink: 0,
                                                            }}
                                                        >
                                                            {isPlaying ? '⏹' : '▶'}
                                                        </button>
                                                        <span
                                                            style={{
                                                                fontSize: '0.75rem',
                                                                fontWeight: 'bold',
                                                                color: 'var(--text-h)',
                                                                overflow: 'hidden',
                                                                textOverflow: 'ellipsis',
                                                                whiteSpace: 'nowrap',
                                                            }}
                                                            title={voice.id}
                                                        >
                                                            🎙️ #{idx + 1} — {voice.id}
                                                        </span>
                                                        {isPendingFile && !hasTranscript && (
                                                            <span
                                                                style={{
                                                                    fontSize: '0.6rem',
                                                                    padding: '2px 6px',
                                                                    borderRadius: '999px',
                                                                    background: 'var(--accent-bg)',
                                                                    color: 'var(--accent)',
                                                                    border: '1px solid var(--accent-border)',
                                                                    whiteSpace: 'nowrap',
                                                                    flexShrink: 0,
                                                                }}
                                                            >
                                                                Auto-Transcribe on Save
                                                            </span>
                                                        )}
                                                        {hasTranscript && (
                                                            <span
                                                                style={{
                                                                    fontSize: '0.6rem',
                                                                    padding: '2px 6px',
                                                                    borderRadius: '999px',
                                                                    background: 'rgba(16, 185, 129, 0.12)',
                                                                    color: '#10b981',
                                                                    border: '1px solid rgba(16, 185, 129, 0.35)',
                                                                    whiteSpace: 'nowrap',
                                                                    flexShrink: 0,
                                                                }}
                                                            >
                                                                ✓ Transcript Ready
                                                            </span>
                                                        )}
                                                    </div>

                                                    {!isReadOnly && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleRemoveVoice(voice.id)}
                                                            disabled={isUploading}
                                                            className="editor-voice-remove-button"
                                                            title="Remove voice line"
                                                        >
                                                            ×
                                                        </button>
                                                    )}
                                                </div>

                                                <div className="editor-row" style={{ marginBottom: 0 }}>
                                                    <div>
                                                        <label className="editor-label">Language</label>
                                                        <SelectDropdown
                                                            value={voice.language || ''}
                                                            onChange={val => handleUpdateVoiceField(voice.id, 'language', val)}
                                                            options={VOICE_LANGUAGE_OPTIONS}
                                                            placeholder="Auto / Unspecified Language"
                                                            disabled={isUploading || isReadOnly}
                                                            style={{ fontSize: '0.7rem', width: '100%' }}
                                                        />
                                                    </div>
                                                    <div>
                                                        <label className="editor-label">Expression</label>
                                                        <SelectDropdown
                                                            value={voice.expression || ''}
                                                            onChange={val => handleUpdateVoiceField(voice.id, 'expression', val)}
                                                            options={expressionOptions}
                                                            placeholder="Auto-Detect / Unspecified Expression"
                                                            disabled={isUploading || isReadOnly}
                                                            style={{ fontSize: '0.7rem', width: '100%' }}
                                                        />
                                                    </div>
                                                </div>

                                                <div className="editor-field-wrapper">
                                                    <label className="editor-label">
                                                        Transcript Text{' '}
                                                        {!isReadOnly && (
                                                            <span className="optional-label">
                                                                (Providing text skips auto-transcription)
                                                            </span>
                                                        )}
                                                    </label>
                                                    <textarea
                                                        value={voice.text || ''}
                                                        readOnly={isReadOnly}
                                                        onChange={e =>
                                                            handleUpdateVoiceField(voice.id, 'text', e.target.value)
                                                        }
                                                        className="editor-textarea editor-textarea-voice"
                                                        placeholder={
                                                            isPendingFile
                                                                ? 'Leave empty to transcribe automatically on save, or type custom transcript here...'
                                                                : 'Spoken transcript for this voice clip...'
                                                        }
                                                        disabled={isUploading || isReadOnly}
                                                    />
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    </div>
                </FileDropArea>
            </div>
        </div>
    );
}