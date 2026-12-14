// src/frontend_src/components/ToolPermissionsManagerModal.tsx

import { useState, useEffect, useMemo } from 'react';
import type { Character, tool, ToolPermissions, ToolPermissionInformation } from '../types';
import {
    getToolRule,
    EXTERNAL_PERMISSION_TOOLS,
    MANAGER_DURATION_OPTIONS,
    formatRemainingTime,
} from '../utilities/toolPermissionLogic';
import '../main.css';

export interface ToolPermissionsManagerModalProps {
    onClose: () => void;
    allCharacters: Character[];
    toolPermissions: ToolPermissions;
    onSavePermission?: (characterId: string, toolType: tool, info: ToolPermissionInformation) => Promise<void>;
    onDeletePermission?: (characterId: string, toolType: tool) => Promise<void>;
    onClearCharacterPermissions?: (characterId: string) => Promise<void>;
}

export function ToolPermissionsManagerModal({
    onClose,
    allCharacters,
    toolPermissions,
    onSavePermission,
    onDeletePermission,
    onClearCharacterPermissions,
}: ToolPermissionsManagerModalProps) {
    const [selectedCharacterId, setSelectedCharacterId] = useState<string | null>(
        () => allCharacters[0]?.id ?? null
    );
    const [addingTool, setAddingTool] = useState<tool>(
        () => EXTERNAL_PERMISSION_TOOLS[0]?.tool ?? 'shell'
    );
    const [addingMode, setAddingMode] = useState<'whitelist' | 'blacklist'>('whitelist');
    const [addingDurationIdx, setAddingDurationIdx] = useState<number>(0);
    const [now, setNow] = useState(() => Date.now());

    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, []);

    const selectedCharacter = useMemo(
        () => allCharacters.find(c => c.id === selectedCharacterId) ?? null,
        [allCharacters, selectedCharacterId]
    );

    const activeCharPermissions = useMemo(() => {
        if (!selectedCharacterId) return [];
        const map = toolPermissions?.[selectedCharacterId] || {};
        return Object.entries(map)
            .filter(([, info]) => {
                if (!info) return false;
                if (!info.isBlacklisted && info.expirationTimestamp !== undefined && now > info.expirationTimestamp) {
                    return false;
                }
                return true;
            })
            .map(([toolKey, info]) => ({
                toolType: toolKey as tool,
                info: info!,
                rule: getToolRule(toolKey as tool),
            }));
    }, [selectedCharacterId, toolPermissions, now]);

    const handleAddPermission = async () => {
        if (!selectedCharacterId || !onSavePermission) return;
        const currentTs = Date.now();
        if (addingMode === 'blacklist') {
            await onSavePermission(selectedCharacterId, addingTool, {
                startTimestamp: currentTs,
                isBlacklisted: true,
            });
        } else {
            const preset = MANAGER_DURATION_OPTIONS[addingDurationIdx] ?? MANAGER_DURATION_OPTIONS[0];
            await onSavePermission(selectedCharacterId, addingTool, {
                startTimestamp: currentTs,
                ...(preset.durationMs !== null ? { expirationTimestamp: currentTs + preset.durationMs } : {}),
                isBlacklisted: false,
            });
        }
    };

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div
                className="modal-content editor-modal-content"
                onClick={e => e.stopPropagation()}
                style={{ maxWidth: '820px', width: '92vw' }}
            >
                <div className="modal-header">
                    <h2>🛡️ Character Tool Permissions</h2>
                    <button type="button" className="close-button" onClick={onClose}>×</button>
                </div>

                <div
                    className="modal-body editor-modal-body"
                    style={{
                        display: 'grid',
                        gridTemplateColumns: '240px 1fr',
                        gap: '16px',
                        minHeight: '420px',
                        maxHeight: '72vh',
                    }}
                >
                    {/* Left Column: Characters */}
                    <div
                        className="editor-section"
                        style={{ overflowY: 'auto', padding: '8px', display: 'flex', flexDirection: 'column', gap: '4px' }}
                    >
                        <div className="editor-section-title" style={{ marginBottom: '6px' }}>
                            Characters ({allCharacters.length})
                        </div>
                        {allCharacters.map(char => {
                            const charPerms = toolPermissions?.[char.id] || {};
                            const activeCount = Object.values(charPerms).filter(
                                info => info && (info.isBlacklisted || info.expirationTimestamp === undefined || now <= info.expirationTimestamp)
                            ).length;
                            const isSelected = char.id === selectedCharacterId;

                            return (
                                <button
                                    key={char.id}
                                    type="button"
                                    className={`manager-item ${isSelected ? 'active' : ''}`}
                                    onClick={() => setSelectedCharacterId(char.id)}
                                    style={{
                                        textAlign: 'left',
                                        padding: '8px 10px',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        borderColor: isSelected ? 'var(--accent-border)' : undefined,
                                        background: isSelected ? 'var(--accent-bg)' : undefined,
                                    }}
                                >
                                    <span style={{ fontSize: '0.82rem', fontWeight: isSelected ? 600 : 400, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        {char.name}
                                    </span>
                                    {activeCount > 0 && (
                                        <span style={{ fontSize: '0.7rem', padding: '1px 6px', borderRadius: '10px', background: 'rgba(255,255,255,0.1)' }}>
                                            {activeCount}
                                        </span>
                                    )}
                                </button>
                            );
                        })}
                    </div>

                    {/* Right Column: Selected Character Permissions & Add Form */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', overflowY: 'auto' }}>
                        {selectedCharacter ? (
                            <>
                                <div className="editor-section" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <span className="editor-section-title" style={{ margin: 0 }}>
                                            ➕ Add / Update Tool Rule for {selectedCharacter.name}
                                        </span>
                                        {activeCharPermissions.length > 0 && onClearCharacterPermissions && (
                                            <button
                                                type="button"
                                                className="danger-button"
                                                style={{ fontSize: '0.72rem', padding: '3px 8px' }}
                                                onClick={() => void onClearCharacterPermissions(selectedCharacter.id)}
                                            >
                                                Clear All Rules
                                            </button>
                                        )}
                                    </div>

                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px 150px auto', gap: '8px', alignItems: 'center' }}>
                                        <select
                                            className="editor-select"
                                            value={addingTool}
                                            onChange={e => setAddingTool(e.target.value as tool)}
                                        >
                                            {EXTERNAL_PERMISSION_TOOLS.map(rule => (
                                                <option key={rule.tool} value={rule.tool}>
                                                    {rule.label} ({rule.tool})
                                                </option>
                                            ))}
                                        </select>

                                        <select
                                            className="editor-select"
                                            value={addingMode}
                                            onChange={e => setAddingMode(e.target.value as 'whitelist' | 'blacklist')}
                                        >
                                            <option value="whitelist">✅ Whitelist</option>
                                            <option value="blacklist">🚫 Blacklist</option>
                                        </select>

                                        {addingMode === 'whitelist' ? (
                                            <select
                                                className="editor-select"
                                                value={addingDurationIdx}
                                                onChange={e => setAddingDurationIdx(Number(e.target.value))}
                                            >
                                                {MANAGER_DURATION_OPTIONS.map((opt, idx) => (
                                                    <option key={opt.label} value={idx}>
                                                        {opt.label}
                                                    </option>
                                                ))}
                                            </select>
                                        ) : (
                                            <div style={{ fontSize: '0.78rem', opacity: 0.7, textAlign: 'center' }}>
                                                Forever
                                            </div>
                                        )}

                                        <button
                                            type="button"
                                            className="editor-button editor-button-save"
                                            style={{ padding: '6px 12px' }}
                                            onClick={() => void handleAddPermission()}
                                        >
                                            + Add Tool
                                        </button>
                                    </div>
                                </div>

                                <div className="editor-section" style={{ flex: 1, overflowY: 'auto' }}>
                                    <div className="editor-section-title" style={{ marginBottom: '8px' }}>
                                        Active Rules ({activeCharPermissions.length})
                                    </div>

                                    {activeCharPermissions.length === 0 ? (
                                        <div className="empty-state" style={{ padding: '24px' }}>
                                            No custom rules set for {selectedCharacter.name}. External tools will prompt for confirmation before executing.
                                        </div>
                                    ) : (
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                            {activeCharPermissions.map(({ toolType, info, rule }) => (
                                                <div
                                                    key={toolType}
                                                    className="manager-item"
                                                    style={{
                                                        display: 'flex',
                                                        justifyContent: 'space-between',
                                                        alignItems: 'center',
                                                        padding: '8px 12px',
                                                        borderColor: info.isBlacklisted ? 'rgba(255, 68, 68, 0.4)' : 'rgba(34, 197, 94, 0.4)',
                                                    }}
                                                >
                                                    <div>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                            <span>{info.isBlacklisted ? '🚫' : '✅'}</span>
                                                            <strong style={{ fontSize: '0.84rem' }}>
                                                                {rule?.label || toolType}
                                                            </strong>
                                                            <code style={{ fontSize: '0.7rem' }}>{toolType}</code>
                                                        </div>
                                                        <div style={{ fontSize: '0.74rem', opacity: 0.75, marginTop: '2px' }}>
                                                            {info.isBlacklisted
                                                                ? 'Blacklisted (Blocked)'
                                                                : `Whitelisted (${formatRemainingTime(info.expirationTimestamp, now)})`}
                                                        </div>
                                                    </div>

                                                    <button
                                                        type="button"
                                                        className="danger-button"
                                                        style={{ fontSize: '0.75rem', padding: '4px 10px' }}
                                                        onClick={() => void onDeletePermission?.(selectedCharacter.id, toolType)}
                                                    >
                                                        Remove
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </>
                        ) : (
                            <div className="empty-state">Select a character to view or edit tool permissions.</div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}

export default ToolPermissionsManagerModal;