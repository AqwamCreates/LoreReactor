// src/frontend_src/components/VideoGenerationModelEditorModal.tsx

import { useState, useEffect, useRef } from 'react';
import type { backend, cloudBackend, VideoGenerationModel } from '../types';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { SelectDropdown, type DropdownOption } from './SelectDropdown';
import { v4 as uuidv4 } from 'uuid';
import { backends, cloudBackends } from '../dictionaries/languageModelInformation';
import '../main.css';

type TabId = 'general' | 'cost';

const BACKEND_OPTIONS: ReadonlyArray<DropdownOption<backend>> = backends.map(opt => ({
    value: opt,
    label: opt,
}));

export function VideoGenerationModelEditorModal() {
    const { entityModals } = useEntitiesStore();
    const {
        isReadOnly,
        onClose,
        onSave,
        selectedItem: existingModel,
    } = entityModals.getModalProperties<VideoGenerationModel>('videoGenerationModel');

    const [activeTab, setActiveTab] = useState<TabId>('general');
    const [name, setName] = useState(''); const [description, setDescription] = useState('');
    const [selectedBackend, setSelectedBackend] = useState<backend>('OpenAI');
    const [modelPath, setModelPath] = useState(''); const [apiKey, setApiKey] = useState('');
    const [inputCostPerOneMillionTokens, setInputCostPerOneMillionTokens] = useState<number>(0);
    const [outputCostPerOneMillionTokens, setOutputCostPerOneMillionTokens] = useState<number>(0);
    const [costPerSecond, setCostPerSecond] = useState<number>(0);
    const [costPerMegapixelSecond, setCostPerMegapixelSecond] = useState<number>(0);
    const [errors, setErrors] = useState<{ name?: string; model?: string; apiKey?: string }>({});
    const modelFileRef = useRef<HTMLInputElement>(null);
    const isCloudBackend = cloudBackends.includes(selectedBackend as cloudBackend);

    useEffect(() => {
        if (existingModel) {
            setName(existingModel.name || ''); setDescription(existingModel.description || '');
            setSelectedBackend(existingModel.backend || 'OpenAI'); setModelPath(existingModel.model || '');
            setApiKey(existingModel.apiKey || '');
            setInputCostPerOneMillionTokens(existingModel.inputCostPerOneMillionTokens || 0);
            setOutputCostPerOneMillionTokens(existingModel.outputCostPerOneMillionTokens || 0);
            setCostPerSecond(existingModel.costPerSecond || 0); setCostPerMegapixelSecond(existingModel.costPerMegapixelSecond || 0);
        } else {
            setName(''); setDescription(''); setSelectedBackend('OpenAI'); setModelPath(''); setApiKey('');
            setInputCostPerOneMillionTokens(0); setOutputCostPerOneMillionTokens(0); setCostPerSecond(0); setCostPerMegapixelSecond(0);
        }
        setErrors({});
    }, [existingModel]);

    const validate = (): boolean => {
        const newErrors: { name?: string; model?: string; apiKey?: string } = {};
        if (!name.trim()) newErrors.name = 'Model name is required';
        if (isCloudBackend) { if (!apiKey.trim()) newErrors.apiKey = 'API key is required'; }
        else { if (!modelPath.trim()) newErrors.model = 'Model path or name is required'; }
        setErrors(newErrors); return Object.keys(newErrors).length === 0;
    };

    const buildModelFromForm = (isNewClone: boolean): VideoGenerationModel | null => {
        if (!validate()) { alert('Please fill in all required fields before saving.'); return null; }
        const now = Date.now();
        return {
            id: isNewClone ? uuidv4() : (existingModel?.id || uuidv4()), name: isNewClone ? `${name} (Clone)` : name,
            description: description || undefined, backend: selectedBackend, model: modelPath || undefined, apiKey: apiKey || undefined,
            inputCostPerOneMillionTokens, outputCostPerOneMillionTokens, costPerSecond, costPerMegapixelSecond,
            firstCreatedTimestamp: isNewClone ? now : (existingModel?.firstCreatedTimestamp || now), lastUpdatedTimestamp: now,
        };
    };

    const handleSubmit = () => { const model = buildModelFromForm(false); if (!model) return; onSave(model); onClose(); };
    const handleClone = () => { const clonedModel = buildModelFromForm(true); if (!clonedModel) return; onSave(clonedModel); onClose(); };
    const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>, setter: (val: string) => void) => { const file = e.target.files?.[0]; if (file) setter((file as File & { path?: string }).path ?? file.name); };

    const tabs: { id: TabId; label: string; icon: string }[] = [
        { id: 'general', label: 'General', icon: '🎬' }, { id: 'cost', label: 'Cost', icon: '💰' },
    ];

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>{existingModel ? `${isReadOnly ? 'View' : 'Edit'} Video Generation Model` : 'Create New Video Generation Model'}</h2>
                    <div className="editor-modal-actions" style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        <button type="button" className="editor-button editor-button-cancel" onClick={onClose}>{isReadOnly ? 'Close' : 'Cancel'}</button>
                        {!isReadOnly && existingModel && <button type="button" className="editor-button editor-button-cancel" onClick={handleClone}>Clone</button>}
                        {!isReadOnly && <button type="button" className="editor-button editor-button-save" onClick={handleSubmit}>Save</button>}
                    </div>
                </div>
                <div className="entity-tab-bar" style={{ padding: '0 20px', marginBottom: 0, borderBottom: '1px solid var(--border)', background: 'var(--social-bg)' }}>
                    {tabs.map(tab => (<button key={tab.id} type="button" onClick={() => setActiveTab(tab.id)} className={`entity-tab-button ${activeTab === tab.id ? 'entity-tab-button-active' : ''}`}>{tab.icon} {tab.label}</button>))}
                </div>
                <div className="modal-body editor-modal-body">
                    <fieldset disabled={isReadOnly} style={{ margin: 0, border: 'none', background: 'transparent', padding: 0, minWidth: 0 }}>
                    {activeTab === 'general' && (
                        <>
                            <div style={{ marginBottom: '16px' }}>
                                <label className="editor-label">Model Name <span style={{ color: '#ff4444' }}>*</span></label>
                                <input type="text" value={name} readOnly={isReadOnly} onChange={(e) => { setName(e.target.value); if (errors.name) setErrors({ ...errors, name: undefined }); }} className={`editor-input ${errors.name ? 'error' : ''}`} placeholder="e.g., Sora, Veo 2" />
                                {errors.name && <div className="editor-error-message">{errors.name}</div>}
                            </div>
                            <div style={{ marginBottom: '16px' }}><label className="editor-label">Description</label><textarea value={description} readOnly={isReadOnly} onChange={(e) => setDescription(e.target.value)} className="editor-textarea" placeholder="Describe motion capabilities." rows={2} /></div>
                            <div style={{ marginBottom: '16px' }}>
                                <label className="editor-label">Backend</label>
                                <SelectDropdown
                                    value={selectedBackend ?? ''}
                                    onChange={(val) => setSelectedBackend(val as backend)}
                                    options={BACKEND_OPTIONS}
                                    disabled={isReadOnly}
                                />
                            </div>
                            <div style={{ marginBottom: '16px' }}>
                                <label className="editor-label">Model Path {!isCloudBackend && <span style={{ color: '#ff4444' }}>*</span>}</label>
                                <div style={{ display: 'flex', gap: '8px' }}>
                                    <input type="text" value={modelPath} readOnly={isReadOnly} onChange={(e) => { setModelPath(e.target.value); if (errors.model) setErrors({ ...errors, model: undefined }); }} className={`editor-input ${errors.model ? 'error' : ''}`} style={{ fontFamily: 'monospace', flex: 1 }} placeholder={isCloudBackend ? 'e.g., veo-2' : '/path/to/video-model.safetensors'} />
                                    {!isReadOnly && !isCloudBackend && (<><button type="button" onClick={() => modelFileRef.current?.click()} className="editor-button editor-button-cancel" style={{ padding: '6px 12px' }}>📁</button><input ref={modelFileRef} type="file" style={{ display: 'none' }} onChange={(e) => handleFileSelect(e, setModelPath)} /></>)}
                                </div>
                                {errors.model && <div className="editor-error-message">{errors.model}</div>}
                            </div>
                            <div style={{ marginBottom: '16px' }}>
                                <label className="editor-label">API Key {isCloudBackend && <span style={{ color: '#ff4444' }}>*</span>}</label>
                                <input type="password" value={apiKey} readOnly={isReadOnly} onChange={(e) => { setApiKey(e.target.value); if (errors.apiKey) setErrors({ ...errors, apiKey: undefined }); }} className={`editor-input ${errors.apiKey ? 'error' : ''}`} style={{ fontFamily: 'monospace' }} placeholder="Enter your API key" />
                                {errors.apiKey && <div className="editor-error-message">{errors.apiKey}</div>}
                            </div>
                        </>
                    )}
                    {activeTab === 'cost' && (
                        <div className="editor-section">
                            <span className="editor-section-title">Cost</span>
                            <div className="editor-row">
                                <div><label className="editor-label editor-label-small">Input Cost (Per 1M tokens)</label><input type="number" step="0.01" min="0" value={inputCostPerOneMillionTokens} readOnly={isReadOnly} onChange={(e) => setInputCostPerOneMillionTokens(Number(e.target.value) || 0)} className="editor-input" /></div>
                                <div><label className="editor-label editor-label-small">Output Cost (Per 1M tokens)</label><input type="number" step="0.01" min="0" value={outputCostPerOneMillionTokens} readOnly={isReadOnly} onChange={(e) => setOutputCostPerOneMillionTokens(Number(e.target.value) || 0)} className="editor-input" /></div>
                            </div>
                            <div className="editor-row" style={{ marginTop: '8px' }}>
                                <div><label className="editor-label editor-label-small">Cost Per Second</label><input type="number" step="0.01" min="0" value={costPerSecond} readOnly={isReadOnly} onChange={(e) => setCostPerSecond(Number(e.target.value) || 0)} className="editor-input" /></div>
                                <div><label className="editor-label editor-label-small">Cost Per Megapixel-Second</label><input type="number" step="0.01" min="0" value={costPerMegapixelSecond} readOnly={isReadOnly} onChange={(e) => setCostPerMegapixelSecond(Number(e.target.value) || 0)} className="editor-input" /></div>
                            </div>
                        </div>
                    )}
                    </fieldset>
                </div>
            </div>
        </div>
    );
}