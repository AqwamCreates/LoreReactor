// src/frontend_src/components/TextToSpeechModelEditorModal.tsx

import { useState, useEffect, useRef } from 'react';
import type { backend, cloudBackend, TextToSpeechModel } from '../types';
import { v4 as uuidv4 } from 'uuid';
import { backends, cloudBackends } from '../dictionaries/languageModelInformation';
import '../main.css';

interface TextToSpeechModelEditorModalProps {
    onClose: () => void;
    onSave: (model: TextToSpeechModel) => void;
    existingModel?: TextToSpeechModel | null;
}

type TabId = 'general' | 'parameters' | 'cost';

export function TextToSpeechModelEditorModal({
    onClose,
    onSave,
    existingModel,
}: TextToSpeechModelEditorModalProps) {
    const [activeTab, setActiveTab] = useState<TabId>('general');

    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [selectedBackend, setSelectedBackend] = useState<backend>('Transformers');
    const [modelPath, setModelPath] = useState('');
    const [apiKey, setApiKey] = useState('');
    const [language, setLanguage] = useState('');

    // Costs (Ordered per TextToSpeechModel in types.ts)
    const [inputCostPerOneMillionTokens, setInputCostPerOneMillionTokens] = useState<number>(0);
    const [outputCostPerOneMillionTokens, setOutputCostPerOneMillionTokens] = useState<number>(0);
    const [costPerSecond, setCostPerSecond] = useState<number>(0);

    const [errors, setErrors] = useState<{ name?: string; model?: string; apiKey?: string }>({});

    const modelFileRef = useRef<HTMLInputElement>(null);

    const isCloudBackend = cloudBackends.includes(selectedBackend as cloudBackend);

    useEffect(() => {
        if (existingModel) {
            setName(existingModel.name || '');
            setDescription(existingModel.description || '');
            setSelectedBackend(existingModel.backend || 'Transformers');
            setModelPath(existingModel.model || '');
            setApiKey(existingModel.apiKey || '');
            setLanguage(existingModel.language || '');
            setInputCostPerOneMillionTokens(existingModel.inputCostPerOneMillionTokens || 0);
            setOutputCostPerOneMillionTokens(existingModel.outputCostPerOneMillionTokens || 0);
            setCostPerSecond(existingModel.costPerSecond || 0);
        } else {
            setName('');
            setDescription('');
            setSelectedBackend('Transformers');
            setModelPath('');
            setApiKey('');
            setLanguage('');
            setInputCostPerOneMillionTokens(0);
            setOutputCostPerOneMillionTokens(0);
            setCostPerSecond(0);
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

    const buildModelFromForm = (isNewClone: boolean): TextToSpeechModel | null => {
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
            language: language.trim() || undefined,
            inputCostPerOneMillionTokens,
            outputCostPerOneMillionTokens,
            costPerSecond,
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
        { id: 'general', label: 'General', icon: '🔊' },
        { id: 'parameters', label: 'Parameters', icon: '⚙️' },
        { id: 'cost', label: 'Cost', icon: '💰' },
    ];

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>{existingModel ? 'Edit Text-To-Speech Model' : 'Create New Text-To-Speech Model'}</h2>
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
                                    placeholder="e.g., Qwen 3 Text-To-Speech 0.6B, Kokoro-82M"
                                />
                                {errors.name && <div className="editor-error-message">{errors.name}</div>}
                            </div>

                            <div style={{ marginBottom: '16px' }}>
                                <label className="editor-label">Description</label>
                                <textarea
                                    value={description}
                                    onChange={(e) => setDescription(e.target.value)}
                                    className="editor-textarea"
                                    placeholder="Describe the voice synthesis capabilities, cloning support, or latency characteristics."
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
                                        placeholder={isCloudBackend ? 'e.g., Qwen3-Text-To-Speech-0.6B, Kokoro-82M' : '/path/to/text-to-speech-model.gguf'}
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
                                <input
                                    type="password"
                                    value={apiKey}
                                    onChange={(e) => { setApiKey(e.target.value); if (errors.apiKey) setErrors({ ...errors, apiKey: undefined }); }}
                                    className={`editor-input ${errors.apiKey ? 'error' : ''}`}
                                    style={{ fontFamily: 'monospace' }}
                                    placeholder="Enter your API key"
                                />
                                {errors.apiKey && <div className="editor-error-message">{errors.apiKey}</div>}
                            </div>
                        </>
                    )}

                    {/* ─── PARAMETERS TAB ─── */}
                    {activeTab === 'parameters' && (
                        <div className="editor-section">
                            <span className="editor-section-title">Synthesis Parameters</span>

                            <div style={{ marginBottom: '16px' }}>
                                <label className="editor-label editor-label-small">Language (ISO-639-1)</label>
                                <input
                                    type="text"
                                    value={language}
                                    onChange={(e) => setLanguage(e.target.value)}
                                    className="editor-input"
                                    placeholder="e.g., en, ja, zh, ms (leave empty for auto/character default)"
                                />
                                <div style={{ fontSize: '0.6rem', opacity: 0.5, marginTop: '2px' }}>
                                    Optional ISO-639-1 language code hint for speech synthesis. Leave empty to use character voice settings or auto-detect.
                                </div>
                            </div>
                        </div>
                    )}

                    {/* ─── COST TAB ─── */}
                    {activeTab === 'cost' && (
                        <div className="editor-section">
                            <span className="editor-section-title">Cost</span>
                            <div className="editor-row">
                                <div>
                                    <label className="editor-label editor-label-small">Input Cost (Per 1M tokens)</label>
                                    <input
                                        type="number"
                                        step="0.01"
                                        min="0"
                                        value={inputCostPerOneMillionTokens}
                                        onChange={(e) => setInputCostPerOneMillionTokens(Number(e.target.value) || 0)}
                                        className="editor-input"
                                        placeholder="0.00"
                                    />
                                </div>
                                <div>
                                    <label className="editor-label editor-label-small">Output Cost (Per 1M tokens)</label>
                                    <input
                                        type="number"
                                        step="0.01"
                                        min="0"
                                        value={outputCostPerOneMillionTokens}
                                        onChange={(e) => setOutputCostPerOneMillionTokens(Number(e.target.value) || 0)}
                                        className="editor-input"
                                        placeholder="0.00"
                                    />
                                </div>
                            </div>
                            <div className="editor-row-full" style={{ marginTop: '8px' }}>
                                <div>
                                    <label className="editor-label editor-label-small">Cost Per Second</label>
                                    <input
                                        type="number"
                                        step="0.01"
                                        min="0"
                                        value={costPerSecond}
                                        onChange={(e) => setCostPerSecond(Number(e.target.value) || 0)}
                                        className="editor-input"
                                        placeholder="0.00"
                                    />
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
export default TextToSpeechModelEditorModal;