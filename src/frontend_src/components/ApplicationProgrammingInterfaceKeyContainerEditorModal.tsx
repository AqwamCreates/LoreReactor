// src/frontend_src/components/ApplicationProgrammingInterfaceKeyContainerEditorModal.tsx

import type React from 'react';
import { useState } from 'react';
import type {
    ApplicationProgrammingInterfaceOrganization,
    ApplicationProgrammingInterface,
    ApplicationProgrammingInterfaceKey,
    ApplicationProgrammingInterfaceKeyContainer,
} from '../types';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { SelectDropdown, type DropdownOption } from './SelectDropdown';
import { v4 as uuidv4 } from 'uuid';
import '../main.css';

const ORGANIZATIONS: ReadonlyArray<ApplicationProgrammingInterfaceOrganization> = [
    'Open-Meteo',
    'OpenWeb Ninja',
    'SerpApi',
];

const ORGANIZATION_DESCRIPTIONS: Record<ApplicationProgrammingInterfaceOrganization, string> = {
    'Open-Meteo': 'Weather data and real-time meteorological forecasting services.',
    'OpenWeb Ninja': 'Real-time web scraping and JSearch job aggregation services.',
    'SerpApi': 'Search engine results and Google Jobs integration.',
};

const ORGANIZATION_API_OPTIONS: Record<
    ApplicationProgrammingInterfaceOrganization,
    ReadonlyArray<DropdownOption<ApplicationProgrammingInterface>>
> = {
    'Open-Meteo': [
        { value: 'Weather Forecast', label: 'Weather Forecast' },
    ],
    'OpenWeb Ninja': [
        { value: 'JSearch', label: 'JSearch' },
    ],
    'SerpApi': [
        { value: 'Google Jobs', label: 'Google Jobs' },
        { value: 'LinkedIn Jobs', label: 'LinkedIn Jobs'},
        { value: 'Indeed Jobs', label: 'Indeed Jobs'},
        { value: 'Glassdoor Jobs', label: 'Glassdoor Jobs'},
    ],
};

const DEFAULT_API_FOR_ORGANIZATION: Record<
    ApplicationProgrammingInterfaceOrganization,
    ApplicationProgrammingInterface
> = {
    'Open-Meteo': 'Weather Forecast',
    'OpenWeb Ninja': 'JSearch',
    'SerpApi': 'Google Jobs',
};

function createInitialKeysState(
    existingContainer?: ApplicationProgrammingInterfaceKeyContainer | null
): Record<ApplicationProgrammingInterfaceOrganization, ApplicationProgrammingInterfaceKey[]> {
    const initial: Record<ApplicationProgrammingInterfaceOrganization, ApplicationProgrammingInterfaceKey[]> = {
        'Open-Meteo': [],
        'OpenWeb Ninja': [],
        'SerpApi': [],
    };

    if (!existingContainer?.applicationProgrammingInterfaceKeys) {
        return initial;
    }

    for (const org of ORGANIZATIONS) {
        const list = existingContainer.applicationProgrammingInterfaceKeys[org];
        if (Array.isArray(list)) {
            initial[org] = list.map(entry => ({
                applicationProgrammingInterface: entry.applicationProgrammingInterface,
                key: entry.key,
            }));
        }
    }

    return initial;
}

export function ApplicationProgrammingInterfaceKeyContainerEditorModal() {
    const { entityModals } = useRuntimeStore();
    const {
        isReadOnly,
        onClose,
        onSave,
        selectedItem: existingContainer,
    } = entityModals.getModalProperties<ApplicationProgrammingInterfaceKeyContainer>('applicationProgrammingInterfaceKeyContainer');

    const [name, setName] = useState(existingContainer?.name || '');
    const [description, setDescription] = useState(existingContainer?.description || '');
    const [applicationProgrammingInterfaceKeys, setApplicationProgrammingInterfaceKeys] = useState<
        Record<ApplicationProgrammingInterfaceOrganization, ApplicationProgrammingInterfaceKey[]>
    >(() => createInitialKeysState(existingContainer));

    const [newApiSelection, setNewApiSelection] = useState<
        Record<ApplicationProgrammingInterfaceOrganization, ApplicationProgrammingInterface>
    >({
        'Open-Meteo': DEFAULT_API_FOR_ORGANIZATION['Open-Meteo'],
        'OpenWeb Ninja': DEFAULT_API_FOR_ORGANIZATION['OpenWeb Ninja'],
        'SerpApi': DEFAULT_API_FOR_ORGANIZATION['SerpApi'],
    });

    const [newKeyInput, setNewKeyInput] = useState<Record<ApplicationProgrammingInterfaceOrganization, string>>({
        'Open-Meteo': '',
        'OpenWeb Ninja': '',
        'SerpApi': '',
    });

    const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({});
    const [errors, setErrors] = useState<{ name?: string; keys?: string }>({});

    const toggleRevealKey = (org: ApplicationProgrammingInterfaceOrganization, index: number) => {
        const compositeKey = `${org}-${index}`;
        setRevealedKeys(prev => ({ ...prev, [compositeKey]: !prev[compositeKey] }));
    };

    const handleAddKey = (org: ApplicationProgrammingInterfaceOrganization) => {
        if (isReadOnly) return;
        const trimmedKey = newKeyInput[org].trim();
        if (!trimmedKey) return;

        const selectedApi = newApiSelection[org] || DEFAULT_API_FOR_ORGANIZATION[org];

        setApplicationProgrammingInterfaceKeys(prev => {
            const currentList = prev[org] || [];
            if (currentList.some(k => k.applicationProgrammingInterface === selectedApi && k.key === trimmedKey)) {
                return prev;
            }
            return {
                ...prev,
                [org]: [
                    ...currentList,
                    {
                        applicationProgrammingInterface: selectedApi,
                        key: trimmedKey,
                    },
                ],
            };
        });

        setNewKeyInput(prev => ({ ...prev, [org]: '' }));
        if (errors.keys) setErrors(prev => ({ ...prev, keys: undefined }));
    };

    const handleUpdateExistingKey = (
        org: ApplicationProgrammingInterfaceOrganization,
        index: number,
        updatedFields: Partial<ApplicationProgrammingInterfaceKey>
    ) => {
        if (isReadOnly) return;
        setApplicationProgrammingInterfaceKeys(prev => {
            const currentList = [...(prev[org] || [])];
            if (!currentList[index]) return prev;
            currentList[index] = {
                ...currentList[index],
                ...updatedFields,
            };
            return {
                ...prev,
                [org]: currentList,
            };
        });
    };

    const handleRemoveKey = (org: ApplicationProgrammingInterfaceOrganization, index: number) => {
        if (isReadOnly) return;
        setApplicationProgrammingInterfaceKeys(prev => ({
            ...prev,
            [org]: (prev[org] || []).filter((_, i) => i !== index),
        }));
    };

    const handleKeyInputKeyDown = (
        e: React.KeyboardEvent<HTMLInputElement>,
        org: ApplicationProgrammingInterfaceOrganization
    ) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            handleAddKey(org);
        }
    };

    const validate = (): boolean => {
        const newErrors: { name?: string; keys?: string } = {};
        if (!name.trim()) {
            newErrors.name = 'Name is required.';
        }
        setErrors(newErrors);
        return Object.keys(newErrors).length === 0;
    };

    const buildContainerFromForm = (isNewClone: boolean): ApplicationProgrammingInterfaceKeyContainer | null => {
        if (!validate()) return null;

        const cleanedKeys: Record<ApplicationProgrammingInterfaceOrganization, ApplicationProgrammingInterfaceKey[]> = {
            'Open-Meteo': [],
            'OpenWeb Ninja': [],
            'SerpApi': [],
        };

        for (const org of ORGANIZATIONS) {
            cleanedKeys[org] = (applicationProgrammingInterfaceKeys[org] || [])
                .map(entry => ({
                    applicationProgrammingInterface: entry.applicationProgrammingInterface,
                    key: entry.key.trim(),
                }))
                .filter(entry => entry.key.length > 0);
        }

        const now = Date.now();
        return {
            id: isNewClone ? uuidv4() : (existingContainer?.id || uuidv4()),
            name: isNewClone ? `${name} (Clone)` : name,
            description: description || undefined,
            firstCreatedTimestamp: isNewClone ? now : (existingContainer?.firstCreatedTimestamp || now),
            lastUpdatedTimestamp: now,
            applicationProgrammingInterfaceKeys: cleanedKeys,
        };
    };

    const handleSubmit = async () => {
        const container = buildContainerFromForm(false);
        if (!container) return;
        await onSave(container);
        onClose();
    };

    const handleClone = async () => {
        const clonedContainer = buildContainerFromForm(true);
        if (!clonedContainer) return;
        await onSave(clonedContainer);
        onClose();
    };

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>
                        {existingContainer
                            ? `${isReadOnly ? 'View' : 'Edit'} API Key Container`
                            : 'Create New API Key Container'}
                    </h2>
                    <div className="editor-modal-actions">
                        <button type="button" className="editor-button editor-button-cancel" onClick={onClose}>
                            {isReadOnly ? 'Close' : 'Cancel'}
                        </button>
                        {!isReadOnly && existingContainer && (
                            <button type="button" className="editor-button editor-button-cancel" onClick={handleClone}>
                                Clone
                            </button>
                        )}
                        {!isReadOnly && (
                            <button type="button" className="editor-button editor-button-save" onClick={handleSubmit}>
                                Save
                            </button>
                        )}
                    </div>
                </div>

                <div className="modal-body editor-modal-body">
                    <fieldset
                        disabled={isReadOnly}
                        style={{ margin: 0, border: 'none', background: 'transparent', padding: 0, minWidth: 0 }}
                    >
                        {/* Name */}
                        <div style={{ marginBottom: '16px' }}>
                            <label className="editor-label">
                                Name <span style={{ color: '#ff4444' }}>*</span>
                            </label>
                            <input
                                type="text"
                                value={name}
                                readOnly={isReadOnly}
                                onChange={e => {
                                    setName(e.target.value);
                                    if (errors.name) setErrors(prev => ({ ...prev, name: undefined }));
                                }}
                                className={`editor-input ${errors.name ? 'error' : ''}`}
                                placeholder="e.g., Default External API Keys"
                                disabled={isReadOnly}
                            />
                            {errors.name && <div className="editor-error-message">{errors.name}</div>}
                        </div>

                        {/* Description */}
                        <div style={{ marginBottom: '16px' }}>
                            <label className="editor-label">Description</label>
                            <textarea
                                value={description}
                                readOnly={isReadOnly}
                                onChange={e => setDescription(e.target.value)}
                                className="editor-textarea"
                                placeholder="Brief description of this API key container"
                                rows={2}
                                disabled={isReadOnly}
                            />
                        </div>

                        {errors.keys && (
                            <div className="editor-error-message" style={{ marginBottom: '12px' }}>
                                {errors.keys}
                            </div>
                        )}

                        {/* Organization Key Sections */}
                        {ORGANIZATIONS.map(org => {
                            const orgKeys = applicationProgrammingInterfaceKeys[org] || [];
                            const apiOptions = ORGANIZATION_API_OPTIONS[org];

                            return (
                                <div key={org} className="editor-section">
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <span className="editor-section-title">
                                            {org} ({orgKeys.length})
                                        </span>
                                    </div>
                                    <div style={{ fontSize: '0.6rem', opacity: 0.55, marginBottom: '8px' }}>
                                        {ORGANIZATION_DESCRIPTIONS[org]}
                                    </div>

                                    {/* Existing Keys List */}
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: !isReadOnly ? '10px' : 0 }}>
                                        {orgKeys.length === 0 && (
                                            <div style={{ fontSize: '0.65rem', opacity: 0.4, fontStyle: 'italic', padding: '4px 0' }}>
                                                No API keys configured for {org}.
                                            </div>
                                        )}

                                        {orgKeys.map((entry, idx) => {
                                            const compositeKey = `${org}-${idx}`;
                                            const isRevealed = !!revealedKeys[compositeKey];

                                            return (
                                                <div
                                                    key={compositeKey}
                                                    style={{
                                                        display: 'flex',
                                                        gap: '6px',
                                                        alignItems: 'center',
                                                        background: 'rgba(255, 255, 255, 0.03)',
                                                        padding: '6px 8px',
                                                        borderRadius: '4px',
                                                        border: '1px solid var(--border)',
                                                    }}
                                                >
                                                    <div style={{ minWidth: '140px' }}>
                                                        {apiOptions.length > 1 ? (
                                                            <SelectDropdown
                                                                value={entry.applicationProgrammingInterface}
                                                                onChange={val =>
                                                                    handleUpdateExistingKey(org, idx, {
                                                                        applicationProgrammingInterface: val as ApplicationProgrammingInterface,
                                                                    })
                                                                }
                                                                options={apiOptions}
                                                                disabled={isReadOnly}
                                                            />
                                                        ) : (
                                                            <span
                                                                style={{
                                                                    display: 'inline-block',
                                                                    fontSize: '0.68rem',
                                                                    fontWeight: 'bold',
                                                                    color: 'var(--accent)',
                                                                    padding: '4px 8px',
                                                                    borderRadius: '4px',
                                                                    background: 'var(--accent-bg)',
                                                                }}
                                                            >
                                                                {entry.applicationProgrammingInterface}
                                                            </span>
                                                        )}
                                                    </div>

                                                    <input
                                                        type={isRevealed ? 'text' : 'password'}
                                                        value={entry.key}
                                                        readOnly={isReadOnly}
                                                        onChange={e => handleUpdateExistingKey(org, idx, { key: e.target.value })}
                                                        className="editor-input"
                                                        style={{ flex: 1, fontFamily: 'monospace', fontSize: '0.72rem', padding: '4px 8px' }}
                                                        placeholder="API Key..."
                                                        disabled={isReadOnly}
                                                    />

                                                    <button
                                                        type="button"
                                                        onClick={() => toggleRevealKey(org, idx)}
                                                        className="toolbar-button"
                                                        title={isRevealed ? 'Hide API Key' : 'Show API Key'}
                                                        style={{ padding: '4px 6px', fontSize: '0.7rem' }}
                                                    >
                                                        {isRevealed ? '🙈' : '👁️'}
                                                    </button>

                                                    {!isReadOnly && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleRemoveKey(org, idx)}
                                                            className="toolbar-button"
                                                            title="Remove API Key"
                                                            style={{ padding: '4px 6px', fontSize: '0.75rem', color: '#ff4444' }}
                                                        >
                                                            ×
                                                        </button>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>

                                    {/* Add New Key Row */}
                                    {!isReadOnly && (
                                        <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                                            {apiOptions.length > 1 ? (
                                                <div style={{ minWidth: '140px' }}>
                                                    <SelectDropdown
                                                        value={newApiSelection[org]}
                                                        onChange={val =>
                                                            setNewApiSelection(prev => ({
                                                                ...prev,
                                                                [org]: val as ApplicationProgrammingInterface,
                                                            }))
                                                        }
                                                        options={apiOptions}
                                                        disabled={isReadOnly}
                                                    />
                                                </div>
                                            ) : (
                                                <span
                                                    style={{
                                                        minWidth: '140px',
                                                        fontSize: '0.68rem',
                                                        opacity: 0.75,
                                                        paddingLeft: '4px',
                                                    }}
                                                >
                                                    API: <strong>{apiOptions[0].label}</strong>
                                                </span>
                                            )}

                                            <input
                                                type="password"
                                                value={newKeyInput[org]}
                                                readOnly={isReadOnly}
                                                onChange={e =>
                                                    setNewKeyInput(prev => ({
                                                        ...prev,
                                                        [org]: e.target.value,
                                                    }))
                                                }
                                                onKeyDown={e => handleKeyInputKeyDown(e, org)}
                                                className="editor-input"
                                                style={{ flex: 1, fontFamily: 'monospace', fontSize: '0.72rem', padding: '5px 8px' }}
                                                placeholder={`Enter ${newApiSelection[org]} key...`}
                                                disabled={isReadOnly}
                                            />

                                            <button
                                                type="button"
                                                onClick={() => handleAddKey(org)}
                                                className="editor-button editor-button-save"
                                                style={{ padding: '5px 12px', fontSize: '0.72rem' }}
                                                disabled={isReadOnly || !newKeyInput[org].trim()}
                                            >
                                                Add
                                            </button>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </fieldset>
                </div>
            </div>
        </div>
    );
}