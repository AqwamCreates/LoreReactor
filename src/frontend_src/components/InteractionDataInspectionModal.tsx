// src/frontend_src/components/InteractionDataInspectionModal.tsx

import type React from 'react';
import { useMemo, useEffect, useState, useCallback, useRef } from 'react';
import type { InteractionData, Location, Character, HistoryMessage } from '../types';
import { getCharacterImageUrlWithFallBack } from '../storages/serverStorage';
import { getCurrentLocation } from '../utilities/locationLogic';
import {
    ReactFlow,
    Background,
    Controls,
    Handle,
    Position,
    ConnectionMode,
    type Node,
    type Edge,
    type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import '../main.css';

interface InteractionDataInspectionModalProps {
    isReadOnly?: boolean;
    onClose: () => void;
    inspectionStack: InteractionData[];
    onInspectingParentInteractionData: (parentId: string) => Promise<InteractionData>;
    onSaveInteractionData?: (data: InteractionData) => Promise<void> | void;
}

// ─── Custom Location Node ────────────────────────────────────────────

interface LocationNodeData extends Record<string, unknown> {
    name: string;
    isCurrent: boolean;
    hasParticipants: boolean;
    isReachable: boolean;
    participants: { name: string; index: number }[];
}

const HANDLE_STYLE: React.CSSProperties = {
    background: '#f59e0b',
    width: '10px',
    height: '10px',
    border: '2px solid var(--social-bg, #1a1a2e)',
};

function LocationNode({ data }: NodeProps<Node<LocationNodeData>>) {
    const { name, isCurrent, hasParticipants, isReachable, participants } = data;

    let borderColor: string;
    let bgColor: string;
    let textColor: string;
    let opacity: number;
    let boxShadow: string | undefined;

    if (isCurrent) {
        borderColor = '#4ade80';
        bgColor = 'rgba(74, 222, 128, 0.15)';
        textColor = '#4ade80';
        opacity = 1;
        boxShadow = '0 0 16px rgba(74, 222, 128, 0.4), inset 0 0 8px rgba(74, 222, 128, 0.1)';
    } else if (hasParticipants) {
        borderColor = '#f59e0b';
        bgColor = 'rgba(245, 158, 11, 0.12)';
        textColor = '#fbbf24';
        opacity = 1;
        boxShadow = '0 0 10px rgba(245, 158, 11, 0.3)';
    } else if (isReachable) {
        borderColor = 'rgba(96, 165, 250, 0.6)';
        bgColor = 'rgba(96, 165, 250, 0.08)';
        textColor = '#93c5fd';
        opacity = 0.9;
        boxShadow = '0 0 6px rgba(96, 165, 250, 0.15)';
    } else {
        borderColor = 'rgba(255, 255, 255, 0.1)';
        bgColor = 'rgba(255, 255, 255, 0.03)';
        textColor = 'rgba(255, 255, 255, 0.5)';
        opacity = 0.45;
        boxShadow = undefined;
    }

    return (
        <div style={{
            border: `2px solid ${borderColor}`,
            background: bgColor,
            borderRadius: '10px',
            padding: '10px 14px',
            minWidth: '140px',
            maxWidth: '200px',
            opacity,
            boxShadow,
            transition: 'all 0.3s ease',
            textAlign: 'center',
            overflow: 'visible',
        }}>
            <Handle type="source" position={Position.Top} id="top" style={HANDLE_STYLE} />
            <Handle type="source" position={Position.Right} id="right" style={HANDLE_STYLE} />
            <Handle type="source" position={Position.Bottom} id="bottom" style={HANDLE_STYLE} />
            <Handle type="source" position={Position.Left} id="left" style={HANDLE_STYLE} />

            <div style={{
                fontWeight: 'bold',
                fontSize: '0.78rem',
                color: textColor,
                marginBottom: participants.length > 0 ? '6px' : 0,
                lineHeight: 1.3,
            }}>
                {name}
            </div>

            {participants.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    {participants.map(pp => (
                        <span key={`${pp.name}-${pp.index}`} style={{
                            fontSize: '0.6rem',
                            padding: '2px 6px',
                            background: hasParticipants ? 'rgba(245, 158, 11, 0.15)' : 'rgba(255,255,255,0.08)',
                            borderRadius: '4px',
                            color: hasParticipants ? '#fde68a' : 'rgba(255,255,255,0.7)',
                        }}>
                            {pp.name} [{pp.index + 1}]
                        </span>
                    ))}
                </div>
            )}
        </div>
    );
}

const nodeTypes = { locationNode: LocationNode };

// ─── Helpers ─────────────────────────────────────────────────────────

function getRelativeTime(timestamp: number): string {
    const diff = Date.now() - timestamp;
    const seconds = Math.floor(diff / 1000);
    if (seconds < 60) return 'just now';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 30) return `${days}d ago`;
    return new Date(timestamp).toLocaleDateString();
}

function haversineDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 +
              Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
              Math.sin(dLon / 2) ** 2;
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
}

function getLocationDistanceKm(locA: Location, locB: Location): number | null {
    const explicitAB = locA.locationIdDistances?.[locB.id];
    if (explicitAB !== undefined) return explicitAB;

    const explicitBA = locB.locationIdDistances?.[locA.id];
    if (explicitBA !== undefined) return explicitBA;

    if (locA.latitude != null && locA.longitude != null &&
        locB.latitude != null && locB.longitude != null) {
        return haversineDistanceKm(locA.latitude, locA.longitude, locB.latitude, locB.longitude);
    }

    return null;
}

// ✅ Concurrent fetching + Latest Expression Resolution
function useCharacterPortraits(characters: Character[], interactionData: InteractionData | null): Map<string, string | null> {
    const characterIdsKey = useMemo(() => characters.map(c => c.id).sort().join(','), [characters]);

    const [portraits, setPortraits] = useState<Map<string, string | null>>(() => new Map());
    const [prevCharacterIdsKey, setPrevCharacterIdsKey] = useState(characterIdsKey);

    if (characterIdsKey !== prevCharacterIdsKey) {
        setPrevCharacterIdsKey(characterIdsKey);
        if (!characterIdsKey) {
            setPortraits(new Map());
        }
    }

    useEffect(() => {
        let cancelled = false;
        if (!characterIdsKey) {
            return;
        }

        (async () => {
            // Fetch ALL portraits concurrently using Promise.all
            const results = await Promise.all(
                characters.map(async (c) => {
                    let expression = 'neutral';
                    
                    // Find the globally latest message for this character to extract their current expression
                    if (interactionData?.interactionHistories) {
                        let latestMsg: HistoryMessage | undefined;
                        let maxTime = -1;
                        for (const messages of Object.values(interactionData.interactionHistories)) {
                            for (let i = messages.length - 1; i >= 0; i--) {
                                const msg = messages[i];
                                if (msg.character.id === c.id && msg.firstCreatedTimestamp > maxTime) {
                                    maxTime = msg.firstCreatedTimestamp;
                                    latestMsg = msg;
                                }
                            }
                        }
                        if (latestMsg?.characterExpression) {
                            expression = latestMsg.characterExpression;
                        }
                    }
                    
                    // Resolve the specific image filename for the expression
                    const filename = c.images?.[expression] || c.images?.neutral || (c.images ? Object.values(c.images)[0] : undefined);
                    let url: string | null;
                    
                    try {
                        url = await getCharacterImageUrlWithFallBack(c.id, filename);
                    } catch {
                        url = null;
                    }
                    return { id: c.id, url };
                })
            );
            
            if (!cancelled) {
                const resolved = new Map<string, string | null>();
                for (const res of results) {
                    resolved.set(res.id, res.url);
                }
                setPortraits(resolved);
            }
        })();

        return () => { cancelled = true; };
    }, [characterIdsKey, interactionData, characters]);

    return portraits;
}

// ─── Component ───────────────────────────────────────────────────────

export function InteractionDataInspectionModal({
    isReadOnly = false,
    onClose,
    inspectionStack,
    onInspectingParentInteractionData,
    onSaveInteractionData,
}: InteractionDataInspectionModalProps) {
    const effectiveReadOnly = isReadOnly || !onSaveInteractionData;

    const [initializedFromStack, setInitializedFromStack] = useState<InteractionData[] | null>(null);
    const [userNavStack, setUserNavStack] = useState<InteractionData[]>([]);
    const [sessionIdCopied, setSessionIdCopied] = useState(false);

    const internalStack = useMemo(() => {
        if (initializedFromStack !== inspectionStack) {
            return inspectionStack.length > 0 ? [...inspectionStack] : [];
        }
        if (userNavStack.length > 0) return userNavStack;
        return inspectionStack.length > 0 ? [...inspectionStack] : [];
    }, [inspectionStack, initializedFromStack, userNavStack]);

    if (initializedFromStack !== inspectionStack) {
        setInitializedFromStack(inspectionStack);
        setUserNavStack([]);
    }

    const baseChat = internalStack[0] ?? null;
    const baseChatId = baseChat?.id ?? null;

    // ─── Local Editing States (Adjusted during render when baseChat changes) ───
    const [prevBaseChatId, setPrevBaseChatId] = useState<string | null>(baseChatId);
    const [localChat, setLocalChat] = useState<InteractionData | null>(() => 
        baseChat ? JSON.parse(JSON.stringify(baseChat)) : null
    );
    const [isDirty, setIsDirty] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [isEditingName, setIsEditingName] = useState(false);
    const [editedName, setEditedName] = useState<string>(() => baseChat?.name || '');
    const [draggedParticipantIndex, setDraggedParticipantIndex] = useState<number | null>(null);
    const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
    const nameInputRef = useRef<HTMLInputElement>(null);

    if (baseChatId !== prevBaseChatId) {
        setPrevBaseChatId(baseChatId);
        setLocalChat(baseChat ? JSON.parse(JSON.stringify(baseChat)) : null);
        setEditedName(baseChat?.name || '');
        setIsDirty(false);
        setIsEditingName(false);
    }

    useEffect(() => {
        if (isEditingName && !effectiveReadOnly) {
            nameInputRef.current?.focus();
            nameInputRef.current?.select();
        }
    }, [isEditingName, effectiveReadOnly]);

    const chat = localChat ?? baseChat;
    const canGoBack = internalStack.length > 1;

    const protagonistIds = useMemo(() => new Set(chat?.protagonistIds || []), [chat]);
    const protagonists = useMemo(() => {
        if (!chat?.protagonistIds || !chat.participants) return [];
        return chat.protagonistIds
            .map(id => chat.participants.find(p => p.id === id))
            .filter((c): c is Character => !!c);
    }, [chat]);
    
    const participants = useMemo(() => chat?.participants || [], [chat]);
    const locations = chat?.locations || [];
    const transports = chat?.transports || [];
    const events = chat?.events || [];
    const audioTracks = chat?.audioTracks || [];
    const contexts = chat?.contexts || [];
    const hasLocations = locations.length > 0;
    const hasTransports = transports.length > 0;
    const hasEvents = events.length > 0;
    const hasContexts = contexts.length > 0;
    const hasAudioTracks = audioTracks.length > 0;
    const parentName = canGoBack ? internalStack[1]?.name : undefined;

    const messageCount = useMemo(() => {
        if (!chat?.interactionHistories) return 0;
        return Object.values(chat.interactionHistories).reduce((sum, msgs) => sum + msgs.length, 0);
    }, [chat]);

    const allVisibleCharacters = useMemo(() => {
        const map = new Map<string, Character>();
        for (const p of protagonists) map.set(p.id, p);
        for (const p of participants) map.set(p.id, p);
        return Array.from(map.values());
    }, [protagonists, participants]);

    // Pass `chat` to resolve latest expressions
    const portraits = useCharacterPortraits(allVisibleCharacters, chat);

    // ─── Save Handlers ───
    const handleSaveChanges = useCallback(async () => {
        if (effectiveReadOnly || !localChat) return;
        setIsSaving(true);
        try {
            if (onSaveInteractionData) {
                await onSaveInteractionData(localChat);
            }
            setIsDirty(false);
        } catch (err) {
            console.error('Failed to save interaction data:', err);
        } finally {
            setIsSaving(false);
        }
    }, [effectiveReadOnly, localChat, onSaveInteractionData]);

    const handleConfirmNameChange = useCallback(() => {
        if (effectiveReadOnly || !editedName.trim() || !localChat) {
            setIsEditingName(false);
            return;
        }
        setLocalChat(prev => prev ? { ...prev, name: editedName.trim(), lastUpdatedTimestamp: Date.now() } : null);
        setIsDirty(true);
        setIsEditingName(false);
    }, [effectiveReadOnly, editedName, localChat]);

    const handleCancelNameChange = useCallback(() => {
        setEditedName(localChat?.name || '');
        setIsEditingName(false);
    }, [localChat]);

    // ─── Participant Reordering & Toggles ───
    const handleDragStart = useCallback((e: React.DragEvent, index: number) => {
        if (effectiveReadOnly) return;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', index.toString());
        setDraggedParticipantIndex(index);
    }, [effectiveReadOnly]);

    const handleDragOver = useCallback((e: React.DragEvent, index: number) => {
        if (effectiveReadOnly) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (dragOverIndex !== index) {
            setDragOverIndex(index);
        }
    }, [effectiveReadOnly, dragOverIndex]);

    const handleDrop = useCallback((e: React.DragEvent, targetIndex: number) => {
        if (effectiveReadOnly) return;
        e.preventDefault();
        setDragOverIndex(null);
        if (draggedParticipantIndex === null || draggedParticipantIndex === targetIndex || !localChat) {
            setDraggedParticipantIndex(null);
            return;
        }

        const updatedParticipants = [...(localChat.participants || [])];
        const [moved] = updatedParticipants.splice(draggedParticipantIndex, 1);
        updatedParticipants.splice(targetIndex, 0, moved);

        setLocalChat({
            ...localChat,
            participants: updatedParticipants,
            lastUpdatedTimestamp: Date.now(),
        });
        setIsDirty(true);
        setDraggedParticipantIndex(null);
    }, [effectiveReadOnly, draggedParticipantIndex, localChat]);

    const handleDragEnd = useCallback(() => {
        setDraggedParticipantIndex(null);
        setDragOverIndex(null);
    }, []);

    const handleToggleProtagonist = useCallback((character: Character) => {
        if (effectiveReadOnly || !localChat) return;
        const currentProtagIds = localChat.protagonistIds || [];
        const isCurrentlyProtag = currentProtagIds.includes(character.id);

        let newProtagIds: string[];
        if (isCurrentlyProtag) {
            newProtagIds = currentProtagIds.filter(id => id !== character.id);
        } else {
            newProtagIds = [...currentProtagIds, character.id];
        }

        setLocalChat({
            ...localChat,
            protagonistIds: newProtagIds,
            lastUpdatedTimestamp: Date.now(),
        });
        setIsDirty(true);
    }, [effectiveReadOnly, localChat]);

    const handleRemoveParticipant = useCallback((characterId: string) => {
        if (effectiveReadOnly || !localChat) return;
        setLocalChat({
            ...localChat,
            participants: (localChat.participants || []).filter(p => p.id !== characterId),
            protagonistIds: (localChat.protagonistIds || []).filter(id => id !== characterId),
            lastUpdatedTimestamp: Date.now(),
        });
        setIsDirty(true);
    }, [effectiveReadOnly, localChat]);

    const handleBack = useCallback(() => {
        setUserNavStack(prev => prev.slice(1));
    }, []);

    const handleNavigateToParent = useCallback(async () => {
        const current = internalStack[0];
        if (!current?.parentInteractionDataId) return;
        try {
            const parentData = await onInspectingParentInteractionData(current.parentInteractionDataId);
            setUserNavStack(prev => [parentData, ...prev]);
        } catch {
            // Parent data unavailable
        }
    }, [internalStack, onInspectingParentInteractionData]);

    const handleCopySessionId = useCallback(() => {
        if (!chat?.id) return;
        navigator.clipboard.writeText(chat.id).then(() => {
            setSessionIdCopied(true);
            setTimeout(() => setSessionIdCopied(false), 2000);
        }).catch(() => {});
    }, [chat]);

    // ─── Flow Graph Computation (Read-Only Layout) ───
    const { nodes, edges } = useMemo(() => {
        if (!chat || !chat.locations || chat.locations.length === 0) {
            return { nodes: [] as Node[], edges: [] as Edge[] };
        }

        let currentLoc: Location | undefined;
        if (protagonists.length > 0) {
            currentLoc = getCurrentLocation(chat, protagonists[0]);
        }
        if (!currentLoc) {
            let maxTime = -1;
            for (const [locId, messages] of Object.entries(chat.interactionHistories || {})) {
                for (const msg of messages) {
                    if (msg.firstCreatedTimestamp > maxTime) {
                        maxTime = msg.firstCreatedTimestamp;
                        currentLoc = chat.locations?.find(l => l.id === locId);
                    }
                }
            }
        }

        const parts = chat.participants || [];

        const locParticipants = new Map<string, { name: string; index: number }[]>();
        for (const loc of chat.locations) {
            locParticipants.set(loc.id, []);
        }
        for (let i = 0; i < parts.length; i++) {
            const pLoc = getCurrentLocation(chat, parts[i]);
            if (pLoc && locParticipants.has(pLoc.id)) {
                locParticipants.get(pLoc.id)!.push({ name: parts[i].name, index: i });
            }
        }

        const locIndexMap = new Map<string, number>();
        chat.locations.forEach((loc, idx) => locIndexMap.set(loc.id, idx));

        const centerX = 400;
        const centerY = 300;
        const positions: { x: number; y: number }[] = chat.locations.map((loc, idx) => {
            if (currentLoc && loc.id === currentLoc.id) {
                return { x: centerX, y: centerY };
            }
            const angle = (idx / chat.locations.length) * Math.PI * 2;
            const radius = 200;
            return { x: centerX + Math.cos(angle) * radius, y: centerY + Math.sin(angle) * radius };
        });

        const anchorIdx = currentLoc ? locIndexMap.get(currentLoc.id) : undefined;

        const ITERATIONS = 80;
        for (let iter = 0; iter < ITERATIONS; iter++) {
            for (let i = 0; i < chat.locations.length; i++) {
                for (let j = i + 1; j < chat.locations.length; j++) {
                    const distKm = getLocationDistanceKm(chat.locations[i], chat.locations[j]);
                    if (distKm === null) continue;

                    const dx = positions[j].x - positions[i].x;
                    const dy = positions[j].y - positions[i].y;
                    const currentDist = Math.sqrt(dx * dx + dy * dy);
                    const targetDist = Math.min(distKm * 3, 200 * 3);

                    if (currentDist < 0.1) continue;

                    const force = (targetDist - currentDist) / currentDist;
                    const step = force * 0.15;

                    const isAnchoredI = i === anchorIdx;
                    const isAnchoredJ = j === anchorIdx;
                    const moveI = isAnchoredI ? 0.05 : 0.5;
                    const moveJ = isAnchoredJ ? 0.05 : 0.5;

                    positions[i].x -= dx * step * moveI;
                    positions[i].y -= dy * step * moveI;
                    positions[j].x += dx * step * moveJ;
                    positions[j].y += dy * step * moveJ;
                }
            }

            for (let i = 0; i < chat.locations.length; i++) {
                for (let j = i + 1; j < chat.locations.length; j++) {
                    const dx = positions[j].x - positions[i].x;
                    const dy = positions[j].y - positions[i].y;
                    const dist = Math.sqrt(dx * dx + dy * dy);
                    const minSep = 160;
                    if (dist < minSep && dist > 0.1) {
                        const push = (minSep - dist) / dist * 0.3;
                        const isAnchoredI = i === anchorIdx;
                        const isAnchoredJ = j === anchorIdx;
                        const moveI = isAnchoredI ? 0.02 : 0.3;
                        const moveJ = isAnchoredJ ? 0.02 : 0.3;
                        positions[i].x -= dx * push * moveI;
                        positions[i].y -= dy * push * moveI;
                        positions[j].x += dx * push * moveJ;
                        positions[j].y += dy * push * moveJ;
                    }
                }
            }
        }

        const graphNodes: Node<LocationNodeData>[] = chat.locations.map((loc, idx) => {
            const isCurrent = currentLoc?.id === loc.id;
            const locParts = locParticipants.get(loc.id) || [];
            const hasParticipants = locParts.length > 0;
            const isReachable = !isCurrent && !hasParticipants && !!currentLoc &&
                !!loc.locationIdBindings && loc.locationIdBindings.includes(currentLoc.id);

            return {
                id: loc.id,
                type: 'locationNode',
                position: positions[idx],
                data: {
                    name: loc.name,
                    isCurrent,
                    hasParticipants,
                    isReachable,
                    participants: locParts,
                },
            };
        });

        const graphEdges: Edge[] = [];
        let edgeIdx = 0;
        for (const loc of chat.locations) {
            if (loc.locationIdBindings) {
                const isSourceActive = loc.id === currentLoc?.id || (locParticipants.get(loc.id)?.length ?? 0) > 0;
                for (const boundId of loc.locationIdBindings) {
                    const boundLoc = chat.locations.find(l => l.id === boundId);
                    if (!boundLoc) continue;

                    const distKm = getLocationDistanceKm(loc, boundLoc);
                    const label = distKm !== null ? `${Math.round(distKm)}km` : undefined;

                    graphEdges.push({
                        id: `e-${edgeIdx++}`,
                        source: loc.id,
                        target: boundId,
                        type: 'smoothstep',
                        animated: isSourceActive,
                        label,
                        labelStyle: {
                            fontSize: '0.55rem',
                            fill: isSourceActive ? '#fbbf24' : 'rgba(255,255,255,0.4)',
                            fontWeight: 500,
                        },
                        labelBgStyle: {
                            fill: 'var(--social-bg, #1a1a2e)',
                            fillOpacity: 0.8,
                            rx: 4, ry: 4,
                        },
                        labelBgPadding: [4, 2] as [number, number],
                        style: {
                            stroke: isSourceActive ? '#f59e0b' : 'rgba(255, 255, 255, 0.12)',
                            strokeWidth: isSourceActive ? 2 : 1,
                            opacity: isSourceActive ? 0.9 : 0.3,
                        },
                    });
                }
            }
        }

        return { nodes: graphNodes, edges: graphEdges };
    }, [chat, protagonists]);

    const occupiedLocations = useMemo(() => {
        if (!chat || !hasLocations) return [];
        const occupiedMap = new Map<string, { location: Location; participants: { name: string; index: number; portraitUrl: string | null }[] }>();
        for (let i = 0; i < participants.length; i++) {
            const pLoc = getCurrentLocation(chat, participants[i]);
            if (!pLoc) continue;
            if (!occupiedMap.has(pLoc.id)) {
                occupiedMap.set(pLoc.id, { location: pLoc, participants: [] });
            }
            occupiedMap.get(pLoc.id)!.participants.push({
                name: participants[i].name,
                index: i,
                portraitUrl: portraits.get(participants[i].id) ?? null,
            });
        }
        return Array.from(occupiedMap.values());
    }, [chat, hasLocations, participants, portraits]);

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()} style={{ maxWidth: '750px', maxHeight: '92vh' }}>
                
                {/* ─── Modal Header ─── */}
                <div className="modal-header" style={{ alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1, minWidth: 0, marginRight: '10px' }}>
                        {isEditingName && !effectiveReadOnly ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flex: 1 }}>
                                <input
                                    ref={nameInputRef}
                                    type="text"
                                    value={editedName}
                                    readOnly={effectiveReadOnly}
                                    disabled={effectiveReadOnly || isSaving}
                                    onChange={e => setEditedName(e.target.value)}
                                    onKeyDown={e => {
                                        if (e.key === 'Enter') handleConfirmNameChange();
                                        if (e.key === 'Escape') handleCancelNameChange();
                                    }}
                                    className="modal-search-input"
                                    style={{ fontSize: '1.1rem', fontWeight: 'bold', padding: '4px 8px', height: '32px' }}
                                />
                                <button type="button" onClick={handleConfirmNameChange} className="toolbar-button" title="Save name" disabled={effectiveReadOnly || isSaving}>✓</button>
                                <button type="button" onClick={handleCancelNameChange} className="toolbar-button" title="Cancel" disabled={isSaving}>✕</button>
                            </div>
                        ) : (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', overflow: 'hidden', minWidth: 0 }}>
                                <h2
                                    style={{
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                        margin: 0,
                                        cursor: effectiveReadOnly ? 'default' : 'pointer',
                                    }}
                                    onClick={() => !effectiveReadOnly && setIsEditingName(true)}
                                    title={effectiveReadOnly ? undefined : 'Click to rename'}
                                >
                                    {chat?.name || 'Untitled Session'}
                                </h2>
                                {!effectiveReadOnly && (
                                    <button
                                        type="button"
                                        onClick={() => setIsEditingName(true)}
                                        className="manager-item-button"
                                        title="Rename chat"
                                        style={{ padding: '2px 4px', fontSize: '0.8rem', background: 'none', border: 'none', cursor: 'pointer' }}
                                    >
                                        ✏️
                                    </button>
                                )}
                            </div>
                        )}
                    </div>

                    <div className="editor-modal-actions" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        {!effectiveReadOnly && isDirty && (
                            <button
                                type="button"
                                className="create-new-button"
                                onClick={handleSaveChanges}
                                disabled={isSaving || effectiveReadOnly}
                                style={{
                                    fontSize: '0.75rem',
                                    padding: '5px 12px',
                                    background: 'var(--accent, #3b82f6)',
                                    color: '#fff',
                                    fontWeight: 'bold',
                                    borderRadius: '4px',
                                    boxShadow: '0 0 10px rgba(59, 130, 246, 0.4)',
                                }}
                            >
                                {isSaving ? 'Saving...' : '💾 Save Changes'}
                            </button>
                        )}
                        {canGoBack && (
                            <button
                                type="button"
                                className="editor-button editor-button-cancel"
                                onClick={handleBack}
                                style={{ fontSize: '0.7rem', padding: '4px 8px', minHeight: '28px' }}
                            >
                                ← Back
                            </button>
                        )}
                        <button type="button" className="editor-button editor-button-cancel" onClick={onClose}>Close</button>
                    </div>
                </div>

                {/* ─── Modal Body ─── */}
                <div className="modal-body editor-modal-body" style={{ overflowY: 'auto' }}>
                    {chat && (
                        <>
                            {/* Session ID */}
                            <div className="editor-section" style={{ borderBottom: '1px solid var(--border)', paddingBottom: '12px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <div style={{ fontSize: '0.65rem', opacity: 0.7, flexShrink: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, minWidth: 0, textAlign: 'left' }}>
                                        🔗 Session ID: {chat.id}
                                    </div>
                                    <button
                                        type="button"
                                        onClick={handleCopySessionId}
                                        className="toolbar-button"
                                        title="Copy Session ID"
                                        style={{ fontSize: '0.65rem', padding: '3px 8px', flexShrink: 0 }}
                                    >
                                        {sessionIdCopied ? '✅ Copied' : '📋 Copy'}
                                    </button>
                                </div>
                            </div>

                            {/* Stats */}
                            <div className="editor-section" style={{ borderBottom: '1px solid var(--border)', paddingBottom: '12px' }}>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', fontSize: '0.65rem', opacity: 0.7 }}>
                                    <span>💬 {messageCount} message{messageCount !== 1 ? 's' : ''}</span>
                                    <span>🕐 Last active: {getRelativeTime(chat.lastUpdatedTimestamp)}</span>
                                    {chat.profile && <span>👤 profile: {chat.profile.name}</span>}
                                    {chat.parentInteractionDataId && (
                                        <button
                                            type="button"
                                            onClick={handleNavigateToParent}
                                            style={{
                                                background: 'none', border: 'none', cursor: 'pointer',
                                                fontSize: '0.65rem', opacity: 0.7, color: 'var(--accent)',
                                                padding: 0, textDecoration: 'underline',
                                            }}
                                        >
                                            🌿 Branching Timeline From {parentName || 'Unknown'}
                                        </button>
                                    )}
                                </div>
                            </div>

                            {/* Participants */}
                            {participants.length > 0 && (
                                <div className="editor-section">
                                    <span className="editor-section-title">Participants ({participants.length})</span>
                                    <div style={{ display: 'flex', gap: '8px', overflowX: 'auto', padding: '4px 0' }}>
                                        {participants.map((p, i) => {
                                            const isProtag = protagonistIds.has(p.id);
                                            const pLoc = hasLocations ? getCurrentLocation(chat, p) : undefined;
                                            const portraitUrl = portraits.get(p.id) ?? null;
                                            const isBeingDragged = draggedParticipantIndex === i;
                                            const isDragOver = dragOverIndex === i;

                                            return (
                                                <div
                                                    key={p.id}
                                                    draggable={!effectiveReadOnly}
                                                    onDragStart={e => handleDragStart(e, i)}
                                                    onDragOver={e => handleDragOver(e, i)}
                                                    onDrop={e => handleDrop(e, i)}
                                                    onDragEnd={handleDragEnd}
                                                    style={{
                                                        display: 'flex',
                                                        flexDirection: 'column',
                                                        alignItems: 'center',
                                                        gap: '4px',
                                                        padding: '8px',
                                                        minWidth: '80px',
                                                        maxWidth: '100px',
                                                        background: isProtag ? 'var(--accent-dim, rgba(255,255,255,0.08))' : 'var(--social-bg)',
                                                        border: isDragOver
                                                            ? '2px dashed var(--accent, #3b82f6)'
                                                            : isProtag
                                                            ? '1px solid var(--accent)'
                                                            : '1px solid var(--border)',
                                                        borderRadius: '6px',
                                                        flexShrink: 0,
                                                        cursor: effectiveReadOnly ? 'default' : 'grab',
                                                        opacity: isBeingDragged ? 0.4 : 1,
                                                        transition: 'border-color 0.15s ease',
                                                    }}
                                                >
                                                    {/* Standardized Portrait Frame */}
                                                    <div style={{
                                                        width: '36px',
                                                        height: '64px',
                                                        borderRadius: '4px',
                                                        background: 'rgba(255, 255, 255, 0.04)',
                                                        border: '1px solid var(--border)',
                                                        boxSizing: 'border-box',
                                                        overflow: 'hidden',
                                                        flexShrink: 0,
                                                    }}>
                                                        {portraitUrl && (
                                                            <img
                                                                src={portraitUrl}
                                                                alt={p.name}
                                                                style={{
                                                                    width: '100%',
                                                                    height: '100%',
                                                                    objectFit: 'cover',
                                                                    display: 'block',
                                                                    pointerEvents: 'none',
                                                                }}
                                                                onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                                                            />
                                                        )}
                                                    </div>

                                                    <div style={{ fontSize: '0.7rem', fontWeight: 'bold', textAlign: 'center', lineHeight: 1.2, width: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                        {p.name}
                                                    </div>

                                                    <div style={{ fontSize: '0.55rem', opacity: 0.5, textAlign: 'center' }}>
                                                        [Character {i + 1}]
                                                    </div>

                                                    {/* Action Buttons */}
                                                    {!effectiveReadOnly ? (
                                                        <div style={{ display: 'flex', gap: '4px', marginTop: '2px' }}>
                                                            <button
                                                                type="button"
                                                                disabled={effectiveReadOnly || isSaving}
                                                                onClick={e => { e.stopPropagation(); handleToggleProtagonist(p); }}
                                                                title={isProtag ? 'Remove protagonist status' : 'Set as protagonist'}
                                                                style={{
                                                                    background: isProtag ? 'rgba(250, 204, 21, 0.25)' : 'rgba(255,255,255,0.08)',
                                                                    border: isProtag ? '1px solid rgba(250, 204, 21, 0.6)' : '1px solid var(--border)',
                                                                    borderRadius: '4px',
                                                                    padding: '2px 6px',
                                                                    fontSize: '0.65rem',
                                                                    cursor: 'pointer',
                                                                    color: isProtag ? '#fbbf24' : 'rgba(255,255,255,0.5)',
                                                                }}
                                                            >
                                                                ★
                                                            </button>
                                                            <button
                                                                type="button"
                                                                disabled={effectiveReadOnly || isSaving}
                                                                onClick={e => { e.stopPropagation(); handleRemoveParticipant(p.id); }}
                                                                title="Remove participant"
                                                                style={{
                                                                    background: 'rgba(239, 68, 68, 0.15)',
                                                                    border: '1px solid rgba(239, 68, 68, 0.4)',
                                                                    borderRadius: '4px',
                                                                    padding: '2px 6px',
                                                                    fontSize: '0.55rem',
                                                                    cursor: 'pointer',
                                                                    color: '#f87171',
                                                                }}
                                                            >
                                                                ✕
                                                            </button>
                                                        </div>
                                                    ) : (
                                                        isProtag && (
                                                            <span style={{ fontSize: '0.6rem', color: '#fbbf24', padding: '1px 5px', background: 'rgba(250, 204, 21, 0.15)', borderRadius: '4px' }}>
                                                                ★ Protagonist
                                                            </span>
                                                        )
                                                    )}

                                                    {pLoc && (
                                                        <div style={{
                                                            fontSize: '0.55rem', opacity: 0.7, textAlign: 'center',
                                                            padding: '1px 4px', background: 'rgba(255,255,255,0.06)', borderRadius: '3px',
                                                            marginTop: '2px', maxWidth: '90px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                                                        }}>
                                                            📍 {pLoc.name}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {/* Occupied Locations */}
                            {occupiedLocations.length > 0 && (
                                <div className="editor-section">
                                    <span className="editor-section-title">Occupied Locations ({occupiedLocations.length})</span>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                        {occupiedLocations.map(({ location, participants: locParts }) => (
                                            <div key={location.id} style={{
                                                padding: '8px 10px',
                                                background: 'var(--social-bg)',
                                                border: '1px solid var(--border)',
                                                borderRadius: '6px',
                                            }}>
                                                <div style={{ fontSize: '0.75rem', fontWeight: 'bold', marginBottom: '6px' }}>
                                                    📍 {location.name}
                                                </div>
                                                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                                    {locParts.map(pp => (
                                                        <div key={`${pp.name}-${pp.index}`} style={{
                                                            display: 'flex', alignItems: 'center', gap: '4px',
                                                            padding: '3px 8px',
                                                            background: protagonistIds.has(participants[pp.index]?.id)
                                                                ? 'rgba(74, 222, 128, 0.08)'
                                                                : 'rgba(255,255,255,0.05)',
                                                            borderRadius: '4px',
                                                            border: protagonistIds.has(participants[pp.index]?.id)
                                                                ? '1px solid rgba(74, 222, 128, 0.3)'
                                                                : '1px solid transparent',
                                                        }}>
                                                            {/* Standardized Location Avatar Frame */}
                                                            <div style={{
                                                                width: '18px',
                                                                height: '32px',
                                                                borderRadius: '2px',
                                                                background: 'rgba(255, 255, 255, 0.04)',
                                                                border: '1px solid var(--border)',
                                                                boxSizing: 'border-box',
                                                                overflow: 'hidden',
                                                                flexShrink: 0,
                                                            }}>
                                                                {pp.portraitUrl && (
                                                                    <img
                                                                        src={pp.portraitUrl}
                                                                        alt={pp.name}
                                                                        style={{
                                                                            width: '100%',
                                                                            height: '100%',
                                                                            objectFit: 'cover',
                                                                            display: 'block',
                                                                        }}
                                                                        onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                                                                    />
                                                                )}
                                                            </div>
                                                            <span style={{ fontSize: '0.65rem' }}>
                                                                {pp.name} [{pp.index + 1}]
                                                            </span>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* Contexts */}
                            {hasContexts && (
                                <div className="editor-section">
                                    <span className="editor-section-title">Contexts ({contexts.length})</span>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                                        {contexts.map(c => (
                                            <span key={c.id} style={{
                                                fontSize: '0.65rem', padding: '2px 8px',
                                                background: 'var(--social-bg)', border: '1px solid var(--border)',
                                                borderRadius: '12px',
                                            }}>
                                                📜 {c.name}
                                            </span>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* Transports */}
                            {hasTransports && (
                                <div className="editor-section">
                                    <span className="editor-section-title">Transports ({transports.length})</span>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                                        {transports.map(tr => (
                                            <span key={tr.id} style={{
                                                fontSize: '0.65rem', padding: '2px 8px',
                                                background: 'var(--social-bg)', border: '1px solid var(--border)',
                                                borderRadius: '12px',
                                            }}>
                                                🛞 {tr.name}
                                            </span>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* Events */}
                            {hasEvents && (
                                <div className="editor-section">
                                    <span className="editor-section-title">Events ({events.length})</span>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                                        {events.map(ev => (
                                            <span key={ev.id} style={{
                                                fontSize: '0.65rem', padding: '2px 8px',
                                                background: 'var(--social-bg)', border: '1px solid var(--border)',
                                                borderRadius: '12px',
                                            }}>
                                                ⚡ {ev.name}
                                            </span>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* Location Map (Read-Only Graph) */}
                            {hasLocations && (
                                <div className="editor-section">
                                    <span className="editor-section-title">Location Map</span>
                                    <div style={{ height: '400px', border: '1px solid var(--border)', borderRadius: '6px', overflow: 'hidden' }}>
                                        <ReactFlow
                                            nodes={nodes}
                                            edges={edges}
                                            nodeTypes={nodeTypes}
                                            connectionMode={ConnectionMode.Loose}
                                            fitView
                                            fitViewOptions={{ padding: 0.25 }}
                                            colorMode="dark"
                                            nodesDraggable={false}
                                            nodesConnectable={false}
                                            elementsSelectable={false}
                                            panOnScroll={true}
                                            zoomOnDoubleClick={false}
                                            minZoom={0.3}
                                            maxZoom={3}
                                            proOptions={{ hideAttribution: true }}
                                            style={{ background: 'var(--social-bg)' }}
                                        >
                                            <Background gap={20} size={1} color="rgba(255,255,255,0.04)" />
                                            <Controls showInteractive={false} />
                                        </ReactFlow>
                                    </div>
                                </div>
                            )}

                            {/* Audio Tracks */}
                            {hasAudioTracks && (
                                <div className="editor-section">
                                    <span className="editor-section-title">Audio Tracks ({audioTracks.length})</span>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                        {audioTracks.map(t => (
                                            <div key={t.id} style={{
                                                display: 'flex', alignItems: 'center', gap: '8px',
                                                padding: '6px 8px', background: 'var(--social-bg)',
                                                border: '1px solid var(--border)', borderRadius: '4px',
                                            }}>
                                                <span>{t.audioCategory === 'ambient' ? '🌿' : t.audioCategory === 'music' ? '🎵' : '💥'}</span>
                                                <span style={{ fontSize: '0.75rem', fontWeight: 'bold' }}>{t.name || t.filename}</span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}

export default InteractionDataInspectionModal;