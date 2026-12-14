// src/frontend_src/components/ToolPermissionsManagerModal.tsx

import { useState, useEffect, useMemo, useCallback } from 'react';
import type { Character, tool, ToolPermissions, ToolPermissionInformation } from '../types';
import {
    EXTERNAL_PERMISSION_TOOLS,
    MANAGER_DURATION_OPTIONS,
    formatRemainingTime,
} from '../utilities/toolPermissionLogic';
import { toolLabels, characterToolDescriptions } from '../dictionaries/texts';
import { EntitySelect } from './EntitySelect';
import { SelectDropdown, type DropdownOption } from './SelectDropdown';
import '../main.css';

export interface ToolPermissionsManagerModalProps {
    isReadOnly?: boolean;
    onClose: () => void;
    allCharacters: Character[];
    toolPermissions: ToolPermissions;
    onSavePermission?: (characterId: string, toolType: tool, info: ToolPermissionInformation) => Promise<void>;
    onDeletePermission?: (characterId: string, toolType: tool) => Promise<void>;
    onClearCharacterPermissions?: (characterId: string) => Promise<void>;
}

const MODE_OPTIONS: ReadonlyArray<DropdownOption<'whitelist' | 'blacklist'>> = [
    { value: 'whitelist', label: '✅ Whitelist' },
    { value: 'blacklist', label: '🚫 Blacklist' },
];

export function ToolPermissionsManagerModal({
    isReadOnly = false,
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

    const toolOptions = useMemo<DropdownOption<tool>[]>(
        () =>
            EXTERNAL_PERMISSION_TOOLS.map(rule => ({
                value: rule.tool,
                label: toolLabels[rule.tool] ?? rule.label ?? rule.tool,
            })),
        []
    );

    const durationOptions = useMemo<DropdownOption<number>[]>(
        () =>
            MANAGER_DURATION_OPTIONS.map((opt, idx) => ({
                value: idx,
                label: opt.label,
            })),
        []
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
            }));
    }, [selectedCharacterId, toolPermissions, now]);

    const handleAddPermission = async () => {
        if (isReadOnly || !selectedCharacterId || !onSavePermission) return;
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
        <div className="modal-overlay modal-overlay-nested" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>🛡️ Character Tool Permissions</h2>
                    <div className="editor-modal-actions">
                        <button type="button" className="editor-button editor-button-cancel" onClick={onClose}>
                            Close
                        </button>
                    </div>
                </div>

                <div className="modal-body editor-modal-body">
                    <div className="editor-section">
                        <EntitySelect
                            label="Characters"
                            description={
                                isReadOnly
                                    ? 'Select a character to view active external tool permissions.'
                                    : 'Select a character to view, whitelist, blacklist, or revoke external tool permissions.'
                            }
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
                            {!isReadOnly && (
                                <div className="editor-section">
                                    <div className="tool-permission-section-header">
                                        <span className="editor-section-title">
                                            ➕ Add / Update Tool Rule for {selectedCharacter.name}
                                        </span>
                                        {activeCharPermissions.length > 0 && onClearCharacterPermissions && (
                                            <button
                                                type="button"
                                                className="model-usage-button model-usage-button-danger"
                                                disabled={isReadOnly}
                                                onClick={() => void onClearCharacterPermissions(selectedCharacter.id)}
                                            >
                                                Clear All Rules
                                            </button>
                                        )}
                                    </div>

                                    <div className="tool-permission-form-stack">
                                        <SelectDropdown
                                            value={addingTool}
                                            onChange={val => setAddingTool(val as tool)}
                                            options={toolOptions}
                                            disabled={isReadOnly}
                                        />

                                        <div className="tool-permission-rule-sub">
                                            {characterToolDescriptions[addingTool] ?? 'Allow this character to use this tool.'}
                                        </div>

                                        <div className="tool-permission-controls-grid">
                                            <SelectDropdown
                                                value={addingMode}
                                                onChange={val => setAddingMode(val as 'whitelist' | 'blacklist')}
                                                options={MODE_OPTIONS}
                                                disabled={isReadOnly}
                                            />

                                            {addingMode === 'whitelist' ? (
                                                <SelectDropdown
                                                    value={addingDurationIdx}
                                                    onChange={val => setAddingDurationIdx(Number(val))}
                                                    options={durationOptions}
                                                    disabled={isReadOnly}
                                                />
                                            ) : (
                                                <div className="tool-permission-duration-placeholder">
                                                    Forever
                                                </div>
                                            )}

                                            <button
                                                type="button"
                                                className="editor-button editor-button-save context-add-button"
                                                disabled={isReadOnly || !onSavePermission}
                                                onClick={() => void handleAddPermission()}
                                            >
                                                + Add Tool
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            )}

                            <div className="editor-section">
                                <span className="editor-section-title">
                                    Active Rules for {selectedCharacter.name} ({activeCharPermissions.length})
                                </span>

                                {activeCharPermissions.length === 0 ? (
                                    <div className="empty-state">
                                        No custom rules set for {selectedCharacter.name}. External tools will prompt for confirmation before executing.
                                    </div>
                                ) : (
                                    <div className="tool-permission-rule-list">
                                        {activeCharPermissions.map(({ toolType, info }) => (
                                            <div
                                                key={toolType}
                                                className={`tool-permission-rule-item ${
                                                    info.isBlacklisted
                                                        ? 'tool-permission-rule-item-blacklisted'
                                                        : 'tool-permission-rule-item-whitelisted'
                                                }`}
                                            >
                                                <div className="tool-permission-rule-info">
                                                    <div className="tool-permission-rule-title-row">
                                                        <span>{info.isBlacklisted ? '🚫' : '✅'}</span>
                                                        <span className="tool-permission-rule-title">
                                                            {toolLabels[toolType] ?? toolType}
                                                        </span>
                                                    </div>
                                                    <div className="tool-permission-rule-sub">
                                                        {info.isBlacklisted
                                                            ? 'Blacklisted (Blocked)'
                                                            : `Whitelisted (${formatRemainingTime(info.expirationTimestamp, now)})`}
                                                    </div>
                                                </div>

                                                {!isReadOnly && onDeletePermission && (
                                                    <button
                                                        type="button"
                                                        className="model-usage-button model-usage-button-danger"
                                                        disabled={isReadOnly}
                                                        onClick={() => void onDeletePermission(selectedCharacter.id, toolType)}
                                                    >
                                                        Remove
                                                    </button>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </>
                    ) : (
                        <div className="empty-state">
                            Select a character above to view{!isReadOnly && ' or edit'} tool permissions.
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

export default ToolPermissionsManagerModal;