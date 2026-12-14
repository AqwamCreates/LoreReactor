// src/frontend_src/components/SummarizerEditorModal.tsx

import { useState, type CSSProperties } from 'react';
import type { Summarizer, SummarizationStrategyType } from '../types';
import { useEntitiesStore } from '../hooks/useEntitiesStore';
import { v4 as uuidv4 } from 'uuid';
import { SelectDropdown, type DropdownOption } from './SelectDropdown';
import '../main.css';

const STRATEGY_DESCRIPTIONS: Record<SummarizationStrategyType, string> = {
    'Sliding Window Replace': 'Replace old messages with per-message summaries beyond the window size.',
    'Periodic Compression': 'Compress every M messages into a summary paragraph at regular intervals.',
    'Recursive Summary': 'Build hierarchical summaries: chunks → meta-summaries → global summary.',
    'Observation Masking': 'Hide older messages by relevance score. Keep only what matters to the current context.',
    'Entropy Pruning': 'Compress redundant, low-information scenes while preserving sharp, information-dense moments in raw context.',
};

const STRATEGY_TYPE_OPTIONS: ReadonlyArray<DropdownOption<SummarizationStrategyType>> = [
    { value: 'Sliding Window Replace', label: 'Sliding Window Replace' },
    { value: 'Periodic Compression', label: 'Periodic Compression' },
    { value: 'Recursive Summary', label: 'Recursive Summary' },
    { value: 'Observation Masking', label: 'Observation Masking' },
    { value: 'Entropy Pruning', label: 'Entropy Pruning' },
];

const INPUT_RIGHT_STYLE: CSSProperties = { textAlign: 'right' as const };
const FIELD_HINT_STYLE: CSSProperties = { fontSize: '0.65rem', opacity: 0.6, marginTop: '4px' };

export function SummarizerEditorModal() {
    const { entityModals } = useEntitiesStore();
    const {
        isReadOnly,
        onClose,
        onSave,
        selectedItem: existingSummarizer,
    } = entityModals.getModalProperties<Summarizer>('summarizer');

    const [name, setName] = useState(existingSummarizer?.name || '');
    const [description, setDescription] = useState(existingSummarizer?.description || '');
    const [strategyType, setStrategyType] = useState<SummarizationStrategyType>(
        existingSummarizer?.strategyType || 'Sliding Window Replace'
    );

    // Strategy-specific parameters
    const [slidingWindowSize, setSlidingWindowSize] = useState<number>(existingSummarizer?.slidingWindowSize ?? 10);
    const [periodicCompressionInterval, setPeriodicCompressionInterval] = useState<number>(existingSummarizer?.periodicCompressionInterval ?? 20);
    const [periodicCompressionChunkSize, setPeriodicCompressionChunkSize] = useState<number>(existingSummarizer?.periodicCompressionChunkSize ?? 10);
    const [recursiveSummaryChunkSize, setRecursiveSummaryChunkSize] = useState<number>(existingSummarizer?.recursiveSummaryChunkSize ?? 10);
    const [recursiveSummaryMaximumDepth, setRecursiveSummaryMaximumDepth] = useState<number>(existingSummarizer?.recursiveSummaryMaximumDepth ?? 3);
    const [maskingRelevanceThreshold, setMaskingRelevanceThreshold] = useState<number>(existingSummarizer?.maskingRelevanceThreshold ?? 0.3);
    const [maskingKeywordWeight, setMaskingKeywordWeight] = useState<number>(existingSummarizer?.maskingKeywordWeight ?? 0.7);
    const [entropyPruningChunkSize, setEntropyPruningChunkSize] = useState<number>(existingSummarizer?.entropyPruningChunkSize ?? 3);
    const [entropyPruningThreshold, setEntropyPruningThreshold] = useState<number>(existingSummarizer?.entropyPruningThreshold ?? 0.35);
    const [entropyPruningTokenBudget, setEntropyPruningTokenBudget] = useState<number>(existingSummarizer?.entropyPruningTokenBudget ?? 2000);

    // Shared parameters
    const [summaryTokenBudget, setSummaryTokenBudget] = useState<number>(existingSummarizer?.summaryTokenBudget ?? 256);
    const [triggerTokenThreshold, setTriggerTokenThreshold] = useState<number>(existingSummarizer?.triggerTokenThreshold ?? 0);

    const [errors, setErrors] = useState<{ name?: string }>({});

    const validate = (): boolean => {
        const newErrors: { name?: string } = {};
        if (!name.trim()) {
            newErrors.name = 'Name is required.';
        }
        setErrors(newErrors);
        return Object.keys(newErrors).length === 0;
    };

    const buildSummarizerFromForm = (isNewClone: boolean): Summarizer | null => {
        if (!validate()) return null;
        const now = Date.now();

        const base: Summarizer = {
            id: isNewClone ? uuidv4() : (existingSummarizer?.id || uuidv4()),
            name: isNewClone ? `${name} (Clone)` : name,
            description: description || undefined,
            strategyType,
            summaryTokenBudget,
            triggerTokenThreshold,
            firstCreatedTimestamp: isNewClone ? now : (existingSummarizer?.firstCreatedTimestamp || now),
            lastUpdatedTimestamp: now,
        };

        if (strategyType === 'Sliding Window Replace') {
            base.slidingWindowSize = slidingWindowSize;
        } else if (strategyType === 'Periodic Compression') {
            base.periodicCompressionInterval = periodicCompressionInterval;
            base.periodicCompressionChunkSize = periodicCompressionChunkSize;
        } else if (strategyType === 'Recursive Summary') {
            base.recursiveSummaryChunkSize = recursiveSummaryChunkSize;
            base.recursiveSummaryMaximumDepth = recursiveSummaryMaximumDepth;
        } else if (strategyType === 'Observation Masking') {
            base.maskingRelevanceThreshold = maskingRelevanceThreshold;
            base.maskingKeywordWeight = maskingKeywordWeight;
        } else if (strategyType === 'Entropy Pruning') {
            base.entropyPruningChunkSize = entropyPruningChunkSize;
            base.entropyPruningThreshold = entropyPruningThreshold;
            base.entropyPruningTokenBudget = entropyPruningTokenBudget;
        }

        return base;
    };

    const handleSubmit = () => {
        const summarizer = buildSummarizerFromForm(false);
        if (!summarizer) return;
        onSave(summarizer);
        onClose();
    };

    const handleClone = () => {
        const cloned = buildSummarizerFromForm(true);
        if (!cloned) return;
        onSave(cloned);
        onClose();
    };

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>{existingSummarizer ? `${isReadOnly ? 'View' : 'Edit'} Summarizer` : 'Create New Summarizer'}</h2>
                    <div className="editor-modal-actions">
                        <button type="button" className="editor-button editor-button-cancel" onClick={onClose}>
                            {isReadOnly ? 'Close' : 'Cancel'}
                        </button>
                        {!isReadOnly && existingSummarizer && (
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

                <div className="modal-body editor-modal-body">
                    <fieldset disabled={isReadOnly} style={{ margin: 0, border: 'none', background: 'transparent', padding: 0, minWidth: 0 }}>
                        {/* Name */}
                        <div style={{ marginBottom: '16px' }}>
                            <label className="editor-label">Name <span style={{ color: '#ff4444' }}>*</span></label>
                            <input
                                type="text"
                                value={name}
                                readOnly={isReadOnly}
                                onChange={(e) => {
                                    setName(e.target.value);
                                    if (errors.name) setErrors({ ...errors, name: undefined });
                                }}
                                className={`editor-input ${errors.name ? 'error' : ''}`}
                                placeholder="e.g., Fast Sliding Window (10), Deep Entropy Prune"
                            />
                            {errors.name && <div className="editor-error-message">{errors.name}</div>}
                        </div>

                        {/* Description */}
                        <div style={{ marginBottom: '16px' }}>
                            <label className="editor-label">Description</label>
                            <textarea
                                value={description}
                                readOnly={isReadOnly}
                                onChange={(e) => setDescription(e.target.value)}
                                className="editor-textarea"
                                placeholder="Describe when to use this summarizer step"
                                rows={2}
                            />
                        </div>

                        {/* Strategy Type */}
                        <div className="editor-section">
                            <div className="editor-section-title">Summarization Strategy</div>
                            <SelectDropdown
                                value={strategyType}
                                onChange={(val) => setStrategyType(val as SummarizationStrategyType)}
                                options={STRATEGY_TYPE_OPTIONS}
                                disabled={isReadOnly}
                                style={{ marginBottom: '8px', width: '100%' }}
                            />
                            <div style={{ fontSize: '0.65rem', opacity: 0.6 }}>
                                {STRATEGY_DESCRIPTIONS[strategyType]}
                            </div>
                        </div>

                        {/* Strategy Parameters */}
                        <div className="editor-section">
                            <div className="editor-section-title">Strategy Parameters</div>

                            {strategyType === 'Sliding Window Replace' && (
                                <div style={{ marginBottom: '12px' }}>
                                    <label className="editor-label editor-label-small">Window Size</label>
                                    <input
                                        type="number"
                                        min="1"
                                        max="50"
                                        value={slidingWindowSize}
                                        readOnly={isReadOnly}
                                        onChange={(e) => setSlidingWindowSize(Math.max(1, Number(e.target.value) || 10))}
                                        className="editor-input"
                                        style={INPUT_RIGHT_STYLE}
                                    />
                                    <div style={FIELD_HINT_STYLE}>Keep last N messages verbatim</div>
                                </div>
                            )}

                            {strategyType === 'Periodic Compression' && (
                                <div className="editor-row" style={{ marginBottom: '12px' }}>
                                    <div>
                                        <label className="editor-label editor-label-small">Compression Interval</label>
                                        <input
                                            type="number"
                                            min="5"
                                            max="100"
                                            value={periodicCompressionInterval}
                                            readOnly={isReadOnly}
                                            onChange={(e) => setPeriodicCompressionInterval(Math.max(5, Number(e.target.value) || 20))}
                                            className="editor-input"
                                            style={INPUT_RIGHT_STYLE}
                                        />
                                        <div style={FIELD_HINT_STYLE}>Compress every M messages</div>
                                    </div>
                                    <div>
                                        <label className="editor-label editor-label-small">Chunk Size</label>
                                        <input
                                            type="number"
                                            min="5"
                                            max="50"
                                            value={periodicCompressionChunkSize}
                                            readOnly={isReadOnly}
                                            onChange={(e) => setPeriodicCompressionChunkSize(Math.max(5, Number(e.target.value) || 10))}
                                            className="editor-input"
                                            style={INPUT_RIGHT_STYLE}
                                        />
                                        <div style={FIELD_HINT_STYLE}>Messages per compression chunk</div>
                                    </div>
                                </div>
                            )}

                            {strategyType === 'Recursive Summary' && (
                                <div className="editor-row" style={{ marginBottom: '12px' }}>
                                    <div>
                                        <label className="editor-label editor-label-small">Chunk Size</label>
                                        <input
                                            type="number"
                                            min="5"
                                            max="50"
                                            value={recursiveSummaryChunkSize}
                                            readOnly={isReadOnly}
                                            onChange={(e) => setRecursiveSummaryChunkSize(Math.max(5, Number(e.target.value) || 10))}
                                            className="editor-input"
                                            style={INPUT_RIGHT_STYLE}
                                        />
                                        <div style={FIELD_HINT_STYLE}>Messages per chunk at layer 0</div>
                                    </div>
                                    <div>
                                        <label className="editor-label editor-label-small">Max Depth</label>
                                        <input
                                            type="number"
                                            min="1"
                                            max="5"
                                            value={recursiveSummaryMaximumDepth}
                                            readOnly={isReadOnly}
                                            onChange={(e) => setRecursiveSummaryMaximumDepth(Math.max(1, Number(e.target.value) || 3))}
                                            className="editor-input"
                                            style={INPUT_RIGHT_STYLE}
                                        />
                                        <div style={FIELD_HINT_STYLE}>Max recursion layers</div>
                                    </div>
                                </div>
                            )}

                            {strategyType === 'Observation Masking' && (
                                <div className="editor-row" style={{ marginBottom: '12px' }}>
                                    <div>
                                        <label className="editor-label editor-label-small">Relevance Threshold</label>
                                        <input
                                            type="number"
                                            min="0"
                                            max="1"
                                            step="0.05"
                                            value={maskingRelevanceThreshold}
                                            readOnly={isReadOnly}
                                            onChange={(e) => setMaskingRelevanceThreshold(Math.max(0, Math.min(1, Number(e.target.value) || 0.3)))}
                                            className="editor-input"
                                            style={INPUT_RIGHT_STYLE}
                                        />
                                        <div style={FIELD_HINT_STYLE}>Min score to include (0.0–1.0)</div>
                                    </div>
                                    <div>
                                        <label className="editor-label editor-label-small">Keyword Weight</label>
                                        <input
                                            type="number"
                                            min="0"
                                            max="1"
                                            step="0.05"
                                            value={maskingKeywordWeight}
                                            readOnly={isReadOnly}
                                            onChange={(e) => setMaskingKeywordWeight(Math.max(0, Math.min(1, Number(e.target.value) || 0.7)))}
                                            className="editor-input"
                                            style={INPUT_RIGHT_STYLE}
                                        />
                                        <div style={FIELD_HINT_STYLE}>Keyword vs recency balance</div>
                                    </div>
                                </div>
                            )}

                            {strategyType === 'Entropy Pruning' && (
                                <>
                                    <div className="editor-row" style={{ marginBottom: '12px' }}>
                                        <div>
                                            <label className="editor-label editor-label-small">Chunk Size</label>
                                            <input
                                                type="number"
                                                min="2"
                                                max="10"
                                                value={entropyPruningChunkSize}
                                                readOnly={isReadOnly}
                                                onChange={(e) => setEntropyPruningChunkSize(Math.max(2, Number(e.target.value) || 3))}
                                                className="editor-input"
                                                style={INPUT_RIGHT_STYLE}
                                            />
                                            <div style={FIELD_HINT_STYLE}>Messages per analysis unit</div>
                                        </div>
                                        <div>
                                            <label className="editor-label editor-label-small">Entropy Threshold</label>
                                            <input
                                                type="number"
                                                min="0"
                                                max="1"
                                                step="0.05"
                                                value={entropyPruningThreshold}
                                                readOnly={isReadOnly}
                                                onChange={(e) => setEntropyPruningThreshold(Math.max(0, Math.min(1, Number(e.target.value) || 0.35)))}
                                                className="editor-input"
                                                style={INPUT_RIGHT_STYLE}
                                            />
                                            <div style={FIELD_HINT_STYLE}>Below this = fluff (0.0–1.0)</div>
                                        </div>
                                    </div>
                                    <div className="editor-row" style={{ marginBottom: '12px' }}>
                                        <div>
                                            <label className="editor-label editor-label-small">Raw Token Budget</label>
                                            <input
                                                type="number"
                                                min="512"
                                                max="8192"
                                                step="256"
                                                value={entropyPruningTokenBudget}
                                                readOnly={isReadOnly}
                                                onChange={(e) => setEntropyPruningTokenBudget(Math.max(512, Number(e.target.value) || 2000))}
                                                className="editor-input"
                                                style={INPUT_RIGHT_STYLE}
                                            />
                                            <div style={FIELD_HINT_STYLE}>Max tokens to keep raw before summarizing</div>
                                        </div>
                                        <div></div>
                                    </div>
                                </>
                            )}

                            <div className="editor-row">
                                <div>
                                    <label className="editor-label editor-label-small">Summary Token Budget</label>
                                    <input
                                        type="number"
                                        min="64"
                                        max="4096"
                                        step="64"
                                        value={summaryTokenBudget}
                                        readOnly={isReadOnly}
                                        onChange={(e) => setSummaryTokenBudget(Math.max(64, Number(e.target.value) || 256))}
                                        className="editor-input"
                                        style={INPUT_RIGHT_STYLE}
                                    />
                                    <div style={FIELD_HINT_STYLE}>Max tokens for generated summaries</div>
                                </div>
                                <div>
                                    <label className="editor-label editor-label-small">Trigger Threshold</label>
                                    <input
                                        type="number"
                                        min="0"
                                        max="131072"
                                        step="1024"
                                        value={triggerTokenThreshold}
                                        readOnly={isReadOnly}
                                        onChange={(e) => setTriggerTokenThreshold(Math.max(0, Number(e.target.value) || 0))}
                                        className="editor-input"
                                        style={INPUT_RIGHT_STYLE}
                                    />
                                    <div style={FIELD_HINT_STYLE}>0 = auto based on context length</div>
                                </div>
                            </div>
                        </div>
                    </fieldset>
                </div>
            </div>
        </div>
    );
}