// src/frontend_src/components/ToolPermissionModal.tsx

import { useState } from 'react';
import type { tool, toolSecurityTier } from '../types';
import type { DetectedToolsResult, ToolRule } from '../utilities/toolDetection';
import { toolLabels, characterToolDescriptions } from '../dictionaries/texts';
import '../main.css';

interface ToolPermissionModalProps {
    isReadOnly?: boolean;
    characterName: string;
    detectedTools: DetectedToolsResult;
    onConfirm: (grantedTools: Record<tool, boolean>) => void;
    onClose: () => void;
}

export function ToolPermissionModal({
    isReadOnly = false,
    characterName,
    detectedTools,
    onConfirm,
    onClose,
}: ToolPermissionModalProps) {
    // Initial state: in-world readonly and mutating checked by default; all others unchecked
    const [selectedTools, setSelectedTools] = useState<Record<tool, boolean>>(() => {
        const initial: Record<string, boolean> = {};
        for (const r of detectedTools.inWorldReadonly) initial[r.tool] = true;
        for (const r of detectedTools.inWorldMutating) initial[r.tool] = true;
        for (const r of detectedTools.ambient) initial[r.tool] = false;
        for (const r of detectedTools.entityAdmin) initial[r.tool] = false;
        for (const r of detectedTools.osPrivileged) initial[r.tool] = false;
        return initial as Record<tool, boolean>;
    });

    const toggleTool = (t: tool) => {
        if (isReadOnly) return;
        setSelectedTools(prev => ({ ...prev, [t]: !prev[t] }));
    };

    const handleSelectTier = (tier: toolSecurityTier, enable: boolean) => {
        if (isReadOnly) return;
        setSelectedTools(prev => {
            const next = { ...prev };
            const list = tier === 'os_privileged' ? detectedTools.osPrivileged
                       : tier === 'entity_admin' ? detectedTools.entityAdmin
                       : tier === 'ambient' ? detectedTools.ambient
                       : tier === 'in_world_mutating' ? detectedTools.inWorldMutating
                       : detectedTools.inWorldReadonly;
            for (const r of list) next[r.tool] = enable;
            return next;
        });
    };

    const handleConfirmSelected = () => {
        if (isReadOnly) return;
        onConfirm(selectedTools);
        onClose();
    };

    const hasOsPrivileged = detectedTools.osPrivileged.length > 0;
    const hasEntityAdmin = detectedTools.entityAdmin.length > 0;
    const hasAmbient = detectedTools.ambient.length > 0;
    const hasInWorldMutating = detectedTools.inWorldMutating.length > 0;
    const hasInWorldReadonly = detectedTools.inWorldReadonly.length > 0;

    const renderToolItem = (rule: ToolRule, tier: toolSecurityTier) => {
        const isChecked = !!selectedTools[rule.tool];

        let activeRowClass = '';
        if (isChecked) {
            if (tier === 'os_privileged') {
                activeRowClass = 'tool-permission-check-row-active-danger';
            } else if (tier === 'entity_admin') {
                activeRowClass = 'tool-permission-check-row-active-warning';
            } else if (tier === 'in_world_mutating') {
                activeRowClass = 'tool-permission-check-row-active-mutating';
            } else if (tier === 'ambient') {
                activeRowClass = 'tool-permission-check-row-active-ambient';
            }
        }

        const displayLabel = toolLabels[rule.tool] ?? rule.label ?? rule.tool;
        const displayDescription = characterToolDescriptions[rule.tool] ?? rule.riskDescription ?? 'Allow this character to use this tool.';

        return (
            <div
                key={rule.tool}
                className={`tool-permission-check-row ${activeRowClass}`}
            >
                <label className="editor-checkbox-label">
                    <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleTool(rule.tool)}
                        className="editor-checkbox-input"
                        disabled={isReadOnly}
                    />
                    <span className="tool-permission-rule-title">
                        {displayLabel}
                    </span>
                </label>
                {displayDescription && (
                    <div className="context-checkbox-hint">
                        {displayDescription}
                    </div>
                )}
            </div>
        );
    };

    return (
        <div className="modal-overlay modal-overlay-nested" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>🛡️ Tool Permissions: {characterName}</h2>
                    <div className="editor-modal-actions">
                        <button type="button" className="editor-button editor-button-cancel" onClick={onClose}>
                            {isReadOnly ? 'Close' : 'Cancel'}
                        </button>
                        {!isReadOnly && (
                            <button type="button" className="editor-button editor-button-save" onClick={handleConfirmSelected}>
                                Save
                            </button>
                        )}
                    </div>
                </div>

                <div className="modal-body editor-modal-body">
                    <fieldset disabled={isReadOnly} style={{ margin: 0, border: 'none', background: 'transparent', padding: 0, minWidth: 0 }}>
                        {hasOsPrivileged && (
                            <div className="editor-section tool-permission-request-summary tool-permission-tier-section-danger">
                                <span className="editor-section-title tool-permission-tier-title-danger">
                                    🚨 Host OS Takeover Tools Detected
                                </span>
                                <div className="tool-permission-rule-sub">
                                    This character card matched tools capable of executing terminal scripts, taking physical mouse/keyboard control, or capturing Front Camera images. Unchecked by default for your safety.
                                </div>
                            </div>
                        )}

                        {hasOsPrivileged && (
                            <div className="editor-section tool-permission-tier-section-danger">
                                <div className="tool-permission-section-header">
                                    <span className="editor-section-title tool-permission-tier-title-danger">
                                        🚨 Host OS & Hardware Actuators ({detectedTools.osPrivileged.length})
                                    </span>
                                    {!isReadOnly && (
                                        <div className="model-usage-button-group">
                                            <button
                                                type="button"
                                                className="model-usage-button model-usage-button-danger"
                                                disabled={isReadOnly}
                                                onClick={() => handleSelectTier('os_privileged', true)}
                                            >
                                                Select All
                                            </button>
                                            <button
                                                type="button"
                                                className="model-usage-button"
                                                disabled={isReadOnly}
                                                onClick={() => handleSelectTier('os_privileged', false)}
                                            >
                                                Deselect All
                                            </button>
                                        </div>
                                    )}
                                </div>
                                {detectedTools.osPrivileged.map(rule => renderToolItem(rule, 'os_privileged'))}
                            </div>
                        )}

                        {hasEntityAdmin && (
                            <div className="editor-section tool-permission-tier-section-warning">
                                <div className="tool-permission-section-header">
                                    <span className="editor-section-title tool-permission-tier-title-warning">
                                        🏛️ App & Entity Administration ({detectedTools.entityAdmin.length})
                                    </span>
                                    {!isReadOnly && (
                                        <div className="model-usage-button-group">
                                            <button
                                                type="button"
                                                className="model-usage-button"
                                                disabled={isReadOnly}
                                                onClick={() => handleSelectTier('entity_admin', true)}
                                            >
                                                Select All
                                            </button>
                                            <button
                                                type="button"
                                                className="model-usage-button"
                                                disabled={isReadOnly}
                                                onClick={() => handleSelectTier('entity_admin', false)}
                                            >
                                                Deselect All
                                            </button>
                                        </div>
                                    )}
                                </div>
                                {detectedTools.entityAdmin.map(rule => renderToolItem(rule, 'entity_admin'))}
                            </div>
                        )}

                        {hasAmbient && (
                            <div className="editor-section">
                                <div className="tool-permission-section-header">
                                    <span className="editor-section-title">
                                        👁️ Ambient Sensors & Web Tools ({detectedTools.ambient.length})
                                    </span>
                                    {!isReadOnly && (
                                        <div className="model-usage-button-group">
                                            <button
                                                type="button"
                                                className="model-usage-button"
                                                disabled={isReadOnly}
                                                onClick={() => handleSelectTier('ambient', true)}
                                            >
                                                Select All
                                            </button>
                                            <button
                                                type="button"
                                                className="model-usage-button"
                                                disabled={isReadOnly}
                                                onClick={() => handleSelectTier('ambient', false)}
                                            >
                                                Deselect All
                                            </button>
                                        </div>
                                    )}
                                </div>
                                {detectedTools.ambient.map(rule => renderToolItem(rule, 'ambient'))}
                            </div>
                        )}

                        {hasInWorldMutating && (
                            <div className="editor-section tool-permission-tier-section-mutating">
                                <div className="tool-permission-section-header">
                                    <span className="editor-section-title tool-permission-tier-title-mutating">
                                        📦 In-World State Mutators ({detectedTools.inWorldMutating.length})
                                    </span>
                                    {!isReadOnly && (
                                        <div className="model-usage-button-group">
                                            <button
                                                type="button"
                                                className="model-usage-button"
                                                disabled={isReadOnly}
                                                onClick={() => handleSelectTier('in_world_mutating', true)}
                                            >
                                                Select All
                                            </button>
                                            <button
                                                type="button"
                                                className="model-usage-button"
                                                disabled={isReadOnly}
                                                onClick={() => handleSelectTier('in_world_mutating', false)}
                                            >
                                                Deselect All
                                            </button>
                                        </div>
                                    )}
                                </div>
                                {detectedTools.inWorldMutating.map(rule => renderToolItem(rule, 'in_world_mutating'))}
                            </div>
                        )}

                        {hasInWorldReadonly && (
                            <div className="editor-section">
                                <div className="tool-permission-section-header">
                                    <span className="editor-section-title">
                                        🎲 In-World Read-Only Narrative ({detectedTools.inWorldReadonly.length})
                                    </span>
                                    {!isReadOnly && (
                                        <div className="model-usage-button-group">
                                            <button
                                                type="button"
                                                className="model-usage-button"
                                                disabled={isReadOnly}
                                                onClick={() => handleSelectTier('in_world_readonly', true)}
                                            >
                                                Select All
                                            </button>
                                            <button
                                                type="button"
                                                className="model-usage-button"
                                                disabled={isReadOnly}
                                                onClick={() => handleSelectTier('in_world_readonly', false)}
                                            >
                                                Deselect All
                                            </button>
                                        </div>
                                    )}
                                </div>
                                {detectedTools.inWorldReadonly.map(rule => renderToolItem(rule, 'in_world_readonly'))}
                            </div>
                        )}

                        {!hasOsPrivileged && !hasEntityAdmin && !hasAmbient && !hasInWorldMutating && !hasInWorldReadonly && (
                            <div className="empty-state">
                                No specific tool keywords were detected in this character card.
                            </div>
                        )}
                    </fieldset>
                </div>
            </div>
        </div>
    );
}