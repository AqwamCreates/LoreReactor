// src/frontend_src/components/AudioTrackEditorModal.tsx

import { useState, useEffect, useRef } from 'react';
import type { AudioTrack, audioCategory, RegularExpressionTrigger } from '../types';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { uploadAudioTrack, getAudioTrackUrl, cloneAudioTrack } from '../storages/serverStorage';
import { v4 as uuidv4 } from 'uuid';
import { RegularExpressionTriggerEditor } from './RegularExpressionTriggerEditor';
import { FileDropArea } from './FileDropArea';
import { EntitySelectList } from './EntitySelectList';
import '../main.css';

const AUDIO_CATEGORIES: { value: audioCategory; label: string; icon: string }[] = [
    { value: 'ambient', label: 'Ambient', icon: '🌿' },
    { value: 'music', label: 'Music', icon: '🎵' },
    { value: 'sound effect', label: 'Sound Effect', icon: '💥' },
];

type AudioTabId = 'general' | 'detection' | 'bindings';

export function AudioTrackEditorModal() {
    const {
        entityModals,
        allCharacters,
        allContexts,
        allLocations,
        allTransports,
        allEvents,
    } = useEntitiesStore();

    const {
        isReadOnly,
        onClose,
        onSave,
        selectedItem,
    } = entityModals.getModalProperties<AudioTrack>('audioTrack');

    const [activeTab, setActiveTab] = useState<AudioTabId>('general');

    const [name, setName] = useState(selectedItem?.name || '');
    const [description, setDescription] = useState(selectedItem?.description || '');
    const [filename, setFilename] = useState(selectedItem?.filename || '');
    const [loop, setLoop] = useState(selectedItem?.loop ?? true);
    const [volume, setVolume] = useState(selectedItem?.volume ?? 1);
    const [startFadeDurationMs, setStartFadeDurationMs] = useState(selectedItem?.startFadeDurationMs ?? 1000);
    const [endFadeDurationMs, setEndFadeDurationMs] = useState(selectedItem?.endFadeDurationMs ?? 1000);
    const [audioCategory, setAudioCategory] = useState<audioCategory>(selectedItem?.audioCategory ?? 'ambient');
    const [priority, setPriority] = useState(selectedItem?.priority ?? 0);
    const [playableByParticipants, setPlayableByParticipants] = useState(selectedItem?.playableByParticipants ?? false);

    const [regexActivationTriggers, setRegexActivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.regularExpressionActivationTriggers ?? []);
    const [regexDeactivationTriggers, setRegexDeactivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.regularExpressionDeactivationTriggers ?? []);
    const [regexExclusionActivationTriggers, setRegexExclusionActivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.regularExpressionExclusionActivationTriggers ?? []);
    const [regexExclusionDeactivationTriggers, setRegexExclusionDeactivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.regularExpressionExclusionDeactivationTriggers ?? []);

    const [locationIdBindings, setlocationIdBindings] = useState<string[]>(selectedItem?.locationIdBindings ?? []);
    const [eventIdBindings, seteventIdBindings] = useState<string[]>(selectedItem?.eventIdBindings ?? []);
    const [transportIdBindings, settransportIdBindings] = useState<string[]>(selectedItem?.transportIdBindings ?? []);
    const [contextIdBindings, setcontextIdBindings] = useState<string[]>(selectedItem?.contextIdBindings ?? []);
    const [characterIdBindings, setcharacterIdBindings] = useState<string[]>(selectedItem?.characterIdBindings ?? []);

    const [locBindSearch, setLocBindSearch] = useState('');
    const [eventBindSearch, setEventBindSearch] = useState('');
    const [transportBindSearch, setTransportBindSearch] = useState('');
    const [ctxBindSearch, setCtxBindSearch] = useState('');
    const [charBindSearch, setCharBindSearch] = useState('');

    const [errors, setErrors] = useState<Record<string, string | undefined>>({});
    const [audioFile, setAudioFile] = useState<File | null>(null);
    const [isUploading, setIsUploading] = useState(false);
    const [previewUrl, setPreviewUrl] = useState<string | null>(() => {
        if (selectedItem?.id && selectedItem?.filename) {
            return getAudioTrackUrl(selectedItem.id, selectedItem.filename);
        }
        return null;
    });
    const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
    const audioInputRef = useRef<HTMLInputElement>(null);
    const previewAudioRef = useRef<HTMLAudioElement | null>(null);

    useEffect(() => {
        return () => {
            if (previewAudioRef.current) {
                previewAudioRef.current.pause();
                previewAudioRef.current = null;
            }
        };
    }, []);

    useEffect(() => {
        if (previewAudioRef.current && isPreviewPlaying) {
            previewAudioRef.current.volume = volume;
            previewAudioRef.current.loop = loop;
        }
    }, [volume, loop, isPreviewPlaying]);

    const handleAudioFileSelected = (file: File) => {
        setAudioFile(file);
        setFilename(file.name.replace(/[^a-zA-Z0-9._-]/g, '_'));
        if (!name) {
            setName(file.name.replace(/\.[^/.]+$/, ''));
            if (errors.name) setErrors(prev => ({ ...prev, name: undefined }));
        }
        if (errors.filename) setErrors(prev => ({ ...prev, filename: undefined }));
        setPreviewUrl(URL.createObjectURL(file));
    };

    const handleDropFiles = (files: File[]) => {
        if (files[0]) {
            handleAudioFileSelected(files[0]);
        }
    };

    const validate = (): boolean => {
        const newErrors: Record<string, string | undefined> = {};
        if (!name) newErrors.name = 'Name is required.';
        if (!filename) newErrors.filename = 'Filename is required.';

        let valid = true;
        const validateTriggers = (trs: RegularExpressionTrigger[], key: string) => {
            for (let i = 0; i < trs.length; i++) {
                if (trs[i].trigger) {
                    try { new RegExp(trs[i].trigger); } catch {
                        newErrors[key] = `Invalid regex in trigger #${i + 1}.`;
                        valid = false;
                        break;
                    }
                }
            }
        };
        validateTriggers(regexActivationTriggers, 'regex');
        validateTriggers(regexDeactivationTriggers, 'deactivationRegex');
        validateTriggers(regexExclusionActivationTriggers, 'exclusionActivationRegex');
        validateTriggers(regexExclusionDeactivationTriggers, 'exclusionDeactivationRegex');

        setErrors(newErrors);
        return Object.keys(newErrors).length === 0 && valid;
    };

    const handleTogglePreview = () => {
        if (!previewUrl) return;

        if (isPreviewPlaying && previewAudioRef.current) {
            previewAudioRef.current.pause();
            previewAudioRef.current.currentTime = 0;
            setIsPreviewPlaying(false);
            return;
        }

        if (!previewAudioRef.current) {
            previewAudioRef.current = new Audio(previewUrl);
            previewAudioRef.current.volume = volume;
            previewAudioRef.current.loop = loop;
            previewAudioRef.current.onended = () => setIsPreviewPlaying(false);
            previewAudioRef.current.onerror = () => setIsPreviewPlaying(false);
        } else {
            previewAudioRef.current.src = previewUrl;
            previewAudioRef.current.volume = volume;
            previewAudioRef.current.loop = loop;
        }

        previewAudioRef.current.play().then(() => setIsPreviewPlaying(true)).catch(() => setIsPreviewPlaying(false));
    };

    const buildTrackFromForm = async (isNewClone: boolean): Promise<AudioTrack | null> => {
        if (!validate()) return null;

        const trackId = isNewClone ? uuidv4() : (selectedItem?.id || uuidv4());

        let finalFilename = filename;

        setIsUploading(true);
        try {
            // ─── CLONE AUDIO TRACK FILE IF CLONING ───────────────────────────
            if (isNewClone && selectedItem?.filename && !audioFile) {
                const sourceFilename = selectedItem.filename;
                const cloned = await cloneAudioTrack(selectedItem.id, trackId, sourceFilename);
                if (cloned) {
                    finalFilename = cloned;
                }
            } else if (audioFile) {
                // ─── UPLOAD NEWLY STAGED AUDIO FILE ─────────────────────────
                finalFilename = await uploadAudioTrack(trackId, audioFile);
                setAudioFile(null);
            }
        } catch (error) {
            console.error('Failed to process audio track file:', error);
            setErrors(prev => ({ ...prev, filename: 'Upload/clone failed.' }));
            return null;
        } finally {
            setIsUploading(false);
        }

        if (!finalFilename) {
            setErrors(prev => ({ ...prev, filename: 'Filename is required.' }));
            return null;
        }

        const now = Date.now();

        const filterTriggers = (trs: RegularExpressionTrigger[]) => {
            const filtered = trs.filter(t => t.trigger);
            return filtered.length > 0 ? filtered : undefined;
        };

        return {
            id: trackId,
            name: isNewClone ? `${name} (Clone)` : name,
            description: description || undefined,
            filename: finalFilename,
            loop,
            volume,
            startFadeDurationMs,
            endFadeDurationMs,
            audioCategory,
            priority,
            playableByParticipants,
            regularExpressionActivationTriggers: filterTriggers(regexActivationTriggers),
            regularExpressionDeactivationTriggers: filterTriggers(regexDeactivationTriggers),
            regularExpressionExclusionActivationTriggers: filterTriggers(regexExclusionActivationTriggers),
            regularExpressionExclusionDeactivationTriggers: filterTriggers(regexExclusionDeactivationTriggers),
            locationIdBindings: locationIdBindings.length > 0 ? locationIdBindings : [],
            eventIdBindings: eventIdBindings.length > 0 ? eventIdBindings : [],
            transportIdBindings: transportIdBindings.length > 0 ? transportIdBindings : [],
            contextIdBindings: contextIdBindings.length > 0 ? contextIdBindings : [],
            characterIdBindings: characterIdBindings.length > 0 ? characterIdBindings : [],
            firstCreatedTimestamp: isNewClone ? now : (selectedItem?.firstCreatedTimestamp || now),
            lastUpdatedTimestamp: now,
        };
    };

    const handleSubmit = async () => { const track = await buildTrackFromForm(false); if (!track) return; await onSave(track); onClose(); };
    const handleClone = async () => { const cloned = await buildTrackFromForm(true); if (!cloned) return; await onSave(cloned); onClose(); };

    const audioTabs: { id: AudioTabId; label: string; icon: string }[] = [
        { id: 'general', label: 'General', icon: '🎵' },
        { id: 'detection', label: 'Detection', icon: '🔍' },
        { id: 'bindings', label: 'Bindings', icon: '🔗' },
    ];

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <FileDropArea
                    acceptedTypes={['audio']}
                    disabled={isUploading || isReadOnly}
                    onDropFiles={handleDropFiles}
                    overlayTitle="Drop Audio File"
                    overlaySubtitle="Drop audio track file here (.ogg, .mp3, .wav, .flac)"
                >
                    <div className="modal-header">
                        <h2>{(selectedItem ? `${(isReadOnly) ? 'View' : 'Edit'} Audio Track` : 'Create New Audio Track')}</h2>
                        <div className="editor-modal-actions">
                            <button type="button" className="editor-button editor-button-cancel" onClick={onClose} disabled={isUploading}>
                                {isReadOnly ? 'Close' : 'Cancel'}
                            </button>
                            {!isReadOnly && selectedItem && <button type="button" className="editor-button editor-button-cancel" onClick={handleClone} disabled={isUploading}>Clone</button>}
                            {!isReadOnly && <button type="button" className="editor-button editor-button-save" onClick={handleSubmit} disabled={isUploading}>{isUploading ? 'Saving...' : 'Save'}</button>}
                        </div>
                    </div>

                    {/* Tab Bar */}
                    <div className="entity-tab-bar" style={{ padding: '0 20px', marginBottom: 0, borderBottom: '1px solid var(--border)', background: 'var(--social-bg)' }}>
                        {audioTabs.map(tab => (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => setActiveTab(tab.id)}
                                className={`entity-tab-button ${activeTab === tab.id ? 'entity-tab-button-active' : ''}`}
                            >
                                {tab.icon} {tab.label}
                            </button>
                        ))}
                    </div>

                    <div className="modal-body editor-modal-body">
                        {/* ─── GENERAL TAB ─── */}
                        {activeTab === 'general' && (
                            <>
                                <div className="context-field-group">
                                    <label className="editor-label">Name <span className="context-required-asterisk">*</span></label>
                                    <input type="text" value={name} readOnly={isReadOnly} onChange={(e) => { setName(e.target.value); if (errors.name) setErrors({ ...errors, name: undefined }); }} className={`editor-input ${errors.name ? 'error' : ''}`} placeholder="e.g., Forest Ambience" disabled={isUploading || isReadOnly} />
                                    {errors.name && <div className="editor-error-message">{errors.name}</div>}
                                </div>

                                <div className="context-field-group">
                                    <label className="editor-label">Description</label>
                                    <textarea value={description} readOnly={isReadOnly} onChange={(e) => setDescription(e.target.value)} className="editor-textarea" placeholder="Brief description of this audio track" rows={2} disabled={isUploading || isReadOnly} />
                                </div>

                                <div className="context-field-group">
                                    <label className="editor-label">Audio File <span className="context-required-asterisk">*</span></label>
                                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                        <input type="text" value={filename} readOnly={isReadOnly} onChange={(e) => { setFilename(e.target.value); if (errors.filename) setErrors({ ...errors, filename: undefined }); }} className={`editor-input context-mono-input ${errors.filename ? 'error' : ''}`} placeholder="forest_birds.ogg" style={{ flex: 1 }} disabled={isUploading || isReadOnly} />
                                        {!isReadOnly && (
                                            <button type="button" className="editor-button editor-button-cancel" onClick={() => audioInputRef.current?.click()} disabled={isUploading} style={{ fontSize: '0.7rem', padding: '4px 10px', minHeight: '28px', whiteSpace: 'nowrap' }}>
                                                {isUploading ? '⏳' : '📁 Upload'}
                                            </button>
                                        )}
                                    </div>
                                    <input ref={audioInputRef} type="file" accept=".ogg,.mp3,.wav,.flac,audio/*" hidden onChange={(e) => {
                                        if (e.target.files?.[0]) {
                                            handleAudioFileSelected(e.target.files[0]);
                                        }
                                        e.target.value = '';
                                    }} disabled={isUploading || isReadOnly} />
                                    {errors.filename && <div className="editor-error-message">{errors.filename}</div>}
                                    <div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px' }}>
                                        Supports .ogg, .mp3, .wav, .flac. Drag & drop or upload stores the file; or type an existing filename manually.
                                    </div>
                                </div>

                                {previewUrl && (
                                    <div className="context-field-group">
                                        <label className="editor-label editor-label-small">Preview</label>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <button type="button" onClick={handleTogglePreview} className={`editor-button ${isPreviewPlaying ? 'editor-button-save' : 'editor-button-cancel'}`} style={{ fontSize: '0.75rem', padding: '4px 14px', minHeight: '28px' }}>
                                                {isPreviewPlaying ? '⏹' : '▶'}
                                            </button>
                                            <span style={{ fontSize: '0.65rem', opacity: 0.6 }}>
                                                {isPreviewPlaying ? 'Playing...' : 'Click to preview at current volume & loop settings'}
                                            </span>
                                        </div>
                                    </div>
                                )}

                                {/* Category & Priority */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Category & Priority</span>
                                    <div className="context-field-group">
                                        <label className="editor-label editor-label-small">Category</label>
                                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                            {AUDIO_CATEGORIES.map(cat => (
                                                <button key={cat.value} type="button" onClick={() => setAudioCategory(cat.value)} className={`editor-button ${audioCategory === cat.value ? 'editor-button-save' : 'editor-button-cancel'}`} style={{ fontSize: '0.75rem', padding: '4px 12px', minHeight: '28px' }} disabled={isUploading || isReadOnly}>
                                                    {cat.icon} {cat.label}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                    <div className="context-field-group">
                                        <label className="editor-label editor-label-small">Priority</label>
                                        <input type="number" step="1" min="0" value={priority} readOnly={isReadOnly} onChange={(e) => setPriority(Math.max(0, Number(e.target.value) || 0))} className="editor-input context-input-small" disabled={isUploading || isReadOnly} />
                                        <div className="context-field-hint">Higher priority tracks override lower ones when multiple are active.</div>
                                    </div>
                                </div>

                                {/* Playback */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Playback</span>
                                    <div className="context-field-group">
                                        <label className="editor-checkbox-label">
                                            <input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} className="editor-checkbox-input" disabled={isUploading || isReadOnly} />
                                            <span>Loop</span>
                                        </label>
                                    </div>
                                    <div className="context-field-group">
                                        <label className="editor-checkbox-label">
                                            <input type="checkbox" checked={playableByParticipants} onChange={(e) => setPlayableByParticipants(e.target.checked)} className="editor-checkbox-input" disabled={isUploading || isReadOnly} />
                                            <span>Playable by Participants</span>
                                        </label>
                                        <div style={{ fontSize: '0.65rem', opacity: 0.6, marginTop: '4px', marginLeft: '26px' }}>
                                            When enabled, AI participants can trigger this track via their messages.
                                        </div>
                                    </div>
                                    <div className="context-field-group">
                                        <label className="editor-label editor-label-small">Volume</label>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <input type="range" min="0" max="1" step="0.05" value={volume} onChange={(e) => setVolume(Number(e.target.value))} style={{ flex: 1 }} disabled={isUploading || isReadOnly} />
                                            <span style={{ fontSize: '0.75rem', minWidth: '36px', textAlign: 'right' }}>{Math.round(volume * 100)}%</span>
                                        </div>
                                    </div>
                                    <div style={{ display: 'flex', gap: '12px' }}>
                                        <div className="context-field-group" style={{ flex: 1 }}>
                                            <label className="editor-label editor-label-small">Start Fade (ms)</label>
                                            <input type="number" step="100" min="0" value={startFadeDurationMs} readOnly={isReadOnly} onChange={(e) => setStartFadeDurationMs(Math.max(0, Number(e.target.value) || 0))} className="editor-input context-input-small" disabled={isUploading || isReadOnly} />
                                            <div className="context-field-hint">Fade-in duration when track activates.</div>
                                        </div>
                                        <div className="context-field-group" style={{ flex: 1 }}>
                                            <label className="editor-label editor-label-small">End Fade (ms)</label>
                                            <input type="number" step="100" min="0" value={endFadeDurationMs} readOnly={isReadOnly} onChange={(e) => setEndFadeDurationMs(Math.max(0, Number(e.target.value) || 0))} className="editor-input context-input-small" disabled={isUploading || isReadOnly} />
                                            <div className="context-field-hint">Fade-out duration when track deactivates.</div>
                                        </div>
                                    </div>
                                </div>
                            </>
                        )}

                        {/* ─── DETECTION TAB ─── */}
                        {activeTab === 'detection' && (
                            <fieldset disabled={isReadOnly} style={{ margin: 0, border: 'none', background: 'transparent', padding: 0 }}>
                                <div className="editor-section" style={{ margin: 0, border: 'none', background: 'transparent', padding: 0 }}>
                                    <RegularExpressionTriggerEditor
                                        label="Activation"
                                        description="Track activates when a message matches any trigger. Leave empty to rely on bindings only."
                                        triggers={regexActivationTriggers}
                                        onChange={setRegexActivationTriggers}
                                        error={errors.regex}
                                        placeholder="/enters? (the )?forest/i"
                                        isReadOnly={isReadOnly}
                                    />
                                    <RegularExpressionTriggerEditor
                                        label="Deactivation"
                                        description="Track deactivates when a message matches any trigger."
                                        triggers={regexDeactivationTriggers}
                                        onChange={setRegexDeactivationTriggers}
                                        error={errors.deactivationRegex}
                                        placeholder="/leaves? (the )?forest/i"
                                        isReadOnly={isReadOnly}
                                    />
                                    <RegularExpressionTriggerEditor
                                        label="Exclusion Activation"
                                        description="Overrides activation when matched (e.g., 'forest' activates but 'dream forest' excludes)."
                                        triggers={regexExclusionActivationTriggers}
                                        onChange={setRegexExclusionActivationTriggers}
                                        error={errors.exclusionActivationRegex}
                                        placeholder="/dream forest|memory of forest/i"
                                        isReadOnly={isReadOnly}
                                    />
                                    <RegularExpressionTriggerEditor
                                        label="Exclusion Deactivation"
                                        description="When the exclusion stops being active."
                                        triggers={regexExclusionDeactivationTriggers}
                                        onChange={setRegexExclusionDeactivationTriggers}
                                        error={errors.exclusionDeactivationRegex}
                                        placeholder="/wake up|snap out of dream/i"
                                        isReadOnly={isReadOnly}
                                    />
                                </div>
                            </fieldset>
                        )}

                        {/* ─── BINDINGS TAB ─── */}
                        {activeTab === 'bindings' && (
                            <>
                                {/* Location Bindings */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Location Bindings</span>
                                    <div className="context-field-group">
                                        <div className="context-binding-hint">Track activates when any of these locations are active. Empty = no location restriction.</div>
                                        <EntitySelectList
                                            label="Bound Locations"
                                            items={allLocations}
                                            selectedIds={locationIdBindings}
                                            onToggle={(id) => {
                                                if (locationIdBindings.includes(id)) {
                                                    setlocationIdBindings(prev => prev.filter(lid => lid !== id));
                                                } else {
                                                    setlocationIdBindings(prev => [...prev, id]);
                                                }
                                            }}
                                            searchQuery={locBindSearch}
                                            onSearchChange={setLocBindSearch}
                                            disabled={isUploading || isReadOnly}
                                        />
                                    </div>
                                </div>

                                {/* Event Bindings */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Event Bindings</span>
                                    <div className="context-field-group">
                                        <div className="context-binding-hint">Track activates when any of these events are active. Empty = no event restriction.</div>
                                        <EntitySelectList
                                            label="Bound Events"
                                            items={allEvents}
                                            selectedIds={eventIdBindings}
                                            onToggle={(id) => {
                                                if (eventIdBindings.includes(id)) {
                                                    seteventIdBindings(prev => prev.filter(eid => eid !== id));
                                                } else {
                                                    seteventIdBindings(prev => [...prev, id]);
                                                }
                                            }}
                                            searchQuery={eventBindSearch}
                                            onSearchChange={setEventBindSearch}
                                            disabled={isUploading || isReadOnly}
                                        />
                                    </div>
                                </div>

                                {/* Transport Bindings */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Transport Bindings</span>
                                    <div className="context-field-group">
                                        <div className="context-binding-hint">Track activates when any of these transports are active. Empty = no transport restriction.</div>
                                        <EntitySelectList
                                            label="Bound Transports"
                                            items={allTransports}
                                            selectedIds={transportIdBindings}
                                            onToggle={(id) => {
                                                if (transportIdBindings.includes(id)) {
                                                    settransportIdBindings(prev => prev.filter(tid => tid !== id));
                                                } else {
                                                    settransportIdBindings(prev => [...prev, id]);
                                                }
                                            }}
                                            searchQuery={transportBindSearch}
                                            onSearchChange={setTransportBindSearch}
                                            disabled={isUploading || isReadOnly}
                                        />
                                    </div>
                                </div>

                                {/* Context Bindings */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Context Bindings</span>
                                    <div className="context-field-group">
                                        <div className="context-binding-hint">Track activates when any of these contexts are active. Empty = no context restriction.</div>
                                        <EntitySelectList
                                            label="Bound Contexts"
                                            items={allContexts}
                                            selectedIds={contextIdBindings}
                                            onToggle={(id) => {
                                                if (contextIdBindings.includes(id)) {
                                                    setcontextIdBindings(prev => prev.filter(cid => cid !== id));
                                                } else {
                                                    setcontextIdBindings(prev => [...prev, id]);
                                                }
                                            }}
                                            searchQuery={ctxBindSearch}
                                            onSearchChange={setCtxBindSearch}
                                            disabled={isUploading || isReadOnly}
                                        />
                                    </div>
                                </div>

                                {/* Character Bindings */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Character Bindings</span>
                                    <div className="context-field-group">
                                        <div className="context-binding-hint">Track only plays when these characters are present. Empty = plays for all characters.</div>
                                        <EntitySelectList
                                            label="Bound Characters"
                                            items={allCharacters}
                                            selectedIds={characterIdBindings}
                                            onToggle={(id) => {
                                                if (characterIdBindings.includes(id)) {
                                                    setcharacterIdBindings(prev => prev.filter(cid => cid !== id));
                                                } else {
                                                    setcharacterIdBindings(prev => [...prev, id]);
                                                }
                                            }}
                                            searchQuery={charBindSearch}
                                            onSearchChange={setCharBindSearch}
                                            disabled={isUploading || isReadOnly}
                                        />
                                    </div>
                                </div>
                            </>
                        )}
                    </div>
                </FileDropArea>
            </div>
        </div>
    );
}