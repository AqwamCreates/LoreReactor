// src/frontend_src/components/AccountEditorModal.tsx
import { useState, useCallback } from 'react';
import type { Account } from '../types';
import { v4 as uuidv4 } from 'uuid';
import { EntitySelectList } from './EntitySelectList';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import '../main.css';

export function AccountEditorModal() {
    const { entityModals, allCharacters, allLanguageModels } = useEntitiesStore();
    const {
        isReadOnly,
        onClose,
        onSave,
        selectedItem: existingAccount,
    } = entityModals.getModalProperties<Account>('account');

    const [name, setName] = useState(existingAccount?.name || '');
    const [username, setUsername] = useState(existingAccount?.username || '');
    const [password, setPassword] = useState(existingAccount?.password || '');
    const [url, setUrl] = useState(existingAccount?.url || '');
    const [sharedCharacterIds, setSharedCharacterIds] = useState<string[]>(existingAccount?.sharedCharacterIds || []);
    const [sharedLanguageModelIds, setSharedLanguageModelIds] = useState<string[]>(existingAccount?.sharedLanguageModelIds || []);
    
    const [errors, setErrors] = useState<{ name?: string; username?: string }>({});
    
    const [charSearchQuery, setCharSearchQuery] = useState('');
    const [languageModelSearchQuery, setLanguageModelSearchQuery] = useState('');

    const validate = (): boolean => {
        const newErrors: { name?: string; username?: string } = {};
        if (!name) newErrors.name = 'Name is required';
        if (!username) newErrors.username = 'Username is required';
        setErrors(newErrors);
        return Object.keys(newErrors).length === 0;
    };

    const buildAccountFromForm = (isNewClone: boolean): Account | null => {
        if (!validate()) return null;
        const now = Date.now();
        return {
            id: isNewClone ? uuidv4() : (existingAccount?.id || uuidv4()),
            name: isNewClone ? `${name} (Clone)` : name,
            username: username,
            password: password,
            url: url || undefined,
            sharedCharacterIds,
            sharedLanguageModelIds,
            firstCreatedTimestamp: isNewClone ? now : (existingAccount?.firstCreatedTimestamp || now),
            lastUpdatedTimestamp: now,
        };
    };

    const handleSubmit = async () => {
        const account = buildAccountFromForm(false);
        if (!account) return;
        await onSave(account);
        onClose();
    };

    const handleClone = async () => {
        const cloned = buildAccountFromForm(true);
        if (!cloned) return;
        await onSave(cloned);
        onClose();
    };

    const toggleSharedCharacter = useCallback((id: string) => {
        if (isReadOnly) return;
        setSharedCharacterIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
    }, [isReadOnly]);

    const toggleSharedLanguageModel = useCallback((id: string) => {
        if (isReadOnly) return;
        setSharedLanguageModelIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
    }, [isReadOnly]);

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>{existingAccount ? `${isReadOnly ? 'View' : 'Edit'} Account` : 'Create New Account'}</h2>
                    <div className="editor-modal-actions">
                        <button type="button" className="editor-button editor-button-cancel" onClick={onClose}>{isReadOnly ? 'Close' : 'Cancel'}</button>
                        {!isReadOnly && existingAccount && (
                            <button type="button" className="editor-button editor-button-cancel" onClick={handleClone}>Clone</button>
                        )}
                        {!isReadOnly && (
                            <button type="button" className="editor-button editor-button-save" onClick={handleSubmit}>Save</button>
                        )}
                    </div>
                </div>
                <div className="modal-body editor-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    <fieldset disabled={isReadOnly} style={{ margin: 0, border: 'none', background: 'transparent', padding: 0, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '16px' }}>
                        <div>
                            <label className="editor-label">Name <span style={{ color: '#ff4444' }}>*</span></label>
                            <input
                                type="text"
                                value={name}
                                onChange={e => { setName(e.target.value); if (errors.name) setErrors(prev => ({ ...prev, name: undefined })); }}
                                className={`editor-input ${errors.name ? 'error' : ''}`}
                                placeholder="e.g., My Account"
                            />
                            {errors.name && <div className="editor-error-message">{errors.name}</div>}
                        </div>

                        <div>
                            <label className="editor-label">Username <span style={{ color: '#ff4444' }}>*</span></label>
                            <input
                                type="text"
                                value={username}
                                onChange={e => { setUsername(e.target.value); if (errors.username) setErrors(prev => ({ ...prev, username: undefined })); }}
                                className={`editor-input ${errors.username ? 'error' : ''}`}
                                placeholder="e.g., john_doe"
                            />
                            {errors.username && <div className="editor-error-message">{errors.username}</div>}
                        </div>

                        <div>
                            <label className="editor-label">Password</label>
                            <input
                                type="password"
                                value={password}
                                onChange={e => setPassword(e.target.value)}
                                className="editor-input"
                                placeholder="Account password"
                            />
                        </div>

                        <div>
                            <label className="editor-label">URL</label>
                            <input
                                type="text"
                                value={url}
                                onChange={e => setUrl(e.target.value)}
                                className="editor-input"
                                placeholder="e.g., https://example.com"
                            />
                            <div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px' }}>
                                Optional server URL for this account.
                            </div>
                        </div>

                        <div className="editor-section" style={{ margin: 0 }}>
                            <div className="editor-section-title">Shared Characters ({sharedCharacterIds.length})</div>
                            <div style={{ fontSize: '0.6rem', opacity: 0.6, marginBottom: '8px' }}>
                                Characters that can be shared with multiplayer joiners when this account is active.
                            </div>
                            <EntitySelectList
                                label="Characters"
                                items={allCharacters}
                                selectedIds={sharedCharacterIds}
                                onToggle={toggleSharedCharacter}
                                searchQuery={charSearchQuery}
                                onSearchChange={setCharSearchQuery}
                                disabled={isReadOnly}
                            />
                        </div>

                        <div className="editor-section" style={{ margin: 0 }}>
                            <div className="editor-section-title">Shared Language Models ({sharedLanguageModelIds.length})</div>
                            <div style={{ fontSize: '0.6rem', opacity: 0.6, marginBottom: '8px' }}>
                                Language models that can be shared with multiplayer joiners when this account is active.
                            </div>
                            <EntitySelectList
                                label="Models"
                                items={allLanguageModels}
                                selectedIds={sharedLanguageModelIds}
                                onToggle={toggleSharedLanguageModel}
                                searchQuery={languageModelSearchQuery}
                                onSearchChange={setLanguageModelSearchQuery}
                                disabled={isReadOnly}
                            />
                        </div>
                    </fieldset>
                </div>
            </div>
        </div>
    );
}