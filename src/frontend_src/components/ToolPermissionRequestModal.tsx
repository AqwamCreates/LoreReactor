// src/frontend_src/components/ToolPermissionRequestModal.tsx

import { useState, useMemo } from 'react';
import type { tool, ToolPermissionInformation } from '../types';
import type { PendingToolPermissionRequest } from '../hooks/useChatSession';
import { getToolRule, PERMISSION_DURATION_OPTIONS } from '../utilities/toolPermissionLogic';
import { toolLabels, characterToolDescriptions } from '../dictionaries/texts';
import { SelectDropdown, type DropdownOption } from './SelectDropdown';
import '../main.css';

export interface ToolPermissionRequestModalProps {
    isReadOnly?: boolean;
    request: PendingToolPermissionRequest;
    onSavePermission?: (characterId: string, toolType: tool, info: ToolPermissionInformation) => Promise<void>;
    onResolve?: (approved: boolean) => void;
}

const DURATION_OPTIONS: ReadonlyArray<DropdownOption<number>> = PERMISSION_DURATION_OPTIONS.map((opt, idx) => ({
    value: idx,
    label: opt.label,
}));

export function ToolPermissionRequestModal({
    isReadOnly = false,
    request,
    onSavePermission,
    onResolve,
}: ToolPermissionRequestModalProps) {
    const [selectedDurationIndex, setSelectedDurationIndex] = useState<number>(0);
    const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

    const rule = useMemo(() => getToolRule(request.toolType), [request.toolType]);

    const tierLabel = rule?.tier === 'os_privileged'
        ? '🚨 Host OS & Hardware Actuator'
        : rule?.tier === 'entity_admin'
        ? '🏛️ App & Entity Administration'
        : '👁️ Ambient Sensor / External Tool';

    const tierSectionClass = rule?.tier === 'os_privileged'
        ? 'tool-permission-tier-section-danger'
        : rule?.tier === 'entity_admin'
        ? 'tool-permission-tier-section-warning'
        : '';

    const tierTitleClass = rule?.tier === 'os_privileged'
        ? 'tool-permission-tier-title-danger'
        : rule?.tier === 'entity_admin'
        ? 'tool-permission-tier-title-warning'
        : 'tool-permission-tier-title-accent';

    const handleApprove = async () => {
        if (isReadOnly || isSubmitting) return;
        setIsSubmitting(true);
        try {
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
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDenyOnce = () => {
        if (isSubmitting) return;
        onResolve?.(false);
    };

    const handleBlacklist = async () => {
        if (isReadOnly || isSubmitting) return;
        setIsSubmitting(true);
        try {
            if (onSavePermission) {
                const now = Date.now();
                await onSavePermission(request.character.id, request.toolType, {
                    startTimestamp: now,
                    isBlacklisted: true,
                });
            }
            onResolve?.(false);
        } finally {
            setIsSubmitting(false);
        }
    };

    const displayLabel = toolLabels[request.toolType] ?? rule?.label ?? request.toolType;
    const displayDescription = characterToolDescriptions[request.toolType] ?? rule?.riskDescription;

    return (
        <div className="modal-overlay modal-overlay-nested" onClick={handleDenyOnce}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>🛡️ Tool Permission Request</h2>
                    <div className="editor-modal-actions">
                        <button
                            type="button"
                            className="editor-button editor-button-cancel"
                            disabled={isSubmitting}
                            onClick={handleDenyOnce}
                        >
                            {isReadOnly ? 'Close' : 'Deny (Once)'}
                        </button>
                        {!isReadOnly && (
                            <button
                                type="button"
                                className="editor-button editor-button-save"
                                disabled={isReadOnly || isSubmitting}
                                onClick={() => void handleApprove()}
                            >
                                Approve
                            </button>
                        )}
                    </div>
                </div>

                <div className="modal-body editor-modal-body">
                    <div className={`editor-section tool-permission-request-summary ${tierSectionClass}`}>
                        <span className={`editor-section-title ${tierTitleClass}`}>
                            {tierLabel}
                        </span>
                        <div className="tool-permission-request-actor">
                            <strong>{request.character.name}</strong> wants to execute{' '}
                            <strong>{displayLabel}</strong>
                        </div>
                        {displayDescription && (
                            <div className="tool-permission-rule-sub">
                                {displayDescription}
                            </div>
                        )}
                    </div>

                    <div className="editor-section">
                        <label className="editor-label">Arguments</label>
                        <pre className="entity-raw-pre">
                            {request.args || '(no arguments)'}
                        </pre>
                    </div>

                    <div className="editor-section">
                        <label className="editor-label">Approval Duration</label>
                        <SelectDropdown
                            value={selectedDurationIndex}
                            onChange={val => setSelectedDurationIndex(Number(val))}
                            options={DURATION_OPTIONS}
                            disabled={isReadOnly || isSubmitting}
                        />
                    </div>

                    {!isReadOnly && (
                        <div className="entity-action-buttons">
                            <button
                                type="button"
                                className="editor-button model-usage-button-danger"
                                disabled={isReadOnly || isSubmitting}
                                onClick={() => void handleBlacklist()}
                                title="Permanently block this character from using this tool"
                            >
                                🚫 Blacklist Forever
                            </button>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

export default ToolPermissionRequestModal;