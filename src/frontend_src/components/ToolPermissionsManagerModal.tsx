// src/frontend_src/components/ToolPermissionsManagerModal.tsx

import { useState, useEffect, useMemo, useCallback } from 'react';
import type { Character, tool, ToolPermissions, ToolPermissionInformation } from '../types';
import {
    getToolRule,
    EXTERNAL_PERMISSION_TOOLS,
    MANAGER_DURATION_OPTIONS,
    formatRemainingTime,
} from '../utilities/toolPermissionLogic';
import { EntitySelect } from './EntitySelect';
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
    const [characterSearchQuery, setCharacterSearchQuery] = useState<string>('');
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

    const renderCharacterDescription = useCallback((char: Character): string => {
        const charPerms = toolPermissions?.[char.id] || {};
        const activeCount = Object.values(charPerms).filter(
            info => info && (info.isBlacklisted || info.expirationTimestamp === undefined || now <= info.expirationTimestamp)
        ).length;
        const ruleSummary = activeCount > 0
            ? `${activeCount} active ${activeCount === 1 ? 'rule' : 'rules'}`
            : 'No active rules';
        const desc = char.description?.trim() || '';
        if (!desc) return ruleSummary;
        const snippet = desc.length > 60 ? `${desc.substring(0, 60)}...` : desc;
        return `${ruleSummary} — ${snippet}`;
    }, [toolPermissions, now]);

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
                style={{ maxWidth: '680px', width: '92vw' }}
            >
                <div className="modal-header">
                    <h2>🛡️ Character Tool Permissions</h2>
                    <button type="button" className="close-button" onClick={onClose}>×</button>
                </div>

                <div
                    className="modal-body editor-modal-body"
                    style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '14px',
                        maxHeight: '78vh',
                        overflowY: 'auto',
                        paddingBottom: '20px',
                    }}
                >
                    <div className="editor-section" style={{ flexShrink: 0 }}>
                        <EntitySelect
                            label="Characters"
                            description="Select a character to view, whitelist, blacklist, or revoke external tool permissions."
                            items={allCharacters}
                            selectedId={selectedCharacterId}
                            onSelect={id => setSelectedCharacterId(id || null)}
                            searchQuery={characterSearchQuery}
                            onSearchChange={setCharacterSearchQuery}
                            renderDescription={renderCharacterDescription}
                        />
                    </div>

                    {selectedCharacter ? (
                        <>
                            <div
                                className="editor-section"
                                style={{
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '10px',
                                    flexShrink: 0,
                                }}
                            >
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <span className="editor-section-title" style={{ margin: 0 }}>
                                        ➕ Add / Update Tool Rule for {selectedCharacter.name}
                                    </span>
                                    {activeCharPermissions.length > 0 && onClearCharacterPermissions && (
                                        <button
                                            type="button"
                                            className="danger-button"
                                            style={{ fontSize: '0.72rem', padding: '3px 8px', margin: 0 }}
                                            onClick={() => void onClearCharacterPermissions(selectedCharacter.id)}
                                        >
                                            Clear All Rules
                                        </button>
                                    )}
                                </div>

                                {/* Row 1: Tool List Dropdown */}
                                <select
                                    className="editor-select"
                                    value={addingTool}
                                    onChange={e => setAddingTool(e.target.value as tool)}
                                    style={{ width: '100%', boxSizing: 'border-box', margin: 0 }}
                                >
                                    {EXTERNAL_PERMISSION_TOOLS.map(rule => (
                                        <option key={rule.tool} value={rule.tool}>
                                            {rule.label}
                                        </option>
                                    ))}
                                </select>

                                {/* Row 2: Whitelist/Blacklist, Duration, and + Add Tool */}
                                <div
                                    style={{
                                        display: 'grid',
                                        gridTemplateColumns: '1fr 1fr auto',
                                        gap: '8px',
                                        alignItems: 'center',
                                    }}
                                >
                                    <select
                                        className="editor-select"
                                        value={addingMode}
                                        onChange={e => setAddingMode(e.target.value as 'whitelist' | 'blacklist')}
                                        style={{ width: '100%', boxSizing: 'border-box', margin: 0 }}
                                    >
                                        <option value="whitelist">✅ Whitelist</option>
                                        <option value="blacklist">🚫 Blacklist</option>
                                    </select>

                                    {addingMode === 'whitelist' ? (
                                        <select
                                            className="editor-select"
                                            value={addingDurationIdx}
                                            onChange={e => setAddingDurationIdx(Number(e.target.value))}
                                            style={{ width: '100%', boxSizing: 'border-box', margin: 0 }}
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
                                        style={{ padding: '8px 14px', whiteSpace: 'nowrap', margin: 0 }}
                                        onClick={() => void handleAddPermission()}
                                    >
                                        + Add Tool
                                    </button>
                                </div>
                            </div>

                            <div
                                className="editor-section"
                                style={{
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '8px',
                                    flexShrink: 0,
                                }}
                            >
                                <div className="editor-section-title" style={{ margin: 0 }}>
                                    Active Rules for {selectedCharacter.name} ({activeCharPermissions.length})
                                </div>

                                {activeCharPermissions.length === 0 ? (
                                    <div className="empty-state" style={{ padding: '20px' }}>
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
                                                    style={{ fontSize: '0.75rem', padding: '4px 10px', margin: 0 }}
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
                        <div className="empty-state" style={{ flexShrink: 0 }}>
                            Select a character above to view or edit tool permissions.
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

export default ToolPermissionsManagerModal;