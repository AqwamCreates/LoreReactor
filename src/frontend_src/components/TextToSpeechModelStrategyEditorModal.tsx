// src/frontend_src/components/TextToSpeechModelStrategyEditorModal.tsx

import type React from 'react';
import { useState } from 'react';
import type { TextToSpeechModelStrategy } from '../types';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { EntitySelectList } from './EntitySelectList';
import { v4 as uuidv4 } from 'uuid';
import '../main.css';

type StrategyTabId = 'general' | 'tiers';

const TIER_AXIS_LABELS: Record<string, { label: string; description: string }> = {
    cost: {
        label: 'Cost Tier',
        description: 'Lower = preferred. Lower cost tier indicates a cheaper text-to-speech model. Cheaper models are preferred when quality tiers are equal.',
    },
    latency: {
        label: 'Latency Tier',
        description: 'Higher = preferred. Higher latency tier value indicates lower synthesis latency (faster). Used as tiebreaker after quality and cost.',
    },
    quality: {
        label: 'Quality Tier',
        description: 'Higher = preferred. Higher quality tier value indicates more natural voice synthesis and expressiveness. Primary ranking signal.',
    },
};

export function TextToSpeechModelStrategyEditorModal() {
    const { entityModals, allTextToSpeechModels } = useEntitiesStore();
    const {
        isReadOnly,
        onClose,
        onSave,
        selectedItem: existingStrategy,
    } = entityModals.getModalProperties<TextToSpeechModelStrategy>('textToSpeechModelStrategy');

    const [activeTab, setActiveTab] = useState<StrategyTabId>('general');

    const [name, setName] = useState(existingStrategy?.name || '');
    const [description, setDescription] = useState(existingStrategy?.description || '');
    const [selectedTextToSpeechModelIds, setSelectedTextToSpeechModelIds] = useState<string[]>(
        existingStrategy?.textToSpeechModelIds ?? []
    );
    const [maximumBudget, setMaximumBudget] = useState<number>(existingStrategy?.maximumBudget ?? 10);
    const [errors, setErrors] = useState<{ name?: string }>({});
    const [textToSpeechModelSearch, setTextToSpeechModelSearch] = useState('');

    // ─── Per-Model Tier State ────────────────────────────────────────
    const [textToSpeechModelCostTiers, setTextToSpeechModelCostTiers] = useState<Record<string, number>>(
        existingStrategy?.textToSpeechModelCostTiers ? { ...existingStrategy.textToSpeechModelCostTiers } : {}
    );
    const [textToSpeechModelLatencyMsTiers, setTextToSpeechModelLatencyMsTiers] = useState<Record<string, number>>(
        existingStrategy?.textToSpeechModelLatencyMsTiers ? { ...existingStrategy.textToSpeechModelLatencyMsTiers } : {}
    );
    const [textToSpeechModelQualityTiers, setTextToSpeechModelQualityTiers] = useState<Record<string, number>>(
        existingStrategy?.textToSpeechModelQualityTiers ? { ...existingStrategy.textToSpeechModelQualityTiers } : {}
    );

    const toggleModel = (id: string) => {
        if (isReadOnly) return;
        setSelectedTextToSpeechModelIds(prev => {
            if (prev.includes(id)) {
                setTextToSpeechModelCostTiers(t => { const u = { ...t }; delete u[id]; return u; });
                setTextToSpeechModelLatencyMsTiers(t => { const u = { ...t }; delete u[id]; return u; });
                setTextToSpeechModelQualityTiers(t => { const u = { ...t }; delete u[id]; return u; });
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
        const selected = new Set(selectedTextToSpeechModelIds);
        const filtered: Record<string, number> = {};
        for (const [id, val] of Object.entries(tiers)) {
            if (selected.has(id)) filtered[id] = val;
        }
        return filtered;
    };

    const buildStrategy = (cloneNameSuffix?: string): TextToSpeechModelStrategy | null => {
        if (!validate()) return null;
        if (selectedTextToSpeechModelIds.length === 0) return null;

        const now = Date.now();
        return {
            id: cloneNameSuffix ? uuidv4() : (existingStrategy?.id || uuidv4()),
            name: cloneNameSuffix ? `${name} ${cloneNameSuffix}` : name,
            description: description || '',
            textToSpeechModelIds: [...selectedTextToSpeechModelIds],
            textToSpeechModelCostTiers: filterTiersToSelected(textToSpeechModelCostTiers),
            textToSpeechModelLatencyMsTiers: filterTiersToSelected(textToSpeechModelLatencyMsTiers),
            textToSpeechModelQualityTiers: filterTiersToSelected(textToSpeechModelQualityTiers),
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
        const models = allTextToSpeechModels.filter(m => selectedTextToSpeechModelIds.includes(m.id));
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

    const strategyTabs: { id: StrategyTabId; label: string; icon: string }[] = [
        { id: 'general', label: 'General', icon: '📝' },
        { id: 'tiers', label: 'Tiers', icon: '📊' },
    ];

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>{existingStrategy ? `${isReadOnly ? 'View' : 'Edit'} Text-To-Speech Model Strategy` : 'Create Text-To-Speech Model Strategy'}</h2>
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
                                        placeholder="e.g., Local Voice Cloning First, Fast Text-To-Speech Fallback"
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
                                        placeholder="Describe when to use this text-to-speech model strategy"
                                        rows={2}
                                    />
                                </div>

                                <div className="editor-section">
                                    <EntitySelectList
                                        label="Text-To-Speech Models"
                                        description="Select all text-to-speech models to include in this strategy. Priorities are resolved according to quality, cost, and latency tiers."
                                        items={allTextToSpeechModels}
                                        selectedIds={selectedTextToSpeechModelIds}
                                        onToggle={toggleModel}
                                        searchQuery={textToSpeechModelSearch}
                                        onSearchChange={setTextToSpeechModelSearch}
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
                                                When spent cost exceeds this, only free text-to-speech models will be used.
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
                                    Configure per-model ranking across three independent axes. Models are ranked by quality tier (higher = preferred), then cost tier (lower = preferred), then latency tier (higher = preferred).
                                </div>

                                {selectedTextToSpeechModelIds.length === 0 ? (
                                    <div style={{ fontSize: '0.75rem', opacity: 0.5, fontStyle: 'italic', textAlign: 'center', padding: '24px 0' }}>
                                        No models selected. Add models in the General tab first.
                                    </div>
                                ) : (
                                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                                        {renderTierSection('quality', textToSpeechModelQualityTiers, setTextToSpeechModelQualityTiers, '0')}
                                        {renderTierSection('cost', textToSpeechModelCostTiers, setTextToSpeechModelCostTiers, '0')}
                                        {renderTierSection('latency', textToSpeechModelLatencyMsTiers, setTextToSpeechModelLatencyMsTiers, '0')}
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

export default TextToSpeechModelStrategyEditorModal;