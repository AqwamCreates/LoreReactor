// src/frontend_src/components/LocationEditorModal.tsx

import { useState, useEffect, useRef } from 'react';
import type { Location, RegularExpressionTrigger } from '../types';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { getLocationImageUrl, uploadLocationImage, cloneLocationImage } from '../storages/serverStorage';
import { v4 as uuidv4 } from 'uuid';
import { getLanguageModelEngine } from '../services/LanguageModelEngine';
import { RegularExpressionTriggerEditor } from './RegularExpressionTriggerEditor';
import { FileDropArea } from './FileDropArea';
import { ImageList, type ImageEntry } from './ImageList';
import { EntitySelect } from './EntitySelect';
import { EntitySelectList } from './EntitySelectList';
import '../main.css';

type TriggerErrorKey =
    | 'regex'
    | 'deactivationRegex'
    | 'exclusionActivationRegex'
    | 'exclusionDeactivationRegex'
    | 'messageFilterRegex'
    | 'messageFilterDeactivationRegex'
    | 'messageFilterExclusionActivationRegex'
    | 'messageFilterExclusionDeactivationRegex';

type LocationFormErrors = Partial<Record<'name' | 'text' | 'images' | 'latitude' | 'longitude' | TriggerErrorKey, string>> & {
    bindingRegex?: Record<string, string>; // Location Id -> error.
    bgImageRegex?: Record<number, string>; // Image index -> error.
};

const tokenEngine = getLanguageModelEngine();

type LocationTabId = 'general' | 'movement' | 'filter' | 'bindings';

export function LocationEditorModal() {
    const {
        entityModals,
        allCharacters,
        allLocations,
        allAudioTracks,
        allTransports,
    } = useRuntimeStore();

    const {
        isReadOnly,
        onClose,
        onSave,
        selectedItem,
    } = entityModals.getModalProperties<Location>('location');

    const [activeTab, setActiveTab] = useState<LocationTabId>('general');

    const [name, setName] = useState(selectedItem?.name || '');
    const [description, setDescription] = useState(selectedItem?.description || '');
    const [text, setText] = useState(selectedItem?.text || '');

    const [images, setImages] = useState<ImageEntry[]>(() => {
        if (selectedItem?.images && selectedItem.images.length > 0) {
            return selectedItem.images.map(filename => ({
                type: 'existing',
                filename,
                previewUrl: getLocationImageUrl(selectedItem.id, filename) || `/user_data/location_images/${selectedItem.id}/${filename}`,
            }));
        }
        return [];
    });
    const [isUploading, setIsUploading] = useState(false);

    const [hasSkyView, setHasSkyView] = useState<boolean>(selectedItem?.hasSkyView ?? true);
    const [hasWeather, setHasWeather] = useState<boolean>(selectedItem?.hasWeather ?? true);
    const [chatStaminaRegenerationRateMultiplier, setChatStaminaRegenerationRateMultiplier] = useState<number>(selectedItem?.chatStaminaRegenerationRateMultiplier ?? 1);
    const [actionStaminaRegenerationRateMultiplier, setActionStaminaRegenerationRateMultiplier] = useState<number>(selectedItem?.actionStaminaRegenerationRateMultiplier ?? 1);

    const [regexActivationTriggers, setRegexActivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.regularExpressionActivationTriggers ?? []);
    const [regexDeactivationTriggers, setRegexDeactivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.regularExpressionDeactivationTriggers ?? []);
    const [regexExclusionActivationTriggers, setRegexExclusionActivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.regularExpressionExclusionActivationTriggers ?? []);
    const [regexExclusionDeactivationTriggers, setRegexExclusionDeactivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.regularExpressionExclusionDeactivationTriggers ?? []);
    const [messageFilterActivationTriggers, setMessageFilterActivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.messageFilterRegularExpressionActivationTriggers ?? []);
    const [messageFilterDeactivationTriggers, setMessageFilterDeactivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.messageFilterRegularExpressionDeactivationTriggers ?? []);
    const [messageFilterExclusionActivationTriggers, setMessageFilterExclusionActivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.messageFilterRegularExpressionExclusionActivationTriggers ?? []);
    const [messageFilterExclusionDeactivationTriggers, setMessageFilterExclusionDeactivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.messageFilterRegularExpressionExclusionDeactivationTriggers ?? []);

    const [locationIdBindings, setlocationIdBindings] = useState<string[]>(selectedItem?.locationIdBindings ?? []);
    const [locationBindingRegexTriggers, setLocationBindingRegexTriggers] = useState<Record<string, string>>(selectedItem?.locationIdBindingRegularExpressionTriggers ?? {});
    const [characterIdBindings, setcharacterIdBindings] = useState<string[]>(selectedItem?.characterIdBindings ?? []);
    const [ownerIdBindings, setownerIdBindings] = useState<string[]>(selectedItem?.ownerIdBindings ?? []);

    const [globalWeight, setGlobalWeight] = useState<number>(selectedItem?.globalWeight ?? 1);
    const [characterWeights, setCharacterWeights] = useState<Record<string, number>>(selectedItem?.characterWeights ?? {});

    const [useBase64Encoding, setUseBase64Encoding] = useState<boolean>(selectedItem?.useBase64Encoding ?? false);

    const [bgImageRegexTriggers, setBgImageRegexTriggers] = useState<Record<number, string>>(selectedItem?.backgroundImageRegularExpressionActivationTriggers ?? {});
    const [bgImageWeights, setBgImageWeights] = useState<Record<number, number>>(selectedItem?.backgroundImageWeights ?? {});
    const [playAudioTrackOnEnterWeights, setPlayAudioTrackOnEnterWeights] = useState<Record<string, number>>(selectedItem?.playAudioTrackOnEnterWeights ?? {});

    const [messageFilterNonCoLocatedParticipants, setMessageFilterNonCoLocatedParticipants] = useState<boolean>(selectedItem?.messageFilterNonCoLocatedParticipants ?? false);

    const [latitude, setLatitude] = useState<string>(selectedItem?.latitude != null ? String(selectedItem.latitude) : '');
    const [longitude, setLongitude] = useState<string>(selectedItem?.longitude != null ? String(selectedItem.longitude) : '');
    const [locationIdDistances, setlocationIdDistances] = useState<Record<string, number>>(selectedItem?.locationIdDistances ?? {});
    const [transportEnergyRegenRates, setTransportEnergyRegenRates] = useState<Record<string, number>>(selectedItem?.transportIdEnergyRegenerationRate ?? {});
    const [transportEnergyRegenMultipliers, setTransportEnergyRegenMultipliers] = useState<Record<string, number>>(selectedItem?.transportIdEnergyRegenerationRateMultiplier ?? {});

    const [bgImageTestTexts, setBgImageTestTexts] = useState<Record<number, string>>({});
    const [bgImageTestResults, setBgImageTestResults] = useState<Record<number, boolean | null>>({});

    // Search states for entity selectors
    const [audioTrackSearch, setAudioTrackSearch] = useState('');
    const [charWeightSearch, setCharWeightSearch] = useState('');
    const [distanceLocSearch, setDistanceLocSearch] = useState('');
    const [transportRegenRateSearch, setTransportRegenRateSearch] = useState('');
    const [transportRegenMultSearch, setTransportRegenMultSearch] = useState('');
    const [bindingLocSearch, setBindingLocSearch] = useState('');
    const [charBindSearch, setCharBindSearch] = useState('');
    const [ownerSearch, setOwnerSearch] = useState('');

    const [errors, setErrors] = useState<LocationFormErrors>({});

    const [textNumberOfTokens, setTextNumberOfTokens] = useState(0);
    const tokenDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        const chatState = useRuntimeStore.getState();
        const entitiesState = useRuntimeStore.getState();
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
        const newErrors: LocationFormErrors = {};
        if (!name) newErrors.name = 'Name is required.';

        const hasText = text.length > 0;
        const hasImages = images.length > 0;

        if (!hasText && !hasImages) {
            newErrors.text = 'Either text or images are required.';
            newErrors.images = 'Either text or images are required.';
        }

        let valid = true;
        const validateTriggers = (trs: RegularExpressionTrigger[], key: TriggerErrorKey) => {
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
        validateTriggers(messageFilterActivationTriggers, 'messageFilterRegex');
        validateTriggers(messageFilterDeactivationTriggers, 'messageFilterDeactivationRegex');
        validateTriggers(messageFilterExclusionActivationTriggers, 'messageFilterExclusionActivationRegex');
        validateTriggers(messageFilterExclusionDeactivationTriggers, 'messageFilterExclusionDeactivationRegex');

        const bindingRegexErrors: Record<string, string> = {};
        for (const [locId, pattern] of Object.entries(locationBindingRegexTriggers)) {
            if (pattern) {
                try {
                    new RegExp(pattern);
                } catch {
                    bindingRegexErrors[locId] = 'Invalid regex';
                }
            }
        }
        if (Object.keys(bindingRegexErrors).length > 0) newErrors.bindingRegex = bindingRegexErrors;

        const bgImageRegexErrors: Record<number, string> = {};
        for (const [idxStr, pattern] of Object.entries(bgImageRegexTriggers)) {
            if (pattern) {
                try {
                    new RegExp(pattern);
                } catch {
                    bgImageRegexErrors[Number(idxStr)] = 'Invalid regex';
                }
            }
        }
        if (Object.keys(bgImageRegexErrors).length > 0) newErrors.bgImageRegex = bgImageRegexErrors;

        if (latitude) {
            const lat = Number(latitude);
            if (Number.isNaN(lat) || lat < -90 || lat > 90) newErrors.latitude = 'Latitude must be between -90 and 90.';
        }
        if (longitude) {
            const lng = Number(longitude);
            if (Number.isNaN(lng) || lng < -180 || lng > 180) newErrors.longitude = 'Longitude must be between -180 and 180.';
        }

        setErrors(newErrors);
        return Object.keys(newErrors).length === 0 && valid;
    };

    const handleTestBgImageRegex = (index: number) => {
        const pattern = bgImageRegexTriggers[index];
        const testText = bgImageTestTexts[index];
        if (!pattern || !testText) {
            setBgImageTestResults(prev => ({ ...prev, [index]: null }));
            return;
        }
        try {
            const regex = new RegExp(pattern);
            setBgImageTestResults(prev => ({ ...prev, [index]: regex.test(testText) }));
        } catch {
            setBgImageTestResults(prev => ({ ...prev, [index]: null }));
        }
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

        const shiftDict = <T,>(dict: Record<number, T>) => {
            const next: Record<number, T> = {};
            for (const [k, v] of Object.entries(dict)) {
                const ki = Number(k);
                if (ki < index) next[ki] = v;
                else if (ki > index) next[ki - 1] = v;
            }
            return next;
        };
        setBgImageRegexTriggers(prev => shiftDict(prev));
        setBgImageWeights(prev => shiftDict(prev));
        setBgImageTestTexts(prev => shiftDict(prev));
        setBgImageTestResults(prev => shiftDict(prev));
    };

    const handleReorderImages = (fromIndex: number, toIndex: number) => {
        if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= images.length || toIndex >= images.length) return;
        setImages(prev => {
            const next = [...prev];
            const [movedItem] = next.splice(fromIndex, 1);
            next.splice(toIndex, 0, movedItem);
            return next;
        });

        const shiftDict = <T,>(dict: Record<number, T>) => {
            const next: Record<number, T> = {};
            for (let i = 0; i < images.length; i++) {
                let oldPos = i;
                if (i === toIndex) oldPos = fromIndex;
                else if (fromIndex < toIndex && i >= fromIndex && i < toIndex) oldPos = i + 1;
                else if (fromIndex > toIndex && i > toIndex && i <= fromIndex) oldPos = i - 1;
                if (oldPos in dict) next[i] = dict[oldPos];
            }
            return next;
        };
        setBgImageRegexTriggers(prev => shiftDict(prev));
        setBgImageWeights(prev => shiftDict(prev));
        setBgImageTestTexts(prev => shiftDict(prev));
        setBgImageTestResults(prev => shiftDict(prev));
    };

    const buildLocationFromForm = async (isNewClone: boolean): Promise<Location | null> => {
        if (!validate()) return null;

        const locationId = isNewClone ? uuidv4() : (selectedItem?.id || uuidv4());
        const finalImageFilenames: string[] = [];

        setIsUploading(true);
        try {
            for (const img of images) {
                if (img.type === 'existing') {
                    if (isNewClone && selectedItem) {
                        const cloned = await cloneLocationImage(selectedItem.id, locationId, img.filename);
                        if (cloned) {
                            finalImageFilenames.push(cloned);
                        }
                    } else {
                        finalImageFilenames.push(img.filename);
                    }
                } else if (img.type === 'staged') {
                    const uploaded = await uploadLocationImage(locationId, img.file);
                    finalImageFilenames.push(uploaded);
                }
            }
        } catch (error) {
            console.error('Failed to process location images:', error);
            alert('Failed to upload/clone images. Location not saved.');
            return null;
        } finally {
            setIsUploading(false);
        }

        const now = Date.now();
        const parsedLat = latitude !== '' ? Number(latitude) : undefined;
        const parsedLng = longitude !== '' ? Number(longitude) : undefined;

        const filterTriggers = (trs: RegularExpressionTrigger[]) => {
            const filtered = trs.filter(t => t.trigger);
            return filtered.length > 0 ? filtered : undefined;
        };

        return {
            id: locationId,
            name: isNewClone ? `${name} (Clone)` : name,
            description: description || undefined,
            text: text || undefined,
            images: finalImageFilenames.length > 0 ? finalImageFilenames : undefined,
            hasSkyView,
            hasWeather,
            chatStaminaRegenerationRateMultiplier,
            actionStaminaRegenerationRateMultiplier,
            regularExpressionActivationTriggers: filterTriggers(regexActivationTriggers),
            regularExpressionDeactivationTriggers: filterTriggers(regexDeactivationTriggers),
            regularExpressionExclusionActivationTriggers: filterTriggers(regexExclusionActivationTriggers),
            regularExpressionExclusionDeactivationTriggers: filterTriggers(regexExclusionDeactivationTriggers),
            backgroundImageRegularExpressionActivationTriggers: Object.keys(bgImageRegexTriggers).length > 0 ? bgImageRegexTriggers : {},
            backgroundImageWeights: Object.keys(bgImageWeights).length > 0 ? bgImageWeights : {},
            playAudioTrackOnEnterWeights: Object.keys(playAudioTrackOnEnterWeights).length > 0 ? playAudioTrackOnEnterWeights : undefined,
            locationIdBindings: locationIdBindings.length > 0 ? locationIdBindings : [],
            locationIdBindingRegularExpressionTriggers: Object.keys(locationBindingRegexTriggers).length > 0 ? locationBindingRegexTriggers : undefined,
            characterIdBindings: characterIdBindings.length > 0 ? characterIdBindings : [],
            ownerIdBindings: ownerIdBindings.length > 0 ? ownerIdBindings : [],
            globalWeight,
            characterWeights: Object.keys(characterWeights).length > 0 ? characterWeights : {},
            latitude: parsedLat != null && !Number.isNaN(parsedLat) ? parsedLat : undefined,
            longitude: parsedLng != null && !Number.isNaN(parsedLng) ? parsedLng : undefined,
            locationIdDistances: Object.keys(locationIdDistances).length > 0 ? locationIdDistances : {},
            transportIdEnergyRegenerationRate: Object.keys(transportEnergyRegenRates).length > 0 ? transportEnergyRegenRates : undefined,
            transportIdEnergyRegenerationRateMultiplier: Object.keys(transportEnergyRegenMultipliers).length > 0 ? transportEnergyRegenMultipliers : undefined,
            messageFilterNonCoLocatedParticipants: messageFilterNonCoLocatedParticipants || undefined,
            messageFilterRegularExpressionActivationTriggers: filterTriggers(messageFilterActivationTriggers),
            messageFilterRegularExpressionDeactivationTriggers: filterTriggers(messageFilterDeactivationTriggers),
            messageFilterRegularExpressionExclusionActivationTriggers: filterTriggers(messageFilterExclusionActivationTriggers),
            messageFilterRegularExpressionExclusionDeactivationTriggers: filterTriggers(messageFilterExclusionDeactivationTriggers),
            useBase64Encoding,
            firstCreatedTimestamp: isNewClone ? now : (selectedItem?.firstCreatedTimestamp || now),
            lastUpdatedTimestamp: now,
        };
    };

    const handleSubmit = async () => {
        const location = await buildLocationFromForm(false);
        if (!location) return;
        await onSave(location);
        onClose();
    };

    const handleClone = async () => {
        const cloned = await buildLocationFromForm(true);
        if (!cloned) return;
        await onSave(cloned);
        onClose();
    };

    const hasText = text.length > 0;
    const hasImages = images.length > 0;
    const textRequiresAsterisk = !hasImages;
    const imagesRequiresAsterisk = !hasText;

    const getCharacterById = (id: string) => allCharacters.find(c => c.id === id);
    const getLocationById = (id: string) => allLocations.find(l => l.id === id);
    const getTransportById = (id: string) => allTransports.find(t => t.id === id);

    const availableLocationsForBinding = allLocations.filter(l => l.id !== selectedItem?.id);
    const availableLocationsForDistance = allLocations.filter(l => l.id !== selectedItem?.id);

    const locationTabs: { id: LocationTabId; label: string; icon: string }[] = [
        { id: 'general', label: 'General', icon: '📝' },
        { id: 'movement', label: 'Movement', icon: '🚶' },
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
                    overlayTitle="Drop Location Images"
                    overlaySubtitle="Drop image files here to attach to this location"
                >
                    <div className="modal-header">
                        <h2>{(selectedItem ? `${isReadOnly ? 'View' : 'Edit'} Location` : 'Create New Location')}</h2>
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
                        {locationTabs.map(tab => (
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
                                    <input type="text" value={name} readOnly={isReadOnly} onChange={(e) => { setName(e.target.value); if (errors.name) setErrors({ ...errors, name: undefined }); }} className={`editor-input ${errors.name ? 'error' : ''}`} placeholder="e.g., Dark Forest" disabled={isUploading || isReadOnly} />
                                    {errors.name && <div className="editor-error-message">{errors.name}</div>}
                                </div>

                                <div className="context-field-group">
                                    <label className="editor-label">Description</label>
                                    <textarea value={description} readOnly={isReadOnly} onChange={(e) => setDescription(e.target.value)} className="editor-textarea" placeholder="Brief description" rows={2} disabled={isUploading || isReadOnly} />
                                </div>

                                <div className="context-field-group">
                                    <label className="editor-label">Text {textRequiresAsterisk && <span className="context-required-asterisk">*</span>}</label>
                                    <textarea value={text} readOnly={isReadOnly} onChange={(e) => { setText(e.target.value); if (errors.text) setErrors({ ...errors, text: undefined }); }} className={`editor-textarea ${errors.text ? 'error' : ''}`} placeholder="Location description and atmosphere (optional if using images)" rows={6} disabled={isUploading || isReadOnly} />
                                    <div className="context-token-count">~{textNumberOfTokens} token(s)</div>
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

                                {/* Background Image Settings */}
                                {images.length > 0 && (
                                    <div className="editor-section">
                                        <span className="editor-section-title">Background Image Settings</span>
                                        <div className="context-binding-hint">Configure per-image sampling weights and optional regex triggers. When the user enters this location, an image is randomly sampled by weight. If a regex trigger matches the user's message, it will display that image as background.</div>
                                        {images.map((entry, index) => {
                                            const currentWeight = bgImageWeights[index] ?? 1;
                                            const currentRegex = bgImageRegexTriggers[index] ?? '';
                                            const hasRegexError = errors.bgImageRegex?.[index];
                                            const testText = bgImageTestTexts[index] ?? '';
                                            const testResult = bgImageTestResults[index] ?? null;

                                            return (
                                                <div key={index} style={{ marginBottom: '10px', padding: '8px', background: 'var(--social-bg)', border: '1px solid var(--border)', borderRadius: '6px' }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                                                        <img src={entry.previewUrl} alt={`Image ${index + 1}`} style={{ width: '40px', height: '40px', objectFit: 'cover', borderRadius: '4px' }} />
                                                        <span style={{ fontSize: '0.75rem', fontWeight: 'bold', flex: 1 }}>Image {index + 1}</span>
                                                    </div>
                                                    <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                                                        <div style={{ flex: '0 0 auto' }}>
                                                            <label className="editor-label editor-label-small">Weight</label>
                                                            <input type="number" step="0.1" min="0" value={currentWeight} readOnly={isReadOnly} onChange={(e) => setBgImageWeights(prev => ({ ...prev, [index]: Math.max(0, Number(e.target.value) || 0) }))} className="editor-input context-input-small" style={{ width: '70px' }} disabled={isUploading || isReadOnly} />
                                                        </div>
                                                        <div style={{ flex: 1, minWidth: '150px' }}>
                                                            <label className="editor-label editor-label-small">Regex Trigger (optional)</label>
                                                            <input type="text" value={currentRegex} readOnly={isReadOnly} onChange={(e) => {
                                                                const val = e.target.value;
                                                                setBgImageRegexTriggers(prev => { const next = { ...prev }; if (val) next[index] = val; else delete next[index]; return next; });
                                                                setBgImageTestResults(prev => ({ ...prev, [index]: null }));
                                                                if (errors.bgImageRegex) setErrors(prev => { const next = { ...prev, bgImageRegex: { ...(prev.bgImageRegex || {}) } }; if (next.bgImageRegex) { delete next.bgImageRegex[index]; if (Object.keys(next.bgImageRegex).length === 0) next.bgImageRegex = {}; } return next; });
                                                            }} className={`editor-input context-mono-input ${hasRegexError ? 'error' : ''}`} placeholder="No trigger (sampled by weight)" style={{ fontSize: '0.7rem' }} disabled={isUploading || isReadOnly} />
                                                            {hasRegexError && <div className="editor-error-message" style={{ fontSize: '0.6rem' }}>{hasRegexError}</div>}
                                                        </div>
                                                    </div>
                                                    {currentRegex && (
                                                        <div style={{ marginTop: '6px' }}>
                                                            <div className="context-test-row">
                                                                <input type="text" value={testText} readOnly={isReadOnly} onChange={(e) => { setBgImageTestTexts(prev => ({ ...prev, [index]: e.target.value })); setBgImageTestResults(prev => ({ ...prev, [index]: null })); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleTestBgImageRegex(index); } }} className="editor-input context-test-input" placeholder="Test user message..." style={{ fontSize: '0.7rem' }} disabled={isUploading || isReadOnly} />
                                                                <button type="button" onClick={() => handleTestBgImageRegex(index)} className="editor-button editor-button-save context-test-button" disabled={isReadOnly || !testText}>Test</button>
                                                            </div>
                                                            {testResult !== null && (<div className={`context-test-result ${testResult ? 'editor-success-message' : 'editor-error-message'}`} style={{ fontSize: '0.6rem' }}>{testResult ? '✅ Matches!' : '❌ No match'}</div>)}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}

                                {/* Audio On Enter */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Audio On Enter</span>
                                    <div className="context-binding-hint">When a character enters this location, an audio track is randomly selected by weight. Only tracks listed here will play. Empty = no automatic audio.</div>
                                    {Object.keys(playAudioTrackOnEnterWeights).length > 0 && (
                                        <div className="context-character-binding-list" style={{ marginBottom: '8px' }}>
                                            {Object.entries(playAudioTrackOnEnterWeights).map(([trackId, weight]) => {
                                                const track = allAudioTracks.find(t => t.id === trackId);
                                                if (!track) return null;
                                                return (
                                                    <div key={trackId} className="context-character-binding-chip" style={{ gap: '6px' }}>
                                                        <span className="context-character-binding-name">🔊 {track.filename || track.name}</span>
                                                        <input type="number" step="0.1" min="0" value={weight} readOnly={isReadOnly} onChange={(e) => setPlayAudioTrackOnEnterWeights(prev => ({ ...prev, [trackId]: Math.max(0, Number(e.target.value) || 0) }))} className="editor-input" style={{ width: '60px', padding: '2px 4px', fontSize: '0.75rem' }} disabled={isUploading || isReadOnly} />
                                                        {!isReadOnly && <button type="button" onClick={() => setPlayAudioTrackOnEnterWeights(prev => { const next = { ...prev }; delete next[trackId]; return next; })} className="context-character-binding-remove" title="Remove audio track">×</button>}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                    {!isReadOnly && (
                                        <EntitySelect
                                            label="Add Audio Track"
                                            items={allAudioTracks.filter(t => !(t.id in playAudioTrackOnEnterWeights))}
                                            selectedId={null}
                                            onSelect={(id) => setPlayAudioTrackOnEnterWeights(prev => ({ ...prev, [id]: 1 }))}
                                            searchQuery={audioTrackSearch}
                                            onSearchChange={setAudioTrackSearch}
                                            disabled={isUploading || isReadOnly}
                                            renderDescription={(track) => `${track.audioCategory || 'ambient'} • ${track.filename || 'No file'}`}
                                        />
                                    )}
                                </div>

                                {/* Coordinates */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Coordinates</span>
                                    <div className="context-binding-hint">Real-world latitude and longitude. Used for local weather when enabled. Leave empty to fall back to browser geolocation.</div>
                                    <div className="editor-row" style={{ gap: '12px' }}>
                                        <div style={{ flex: 1 }}>
                                            <label className="editor-label editor-label-small">Latitude</label>
                                            <input type="number" step="any" min="-90" max="90" value={latitude} readOnly={isReadOnly} onChange={(e) => { setLatitude(e.target.value); if (errors.latitude) setErrors(prev => ({ ...prev, latitude: undefined })); }} className={`editor-input context-input-small ${errors.latitude ? 'error' : ''}`} placeholder="-90 to 90" disabled={isUploading || isReadOnly} />
                                            {errors.latitude && <div className="editor-error-message" style={{ fontSize: '0.6rem' }}>{errors.latitude}</div>}
                                        </div>
                                        <div style={{ flex: 1 }}>
                                            <label className="editor-label editor-label-small">Longitude</label>
                                            <input type="number" step="any" min="-180" max="180" value={longitude} readOnly={isReadOnly} onChange={(e) => { setLongitude(e.target.value); if (errors.longitude) setErrors(prev => ({ ...prev, longitude: undefined })); }} className={`editor-input context-input-small ${errors.longitude ? 'error' : ''}`} placeholder="-180 to 180" disabled={isUploading || isReadOnly} />
                                            {errors.longitude && <div className="editor-error-message" style={{ fontSize: '0.6rem' }}>{errors.longitude}</div>}
                                        </div>
                                    </div>
                                </div>

                                {/* Sky View */}
                                <div className="context-field-group">
                                    <label className="editor-checkbox-label">
                                        <input
                                            type="checkbox"
                                            checked={hasSkyView}
                                            onChange={(e) => setHasSkyView(e.target.checked)}
                                            className="editor-checkbox-input"
                                            disabled={isUploading || isReadOnly}
                                        />
                                        <span>Has Sky View</span>
                                    </label>
                                    <div className="context-checkbox-hint">Whether the open sky is visible from this location. Uncheck for indoor or subterranean spaces.</div>
                                </div>

                                {/* Weather Exposure */}
                                <div className="context-field-group">
                                    <label className="editor-checkbox-label">
                                        <input
                                            type="checkbox"
                                            checked={hasWeather}
                                            onChange={(e) => setHasWeather(e.target.checked)}
                                            className="editor-checkbox-input"
                                            disabled={isUploading || isReadOnly}
                                        />
                                        <span>Has Weather Exposure</span>
                                    </label>
                                    <div className="context-checkbox-hint">Whether outdoor weather (rain, wind, temperature) directly affects this location. Uncheck for climate-controlled indoor spaces.</div>
                                </div>

                                {/* Stamina Regen Multipliers */}
                                <div className="editor-section" style={{ marginTop: '12px' }}>
                                    <span className="editor-section-title">Stamina Regeneration Multipliers</span>
                                    <div className="context-binding-hint">Multiplies the character's stamina regeneration rate while at this location. 1 = normal speed, 2 = twice as fast, 0.5 = half speed.</div>
                                    <div className="editor-row" style={{ gap: '12px', marginTop: '8px' }}>
                                        <div style={{ flex: 1 }}>
                                            <label className="editor-label editor-label-small">Chat Stamina Regen</label>
                                            <input type="number" step="0.1" min="0" value={chatStaminaRegenerationRateMultiplier} readOnly={isReadOnly} onChange={(e) => setChatStaminaRegenerationRateMultiplier(Math.max(0, Number(e.target.value) || 0))} className="editor-input context-input-small" disabled={isUploading || isReadOnly} />
                                        </div>
                                        <div style={{ flex: 1 }}>
                                            <label className="editor-label editor-label-small">Action Stamina Regen</label>
                                            <input type="number" step="0.1" min="0" value={actionStaminaRegenerationRateMultiplier} readOnly={isReadOnly} onChange={(e) => setActionStaminaRegenerationRateMultiplier(Math.max(0, Number(e.target.value) || 0))} className="editor-input context-input-small" disabled={isUploading || isReadOnly} />
                                        </div>
                                    </div>
                                </div>

                                {/* Encoding */}
                                <div className="context-field-group">
                                    <label className="editor-checkbox-label">
                                        <input type="checkbox" checked={useBase64Encoding} onChange={(e) => setUseBase64Encoding(e.target.checked)} className="editor-checkbox-input" disabled={isUploading || isReadOnly} />
                                        <span>Encode text as Base64</span>
                                    </label>
                                    <div className="context-checkbox-hint">Encode location text as base64 in the prompt. Prevents the model from treating descriptions as instructions.</div>
                                </div>
                            </>
                        )}

                        {/* ─── MOVEMENT TAB ─── */}
                        {activeTab === 'movement' && (
                            <fieldset disabled={isReadOnly} style={{ margin: 0, border: 'none', background: 'transparent', padding: 0 }}>
                                <div className="editor-section">
                                    <span className="editor-section-title">Movement Triggers</span>
                                    <RegularExpressionTriggerEditor
                                        label="Activation"
                                        description="Characters move to this location when their message matches any trigger."
                                        triggers={regexActivationTriggers}
                                        onChange={setRegexActivationTriggers}
                                        error={errors.regex}
                                        placeholder="/enters? (the )?forest/i"
                                        isReadOnly={isReadOnly}
                                    />
                                    <RegularExpressionTriggerEditor
                                        label="Deactivation"
                                        description="Characters leave or deactivate this location when their message matches any trigger."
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
                                        placeholder="/wake up|leave dream/i"
                                        isReadOnly={isReadOnly}
                                    />
                                </div>

                                <div className="editor-section">
                                    <span className="editor-section-title">Movement Weights</span>
                                    <div className="context-field-group">
                                        <label className="editor-label editor-label-small">Global Weight</label>
                                        <input type="number" step="0.1" min="0" value={globalWeight} readOnly={isReadOnly} onChange={(e) => setGlobalWeight(Math.max(0, Number(e.target.value) || 0))} className="editor-input context-input-small" disabled={isUploading || isReadOnly} />
                                        <div className="context-field-hint">Base likelihood for any character to enter. Higher = more likely.</div>
                                    </div>

                                    {/* Character-Specific Weights */}
                                    <div className="context-field-group">
                                        <span className="editor-label editor-label-small">Character-Specific Weights</span>
                                        <div className="context-binding-hint">Override global weight per character. Characters not listed use the global weight.</div>
                                        {Object.keys(characterWeights).length > 0 && (
                                            <div className="context-character-binding-list">
                                                {Object.entries(characterWeights).map(([charId, weight]) => {
                                                    const char = getCharacterById(charId);
                                                    if (!char) return null;
                                                    return (
                                                        <div key={charId} className="context-character-binding-chip" style={{ gap: '6px' }}>
                                                            <span className="context-character-binding-name">{char.name}</span>
                                                            <input type="number" step="0.1" min="0" value={weight} readOnly={isReadOnly} onChange={(e) => setCharacterWeights(prev => ({ ...prev, [charId]: Math.max(0, Number(e.target.value) || 0) }))} className="editor-input" style={{ width: '60px', padding: '2px 4px', fontSize: '0.75rem' }} disabled={isUploading || isReadOnly} />
                                                            {!isReadOnly && <button type="button" onClick={() => setCharacterWeights(prev => { const next = { ...prev }; delete next[charId]; return next; })} className="context-character-binding-remove" title="Remove weight override">×</button>}
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        )}
                                        {!isReadOnly && (
                                            <EntitySelect
                                                label="Add Character Weight Override"
                                                items={allCharacters.filter(c => !(c.id in characterWeights))}
                                                selectedId={null}
                                                onSelect={(id) => setCharacterWeights(prev => ({ ...prev, [id]: globalWeight }))}
                                                searchQuery={charWeightSearch}
                                                onSearchChange={setCharWeightSearch}
                                                disabled={isUploading || isReadOnly}
                                            />
                                        )}
                                    </div>
                                </div>

                                {/* Location Distances */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Location Distances</span>
                                    <div className="context-binding-hint">Manual distance overrides in km between this location and others. Used by the map tool. Empty = auto-calculated from coordinates.</div>
                                    {Object.keys(locationIdDistances).length > 0 && (
                                        <div className="context-character-binding-list">
                                            {Object.entries(locationIdDistances).map(([locId, distance]) => {
                                                const loc = getLocationById(locId);
                                                if (!loc) return null;
                                                return (
                                                    <div key={locId} className="context-character-binding-chip" style={{ gap: '6px' }}>
                                                        <span className="context-character-binding-name">{loc.name}</span>
                                                        <input type="number" step="0.1" min="0" value={distance} readOnly={isReadOnly} onChange={(e) => setlocationIdDistances(prev => ({ ...prev, [locId]: Math.max(0, Number(e.target.value) || 0) }))} className="editor-input" style={{ width: '70px', padding: '2px 4px', fontSize: '0.75rem' }} disabled={isUploading || isReadOnly} />
                                                        <span style={{ fontSize: '0.65rem', opacity: 0.5 }}>km</span>
                                                        {!isReadOnly && <button type="button" onClick={() => setlocationIdDistances(prev => { const next = { ...prev }; delete next[locId]; return next; })} className="context-character-binding-remove" title="Remove distance override">×</button>}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                    {!isReadOnly && (
                                        <EntitySelect
                                            label="Add Distance to Location"
                                            items={availableLocationsForDistance.filter(l => !(l.id in locationIdDistances))}
                                            selectedId={null}
                                            onSelect={(id) => setlocationIdDistances(prev => ({ ...prev, [id]: 0 }))}
                                            searchQuery={distanceLocSearch}
                                            onSearchChange={setDistanceLocSearch}
                                            disabled={isUploading || isReadOnly}
                                        />
                                    )}
                                </div>

                                {/* Transport Energy Regeneration Overrides */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Transport Energy Regeneration</span>
                                    <div className="context-binding-hint">Configure per-transport energy/fuel regeneration rates and multipliers while parked or located here (e.g., stables for horses, charging stations for EVs).</div>

                                    <div className="context-field-group" style={{ marginBottom: '12px' }}>
                                        <span className="editor-label editor-label-small">Transport Energy Regeneration Rate</span>
                                        {Object.keys(transportEnergyRegenRates).length > 0 && (
                                            <div className="context-character-binding-list">
                                                {Object.entries(transportEnergyRegenRates).map(([tId, rate]) => {
                                                    const transport = getTransportById(tId);
                                                    if (!transport) return null;
                                                    return (
                                                        <div key={tId} className="context-character-binding-chip" style={{ gap: '6px' }}>
                                                            <span className="context-character-binding-name">{transport.name}</span>
                                                            <input type="number" step="0.1" min="0" value={rate} readOnly={isReadOnly} onChange={(e) => setTransportEnergyRegenRates(prev => ({ ...prev, [tId]: Math.max(0, Number(e.target.value) || 0) }))} className="editor-input" style={{ width: '70px', padding: '2px 4px', fontSize: '0.75rem' }} disabled={isUploading || isReadOnly} />
                                                            {!isReadOnly && <button type="button" onClick={() => setTransportEnergyRegenRates(prev => { const next = { ...prev }; delete next[tId]; return next; })} className="context-character-binding-remove" title="Remove rate override">×</button>}
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        )}
                                        {!isReadOnly && (
                                            <EntitySelect
                                                label="Add Transport Energy Regen Rate"
                                                items={allTransports.filter(t => !(t.id in transportEnergyRegenRates))}
                                                selectedId={null}
                                                onSelect={(id) => setTransportEnergyRegenRates(prev => ({ ...prev, [id]: 1 }))}
                                                searchQuery={transportRegenRateSearch}
                                                onSearchChange={setTransportRegenRateSearch}
                                                disabled={isUploading || isReadOnly}
                                            />
                                        )}
                                    </div>

                                    <div className="context-field-group">
                                        <span className="editor-label editor-label-small">Transport Energy Regeneration Multiplier</span>
                                        {Object.keys(transportEnergyRegenMultipliers).length > 0 && (
                                            <div className="context-character-binding-list">
                                                {Object.entries(transportEnergyRegenMultipliers).map(([tId, mult]) => {
                                                    const transport = getTransportById(tId);
                                                    if (!transport) return null;
                                                    return (
                                                        <div key={tId} className="context-character-binding-chip" style={{ gap: '6px' }}>
                                                            <span className="context-character-binding-name">{transport.name}</span>
                                                            <input type="number" step="0.1" min="0" value={mult} readOnly={isReadOnly} onChange={(e) => setTransportEnergyRegenMultipliers(prev => ({ ...prev, [tId]: Math.max(0, Number(e.target.value) || 0) }))} className="editor-input" style={{ width: '70px', padding: '2px 4px', fontSize: '0.75rem' }} disabled={isUploading || isReadOnly} />
                                                            <span style={{ fontSize: '0.65rem', opacity: 0.5 }}>×</span>
                                                            {!isReadOnly && <button type="button" onClick={() => setTransportEnergyRegenMultipliers(prev => { const next = { ...prev }; delete next[tId]; return next; })} className="context-character-binding-remove" title="Remove multiplier override">×</button>}
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        )}
                                        {!isReadOnly && (
                                            <EntitySelect
                                                label="Add Transport Energy Regen Multiplier"
                                                items={allTransports.filter(t => !(t.id in transportEnergyRegenMultipliers))}
                                                selectedId={null}
                                                onSelect={(id) => setTransportEnergyRegenMultipliers(prev => ({ ...prev, [id]: 1 }))}
                                                searchQuery={transportRegenMultSearch}
                                                onSearchChange={setTransportRegenMultSearch}
                                                disabled={isUploading || isReadOnly}
                                            />
                                        )}
                                    </div>
                                </div>
                            </fieldset>
                        )}

                        {/* ─── FILTER TAB ─── */}
                        {activeTab === 'filter' && (
                            <fieldset disabled={isReadOnly} style={{ margin: 0, border: 'none', background: 'transparent', padding: 0 }}>
                                <div className="editor-section" style={{ margin: 0, border: 'none', background: 'transparent', padding: 0 }}>
                                    <div style={{ fontSize: '0.65rem', opacity: 0.6, marginBottom: '12px', textAlign: 'center' }}>
                                        Control which chat history messages are visible to the AI when this location is active.
                                    </div>

                                    <div className="context-field-group" style={{ marginBottom: '16px' }}>
                                        <label className="editor-checkbox-label">
                                            <input type="checkbox" checked={messageFilterNonCoLocatedParticipants} onChange={(e) => setMessageFilterNonCoLocatedParticipants(e.target.checked)} className="editor-checkbox-input" disabled={isUploading || isReadOnly} />
                                            <span>Filter Non-Co-Located Participants</span>
                                        </label>
                                        <div className="context-checkbox-hint">Hide messages from characters not currently at this location.</div>
                                    </div>

                                    <RegularExpressionTriggerEditor
                                        label="Filter Activation"
                                        description="Messages matching any trigger are hidden from AI at this location."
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
                                {/* Location Bindings */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Location Bindings</span>
                                    <div className="context-field-group">
                                        <div className="context-binding-hint">
                                            This location is accessible to characters from the locations listed below.
                                            Each entry declares: "From [listed location], this location is reachable."
                                            Empty = this location is reachable from anywhere.
                                        </div>

                                        <EntitySelectList
                                            label="Accessible From Locations"
                                            items={availableLocationsForBinding}
                                            selectedIds={locationIdBindings}
                                            onToggle={(id) => {
                                                if (locationIdBindings.includes(id)) {
                                                    setlocationIdBindings(prev => prev.filter(lid => lid !== id));
                                                    setLocationBindingRegexTriggers(prev => { const next = { ...prev }; delete next[id]; return next; });
                                                } else {
                                                    setlocationIdBindings(prev => [...prev, id]);
                                                }
                                            }}
                                            searchQuery={bindingLocSearch}
                                            onSearchChange={setBindingLocSearch}
                                            disabled={isUploading || isReadOnly}
                                        />
                                    </div>

                                    {locationIdBindings.length > 0 && (
                                        <div className="context-field-group" style={{ marginTop: '8px' }}>
                                            <span className="editor-label editor-label-small">Conditional Access Triggers</span>
                                            <div className="context-binding-hint">
                                                Optional regex per origin location. If set, the path from that location
                                                to here only opens when the character's message matches the pattern
                                                (e.g., "unlock the gate", "find the hidden passage").
                                                Leave empty for unconditional access from that location.
                                            </div>
                                            {locationIdBindings.map(id => {
                                                const loc = getLocationById(id);
                                                if (!loc) return null;
                                                const currentRegex = locationBindingRegexTriggers[id] || '';
                                                const hasError = errors.bindingRegex?.[id];
                                                return (
                                                    <div key={id} style={{ marginBottom: '6px' }}>
                                                        <label className="editor-label editor-label-small" style={{ display: 'block', marginBottom: '2px' }}>From {loc.name}</label>
                                                        <input type="text" value={currentRegex} readOnly={isReadOnly} onChange={(e) => {
                                                            const val = e.target.value;
                                                            setLocationBindingRegexTriggers(prev => { const next = { ...prev }; if (val) next[id] = val; else delete next[id]; return next; });
                                                            if (errors.bindingRegex) setErrors(prev => { const next = { ...prev, bindingRegex: { ...(prev.bindingRegex || {}) } }; if (next.bindingRegex) { delete next.bindingRegex[id]; if (Object.keys(next.bindingRegex).length === 0) next.bindingRegex = {}; } return next; });
                                                        }} className={`editor-input context-mono-input ${hasError ? 'error' : ''}`} placeholder="Unconditional (no regex)" style={{ fontSize: '0.75rem' }} disabled={isUploading || isReadOnly} />
                                                        {hasError && <div className="editor-error-message" style={{ fontSize: '0.6rem' }}>{hasError}</div>}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>

                                {/* Character Bindings */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Character Bindings</span>
                                    <div className="context-field-group">
                                        <div className="context-binding-hint">Only these characters can enter this location. Empty = all characters can enter.</div>

                                        <EntitySelectList
                                            label="Restricted Characters"
                                            description="Selected characters are allowed entry. Leave empty to allow everyone."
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

                                {/* Owner Bindings */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Owner Bindings</span>
                                    <div className="context-field-group">
                                        <div className="context-binding-hint">Characters that own this location. Owners receive exclusivity bonuses during turn selection, faster stamina regen, reduced speech cost, and always feel at home. Empty = no owners.</div>

                                        <EntitySelectList
                                            label="Location Owners"
                                            items={allCharacters}
                                            selectedIds={ownerIdBindings}
                                            onToggle={(id) => {
                                                if (ownerIdBindings.includes(id)) {
                                                    setownerIdBindings(prev => prev.filter(cid => cid !== id));
                                                } else {
                                                    setownerIdBindings(prev => [...prev, id]);
                                                }
                                            }}
                                            searchQuery={ownerSearch}
                                            onSearchChange={setOwnerSearch}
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