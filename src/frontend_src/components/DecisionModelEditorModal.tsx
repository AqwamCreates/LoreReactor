// src/frontend_src/components/DecisionModelEditorModal.tsx
import { useState, useEffect, useRef } from 'react';
import type { backend, cloudBackend, DecisionModel } from '../types';
import { v4 as uuidv4 } from 'uuid';
import { backends, cloudBackends } from '../dictionaries/languageModelInformation';
import '../main.css';

interface DecisionModelEditorModalProps {
    onClose: () => void;
    onSave: (model: DecisionModel) => void;
    existingModel?: DecisionModel | null;
}

type TabId = 'general' | 'parameters';

export function DecisionModelEditorModal({
    onClose,
    onSave,
    existingModel,
}: DecisionModelEditorModalProps) {
    const [activeTab, setActiveTab] = useState<TabId>('general');

    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [selectedBackend, setSelectedBackend] = useState<backend>('OpenAI');
    const [modelPath, setModelPath] = useState('');
    const [apiKey, setApiKey] = useState('');
    const [showApiKey, setShowApiKey] = useState(false);
    const [temperature, setTemperature] = useState<number>(1.0);
    const [errors, setErrors] = useState<{ name?: string; model?: string; apiKey?: string }>({});

    const modelFileRef = useRef<HTMLInputElement>(null);

    const isCloudBackend = cloudBackends.includes(selectedBackend as cloudBackend);

    useEffect(() => {
        if (existingModel) {
            setName(existingModel.name || '');
            setDescription(existingModel.description || '');
            setSelectedBackend(existingModel.backend || 'OpenAI');
            setModelPath(existingModel.model || '');
            setApiKey(existingModel.apiKey || '');
            setTemperature(typeof existingModel.temperature === 'number' ? existingModel.temperature : 1.0);
        } else {
            setName('');
            setDescription('');
            setSelectedBackend('OpenAI');
            setModelPath('');
            setApiKey('');
            setTemperature(1.0);
        }
        setErrors({});
    }, [existingModel]);

    const validate = (): boolean => {
        const newErrors: { name?: string; model?: string; apiKey?: string } = {};
        if (!name.trim()) newErrors.name = 'Model name is required';
        if (isCloudBackend) {
            if (!apiKey.trim()) newErrors.apiKey = 'API key is required';
        } else {
            if (!modelPath.trim()) newErrors.model = 'Model path or name is required';
        }
        setErrors(newErrors);
        return Object.keys(newErrors).length === 0;
    };

    const buildModelFromForm = (isNewClone: boolean): DecisionModel | null => {
        if (!validate()) {
            alert('Please fill in all required fields before saving.');
            return null;
        }

        const now = Date.now();
        return {
            id: isNewClone ? uuidv4() : (existingModel?.id || uuidv4()),
            name: isNewClone ? `${name} (Clone)` : name,
            description: description || undefined,
            backend: selectedBackend,
            model: modelPath || undefined,
            apiKey: apiKey || undefined,
            temperature: Number.isFinite(temperature) ? temperature : 1.0,
            firstCreatedTimestamp: isNewClone ? now : (existingModel?.firstCreatedTimestamp || now),
            lastUpdatedTimestamp: now,
        };
    };

    const handleSubmit = () => {
        const model = buildModelFromForm(false);
        if (!model) return;
        onSave(model);
        onClose();
    };

    const handleClone = () => {
        const clonedModel = buildModelFromForm(true);
        if (!clonedModel) return;
        onSave(clonedModel);
        onClose();
    };

    const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>, setter: (val: string) => void) => {
        const file = e.target.files?.[0];
        if (file) {
            setter((file as File & { path?: string }).path ?? file.name);
        }
    };

    const tabs: { id: TabId; label: string; icon: string }[] = [
        { id: 'general', label: 'General', icon: '⚖️' },
        { id: 'parameters', label: 'Parameters', icon: '⚙️' },
    ];

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>{existingModel ? 'Edit Decision Model' : 'Create New Decision Model'}</h2>
                    <div className="editor-modal-actions" style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        <button type="button" className="editor-button editor-button-cancel" onClick={onClose}>Cancel</button>
                        {existingModel && (
                            <button type="button" className="editor-button editor-button-cancel" onClick={handleClone}>
                                Clone
                            </button>
                        )}
                        <button type="button" className="editor-button editor-button-save" onClick={handleSubmit}>Save</button>
                    </div>
                </div>

                {/* Tab Bar */}
                <div className="entity-tab-bar" style={{ padding: '0 20px', marginBottom: 0, borderBottom: '1px solid var(--border)', background: 'var(--social-bg)' }}>
                    {tabs.map(tab => (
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
                            <div style={{ marginBottom: '16px' }}>
                                <label className="editor-label">Model Name <span style={{ color: '#ff4444' }}>*</span></label>
                                <input
                                    type="text"
                                    value={name}
                                    onChange={(e) => { setName(e.target.value); if (errors.name) setErrors({ ...errors, name: undefined }); }}
                                    className={`editor-input ${errors.name ? 'error' : ''}`}
                                    placeholder="e.g., GPT-4o Decision Router, Laya-1B"
                                />
                                {errors.name && <div className="editor-error-message">{errors.name}</div>}
                            </div>

                            <div style={{ marginBottom: '16px' }}>
                                <label className="editor-label">Description</label>
                                <textarea
                                    value={description}
                                    onChange={(e) => setDescription(e.target.value)}
                                    className="editor-textarea"
                                    placeholder="Describe the decision model's intended routing domain or use cases."
                                    rows={2}
                                />
                            </div>

                            <div style={{ marginBottom: '16px' }}>
                                <label className="editor-label">Backend</label>
                                <select
                                    value={selectedBackend ?? ''}
                                    onChange={(e) => setSelectedBackend(e.target.value as backend)}
                                    className="editor-select"
                                >
                                    {backends.map(opt => (
                                        <option key={opt} value={opt}>{opt}</option>
                                    ))}
                                </select>
                            </div>

                            <div style={{ marginBottom: '16px' }}>
                                <label className="editor-label">Model Path / Identifier {!isCloudBackend && <span style={{ color: '#ff4444' }}>*</span>}</label>
                                <div style={{ display: 'flex', gap: '8px' }}>
                                    <input
                                        type="text"
                                        value={modelPath}
                                        onChange={(e) => { setModelPath(e.target.value); if (errors.model) setErrors({ ...errors, model: undefined }); }}
                                        className={`editor-input ${errors.model ? 'error' : ''}`}
                                        style={{ fontFamily: 'monospace', flex: 1 }}
                                        placeholder={isCloudBackend ? 'e.g., gpt-4o-mini' : '/path/to/decision-model.gguf'}
                                    />
                                    {!isCloudBackend && (
                                        <>
                                            <button
                                                type="button"
                                                onClick={() => modelFileRef.current?.click()}
                                                className="editor-button editor-button-cancel"
                                                style={{ padding: '6px 12px' }}
                                            >
                                                📁
                                            </button>
                                            <input
                                                ref={modelFileRef}
                                                type="file"
                                                style={{ display: 'none' }}
                                                onChange={(e) => handleFileSelect(e, setModelPath)}
                                            />
                                        </>
                                    )}
                                </div>
                                {errors.model && <div className="editor-error-message">{errors.model}</div>}
                            </div>

                            <div style={{ marginBottom: '16px' }}>
                                <label className="editor-label">API Key {isCloudBackend && <span style={{ color: '#ff4444' }}>*</span>}</label>
                                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                    <input
                                        type={showApiKey ? 'text' : 'password'}
                                        value={apiKey}
                                        onChange={(e) => { setApiKey(e.target.value); if (errors.apiKey) setErrors({ ...errors, apiKey: undefined }); }}
                                        className={`editor-input ${errors.apiKey ? 'error' : ''}`}
                                        style={{ fontFamily: 'monospace', flex: 1 }}
                                        placeholder="Enter your API key"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowApiKey(!showApiKey)}
                                        className="editor-button"
                                        style={{
                                            padding: '6px 10px',
                                            width: 'auto',
                                            minWidth: '40px',
                                            color: 'var(--accent)',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            background: 'transparent',
                                            border: '1px solid var(--border)',
                                            transition: 'all 0.2s',
                                        }}
                                        title={showApiKey ? 'Hide API key' : 'Show API key'}
                                    >
                                        {showApiKey ? '🙈' : '👁️'}
                                    </button>
                                </div>
                                {errors.apiKey && <div className="editor-error-message">{errors.apiKey}</div>}
                            </div>
                        </>
                    )}

                    {/* ─── PARAMETERS TAB ─── */}
                    {activeTab === 'parameters' && (
                        <div className="editor-section">
                            <span className="editor-section-title">Decision Sampling & Temperature</span>
                            <div style={{ fontSize: '0.7rem', opacity: 0.6, marginBottom: '12px', lineHeight: 1.5 }}>
                                Temperature modulates decision entropy across categorical options. Lower values (e.g. <code>0.0 - 0.2</code>) make routing more deterministic, while higher values allow probabilistic exploration across adjacent options.
                            </div>

                            <div style={{ marginBottom: '16px' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                                    <label className="editor-label editor-label-small" style={{ margin: 0 }}>Temperature</label>
                                    <span style={{ fontSize: '0.8rem', fontFamily: 'monospace', color: 'var(--accent)', fontWeight: 'bold' }}>
                                        {temperature.toFixed(2)}
                                    </span>
                                </div>
                                <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                                    <input
                                        type="range"
                                        min="0"
                                        max="2"
                                        step="0.05"
                                        value={temperature}
                                        onChange={(e) => setTemperature(Number(e.target.value))}
                                        style={{ flex: 1, accentColor: 'var(--accent)' }}
                                    />
                                    <input
                                        type="number"
                                        min="0"
                                        max="2"
                                        step="0.05"
                                        value={temperature}
                                        onChange={(e) => setTemperature(Math.max(0, Math.min(2, Number(e.target.value) || 0)))}
                                        className="editor-input"
                                        style={{ width: '80px', textAlign: 'right', fontFamily: 'monospace' }}
                                    />
                                </div>
                                <div style={{ fontSize: '0.65rem', opacity: 0.5, marginTop: '4px' }}>
                                    Default is 1.0. Set to 0.0 for strict argmax classification.
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

export default DecisionModelEditorModal;