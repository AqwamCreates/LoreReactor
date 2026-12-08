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

    const handleChatStaminaChange = (charId: string, value: number) => {
        setChatStaminaOverrides(prev => ({ ...prev, [charId]: value }));
    };

    const handleActionStaminaChange = (charId: string, value: number) => {
        setActionStaminaOverrides(prev => ({ ...prev, [charId]: value }));
    };

    const handleLocationChange = (charId: string, value: string) => {
        setLocationOverrides(prev => ({ ...prev, [charId]: value }));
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

    return (
        <div className="modal-overlay">
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>Participant Control</h2>
                    <div className="editor-modal-actions">
                        <button type="button" className="editor-button editor-button-cancel" onClick={onClose}>Cancel</button>
                    </div>
                </div>

                <div className="modal-body editor-modal-body">
                    {isReadOnly && (
                        <div style={{ background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', color: '#ef4444', padding: '8px 12px', borderRadius: '6px', fontSize: '0.75rem', marginBottom: '12px' }}>
                            🔒 Participant overrides and forced messages can only be applied by the host or an administrator.
                        </div>
                    )}

                    <div className="editor-section">
                        <span className="editor-section-title">Message</span>
                        <div className="entity-ref-hint">
                            Select a participant to send or inject messages. "Send" broadcasts the message and allows the story to continue. "Inject" silently inserts the message into chat history without triggering an AI response turn.
                        </div>

                        <select
                            value={selectedCharId}
                            onChange={e => setSelectedCharId(e.target.value)}
                            className="editor-select"
                            style={{ marginTop: '8px' }}
                            disabled={isReadOnly}
                        >
                            <option value="">Select character...</option>
                            {interactionData.participants.map(p => (
                                <option key={p.id} value={p.id}>
                                    {p.name}
                                </option>
                            ))}
                        </select>

                        <div className="participant-control-subsection">
                            <span className="participant-control-subsection-title">Current Message</span>
                            <textarea
                                value={customMessageText}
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

                    <div className="editor-section">
                        <span className="editor-section-title">Chat Stamina</span>
                        <div className="entity-ref-hint">
                            Override remaining chat stamina for each participant. Higher values allow more paragraphs per turn. Applies to the latest message from each character.
                        </div>

                        <div className="participant-control-stamina-list">
                            {interactionData.participants.map(p => {
                                const maxStamina = getEffectiveMaximumChatStamina(p, interactionData.profile);
                                const current = chatStaminaOverrides[p.id] ?? maxStamina;
                                const hasSpoken = !!findLatestMessage(interactionData, p);

                                return (
                                    <div key={p.id} className="participant-control-stamina-row">
                                        <span className="participant-control-stamina-name">
                                            {p.name} {!hasSpoken && <span style={{ fontSize: '0.65rem', opacity: 0.5 }}>(New)</span>}
                                        </span>
                                        <div className="participant-control-stamina-input-group">
                                            <label className="participant-control-stamina-label">Stamina:</label>
                                            <input
                                                type="number"
                                                value={current}
                                                onChange={e => handleChatStaminaChange(p.id, Number(e.target.value) || 0)}
                                                className="editor-input participant-control-stamina-input"
                                                min="0"
                                                max={maxStamina * 2}
                                                step="1"
                                                disabled={isReadOnly}
                                            />
                                            <span className="participant-control-stamina-max">/ {maxStamina}</span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    <div className="editor-section">
                        <span className="editor-section-title">Action Stamina</span>
                        <div className="entity-ref-hint">
                            Override remaining action stamina for each participant. Controls how many silent actions (movement, non-chat interactions) they can perform before needing rest. Applies to the latest message from each character.
                        </div>

                        <div className="participant-control-stamina-list">
                            {interactionData.participants.map(p => {
                                const maxActionStamina = getEffectiveMaximumActionStamina(p, interactionData.profile);
                                const current = actionStaminaOverrides[p.id] ?? maxActionStamina;
                                const hasSpoken = !!findLatestMessage(interactionData, p);

                                return (
                                    <div key={p.id} className="participant-control-stamina-row">
                                        <span className="participant-control-stamina-name">
                                            {p.name} {!hasSpoken && <span style={{ fontSize: '0.65rem', opacity: 0.5 }}>(New)</span>}
                                        </span>
                                        <div className="participant-control-stamina-input-group">
                                            <label className="participant-control-stamina-label">Stamina:</label>
                                            <input
                                                type="number"
                                                value={current}
                                                onChange={e => handleActionStaminaChange(p.id, Number(e.target.value) || 0)}
                                                className="editor-input participant-control-stamina-input"
                                                min="0"
                                                max={maxActionStamina * 2}
                                                step="1"
                                                disabled={isReadOnly}
                                            />
                                            <span className="participant-control-stamina-max">/ {maxActionStamina}</span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    <div className="editor-section">
                        <span className="editor-section-title">Location</span>
                        <div className="entity-ref-hint">
                            Override the current location for each participant. This routes their presence to the correct spatial bucket, controlling which location context is active for them.
                        </div>

                        <div className="participant-control-stamina-list">
                            {interactionData.participants.map(p => {
                                const currentLoc = locationOverrides[p.id];

                                return (
                                    <div key={p.id} className="participant-control-stamina-row">
                                        <span className="participant-control-stamina-name">{p.name}</span>
                                        <div className="participant-control-stamina-input-group">
                                            <label className="participant-control-stamina-label">Location:</label>
                                            <select
                                                value={currentLoc === undefined ? '' : String(currentLoc)}
                                                onChange={e => handleLocationChange(p.id, e.target.value)}
                                                className="editor-select participant-control-stamina-input"
                                                style={{ minWidth: '140px' }}
                                                disabled={isReadOnly}
                                            >
                                                <option value="">None</option>
                                                {locations.map((loc) => (
                                                    <option key={loc.id} value={loc.id}>{loc.name}</option>
                                                ))}
                                            </select>
                                        </div>
                                    </div>
                                );
                            })}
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