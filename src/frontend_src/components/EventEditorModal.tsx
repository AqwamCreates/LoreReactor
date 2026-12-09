// src/frontend_src/components/EventEditorModal.tsx

import { useState, useEffect, useRef } from 'react';
import type { Event, RegularExpressionTrigger, tool } from '../types';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { getEventImageUrl, uploadEventImage, cloneEventImage } from '../storages/serverStorage';
import { useChatStore } from '../hooks/useChatStore';
import { getLanguageModelEngine } from '../services/LanguageModelEngine';
import { defaultCharacterTools } from '../dictionaries/defaults';
import { v4 as uuidv4 } from 'uuid';
import { RegularExpressionTriggerEditor } from './RegularExpressionTriggerEditor';
import { FileDropArea } from './FileDropArea';
import { ImageList, type ImageEntry } from './ImageList';
import { EntitySelectList } from './EntitySelectList';
import '../main.css';

const tokenEngine = getLanguageModelEngine();

type EventTabId = 'general' | 'triggers' | 'bindings';

const ALL_TOOLS = Object.keys(defaultCharacterTools) as tool[];

export function EventEditorModal() {
    const {
        entityModals,
        allCharacters,
        allLocations,
        allTransports,
        allEvents,
    } = useEntitiesStore();

    const {
        isReadOnly,
        onClose,
        onSave,
        selectedItem,
    } = entityModals.getModalProperties<Event>('event');

    const [activeTab, setActiveTab] = useState<EventTabId>('general');

    const [name, setName] = useState(selectedItem?.name || '');
    const [description, setDescription] = useState(selectedItem?.description || '');
    const [text, setText] = useState(selectedItem?.text || '');

    const [images, setImages] = useState<ImageEntry[]>(() => {
        if (selectedItem?.images && selectedItem.images.length > 0) {
            return selectedItem.images.map(filename => ({
                type: 'existing',
                filename,
                previewUrl: getEventImageUrl(selectedItem.id, filename) || `/user_data/event_images/${selectedItem.id}/${filename}`,
            }));
        }
        return [];
    });

    const [isUploading, setIsUploading] = useState(false);

    const [eventIdBindings, setEventIdBindings] = useState<string[]>(
        selectedItem?.eventIdBindings ? [...selectedItem.eventIdBindings] : []
    );
    const [locationIdBindings, setLocationIdBindings] = useState<string[]>(
        selectedItem?.locationIdBindings ? [...selectedItem.locationIdBindings] : []
    );
    const [transportIdBindings, setTransportIdBindings] = useState<string[]>(
        selectedItem?.transportIdBindings ? [...selectedItem.transportIdBindings] : []
    );
    const [characterIdBindings, setCharacterIdBindings] = useState<string[]>(
        selectedItem?.characterIdBindings ? [...selectedItem.characterIdBindings] : []
    );

    const [inventoryChange, setInventoryChange] = useState<Record<string, any>>(
        selectedItem?.inventoryChange ? { ...selectedItem.inventoryChange } : {}
    );
    const [newItemKey, setNewItemKey] = useState('');
    const [newItemValue, setNewItemValue] = useState('');

    const [toolChange, setToolChange] = useState<Record<string, boolean>>(
        selectedItem?.toolChange ? { ...selectedItem.toolChange } : {}
    );
    const [toolSearch, setToolSearch] = useState('');

    const [physicalKeyChange, setPhysicalKeyChange] = useState<Record<string, boolean>>(
        selectedItem?.physicalKeyChange ? { ...selectedItem.physicalKeyChange } : {}
    );
    const [newPhysicalKeyId, setNewPhysicalKeyId] = useState('');
    const [newPhysicalKeyAction, setNewPhysicalKeyAction] = useState<'true' | 'false'>('true');

    const [remoteKeyChange, setRemoteKeyChange] = useState<Record<string, boolean>>(
        selectedItem?.remoteKeyChange ? { ...selectedItem.remoteKeyChange } : {}
    );
    const [newRemoteKeyId, setNewRemoteKeyId] = useState('');
    const [newRemoteKeyAction, setNewRemoteKeyAction] = useState<'true' | 'false'>('true');

    const [regexActivationTriggers, setRegexActivationTriggers] = useState<RegularExpressionTrigger[]>(
        selectedItem?.regularExpressionActivationTriggers ?? []
    );
    const [regexDeactivationTriggers, setRegexDeactivationTriggers] = useState<RegularExpressionTrigger[]>(
        selectedItem?.regularExpressionDeactivationTriggers ?? []
    );
    const [regexExclusionActivationTriggers, setRegexExclusionActivationTriggers] = useState<RegularExpressionTrigger[]>(
        selectedItem?.regularExpressionExclusionActivationTriggers ?? []
    );
    const [regexExclusionDeactivationTriggers, setRegexExclusionDeactivationTriggers] = useState<RegularExpressionTrigger[]>(
        selectedItem?.regularExpressionExclusionDeactivationTriggers ?? []
    );

    const [eventBindSearch, setEventBindSearch] = useState('');
    const [locBindSearch, setLocBindSearch] = useState('');
    const [transportBindSearch, setTransportBindSearch] = useState('');
    const [charBindSearch, setCharBindSearch] = useState('');

    const [errors, setErrors] = useState<Record<string, string | undefined>>({});

    const [textNumberOfTokens, setTextNumberOfTokens] = useState(0);
    const tokenDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        const chatState = useChatStore.getState() as any;
        const entitiesState = useEntitiesStore.getState();
        const selectedLanguageModel = chatState.selectedLanguageModel;
        const runningLanguageModels = entitiesState.runningLanguageModels ?? chatState.runningLanguageModels;
        if (selectedLanguageModel) {
            tokenEngine.setRunningModels(runningLanguageModels ?? {});
            tokenEngine.setContext(selectedLanguageModel);
        }
        const initialText = selectedItem?.text || '';
        if (!initialText) return;
        const rafId = requestAnimationFrame(() => {
            tokenEngine.countTokens(initialText).then(count => setTextNumberOfTokens(count));
        });
        return () => cancelAnimationFrame(rafId);
    }, [selectedItem]);

    useEffect(() => {
        let cancelled = false;
        if (tokenDebounceRef.current) clearTimeout(tokenDebounceRef.current);
        tokenDebounceRef.current = setTimeout(async () => {
            const count = await tokenEngine.countTokens(text);
            if (!cancelled) setTextNumberOfTokens(count);
        }, 400);
        return () => {
            cancelled = true;
            if (tokenDebounceRef.current) clearTimeout(tokenDebounceRef.current);
        };
    }, [text]);

    const parseInventoryValue = (raw: string): string | number => {
        const trimmed = raw.trim();
        if (trimmed !== '' && !Number.isNaN(Number(trimmed))) {
            return Number(trimmed);
        }
        return raw;
    };

    const handleAddInventoryItem = () => {
        const key = newItemKey.trim();
        if (!key) return;
        setInventoryChange(prev => ({
            ...prev,
            [key]: parseInventoryValue(newItemValue),
        }));
        setNewItemKey('');
        setNewItemValue('');
    };

    const handleAddPhysicalKeyChange = () => {
        const keyId = newPhysicalKeyId.trim();
        if (!keyId) return;
        setPhysicalKeyChange(prev => ({
            ...prev,
            [keyId]: newPhysicalKeyAction === 'true',
        }));
        setNewPhysicalKeyId('');
    };

    const handleAddRemoteKeyChange = () => {
        const keyId = newRemoteKeyId.trim();
        if (!keyId) return;
        setRemoteKeyChange(prev => ({
            ...prev,
            [keyId]: newRemoteKeyAction === 'true',
        }));
        setNewRemoteKeyId('');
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

    const validate = (): boolean => {
        const newErrors: Record<string, string | undefined> = {};
        if (!name.trim()) {
            newErrors.name = 'Name is required.';
        }

        let valid = true;
        const validateTriggers = (trs: RegularExpressionTrigger[], key: string) => {
            for (let i = 0; i < trs.length; i++) {
                if (trs[i].trigger) {
                    try {
                        new RegExp(trs[i].trigger);
                    } catch {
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

    const buildEventFromForm = async (isNewClone: boolean): Promise<Event | null> => {
        if (!validate()) return null;

        const eventId = isNewClone ? uuidv4() : (selectedItem?.id || uuidv4());

        let finalImageFilenames: string[] = [];

        setIsUploading(true);
        try {
            // ─── CLONE EXISTING ASSETS IF CLONING ───────────────────────────
            if (isNewClone && selectedItem) {
                for (const img of images) {
                    if (img.type === 'existing') {
                        const cloned = await cloneEventImage(selectedItem.id, eventId, img.filename);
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
                const uploadedFilenames = await Promise.all(
                    filesToUpload.map(file => uploadEventImage(eventId, file))
                );
                finalImageFilenames = [...finalImageFilenames, ...uploadedFilenames];
            }
        } catch (error) {
            console.error('Failed to process event images:', error);
            alert('Failed to upload/clone images. Event not saved.');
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
            id: eventId,
            name: isNewClone ? `${name} (Clone)` : name,
            description: description || undefined,
            text: text || undefined,
            images: finalImageFilenames.length > 0 ? finalImageFilenames : undefined,
            eventIdBindings: eventIdBindings.length > 0 ? eventIdBindings : [],
            locationIdBindings: locationIdBindings.length > 0 ? locationIdBindings : [],
            transportIdBindings: transportIdBindings.length > 0 ? transportIdBindings : [],
            characterIdBindings: characterIdBindings.length > 0 ? characterIdBindings : [],
            inventoryChange: Object.keys(inventoryChange).length > 0 ? inventoryChange : {},
            toolChange: Object.keys(toolChange).length > 0 ? toolChange : {},
            physicalKeyChange: Object.keys(physicalKeyChange).length > 0 ? physicalKeyChange : {},
            remoteKeyChange: Object.keys(remoteKeyChange).length > 0 ? remoteKeyChange : {},
            regularExpressionActivationTriggers: filterTriggers(regexActivationTriggers),
            regularExpressionDeactivationTriggers: filterTriggers(regexDeactivationTriggers),
            regularExpressionExclusionActivationTriggers: filterTriggers(regexExclusionActivationTriggers),
            regularExpressionExclusionDeactivationTriggers: filterTriggers(regexExclusionDeactivationTriggers),
            firstCreatedTimestamp: isNewClone ? now : (selectedItem?.firstCreatedTimestamp || now),
            lastUpdatedTimestamp: now,
        };
    };

    const handleSubmit = async () => {
        const eventEntity = await buildEventFromForm(false);
        if (!eventEntity) return;
        await onSave(eventEntity);
        onClose();
    };

    const handleClone = async () => {
        const cloned = await buildEventFromForm(true);
        if (!cloned) return;
        await onSave(cloned);
        onClose();
    };

    const availableEventsForBinding = allEvents.filter(e => e.id !== selectedItem?.id);

    const filteredTools = ALL_TOOLS.filter(t =>
        !toolSearch.trim() || t.toLowerCase().includes(toolSearch.trim().toLowerCase())
    );

    const eventTabs: { id: EventTabId; label: string; icon: string }[] = [
        { id: 'general', label: 'General', icon: '📝' },
        { id: 'triggers', label: 'Triggers', icon: '⚡' },
        { id: 'bindings', label: 'Bindings', icon: '🔗' },
    ];

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <FileDropArea
                    acceptedTypes={['image']}
                    disabled={isUploading || isReadOnly}
                    onDropFiles={handleImageFilesAdded}
                    overlayTitle="Drop Event Images"
                    overlaySubtitle="Drop image files here to attach to this event"
                >
                    <div className="modal-header">
                        <h2>{selectedItem ? `${isReadOnly ? 'View' : 'Edit'} Event` : 'Create New Event'}</h2>
                        <div className="editor-modal-actions">
                            <button type="button" className="editor-button editor-button-cancel" onClick={onClose} disabled={isUploading}>
                                {isReadOnly ? 'Close' : 'Cancel'}
                            </button>
                            {!isReadOnly && selectedItem && (
                                <button type="button" className="editor-button editor-button-cancel" onClick={handleClone} disabled={isUploading}>
                                    Clone
                                </button>
                            )}
                            {!isReadOnly && (
                                <button type="button" className="editor-button editor-button-save" onClick={handleSubmit} disabled={isUploading}>
                                    {isUploading ? 'Saving...' : 'Save'}
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Tab Bar */}
                    <div className="entity-tab-bar" style={{ padding: '0 20px', marginBottom: 0, borderBottom: '1px solid var(--border)', background: 'var(--social-bg)' }}>
                        {eventTabs.map(tab => (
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
                        <fieldset disabled={isReadOnly} style={{ margin: 0, border: 'none', background: 'transparent', padding: 0, minWidth: 0 }}>
                            {/* ─── GENERAL TAB ─── */}
                            {activeTab === 'general' && (
                                <>
                                    <div className="context-field-group">
                                        <label className="editor-label">Name <span className="context-required-asterisk">*</span></label>
                                        <input
                                            type="text"
                                            value={name}
                                            readOnly={isReadOnly}
                                            onChange={(e) => {
                                                setName(e.target.value);
                                                if (errors.name) setErrors(prev => ({ ...prev, name: undefined }));
                                            }}
                                            className={`editor-input ${errors.name ? 'error' : ''}`}
                                            placeholder="e.g., Ambush at the Bridge, Power Outage"
                                            disabled={isUploading || isReadOnly}
                                        />
                                        {errors.name && <div className="editor-error-message">{errors.name}</div>}
                                    </div>

                                    <div className="context-field-group">
                                        <label className="editor-label">Description</label>
                                        <textarea
                                            value={description}
                                            readOnly={isReadOnly}
                                            onChange={(e) => setDescription(e.target.value)}
                                            className="editor-textarea"
                                            placeholder="Brief description"
                                            rows={2}
                                            disabled={isUploading || isReadOnly}
                                        />
                                    </div>

                                    <div className="context-field-group">
                                        <label className="editor-label">Text</label>
                                        <textarea
                                            value={text}
                                            readOnly={isReadOnly}
                                            onChange={(e) => setText(e.target.value)}
                                            className="editor-textarea"
                                            placeholder="Informs the character what is going on when this event is triggered..."
                                            rows={5}
                                            disabled={isUploading || isReadOnly}
                                        />
                                        <div className="context-token-count">~{textNumberOfTokens} token(s)</div>
                                    </div>

                                    <div className="context-field-group">
                                        <label className="editor-label">Images</label>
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

                                    {/* Inventory Changes */}
                                    <div className="editor-section">
                                        <span className="editor-section-title">Inventory Changes ({Object.keys(inventoryChange).length})</span>
                                        <div className="context-binding-hint">
                                            Items added, modified, or updated in the character's inventory when this event triggers.
                                        </div>

                                        {Object.keys(inventoryChange).length > 0 && (
                                            <div className="context-character-binding-list" style={{ marginBottom: '8px' }}>
                                                {Object.entries(inventoryChange).map(([itemKey, itemVal]) => (
                                                    <div key={itemKey} className="context-character-binding-chip" style={{ gap: '6px' }}>
                                                        <span className="context-character-binding-name">{itemKey}</span>
                                                        <input
                                                            type="text"
                                                            value={String(itemVal)}
                                                            readOnly={isReadOnly}
                                                            onChange={(e) =>
                                                                setInventoryChange(prev => ({
                                                                    ...prev,
                                                                    [itemKey]: parseInventoryValue(e.target.value),
                                                                }))
                                                            }
                                                            className="editor-input"
                                                            style={{ width: '90px', padding: '2px 4px', fontSize: '0.75rem' }}
                                                            disabled={isUploading || isReadOnly}
                                                        />
                                                        {!isReadOnly && (
                                                            <button
                                                                type="button"
                                                                onClick={() =>
                                                                    setInventoryChange(prev => {
                                                                        const next = { ...prev };
                                                                        delete next[itemKey];
                                                                        return next;
                                                                    })
                                                                }
                                                                className="context-character-binding-remove"
                                                                title="Remove item change"
                                                                disabled={isUploading}
                                                            >
                                                                ×
                                                            </button>
                                                        )}
                                                    </div>
                                                ))}
                                            </div>
                                        )}

                                        {!isReadOnly && (
                                            <div className="editor-row" style={{ gap: '8px', alignItems: 'flex-end' }}>
                                                <div style={{ flex: 1 }}>
                                                    <label className="editor-label editor-label-small">Item Name</label>
                                                    <input
                                                        type="text"
                                                        value={newItemKey}
                                                        onChange={(e) => setNewItemKey(e.target.value)}
                                                        onKeyDown={(e) => {
                                                            if (e.key === 'Enter') {
                                                                e.preventDefault();
                                                                handleAddInventoryItem();
                                                            }
                                                        }}
                                                        className="editor-input context-input-small"
                                                        placeholder="e.g., Gold Coin, Rusty Key"
                                                        disabled={isUploading}
                                                    />
                                                </div>
                                                <div style={{ flex: 1 }}>
                                                    <label className="editor-label editor-label-small">Value / Quantity</label>
                                                    <input
                                                        type="text"
                                                        value={newItemValue}
                                                        onChange={(e) => setNewItemValue(e.target.value)}
                                                        onKeyDown={(e) => {
                                                            if (e.key === 'Enter') {
                                                                e.preventDefault();
                                                                handleAddInventoryItem();
                                                            }
                                                        }}
                                                        className="editor-input context-input-small"
                                                        placeholder="e.g., 1, -1, or description"
                                                        disabled={isUploading}
                                                    />
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={handleAddInventoryItem}
                                                    className="editor-button editor-button-save"
                                                    disabled={isUploading || !newItemKey.trim()}
                                                >
                                                    Add
                                                </button>
                                            </div>
                                        )}
                                    </div>

                                    {/* Tool Changes */}
                                    <div className="editor-section">
                                        <span className="editor-section-title">Tool Changes ({Object.keys(toolChange).length})</span>
                                        <div className="context-binding-hint">
                                            Enable or disable character tools when this event triggers. Tools set to "Keep Current" remain unchanged.
                                        </div>

                                        <div className="context-field-group" style={{ marginTop: '8px' }}>
                                            <input
                                                type="text"
                                                value={toolSearch}
                                                onChange={(e) => setToolSearch(e.target.value)}
                                                className="editor-input context-input-small"
                                                placeholder="Search tools..."
                                                style={{ marginBottom: '8px' }}
                                                disabled={isUploading}
                                            />
                                            <div style={{ maxHeight: '220px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '4px', paddingRight: '4px' }}>
                                                {filteredTools.map(toolName => {
                                                    const currentVal = toolName in toolChange ? (toolChange[toolName] ? 'true' : 'false') : 'unchanged';
                                                    return (
                                                        <div
                                                            key={toolName}
                                                            style={{
                                                                display: 'flex',
                                                                justifyContent: 'space-between',
                                                                alignItems: 'center',
                                                                padding: '4px 8px',
                                                                background: 'var(--social-bg)',
                                                                border: '1px solid var(--border)',
                                                                borderRadius: '4px',
                                                            }}
                                                        >
                                                            <span style={{ fontSize: '0.75rem', fontFamily: 'monospace' }}>{toolName}</span>
                                                            <select
                                                                className="editor-select"
                                                                style={{ width: '140px', padding: '2px 6px', fontSize: '0.75rem' }}
                                                                value={currentVal}
                                                                disabled={isUploading || isReadOnly}
                                                                onChange={(e) => {
                                                                    const val = e.target.value;
                                                                    setToolChange(prev => {
                                                                        const next = { ...prev };
                                                                        if (val === 'true') next[toolName] = true;
                                                                        else if (val === 'false') next[toolName] = false;
                                                                        else delete next[toolName];
                                                                        return next;
                                                                    });
                                                                }}
                                                            >
                                                                <option value="unchanged">Keep Current</option>
                                                                <option value="true">Enable</option>
                                                                <option value="false">Disable</option>
                                                            </select>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    </div>

                                    {/* Physical Key Changes */}
                                    <div className="editor-section">
                                        <span className="editor-section-title">Physical Key Changes ({Object.keys(physicalKeyChange).length})</span>
                                        <div className="context-binding-hint">
                                            Grant or revoke physical key IDs (used to lock/unlock locations or transports when nearby) when this event triggers.
                                        </div>

                                        {Object.keys(physicalKeyChange).length > 0 && (
                                            <div className="context-character-binding-list" style={{ marginBottom: '8px' }}>
                                                {Object.entries(physicalKeyChange).map(([keyId, shouldGrant]) => (
                                                    <div key={keyId} className="context-character-binding-chip" style={{ gap: '6px' }}>
                                                        <span className="context-character-binding-name" style={{ fontFamily: 'monospace' }}>{keyId}</span>
                                                        <select
                                                            className="editor-select"
                                                            style={{ width: '90px', padding: '2px 4px', fontSize: '0.75rem' }}
                                                            value={shouldGrant ? 'true' : 'false'}
                                                            disabled={isUploading || isReadOnly}
                                                            onChange={(e) =>
                                                                setPhysicalKeyChange(prev => ({
                                                                    ...prev,
                                                                    [keyId]: e.target.value === 'true',
                                                                }))
                                                            }
                                                        >
                                                            <option value="true">Grant</option>
                                                            <option value="false">Revoke</option>
                                                        </select>
                                                        {!isReadOnly && (
                                                            <button
                                                                type="button"
                                                                onClick={() =>
                                                                    setPhysicalKeyChange(prev => {
                                                                        const next = { ...prev };
                                                                        delete next[keyId];
                                                                        return next;
                                                                    })
                                                                }
                                                                className="context-character-binding-remove"
                                                                title="Remove physical key change"
                                                                disabled={isUploading}
                                                            >
                                                                ×
                                                            </button>
                                                        )}
                                                    </div>
                                                ))}
                                            </div>
                                        )}

                                        {!isReadOnly && (
                                            <div className="editor-row" style={{ gap: '8px', alignItems: 'flex-end' }}>
                                                <div style={{ flex: 2 }}>
                                                    <label className="editor-label editor-label-small">Physical Key ID</label>
                                                    <input
                                                        type="text"
                                                        list="physical-key-presets"
                                                        value={newPhysicalKeyId}
                                                        onChange={(e) => setNewPhysicalKeyId(e.target.value)}
                                                        onKeyDown={(e) => {
                                                            if (e.key === 'Enter') {
                                                                e.preventDefault();
                                                                handleAddPhysicalKeyChange();
                                                            }
                                                        }}
                                                        className="editor-input context-input-small"
                                                        placeholder="e.g., cellar_brass_key or select preset..."
                                                        disabled={isUploading}
                                                    />
                                                    <datalist id="physical-key-presets">
                                                        {allLocations.map(loc => (
                                                            <option key={`loc-phys-${loc.id}`} value={loc.id}>
                                                                Location: {loc.name}
                                                            </option>
                                                        ))}
                                                        {(allTransports || []).map(tr => (
                                                            <option key={`tr-phys-${tr.id}`} value={tr.id}>
                                                                Transport: {tr.name}
                                                            </option>
                                                        ))}
                                                    </datalist>
                                                </div>
                                                <div style={{ flex: 1 }}>
                                                    <label className="editor-label editor-label-small">Action</label>
                                                    <select
                                                        className="editor-select context-input-small"
                                                        value={newPhysicalKeyAction}
                                                        onChange={(e) => setNewPhysicalKeyAction(e.target.value as 'true' | 'false')}
                                                        disabled={isUploading}
                                                    >
                                                        <option value="true">Grant</option>
                                                        <option value="false">Revoke</option>
                                                    </select>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={handleAddPhysicalKeyChange}
                                                    className="editor-button editor-button-save"
                                                    disabled={isUploading || !newPhysicalKeyId.trim()}
                                                >
                                                    Add
                                                </button>
                                            </div>
                                        )}
                                    </div>

                                    {/* Remote Key Changes */}
                                    <div className="editor-section">
                                        <span className="editor-section-title">Remote Key Changes ({Object.keys(remoteKeyChange).length})</span>
                                        <div className="context-binding-hint">
                                            Grant or revoke remote key IDs (used to lock/unlock locations or transports from anywhere) when this event triggers.
                                        </div>

                                        {Object.keys(remoteKeyChange).length > 0 && (
                                            <div className="context-character-binding-list" style={{ marginBottom: '8px' }}>
                                                {Object.entries(remoteKeyChange).map(([keyId, shouldGrant]) => (
                                                    <div key={keyId} className="context-character-binding-chip" style={{ gap: '6px' }}>
                                                        <span className="context-character-binding-name" style={{ fontFamily: 'monospace' }}>{keyId}</span>
                                                        <select
                                                            className="editor-select"
                                                            style={{ width: '90px', padding: '2px 4px', fontSize: '0.75rem' }}
                                                            value={shouldGrant ? 'true' : 'false'}
                                                            disabled={isUploading || isReadOnly}
                                                            onChange={(e) =>
                                                                setRemoteKeyChange(prev => ({
                                                                    ...prev,
                                                                    [keyId]: e.target.value === 'true',
                                                                }))
                                                            }
                                                        >
                                                            <option value="true">Grant</option>
                                                            <option value="false">Revoke</option>
                                                        </select>
                                                        {!isReadOnly && (
                                                            <button
                                                                type="button"
                                                                onClick={() =>
                                                                    setRemoteKeyChange(prev => {
                                                                        const next = { ...prev };
                                                                        delete next[keyId];
                                                                        return next;
                                                                    })
                                                                }
                                                                className="context-character-binding-remove"
                                                                title="Remove remote key change"
                                                                disabled={isUploading}
                                                            >
                                                                ×
                                                            </button>
                                                        )}
                                                    </div>
                                                ))}
                                            </div>
                                        )}

                                        {!isReadOnly && (
                                            <div className="editor-row" style={{ gap: '8px', alignItems: 'flex-end' }}>
                                                <div style={{ flex: 2 }}>
                                                    <label className="editor-label editor-label-small">Remote Key ID</label>
                                                    <input
                                                        type="text"
                                                        list="remote-key-presets"
                                                        value={newRemoteKeyId}
                                                        onChange={(e) => setNewRemoteKeyId(e.target.value)}
                                                        onKeyDown={(e) => {
                                                            if (e.key === 'Enter') {
                                                                e.preventDefault();
                                                                handleAddRemoteKeyChange();
                                                            }
                                                        }}
                                                        className="editor-input context-input-small"
                                                        placeholder="e.g., master_security_fob or select preset..."
                                                        disabled={isUploading}
                                                    />
                                                    <datalist id="remote-key-presets">
                                                        {allLocations.map(loc => (
                                                            <option key={`loc-rem-${loc.id}`} value={loc.id}>
                                                                Location: {loc.name}
                                                            </option>
                                                        ))}
                                                        {(allTransports || []).map(tr => (
                                                            <option key={`tr-rem-${tr.id}`} value={tr.id}>
                                                                Transport: {tr.name}
                                                            </option>
                                                        ))}
                                                    </datalist>
                                                </div>
                                                <div style={{ flex: 1 }}>
                                                    <label className="editor-label editor-label-small">Action</label>
                                                    <select
                                                        className="editor-select context-input-small"
                                                        value={newRemoteKeyAction}
                                                        onChange={(e) => setNewRemoteKeyAction(e.target.value as 'true' | 'false')}
                                                        disabled={isUploading}
                                                    >
                                                        <option value="true">Grant</option>
                                                        <option value="false">Revoke</option>
                                                    </select>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={handleAddRemoteKeyChange}
                                                    className="editor-button editor-button-save"
                                                    disabled={isUploading || !newRemoteKeyId.trim()}
                                                >
                                                    Add
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </>
                            )}

                            {/* ─── TRIGGERS TAB ─── */}
                            {activeTab === 'triggers' && (
                                <div className="editor-section">
                                    <span className="editor-section-title">Event Triggers</span>
                                    <RegularExpressionTriggerEditor
                                        label="Activation"
                                        description="Triggers this event when a message matches any pattern."
                                        triggers={regexActivationTriggers}
                                        onChange={setRegexActivationTriggers}
                                        error={errors.regex}
                                        placeholder="/opens? (the )?chest|steps? on (the )?trap/i"
                                        isReadOnly={isReadOnly}
                                    />
                                    <RegularExpressionTriggerEditor
                                        label="Deactivation"
                                        description="Deactivates this event when a message matches any pattern."
                                        triggers={regexDeactivationTriggers}
                                        onChange={setRegexDeactivationTriggers}
                                        error={errors.deactivationRegex}
                                        placeholder="/disarms? (the )?trap|escapes?/i"
                                        isReadOnly={isReadOnly}
                                    />
                                    <RegularExpressionTriggerEditor
                                        label="Exclusion Activation"
                                        description="Overrides activation when matched."
                                        triggers={regexExclusionActivationTriggers}
                                        onChange={setRegexExclusionActivationTriggers}
                                        error={errors.exclusionActivationRegex}
                                        placeholder="/avoids? (the )?trap/i"
                                        isReadOnly={isReadOnly}
                                    />
                                    <RegularExpressionTriggerEditor
                                        label="Exclusion Deactivation"
                                        description="When the exclusion stops being active."
                                        triggers={regexExclusionDeactivationTriggers}
                                        onChange={setRegexExclusionDeactivationTriggers}
                                        error={errors.exclusionDeactivationRegex}
                                        placeholder="/lets? guard down/i"
                                        isReadOnly={isReadOnly}
                                    />
                                </div>
                            )}

                            {/* ─── BINDINGS TAB ─── */}
                            {activeTab === 'bindings' && (
                                <>
                                    {/* Event Bindings */}
                                    <div className="editor-section">
                                        <span className="editor-section-title">Event Bindings ({eventIdBindings.length})</span>
                                        <div className="context-field-group">
                                            <div className="context-binding-hint">
                                                Follow-up or linked events that this event chains to or requires.
                                            </div>
                                            <EntitySelectList
                                                label="Linked Events"
                                                items={availableEventsForBinding}
                                                selectedIds={eventIdBindings}
                                                onToggle={(id) => {
                                                    setEventIdBindings(prev =>
                                                        prev.includes(id) ? prev.filter(eid => eid !== id) : [...prev, id]
                                                    );
                                                }}
                                                searchQuery={eventBindSearch}
                                                onSearchChange={setEventBindSearch}
                                                disabled={isUploading || isReadOnly}
                                            />
                                        </div>
                                    </div>

                                    {/* Location Bindings */}
                                    <div className="editor-section">
                                        <span className="editor-section-title">Location Bindings ({locationIdBindings.length})</span>
                                        <div className="context-field-group">
                                            <div className="context-binding-hint">
                                                Locations where this event can occur. Empty = can occur at any location.
                                            </div>
                                            <EntitySelectList
                                                label="Bound Locations"
                                                items={allLocations}
                                                selectedIds={locationIdBindings}
                                                onToggle={(id) => {
                                                    setLocationIdBindings(prev =>
                                                        prev.includes(id) ? prev.filter(lid => lid !== id) : [...prev, id]
                                                    );
                                                }}
                                                searchQuery={locBindSearch}
                                                onSearchChange={setLocBindSearch}
                                                disabled={isUploading || isReadOnly}
                                            />
                                        </div>
                                    </div>

                                    {/* Transport Bindings */}
                                    <div className="editor-section">
                                        <span className="editor-section-title">Transport Bindings ({transportIdBindings.length})</span>
                                        <div className="context-field-group">
                                            <div className="context-binding-hint">
                                                Transports where this event can occur or that are associated with this event. Empty = applies to any transport.
                                            </div>
                                            <EntitySelectList
                                                label="Bound Transports"
                                                items={allTransports || []}
                                                selectedIds={transportIdBindings}
                                                onToggle={(id) => {
                                                    setTransportIdBindings(prev =>
                                                        prev.includes(id) ? prev.filter(tid => tid !== id) : [...prev, id]
                                                    );
                                                }}
                                                searchQuery={transportBindSearch}
                                                onSearchChange={setTransportBindSearch}
                                                disabled={isUploading || isReadOnly}
                                            />
                                        </div>
                                    </div>

                                    {/* Character Bindings */}
                                    <div className="editor-section">
                                        <span className="editor-section-title">Character Bindings ({characterIdBindings.length})</span>
                                        <div className="context-field-group">
                                            <div className="context-binding-hint">
                                                Characters associated with or affected by this event. Empty = applies to any character.
                                            </div>
                                            <EntitySelectList
                                                label="Bound Characters"
                                                items={allCharacters}
                                                selectedIds={characterIdBindings}
                                                onToggle={(id) => {
                                                    setCharacterIdBindings(prev =>
                                                        prev.includes(id) ? prev.filter(cid => cid !== id) : [...prev, id]
                                                    );
                                                }}
                                                searchQuery={charBindSearch}
                                                onSearchChange={setCharBindSearch}
                                                disabled={isUploading || isReadOnly}
                                            />
                                        </div>
                                    </div>
                                </>
                            )}
                        </fieldset>
                    </div>
                </FileDropArea>
            </div>
        </div>
    );
}