// src/frontend_src/components/ToolPermissionRequestModal.tsx

import { useState, useMemo } from 'react';
import type { tool, ToolPermissionInformation } from '../types';
import type { PendingToolPermissionRequest } from '../hooks/useChatSession';
import { getToolRule, PERMISSION_DURATION_OPTIONS } from '../utilities/toolPermissionLogic';
import '../main.css';

export interface ToolPermissionRequestModalProps {
    request: PendingToolPermissionRequest;
    onSavePermission?: (characterId: string, toolType: tool, info: ToolPermissionInformation) => Promise<void>;
    onResolve?: (approved: boolean) => void;
}

export function ToolPermissionRequestModal({
    request,
    onSavePermission,
    onResolve,
}: ToolPermissionRequestModalProps) {
    const [selectedDurationIndex, setSelectedDurationIndex] = useState<number>(0);

    const rule = useMemo(() => getToolRule(request.toolType), [request.toolType]);

    const tierLabel = rule?.tier === 'os_privileged'
        ? '🚨 Host OS & Hardware Actuator'
        : rule?.tier === 'entity_admin'
        ? '🏛️ App & Entity Administration'
        : '👁️ Ambient Sensor / External Tool';

    const tierColor = rule?.tier === 'os_privileged'
        ? '#ff6b6b'
        : rule?.tier === 'entity_admin'
        ? '#f59e0b'
        : 'var(--accent)';

    const handleApprove = async () => {
        const chosen = PERMISSION_DURATION_OPTIONS[selectedDurationIndex] ?? PERMISSION_DURATION_OPTIONS[0];
        if (chosen.durationMs !== 0 && onSavePermission) {
            const now = Date.now();
            await onSavePermission(request.character.id, request.toolType, {
                startTimestamp: now,
                ...(chosen.durationMs !== null ? { expirationTimestamp: now + chosen.durationMs } : {}),
                isBlacklisted: false,
            });
        }
        onResolve?.(true);
    };

    const handleDenyOnce = () => {
        onResolve?.(false);
    };

    const handleBlacklist = async () => {
        if (onSavePermission) {
            const now = Date.now();
            await onSavePermission(request.character.id, request.toolType, {
                startTimestamp: now,
                isBlacklisted: true,
            });
        }
        onResolve?.(false);
    };

    return (
        <div className="modal-overlay" onClick={handleDenyOnce}>
            <div
                className="modal-content editor-modal-content"
                onClick={e => e.stopPropagation()}
                style={{ maxWidth: '540px' }}
            >
                <div className="modal-header">
                    <h2>🛡️ Tool Permission Request</h2>
                    <button type="button" className="close-button" onClick={handleDenyOnce} title="Deny">×</button>
                </div>

                <div className="modal-body editor-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <div
                        className="editor-section"
                        style={{
                            borderLeft: `3px solid ${tierColor}`,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '6px',
                        }}
                    >
                        <div style={{ fontSize: '0.75rem', fontWeight: 700, color: tierColor }}>
                            {tierLabel}
                        </div>
                        <div style={{ fontSize: '0.9rem' }}>
                            <strong>{request.character.name}</strong> wants to execute{' '}
                            <strong>{rule?.label || request.toolType}</strong>{' '}
                            (<code>{request.toolType}</code>)
                        </div>
                        {rule?.riskDescription && (
                            <div style={{ fontSize: '0.78rem', opacity: 0.8, lineHeight: 1.4 }}>
                                {rule.riskDescription}
                            </div>
                        )}
                    </div>

                    <div className="editor-section">
                        <label className="editor-label" style={{ marginBottom: '4px', display: 'block' }}>
                            Arguments
                        </label>
                        <pre
                            style={{
                                margin: 0,
                                padding: '8px 10px',
                                borderRadius: '6px',
                                background: 'var(--code-bg, rgba(0,0,0,0.25))',
                                fontSize: '0.78rem',
                                whiteSpace: 'pre-wrap',
                                wordBreak: 'break-word',
                                maxHeight: '140px',
                                overflowY: 'auto',
                            }}
                        >
                            {request.args || '(no arguments)'}
                        </pre>
                    </div>

                    <div className="editor-section">
                        <label className="editor-label" style={{ marginBottom: '6px', display: 'block' }}>
                            Approval Duration
                        </label>
                        <select
                            className="editor-select"
                            value={selectedDurationIndex}
                            onChange={e => setSelectedDurationIndex(Number(e.target.value))}
                            style={{ width: '100%' }}
                        >
                            {PERMISSION_DURATION_OPTIONS.map((opt, idx) => (
                                <option key={opt.label} value={idx}>
                                    {opt.label}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>

                <div
                    style={{
                        padding: '12px 20px',
                        borderTop: '1px solid var(--border)',
                        background: 'var(--social-bg)',
                        display: 'flex',
                        gap: '8px',
                        justifyContent: 'flex-end',
                        flexWrap: 'wrap',
                    }}
                >
                    <button
                        type="button"
                        className="danger-button"
                        onClick={handleBlacklist}
                        title="Permanently block this character from using this tool"
                    >
                        🚫 Blacklist Forever
                    </button>
                    <button
                        type="button"
                        className="editor-button editor-button-cancel"
                        onClick={handleDenyOnce}
                    >
                        Deny (Once)
                    </button>
                    <button
                        type="button"
                        className="editor-button editor-button-save"
                        onClick={handleApprove}
                    >
                        ✅ Approve
                    </button>
                </div>
            </div>
        </div>
    );
}

export default ToolPermissionRequestModal;