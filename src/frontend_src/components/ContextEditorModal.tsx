// src/frontend_src/components/ContextEditorModal.tsx

import type React from 'react';
import { useState, useEffect, useRef } from 'react';
import type { Context, searchEngine, linkFetchMode, RegularExpressionTrigger } from '../types';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { getContextImageUrl, uploadContextImage, cloneContextImage } from '../storages/serverStorage';
import { v4 as uuidv4 } from 'uuid';
import { getLanguageModelEngine } from '../services/LanguageModelEngine';
import { parseCharacterCard, type ParsedCharacterCardExtended } from '../utilities/characterCardParser';
import { useChatStore } from '../hooks/useChatStore';
import { RegularExpressionTriggerEditor } from './RegularExpressionTriggerEditor';
import { FileDropArea } from './FileDropArea';
import { ImageList, type ImageEntry } from './ImageList';
import { EntitySelectList } from './EntitySelectList';
import { SelectDropdown, type DropdownOption } from './SelectDropdown';
import '../main.css';

const tokenEngine = getLanguageModelEngine();

const SEARCH_ENGINE_OPTIONS: ReadonlyArray<DropdownOption<searchEngine>> = [
    { value: 'Google', label: 'Google' },
    { value: 'Bing', label: 'Bing' },
    { value: 'DuckDuckGo', label: 'DuckDuckGo' },
    { value: 'Yandex', label: 'Yandex' },
    { value: 'Baidu', label: 'Baidu' },
];

const FETCH_MODE_OPTIONS: ReadonlyArray<DropdownOption<linkFetchMode>> = [
    { value: 'full', label: 'Full — Use entire page content as-is' },
    { value: 'extract', label: 'Extract — Keep only structured data (headings, lists, definitions)' },
    { value: 'summary', label: 'Summary — Condense via LLM before injecting' },
];

type ContextTabId = 'general' | 'web' | 'detection' | 'filter' | 'lorebook';

export function ContextEditorModal() {
    const {
        allCharacters,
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
    } = entityModals.getModalProperties<Context>('context');

    const [activeTab, setActiveTab] = useState<ContextTabId>('general');

    const [name, setName] = useState(selectedItem?.name || '');
    const [description, setDescription] = useState(selectedItem?.description || '');
    const [text, setText] = useState(selectedItem?.text || '');

    const [images, setImages] = useState<ImageEntry[]>(() => {
        if (selectedItem?.images && selectedItem.images.length > 0) {
            return selectedItem.images.map(filename => ({
                type: 'existing',
                filename,
                previewUrl: getContextImageUrl(selectedItem.id, filename) || `/user_data/context_images/${selectedItem.id}/${filename}`,
            }));
        }
        return [];
    });

    const [isUploading, setIsUploading] = useState(false);
    const [useBase64Encoding, setUseBase64Encoding] = useState<boolean>(selectedItem?.useBase64Encoding ?? false);

    const [regexActivationTriggers, setRegexActivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.regularExpressionActivationTriggers ?? []);
    const [regexDeactivationTriggers, setRegexDeactivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.regularExpressionDeactivationTriggers ?? []);
    const [regexExclusionActivationTriggers, setRegexExclusionActivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.regularExpressionExclusionActivationTriggers ?? []);
    const [regexExclusionDeactivationTriggers, setRegexExclusionDeactivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.regularExpressionExclusionDeactivationTriggers ?? []);
    const [messageFilterActivationTriggers, setMessageFilterActivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.messageFilterRegularExpressionActivationTriggers ?? []);
    const [messageFilterDeactivationTriggers, setMessageFilterDeactivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.messageFilterRegularExpressionDeactivationTriggers ?? []);
    const [messageFilterExclusionActivationTriggers, setMessageFilterExclusionActivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.messageFilterRegularExpressionExclusionActivationTriggers ?? []);
    const [messageFilterExclusionDeactivationTriggers, setMessageFilterExclusionDeactivationTriggers] = useState<RegularExpressionTrigger[]>(selectedItem?.messageFilterRegularExpressionExclusionDeactivationTriggers ?? []);

    const [errors, setErrors] = useState<Record<string, string | undefined>>({});
    const cardImportRef = useRef<HTMLInputElement>(null);

    const [textnumberOfTokens, setTextnumberOfTokens] = useState(0);
    const tokenDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const [tokenBudget, setTokenBudget] = useState<number>(selectedItem?.tokenBudget ?? 0);
    const [maximumRecursionDepth, setMaximumRecursionDepth] = useState<number>(selectedItem?.maximumRecursionDepth ?? 5);
    const [insertionDepth, setInsertionDepth] = useState<number>(selectedItem?.insertionDepth ?? 0);

    const [characterIdBindings, setcharacterIdBindings] = useState<string[]>(selectedItem?.characterIdBindings ?? []);
    const [locationIdBindings, setlocationIdBindings] = useState<string[]>(selectedItem?.locationIdBindings ?? []);
    const [transportIdBindings, settransportIdBindings] = useState<string[]>(selectedItem?.transportIdBindings ?? []);
    const [eventIdBindings, seteventIdBindings] = useState<string[]>(selectedItem?.eventIdBindings ?? []);

    const [charBindSearch, setCharBindSearch] = useState('');
    const [locBindSearch, setLocBindSearch] = useState('');
    const [transportBindSearch, setTransportBindSearch] = useState('');
    const [eventBindSearch, setEventBindSearch] = useState('');

    const [urls, setUrls] = useState<string[]>(selectedItem?.urls ?? []);
    const [newUrlInput, setNewUrlInput] = useState('');
    const [linkMaxDepth, setLinkMaxDepth] = useState<number>(selectedItem?.maximumLinkDepth ?? 3);
    const [linkFetchMode, setLinkFetchMode] = useState<linkFetchMode>(selectedItem?.linkFetchMode || 'full');
    const [fetchCacheTimeToLiveMs, setFetchCacheTimeToLiveMs] = useState<number>(selectedItem?.fetchCacheTimeToLiveMs ?? 300000);

    const [searchTerms, setSearchTerms] = useState<string[]>(selectedItem?.searchTerms ?? []);
    const [newSearchTermInput, setNewSearchTermInput] = useState('');
    const [searchEngine, setSearchEngine] = useState<searchEngine>(selectedItem?.searchEngine || 'Google');

    const [includeLinkImages, setIncludeLinkImages] = useState<boolean>(selectedItem?.includeLinkImages ?? false);
    const [limitLinksToSubdirectory, setLimitLinksToSubdirectory] = useState<boolean>(selectedItem?.limitLinksToSubdirectory ?? false);

    useEffect(() => {
        const state = useChatStore.getState();
        const selectedLanguageModel = state.selectedLanguageModel;
        const runningLanguageModels = state.runningLanguageModels;
        if (selectedLanguageModel) {
            tokenEngine.setRunningModels(runningLanguageModels ?? {});
            tokenEngine.setContext(selectedLanguageModel);
        }
        const initialText = selectedItem?.text || '';
        if (!initialText) return;
        const rafId = requestAnimationFrame(() => {
            tokenEngine.countTokens(initialText).then(count => setTextnumberOfTokens(count));
        });
        return () => cancelAnimationFrame(rafId);
    }, [selectedItem]);

    useEffect(() => {
        let cancelled = false;
        if (tokenDebounceRef.current) clearTimeout(tokenDebounceRef.current);
        tokenDebounceRef.current = setTimeout(async () => {
            const count = await tokenEngine.countTokens(text);
            if (!cancelled) setTextnumberOfTokens(count);
        }, 400);
        return () => {
            cancelled = true;
            if (tokenDebounceRef.current) clearTimeout(tokenDebounceRef.current);
        };
    }, [text]);

    const validate = (): boolean => {
        const newErrors: Record<string, string | undefined> = {};
        if (!name) newErrors.name = 'Name is required.';

        const hasUrls = urls.length > 0;
        const hasSearchTerms = searchTerms.length > 0;
        const hasText = text.length > 0;
        const hasImages = images.length > 0;

        if (!hasText && !hasImages && !hasUrls && !hasSearchTerms) {
            newErrors.text = 'Either text, images, URLs, or search terms are required.';
            newErrors.images = 'Either text, images, URLs, or search terms are required.';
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

        for (const url of urls) {
            if (!/^https?:\/\//i.test(url)) continue;
            try {
                const parsed = new URL(url);
                if (!['http:', 'https:'].includes(parsed.protocol)) { newErrors.urls = `URL "${url}" must use http:// or https:// protocol.`; break; }
            } catch { newErrors.urls = `URL "${url}" is not a valid URL.`; break; }
        }

        setErrors(newErrors);
        return Object.keys(newErrors).length === 0 && valid;
    };

    const handleAddUrl = () => {
        const trimmed = newUrlInput;
        if (!trimmed || urls.includes(trimmed)) return;
        setUrls(prev => [...prev, trimmed]);
        setNewUrlInput('');
        if (errors.urls) setErrors(prev => ({ ...prev, urls: undefined }));
    };

    const handleRemoveUrl = (index: number) => setUrls(prev => prev.filter((_, i) => i !== index));

    const handleUrlInputKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') { e.preventDefault(); handleAddUrl(); }
    };

    const handleAddSearchTerm = () => {
        const trimmed = newSearchTermInput;
        if (!trimmed || searchTerms.includes(trimmed)) return;
        setSearchTerms(prev => [...prev, trimmed]);
        setNewSearchTermInput('');
    };

    const handleRemoveSearchTerm = (index: number) => setSearchTerms(prev => prev.filter((_, i) => i !== index));

    const handleSearchTermInputKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') { e.preventDefault(); handleAddSearchTerm(); }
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

    const handleCardImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        e.target.value = '';
        const card = await parseCharacterCard(file);
        if (!card) { setErrors(prev => ({ ...prev, text: 'Not a valid character card PNG.' })); return; }
        const extended = card as ParsedCharacterCardExtended;
        if (!extended.lorebookContexts || extended.lorebookContexts.length === 0) { setErrors(prev => ({ ...prev, text: 'No lorebook entries found in this character card.' })); return; }
        const firstEntry = extended.lorebookContexts[0];
        if (firstEntry.name && !name) setName(firstEntry.name);
        if (firstEntry.text && !text) setText(firstEntry.text);
        if (firstEntry.regularExpressionActivationTriggers && firstEntry.regularExpressionActivationTriggers.length > 0 && regexActivationTriggers.length === 0) {
            setRegexActivationTriggers(firstEntry.regularExpressionActivationTriggers);
        }
        if (firstEntry.insertionDepth !== undefined && insertionDepth === 0) setInsertionDepth(firstEntry.insertionDepth);
        if (firstEntry.tokenBudget !== undefined && tokenBudget === 0) setTokenBudget(firstEntry.tokenBudget);
        setErrors({});
    };

    const buildContextFromForm = async (isNewClone: boolean): Promise<Context | null> => {
        if (!validate()) return null;

        const contextId = isNewClone ? uuidv4() : (selectedItem?.id || uuidv4());

        let finalImageFilenames: string[] = [];

        setIsUploading(true);
        try {
            // ─── CLONE EXISTING ASSETS IF CLONING ───────────────────────────
            if (isNewClone && selectedItem) {
                for (const img of images) {
                    if (img.type === 'existing') {
                        const cloned = await cloneContextImage(selectedItem.id, contextId, img.filename);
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
                    filesToUpload.map(file => uploadContextImage(contextId, file))
                );
                finalImageFilenames = [...finalImageFilenames, ...uploadedFilenames];
            }
        } catch (error) {
            console.error("Failed to process context images:", error);
            alert("Failed to upload/clone images. Context not saved.");
            return null;
        } finally {
            setIsUploading(false);
        }

        const now = Date.now();
        const hasUrls = urls.length > 0;
        const hasSearchTerms = searchTerms.length > 0;
        const hasWebContent = hasUrls || hasSearchTerms;

        const filterTriggers = (trs: RegularExpressionTrigger[]) => {
            const filtered = trs.filter(t => t.trigger);
            return filtered.length > 0 ? filtered : undefined;
        };

        return {
            id: contextId,
            name: isNewClone ? `${name} (Clone)` : name,
            description: description || undefined,
            text: text || undefined,
            images: finalImageFilenames.length > 0 ? finalImageFilenames : undefined,
            regularExpressionActivationTriggers: filterTriggers(regexActivationTriggers),
            regularExpressionDeactivationTriggers: filterTriggers(regexDeactivationTriggers),
            regularExpressionExclusionActivationTriggers: filterTriggers(regexExclusionActivationTriggers),
            regularExpressionExclusionDeactivationTriggers: filterTriggers(regexExclusionDeactivationTriggers),
            messageFilterRegularExpressionActivationTriggers: filterTriggers(messageFilterActivationTriggers),
            messageFilterRegularExpressionDeactivationTriggers: filterTriggers(messageFilterDeactivationTriggers),
            messageFilterRegularExpressionExclusionActivationTriggers: filterTriggers(messageFilterExclusionActivationTriggers),
            messageFilterRegularExpressionExclusionDeactivationTriggers: filterTriggers(messageFilterExclusionDeactivationTriggers),
            useBase64Encoding,
            tokenBudget: tokenBudget > 0 ? tokenBudget : undefined,
            maximumRecursionDepth: maximumRecursionDepth !== 5 ? maximumRecursionDepth : undefined,
            insertionDepth: insertionDepth !== 0 ? insertionDepth : undefined,
            characterIdBindings: characterIdBindings.length > 0 ? characterIdBindings : undefined,
            locationIdBindings: locationIdBindings.length > 0 ? locationIdBindings : undefined,
            transportIdBindings: transportIdBindings.length > 0 ? transportIdBindings : undefined,
            eventIdBindings: eventIdBindings.length > 0 ? eventIdBindings : undefined,
            urls: hasUrls ? [...urls] : undefined,
            includeLinkImages: hasWebContent ? includeLinkImages : undefined,
            maximumLinkDepth: hasWebContent ? linkMaxDepth : undefined,
            limitLinksToSubdirectory: hasWebContent ? (limitLinksToSubdirectory ?? false) : false,
            linkFetchMode: hasWebContent ? linkFetchMode : undefined,
            fetchCacheTimeToLiveMs: hasWebContent ? fetchCacheTimeToLiveMs : undefined,
            searchTerms: hasSearchTerms ? [...searchTerms] : undefined,
            searchEngine: hasSearchTerms ? searchEngine : undefined,
            firstCreatedTimestamp: isNewClone ? now : (selectedItem?.firstCreatedTimestamp || now),
            lastUpdatedTimestamp: now,
        };
    };

    const handleSubmit = async () => {
        const context = await buildContextFromForm(false);
        if (!context) return;
        await onSave(context);
        onClose();
    };

    const handleClone = async () => {
        const cloned = await buildContextFromForm(true);
        if (!cloned) return;
        await onSave(cloned);
        onClose();
    };

    const hasText = text.length > 0;
    const hasImages = images.length > 0;
    const hasUrls = urls.length > 0;
    const hasSearchTerms = searchTerms.length > 0;
    const hasWebContent = hasUrls || hasSearchTerms;
    const textRequiresAsterisk = !hasImages && !hasWebContent;
    const imagesRequiresAsterisk = !hasText && !hasWebContent;

    const contextTabs: { id: ContextTabId; label: string; icon: string }[] = [
        { id: 'general', label: 'General', icon: '📝' },
        { id: 'web', label: 'Web', icon: '🌐' },
        { id: 'detection', label: 'Detection', icon: '🔍' },
        { id: 'filter', label: 'Filter', icon: '🚫' },
        { id: 'lorebook', label: 'Lorebook', icon: '📚' },
    ];

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <FileDropArea
                    acceptedTypes={['image']}
                    disabled={isUploading || isReadOnly}
                    onDropFiles={handleImageFilesAdded}
                    overlayTitle="Drop Context Images"
                    overlaySubtitle="Drop image files here to attach to this context"
                >
                    <div className="modal-header">
                        <h2>{(selectedItem ? `${(isReadOnly) ? 'View' : 'Edit'} Context` : 'Create New Context')}</h2>
                        <div className="editor-modal-actions">
                            <button type="button" className="editor-button editor-button-cancel" onClick={onClose} disabled={isUploading}>
                                {isReadOnly ? 'Close' : 'Cancel'}
                            </button>
                            {!isReadOnly && selectedItem && <button type="button" className="editor-button editor-button-cancel" onClick={handleClone} disabled={isUploading}>Clone</button>}
                            {!isReadOnly && !selectedItem && (
                                <button type="button" className="editor-button editor-button-import" onClick={() => cardImportRef.current?.click()} disabled={isUploading}>Import Card</button>
                            )}
                            {!isReadOnly && <input ref={cardImportRef} type="file" accept="image/png" hidden onChange={handleCardImport} disabled={isUploading} />}
                            {!isReadOnly && <button type="button" className="editor-button editor-button-save" onClick={handleSubmit} disabled={isUploading}>{isUploading ? 'Saving...' : 'Save'}</button>}
                        </div>
                    </div>

                    {/* Tab Bar */}
                    <div className="entity-tab-bar" style={{ padding: '0 20px', marginBottom: 0, borderBottom: '1px solid var(--border)', background: 'var(--social-bg)' }}>
                        {contextTabs.map(tab => (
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
                                    <input type="text" value={name} readOnly={isReadOnly} onChange={(e) => { setName(e.target.value); if (errors.name) setErrors({ ...errors, name: undefined }); }} className={`editor-input ${errors.name ? 'error' : ''}`} placeholder="e.g., Eldoria City Lore" disabled={isUploading || isReadOnly} />
                                    {errors.name && <div className="editor-error-message">{errors.name}</div>}
                                </div>

                                <div className="context-field-group">
                                    <label className="editor-label">Description</label>
                                    <textarea value={description} readOnly={isReadOnly} onChange={(e) => setDescription(e.target.value)} className="editor-textarea" placeholder="Brief description" rows={2} disabled={isUploading || isReadOnly} />
                                </div>

                                <div className="context-field-group">
                                    <label className="editor-label">Text {textRequiresAsterisk && <span className="context-required-asterisk">*</span>}</label>
                                    <textarea value={text} readOnly={isReadOnly} onChange={(e) => { setText(e.target.value); if (errors.text) setErrors({ ...errors, text: undefined }); }} className={`editor-textarea ${errors.text ? 'error' : ''}`} placeholder="Context text content (optional if using images, URLs or search terms)" rows={6} disabled={isUploading || isReadOnly} />
                                    <div className="context-token-count">~{textnumberOfTokens} token(s)</div>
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
                                        <input type="checkbox" checked={useBase64Encoding} onChange={(e) => setUseBase64Encoding(e.target.checked)} className="editor-checkbox-input" disabled={isUploading || isReadOnly} />
                                        <span>Encode text as Base64</span>
                                    </label>
                                </div>
                            </>
                        )}

                        {/* ─── WEB TAB ─── */}
                        {activeTab === 'web' && (
                            <>
                                <div className="context-field-group">
                                    <label className="editor-label editor-label-small">Search Terms</label>
                                    <div className={`context-tag-list ${searchTerms.length === 0 ? 'empty' : ''}`}>
                                        {searchTerms.length === 0 && <div className="context-tag-empty-message">No search terms added.</div>}
                                        {searchTerms.map((term, index) => (
                                            <div key={`${term}-${index}`} className="context-tag-chip">
                                                <span className="context-tag-chip-text">{term}</span>
                                                {!isReadOnly && <button type="button" onClick={() => handleRemoveSearchTerm(index)} className="context-tag-remove-button" title="Remove term">×</button>}
                                            </div>
                                        ))}
                                    </div>
                                    {!isReadOnly && (
                                        <>
                                            <div className="context-add-row">
                                                <input type="text" value={newSearchTermInput} readOnly={isReadOnly} onChange={(e) => setNewSearchTermInput(e.target.value)} onKeyDown={handleSearchTermInputKeyDown} className="editor-input context-add-input" placeholder="magic system eldoria" disabled={isUploading || isReadOnly} />
                                                <button type="button" onClick={handleAddSearchTerm} className="editor-button editor-button-save context-add-button" disabled={!newSearchTermInput || isUploading || isReadOnly}>Add</button>
                                            </div>
                                            <div className="context-add-hint">Press Enter or click Add to add a term.</div>
                                        </>
                                    )}
                                </div>

                                {hasWebContent && (
                                    <div className="context-field-group">
                                        <label className="editor-checkbox-label">
                                            <input type="checkbox" checked={includeLinkImages} onChange={(e) => setIncludeLinkImages(e.target.checked)} className="editor-checkbox-input" disabled={isUploading || isReadOnly} />
                                            <span>Include Link Images</span>
                                        </label>
                                        <div className="context-checkbox-hint">Extract images from fetched pages and include them in summaries.</div>
                                    </div>
                                )}

                                {hasSearchTerms && (
                                    <div className="context-field-group">
                                        <label className="editor-label editor-label-small">Search Engine</label>
                                        <SelectDropdown
                                            value={searchEngine}
                                            onChange={(val) => setSearchEngine(val as searchEngine)}
                                            options={SEARCH_ENGINE_OPTIONS}
                                            disabled={isUploading || isReadOnly}
                                        />
                                    </div>
                                )}

                                <div className="context-field-group">
                                    <label className="editor-label editor-label-small">Direct URLs</label>
                                    <div className="context-url-list">
                                        {urls.length === 0 && <div className="context-url-empty-message">No direct URLs added.</div>}
                                        {urls.map((url, index) => (
                                            <div key={`${url}-${index}`} className="context-url-chip">
                                                <span className="context-url-chip-text">{url}</span>
                                                {!isReadOnly && <button type="button" onClick={() => handleRemoveUrl(index)} className="context-url-remove-button" title="Remove URL">×</button>}
                                            </div>
                                        ))}
                                    </div>
                                    {!isReadOnly && (
                                        <>
                                            <div className="context-add-row">
                                                <input type="text" value={newUrlInput} readOnly={isReadOnly} onChange={(e) => { setNewUrlInput(e.target.value); if (errors.urls) setErrors(prev => ({ ...prev, urls: undefined })); }} onKeyDown={handleUrlInputKeyDown} className={`editor-input context-add-input-mono ${errors.urls && newUrlInput.length > 0 ? 'error' : ''}`} placeholder="https://example.com/lore-page" disabled={isUploading || isReadOnly} />
                                                <button type="button" onClick={handleAddUrl} className="editor-button editor-button-save context-add-button" disabled={!newUrlInput || isUploading || isReadOnly}>Add</button>
                                            </div>
                                            {errors.urls && <div className="editor-error-message">{errors.urls}</div>}
                                        </>
                                    )}
                                </div>

                                {hasWebContent && (
                                    <>
                                        <div className="context-field-group">
                                            <label className="editor-label">Fetch Mode</label>
                                            <SelectDropdown
                                                value={linkFetchMode}
                                                onChange={(val) => setLinkFetchMode(val as linkFetchMode)}
                                                options={FETCH_MODE_OPTIONS}
                                                disabled={isUploading || isReadOnly}
                                            />
                                        </div>
                                        <div className="context-field-group">
                                            <label className="editor-label">Maximum Link Depth</label>
                                            <input type="number" min="0" max="5" value={linkMaxDepth} readOnly={isReadOnly} onChange={(e) => setLinkMaxDepth(Math.max(0, Math.min(5, Number(e.target.value) || 0)))} className="editor-input context-input-right" disabled={isUploading || isReadOnly} />
                                            <div className="context-field-hint">How many levels of links to follow. 0 = no recursion.</div>
                                        </div>
                                        <div className="context-field-group">
                                            <label className="editor-checkbox-label">
                                                <input type="checkbox" checked={limitLinksToSubdirectory} onChange={(e) => setLimitLinksToSubdirectory(e.target.checked)} className="editor-checkbox-input" disabled={isUploading || isReadOnly} />
                                                <span>Limit Links to Subdirectory</span>
                                            </label>
                                            <div className="context-field-hint">Only follow links within the same directory path as the root URL.</div>
                                        </div>
                                        <div className="context-field-group">
                                            <label className="editor-label">Cache Time-To-Live (seconds)</label>
                                            <input type="number" min="0" max="86400" step="60" value={Math.round(fetchCacheTimeToLiveMs / 1000)} readOnly={isReadOnly} onChange={(e) => setFetchCacheTimeToLiveMs(Math.max(0, Number(e.target.value) || 300) * 1000)} className="editor-input context-input-right" disabled={isUploading || isReadOnly} />
                                            <div className="context-field-hint">How long to cache fetched content. 0 = always refetch.</div>
                                        </div>
                                    </>
                                )}
                            </>
                        )}

                        {/* ─── DETECTION TAB ─── */}
                        {activeTab === 'detection' && (
                            <fieldset disabled={isReadOnly} style={{ margin: 0, border: 'none', background: 'transparent', padding: 0 }}>
                                <div className="editor-section" style={{ margin: 0, border: 'none', background: 'transparent', padding: 0 }}>
                                    <RegularExpressionTriggerEditor
                                        label="Activation"
                                        description="Context activates when any trigger matches."
                                        triggers={regexActivationTriggers}
                                        onChange={setRegexActivationTriggers}
                                        error={errors.regex}
                                        isReadOnly={isReadOnly}
                                    />
                                    <RegularExpressionTriggerEditor
                                        label="Deactivation"
                                        description="Deactivates context when any trigger matches."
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
                                        description="Overrides filter — keeps message visible."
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

                        {/* ─── LOREBOOK TAB ─── */}
                        {activeTab === 'lorebook' && (
                            <>
                                <div className="editor-section">
                                    <span className="editor-section-title">Lorebook Settings</span>
                                    <div className="editor-row">
                                        <div>
                                            <label className="editor-label editor-label-small">Token Budget</label>
                                            <input type="number" step="1" min="0" value={tokenBudget} readOnly={isReadOnly} onChange={(e) => setTokenBudget(Math.max(0, Number.parseInt(e.target.value) || 0))} className="editor-input context-input-small" title="Maximum tokens this entry can consume. 0 = auto-estimate." disabled={isUploading || isReadOnly} />
                                            <div className="context-field-hint">0 = auto · bottom dropped first</div>
                                        </div>
                                        <div>
                                            <label className="editor-label editor-label-small">Insertion Depth</label>
                                            <input type="number" step="1" min="0" value={insertionDepth} readOnly={isReadOnly} onChange={(e) => setInsertionDepth(Math.max(0, Number.parseInt(e.target.value) || 0))} className="editor-input context-input-small" title="Where in the prompt to place this entry." disabled={isUploading || isReadOnly} />
                                            <div className="context-field-hint">0 = top · higher = closer to chat</div>
                                        </div>
                                    </div>
                                    <div className="editor-row" style={{ marginTop: '10px' }}>
                                        <div>
                                            <label className="editor-label editor-label-small">Maximum Recursion Depth</label>
                                            <input type="number" step="1" min="0" max="10" value={maximumRecursionDepth} readOnly={isReadOnly} onChange={(e) => setMaximumRecursionDepth(Math.max(0, Math.min(10, Number.parseInt(e.target.value) || 0)))} className="editor-input context-input-small" title="Maximum recursion depth for lorebook scanning." disabled={isUploading || isReadOnly} />
                                            <div className="context-field-hint">0 = no recursion · default: 5</div>
                                        </div>
                                    </div>
                                </div>

                                {/* Character Bindings */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Character Bindings</span>
                                    <div className="context-binding-hint">Only inject when these characters speak. Empty = all characters.</div>

                                    <EntitySelectList
                                        label="Bound Characters"
                                        description="Selected characters will trigger this context entry when they speak."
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

                                {/* Location Bindings */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Location Bindings</span>
                                    <div className="context-binding-hint">Only inject at these locations. Empty = all locations.</div>

                                    <EntitySelectList
                                        label="Bound Locations"
                                        description="Selected locations will allow this context entry to trigger."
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

                                {/* Transport Bindings */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Transport Bindings</span>
                                    <div className="context-binding-hint">Only inject when these transports are active. Empty = all transports.</div>

                                    <EntitySelectList
                                        label="Bound Transports"
                                        description="Selected transports will allow this context entry to trigger when active."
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

                                {/* Event Bindings */}
                                <div className="editor-section">
                                    <span className="editor-section-title">Event Bindings</span>
                                    <div className="context-binding-hint">Only inject when these events are active. Empty = all events.</div>

                                    <EntitySelectList
                                        label="Bound Events"
                                        description="Selected events will allow this context entry to trigger when active."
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
                            </>
                        )}
                    </div>
                </FileDropArea>
            </div>
        </div>
    );
}