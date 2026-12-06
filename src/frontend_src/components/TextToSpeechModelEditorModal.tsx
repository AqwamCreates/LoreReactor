// src/frontend_src/components/TextToSpeechModelEditorModal.tsx

import { useState, useEffect, useRef } from 'react';
import type { backend, cloudBackend, TextToSpeechModel } from '../types';
import { v4 as uuidv4 } from 'uuid';
import { backends, cloudBackends } from '../dictionaries/textToSpeechModelInformation';
import '../main.css';

export interface TextToSpeechModelEditorModalProps {
    isReadOnly?: boolean;
    onClose: () => void;
    onSave: (model: TextToSpeechModel) => void;
    existingModel?: TextToSpeechModel | null;
}

interface TtsInferenceSettings {
    gpu_layers: number;
    threads: number;
    batch_size: number;
    ubatch_size: number;
    extra_flags: string;
    no_kv_offload: boolean;
    no_mmap: boolean;
    mlock: boolean;
    numa: boolean;
}

const DEFAULT_INFERENCE_SETTINGS: TtsInferenceSettings = {
    gpu_layers: -1,
    threads: 0,
    batch_size: 1024,
    ubatch_size: 1024,
    extra_flags: '',
    no_kv_offload: false,
    no_mmap: false,
    mlock: false,
    numa: false,
};

type TabId = 'general' | 'parameters' | 'cost';

export function TextToSpeechModelEditorModal({
    isReadOnly = false,
    onClose,
    onSave,
    existingModel,
}: TextToSpeechModelEditorModalProps) {
    const [activeTab, setActiveTab] = useState<TabId>('general');

    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [selectedBackend, setSelectedBackend] = useState<backend>('Llama.cpp');
    const [modelPath, setModelPath] = useState('');
    const [mmprojPath, setMmprojPath] = useState('');
    const [apiKey, setApiKey] = useState('');
    const [language, setLanguage] = useState('');
    const [settings, setSettings] = useState<TtsInferenceSettings>({ ...DEFAULT_INFERENCE_SETTINGS });

    // Costs (Ordered per TextToSpeechModel in types.ts)
    const [inputCostPerOneMillionTokens, setInputCostPerOneMillionTokens] = useState<number>(0);
    const [outputCostPerOneMillionTokens, setOutputCostPerOneMillionTokens] = useState<number>(0);
    const [costPerSecond, setCostPerSecond] = useState<number>(0);

    const [errors, setErrors] = useState<{ name?: string; model?: string; apiKey?: string }>({});

    const modelFileRef = useRef<HTMLInputElement>(null);
    const mmprojFileRef = useRef<HTMLInputElement>(null);

    const isCloudBackend = cloudBackends.includes(selectedBackend as cloudBackend);
    const isLlamaCpp = selectedBackend === 'Llama.cpp';

    useEffect(() => {
        if (existingModel) {
            setName(existingModel.name || '');
            setDescription(existingModel.description || '');
            setSelectedBackend(existingModel.backend || 'Llama.cpp');
            setModelPath(existingModel.model || '');
            setMmprojPath(existingModel.mmproj || '');
            setApiKey(existingModel.apiKey || '');
            setLanguage(existingModel.language || '');
            setInputCostPerOneMillionTokens(existingModel.inputCostPerOneMillionTokens || 0);
            setOutputCostPerOneMillionTokens(existingModel.outputCostPerOneMillionTokens || 0);
            setCostPerSecond(existingModel.costPerSecond || 0);

            if (existingModel.parameters) {
                const params = existingModel.parameters;
                setSettings({
                    gpu_layers: (params.gpu_layers as number) ?? DEFAULT_INFERENCE_SETTINGS.gpu_layers,
                    threads: (params.threads as number) ?? DEFAULT_INFERENCE_SETTINGS.threads,
                    batch_size: (params.batch_size as number) ?? DEFAULT_INFERENCE_SETTINGS.batch_size,
                    ubatch_size: (params.ubatch_size as number) ?? DEFAULT_INFERENCE_SETTINGS.ubatch_size,
                    extra_flags: (params.extra_flags as string) ?? DEFAULT_INFERENCE_SETTINGS.extra_flags,
                    no_kv_offload: (params.no_kv_offload as boolean) ?? DEFAULT_INFERENCE_SETTINGS.no_kv_offload,
                    no_mmap: (params.no_mmap as boolean) ?? DEFAULT_INFERENCE_SETTINGS.no_mmap,
                    mlock: (params.mlock as boolean) ?? DEFAULT_INFERENCE_SETTINGS.mlock,
                    numa: (params.numa as boolean) ?? DEFAULT_INFERENCE_SETTINGS.numa,
                });
            } else {
                setSettings({ ...DEFAULT_INFERENCE_SETTINGS });
            }
        } else {
            setName('');
            setDescription('');
            setSelectedBackend('Llama.cpp');
            setModelPath('');
            setMmprojPath('');
            setApiKey('');
            setLanguage('');
            setInputCostPerOneMillionTokens(0);
            setOutputCostPerOneMillionTokens(0);
            setCostPerSecond(0);
            setSettings({ ...DEFAULT_INFERENCE_SETTINGS });
        }
        setErrors({});
    }, [existingModel]);

    const handleSettingChange = <K extends keyof TtsInferenceSettings>(key: K, value: TtsInferenceSettings[K]) => {
        setSettings(prev => ({ ...prev, [key]: value }));
    };

    const validate = (): boolean => {
        const newErrors: { name?: string; model?: string; apiKey?: string } = {};
        if (!name.trim()) newErrors.name = 'Model name is required';

        if (selectedBackend === 'Other') {
            if (!modelPath.trim()) newErrors.model = 'Custom endpoint URL is required';
        } else if (isCloudBackend) {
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

        const params: Record<string, unknown> = {};
        if (isLlamaCpp) {
            if (settings.gpu_layers !== DEFAULT_INFERENCE_SETTINGS.gpu_layers) params.gpu_layers = settings.gpu_layers;
            if (settings.threads !== DEFAULT_INFERENCE_SETTINGS.threads) params.threads = settings.threads;
            if (settings.batch_size !== DEFAULT_INFERENCE_SETTINGS.batch_size) params.batch_size = settings.batch_size;
            if (settings.ubatch_size !== DEFAULT_INFERENCE_SETTINGS.ubatch_size) params.ubatch_size = settings.ubatch_size;
            if (settings.extra_flags.trim()) params.extra_flags = settings.extra_flags.trim();
            if (settings.no_kv_offload) params.no_kv_offload = true;
            if (settings.no_mmap) params.no_mmap = true;
            if (settings.mlock) params.mlock = true;
            if (settings.numa) params.numa = true;
        }

        const now = Date.now();
        return {
            id: isNewClone ? uuidv4() : (existingModel?.id || uuidv4()),
            name: isNewClone ? `${name} (Clone)` : name,
            description: description || undefined,
            backend: selectedBackend,
            model: modelPath.trim() || undefined,
            mmproj: isLlamaCpp && mmprojPath.trim() ? mmprojPath.trim() : undefined,
            apiKey: apiKey || undefined,
            language: language.trim() || undefined,
            parameters: Object.keys(params).length > 0 ? params : undefined,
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

    const modelPathPlaceholder = selectedBackend === 'Other'
        ? 'https://your-tts-endpoint.example.com/v1/audio/speech'
        : isCloudBackend
            ? 'e.g., tts-1, inworld-tts-2'
            : selectedBackend === 'Transformers'
                ? 'e.g., onnx-community/Kokoro-82M-v1.0-ONNX'
                : '/path/to/text-to-speech-model.gguf';

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>{existingModel ? `${isReadOnly ? 'View' : 'Edit'} Text-To-Speech Model` : 'Create New Text-To-Speech Model'}</h2>
                    <div className="editor-modal-actions" style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        <button type="button" className="editor-button editor-button-cancel" onClick={onClose}>{isReadOnly ? 'Close' : 'Cancel'}</button>
                        {!isReadOnly && existingModel && (
                            <button type="button" className="editor-button editor-button-cancel" onClick={handleClone}>
                                Clone
                            </button>
                        )}
                        {!isReadOnly && <button type="button" className="editor-button editor-button-save" onClick={handleSubmit}>Save</button>}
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
                    <fieldset disabled={isReadOnly} style={{ margin: 0, border: 'none', background: 'transparent', padding: 0, minWidth: 0 }}>
                    {/* ─── GENERAL TAB ─── */}
                    {activeTab === 'general' && (
                        <>
                            <div style={{ marginBottom: '16px' }}>
                                <label className="editor-label">Model Name <span style={{ color: '#ff4444' }}>*</span></label>
                                <input
                                    type="text"
                                    value={name}
                                    readOnly={isReadOnly}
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
                                    readOnly={isReadOnly}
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
                                <label className="editor-label">
                                    {selectedBackend === 'Other' ? 'Endpoint URL' : 'Model Path'}{' '}
                                    {(!isCloudBackend || selectedBackend === 'Other') && <span style={{ color: '#ff4444' }}>*</span>}
                                </label>
                                <div style={{ display: 'flex', gap: '8px' }}>
                                    <input
                                        type="text"
                                        value={modelPath}
                                        readOnly={isReadOnly}
                                        onChange={(e) => { setModelPath(e.target.value); if (errors.model) setErrors({ ...errors, model: undefined }); }}
                                        className={`editor-input ${errors.model ? 'error' : ''}`}
                                        style={{ fontFamily: 'monospace', flex: 1 }}
                                        placeholder={modelPathPlaceholder}
                                    />
                                    {!isReadOnly && !isCloudBackend && (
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

                            {isLlamaCpp && (
                                <div style={{ marginBottom: '16px' }}>
                                    <label className="editor-label">MMProj / Speech Tokenizer Path</label>
                                    <div style={{ display: 'flex', gap: '8px' }}>
                                        <input
                                            type="text"
                                            value={mmprojPath}
                                            readOnly={isReadOnly}
                                            onChange={(e) => setMmprojPath(e.target.value)}
                                            className="editor-input"
                                            style={{ fontFamily: 'monospace', flex: 1 }}
                                            placeholder="/path/to/mmproj-vocoder.gguf"
                                        />
                                        {!isReadOnly && (
                                            <>
                                                <button
                                                    type="button"
                                                    onClick={() => mmprojFileRef.current?.click()}
                                                    className="editor-button editor-button-cancel"
                                                    style={{ padding: '6px 12px' }}
                                                >
                                                    📁
                                                </button>
                                                <input
                                                    ref={mmprojFileRef}
                                                    type="file"
                                                    style={{ display: 'none' }}
                                                    onChange={(e) => handleFileSelect(e, setMmprojPath)}
                                                />
                                            </>
                                        )}
                                    </div>
                                    {mmprojPath && (
                                        <div style={{ fontSize: '0.7rem', color: 'var(--accent)', marginTop: '4px' }}>
                                            ✓ Multimodal speech projector enabled
                                        </div>
                                    )}
                                </div>
                            )}

                            <div style={{ marginBottom: '16px' }}>
                                <label className="editor-label">
                                    API Key {isCloudBackend && selectedBackend !== 'Other' && <span style={{ color: '#ff4444' }}>*</span>}
                                </label>
                                <input
                                    type="password"
                                    value={apiKey}
                                    readOnly={isReadOnly}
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
                        <>
                            <div className="editor-section">
                                <span className="editor-section-title">Synthesis Parameters</span>

                                <div style={{ marginBottom: '16px' }}>
                                    <label className="editor-label editor-label-small">Language (ISO-639-1)</label>
                                    <input
                                        type="text"
                                        value={language}
                                        readOnly={isReadOnly}
                                        onChange={(e) => setLanguage(e.target.value)}
                                        className="editor-input"
                                        placeholder="e.g., en, ja, zh, ms (leave empty for auto/character default)"
                                    />
                                    <div style={{ fontSize: '0.6rem', opacity: 0.5, marginTop: '2px' }}>
                                        Optional ISO-639-1 language code hint for speech synthesis. Leave empty to use character voice settings or auto-detect.
                                    </div>
                                </div>
                            </div>

                            {isLlamaCpp && (
                                <div className="editor-section">
                                    <span className="editor-section-title">Llama.cpp Server Options</span>
                                    <div className="editor-row">
                                        <div>
                                            <label className="editor-label editor-label-small">GPU Layers</label>
                                            <input
                                                type="number"
                                                value={settings.gpu_layers}
                                                onChange={(e) => handleSettingChange('gpu_layers', Number(e.target.value) || -1)}
                                                className="editor-input"
                                                min="-1"
                                                step="1"
                                                placeholder="-1 (auto)"
                                            />
                                        </div>
                                        <div>
                                            <label className="editor-label editor-label-small">Thread Count</label>
                                            <input
                                                type="number"
                                                value={settings.threads}
                                                onChange={(e) => handleSettingChange('threads', Number(e.target.value) || 0)}
                                                className="editor-input"
                                                min="0"
                                                step="1"
                                                placeholder="0 (auto)"
                                            />
                                        </div>
                                    </div>
                                    <div className="editor-row">
                                        <div>
                                            <label className="editor-label editor-label-small">Batch Size</label>
                                            <input
                                                type="number"
                                                value={settings.batch_size}
                                                onChange={(e) => handleSettingChange('batch_size', Number(e.target.value) || 1024)}
                                                className="editor-input"
                                                min="1"
                                                step="1"
                                                placeholder="1024"
                                            />
                                        </div>
                                        <div>
                                            <label className="editor-label editor-label-small">Micro Batch Size</label>
                                            <input
                                                type="number"
                                                value={settings.ubatch_size}
                                                onChange={(e) => handleSettingChange('ubatch_size', Number(e.target.value) || 1024)}
                                                className="editor-input"
                                                min="1"
                                                step="1"
                                                placeholder="1024"
                                            />
                                        </div>
                                    </div>
                                    <div className="editor-row-full" style={{ marginBottom: '8px' }}>
                                        <div>
                                            <label className="editor-label editor-label-small">Extra Flags</label>
                                            <input
                                                type="text"
                                                value={settings.extra_flags}
                                                readOnly={isReadOnly}
                                                onChange={(e) => handleSettingChange('extra_flags', e.target.value)}
                                                className="editor-input"
                                                style={{ fontFamily: 'monospace' }}
                                                placeholder="-fa on"
                                            />
                                        </div>
                                    </div>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '8px' }}>
                                        <label className="editor-checkbox-label">
                                            <input type="checkbox" checked={settings.no_kv_offload} onChange={(e) => handleSettingChange('no_kv_offload', e.target.checked)} className="editor-checkbox-input" />
                                            <span>No Key-Value Offload</span>
                                        </label>
                                        <label className="editor-checkbox-label">
                                            <input type="checkbox" checked={settings.no_mmap} onChange={(e) => handleSettingChange('no_mmap', e.target.checked)} className="editor-checkbox-input" />
                                            <span>No Memory Map</span>
                                        </label>
                                        <label className="editor-checkbox-label">
                                            <input type="checkbox" checked={settings.mlock} onChange={(e) => handleSettingChange('mlock', e.target.checked)} className="editor-checkbox-input" />
                                            <span>Memory Lock</span>
                                        </label>
                                        <label className="editor-checkbox-label">
                                            <input type="checkbox" checked={settings.numa} onChange={(e) => handleSettingChange('numa', e.target.checked)} className="editor-checkbox-input" />
                                            <span>Non-Uniform Memory Access</span>
                                        </label>
                                    </div>
                                </div>
                            )}
                        </>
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
                    </fieldset>
                </div>
            </div>
        </div>
    );
}
export default TextToSpeechModelEditorModal;