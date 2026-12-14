// src/frontend_src/components/ParticipantControlModal.tsx

import { useState, useMemo } from 'react';
import type { Character, InteractionData, HistoryMessage, InteractionMessage } from '../types';
import { findLatestMessage, resolveInitialCurrentTools } from '../utilities/messageLogic';
import {
    getEffectiveMaximumChatStamina,
    getEffectiveMaximumActionStamina,
    initializeClothingWearingStatuses,
} from '../utilities/characterLogic';
import {
    getCharacterPhysicalKeyIds,
    getCharacterRemoteKeyIds,
} from '../utilities/securityLogic';
import { v4 as uuidv4 } from 'uuid';
import { SelectDropdown, type DropdownOption } from './SelectDropdown';
import '../main.css';

interface ParticipantControlModalProps {
    onClose: () => void;
    interactionData: InteractionData | null;
    isMultiplayerClient?: boolean;
    isAdministrator?: boolean;
    onUpdateInteractionData: (data: InteractionData) => void;
    onForceFirstMessage: (character: Character) => void;
    onSendCustomMessage: (character: Character, text: string) => void;
    onInjectCustomMessage: (character: Character, text: string) => void;
    onInjectFirstMessage: (character: Character) => void;
}

function deriveInitialOverrides(interactionData: InteractionData): {
    chatStamina: Record<string, number>;
    actionStamina: Record<string, number>;
    location: Record<string, string | ''>;
} {
    const chatStamina: Record<string, number> = {};
    const actionStamina: Record<string, number> = {};
    const location: Record<string, string | ''> = {};

    for (const p of interactionData.participants) {
        const latest = findLatestMessage(interactionData, p);
        const lastMsg = latest?.message;

        const maxChat = getEffectiveMaximumChatStamina(p, interactionData.profile);
        const maxAction = getEffectiveMaximumActionStamina(p, interactionData.profile);

        chatStamina[p.id] = lastMsg?.remainingChatStamina ?? maxChat;
        actionStamina[p.id] = lastMsg?.remainingActionStamina ?? maxAction;
        location[p.id] = latest?.locationId ?? '';
    }

    return { chatStamina, actionStamina, location };
}

export function ParticipantControlModal({
    interactionData,
    isMultiplayerClient = false,
    isAdministrator = false,
    onClose,
    onUpdateInteractionData,
    onForceFirstMessage,
    onSendCustomMessage,
    onInjectCustomMessage,
    onInjectFirstMessage,
}: Omit<ParticipantControlModalProps, 'isOpen' | 'interactionData'> & { interactionData: InteractionData }) {
    const isReadOnly = isMultiplayerClient && !isAdministrator;
    const initials = useMemo(() => deriveInitialOverrides(interactionData), [interactionData]);

    const [chatStaminaOverrides, setChatStaminaOverrides] = useState<Record<string, number>>(initials.chatStamina);
    const [actionStaminaOverrides, setActionStaminaOverrides] = useState<Record<string, number>>(initials.actionStamina);
    const [locationOverrides, setLocationOverrides] = useState<Record<string, string | ''>>(initials.location);
    const [selectedCharId, setSelectedCharId] = useState<string>('');
    const [customMessageText, setCustomMessageText] = useState('');
    const [participantSearch, setParticipantSearch] = useState('');

    const handleChatStaminaChange = (charId: string, value: number) => {
        if (isReadOnly) return;
        setChatStaminaOverrides(prev => ({ ...prev, [charId]: value }));
    };

    const handleActionStaminaChange = (charId: string, value: number) => {
        if (isReadOnly) return;
        setActionStaminaOverrides(prev => ({ ...prev, [charId]: value }));
    };

    const handleLocationChange = (charId: string, value: string) => {
        if (isReadOnly) return;
        setLocationOverrides(prev => ({ ...prev, [charId]: value }));
    };

    const handleResetParticipant = (charId: string) => {
        if (isReadOnly) return;
        setChatStaminaOverrides(prev => ({ ...prev, [charId]: initials.chatStamina[charId] }));
        setActionStaminaOverrides(prev => ({ ...prev, [charId]: initials.actionStamina[charId] }));
        setLocationOverrides(prev => ({ ...prev, [charId]: initials.location[charId] }));
    };

    const applyOverrides = () => {
        if (isReadOnly) return;

        const updatedHistories = { ...interactionData.interactionHistories };
        let changed = false;

        for (const p of interactionData.participants) {
            const charId = p.id;
            const hasChatChanged = chatStaminaOverrides[charId] !== undefined && chatStaminaOverrides[charId] !== initials.chatStamina[charId];
            const hasActionChanged = actionStaminaOverrides[charId] !== undefined && actionStaminaOverrides[charId] !== initials.actionStamina[charId];
            const hasLocChanged = locationOverrides[charId] !== undefined && locationOverrides[charId] !== initials.location[charId];

            const latest = findLatestMessage(interactionData, p);

            if (latest) {
                const { message, locationId } = latest;
                const locMsgs = updatedHistories[locationId] ? [...updatedHistories[locationId]] : [];
                const msgIdx = locMsgs.findIndex(m => m.id === message.id);

                const ensuredCurrentTools = message.currentTools
                    ? { ...message.currentTools }
                    : resolveInitialCurrentTools(p, interactionData.profile);

                const updatedMsg: HistoryMessage = {
                    ...message,
                    currentTools: ensuredCurrentTools,
                };
                let msgChanged = false;

                if (hasChatChanged) {
                    updatedMsg.remainingChatStamina = chatStaminaOverrides[charId];
                    msgChanged = true;
                }
                if (hasActionChanged) {
                    updatedMsg.remainingActionStamina = actionStaminaOverrides[charId];
                    msgChanged = true;
                }

                if (msgChanged && msgIdx !== -1) {
                    locMsgs[msgIdx] = updatedMsg;
                    updatedHistories[locationId] = locMsgs;
                    changed = true;
                }

                if (hasLocChanged && locationOverrides[charId] !== '') {
                    const newLocId = locationOverrides[charId] as string;
                    if (newLocId !== locationId) {
                        if (msgIdx !== -1) {
                            const oldLocMsgs = updatedHistories[locationId] ? [...updatedHistories[locationId]] : [];
                            const oldIdx = oldLocMsgs.findIndex(m => m.id === message.id);
                            if (oldIdx !== -1) {
                                oldLocMsgs[oldIdx] = { ...oldLocMsgs[oldIdx], isPresent: false };
                                updatedHistories[locationId] = oldLocMsgs;
                            }
                        }

                        const now = Date.now();
                        const newLocMsgs = updatedHistories[newLocId] ? [...updatedHistories[newLocId]] : [];
                        const moveMsg: InteractionMessage = {
                            id: uuidv4(),
                            messageType: 'interaction',
                            character: { ...p },
                            isPresent: true,
                            isConverged: newLocMsgs.length > 0,
                            timelineId: updatedMsg.timelineId,
                            characterExpression: updatedMsg.characterExpression,
                            remainingChatStamina: updatedMsg.remainingChatStamina,
                            remainingActionStamina: updatedMsg.remainingActionStamina,
                            knownCharacterNames: updatedMsg.knownCharacterNames
                                ? Object.fromEntries(
                                    Object.entries(updatedMsg.knownCharacterNames).map(([k, v]) => [k, { ...v }])
                                  )
                                : {},
                            ...(updatedMsg.physicalKeyIds !== undefined ? { physicalKeyIds: [...updatedMsg.physicalKeyIds] } : {}),
                            ...(updatedMsg.remoteKeyIds !== undefined ? { remoteKeyIds: [...updatedMsg.remoteKeyIds] } : {}),
                            characterClothingWearingStatuses: {
                                ...(updatedMsg.characterClothingWearingStatuses || initializeClothingWearingStatuses(p)),
                            },
                            currentTools: { ...ensuredCurrentTools },
                            inventory: updatedMsg.inventory ? { ...updatedMsg.inventory } : undefined,
                            activeToolActions: updatedMsg.activeToolActions ? { ...updatedMsg.activeToolActions } : undefined,
                            parentMessageId: message.id,
                            firstCreatedTimestamp: now,
                            lastUpdatedTimestamp: now,
                        };
                        newLocMsgs.push(moveMsg);
                        updatedHistories[newLocId] = newLocMsgs;
                        changed = true;
                    }
                }
            } else if (hasChatChanged || hasActionChanged || hasLocChanged) {
                const now = Date.now();
                const targetLocId = (hasLocChanged && locationOverrides[charId] !== '')
                    ? locationOverrides[charId] as string
                    : (initials.location[charId] !== '' ? initials.location[charId] as string : undefined);

                if (targetLocId) {
                    const maxChat = getEffectiveMaximumChatStamina(p, interactionData.profile);
                    const maxAction = getEffectiveMaximumActionStamina(p, interactionData.profile);
                    const newLocMsgs = updatedHistories[targetLocId] ? [...updatedHistories[targetLocId]] : [];

                    const initialPhysicalKeyIds = getCharacterPhysicalKeyIds(interactionData, p);
                    const initialRemoteKeyIds = getCharacterRemoteKeyIds(interactionData, p);

                    const baselineMsg: InteractionMessage = {
                        id: `init-${charId}-${now}`,
                        messageType: 'interaction',
                        character: { ...p },
                        isPresent: true,
                        isConverged: newLocMsgs.length > 0,
                        remainingChatStamina: hasChatChanged ? chatStaminaOverrides[charId] : maxChat,
                        remainingActionStamina: hasActionChanged ? actionStaminaOverrides[charId] : maxAction,
                        knownCharacterNames: p.knownCharacterNames
                            ? Object.fromEntries(
                                Object.entries(p.knownCharacterNames).map(([cId, names]) => [
                                    cId,
                                    Object.fromEntries(names.map(n => [n, true] as const)),
                                ])
                              )
                            : {},
                        ...(initialPhysicalKeyIds !== undefined ? { physicalKeyIds: [...initialPhysicalKeyIds] } : {}),
                        ...(initialRemoteKeyIds !== undefined ? { remoteKeyIds: [...initialRemoteKeyIds] } : {}),
                        characterClothingWearingStatuses: initializeClothingWearingStatuses(p),
                        currentTools: resolveInitialCurrentTools(p, interactionData.profile),
                        parentMessageId: null,
                        firstCreatedTimestamp: now,
                        lastUpdatedTimestamp: now,
                    };
                    newLocMsgs.push(baselineMsg);
                    updatedHistories[targetLocId] = newLocMsgs;
                    changed = true;
                }
            }
        }

        if (!changed) {
            onClose();
            return;
        }

        const totalMessages = Object.values(updatedHistories).reduce((acc, curr) => acc + curr.length, 0);

        const updated: InteractionData = {
            ...interactionData,
            interactionHistories: updatedHistories,
            numberOfMessages: totalMessages,
            lastUpdatedTimestamp: Date.now(),
        };

        onUpdateInteractionData(updated);
        onClose();
    };

    const getSelectedCharacter = (): Character | null => {
        if (!selectedCharId) return null;
        return interactionData.participants.find(p => p.id === selectedCharId) ?? null;
    };

    const handleSendCustomMessage = () => {
        if (isReadOnly) return;
        const char = getSelectedCharacter();
        if (!char || !customMessageText) return;
        onSendCustomMessage(char, customMessageText);
        setCustomMessageText('');
    };

    const handleInjectCustomMessage = () => {
        if (isReadOnly) return;
        const char = getSelectedCharacter();
        if (!char || !customMessageText) return;
        onInjectCustomMessage(char, customMessageText);
        setCustomMessageText('');
    };

    const handleForceFirstMessage = () => {
        if (isReadOnly) return;
        const char = getSelectedCharacter();
        if (!char) return;
        onForceFirstMessage(char);
    };

    const handleInjectFirstMessage = () => {
        if (isReadOnly) return;
        const char = getSelectedCharacter();
        if (!char) return;
        onInjectFirstMessage(char);
    };

    const locations = interactionData.locations ?? [];

    const participantOptions = useMemo<ReadonlyArray<DropdownOption<string>>>(
        () => [
            { value: '', label: 'Select character...' },
            ...interactionData.participants.map(p => ({ value: p.id, label: p.name })),
        ],
        [interactionData.participants]
    );

    const locationOptions = useMemo<ReadonlyArray<DropdownOption<string>>>(
        () => [
            { value: '', label: 'None' },
            ...locations.map(loc => ({ value: loc.id, label: loc.name })),
        ],
        [locations]
    );

    const filteredParticipants = useMemo(() => {
        const q = participantSearch.trim().toLowerCase();
        if (!q) return interactionData.participants;
        return interactionData.participants.filter(p => p.name.toLowerCase().includes(q));
    }, [interactionData.participants, participantSearch]);

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>Participant Control</h2>
                    <div className="editor-modal-actions">
                        <button type="button" className="editor-button editor-button-cancel" onClick={onClose}>
                            {isReadOnly ? 'Close' : 'Cancel'}
                        </button>
                    </div>
                </div>

                <div className="modal-body editor-modal-body">
                    {isReadOnly && (
                        <div style={{ background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', color: '#ef4444', padding: '8px 12px', borderRadius: '6px', fontSize: '0.75rem', marginBottom: '12px' }}>
                            🔒 Participant overrides and forced messages can only be applied by the host or an administrator.
                        </div>
                    )}

                    {/* ─── MESSAGE SECTION ─── */}
                    <div className="editor-section">
                        <span className="editor-section-title">Message</span>
                        <div className="entity-ref-hint">
                            Select a participant to send or inject messages. "Send" broadcasts the message and allows the story to continue. "Inject" silently inserts the message into chat history without triggering an AI response turn.
                        </div>

                        <div style={{ marginTop: '8px' }}>
                            <SelectDropdown
                                value={selectedCharId}
                                onChange={setSelectedCharId}
                                options={participantOptions}
                                disabled={isReadOnly}
                            />
                        </div>

                        <div className="participant-control-subsection">
                            <span className="participant-control-subsection-title">Current Message</span>
                            <textarea
                                value={customMessageText}
                                readOnly={isReadOnly}
                                onChange={e => setCustomMessageText(e.target.value)}
                                className="editor-textarea"
                                placeholder="Type the message content..."
                                rows={3}
                                disabled={isReadOnly}
                            />
                            <div className="participant-control-button-row">
                                <button
                                    type="button"
                                    className="editor-button editor-button-save"
                                    disabled={isReadOnly || !selectedCharId || !customMessageText}
                                    onClick={handleSendCustomMessage}
                                >
                                    Send Current Message
                                </button>
                                <button
                                    type="button"
                                    className="editor-button editor-button-cancel"
                                    disabled={isReadOnly || !selectedCharId || !customMessageText}
                                    onClick={handleInjectCustomMessage}
                                >
                                    Inject Current Message (Silent)
                                </button>
                            </div>
                        </div>

                        <div className="participant-control-subsection">
                            <span className="participant-control-subsection-title">First Message</span>
                            <div className="participant-control-button-row">
                                <button
                                    type="button"
                                    className="editor-button editor-button-save"
                                    disabled={isReadOnly || !selectedCharId}
                                    onClick={handleForceFirstMessage}
                                >
                                    Send First Message
                                </button>
                                <button
                                    type="button"
                                    className="editor-button editor-button-cancel"
                                    disabled={isReadOnly || !selectedCharId}
                                    onClick={handleInjectFirstMessage}
                                >
                                    Inject First Message (Silent)
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* ─── UNIFIED PARTICIPANT OVERRIDES SECTION ─── */}
                    <div className="editor-section">
                        <span className="editor-section-title">
                            Participant Status & Overrides ({interactionData.participants.length})
                        </span>
                        <div className="entity-ref-hint" style={{ marginBottom: '8px' }}>
                            Override each participant's remaining chat stamina, action stamina, and current location in one place. Changes apply to their latest message when you click "Apply Overrides".
                        </div>

                        {interactionData.participants.length > 3 && (
                            <input
                                type="text"
                                value={participantSearch}
                                readOnly={isReadOnly}
                                onChange={e => setParticipantSearch(e.target.value)}
                                className="editor-input"
                                placeholder="Search participants..."
                                style={{ marginBottom: '10px', fontSize: '0.75rem', padding: '6px 10px' }}
                                disabled={isReadOnly}
                            />
                        )}

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '340px', overflowY: 'auto', paddingRight: '2px' }}>
                            {filteredParticipants.map(p => {
                                const maxChat = getEffectiveMaximumChatStamina(p, interactionData.profile);
                                const maxAction = getEffectiveMaximumActionStamina(p, interactionData.profile);
                                const currentChat = chatStaminaOverrides[p.id] ?? maxChat;
                                const currentAction = actionStaminaOverrides[p.id] ?? maxAction;
                                const currentLoc = locationOverrides[p.id] === undefined ? '' : String(locationOverrides[p.id]);
                                const hasSpoken = !!findLatestMessage(interactionData, p);

                                const isModified =
                                    currentChat !== initials.chatStamina[p.id] ||
                                    currentAction !== initials.actionStamina[p.id] ||
                                    currentLoc !== (initials.location[p.id] ?? '');

                                return (
                                    <div
                                        key={p.id}
                                        style={{
                                            display: 'flex',
                                            flexDirection: 'column',
                                            gap: '8px',
                                            padding: '10px 12px',
                                            borderRadius: '8px',
                                            background: isModified ? 'rgba(99, 102, 241, 0.06)' : 'rgba(255, 255, 255, 0.03)',
                                            border: `1px solid ${isModified ? 'var(--accent-border)' : 'var(--border)'}`,
                                            transition: 'all 0.15s ease',
                                        }}
                                    >
                                        {/* Participant Header (Centered Name & Badges) */}
                                        <div style={{ position: 'relative', display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '22px' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', minWidth: 0, padding: '0 48px', textAlign: 'center' }}>
                                                <span style={{ fontSize: '0.8rem', fontWeight: 'bold', color: 'var(--text-h)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                    {p.name}
                                                </span>
                                                {!hasSpoken && (
                                                    <span style={{ fontSize: '0.55rem', padding: '1px 5px', borderRadius: '4px', background: 'rgba(255, 255, 255, 0.08)', color: 'rgba(255, 255, 255, 0.6)', flexShrink: 0 }}>
                                                        New
                                                    </span>
                                                )}
                                                {isModified && (
                                                    <span style={{ fontSize: '0.55rem', padding: '1px 5px', borderRadius: '4px', background: 'rgba(99, 102, 241, 0.2)', color: '#818cf8', flexShrink: 0 }}>
                                                        Modified
                                                    </span>
                                                )}
                                            </div>
                                            {!isReadOnly && isModified && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleResetParticipant(p.id)}
                                                    className="toolbar-button"
                                                    title="Reset to current values"
                                                    style={{ position: 'absolute', right: 0, fontSize: '0.6rem', padding: '2px 6px', height: 'auto' }}
                                                >
                                                    Reset
                                                </button>
                                            )}
                                        </div>

                                        {/* Controls Row: Chat Stamina | Action Stamina | Location */}
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))', gap: '8px', alignItems: 'end' }}>
                                            {/* Chat Stamina */}
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                                <label className="editor-label editor-label-small" style={{ margin: 0, fontSize: '0.65rem', opacity: 0.75 }}>
                                                    💬 Chat Stamina
                                                </label>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                    <input
                                                        type="number"
                                                        value={currentChat}
                                                        readOnly={isReadOnly}
                                                        onChange={e => handleChatStaminaChange(p.id, Number(e.target.value) || 0)}
                                                        className="editor-input participant-control-stamina-input"
                                                        style={{ width: '100%', minWidth: '60px', padding: '4px 6px', fontSize: '0.75rem' }}
                                                        min="0"
                                                        max={maxChat * 2}
                                                        step="1"
                                                        disabled={isReadOnly}
                                                    />
                                                    <span style={{ fontSize: '0.65rem', opacity: 0.5, whiteSpace: 'nowrap' }}>
                                                        / {maxChat}
                                                    </span>
                                                </div>
                                            </div>

                                            {/* Action Stamina */}
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                                <label className="editor-label editor-label-small" style={{ margin: 0, fontSize: '0.65rem', opacity: 0.75 }}>
                                                    ⚡ Action Stamina
                                                </label>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                    <input
                                                        type="number"
                                                        value={currentAction}
                                                        readOnly={isReadOnly}
                                                        onChange={e => handleActionStaminaChange(p.id, Number(e.target.value) || 0)}
                                                        className="editor-input participant-control-stamina-input"
                                                        style={{ width: '100%', minWidth: '60px', padding: '4px 6px', fontSize: '0.75rem' }}
                                                        min="0"
                                                        max={maxAction * 2}
                                                        step="1"
                                                        disabled={isReadOnly}
                                                    />
                                                    <span style={{ fontSize: '0.65rem', opacity: 0.5, whiteSpace: 'nowrap' }}>
                                                        / {maxAction}
                                                    </span>
                                                </div>
                                            </div>

                                            {/* Location */}
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                                <label className="editor-label editor-label-small" style={{ margin: 0, fontSize: '0.65rem', opacity: 0.75 }}>
                                                    📍 Location
                                                </label>
                                                <SelectDropdown
                                                    value={currentLoc}
                                                    onChange={val => handleLocationChange(p.id, val)}
                                                    options={locationOptions}
                                                    disabled={isReadOnly}
                                                    style={{ width: '100%', padding: '4px 8px', fontSize: '0.75rem' }}
                                                />
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}

                            {filteredParticipants.length === 0 && (
                                <div style={{ fontSize: '0.7rem', opacity: 0.5, fontStyle: 'italic', textAlign: 'center', padding: '12px 0' }}>
                                    No participants match "{participantSearch}".
                                </div>
                            )}
                        </div>
                    </div>

                    <button
                        type="button"
                        className="editor-button editor-button-save participant-control-apply-button"
                        disabled={isReadOnly}
                        onClick={applyOverrides}
                    >
                        Apply Overrides
                    </button>
                </div>
            </div>
        </div>
    );
}