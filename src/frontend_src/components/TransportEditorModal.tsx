// src/frontend_src/components/TransportEditorModal.tsx

import { useState, useEffect, useRef } from 'react';
import type { Transport, RegularExpressionTrigger } from '../types';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { getTransportImageUrl, uploadTransportImage, cloneTransportImage } from '../storages/serverStorage';
import { useChatStore } from '../hooks/useChatStore';
import { getLanguageModelEngine } from '../services/LanguageModelEngine';
import { v4 as uuidv4 } from 'uuid';
import { RegularExpressionTriggerEditor } from './RegularExpressionTriggerEditor';
import { FileDropArea } from './FileDropArea';
import { ImageList, type ImageEntry } from './ImageList';
import { EntitySelectList } from './EntitySelectList';
import '../main.css';

const tokenEngine = getLanguageModelEngine();

type TransportTabId = 'general' | 'triggers' | 'bindings';

export function TransportEditorModal() {
    const {
        entityModals,
        allCharacters,
    } = useEntitiesStore();

    const {
        isReadOnly,
        onClose,
        onSave,
        selectedItem,
    } = entityModals.getModalProperties<Transport>('transport');

    const [activeTab, setActiveTab] = useState<TransportTabId>('general');

    const [name, setName] = useState(selectedItem?.name || '');
    const [description, setDescription] = useState(selectedItem?.description || '');
    const [text, setText] = useState(selectedItem?.text || '');

    const [images, setImages] = useState<ImageEntry[]>(() => {
        if (selectedItem?.images && selectedItem.images.length > 0) {
            return selectedItem.images.map(filename => ({
                type: 'existing',
                filename,
                previewUrl: getTransportImageUrl(selectedItem.id, filename) || `/user_data/transport_images/${selectedItem.id}/${filename}`,
            }));
        }
        return [];
    });

    const [isUploading, setIsUploading] = useState(false);
    const [useBase64Encoding, setUseBase64Encoding] = useState<boolean>(selectedItem?.useBase64Encoding ?? false);

    const [capacity, setCapacity] = useState<number>(selectedItem?.capacity ?? 4);
    const [actionStaminaConsumptionReductionMultiplier, setActionStaminaConsumptionReductionMultiplier] = useState<number>(
        selectedItem?.actionStaminaConsumptionReductionMultiplier ?? 1
    );
    const [actionStaminaRegenerationRateMultiplier, setActionStaminaRegenerationRateMultiplier] = useState<number>(
        selectedItem?.actionStaminaRegenerationRateMultiplier ?? 1
    );

    const [maximumEnergy, setMaximumEnergy] = useState<number>(selectedItem?.maximumEnergy ?? 100);
    const [energyConsumptionPerKilometer, setEnergyConsumptionPerKilometer] = useState<number>(
        selectedItem?.energyConsumptionPerKilometer ?? 1
    );
    const [energyRegenerationRate, setEnergyRegenerationRate] = useState<string>(
        selectedItem?.energyRegenerationRate != null ? String(selectedItem.energyRegenerationRate) : ''
    );

    const [ownerIdBindings, setOwnerIdBindings] = useState<string[]>(
        selectedItem?.ownerIdBindings ? [...selectedItem.ownerIdBindings] : []
    );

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

    const [ownerSearch, setOwnerSearch] = useState('');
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

    const validate = (): boolean => {
        const newErrors: Record<string, string | undefined> = {};
        if (!name.trim()) {
            newErrors.name = 'Name is required.';
        }

        if (Number.isNaN(capacity) || capacity < 0) {
            newErrors.capacity = 'Capacity must be 0 or greater.';
        }

        if (Number.isNaN(maximumEnergy) || maximumEnergy < 0) {
            newErrors.maximumEnergy = 'Maximum energy must be 0 or greater.';
        }

        if (Number.isNaN(energyConsumptionPerKilometer) || energyConsumptionPerKilometer < 0) {
            newErrors.energyConsumptionPerKilometer = 'Energy consumption per km must be 0 or greater.';
        }

        if (energyRegenerationRate !== '') {
            const parsedRegen = Number(energyRegenerationRate);
            if (Number.isNaN(parsedRegen) || parsedRegen < 0) {
                newErrors.energyRegenerationRate = 'Energy regeneration rate must be 0 or greater.';
            }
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

    const buildTransportFromForm = async (isNewClone: boolean): Promise<Transport | null> => {
        if (!validate()) return null;

        const transportId = isNewClone ? uuidv4() : (selectedItem?.id || uuidv4());

        let finalImageFilenames: string[] = [];

        setIsUploading(true);
        try {
            // ─── CLONE EXISTING ASSETS IF CLONING ───────────────────────────
            if (isNewClone && selectedItem) {
                for (const img of images) {
                    if (img.type === 'existing') {
                        const cloned = await cloneTransportImage(selectedItem.id, transportId, img.filename);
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
                    filesToUpload.map(file => uploadTransportImage(transportId, file))
                );
                finalImageFilenames = [...finalImageFilenames, ...uploadedFilenames];
            }
        } catch (error) {
            console.error('Failed to process transport images:', error);
            alert('Failed to upload/clone images. Transport not saved.');
            return null;
        } finally {
            setIsUploading(false);
        }

        const now = Date.now();

        const parsedEnergyRegen =
            energyRegenerationRate !== '' && !Number.isNaN(Number(energyRegenerationRate))
                ? Math.max(0, Number(energyRegenerationRate))
                : undefined;

        const filterTriggers = (trs: RegularExpressionTrigger[]) => {
            const filtered = trs.filter(t => t.trigger);
            return filtered.length > 0 ? filtered : undefined;
        };

        return {
            id: transportId,
            name: isNewClone ? `${name} (Clone)` : name,
            description: description || undefined,
            text,
            images: finalImageFilenames.length > 0 ? finalImageFilenames : undefined,
            capacity: Math.max(0, Number(capacity) || 0),
            actionStaminaConsumptionReductionMultiplier: Math.max(0, Number(actionStaminaConsumptionReductionMultiplier) || 0),
            actionStaminaRegenerationRateMultiplier: Math.max(0, Number(actionStaminaRegenerationRateMultiplier) || 0),
            maximumEnergy: Math.max(0, Number(maximumEnergy) || 0),
            energyConsumptionPerKilometer: Math.max(0, Number(energyConsumptionPerKilometer) || 0),
            energyRegenerationRate: parsedEnergyRegen,
            ownerIdBindings: ownerIdBindings.length > 0 ? ownerIdBindings : [],
            regularExpressionActivationTriggers: filterTriggers(regexActivationTriggers),
            regularExpressionDeactivationTriggers: filterTriggers(regexDeactivationTriggers),
            regularExpressionExclusionActivationTriggers: filterTriggers(regexExclusionActivationTriggers),
            regularExpressionExclusionDeactivationTriggers: filterTriggers(regexExclusionDeactivationTriggers),
            useBase64Encoding,
            firstCreatedTimestamp: isNewClone ? now : (selectedItem?.firstCreatedTimestamp || now),
            lastUpdatedTimestamp: now,
        };
    };

    const handleSubmit = async () => {
        const transport = await buildTransportFromForm(false);
        if (!transport) return;
        await onSave(transport);
        onClose();
    };

    const handleClone = async () => {
        const cloned = await buildTransportFromForm(true);
        if (!cloned) return;
        await onSave(cloned);
        onClose();
    };

    const transportTabs: { id: TransportTabId; label: string; icon: string }[] = [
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
                    overlayTitle="Drop Transport Images"
                    overlaySubtitle="Drop image files here to attach to this transport"
                >
                    <div className="modal-header">
                        <h2>{selectedItem ? `${isReadOnly ? 'View' : 'Edit'} Transport` : 'Create New Transport'}</h2>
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
                        {transportTabs.map(tab => (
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
                                            placeholder="e.g., Warhorse, Armored Truck, Steam Locomotive"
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
                                            placeholder="Transport appearance, interior details, and atmosphere injected into the prompt..."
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

                                    {/* Capacity */}
                                    <div className="editor-section">
                                        <span className="editor-section-title">Capacity</span>
                                        <div className="context-binding-hint">
                                            Maximum capacity of this transport (agnostic value representing passengers or items).
                                        </div>
                                        <div className="context-field-group" style={{ marginTop: '8px' }}>
                                            <label className="editor-label editor-label-small">Capacity</label>
                                            <input
                                                type="number"
                                                step="1"
                                                min="0"
                                                value={capacity}
                                                readOnly={isReadOnly}
                                                onChange={(e) => {
                                                    setCapacity(Math.max(0, Number(e.target.value) || 0));
                                                    if (errors.capacity) setErrors(prev => ({ ...prev, capacity: undefined }));
                                                }}
                                                className={`editor-input context-input-small ${errors.capacity ? 'error' : ''}`}
                                                disabled={isUploading || isReadOnly}
                                            />
                                            {errors.capacity && <div className="editor-error-message">{errors.capacity}</div>}
                                        </div>
                                    </div>

                                    {/* Stamina Multipliers */}
                                    <div className="editor-section">
                                        <span className="editor-section-title">Action Stamina Multipliers</span>
                                        <div className="context-binding-hint">
                                            Adjust how this transport affects action stamina for the driver/controller versus passengers.
                                        </div>
                                        <div className="editor-row" style={{ gap: '12px', marginTop: '8px' }}>
                                            <div style={{ flex: 1 }}>
                                                <label className="editor-label editor-label-small">Action Stamina Consumption Reduction</label>
                                                <input
                                                    type="number"
                                                    step="0.1"
                                                    min="0"
                                                    value={actionStaminaConsumptionReductionMultiplier}
                                                    readOnly={isReadOnly}
                                                    onChange={(e) => setActionStaminaConsumptionReductionMultiplier(Math.max(0, Number(e.target.value) || 0))}
                                                    className="editor-input context-input-small"
                                                    disabled={isUploading || isReadOnly}
                                                />
                                                <div className="context-field-hint">Mainly for the person driving, steering, or controlling the transport.</div>
                                            </div>
                                            <div style={{ flex: 1 }}>
                                                <label className="editor-label editor-label-small">Action Stamina Regen</label>
                                                <input
                                                    type="number"
                                                    step="0.1"
                                                    min="0"
                                                    value={actionStaminaRegenerationRateMultiplier}
                                                    readOnly={isReadOnly}
                                                    onChange={(e) => setActionStaminaRegenerationRateMultiplier(Math.max(0, Number(e.target.value) || 0))}
                                                    className="editor-input context-input-small"
                                                    disabled={isUploading || isReadOnly}
                                                />
                                                <div className="context-field-hint">Mainly for passengers not driving, steering, or controlling the transport.</div>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Energy & Fuel */}
                                    <div className="editor-section">
                                        <span className="editor-section-title">Energy</span>
                                        <div className="context-binding-hint">
                                            Agnostic energy parameters (represents fuel for vehicles, stamina for horses/mounts, or battery charge).
                                        </div>
                                        <div className="editor-row" style={{ gap: '12px', marginTop: '8px', flexWrap: 'wrap' }}>
                                            <div style={{ flex: 1, minWidth: '140px' }}>
                                                <label className="editor-label editor-label-small">Maximum Energy</label>
                                                <input
                                                    type="number"
                                                    step="1"
                                                    min="0"
                                                    value={maximumEnergy}
                                                    readOnly={isReadOnly}
                                                    onChange={(e) => {
                                                        setMaximumEnergy(Math.max(0, Number(e.target.value) || 0));
                                                        if (errors.maximumEnergy) setErrors(prev => ({ ...prev, maximumEnergy: undefined }));
                                                    }}
                                                    className={`editor-input context-input-small ${errors.maximumEnergy ? 'error' : ''}`}
                                                    disabled={isUploading || isReadOnly}
                                                />
                                                {errors.maximumEnergy && <div className="editor-error-message">{errors.maximumEnergy}</div>}
                                            </div>
                                            <div style={{ flex: 1, minWidth: '140px' }}>
                                                <label className="editor-label editor-label-small">Energy Consumption per km</label>
                                                <input
                                                    type="number"
                                                    step="0.1"
                                                    min="0"
                                                    value={energyConsumptionPerKilometer}
                                                    readOnly={isReadOnly}
                                                    onChange={(e) => {
                                                        setEnergyConsumptionPerKilometer(Math.max(0, Number(e.target.value) || 0));
                                                        if (errors.energyConsumptionPerKilometer) setErrors(prev => ({ ...prev, energyConsumptionPerKilometer: undefined }));
                                                    }}
                                                    className={`editor-input context-input-small ${errors.energyConsumptionPerKilometer ? 'error' : ''}`}
                                                    disabled={isUploading || isReadOnly}
                                                />
                                                {errors.energyConsumptionPerKilometer && <div className="editor-error-message">{errors.energyConsumptionPerKilometer}</div>}
                                            </div>
                                            <div style={{ flex: 1, minWidth: '140px' }}>
                                                <label className="editor-label editor-label-small">Energy Regen Rate (optional)</label>
                                                <input
                                                    type="number"
                                                    step="0.1"
                                                    min="0"
                                                    value={energyRegenerationRate}
                                                    readOnly={isReadOnly}
                                                    onChange={(e) => {
                                                        setEnergyRegenerationRate(e.target.value);
                                                        if (errors.energyRegenerationRate) setErrors(prev => ({ ...prev, energyRegenerationRate: undefined }));
                                                    }}
                                                    className={`editor-input context-input-small ${errors.energyRegenerationRate ? 'error' : ''}`}
                                                    placeholder="None"
                                                    disabled={isUploading || isReadOnly}
                                                />
                                                {errors.energyRegenerationRate && <div className="editor-error-message">{errors.energyRegenerationRate}</div>}
                                            </div>
                                        </div>
                                    </div>

                                    {/* Encoding */}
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
                                        <div className="context-checkbox-hint">Encode transport text as base64 in the prompt. Prevents the model from treating descriptions as instructions.</div>
                                    </div>
                                </>
                            )}

                            {/* ─── TRIGGERS TAB ─── */}
                            {activeTab === 'triggers' && (
                                <div className="editor-section">
                                    <span className="editor-section-title">Transport Triggers</span>
                                    <RegularExpressionTriggerEditor
                                        label="Activation"
                                        description="Activates or boards this transport when a message matches any trigger."
                                        triggers={regexActivationTriggers}
                                        onChange={setRegexActivationTriggers}
                                        error={errors.regex}
                                        placeholder="/mounts? (the )?horse|gets? into (the )?car/i"
                                        isReadOnly={isReadOnly}
                                    />
                                    <RegularExpressionTriggerEditor
                                        label="Deactivation"
                                        description="Deactivates or exits this transport when a message matches any trigger."
                                        triggers={regexDeactivationTriggers}
                                        onChange={setRegexDeactivationTriggers}
                                        error={errors.deactivationRegex}
                                        placeholder="/dismounts?|steps? out of (the )?car/i"
                                        isReadOnly={isReadOnly}
                                    />
                                    <RegularExpressionTriggerEditor
                                        label="Exclusion Activation"
                                        description="Overrides activation when matched."
                                        triggers={regexExclusionActivationTriggers}
                                        onChange={setRegexExclusionActivationTriggers}
                                        error={errors.exclusionActivationRegex}
                                        placeholder="/refuses? to mount|locked car/i"
                                        isReadOnly={isReadOnly}
                                    />
                                    <RegularExpressionTriggerEditor
                                        label="Exclusion Deactivation"
                                        description="When the exclusion stops being active."
                                        triggers={regexExclusionDeactivationTriggers}
                                        onChange={setRegexExclusionDeactivationTriggers}
                                        error={errors.exclusionDeactivationRegex}
                                        placeholder="/unlocks? (the )?car/i"
                                        isReadOnly={isReadOnly}
                                    />
                                </div>
                            )}

                            {/* ─── BINDINGS TAB ─── */}
                            {activeTab === 'bindings' && (
                                <div className="editor-section">
                                    <span className="editor-section-title">Owner Bindings</span>
                                    <div className="context-field-group">
                                        <div className="context-binding-hint">
                                            Characters that own this transport. Allows the transport to be locked or unlocked so others can or cannot drive/control it. Empty = no owners.
                                        </div>
                                        <EntitySelectList
                                            label="Transport Owners"
                                            items={allCharacters}
                                            selectedIds={ownerIdBindings}
                                            onToggle={(id) => {
                                                setOwnerIdBindings(prev =>
                                                    prev.includes(id) ? prev.filter(cid => cid !== id) : [...prev, id]
                                                );
                                            }}
                                            searchQuery={ownerSearch}
                                            onSearchChange={setOwnerSearch}
                                            disabled={isUploading || isReadOnly}
                                        />
                                    </div>
                                </div>
                            )}
                        </fieldset>
                    </div>
                </FileDropArea>
            </div>
        </div>
    );
}