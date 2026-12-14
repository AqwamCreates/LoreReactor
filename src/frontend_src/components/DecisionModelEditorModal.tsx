// src/frontend_src/components/DecisionModelEditorModal.tsx
import { useState, useEffect, useRef } from 'react';
import type { backend, cloudBackend, DecisionModel } from '../types';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { SelectDropdown, type DropdownOption } from './SelectDropdown';
import { v4 as uuidv4 } from 'uuid';
import { backends, cloudBackends } from '../dictionaries/languageModelInformation';
import { SliderInput } from './SliderInput';
import '../main.css';

const BACKEND_OPTIONS: ReadonlyArray<DropdownOption<backend>> = backends.map(opt => ({
    value: opt,
    label: opt,
}));

type TabId = 'general' | 'parameters' | 'cost';

export function DecisionModelEditorModal() {
    const { entityModals } = useEntitiesStore();
    const {
        isReadOnly,
        onClose,
        onSave,
        selectedItem: existingModel,
    } = entityModals.getModalProperties<DecisionModel>('decisionModel');

    const [activeTab, setActiveTab] = useState<TabId>('general');
    const [name, setName] = useState(''); const [description, setDescription] = useState('');
    const [selectedBackend, setSelectedBackend] = useState<backend>('OpenAI');
    const [modelPath, setModelPath] = useState(''); const [apiKey, setApiKey] = useState('');
    const [contextLength, setContextLength] = useState<number>(4096);
    const [temperature, setTemperature] = useState<number>(1.0);
    const [inputCostPerOneMillionTokens, setInputCostPerOneMillionTokens] = useState<number>(0);
    const [errors, setErrors] = useState<{ name?: string; model?: string; apiKey?: string }>({});
    const modelFileRef = useRef<HTMLInputElement>(null);
    const isCloudBackend = cloudBackends.includes(selectedBackend as cloudBackend);

    useEffect(() => {
        if (existingModel) {
            setName(existingModel.name || ''); setDescription(existingModel.description || '');
            setSelectedBackend(existingModel.backend || 'OpenAI'); setModelPath(existingModel.model || '');
            setApiKey(existingModel.apiKey || ''); setContextLength(existingModel.contextLength ?? 4096);
            setTemperature(typeof existingModel.temperature === 'number' ? existingModel.temperature : 1.0);
            setInputCostPerOneMillionTokens(existingModel.inputCostPerOneMillionTokens || 0);
        } else {
            setName(''); setDescription(''); setSelectedBackend('OpenAI'); setModelPath(''); setApiKey('');
            setContextLength(4096); setTemperature(1.0); setInputCostPerOneMillionTokens(0);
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

    const buildModelFromForm = (isNewClone: boolean): DecisionModel | null => {
        if (!validate()) { alert('Please fill in all required fields before saving.'); return null; }
        const now = Date.now();
        return {
            id: isNewClone ? uuidv4() : (existingModel?.id || uuidv4()), name: isNewClone ? `${name} (Clone)` : name,
            description: description || undefined, backend: selectedBackend, contextLength, model: modelPath || undefined,
            apiKey: apiKey || undefined, temperature: Number.isFinite(temperature) ? temperature : 1.0, inputCostPerOneMillionTokens,
            firstCreatedTimestamp: isNewClone ? now : (existingModel?.firstCreatedTimestamp || now), lastUpdatedTimestamp: now,
        };
    };

    const handleSubmit = () => { const model = buildModelFromForm(false); if (!model) return; onSave(model); onClose(); };
    const handleClone = () => { const clonedModel = buildModelFromForm(true); if (!clonedModel) return; onSave(clonedModel); onClose(); };
    const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>, setter: (val: string) => void) => { const file = e.target.files?.[0]; if (file) setter((file as File & { path?: string }).path ?? file.name); };

    const tabs: { id: TabId; label: string; icon: string }[] = [
        { id: 'general', label: 'General', icon: '⚖️' }, { id: 'parameters', label: 'Parameters', icon: '⚙️' }, { id: 'cost', label: 'Cost', icon: '💰' },
    ];

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>{existingModel ? `${isReadOnly ? 'View' : 'Edit'} Decision Model` : 'Create New Decision Model'}</h2>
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
                                <input type="text" value={name} readOnly={isReadOnly} onChange={(e) => { setName(e.target.value); if (errors.name) setErrors({ ...errors, name: undefined }); }} className={`editor-input ${errors.name ? 'error' : ''}`} placeholder="e.g., GPT-4o Decision Router" />
                                {errors.name && <div className="editor-error-message">{errors.name}</div>}
                            </div>
                            <div style={{ marginBottom: '16px' }}><label className="editor-label">Description</label><textarea value={description} readOnly={isReadOnly} onChange={(e) => setDescription(e.target.value)} className="editor-textarea" placeholder="Describe routing domain." rows={2} /></div>
                            <div style={{ marginBottom: '16px' }}>
                                <label className="editor-label">Backend</label>
                                <SelectDropdown
                                    value={selectedBackend}
                                    onChange={(val) => setSelectedBackend(val as backend)}
                                    options={BACKEND_OPTIONS}
                                    disabled={isReadOnly}
                                />
                            </div>
                            <div style={{ marginBottom: '16px' }}>
                                <label className="editor-label">Model Path {!isCloudBackend && <span style={{ color: '#ff4444' }}>*</span>}</label>
                                <div style={{ display: 'flex', gap: '8px' }}>
                                    <input type="text" value={modelPath} readOnly={isReadOnly} onChange={(e) => { setModelPath(e.target.value); if (errors.model) setErrors({ ...errors, model: undefined }); }} className={`editor-input ${errors.model ? 'error' : ''}`} style={{ fontFamily: 'monospace', flex: 1 }} placeholder={isCloudBackend ? 'e.g., gpt-4o-mini' : '/path/to/decision-model.gguf'} />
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
                    {activeTab === 'parameters' && (
                        <div className="editor-section">
                            <span className="editor-section-title">Decision Sampling & Temperature</span>
                            <div style={{ marginBottom: '16px' }}>
                                <label className="editor-label editor-label-small">Context Length</label>
                                <input type="number" min="1" value={contextLength} readOnly={isReadOnly} onChange={(e) => setContextLength(Math.max(1, Number(e.target.value) || 0))} className="editor-input" placeholder="4096" />
                            </div>
                            <div style={{ marginBottom: '16px' }}>
                                <SliderInput label="Temperature" value={temperature} minimumValue={0} maximumValue={2} stepValue={0.05} decimals={2} onChange={setTemperature} description="Modulates decision entropy." />
                            </div>
                        </div>
                    )}
                    {activeTab === 'cost' && (
                        <div className="editor-section">
                            <span className="editor-section-title">Cost</span>
                            <div className="editor-row-full">
                                <div><label className="editor-label editor-label-small">Input Cost (Per 1M tokens)</label><input type="number" step="0.01" min="0" value={inputCostPerOneMillionTokens} readOnly={isReadOnly} onChange={(e) => setInputCostPerOneMillionTokens(Number(e.target.value) || 0)} className="editor-input" placeholder="0.00" /></div>
                            </div>
                        </div>
                    )}
                    </fieldset>
                </div>
            </div>
        </div>
    );
}