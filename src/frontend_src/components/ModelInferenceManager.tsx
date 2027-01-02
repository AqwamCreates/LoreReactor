// src/frontend_src/components/ModelInferenceManagerModal.tsx

import { useState, useEffect, useCallback } from 'react';
import { localURL } from '../../configurations';
import { entityIcons } from '../dictionaries/icons';
import '../main.css';
import { asError } from '../../shared/errorLogic';

interface BackendStatus {
    name: string;
    installed: boolean;
    binaryPath: string;
    description: string;
}

interface InstallNotification {
    backend: string;
    status: 'idle' | 'downloading' | 'extracting' | 'installing' | 'ready' | 'error';
    percent: number;
    message: string;
    timestamp: number;
}

type TabType = 'language' | 'textToSpeech' | 'speechToText' | 'image' | 'decision';

const TABS: { id: TabType; label: string; icon: string }[] = [
    { id: 'language', label: 'Language Models', icon: entityIcons.languageModel },
    { id: 'textToSpeech', label: 'Text-To-Speech Models', icon: entityIcons.textToSpeechModel },
    { id: 'speechToText', label: 'Speech-To-Text Models', icon: entityIcons.speechToTextModel },
    { id: 'image', label: 'Image Models', icon: entityIcons.imageGenerationModel },
    { id: 'decision', label: 'Decision Models', icon: entityIcons.decisionModel },
];

const BACKEND_DESCRIPTIONS: Record<string, string> = {
    // Language, Decision & Shared Models
    'Llama.cpp': 'GGUF model runner supporting CPU, NVIDIA CUDA, Vulkan, and Apple Metal (Language, Decision & TTS via /tts).',
    'mistral.rs': 'High-performance Rust-based engine with fast quantized inference.',
    'Ollama': 'Standalone runner with automatic hardware acceleration.',
    'ExLlamaV3': 'Modern EXL3 format runner served via an MIT FastAPI wrapper for NVIDIA GPUs.',
    'ExLlamaV3 HF': 'ExLlamaV3 with HuggingFace weight fallback via an MIT FastAPI wrapper.',
    'ExLlamaV2': 'High-speed EXL2 quant format inference served via an MIT FastAPI wrapper.',
    'vLLM': 'High-throughput PagedAttention server for production LLM and audio inference.',
    'SGLang': 'RadixAttention structured generation engine for NVIDIA GPUs.',
    'LocalAI': 'OpenAI-compatible drop-in alternative for multi-backend text, speech-to-text, and text-to-speech execution.',
    'Transformers': 'Native HuggingFace Transformers Serve CLI (Apache-2.0).',

    // Speech-To-Text & Text-To-Speech Models
    'whisper.cpp': 'Pure C/C++ Whisper inference server (whisper-server) exposing OpenAI-compatible /v1/audio/transcriptions.',
    'onnx-audio': 'Local Speech-to-Text (Whisper/Parakeet/Zipformer via onnx-asr) and English Text-to-Speech (Kokoro). MIT/Apache-2.0, no eSpeak.',

    // Image Models
    'stable-diffusion.cpp': 'Pure C/C++ inference engine for Stable Diffusion, FLUX, Wan, and other image/video models.',

    // Dedicated Decision Models
    'Ollaya': 'Dedicated Rust runtime for open System 1 decision models (Laya, pplx-decider, Kev, Clef) via /v1/systemone and /v1/decisions.',
    'Flide': 'Ultra-fast C++/Python inference engine for Jev-style decision models and single-pass scoring.',
    'Laya': 'Native non-autoregressive System 1 classifier server (laya-serve) for choice scoring and routing.',
};

const ENDPOINTS: Record<TabType, { list: string; install: string; cancel: string; delete: string }> = {
    language: {
        list: '/language_models',
        install: '/language_models/install',
        cancel: '/language_models/cancel',
        delete: '/language_models/delete',
    },
    textToSpeech: {
        list: '/text_to_speech_models',
        install: '/text_to_speech_models/install',
        cancel: '/text_to_speech_models/cancel',
        delete: '/text_to_speech_models/delete',
    },
    speechToText: {
        list: '/speech_to_text_models',
        install: '/speech_to_text_models/install',
        cancel: '/speech_to_text_models/cancel',
        delete: '/speech_to_text_models/delete',
    },
    image: {
        list: '/image_generation_models',
        install: '/image_generation_models/install',
        cancel: '/image_generation_models/cancel',
        delete: '/image_generation_models/delete',
    },
    decision: {
        list: '/decision_models',
        install: '/decision_models/install',
        cancel: '/decision_models/cancel',
        delete: '/decision_models/delete',
    },
};

interface ModelInferenceManagerModalProps {
    onClose: () => void;
    addToast: (message: string, type: 'success' | 'error' | 'info') => void;
}

export function ModelInferenceManagerModal({
    onClose,
    addToast,
}: ModelInferenceManagerModalProps) {
    const [activeTab, setActiveTab] = useState<TabType>('language');

    const [backendsByTab, setBackendsByTab] = useState<Record<TabType, BackendStatus[]>>({
        language: [],
        textToSpeech: [],
        speechToText: [],
        image: [],
        decision: [],
    });

    const [loadingByTab, setLoadingByTab] = useState<Record<TabType, boolean>>({
        language: true,
        textToSpeech: true,
        speechToText: true,
        image: true,
        decision: true,
    });

    const [activeInstalls, setActiveInstalls] = useState<Record<string, InstallNotification>>({});
    const [deletingBackend, setDeletingBackend] = useState<string | null>(null);
    const [cancellingBackend, setCancellingBackend] = useState<string | null>(null);

    const mapBackends = (rawList: Omit<BackendStatus, 'description'>[]): BackendStatus[] =>
        (rawList || []).map((b) => ({
            ...b,
            description: BACKEND_DESCRIPTIONS[b.name] || 'Local inference engine.',
        }));

    const refreshBackendStatuses = useCallback(async (tab: TabType) => {
        try {
            const res = await fetch(`${localURL}${ENDPOINTS[tab].list}`);
            if (res.ok) {
                const data = await res.json();
                const list = mapBackends(data.backends || []);
                setBackendsByTab((prev) => ({ ...prev, [tab]: list }));
            }
        } catch (error) {
            // Keep current list on network error
            console.debug('[ModelInferenceManager] Could not refresh the backend list:', error);
        }
    }, []);

    const refreshAllBackendStatuses = useCallback(async () => {
        await Promise.all(TABS.map((t) => refreshBackendStatuses(t.id)));
    }, [refreshBackendStatuses]);

    useEffect(() => {
        const controller = new AbortController();
        let isActive = true;

        const fetchInitialStatuses = async () => {
            try {
                const results = await Promise.all(
                    TABS.map(async (tab) => {
                        const res = await fetch(`${localURL}${ENDPOINTS[tab.id].list}`, {
                            signal: controller.signal,
                        }).catch((error) => { console.debug(`[ModelInferenceManager] Could not list ${tab.id} backends:`, error); return null; });
                        if (!res?.ok) return { tab: tab.id, list: null };
                        const data = await res.json();
                        return { tab: tab.id, list: mapBackends(data.backends || []) };
                    })
                );

                if (isActive) {
                    setBackendsByTab((prev) => {
                        const next = { ...prev };
                        for (const item of results) {
                            if (item.list) next[item.tab] = item.list;
                        }
                        return next;
                    });
                }
            } catch (e) {
                if (asError(e).name !== 'AbortError') {
                    console.error('Failed to fetch initial backend statuses:', e);
                }
            } finally {
                if (isActive) {
                    setLoadingByTab({
                        language: false,
                        textToSpeech: false,
                        speechToText: false,
                        image: false,
                        decision: false,
                    });
                }
            }
        };

        fetchInitialStatuses();

        return () => {
            isActive = false;
            controller.abort();
        };
    }, []);

    useEffect(() => {
        let es: EventSource | null = null;
        try {
            es = new EventSource(`${localURL}/language_models/notify`);
            es.onmessage = (event) => {
                try {
                    const data: InstallNotification = JSON.parse(event.data);
                    setActiveInstalls((prev) => {
                        if (data.status === 'idle') {
                            const next = { ...prev };
                            delete next[data.backend];
                            return next;
                        }
                        return {
                            ...prev,
                            [data.backend]: data,
                        };
                    });

                    if (data.status === 'ready') {
                        addToast(`✅ ${data.backend} is ready!`, 'success');
                        refreshAllBackendStatuses();
                    } else if (data.status === 'error') {
                        addToast(`❌ ${data.backend}: ${data.message}`, 'error');
                        refreshAllBackendStatuses();
                    }
                } catch (error) {
                    // Ignore parse error
                    console.warn('[ModelInferenceManager] Could not handle an install notification:', error);
                }
            };
        } catch (error) {
            // Ignore connection error
            console.warn('[ModelInferenceManager] Could not open the install notification stream:', error);
        }

        return () => {
            es?.close();
        };
    }, [addToast, refreshAllBackendStatuses]);

    const handleTriggerInstall = async (backendName: string) => {
        const tab = activeTab;
        try {
            setActiveInstalls((prev) => ({
                ...prev,
                [backendName]: {
                    backend: backendName,
                    status: 'downloading',
                    percent: 0,
                    message: 'Requesting install...',
                    timestamp: Date.now(),
                },
            }));

            const res = await fetch(`${localURL}${ENDPOINTS[tab].install}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ backend: backendName }),
            });

            if (!res.ok) {
                const err = await res.json().catch((error) => { console.warn(`[ModelInferenceManager] Could not read the install error for ${backendName}:`, error); return {}; });
                addToast(err.error || `Failed to trigger install for ${backendName}`, 'error');
                refreshBackendStatuses(tab);
            }
        } catch (e) {
            addToast(`Error: ${asError(e).message}`, 'error');
            refreshBackendStatuses(tab);
        }
    };

    const handleCancelInstall = async (backendName: string) => {
        const tab = activeTab;
        try {
            setCancellingBackend(backendName);
            const res = await fetch(`${localURL}${ENDPOINTS[tab].cancel}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ backend: backendName }),
            });

            if (res.ok) {
                addToast(`Installation of ${backendName} cancelled.`, 'info');
                setActiveInstalls((prev) => {
                    const next = { ...prev };
                    delete next[backendName];
                    return next;
                });
                await refreshAllBackendStatuses();
            } else {
                const err = await res.json().catch((error) => { console.warn(`[ModelInferenceManager] Could not read the cancel error for ${backendName}:`, error); return {}; });
                addToast(err.error || `Failed to cancel installation for ${backendName}`, 'error');
            }
        } catch (e) {
            addToast(`Error cancelling ${backendName}: ${asError(e).message}`, 'error');
        } finally {
            setCancellingBackend(null);
        }
    };

    const handleDeleteBackend = async (backendName: string) => {
        if (!confirm(`Are you sure you want to delete and uninstall ${backendName}? This will remove its files and free disk space.`)) {
            return;
        }
        const tab = activeTab;

        try {
            setDeletingBackend(backendName);
            const res = await fetch(`${localURL}${ENDPOINTS[tab].delete}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ backend: backendName }),
            });

            if (res.ok) {
                addToast(`Uninstalled ${backendName}.`, 'info');
                setActiveInstalls((prev) => {
                    const next = { ...prev };
                    delete next[backendName];
                    return next;
                });
                await refreshAllBackendStatuses();
            } else {
                const err = await res.json().catch((error) => { console.warn(`[ModelInferenceManager] Could not read the delete error for ${backendName}:`, error); return {}; });
                addToast(err.error || `Failed to delete ${backendName}`, 'error');
            }
        } catch (e) {
            addToast(`Error deleting ${backendName}: ${asError(e).message}`, 'error');
        } finally {
            setDeletingBackend(null);
        }
    };

    const currentBackends = backendsByTab[activeTab];
    const isLoading = loadingByTab[activeTab];

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div
                className="modal-content modal-content-manager"
                style={{ maxWidth: '720px', maxHeight: '85vh' }}
                onClick={(e) => e.stopPropagation()}
            >
                <div className="modal-header">
                    <h2>Model Inference Manager</h2>
                    <div className="modal-header-actions">
                        <button type="button" className="close-button close-button-spaced" onClick={onClose}>
                            ×
                        </button>
                    </div>
                </div>

                {/* Standardized Entity Tab Bar */}
                <div
                    className="entity-tab-bar"
                    style={{
                        padding: '0 20px',
                        marginBottom: 0,
                        borderBottom: '1px solid var(--border)',
                        background: 'var(--social-bg)',
                        flexShrink: 0,
                    }}
                >
                    {TABS.map((tab) => (
                        <button
                            key={tab.id}
                            type="button"
                            onClick={() => setActiveTab(tab.id)}
                            className={`entity-tab-button ${activeTab === tab.id ? 'entity-tab-button-active' : ''}`}
                            style={{
                                flex: '1 1 calc(20% - 4px)',
                                minWidth: 'max-content',
                                gap: '5px',
                                fontSize: '0.73rem',
                                padding: '8px 10px',
                                whiteSpace: 'nowrap',
                            }}
                        >
                            <span style={{ flexShrink: 0 }}>{tab.icon}</span>
                            <span style={{ flexShrink: 0 }}>{tab.label}</span>
                        </button>
                    ))}
                </div>

                <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '10px', padding: '16px 20px', overflowY: 'auto' }}>
                    <div
                        style={{
                            fontSize: '0.72rem',
                            color: 'var(--text-h)',
                            opacity: 0.65,
                            lineHeight: 1.5,
                            marginBottom: '4px',
                        }}
                    >
                        Monitor, download, cancel, and delete local inference engines on demand. Installed engines run models automatically.
                    </div>

                    {isLoading ? (
                        <div style={{ textAlign: 'center', padding: '30px', color: 'var(--text-h)', opacity: 0.6 }}>
                            Loading engine statuses...
                        </div>
                    ) : currentBackends.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '30px', color: 'var(--text-h)', opacity: 0.6 }}>
                            No backends available in this category.
                        </div>
                    ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                            {currentBackends.map((backend) => {
                                const install = activeInstalls[backend.name];
                                const isBusy =
                                    install &&
                                    install.status !== 'ready' &&
                                    install.status !== 'error' &&
                                    install.status !== 'idle';
                                const isDeleting = deletingBackend === backend.name;
                                const isCancelling = cancellingBackend === backend.name;

                                return (
                                    <div
                                        key={backend.name}
                                        style={{
                                            display: 'flex',
                                            flexDirection: 'column',
                                            padding: '12px 14px',
                                            borderRadius: '8px',
                                            border: `1px solid ${
                                                isBusy
                                                    ? 'var(--accent-border)'
                                                    : backend.installed
                                                    ? 'var(--border)'
                                                    : 'rgba(255, 255, 255, 0.05)'
                                            }`,
                                            background: 'var(--social-bg)',
                                            gap: '8px',
                                            transition: 'border-color 0.2s ease',
                                        }}
                                    >
                                        <div
                                            style={{
                                                display: 'flex',
                                                justifyContent: 'space-between',
                                                alignItems: 'center',
                                                gap: '12px',
                                            }}
                                        >
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0, flex: 1 }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                    <span style={{ fontWeight: 'bold', fontSize: '0.9rem', color: 'var(--text-h)' }}>
                                                        {backend.name}
                                                    </span>
                                                </div>
                                                <span style={{ fontSize: '0.7rem', color: 'var(--text-h)', opacity: 0.6, lineHeight: 1.3 }}>
                                                    {backend.description}
                                                </span>
                                            </div>

                                            <div style={{ flexShrink: 0, display: 'flex', gap: '6px', alignItems: 'center' }}>
                                                {backend.installed ? (
                                                    <>
                                                        <button
                                                            type="button"
                                                            className="editor-button editor-button-cancel"
                                                            onClick={() => handleTriggerInstall(backend.name)}
                                                            disabled={Boolean(isBusy) || isDeleting}
                                                            style={{
                                                                padding: '4px 10px',
                                                                fontSize: '0.7rem',
                                                                minHeight: '30px',
                                                                opacity: 0.7,
                                                            }}
                                                            title="Reinstall or update binary"
                                                        >
                                                            Reinstall
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="editor-button editor-button-cancel"
                                                            onClick={() => handleDeleteBackend(backend.name)}
                                                            disabled={Boolean(isBusy) || isDeleting}
                                                            style={{
                                                                padding: '4px 10px',
                                                                fontSize: '0.7rem',
                                                                minHeight: '30px',
                                                                color: '#ef4444',
                                                                borderColor: 'rgba(239, 68, 68, 0.3)',
                                                            }}
                                                            title="Uninstall engine and delete files"
                                                        >
                                                            {isDeleting ? 'Deleting...' : 'Delete'}
                                                        </button>
                                                    </>
                                                ) : isBusy ? (
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                        <span style={{ fontSize: '0.75rem', fontWeight: 'bold', color: 'var(--accent)' }}>
                                                            {install.percent}%
                                                        </span>
                                                        <button
                                                            type="button"
                                                            className="editor-button editor-button-cancel"
                                                            onClick={() => handleCancelInstall(backend.name)}
                                                            disabled={isCancelling}
                                                            style={{
                                                                padding: '4px 8px',
                                                                fontSize: '0.7rem',
                                                                minHeight: '28px',
                                                                color: '#ef4444',
                                                                borderColor: 'rgba(239, 68, 68, 0.3)',
                                                            }}
                                                            title="Cancel download/installation"
                                                        >
                                                            {isCancelling ? 'Cancelling...' : 'Cancel'}
                                                        </button>
                                                    </div>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        className="editor-button editor-button-save"
                                                        onClick={() => handleTriggerInstall(backend.name)}
                                                        style={{
                                                            padding: '4px 14px',
                                                            fontSize: '0.75rem',
                                                            minHeight: '30px',
                                                        }}
                                                    >
                                                        Install
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        {/* Progress Track */}
                                        {isBusy && (
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '2px' }}>
                                                <div
                                                    style={{
                                                        height: '5px',
                                                        width: '100%',
                                                        background: 'rgba(255, 255, 255, 0.1)',
                                                        borderRadius: '3px',
                                                        overflow: 'hidden',
                                                    }}
                                                >
                                                    <div
                                                        style={{
                                                            height: '100%',
                                                            width: `${install.percent}%`,
                                                            background: 'var(--accent)',
                                                            transition: 'width 0.2s ease',
                                                        }}
                                                    />
                                                </div>
                                                <div
                                                    style={{
                                                        fontSize: '0.65rem',
                                                        color: 'var(--text-h)',
                                                        opacity: 0.8,
                                                        whiteSpace: 'nowrap',
                                                        overflow: 'hidden',
                                                        textOverflow: 'ellipsis',
                                                    }}
                                                >
                                                    {install.message}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}