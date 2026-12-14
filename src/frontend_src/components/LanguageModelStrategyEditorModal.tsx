// src/frontend_src/components/LanguageModelStrategyEditorModal.tsx

import type React from 'react';
import { useState } from 'react';
import type { LanguageModelStrategy } from '../types';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { EntitySelectList } from './EntitySelectList';
import { v4 as uuidv4 } from 'uuid';
import '../main.css';

type StrategyTabId = 'general' | 'tiers' | 'activation';

const TIER_AXIS_LABELS: Record<string, { label: string; description: string }> = {
    cost: {
        label: 'Cost Tier',
        description: 'Lower = preferred. Lower cost tier value indicates a cheaper model. Cheaper models are preferred when quality tiers are equal.',
    },
    latency: {
        label: 'Latency Tier',
        description: 'Higher = preferred. Higher latency tier value indicates lower latency (faster). Used as tiebreaker after quality and cost.',
    },
    ttft: {
        label: 'TTFT Tier',
        description: 'Higher = preferred. Higher TTFT tier value indicates faster response time. Used as final tiebreaker.',
    },
    quality: {
        label: 'Quality Tier',
        description: 'Higher = preferred. Higher quality tier value indicates better output quality. Primary ranking signal — higher quality models are tried first.',
    },
};

export function LanguageModelStrategyEditorModal() {
    const { entityModals, allLanguageModels } = useEntitiesStore();
    const {
        isReadOnly,
        onClose,
        onSave,
        selectedItem: existingStrategy,
    } = entityModals.getModalProperties<LanguageModelStrategy>('languageModelStrategy');

    const [activeTab, setActiveTab] = useState<StrategyTabId>('general');

    const [name, setName] = useState(existingStrategy?.name || '');
    const [description, setDescription] = useState(existingStrategy?.description || '');
    const [selectedLanguageModelIds, setSelectedLanguageModelIds] = useState<string[]>(
        existingStrategy?.languageModelIds ?? []
    );
    const [maximumBudget, setMaximumBudget] = useState<number>(existingStrategy?.maximumBudget ?? 10);
    const [errors, setErrors] = useState<{ name?: string }>({});
    const [languageModelSearch, setLanguageModelSearch] = useState('');

    // ─── Per-Model Tier State ────────────────────────────────────────
    const [languageModelCostTiers, setLanguageModelCostTiers] = useState<Record<string, number>>(
        existingStrategy?.languageModelCostTiers ? { ...existingStrategy.languageModelCostTiers } : {}
    );
    const [languageModelLatencyMsPerTokenTiers, setLanguageModelLatencyMsPerTokenTiers] = useState<Record<string, number>>(
        existingStrategy?.languageModelLatencyMsPerTokenTiers ? { ...existingStrategy.languageModelLatencyMsPerTokenTiers } : {}
    );
    const [languageModelTimeToFirstTokenTiers, setLanguageModelTimeToFirstTokenTiers] = useState<Record<string, number>>(
        existingStrategy?.languageModelTimeToFirstTokenTiers ? { ...existingStrategy.languageModelTimeToFirstTokenTiers } : {}
    );
    const [languageModelQualityTiers, setLanguageModelQualityTiers] = useState<Record<string, number>>(
        existingStrategy?.languageModelQualityTiers ? { ...existingStrategy.languageModelQualityTiers } : {}
    );

    // ─── Per-Model Activation/Deactivation Context Windows ───────────
    const [languageModelActivationContextSize, setLanguageModelActivationContextSize] = useState<Record<string, number>>(
        existingStrategy?.languageModelActivationContextSize ? { ...existingStrategy.languageModelActivationContextSize } : {}
    );
    const [languageModelDeactivationContextSize, setLanguageModelDeactivationContextSize] = useState<Record<string, number>>(
        existingStrategy?.languageModelDeactivationContextSize ? { ...existingStrategy.languageModelDeactivationContextSize } : {}
    );

    const toggleModel = (id: string) => {
        if (isReadOnly) return;
        setSelectedLanguageModelIds(prev => {
            if (prev.includes(id)) {
                setLanguageModelCostTiers(t => { const u = { ...t }; delete u[id]; return u; });
                setLanguageModelLatencyMsPerTokenTiers(t => { const u = { ...t }; delete u[id]; return u; });
                setLanguageModelTimeToFirstTokenTiers(t => { const u = { ...t }; delete u[id]; return u; });
                setLanguageModelQualityTiers(t => { const u = { ...t }; delete u[id]; return u; });
                setLanguageModelActivationContextSize(t => { const u = { ...t }; delete u[id]; return u; });
                setLanguageModelDeactivationContextSize(t => { const u = { ...t }; delete u[id]; return u; });
                return prev.filter(x => x !== id);
            }
            return [...prev, id];
        });
    };

    const setTierValue = (
        setter: React.Dispatch<React.SetStateAction<Record<string, number>>>,
        modelId: string,
        value: string,
    ) => {
        const num = Number.parseFloat(value);
        setter(prev => {
            if (value === '' || Number.isNaN(num)) {
                const updated = { ...prev };
                delete updated[modelId];
                return updated;
            }
            return { ...prev, [modelId]: num };
        });
    };

    const validate = (): boolean => {
        const newErrors: { name?: string } = {};
        if (!name) newErrors.name = 'Name is required.';
        setErrors(newErrors);
        return Object.keys(newErrors).length === 0;
    };

    const filterTiersToSelected = (tiers: Record<string, number>): Record<string, number> => {
        const selected = new Set(selectedLanguageModelIds);
        const filtered: Record<string, number> = {};
        for (const [id, val] of Object.entries(tiers)) {
            if (selected.has(id)) filtered[id] = val;
        }
        return filtered;
    };

    const buildStrategy = (cloneNameSuffix?: string): LanguageModelStrategy | null => {
        if (!validate()) return null;
        if (selectedLanguageModelIds.length === 0) return null;

        const now = Date.now();
        return {
            id: cloneNameSuffix ? uuidv4() : (existingStrategy?.id || uuidv4()),
            name: cloneNameSuffix ? `${name} ${cloneNameSuffix}` : name,
            description: description || '',
            languageModelIds: [...selectedLanguageModelIds],
            languageModelCostTiers: filterTiersToSelected(languageModelCostTiers),
            languageModelLatencyMsPerTokenTiers: filterTiersToSelected(languageModelLatencyMsPerTokenTiers),
            languageModelTimeToFirstTokenTiers: filterTiersToSelected(languageModelTimeToFirstTokenTiers),
            languageModelQualityTiers: filterTiersToSelected(languageModelQualityTiers),
            languageModelActivationContextSize: filterTiersToSelected(languageModelActivationContextSize),
            languageModelDeactivationContextSize: filterTiersToSelected(languageModelDeactivationContextSize),
            maximumBudget,
            firstCreatedTimestamp: cloneNameSuffix ? now : (existingStrategy?.firstCreatedTimestamp || now),
            lastUpdatedTimestamp: now,
        };
    };

    const handleSubmit = async () => {
        const strategy = buildStrategy();
        if (!strategy) return;
        await onSave(strategy);
        onClose();
    };

    const handleClone = async () => {
        const strategy = buildStrategy('(Clone)');
        if (!strategy) return;
        await onSave(strategy);
        onClose();
    };

    const renderTierSection = (
        axisKey: string,
        tiers: Record<string, number>,
        setter: React.Dispatch<React.SetStateAction<Record<string, number>>>,
        placeholder: string,
    ) => {
        const config = TIER_AXIS_LABELS[axisKey];
        const models = allLanguageModels.filter(m => selectedLanguageModelIds.includes(m.id));
        if (models.length === 0) return null;

        return (
            <div style={{ marginBottom: '16px' }}>
                <label className="editor-label editor-label-small" style={{ display: 'block', marginBottom: '2px' }}>
                    {config.label}
                </label>
                <div style={{ fontSize: '0.55rem', opacity: 0.5, marginBottom: '8px' }}>
                    {config.description}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                    {models.map(model => (
                        <div key={model.id} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 6px', borderRadius: '4px', background: 'var(--social-bg)' }}>
                            <span style={{
                                fontSize: '0.7rem', opacity: 0.8, flex: 1, minWidth: 0,
                                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                            }}>
                                {model.name}
                            </span>
                            <input
                                type="text"
                                inputMode="decimal"
                                pattern="[0-9]*\.?[0-9]*"
                                value={tiers[model.id] ?? ''}
                                readOnly={isReadOnly}
                                onChange={(e) => setTierValue(setter, model.id, e.target.value)}
                                className="editor-input"
                                placeholder={placeholder}
                                style={{
                                    width: '60px', flexShrink: 0, padding: '3px 6px',
                                    fontSize: '0.7rem', MozAppearance: 'textfield',
                                }}
                            />
                        </div>
                    ))}
                </div>
            </div>
        );
    };

    const renderActivationSection = () => {
        const models = allLanguageModels.filter(m => selectedLanguageModelIds.includes(m.id));
        if (models.length === 0) return null;

        return (
            <>
                <div style={{ marginBottom: '16px' }}>
                    <label className="editor-label editor-label-small" style={{ display: 'block', marginBottom: '2px' }}>
                        Activation Tokens
                    </label>
                    <div style={{ fontSize: '0.55rem', opacity: 0.5, marginBottom: '8px' }}>
                        Model becomes eligible when prompt reaches this many tokens. 0 = always active.
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                        {models.map(model => (
                            <div key={model.id} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 6px', borderRadius: '4px', background: 'var(--social-bg)' }}>
                                <span style={{
                                    fontSize: '0.7rem', opacity: 0.8, flex: 1, minWidth: 0,
                                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                                }}>
                                    {model.name}
                                </span>
                                <input
                                    type="number"
                                    value={languageModelActivationContextSize[model.id] ?? ''}
                                    readOnly={isReadOnly}
                                    onChange={(e) => setTierValue(setLanguageModelActivationContextSize, model.id, e.target.value)}
                                    className="editor-input"
                                    placeholder="0"
                                    min="0"
                                    step="256"
                                    style={{
                                        width: '72px', flexShrink: 0, padding: '3px 6px',
                                        fontSize: '0.7rem', MozAppearance: 'textfield',
                                    }}
                                />
                            </div>
                        ))}
                    </div>
                </div>
                <div style={{ marginBottom: '16px' }}>
                    <label className="editor-label editor-label-small" style={{ display: 'block', marginBottom: '2px' }}>
                        Deactivation Tokens
                    </label>
                    <div style={{ fontSize: '0.55rem', opacity: 0.5, marginBottom: '8px' }}>
                        Model becomes ineligible when prompt exceeds this. Empty = never deactivates.
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                        {models.map(model => (
                            <div key={model.id} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 6px', borderRadius: '4px', background: 'var(--social-bg)' }}>
                                <span style={{
                                    fontSize: '0.7rem', opacity: 0.8, flex: 1, minWidth: 0,
                                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                                }}>
                                    {model.name}
                                </span>
                                <input
                                    type="number"
                                    value={languageModelDeactivationContextSize[model.id] ?? ''}
                                    readOnly={isReadOnly}
                                    onChange={(e) => setTierValue(setLanguageModelDeactivationContextSize, model.id, e.target.value)}
                                    className="editor-input"
                                    placeholder="∞"
                                    min="0"
                                    step="256"
                                    style={{
                                        width: '72px', flexShrink: 0, padding: '3px 6px',
                                        fontSize: '0.7rem', MozAppearance: 'textfield',
                                    }}
                                />
                            </div>
                        ))}
                    </div>
                </div>
            </>
        );
    };

    const strategyTabs: { id: StrategyTabId; label: string; icon: string }[] = [
        { id: 'general', label: 'General', icon: '📝' },
        { id: 'tiers', label: 'Tiers', icon: '📊' },
        { id: 'activation', label: 'Activation', icon: '⚡' },
    ];

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>{existingStrategy ? `${isReadOnly ? 'View' : 'Edit'} Language Model Strategy` : 'Create Language Model Strategy'}</h2>
                    <div className="editor-modal-actions">
                        <button type="button" className="editor-button editor-button-cancel" onClick={onClose}>{isReadOnly ? 'Close' : 'Cancel'}</button>
                        {!isReadOnly && existingStrategy && (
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

                {/* Tab Bar */}
                <div className="entity-tab-bar" style={{ padding: '0 20px', marginBottom: 0, borderBottom: '1px solid var(--border)', background: 'var(--social-bg)' }}>
                    {strategyTabs.map(tab => (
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
                                <div style={{ marginBottom: '16px' }}>
                                    <label className="editor-label">
                                        Name <span style={{ color: '#ff4444' }}>*</span>
                                    </label>
                                    <input
                                        type="text"
                                        value={name}
                                        readOnly={isReadOnly}
                                        onChange={(e) => {
                                            setName(e.target.value);
                                            if (errors.name) setErrors({ ...errors, name: undefined });
                                        }}
                                        className={`editor-input ${errors.name ? 'error' : ''}`}
                                        placeholder="e.g., Expensive-First, Graduated Quality, Budget Saver"
                                    />
                                    {errors.name && <div className="editor-error-message">{errors.name}</div>}
                                </div>

                                <div style={{ marginBottom: '16px' }}>
                                    <label className="editor-label">Description</label>
                                    <textarea
                                        value={description}
                                        readOnly={isReadOnly}
                                        onChange={(e) => setDescription(e.target.value)}
                                        className="editor-textarea"
                                        placeholder="Describe when to use this strategy"
                                        rows={2}
                                    />
                                </div>

                                <div className="editor-section">
                                    <EntitySelectList
                                        label="Language Models"
                                        description="Select all models to include in this strategy. Both online and local models share a single unified pool. Selection priority is controlled by tiers and activation windows."
                                        items={allLanguageModels}
                                        selectedIds={selectedLanguageModelIds}
                                        onToggle={toggleModel}
                                        searchQuery={languageModelSearch}
                                        onSearchChange={setLanguageModelSearch}
                                        disabled={isReadOnly}
                                    />
                                </div>

                                <div className="editor-section">
                                    <span className="editor-section-title">Budget Control</span>
                                    <div className="editor-row-full">
                                        <div>
                                            <label className="editor-label editor-label-small">Maximum Budget ($)</label>
                                            <input
                                                type="number"
                                                value={maximumBudget}
                                                readOnly={isReadOnly}
                                                onChange={(e) => setMaximumBudget(Number(e.target.value) || 0)}
                                                className="editor-input"
                                                min="0"
                                                step="0.5"
                                                placeholder="10"
                                            />
                                            <div className="editor-label" style={{ fontSize: '0.6rem', opacity: 0.5, marginTop: '4px' }}>
                                                When spent cost exceeds this, only free models will be used.
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </>
                        )}

                        {/* ─── TIERS TAB ─── */}
                        {activeTab === 'tiers' && (
                            <div className="editor-section">
                                <span className="editor-section-title">Model Tiers</span>
                                <div className="entity-ref-hint" style={{ marginBottom: '12px' }}>
                                    Configure per-model ranking across four independent axes. Models are ranked by quality tier (higher = preferred), then cost tier (lower = preferred), then latency tier (higher = preferred), then TTFT tier (higher = preferred).
                                </div>

                                {selectedLanguageModelIds.length === 0 ? (
                                    <div style={{ fontSize: '0.75rem', opacity: 0.5, fontStyle: 'italic', textAlign: 'center', padding: '24px 0' }}>
                                        No models selected. Add models in the General tab first.
                                    </div>
                                ) : (
                                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                                        {renderTierSection('quality', languageModelQualityTiers, setLanguageModelQualityTiers, '0')}
                                        {renderTierSection('cost', languageModelCostTiers, setLanguageModelCostTiers, '0')}
                                        {renderTierSection('latency', languageModelLatencyMsPerTokenTiers, setLanguageModelLatencyMsPerTokenTiers, '0')}
                                        {renderTierSection('ttft', languageModelTimeToFirstTokenTiers, setLanguageModelTimeToFirstTokenTiers, '0')}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* ─── ACTIVATION TAB ─── */}
                        {activeTab === 'activation' && (
                            <div className="editor-section">
                                <span className="editor-section-title">Activation Windows</span>
                                <div className="entity-ref-hint" style={{ marginBottom: '12px' }}>
                                    Define per-model context size windows. A model is eligible when the current prompt token count is ≥ activation and &lt; deactivation. Use overlapping windows for graduated quality transitions (e.g., expensive model for early turns, free model for later turns).
                                </div>

                                {selectedLanguageModelIds.length === 0 ? (
                                    <div style={{ fontSize: '0.75rem', opacity: 0.5, fontStyle: 'italic', textAlign: 'center', padding: '24px 0' }}>
                                        No models selected. Add models in the General tab first.
                                    </div>
                                ) : (
                                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                                        {renderActivationSection()}
                                    </div>
                                )}
                            </div>
                        )}
                    </fieldset>
                </div>
            </div>
        </div>
    );
}