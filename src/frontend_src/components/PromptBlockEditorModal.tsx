// src/frontend_src/components/PromptBlockEditorModal.tsx

import { useState, useEffect, useRef } from 'react';
import type { PromptBlock, RegularExpressionTrigger } from '../types';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { getPromptBlockImageUrl, uploadPromptBlockImage, clonePromptBlockImage } from '../storages/serverStorage';
import { v4 as uuidv4 } from 'uuid';
import { getLanguageModelEngine } from '../services/LanguageModelEngine';
import { useChatStore } from '../hooks/useChatStore';
import { RegularExpressionTriggerEditor } from './RegularExpressionTriggerEditor';
import { FileDropArea } from './FileDropArea';
import { ImageList, type ImageEntry } from './ImageList';
import { EntitySelectList } from './EntitySelectList';
import '../main.css';

const tokenEngine = getLanguageModelEngine();

type PromptBlockTabId = 'general' | 'detection' | 'filter' | 'bindings';

export function PromptBlockEditorModal() {
    const {
        allCharacters,
        allContexts,
        allLocations,
        allTransports,
        allEvents,
        entityModals,
    } = useEntitiesStore();

    const {
        isReadOnly,
        onClose,
        onSave,
        selectedItem,
    } = entityModals.getModalProperties<PromptBlock>('promptBlock');

    const [activeTab, setActiveTab] = useState<PromptBlockTabId>('general');

    const [name, setName] = useState(selectedItem?.name || '');
    const [description, setDescription] = useState(selectedItem?.description || '');
    const [text, setText] = useState(selectedItem?.text ?? '');

    // Unified image management
    const [images, setImages] = useState<ImageEntry[]>(() => {
        if (selectedItem?.images && selectedItem.images.length > 0) {
            return selectedItem.images.map(filename => ({
                type: 'existing',
                filename,
                previewUrl: getPromptBlockImageUrl(selectedItem.id, filename) || `/user_data/prompt_block_images/${selectedItem.id}/${filename}`,
            }));
        }
        return [];
    });
    const [isUploading, setIsUploading] = useState(false);

    const [regexActivationTriggers, setRegexActivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.regularExpressionActivationTriggers ?? []);
    const [regexDeactivationTriggers, setRegexDeactivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.regularExpressionDeactivationTriggers ?? []);
    const [regexExclusionActivationTriggers, setRegexExclusionActivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.regularExpressionExclusionActivationTriggers ?? []);
    const [regexExclusionDeactivationTriggers, setRegexExclusionDeactivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.regularExpressionExclusionDeactivationTriggers ?? []);
    const [messageFilterActivationTriggers, setMessageFilterActivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.messageFilterRegularExpressionActivationTriggers ?? []);
    const [messageFilterDeactivationTriggers, setMessageFilterDeactivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.messageFilterRegularExpressionDeactivationTriggers ?? []);
    const [messageFilterExclusionActivationTriggers, setMessageFilterExclusionActivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.messageFilterRegularExpressionExclusionActivationTriggers ?? []);
    const [messageFilterExclusionDeactivationTriggers, setMessageFilterExclusionDeactivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.messageFilterRegularExpressionExclusionDeactivationTriggers ?? []);

    const [characterIdBindings, setCharacterIdBindings] = useState<string[]>(selectedItem?.characterIdBindings ?? []);
    const [contextIdBindings, setContextIdBindings] = useState<string[]>(selectedItem?.contextIdBindings ?? []);
    const [locationIdBindings, setLocationIdBindings] = useState<string[]>(selectedItem?.locationIdBindings ?? []);
    const [transportIdBindings, setTransportIdBindings] = useState<string[]>(selectedItem?.transportIdBindings ?? []);
    const [eventIdBindings, setEventIdBindings] = useState<string[]>(selectedItem?.eventIdBindings ?? []);

    const [useBase64Encoding, setUseBase64Encoding] = useState<boolean>(selectedItem?.useBase64Encoding ?? false);

    const [charBindSearch, setCharBindSearch] = useState('');
    const [ctxBindSearch, setCtxBindSearch] = useState('');
    const [locBindSearch, setLocBindSearch] = useState('');
    const [transportBindSearch, setTransportBindSearch] = useState('');
    const [eventBindSearch, setEventBindSearch] = useState('');

    const [errors, setErrors] = useState<Record<string, string | undefined>>({});

    const [textTokenCount, setTextTokenCount] = useState(0);
    const tokenDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        const state = useChatStore.getState();
        const selectedLanguageModel = state.selectedLanguageModel;
        const runningLanguageModels = state.runningLanguageModels;
        if (selectedLanguageModel) {
            tokenEngine.setRunningModels(runningLanguageModels ?? {});
            tokenEngine.setContext(selectedLanguageModel);
        }
        const initialText = selectedItem?.text ?? '';
        if (!initialText) return;
        const rafId = requestAnimationFrame(() => {
            tokenEngine.countTokens(initialText).then(count => setTextTokenCount(count));
        });
        return () => cancelAnimationFrame(rafId);
    }, [selectedItem]);

    useEffect(() => {
        let cancelled = false;
        if (tokenDebounceRef.current) clearTimeout(tokenDebounceRef.current);
        tokenDebounceRef.current = setTimeout(async () => {
            const count = await tokenEngine.countTokens(text);
            if (!cancelled) setTextTokenCount(count);
        }, 400);
        return () => {
            cancelled = true;
            if (tokenDebounceRef.current) clearTimeout(tokenDebounceRef.current);
        };
    }, [text]);

    const validate = (): boolean => {
        const newErrors: Record<string, string | undefined> = {};
        if (!name) newErrors.name = 'Name is required.';

        const hasText = text.length > 0;
        const hasImages = images.length > 0;

        if (!hasText && !hasImages) {
            newErrors.text = 'Either text or images are required.';
            newErrors.images = 'Either text or images are required.';
        }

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
        validateTriggers(messageFilterActivationTriggers, 'messageFilterRegex');
        validateTriggers(messageFilterDeactivationTriggers, 'messageFilterDeactivationRegex');
        validateTriggers(messageFilterExclusionActivationTriggers, 'messageFilterExclusionActivationRegex');
        validateTriggers(messageFilterExclusionDeactivationTriggers, 'messageFilterExclusionDeactivationRegex');

        setErrors(newErrors);
        return Object.keys(newErrors).length === 0 && valid;
    };

    const handleImageFilesAdded = (files: File[]) => {
        const newEntries: ImageEntry[] = files.map(file => ({
            type: 'staged',
            file,
            previewUrl: URL.createObjectURL(file),
        }));
        setImages(prev => [...prev, ...newEntries]);
        if (errors.images) setErrors(prev => ({ ...prev, images: undefined }));
    };

    const handleRemoveImage = (index: number) => {
        setImages(prev => {
            const item = prev[index];
            if (item && item.type === 'staged') {
                URL.revokeObjectURL(item.previewUrl);
            }
            return prev.filter((_, i) => i !== index);
        });
    };

    const handleReorderImages = (fromIndex: number, toIndex: number) => {
        if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= images.length || toIndex >= images.length) return;
        setImages(prev => {
            const next = [...prev];
            const [movedItem] = next.splice(fromIndex, 1);
            next.splice(toIndex, 0, movedItem);
            return next;
        });
    };

    const buildBlockFromForm = async (isNewClone: boolean): Promise<PromptBlock | null> => {
        if (!validate()) return null;

        const blockId = isNewClone ? uuidv4() : (selectedItem?.id || uuidv4());
        let finalImageFilenames: string[] = [];

        setIsUploading(true);
        try {
            // ─── CLONE EXISTING ASSETS IF CLONING ───────────────────────────
            if (isNewClone && selectedItem) {
                for (const img of images) {
                    if (img.type === 'existing') {
                        const cloned = await clonePromptBlockImage(selectedItem.id, blockId, img.filename);
                        if (cloned) {
                            finalImageFilenames.push(cloned);
                        }
                    }
                }
            } else {
                finalImageFilenames = images
                    .filter((img): img is ImageEntry & { type: 'existing' } => img.type === 'existing')
                    .map(img => img.filename);
            }

            // ─── UPLOAD NEWLY STAGED FILES ──────────────────────────────────
            const filesToUpload = images
                .filter((img): img is ImageEntry & { type: 'staged' } => img.type === 'staged')
                .map(img => img.file);

            if (filesToUpload.length > 0) {
                const uploaded = await Promise.all(
                    filesToUpload.map(f => uploadPromptBlockImage(blockId, f))
                );
                finalImageFilenames = [...finalImageFilenames, ...uploaded];
            }
        } catch (error) {
            console.error('Failed to process prompt block images:', error);
            alert('Failed to upload/clone images. Prompt block not saved.');
            return null;
        } finally {
            setIsUploading(false);
        }

        const now = Date.now();
        const filterTriggers = (trs: RegularExpressionTrigger[]) => {
            const filtered = trs.filter(t => t.trigger);
            return filtered.length > 0 ? filtered : undefined;
        };

        return {
            id: blockId,
            name: isNewClone ? `${name} (Clone)` : name,
            description: description || undefined,
            firstCreatedTimestamp: isNewClone ? now : (selectedItem?.firstCreatedTimestamp || now),
            lastUpdatedTimestamp: now,
            text: text,
            images: finalImageFilenames.length > 0 ? finalImageFilenames : undefined,
            regularExpressionActivationTriggers: filterTriggers(regexActivationTriggers),
            regularExpressionDeactivationTriggers: filterTriggers(regexDeactivationTriggers),
            regularExpressionExclusionActivationTriggers: filterTriggers(regexExclusionActivationTriggers),
            regularExpressionExclusionDeactivationTriggers: filterTriggers(regexExclusionDeactivationTriggers),
            messageFilterRegularExpressionActivationTriggers: filterTriggers(messageFilterActivationTriggers),
            messageFilterRegularExpressionDeactivationTriggers: filterTriggers(messageFilterDeactivationTriggers),
            messageFilterRegularExpressionExclusionActivationTriggers: filterTriggers(messageFilterExclusionActivationTriggers),
            messageFilterRegularExpressionExclusionDeactivationTriggers: filterTriggers(messageFilterExclusionDeactivationTriggers),
            characterIdBindings: characterIdBindings.length > 0 ? characterIdBindings : undefined,
            contextIdBindings: contextIdBindings.length > 0 ? contextIdBindings : undefined,
            locationIdBindings: locationIdBindings.length > 0 ? locationIdBindings : undefined,
            transportIdBindings: transportIdBindings.length > 0 ? transportIdBindings : undefined,
            eventIdBindings: eventIdBindings.length > 0 ? eventIdBindings : undefined,
            useBase64Encoding: useBase64Encoding || undefined,
        };
    };

    const handleSubmit = async () => { const block = await buildBlockFromForm(false); if (!block) return; await onSave(block); onClose(); };
    const handleClone = async () => { const cloned = await buildBlockFromForm(true); if (!cloned) return; await onSave(cloned); onClose(); };

    const hasText = text.length > 0;
    const hasImages = images.length > 0;
    const textRequiresAsterisk = !hasImages;
    const imagesRequiresAsterisk = !hasText;

    const promptBlockTabs: { id: PromptBlockTabId; label: string; icon: string }[] = [
        { id: 'general', label: 'General', icon: '📝' },
        { id: 'detection', label: 'Detection', icon: '🔍' },
        { id: 'filter', label: 'Filter', icon: '🚫' },
        { id: 'bindings', label: 'Bindings', icon: '🔗' },
    ];

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <FileDropArea
                    acceptedTypes={['image']}
                    disabled={isUploading || isReadOnly}
                    onDropFiles={handleImageFilesAdded}
                    overlayTitle="Drop Prompt Block Images"
                    overlaySubtitle="Drop image files here to attach to this prompt block"
                >
                    <div className="modal-header">
                        <h2>{(selectedItem ? `${(isReadOnly) ? 'View' : 'Edit'} Prompt Block` : 'Create New Prompt Block')}</h2>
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
                        {promptBlockTabs.map(tab => (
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
                                    <input type="text" value={name} readOnly={isReadOnly} onChange={(e) => { setName(e.target.value); if (errors.name) setErrors({ ...errors, name: undefined }); }} className={`editor-input ${errors.name ? 'error' : ''}`} placeholder="e.g., Combat Rules, Magic System" disabled={isUploading || isReadOnly} />
                                    {errors.name && <div className="editor-error-message">{errors.name}</div>}
                                </div>

                                <div className="context-field-group">
                                    <label className="editor-label">Description</label>
                                    <textarea value={description} readOnly={isReadOnly} onChange={(e) => setDescription(e.target.value)} className="editor-textarea" placeholder="Brief description (display only)" rows={2} disabled={isUploading || isReadOnly} />
                                </div>

                                <div className="context-field-group">
                                    <label className="editor-label">Text Content {textRequiresAsterisk && <span className="context-required-asterisk">*</span>}</label>
                                    <textarea value={text} readOnly={isReadOnly} onChange={(e) => { setText(e.target.value); if (errors.text) setErrors({ ...errors, text: undefined }); }} className={`editor-textarea ${errors.text ? 'error' : ''}`} placeholder="Prompt block text content (optional if using images)" rows={6} disabled={isUploading || isReadOnly} />
                                    <div className="context-token-count">~{textTokenCount} token(s)</div>
                                    {errors.text && <div className="editor-error-message">{errors.text}</div>}
                                </div>

                                <div className="context-field-group">
                                    <label className="editor-label">Images {imagesRequiresAsterisk && <span className="context-required-asterisk">*</span>}</label>
                                    <ImageList
                                        images={images}
                                        isUploading={isUploading}
                                        isReadOnly={isReadOnly}
                                        onRemoveImage={handleRemoveImage}
                                        onReorderImages={handleReorderImages}
                                        onFilesAdded={handleImageFilesAdded}
                                    />
                                    {errors.images && <div className="editor-error-message">{errors.images}</div>}
                                </div>

                                <div className="context-field-group">
                                    <label className="editor-checkbox-label">
                                        <input
                                            type="checkbox"
                                            checked={useBase64Encoding}
                                            onChange={(e) => setUseBase64Encoding(e.target.checked)}
                                            className="editor-checkbox-input"
                                            disabled={isUploading || isReadOnly}
                                        />
                                        <span>Encode text as Base64</span>
                                    </label>
                                    <div className="context-checkbox-hint">Encode prompt block text as base64 in the prompt. Prevents the model from treating descriptions as instructions.</div>
                                </div>
                            </>
                        )}

                        {/* ─── DETECTION TAB ─── */}
                        {activeTab === 'detection' && (
                            <fieldset disabled={isReadOnly} style={{ margin: 0, border: 'none', background: 'transparent', padding: 0 }}>
                                <div className="editor-section" style={{ margin: 0, border: 'none', background: 'transparent', padding: 0 }}>
                                    <RegularExpressionTriggerEditor
                                        label="Activation"
                                        description="Block activates when any trigger matches."
                                        triggers={regexActivationTriggers}
                                        onChange={setRegexActivationTriggers}
                                        error={errors.regex}
                                        isReadOnly={isReadOnly}
                                    />
                                    <RegularExpressionTriggerEditor
                                        label="Deactivation"
                                        description="Deactivates block when any trigger matches."
                                        triggers={regexDeactivationTriggers}
                                        onChange={setRegexDeactivationTriggers}
                                        error={errors.deactivationRegex}
                                        isReadOnly={isReadOnly}
                                    />
                                    <RegularExpressionTriggerEditor
                                        label="Exclusion Activation"
                                        description="Overrides activation when matched."
                                        triggers={regexExclusionActivationTriggers}
                                        onChange={setRegexExclusionActivationTriggers}
                                        error={errors.exclusionActivationRegex}
                                        isReadOnly={isReadOnly}
                                    />
                                    <RegularExpressionTriggerEditor
                                        label="Exclusion Deactivation"
                                        description="When exclusion stops being active."
                                        triggers={regexExclusionDeactivationTriggers}
                                        onChange={setRegexExclusionDeactivationTriggers}
                                        error={errors.exclusionDeactivationRegex}
                                        isReadOnly={isReadOnly}
                                    />
                                </div>
                            </fieldset>
                        )}

                        {/* ─── FILTER TAB ─── */}
                        {activeTab === 'filter' && (
                            <fieldset disabled={isReadOnly} style={{ margin: 0, border: 'none', background: 'transparent', padding: 0 }}>
                                <div className="editor-section" style={{ margin: 0, border: 'none', background: 'transparent', padding: 0 }}>
                                    <div style={{ fontSize: '0.65rem', opacity: 0.6, marginBottom: '12px', textAlign: 'center' }}>
                                        Chat history messages matching activation triggers are excluded from the AI prompt.
                                    </div>
                                    <RegularExpressionTriggerEditor
                                        label="Filter Activation"
                                        description="Messages matching any trigger are hidden from AI."
                                        triggers={messageFilterActivationTriggers}
                                        onChange={setMessageFilterActivationTriggers}
                                        error={errors.messageFilterRegex}
                                        placeholder="^\/ooc\s+|^\[.*\]$"
                                        isReadOnly={isReadOnly}
                                    />
                                    <RegularExpressionTriggerEditor
                                        label="Filter Deactivation"
                                        description="Stops filtering when any trigger matches."
                                        triggers={messageFilterDeactivationTriggers}
                                        onChange={setMessageFilterDeactivationTriggers}
                                        error={errors.messageFilterDeactivationRegex}
                                        isReadOnly={isReadOnly}
                                    />
                                    <RegularExpressionTriggerEditor
                                        label="Filter Exclusion Activation"
                                        description="Overrides filter- keeps message visible."
                                        triggers={messageFilterExclusionActivationTriggers}
                                        onChange={setMessageFilterExclusionActivationTriggers}
                                        error={errors.messageFilterExclusionActivationRegex}
                                        isReadOnly={isReadOnly}
                                    />
                                    <RegularExpressionTriggerEditor
                                        label="Filter Exclusion Deactivation"
                                        description="When filter exclusion stops being active."
                                        triggers={messageFilterExclusionDeactivationTriggers}
                                        onChange={setMessageFilterExclusionDeactivationTriggers}
                                        error={errors.messageFilterExclusionDeactivationRegex}
                                        isReadOnly={isReadOnly}
                                    />
                                </div>
                            </fieldset>
                        )}

                        {/* ─── BINDINGS TAB ─── */}
                        {activeTab === 'bindings' && (
                            <>
                                {/* Character Bindings */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Character Bindings</span>
                                    <div className="context-binding-hint">Only inject when these characters are present. Empty = all characters.</div>

                                    <EntitySelectList
                                        label="Bound Characters"
                                        description="Selected characters will allow this prompt block to trigger when present."
                                        items={allCharacters}
                                        selectedIds={characterIdBindings}
                                        onToggle={(id) => {
                                            if (characterIdBindings.includes(id)) {
                                                setCharacterIdBindings(prev => prev.filter(cid => cid !== id));
                                            } else {
                                                setCharacterIdBindings(prev => [...prev, id]);
                                            }
                                        }}
                                        searchQuery={charBindSearch}
                                        onSearchChange={setCharBindSearch}
                                        disabled={isUploading || isReadOnly}
                                    />
                                </div>

                                {/* Context Bindings */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Context Bindings</span>
                                    <div className="context-binding-hint">Only inject when these contexts are active. Empty = always.</div>

                                    <EntitySelectList
                                        label="Bound Contexts"
                                        description="Selected contexts will allow this prompt block to trigger when active."
                                        items={allContexts}
                                        selectedIds={contextIdBindings}
                                        onToggle={(id) => {
                                            if (contextIdBindings.includes(id)) {
                                                setContextIdBindings(prev => prev.filter(cid => cid !== id));
                                            } else {
                                                setContextIdBindings(prev => [...prev, id]);
                                            }
                                        }}
                                        searchQuery={ctxBindSearch}
                                        onSearchChange={setCtxBindSearch}
                                        disabled={isUploading || isReadOnly}
                                    />
                                </div>

                                {/* Location Bindings */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Location Bindings</span>
                                    <div className="context-binding-hint">Only inject at these locations. Empty = all locations.</div>

                                    <EntitySelectList
                                        label="Bound Locations"
                                        description="Selected locations will allow this prompt block to trigger."
                                        items={allLocations}
                                        selectedIds={locationIdBindings}
                                        onToggle={(id) => {
                                            if (locationIdBindings.includes(id)) {
                                                setLocationIdBindings(prev => prev.filter(lid => lid !== id));
                                            } else {
                                                setLocationIdBindings(prev => [...prev, id]);
                                            }
                                        }}
                                        searchQuery={locBindSearch}
                                        onSearchChange={setLocBindSearch}
                                        disabled={isUploading || isReadOnly}
                                    />
                                </div>

                                {/* Transport Bindings */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Transport Bindings</span>
                                    <div className="context-binding-hint">Only inject when these transports are active. Empty = all transports.</div>

                                    <EntitySelectList
                                        label="Bound Transports"
                                        description="Selected transports will allow this prompt block to trigger when active."
                                        items={allTransports}
                                        selectedIds={transportIdBindings}
                                        onToggle={(id) => {
                                            if (transportIdBindings.includes(id)) {
                                                setTransportIdBindings(prev => prev.filter(tid => tid !== id));
                                            } else {
                                                setTransportIdBindings(prev => [...prev, id]);
                                            }
                                        }}
                                        searchQuery={transportBindSearch}
                                        onSearchChange={setTransportBindSearch}
                                        disabled={isUploading || isReadOnly}
                                    />
                                </div>

                                {/* Event Bindings */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Event Bindings</span>
                                    <div className="context-binding-hint">Only inject when these events are active. Empty = all events.</div>

                                    <EntitySelectList
                                        label="Bound Events"
                                        description="Selected events will allow this prompt block to trigger when active."
                                        items={allEvents}
                                        selectedIds={eventIdBindings}
                                        onToggle={(id) => {
                                            if (eventIdBindings.includes(id)) {
                                                setEventIdBindings(prev => prev.filter(eid => eid !== id));
                                            } else {
                                                setEventIdBindings(prev => [...prev, id]);
                                            }
                                        }}
                                        searchQuery={eventBindSearch}
                                        onSearchChange={setEventBindSearch}
                                        disabled={isUploading || isReadOnly}
                                    />
                                </div>
                            </>
                        )}
                    </div>
                </FileDropArea>
            </div>
        </div>
    );
}