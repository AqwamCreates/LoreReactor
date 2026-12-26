// src/frontend_src/components/TokenSamplerEditorModal.tsx

import type React from 'react';
import { useState, useMemo, useRef } from 'react';
import type { TokenSampler, StopPattern } from '../types';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { SliderInput } from './SliderInput';
import { AddDropdown } from './AddDropdown';
import type { DropdownOption } from './SelectDropdown';
import { EntitySelectList } from './EntitySelectList';
import { v4 as uuidv4 } from 'uuid';
import '../main.css';

interface TokenSamplerParameters {
    temperature: number;
    top_k: number;
    top_p: number;
    repeat_penalty: number;
    frequency_penalty: number;
    presence_penalty: number;
    min_p: number;
    typical_p: number;
    tfs_z: number;
    top_a: number;
    mirostat: number;
    mirostat_tau: number;
    mirostat_eta: number;
    rep_penalty_range: number;
    rep_penalty_slope: number;
    encoder_repetition_penalty: number;
    no_repeat_ngram_size: number;
    penalty_alpha: number;
    smoothing_factor: number;
    smoothing_curve: number;
    dry_allowed_length: number;
    dry_penalty_last_n: number;
    dry_base: number;
    dry_multiplier: number;
    dry_sequence_breaker: string;
    ignore_eos: boolean;
    dynamic_temperature: boolean;
    dynatemp_low: number;
    dynatemp_high: number;
    dynatemp_exponent: number;
    [key: string]: number | string | boolean | unknown;
}

const DEFAULT_PARAMETERS: TokenSamplerParameters = {
    temperature: 0.8,
    top_k: 40,
    top_p: 0.9,
    repeat_penalty: 1.15,
    frequency_penalty: 0,
    presence_penalty: 0,
    min_p: 0,
    typical_p: 1,
    tfs_z: 1,
    top_a: 0,
    mirostat: 0,
    mirostat_tau: 5,
    mirostat_eta: 0.1,
    rep_penalty_range: 1024,
    rep_penalty_slope: 0,
    encoder_repetition_penalty: 1,
    no_repeat_ngram_size: 0,
    penalty_alpha: 0,
    smoothing_factor: 0,
    smoothing_curve: 1,
    dry_allowed_length: 2,
    dry_penalty_last_n: -1,
    dry_base: 1.75,
    dry_multiplier: 0,
    dry_sequence_breaker: "\n",
    ignore_eos: false,
    dynamic_temperature: false,
    dynatemp_low: 0.8,
    dynatemp_high: 1.2,
    dynatemp_exponent: 1.0,
};

const PARAMETER_CONFIGS: Record<string, {
    min: number; max: number; step: number;
    description: string; label: string; category: string;
    defaultEnabled: boolean; decimals?: number;
    isString?: boolean; isBoolean?: boolean;
}> = {
    temperature: { min: 0, max: 2, step: 0.01, description: 'Controls randomness', label: 'Temperature', category: 'Core', defaultEnabled: true, decimals: 2 },
    top_k: { min: 0, max: 200, step: 1, description: 'Limits token selection to top K', label: 'Top K', category: 'Core', defaultEnabled: true, decimals: 0 },
    top_p: { min: 0, max: 1, step: 0.01, description: 'Nucleus sampling', label: 'Top P', category: 'Core', defaultEnabled: true, decimals: 2 },
    repeat_penalty: { min: 1, max: 2, step: 0.01, description: 'Penalizes repetition', label: 'Repeat Penalty', category: 'Core', defaultEnabled: true, decimals: 2 },
    frequency_penalty: { min: 0, max: 2, step: 0.01, description: 'Penalizes frequent tokens', label: 'Frequency Penalty', category: 'Core', defaultEnabled: false, decimals: 2 },
    presence_penalty: { min: 0, max: 2, step: 0.01, description: 'Penalizes tokens that have appeared before', label: 'Presence Penalty', category: 'Core', defaultEnabled: false, decimals: 2 },
    min_p: { min: 0, max: 1, step: 0.01, description: 'Minimum probability threshold', label: 'Min P', category: 'Advanced', defaultEnabled: false, decimals: 2 },
    typical_p: { min: 0, max: 1, step: 0.01, description: 'Typical sampling', label: 'Typical P', category: 'Advanced', defaultEnabled: false, decimals: 2 },
    tfs_z: { min: 0, max: 2, step: 0.01, description: 'Tail-free sampling', label: 'TFS Z', category: 'Advanced', defaultEnabled: false, decimals: 2 },
    top_a: { min: 0, max: 1, step: 0.01, description: 'Top-A sampling', label: 'Top A', category: 'Advanced', defaultEnabled: false, decimals: 2 },
    mirostat: { min: 0, max: 2, step: 1, description: 'Mirostat mode', label: 'Mirostat Mode', category: 'Advanced', defaultEnabled: false, decimals: 0 },
    mirostat_tau: { min: 0, max: 10, step: 0.01, description: 'Mirostat target entropy', label: 'Mirostat Tau', category: 'Advanced', defaultEnabled: false, decimals: 2 },
    mirostat_eta: { min: 0, max: 1, step: 0.01, description: 'Mirostat learning rate', label: 'Mirostat Eta', category: 'Advanced', defaultEnabled: false, decimals: 2 },
    rep_penalty_range: { min: 0, max: 4096, step: 1, description: 'Tokens to consider for repetition penalty', label: 'Rep Penalty Range', category: 'Repetition', defaultEnabled: false, decimals: 0 },
    rep_penalty_slope: { min: 0, max: 2, step: 0.01, description: 'Slope for repetition penalty curve', label: 'Rep Penalty Slope', category: 'Repetition', defaultEnabled: false, decimals: 2 },
    encoder_repetition_penalty: { min: 1, max: 2, step: 0.01, description: 'Penalty for tokens from the prompt', label: 'Encoder Rep Penalty', category: 'Repetition', defaultEnabled: false, decimals: 2 },
    no_repeat_ngram_size: { min: 0, max: 20, step: 1, description: 'Size of n-grams to prevent repetition', label: 'No Repeat N-Gram Size', category: 'Repetition', defaultEnabled: false, decimals: 0 },
    penalty_alpha: { min: 0, max: 2, step: 0.01, description: 'Penalty alpha for contrastive search', label: 'Penalty Alpha', category: 'Repetition', defaultEnabled: false, decimals: 2 },
    smoothing_factor: { min: 0, max: 1, step: 0.01, description: 'Smoothing factor', label: 'Smoothing Factor', category: 'Smoothing', defaultEnabled: false, decimals: 2 },
    smoothing_curve: { min: 0.1, max: 5, step: 0.01, description: 'Curve shape for smoothing', label: 'Smoothing Curve', category: 'Smoothing', defaultEnabled: false, decimals: 2 },
    dry_allowed_length: { min: 0, max: 20, step: 1, description: 'Maximum allowed repetition length', label: 'DRY Allowed Length', category: 'DRY', defaultEnabled: false, decimals: 0 },
    dry_penalty_last_n: { min: -1, max: 4096, step: 1, description: 'Tokens to consider for DRY penalty', label: 'DRY Penalty Last N', category: 'DRY', defaultEnabled: false, decimals: 0 },
    dry_base: { min: 1, max: 3, step: 0.01, description: 'Base for DRY exponential penalty', label: 'DRY Base', category: 'DRY', defaultEnabled: false, decimals: 2 },
    dry_multiplier: { min: 0, max: 2, step: 0.01, description: 'Multiplier for DRY penalty', label: 'DRY Multiplier', category: 'DRY', defaultEnabled: false, decimals: 2 },
    dry_sequence_breaker: { min: 0, max: 0, step: 0, description: 'Characters that break DRY sequence', label: 'DRY Sequence Breaker', category: 'DRY', defaultEnabled: false, isString: true },
    ignore_eos: { min: 0, max: 1, step: 1, description: 'Ignore End-Of-Sequence token', label: 'Ignore EOS', category: 'Other', defaultEnabled: false, isBoolean: true },
    dynamic_temperature: { min: 0, max: 1, step: 1, description: 'Enable dynamic temperature scaling based on context entropy', label: 'Dynamic Temperature', category: 'Core', defaultEnabled: false, isBoolean: true },
    dynatemp_low: { min: 0, max: 2, step: 0.01, description: 'Lower bound for dynamic temperature range', label: 'Dynatemp Low', category: 'Core', defaultEnabled: false, decimals: 2 },
    dynatemp_high: { min: 0, max: 3, step: 0.01, description: 'Upper bound for dynamic temperature range', label: 'Dynatemp High', category: 'Core', defaultEnabled: false, decimals: 2 },
    dynatemp_exponent: { min: 0.1, max: 5, step: 0.01, description: 'Exponent controlling how aggressively temperature scales', label: 'Dynatemp Exponent', category: 'Core', defaultEnabled: false, decimals: 2 },
};

const getParamValue = (params: Record<string, unknown> | undefined, key: string, defaultValue: number | string | boolean): number | string | boolean => {
    if (!params) return defaultValue;
    const val = params[key];
    if (typeof val === 'number') return val;
    if (typeof val === 'string') {
        if (typeof defaultValue === 'number') return Number.parseFloat(val) || defaultValue;
        return val;
    }
    if (typeof val === 'boolean') return val;
    return defaultValue;
};

function computeInitialActiveParamKeys(existingTokenSampler: TokenSampler | null | undefined): string[] {
    if (!existingTokenSampler) {
        return Object.keys(PARAMETER_CONFIGS).filter(k => PARAMETER_CONFIGS[k].defaultEnabled);
    }
    const storedOrder = existingTokenSampler.parameters?._parameterOrder as string[] | undefined;
    if (Array.isArray(storedOrder) && storedOrder.length > 0) {
        const validKeys = Object.keys(PARAMETER_CONFIGS);
        const safeOrder = storedOrder.filter((k): k is string => typeof k === 'string' && validKeys.includes(k));
        const missingEnabled = validKeys.filter(k => {
            const wasEnabled = existingTokenSampler.parameters?.[`_enabled_${k}`];
            return wasEnabled && !safeOrder.includes(k);
        });
        return [...safeOrder, ...missingEnabled];
    }
    const enabledKeys: string[] = [];
    for (const key of Object.keys(PARAMETER_CONFIGS)) {
        const wasEnabled = existingTokenSampler.parameters?.[`_enabled_${key}`];
        if (wasEnabled) enabledKeys.push(key);
    }
    if (enabledKeys.length === 0) {
        return Object.keys(PARAMETER_CONFIGS).filter(k => PARAMETER_CONFIGS[k].defaultEnabled);
    }
    return enabledKeys;
}

function computeInitialParameters(existingTokenSampler: TokenSampler | null | undefined): TokenSamplerParameters {
    const loadedParams = {} as TokenSamplerParameters;
    for (const key of Object.keys(DEFAULT_PARAMETERS)) {
        const defaultValue = DEFAULT_PARAMETERS[key];
        if (
            typeof defaultValue === 'number' ||
            typeof defaultValue === 'string' ||
            typeof defaultValue === 'boolean'
        ) {
            loadedParams[key] = getParamValue(existingTokenSampler?.parameters, key, defaultValue);
        }
    }
    return loadedParams;
}

export function TokenSamplerEditorModal() {
    const { entityModals, allStopPatterns } = useEntitiesStore();
    const {
        isReadOnly,
        onClose,
        onSave,
        selectedItem: existingTokenSampler,
    } = entityModals.getModalProperties<TokenSampler>('tokenSampler');

    const [name, setName] = useState(existingTokenSampler?.name || '');
    const [description, setDescription] = useState(existingTokenSampler?.description || '');
    const [parameters, setParameters] = useState<TokenSamplerParameters>(() => computeInitialParameters(existingTokenSampler));
    const [activeParamKeys, setActiveParamKeys] = useState<string[]>(() => computeInitialActiveParamKeys(existingTokenSampler));
    const [selectedStopPatternIds, setSelectedStopPatternIds] = useState<string[]>(existingTokenSampler?.stopPatterns.map(sp => sp.id) ?? []);
    const [stopPatternSearch, setStopPatternSearch] = useState('');
    const [maxTokens, setMaxTokens] = useState<number>(existingTokenSampler?.maximumNumberOfTokens || 2048);
    const [errors, setErrors] = useState<{ name?: string }>({});

    const paramListRef = useRef<HTMLDivElement | null>(null);
    const activePointerIdRef = useRef<number | null>(null);
    const previewKeysRef = useRef<string[] | null>(null);

    const [draggedKey, setDraggedKey] = useState<string | null>(null);
    const [previewParamKeys, setPreviewParamKeys] = useState<string[] | null>(null);

    const displayedParamKeys = useMemo(
        () => (previewParamKeys ?? activeParamKeys).filter(k => Boolean(PARAMETER_CONFIGS[k])),
        [previewParamKeys, activeParamKeys]
    );

    const handleParameterChange = (key: string, value: number | string | boolean) => {
        setParameters(prev => ({ ...prev, [key]: value }));
    };

    const handleAddParam = (key: string) => {
        if (!activeParamKeys.includes(key)) {
            setActiveParamKeys(prev => [...prev, key]);
        }
    };

    const handleRemoveParam = (key: string) => {
        setActiveParamKeys(prev => prev.filter(k => k !== key));
    };

    const handleToggleStopPattern = (id: string) => {
        if (isReadOnly) return;
        setSelectedStopPatternIds(prev =>
            prev.includes(id) ? prev.filter(sid => sid !== id) : [...prev, id]
        );
    };

    const validate = (): boolean => {
        const newErrors: { name?: string } = {};
        if (!name) {
            newErrors.name = 'Name is required';
        }
        setErrors(newErrors);
        return Object.keys(newErrors).length === 0;
    };

    const buildTokenSamplerFromForm = (isNewClone: boolean): TokenSampler | null => {
        if (!validate()) return null;
        const stopPatterns = selectedStopPatternIds
            .map(id => allStopPatterns.find(sp => sp.id === id))
            .filter((sp): sp is StopPattern => sp !== undefined);
        const paramsWithEnabled: Record<string, unknown> = { ...parameters };
        paramsWithEnabled._parameterOrder = [...activeParamKeys];
        for (const key of Object.keys(PARAMETER_CONFIGS)) {
            paramsWithEnabled[`_enabled_${key}`] = activeParamKeys.includes(key);
        }
        const now = Date.now();
        return {
            id: isNewClone ? uuidv4() : (existingTokenSampler?.id || uuidv4()),
            name: isNewClone ? `${name} (Clone)` : name,
            description: description || undefined,
            parameters: paramsWithEnabled,
            stopPatterns,
            maximumNumberOfTokens: maxTokens,
            firstCreatedTimestamp: isNewClone ? now : (existingTokenSampler?.firstCreatedTimestamp || now),
            lastUpdatedTimestamp: now,
        };
    };

    const handleSubmit = () => {
        const tokenSampler = buildTokenSamplerFromForm(false);
        if (!tokenSampler) return;
        onSave(tokenSampler);
        onClose();
    };

    const handleClone = () => {
        const clonedTokenSampler = buildTokenSamplerFromForm(true);
        if (!clonedTokenSampler) return;
        onSave(clonedTokenSampler);
        onClose();
    };

    const resetDragState = (pointerId?: number) => {
        if (
            pointerId !== undefined &&
            paramListRef.current?.hasPointerCapture(pointerId)
        ) {
            paramListRef.current.releasePointerCapture(pointerId);
        }
        activePointerIdRef.current = null;
        previewKeysRef.current = null;
        setDraggedKey(null);
        setPreviewParamKeys(null);
    };

    const handleDragHandlePointerDown = (e: React.PointerEvent<HTMLDivElement>, key: string) => {
        if (isReadOnly || e.button !== 0) return;

        e.preventDefault();
        paramListRef.current?.setPointerCapture(e.pointerId);
        activePointerIdRef.current = e.pointerId;

        const initialOrder = activeParamKeys.filter(k => Boolean(PARAMETER_CONFIGS[k]));
        previewKeysRef.current = initialOrder;
        setDraggedKey(key);
        setPreviewParamKeys(initialOrder);
    };

    const handleParamListPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
        if (
            isReadOnly ||
            activePointerIdRef.current !== e.pointerId ||
            !draggedKey ||
            !previewKeysRef.current ||
            !paramListRef.current
        ) {
            return;
        }

        const currentOrder = previewKeysRef.current;
        const currentIndex = currentOrder.indexOf(draggedKey);
        if (currentIndex === -1) return;

        const rowElements = paramListRef.current.children;
        let targetIndex = currentIndex;

        // Check downward displacement across row midpoints
        for (let i = currentIndex + 1; i < rowElements.length; i++) {
            const rect = rowElements[i].getBoundingClientRect();
            if (e.clientY > rect.top + rect.height / 2) {
                targetIndex = i;
            } else {
                break;
            }
        }

        // Check upward displacement if we didn't move down
        if (targetIndex === currentIndex) {
            for (let i = currentIndex - 1; i >= 0; i--) {
                const rect = rowElements[i].getBoundingClientRect();
                if (e.clientY < rect.top + rect.height / 2) {
                    targetIndex = i;
                } else {
                    break;
                }
            }
        }

        if (targetIndex !== currentIndex) {
            const nextOrder = [...currentOrder];
            const [moved] = nextOrder.splice(currentIndex, 1);
            nextOrder.splice(targetIndex, 0, moved);
            previewKeysRef.current = nextOrder;
            setPreviewParamKeys(nextOrder);
        }
    };

    const handleParamListPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
        if (activePointerIdRef.current !== e.pointerId) return;

        const finalOrder = previewKeysRef.current;
        resetDragState(e.pointerId);

        if (
            finalOrder &&
            (finalOrder.length !== activeParamKeys.length ||
                finalOrder.some((k, idx) => k !== activeParamKeys[idx]))
        ) {
            setActiveParamKeys(finalOrder);
        }
    };

    const handleParamListPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
        if (activePointerIdRef.current !== e.pointerId) return;
        resetDragState(e.pointerId);
    };

    const availableParamOptions = useMemo<DropdownOption<string>[]>(
        () => Object.keys(PARAMETER_CONFIGS)
            .filter(k => !activeParamKeys.includes(k))
            .map(key => ({
                value: key,
                label: `${PARAMETER_CONFIGS[key].label} (${PARAMETER_CONFIGS[key].category})`,
            })),
        [activeParamKeys]
    );

    const stopPatternItems = useMemo(
        () => allStopPatterns.map(sp => ({
            ...sp,
            description: sp.description ? `${sp.description}- Pattern: ${sp.pattern}` : `Pattern: ${sp.pattern}`,
        })),
        [allStopPatterns]
    );

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>{existingTokenSampler ? `${isReadOnly ? 'View' : 'Edit'} Token Sampler` : 'Create New Token Sampler'}</h2>
                    <div className="editor-modal-actions">
                        <button type="button" className="editor-button editor-button-cancel" onClick={onClose}>{isReadOnly ? 'Close' : 'Cancel'}</button>
                        {!isReadOnly && existingTokenSampler && (
                            <button type="button" className="editor-button editor-button-cancel" onClick={handleClone}>
                                Clone
                            </button>
                        )}
                        {!isReadOnly && <button type="button" className="editor-button editor-button-save" onClick={handleSubmit}>Save</button>}
                    </div>
                </div>
                <div className="modal-body editor-modal-body">
                    <fieldset disabled={isReadOnly} style={{ margin: 0, border: 'none', background: 'transparent', padding: 0, minWidth: 0 }}>
                        <div style={{ marginBottom: '16px' }}>
                            <label className="editor-label">Name <span style={{ color: '#ff4444' }}>*</span></label>
                            <input
                                type="text"
                                value={name}
                                readOnly={isReadOnly}
                                onChange={(e) => { setName(e.target.value); if (errors.name) setErrors({ ...errors, name: undefined }); }}
                                className={`editor-input ${errors.name ? 'error' : ''}`}
                                placeholder="e.g., Creative Writing"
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
                                placeholder="Describe how this tokenSampler works"
                                rows={2}
                            />
                        </div>
                        <div style={{ marginBottom: '16px' }}>
                            <label className="editor-label">Maximum Number Of Tokens</label>
                            <input
                                type="number"
                                value={maxTokens}
                                readOnly={isReadOnly}
                                onChange={(e) => setMaxTokens(Number(e.target.value) || 0)}
                                className="editor-input"
                                placeholder="2048"
                                min="1"
                                step="1"
                            />
                        </div>
                        <div className="editor-section">
                            <div className="tokenSampler-section-header editor-section-title">
                                <span>Active Parameters ({displayedParamKeys.length})</span>
                                {!isReadOnly && <span className="tokenSampler-drag-hint">↕ Drag To Reorder</span>}
                            </div>
                            <div
                                ref={paramListRef}
                                className="tokenSampler-param-list"
                                onPointerMove={handleParamListPointerMove}
                                onPointerUp={handleParamListPointerUp}
                                onPointerCancel={handleParamListPointerCancel}
                                onLostPointerCapture={() => {
                                    if (activePointerIdRef.current !== null) {
                                        resetDragState();
                                    }
                                }}
                            >
                                {displayedParamKeys.length === 0 && (
                                    <div className="tokenSampler-stop-empty">No active parameters.{!isReadOnly && ' Add some below.'}</div>
                                )}
                                {displayedParamKeys.map((key) => {
                                    const config = PARAMETER_CONFIGS[key];
                                    const isDragging = draggedKey === key;
                                    return (
                                        <div
                                            key={key}
                                            className={`tokenSampler-param-row ${isDragging ? 'tokenSampler-param-dragging' : ''}`}
                                            style={{
                                                opacity: isDragging ? 0.85 : 1,
                                                borderColor: isDragging ? 'var(--accent)' : undefined,
                                                boxShadow: isDragging ? '0 4px 12px rgba(0, 0, 0, 0.25)' : undefined,
                                                position: 'relative',
                                                zIndex: isDragging ? 2 : 1,
                                            }}
                                        >
                                            <div
                                                className="tokenSampler-drag-handle"
                                                title={isReadOnly ? undefined : 'Drag to reorder'}
                                                onPointerDown={(e) => handleDragHandlePointerDown(e, key)}
                                                style={{
                                                    cursor: isReadOnly ? 'default' : isDragging ? 'grabbing' : 'grab',
                                                    touchAction: isReadOnly ? 'auto' : 'none',
                                                    userSelect: 'none',
                                                }}
                                            >
                                                ⋮⋮
                                            </div>
                                            <div className="tokenSampler-param-content">
                                                {!config.isBoolean && !config.isString ? (
                                                    <>
                                                        <div className="slider-slider-header-with-remove">
                                                            <SliderInput
                                                                label={config.label}
                                                                value={parameters[key] as number}
                                                                minimumValue={config.min}
                                                                maximumValue={config.max}
                                                                stepValue={config.step}
                                                                decimals={config.decimals || 2}
                                                                onChange={(value) => handleParameterChange(key, value)}
                                                            />
                                                            {!isReadOnly && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleRemoveParam(key)}
                                                                    className="tokenSampler-stop-remove-button slider-remove-inline"
                                                                    title={`Remove ${config.label}`}
                                                                >
                                                                    ×
                                                                </button>
                                                            )}
                                                        </div>
                                                        {config.description && (
                                                            <div className="tokenSampler-param-description">{config.description}</div>
                                                        )}
                                                    </>
                                                ) : (
                                                    <>
                                                        <div className="tokenSampler-param-label-row" style={{ justifyContent: 'space-between' }}>
                                                            <span className="tokenSampler-param-name tokenSampler-param-name-enabled">
                                                                {config.label}
                                                            </span>
                                                            {!isReadOnly && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleRemoveParam(key)}
                                                                    className="tokenSampler-stop-remove-button"
                                                                    title={`Remove ${config.label}`}
                                                                >
                                                                    ×
                                                                </button>
                                                            )}
                                                        </div>
                                                        <div className="tokenSampler-param-input-row">
                                                            {config.isBoolean ? (
                                                                <button
                                                                    type="button"
                                                                    disabled={isReadOnly}
                                                                    className={`editor-button ${parameters[key] ? 'editor-button-save' : 'editor-button-cancel'}`}
                                                                    onClick={() => handleParameterChange(key, !parameters[key])}
                                                                    style={{ padding: '2px 12px', fontSize: '0.7rem' }}
                                                                >
                                                                    {parameters[key] ? 'ON' : 'OFF'}
                                                                </button>
                                                            ) : (
                                                                <input
                                                                    type="text"
                                                                    value={parameters[key] as string}
                                                                    readOnly={isReadOnly}
                                                                    onChange={(e) => handleParameterChange(key, e.target.value)}
                                                                    className="editor-input tokenSampler-string-input"
                                                                />
                                                            )}
                                                        </div>
                                                        {config.description && (
                                                            <div className="tokenSampler-param-description">{config.description}</div>
                                                        )}
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                            {!isReadOnly && availableParamOptions.length > 0 && (
                                <div style={{ marginTop: '8px' }}>
                                    <AddDropdown
                                        placeholder="+ Add a parameter"
                                        options={availableParamOptions}
                                        onAdd={handleAddParam}
                                        disabled={isReadOnly}
                                    />
                                </div>
                            )}
                        </div>
                        <div className="editor-section">
                            <EntitySelectList
                                label="Assigned Stop Patterns"
                                description="Stop sequences applied when generating with this token sampler."
                                items={stopPatternItems}
                                selectedIds={selectedStopPatternIds}
                                onToggle={handleToggleStopPattern}
                                searchQuery={stopPatternSearch}
                                onSearchChange={setStopPatternSearch}
                                disabled={isReadOnly}
                            />
                        </div>
                    </fieldset>
                </div>
            </div>
        </div>
    );
}