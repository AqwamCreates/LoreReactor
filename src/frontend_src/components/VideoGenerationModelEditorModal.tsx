// src/frontend_src/components/VideoGenerationModelEditorModal.tsx
import { useState, useEffect, useRef } from 'react';
import type { backend, cloudBackend, VideoGenerationModel } from '../types';
import { v4 as uuidv4 } from 'uuid';
import { backends, cloudBackends } from '../dictionaries/languageModelInformation';
import '../main.css';

interface VideoGenerationModelEditorModalProps {
    onClose: () => void;
    onSave: (model: VideoGenerationModel) => void;
    existingModel?: VideoGenerationModel | null;
}

type TabId = 'general' | 'target';

const VIDEO_BACKENDS: backend[] = [
    'OpenAI',
    'Google',
    'Minimax',
    'Kimi',
    'Qwen',
    'OpenRouter',
    'Other',
];

export function VideoGenerationModelEditorModal({
    onClose,
    onSave,
    existingModel,
}: VideoGenerationModelEditorModalProps) {
    const [activeTab, setActiveTab] = useState<TabId>('general');

    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [selectedBackend, setSelectedBackend] = useState<backend>('OpenAI');
    const [modelPath, setModelPath] = useState('');
    const [apiKey, setApiKey] = useState('');
    const [showApiKey, setShowApiKey] = useState(false);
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
        } else {
            setName('');
            setDescription('');
            setSelectedBackend('OpenAI');
            setModelPath('');
            setApiKey('');
        }
        setErrors({});
    }, [existingModel]);

    const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>, setter: (val: string) => void) => {
        const file = e.target.files?.[0];
        if (file) {
            setter((file as File & { path?: string }).path ?? file.name);
        }
    };

    const validate = (): boolean => {
        const newErrors: { name?: string; model?: string; apiKey?: string } = {};
        if (!name.trim()) newErrors.name = 'Model name is required';
        if (isCloudBackend) {
            if (!apiKey.trim()) newErrors.apiKey = 'API key is required';
        } else {
            if (!modelPath.trim()) newErrors.model = 'Model path or identifier is required';
        }
        setErrors(newErrors);
        return Object.keys(newErrors).length === 0;
    };

    const buildModelFromForm = (isNewClone: boolean): VideoGenerationModel | null => {
        if (!validate()) {
            alert('Please fill in all required fields before saving.');
            return null;
        }

        const now = Date.now();
        return {
            id: isNewClone ? uuidv4() : (existingModel?.id || uuidv4()),
            name: isNewClone ? `${name} (Clone)` : name.trim(),
            description: description.trim() || undefined,
            backend: selectedBackend,
            model: modelPath.trim() || undefined,
            apiKey: apiKey.trim() || undefined,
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

    const tabs: { id: TabId; label: string; icon: string }[] = [
        { id: 'general', label: 'General', icon: '🎬' },
        { id: 'target', label: 'Target & Auth', icon: '⚙️' },
    ];

    const availableBackends = Array.from(new Set([...VIDEO_BACKENDS, ...backends]));

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>{existingModel ? 'Edit Video Generation Model' : 'Create New Video Generation Model'}</h2>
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
                                    placeholder="e.g., Kling v1, Runway Gen-3, Sora, Veo 2"
                                />
                                {errors.name && <div className="editor-error-message">{errors.name}</div>}
                            </div>

                            <div style={{ marginBottom: '16px' }}>
                                <label className="editor-label">Description</label>
                                <textarea
                                    value={description}
                                    onChange={(e) => setDescription(e.target.value)}
                                    className="editor-textarea"
                                    placeholder="Describe the model's visual motion capabilities, duration constraints, or specific styles."
                                    rows={2}
                                />
                            </div>

                            <div style={{ marginBottom: '16px' }}>
                                <label className="editor-label">Backend <span style={{ color: '#ff4444' }}>*</span></label>
                                <select
                                    value={selectedBackend ?? ''}
                                    onChange={(e) => setSelectedBackend(e.target.value as backend)}
                                    className="editor-select"
                                >
                                    {availableBackends.map(opt => (
                                        <option key={opt} value={opt}>{opt}</option>
                                    ))}
                                </select>
                            </div>
                        </>
                    )}

                    {/* ─── TARGET & AUTH TAB ─── */}
                    {activeTab === 'target' && (
                        <div className="editor-section">
                            <span className="editor-section-title">Model Identifier & Credentials</span>
                            <div style={{ fontSize: '0.65rem', opacity: 0.6, marginBottom: '12px' }}>
                                Configure endpoint credentials and target identifier required to dispatch video synthesis tasks.
                            </div>

                            <div style={{ marginBottom: '16px' }}>
                                <label className="editor-label">Model Name / Identifier {!isCloudBackend && <span style={{ color: '#ff4444' }}>*</span>}</label>
                                <div style={{ display: 'flex', gap: '8px' }}>
                                    <input
                                        type="text"
                                        value={modelPath}
                                        onChange={(e) => { setModelPath(e.target.value); if (errors.model) setErrors({ ...errors, model: undefined }); }}
                                        className={`editor-input ${errors.model ? 'error' : ''}`}
                                        style={{ fontFamily: 'monospace', flex: 1 }}
                                        placeholder={isCloudBackend ? 'e.g., kling-v1, gen3a_turbo, veo-2' : '/path/to/video_generator'}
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
                                <div style={{ fontSize: '0.6rem', opacity: 0.5, marginTop: '2px' }}>
                                    The exact model string or checkpoint path expected by the backend service.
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
                                        placeholder="Bearer token or API secret key..."
                                        autoComplete="off"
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
                                <div style={{ fontSize: '0.6rem', opacity: 0.5, marginTop: '2px' }}>
                                    Required if using remote cloud video generation providers.
                                </div>
                                {errors.apiKey && <div className="editor-error-message">{errors.apiKey}</div>}
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

export default VideoGenerationModelEditorModal;