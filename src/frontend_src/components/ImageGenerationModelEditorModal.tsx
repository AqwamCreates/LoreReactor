// src/frontend_src/components/ImageGenerationModelEditorModal.tsx
import { useState, useEffect, useRef } from 'react';
import type { backend, cloudBackend, ImageGenerationModel, DiffusionSampler, DiffusionScheduler } from '../types';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { SelectDropdown, type DropdownOption } from './SelectDropdown';
import { v4 as uuidv4 } from 'uuid';
import { backends, cloudBackends } from '../dictionaries/languageModelInformation';
import '../main.css';

type TabId = 'general' | 'components' | 'defaults' | 'cost';

const BACKEND_OPTIONS: ReadonlyArray<DropdownOption<backend>> = backends.map(opt => ({
    value: opt,
    label: opt,
}));

const DIFFUSION_SAMPLERS: ReadonlyArray<DropdownOption<DiffusionSampler>> = [
    { value: 'euler', label: 'Euler' },
    { value: 'euler_a', label: 'Euler Ancestral (euler_a)' },
    { value: 'heun', label: 'Heun' },
    { value: 'dpm2', label: 'DPM2' },
    { value: 'dpm++_2m', label: 'DPM++ 2M' },
    { value: 'dpm++_2m_v2', label: 'DPM++ 2M v2' },
    { value: 'dpm++_2s_a', label: 'DPM++ 2S Ancestral' },
    { value: 'lcm', label: 'LCM' },
    { value: 'flow_match', label: 'Flow Match (FLUX)' },
];

const DIFFUSION_SCHEDULERS: ReadonlyArray<DropdownOption<DiffusionScheduler>> = [
    { value: 'normal', label: 'Normal' },
    { value: 'karras', label: 'Karras' },
    { value: 'exponential', label: 'Exponential' },
    { value: 'sgm_uniform', label: 'SGM Uniform' },
    { value: 'ays', label: 'Align Your Steps (AYS)' },
];

const RNG_OPTIONS: ReadonlyArray<DropdownOption<'cuda' | 'cpu'>> = [
    { value: 'cuda', label: 'CUDA' },
    { value: 'cpu', label: 'CPU' },
];

export function ImageGenerationModelEditorModal() {
    const { entityModals } = useEntitiesStore();
    const {
        isReadOnly,
        onClose,
        onSave,
        selectedItem: existingModel,
    } = entityModals.getModalProperties<ImageGenerationModel>('imageGenerationModel');

    const [activeTab, setActiveTab] = useState<TabId>('general');
    const [name, setName] = useState(''); const [description, setDescription] = useState('');
    const [selectedBackend, setSelectedBackend] = useState<backend>('stable-diffusion.cpp');
    const [modelPath, setModelPath] = useState(''); const [apiKey, setApiKey] = useState('');
    const [vaePath, setVaePath] = useState(''); const [clipLPath, setClipLPath] = useState('');
    const [t5xxlPath, setT5xxlPath] = useState(''); const [llmPath, setLlmPath] = useState('');
    const [taesdPath, setTaesdPath] = useState(''); const [controlNetPath, setControlNetPath] = useState('');
    const [loraDirPath, setLoraDirPath] = useState(''); const [upscaleModelPath, setUpscaleModelPath] = useState('');
    const [samplingMethod, setSamplingMethod] = useState<DiffusionSampler>('euler_a');
    const [noiseSchedule, setNoiseSchedule] = useState<DiffusionScheduler>('normal');
    const [steps, setSteps] = useState(20); const [cfgScale, setCfgScale] = useState(7.0);
    const [width, setWidth] = useState(512); const [height, setHeight] = useState(512);
    const [clipSkip, setClipSkip] = useState(1); const [rng, setRng] = useState<'cuda' | 'cpu'>('cuda');
    const [inputCostPerOneMillionTokens, setInputCostPerOneMillionTokens] = useState<number>(0);
    const [outputCostPerOneMillionTokens, setOutputCostPerOneMillionTokens] = useState<number>(0);
    const [costPerImage, setCostPerImage] = useState<number>(0); const [costPerMegapixel, setCostPerMegapixel] = useState<number>(0);
    const [costPerOperation, setCostPerOperation] = useState<number>(0);
    const [errors, setErrors] = useState<{ name?: string; model?: string; apiKey?: string }>({});

    const modelFileRef = useRef<HTMLInputElement>(null); const vaeFileRef = useRef<HTMLInputElement>(null);
    const clipLFileRef = useRef<HTMLInputElement>(null); const t5xxlFileRef = useRef<HTMLInputElement>(null);
    const llmFileRef = useRef<HTMLInputElement>(null); const taesdFileRef = useRef<HTMLInputElement>(null);
    const controlNetFileRef = useRef<HTMLInputElement>(null); const loraDirFileRef = useRef<HTMLInputElement>(null);
    const upscaleFileRef = useRef<HTMLInputElement>(null);
    const isCloudBackend = cloudBackends.includes(selectedBackend as cloudBackend);

    useEffect(() => {
        if (existingModel) {
            setName(existingModel.name || ''); setDescription(existingModel.description || '');
            setSelectedBackend(existingModel.backend || 'stable-diffusion.cpp'); setModelPath(existingModel.model || '');
            setApiKey(existingModel.apiKey || ''); setVaePath(existingModel.vae || ''); setClipLPath(existingModel.clipL || '');
            setT5xxlPath(existingModel.t5xxl || ''); setLlmPath(existingModel.languageModel || ''); setTaesdPath(existingModel.taesd || '');
            setControlNetPath(existingModel.controlNet || ''); setLoraDirPath(existingModel.loraDir || ''); setUpscaleModelPath(existingModel.upscaleModel || '');
            const d = existingModel.defaults;
            setSamplingMethod(d?.samplingMethod || 'euler_a'); setNoiseSchedule(d?.noiseSchedule || 'normal');
            setSteps(typeof d?.steps === 'number' ? d.steps : 20); setCfgScale(typeof d?.cfgScale === 'number' ? d.cfgScale : 7.0);
            setWidth(typeof d?.width === 'number' ? d.width : 512); setHeight(typeof d?.height === 'number' ? d.height : 512);
            setClipSkip(typeof d?.clipSkip === 'number' ? d.clipSkip : 1); setRng(d?.rng || 'cuda');
            setInputCostPerOneMillionTokens(existingModel.inputCostPerOneMillionTokens || 0);
            setOutputCostPerOneMillionTokens(existingModel.outputCostPerOneMillionTokens || 0);
            setCostPerImage(existingModel.costPerImage || 0); setCostPerMegapixel(existingModel.costPerMegapixel || 0);
            setCostPerOperation(existingModel.costPerOperation || 0);
        } else {
            setName(''); setDescription(''); setSelectedBackend('stable-diffusion.cpp'); setModelPath(''); setApiKey('');
            setVaePath(''); setClipLPath(''); setT5xxlPath(''); setLlmPath(''); setTaesdPath(''); setControlNetPath('');
            setLoraDirPath(''); setUpscaleModelPath(''); setSamplingMethod('euler_a'); setNoiseSchedule('normal');
            setSteps(20); setCfgScale(7.0); setWidth(512); setHeight(512); setClipSkip(1); setRng('cuda');
            setInputCostPerOneMillionTokens(0); setOutputCostPerOneMillionTokens(0); setCostPerImage(0); setCostPerMegapixel(0); setCostPerOperation(0);
        }
        setErrors({});
    }, [existingModel]);

    const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>, setter: (val: string) => void) => { const file = e.target.files?.[0]; if (file) setter((file as File & { path?: string }).path ?? file.name); };

    const validate = (): boolean => {
        const newErrors: { name?: string; model?: string; apiKey?: string } = {};
        if (!name.trim()) newErrors.name = 'Model name is required';
        if (isCloudBackend) { if (!apiKey.trim()) newErrors.apiKey = 'API key is required'; }
        else { if (!modelPath.trim()) newErrors.model = 'Model path or file is required'; }
        setErrors(newErrors); return Object.keys(newErrors).length === 0;
    };

    const buildModelFromForm = (isNewClone: boolean): ImageGenerationModel | null => {
        if (!validate()) { alert('Please fill in all required fields before saving.'); return null; }
        const now = Date.now();
        return {
            id: isNewClone ? uuidv4() : (existingModel?.id || uuidv4()), name: isNewClone ? `${name} (Clone)` : name,
            description: description || undefined, backend: selectedBackend, model: modelPath || undefined,
            vae: vaePath || undefined, clipL: clipLPath || undefined, t5xxl: t5xxlPath || undefined, languageModel: llmPath || undefined,
            taesd: taesdPath || undefined, controlNet: controlNetPath || undefined, loraDir: loraDirPath || undefined, upscaleModel: upscaleModelPath || undefined,
            defaults: { samplingMethod, noiseSchedule, steps: Number(steps) || 20, cfgScale: Number(cfgScale) || 7.0, width: Number(width) || 512, height: Number(height) || 512, clipSkip: Number(clipSkip) || 1, rng },
            apiKey: apiKey || undefined, inputCostPerOneMillionTokens, outputCostPerOneMillionTokens, costPerImage, costPerMegapixel, costPerOperation,
            firstCreatedTimestamp: isNewClone ? now : (existingModel?.firstCreatedTimestamp || now), lastUpdatedTimestamp: now,
        };
    };

    const handleSubmit = () => { const model = buildModelFromForm(false); if (!model) return; onSave(model); onClose(); };
    const handleClone = () => { const clonedModel = buildModelFromForm(true); if (!clonedModel) return; onSave(clonedModel); onClose(); };

    const tabs: { id: TabId; label: string; icon: string }[] = [
        { id: 'general', label: 'General', icon: '🎨' }, { id: 'components', label: 'Components', icon: '📁' },
        { id: 'defaults', label: 'Defaults', icon: '⚙️' }, { id: 'cost', label: 'Cost', icon: '💰' },
    ];

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>{existingModel ? `${isReadOnly ? 'View' : 'Edit'} Image Generation Model` : 'Create New Image Generation Model'}</h2>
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
                                <input type="text" value={name} readOnly={isReadOnly} onChange={(e) => { setName(e.target.value); if (errors.name) setErrors({ ...errors, name: undefined }); }} className={`editor-input ${errors.name ? 'error' : ''}`} placeholder="e.g., SDXL Turbo, FLUX.1 Dev" />
                                {errors.name && <div className="editor-error-message">{errors.name}</div>}
                            </div>
                            <div style={{ marginBottom: '16px' }}><label className="editor-label">Description</label><textarea value={description} readOnly={isReadOnly} onChange={(e) => setDescription(e.target.value)} className="editor-textarea" placeholder="Describe checkpoint styles." rows={2} /></div>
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
                                <label className="editor-label">Diffusion Model Path {!isCloudBackend && <span style={{ color: '#ff4444' }}>*</span>}</label>
                                <div style={{ display: 'flex', gap: '8px' }}>
                                    <input type="text" value={modelPath} readOnly={isReadOnly} onChange={(e) => { setModelPath(e.target.value); if (errors.model) setErrors({ ...errors, model: undefined }); }} className={`editor-input ${errors.model ? 'error' : ''}`} style={{ fontFamily: 'monospace', flex: 1 }} placeholder={isCloudBackend ? 'e.g., dall-e-3' : '/path/to/model.gguf'} />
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
                    {activeTab === 'components' && (
                        <div className="editor-section">
                            <span className="editor-section-title">Standalone Components & Text Encoders</span>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                <div>
                                    <label className="editor-label editor-label-small">VAE Path</label>
                                    <div style={{ display: 'flex', gap: '8px' }}>
                                        <input type="text" value={vaePath} readOnly={isReadOnly} onChange={(e) => setVaePath(e.target.value)} className="editor-input" style={{ fontFamily: 'monospace', flex: 1 }} />
                                        {!isReadOnly && (<><button type="button" onClick={() => vaeFileRef.current?.click()} className="editor-button editor-button-cancel" style={{ padding: '6px 12px' }}>📁</button><input ref={vaeFileRef} type="file" style={{ display: 'none' }} onChange={(e) => handleFileSelect(e, setVaePath)} /></>)}
                                    </div>
                                </div>
                                <div>
                                    <label className="editor-label editor-label-small">CLIP-L</label>
                                    <div style={{ display: 'flex', gap: '8px' }}>
                                        <input type="text" value={clipLPath} readOnly={isReadOnly} onChange={(e) => setClipLPath(e.target.value)} className="editor-input" style={{ fontFamily: 'monospace', flex: 1 }} />
                                        {!isReadOnly && (<><button type="button" onClick={() => clipLFileRef.current?.click()} className="editor-button editor-button-cancel" style={{ padding: '6px 12px' }}>📁</button><input ref={clipLFileRef} type="file" style={{ display: 'none' }} onChange={(e) => handleFileSelect(e, setClipLPath)} /></>)}
                                    </div>
                                </div>
                                <div>
                                    <label className="editor-label editor-label-small">T5-XXL</label>
                                    <div style={{ display: 'flex', gap: '8px' }}>
                                        <input type="text" value={t5xxlPath} readOnly={isReadOnly} onChange={(e) => setT5xxlPath(e.target.value)} className="editor-input" style={{ fontFamily: 'monospace', flex: 1 }} />
                                        {!isReadOnly && (<><button type="button" onClick={() => t5xxlFileRef.current?.click()} className="editor-button editor-button-cancel" style={{ padding: '6px 12px' }}>📁</button><input ref={t5xxlFileRef} type="file" style={{ display: 'none' }} onChange={(e) => handleFileSelect(e, setT5xxlPath)} /></>)}
                                    </div>
                                </div>
                                <div>
                                    <label className="editor-label editor-label-small">Vision LLM</label>
                                    <div style={{ display: 'flex', gap: '8px' }}>
                                        <input type="text" value={llmPath} readOnly={isReadOnly} onChange={(e) => setLlmPath(e.target.value)} className="editor-input" style={{ fontFamily: 'monospace', flex: 1 }} />
                                        {!isReadOnly && (<><button type="button" onClick={() => llmFileRef.current?.click()} className="editor-button editor-button-cancel" style={{ padding: '6px 12px' }}>📁</button><input ref={llmFileRef} type="file" style={{ display: 'none' }} onChange={(e) => handleFileSelect(e, setLlmPath)} /></>)}
                                    </div>
                                </div>
                                <div>
                                    <label className="editor-label editor-label-small">TAESD</label>
                                    <div style={{ display: 'flex', gap: '8px' }}>
                                        <input type="text" value={taesdPath} readOnly={isReadOnly} onChange={(e) => setTaesdPath(e.target.value)} className="editor-input" style={{ fontFamily: 'monospace', flex: 1 }} />
                                        {!isReadOnly && (<><button type="button" onClick={() => taesdFileRef.current?.click()} className="editor-button editor-button-cancel" style={{ padding: '6px 12px' }}>📁</button><input ref={taesdFileRef} type="file" style={{ display: 'none' }} onChange={(e) => handleFileSelect(e, setTaesdPath)} /></>)}
                                    </div>
                                </div>
                                <div>
                                    <label className="editor-label editor-label-small">ControlNet</label>
                                    <div style={{ display: 'flex', gap: '8px' }}>
                                        <input type="text" value={controlNetPath} readOnly={isReadOnly} onChange={(e) => setControlNetPath(e.target.value)} className="editor-input" style={{ fontFamily: 'monospace', flex: 1 }} />
                                        {!isReadOnly && (<><button type="button" onClick={() => controlNetFileRef.current?.click()} className="editor-button editor-button-cancel" style={{ padding: '6px 12px' }}>📁</button><input ref={controlNetFileRef} type="file" style={{ display: 'none' }} onChange={(e) => handleFileSelect(e, setControlNetPath)} /></>)}
                                    </div>
                                </div>
                                <div>
                                    <label className="editor-label editor-label-small">LoRA Dir</label>
                                    <div style={{ display: 'flex', gap: '8px' }}>
                                        <input type="text" value={loraDirPath} readOnly={isReadOnly} onChange={(e) => setLoraDirPath(e.target.value)} className="editor-input" style={{ fontFamily: 'monospace', flex: 1 }} />
                                        {!isReadOnly && (<><button type="button" onClick={() => loraDirFileRef.current?.click()} className="editor-button editor-button-cancel" style={{ padding: '6px 12px' }}>📁</button><input ref={loraDirFileRef} type="file" style={{ display: 'none' }} onChange={(e) => handleFileSelect(e, setLoraDirPath)} /></>)}
                                    </div>
                                </div>
                                <div>
                                    <label className="editor-label editor-label-small">Upscale Model</label>
                                    <div style={{ display: 'flex', gap: '8px' }}>
                                        <input type="text" value={upscaleModelPath} readOnly={isReadOnly} onChange={(e) => setUpscaleModelPath(e.target.value)} className="editor-input" style={{ fontFamily: 'monospace', flex: 1 }} />
                                        {!isReadOnly && (<><button type="button" onClick={() => upscaleFileRef.current?.click()} className="editor-button editor-button-cancel" style={{ padding: '6px 12px' }}>📁</button><input ref={upscaleFileRef} type="file" style={{ display: 'none' }} onChange={(e) => handleFileSelect(e, setUpscaleModelPath)} /></>)}
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}
                    {activeTab === 'defaults' && (
                        <div className="editor-section">
                            <span className="editor-section-title">Generation Defaults</span>
                            <div className="editor-row">
                                <div>
                                    <label className="editor-label editor-label-small">Sampler</label>
                                    <SelectDropdown
                                        value={samplingMethod}
                                        onChange={(val) => setSamplingMethod(val as DiffusionSampler)}
                                        options={DIFFUSION_SAMPLERS}
                                        disabled={isReadOnly}
                                    />
                                </div>
                                <div>
                                    <label className="editor-label editor-label-small">Scheduler</label>
                                    <SelectDropdown
                                        value={noiseSchedule}
                                        onChange={(val) => setNoiseSchedule(val as DiffusionScheduler)}
                                        options={DIFFUSION_SCHEDULERS}
                                        disabled={isReadOnly}
                                    />
                                </div>
                            </div>
                            <div className="editor-row">
                                <div><label className="editor-label editor-label-small">Steps</label><input type="number" min="1" max="150" value={steps} readOnly={isReadOnly} onChange={(e) => setSteps(Number(e.target.value) || 20)} className="editor-input" /></div>
                                <div><label className="editor-label editor-label-small">CFG Scale</label><input type="number" step="0.1" min="0" max="30" value={cfgScale} readOnly={isReadOnly} onChange={(e) => setCfgScale(Number(e.target.value) || 7.0)} className="editor-input" /></div>
                            </div>
                            <div className="editor-row">
                                <div><label className="editor-label editor-label-small">Width</label><input type="number" step="64" min="64" max="4096" value={width} readOnly={isReadOnly} onChange={(e) => setWidth(Number(e.target.value) || 512)} className="editor-input" /></div>
                                <div><label className="editor-label editor-label-small">Height</label><input type="number" step="64" min="64" max="4096" value={height} readOnly={isReadOnly} onChange={(e) => setHeight(Number(e.target.value) || 512)} className="editor-input" /></div>
                            </div>
                            <div className="editor-row">
                                <div><label className="editor-label editor-label-small">CLIP Skip</label><input type="number" min="1" max="12" value={clipSkip} readOnly={isReadOnly} onChange={(e) => setClipSkip(Number(e.target.value) || 1)} className="editor-input" /></div>
                                <div>
                                    <label className="editor-label editor-label-small">RNG</label>
                                    <SelectDropdown
                                        value={rng}
                                        onChange={(val) => setRng(val as 'cuda' | 'cpu')}
                                        options={RNG_OPTIONS}
                                        disabled={isReadOnly}
                                    />
                                </div>
                            </div>
                        </div>
                    )}
                    {activeTab === 'cost' && (
                        <div className="editor-section">
                            <span className="editor-section-title">Cost</span>
                            <div className="editor-row">
                                <div><label className="editor-label editor-label-small">Input Cost (Per 1M tokens)</label><input type="number" step="0.01" min="0" value={inputCostPerOneMillionTokens} readOnly={isReadOnly} onChange={(e) => setInputCostPerOneMillionTokens(Number(e.target.value) || 0)} className="editor-input" /></div>
                                <div><label className="editor-label editor-label-small">Output Cost (Per 1M tokens)</label><input type="number" step="0.01" min="0" value={outputCostPerOneMillionTokens} readOnly={isReadOnly} onChange={(e) => setOutputCostPerOneMillionTokens(Number(e.target.value) || 0)} className="editor-input" /></div>
                            </div>
                            <div className="editor-row" style={{ marginTop: '8px' }}>
                                <div><label className="editor-label editor-label-small">Cost Per Image</label><input type="number" step="0.01" min="0" value={costPerImage} readOnly={isReadOnly} onChange={(e) => setCostPerImage(Number(e.target.value) || 0)} className="editor-input" /></div>
                                <div><label className="editor-label editor-label-small">Cost Per Megapixel</label><input type="number" step="0.01" min="0" value={costPerMegapixel} readOnly={isReadOnly} onChange={(e) => setCostPerMegapixel(Number(e.target.value) || 0)} className="editor-input" /></div>
                            </div>
                            <div className="editor-row-full" style={{ marginTop: '8px' }}>
                                <div><label className="editor-label editor-label-small">Cost Per Operation</label><input type="number" step="0.01" min="0" value={costPerOperation} readOnly={isReadOnly} onChange={(e) => setCostPerOperation(Number(e.target.value) || 0)} className="editor-input" /></div>
                            </div>
                        </div>
                    )}
                    </fieldset>
                </div>
            </div>
        </div>
    );
}
