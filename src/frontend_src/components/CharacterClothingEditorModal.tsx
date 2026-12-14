// src/frontend_src/components/CharacterClothingEditorModal.tsx

import { useState, useCallback, useMemo, useRef } from 'react';
import type { Clothing } from '../types';
import { v4 as uuidv4 } from 'uuid';
import { RegularExpressionTriggerEditor } from './RegularExpressionTriggerEditor';
import {
    ReactFlow,
    Background,
    Controls,
    Handle,
    Position,
    ConnectionMode,
    addEdge,
    useNodesState,
    useEdgesState,
    type Node,
    type Edge,
    type NodeProps,
    type Connection,
    MarkerType,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import '../main.css';

interface CharacterClothingEditorModalProps {
    isReadOnly?: boolean;
    onClose: () => void;
    clothings: Clothing[];
    onSaveClothings: (clothings: Clothing[]) => void;
}

// ─── Custom Clothing Node ────────────────────────────────────────────

interface ClothingNodeData extends Record<string, unknown> {
    name: string;
    description: string;
    initialWearingProbability: number;
    hasActivationTriggers: boolean;
    hasDeactivationTriggers: boolean;
    bindingCount: number;
}

const HANDLE_STYLE: React.CSSProperties = {
    background: '#f59e0b',
    width: '10px',
    height: '10px',
    border: '2px solid var(--social-bg, #1a1a2e)',
};

function buildNodeData(item: Clothing): ClothingNodeData {
    return {
        name: item.name,
        description: item.description || '',
        initialWearingProbability: item.initialWearingProbability ?? 1,
        hasActivationTriggers: (item.regularExpressionActivationTriggers?.length ?? 0) > 0,
        hasDeactivationTriggers: (item.regularExpressionDeactivationTriggers?.length ?? 0) > 0,
        bindingCount: item.clothingIdBindings.length,
    };
}

function ClothingNode({ data }: NodeProps<Node<ClothingNodeData>>) {
    const { name, description, initialWearingProbability, hasActivationTriggers, hasDeactivationTriggers, bindingCount } = data;

    const canBePutOn = hasActivationTriggers;
    const alwaysWornAtStart = initialWearingProbability >= 1;
    const neverWornAtStart = initialWearingProbability <= 0;

    let borderColor: string;
    let bgColor: string;
    let textColor: string;
    let glowColor: string;

    if (alwaysWornAtStart) {
        borderColor = '#4ade80';
        bgColor = 'rgba(74, 222, 128, 0.12)';
        textColor = '#4ade80';
        glowColor = 'rgba(74, 222, 128, 0.25)';
    } else if (canBePutOn) {
        borderColor = '#60a5fa';
        bgColor = 'rgba(96, 165, 250, 0.1)';
        textColor = '#93c5fd';
        glowColor = 'rgba(96, 165, 250, 0.2)';
    } else if (neverWornAtStart) {
        borderColor = 'rgba(255, 255, 255, 0.1)';
        bgColor = 'rgba(255, 255, 255, 0.02)';
        textColor = 'rgba(255, 255, 255, 0.35)';
        glowColor = 'none';
    } else {
        borderColor = 'rgba(168, 85, 247, 0.5)';
        bgColor = 'rgba(168, 85, 247, 0.08)';
        textColor = '#c084fc';
        glowColor = 'rgba(168, 85, 247, 0.15)';
    }

    return (
        <div style={{
            border: `2px solid ${borderColor}`,
            background: bgColor,
            borderRadius: '8px',
            padding: '8px 12px',
            minWidth: '140px',
            maxWidth: '200px',
            boxShadow: glowColor !== 'none' ? `0 0 8px ${glowColor}` : undefined,
            transition: 'all 0.2s ease',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            textAlign: 'center',
        }}>
            <Handle type="source" position={Position.Top} id="top" style={HANDLE_STYLE} />
            <Handle type="source" position={Position.Right} id="right" style={HANDLE_STYLE} />
            <Handle type="source" position={Position.Bottom} id="bottom" style={HANDLE_STYLE} />
            <Handle type="source" position={Position.Left} id="left" style={HANDLE_STYLE} />

            <div style={{ fontWeight: 'bold', fontSize: '0.75rem', color: textColor, marginBottom: '4px', lineHeight: 1.3 }}>
                {name || '(Unnamed)'}
            </div>

            {description && (
                <div style={{ fontSize: '0.55rem', opacity: 0.6, color: 'var(--text-h, #fff)', lineHeight: 1.3, marginBottom: '4px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>
                    {description}
                </div>
            )}

            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', justifyContent: 'center' }}>
                {alwaysWornAtStart && !canBePutOn && (
                    <span style={{ fontSize: '0.5rem', padding: '1px 4px', background: 'rgba(74, 222, 128, 0.2)', borderRadius: '3px', color: '#4ade80' }}>
                        Always Worn
                    </span>
                )}
                {!alwaysWornAtStart && !neverWornAtStart && !canBePutOn && (
                    <span style={{ fontSize: '0.5rem', padding: '1px 4px', background: 'rgba(168, 85, 247, 0.2)', borderRadius: '3px', color: '#c084fc' }}>
                        {Math.round(initialWearingProbability * 100)}% Start Chance
                    </span>
                )}
                {neverWornAtStart && !canBePutOn && (
                    <span style={{ fontSize: '0.5rem', padding: '1px 4px', background: 'rgba(255, 255, 255, 0.08)', borderRadius: '3px', color: 'rgba(255,255,255,0.4)' }}>
                        Wardrobe Only
                    </span>
                )}
                {canBePutOn && (
                    <span style={{ fontSize: '0.5rem', padding: '1px 4px', background: 'rgba(96, 165, 250, 0.2)', borderRadius: '3px', color: '#93c5fd' }}>
                        Can Put On ({Math.round(initialWearingProbability * 100)}%)
                    </span>
                )}
                {hasDeactivationTriggers && (
                    <span style={{ fontSize: '0.5rem', padding: '1px 4px', background: 'rgba(245, 158, 11, 0.2)', borderRadius: '3px', color: '#fbbf24' }}>
                        Removable
                    </span>
                )}
                {bindingCount > 0 && (
                    <span style={{ fontSize: '0.5rem', padding: '1px 4px', background: 'rgba(245, 158, 11, 0.15)', borderRadius: '3px', color: '#fbbf24' }}>
                        Covers {bindingCount}
                    </span>
                )}
            </div>
        </div>
    );
}

const nodeTypes = { clothingNode: ClothingNode };

// ─── Component ───────────────────────────────────────────────────────

export function CharacterClothingEditorModal({
    isReadOnly = false,
    onClose,
    clothings,
    onSaveClothings,
}: CharacterClothingEditorModalProps) {
    const [items, setItems] = useState<Clothing[]>(() => clothings.length > 0 ? [...clothings] : []);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [prevClothings, setPrevClothings] = useState<Clothing[]>(clothings);
    const reactFlowWrapper = useRef<HTMLDivElement>(null);

    // Adjust state during render when prop changes (no useEffect, no ref reads during render)
    if (clothings !== prevClothings) {
        setPrevClothings(clothings);
        setItems(clothings.length > 0 ? [...clothings] : []);
        setSelectedId(null);
    }

    const initialNodes = useMemo(() => {
        const cols = Math.ceil(Math.sqrt(Math.max(items.length, 1)));
        return items.map((item, idx) => ({
            id: item.id,
            type: 'clothingNode' as const,
            position: { x: (idx % cols) * 220 + 50, y: Math.floor(idx / cols) * 180 + 50 },
            data: buildNodeData(item),
        }));
    }, [items]);

    const initialEdges = useMemo(() => {
        const edges: Edge[] = [];
        let edgeIdx = 0;
        for (const item of items) {
            for (const boundId of item.clothingIdBindings) {
                if (items.some(i => i.id === boundId)) {
                    edges.push({
                        id: `e-${edgeIdx++}`,
                        source: item.id,
                        target: boundId,
                        type: 'smoothstep',
                        animated: true,
                        markerEnd: { type: MarkerType.ArrowClosed, color: '#f59e0b' },
                        style: { stroke: '#f59e0b', strokeWidth: 2, opacity: 0.7 },
                    });
                }
            }
        }
        return edges;
    }, [items]);

    const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
    const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);

    const onConnect = useCallback((connection: Connection) => {
        if (isReadOnly) return;
        if (!connection.source || !connection.target) return;
        setItems(prev => prev.map(item => {
            if (item.id !== connection.source) return item;
            if (item.clothingIdBindings.includes(connection.target!)) return item;
            const updated: Clothing = {
                ...item,
                clothingIdBindings: [...item.clothingIdBindings, connection.target!],
                lastUpdatedTimestamp: Date.now(),
            };
            setNodes(nds => nds.map(n => n.id === updated.id ? { ...n, data: buildNodeData(updated) } : n));
            return updated;
        }));
        setEdges(prev => addEdge({
            ...connection,
            type: 'smoothstep',
            animated: true,
            markerEnd: { type: MarkerType.ArrowClosed, color: '#f59e0b' },
            style: { stroke: '#f59e0b', strokeWidth: 2, opacity: 0.7 },
        }, prev));
    }, [setItems, setNodes, setEdges, isReadOnly]);

    const onReconnectStart = useCallback((_event: unknown, _edge: Edge, _handleType: string) => {
        // No-op: just tracking that a reconnect drag started
    }, []);

    const onReconnectEnd = useCallback((_event: unknown, edge: Edge) => {
        if (isReadOnly) return;
        setItems(prev => prev.map(item => {
            if (item.id !== edge.source) return item;
            const updated: Clothing = {
                ...item,
                clothingIdBindings: item.clothingIdBindings.filter(b => b !== edge.target),
                lastUpdatedTimestamp: Date.now(),
            };
            setNodes(nds => nds.map(n => n.id === updated.id ? { ...n, data: buildNodeData(updated) } : n));
            return updated;
        }));
        setEdges(prev => prev.filter(e => e.id !== edge.id));
    }, [setNodes, setEdges, isReadOnly]);

    const removeBinding = useCallback((sourceItemId: string, boundId: string) => {
        if (isReadOnly) return;
        setItems(prev => prev.map(item => {
            if (item.id !== sourceItemId) return item;
            const updated: Clothing = {
                ...item,
                clothingIdBindings: item.clothingIdBindings.filter(b => b !== boundId),
                lastUpdatedTimestamp: Date.now(),
            };
            setNodes(nds => nds.map(n => n.id === updated.id ? { ...n, data: buildNodeData(updated) } : n));
            return updated;
        }));
        setEdges(prev => prev.filter(e => !(e.source === sourceItemId && e.target === boundId)));
    }, [setNodes, setEdges, isReadOnly]);

    const handleAdd = useCallback(() => {
        if (isReadOnly) return;
        const now = Date.now();
        const newItem: Clothing = {
            id: uuidv4(),
            name: '',
            description: '',
            initialWearingProbability: 1,
            clothingIdBindings: [],
            firstCreatedTimestamp: now,
            lastUpdatedTimestamp: now,
        };
        setItems(prev => [...prev, newItem]);
        setSelectedId(newItem.id);

        const idx = items.length;
        const cols = Math.ceil(Math.sqrt(idx + 1));
        setNodes(prev => [...prev, {
            id: newItem.id,
            type: 'clothingNode',
            position: { x: (idx % cols) * 220 + 50, y: Math.floor(idx / cols) * 180 + 50 },
            data: buildNodeData(newItem),
        }]);
    }, [items.length, setNodes, isReadOnly]);

    const handleRemove = useCallback((id: string) => {
        if (isReadOnly) return;
        setItems(prev => {
            const remaining = prev
                .filter(item => item.id !== id)
                .map(item => item.clothingIdBindings.includes(id)
                    ? { ...item, clothingIdBindings: item.clothingIdBindings.filter(b => b !== id), lastUpdatedTimestamp: Date.now() }
                    : item
                );
            const byId = new Map(remaining.map(item => [item.id, item]));
            setNodes(nds => nds
                .filter(n => n.id !== id)
                .map(n => {
                    const updatedItem = byId.get(n.id);
                    return updatedItem ? { ...n, data: buildNodeData(updatedItem) } : n;
                })
            );
            return remaining;
        });
        setEdges(prev => prev.filter(e => e.source !== id && e.target !== id));
        if (selectedId === id) setSelectedId(null);
    }, [selectedId, setNodes, setEdges, isReadOnly]);

    const updateField = useCallback(<K extends keyof Clothing>(id: string, field: K, value: Clothing[K]) => {
        if (isReadOnly) return;
        setItems(prev => prev.map(item => {
            if (item.id !== id) return item;
            const updated: Clothing = { ...item, [field]: value, lastUpdatedTimestamp: Date.now() };
            setNodes(nds => nds.map(n => n.id === id ? { ...n, data: buildNodeData(updated) } : n));
            return updated;
        }));
    }, [setNodes, isReadOnly]);

    const handleSave = useCallback(() => {
        const validItems = items.filter(item => item.name.length > 0);
        onSaveClothings(validItems);
        onClose();
    }, [items, onSaveClothings, onClose]);

    const selectedItem = items.find(i => i.id === selectedId) ?? null;
    const hasExistingItems = clothings.length > 0;

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content editor-modal-content" onClick={e => e.stopPropagation()} style={{ maxWidth: '600px', maxHeight: '90vh' }}>
                <div className="modal-header">
                    <h2>{(hasExistingItems ? `${(isReadOnly) ? 'View' : 'Edit'} Clothing` : 'Create New Clothing')}</h2>
                    <div className="editor-modal-actions">
                        <button type="button" className="editor-button editor-button-cancel" onClick={onClose}>{isReadOnly ? 'Close' : 'Cancel'}</button>
                        {!isReadOnly && <button type="button" className="editor-button editor-button-save" onClick={handleSave}>Save</button>}
                    </div>
                </div>

                <div className="modal-body editor-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {/* Graph */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <div style={{ fontSize: '0.6rem', opacity: 0.6 }}>
                            {isReadOnly
                                ? 'View "covers" connections. Green = always worn. Blue = can be put on. Purple = start chance only. Grey = wardrobe only. Orange arrows = covers.'
                                : 'Drag between nodes to create "covers" connections. Tap a cover chip below to disconnect. Click a node to edit. Green = always worn. Blue = can be put on. Purple = start chance only. Grey = wardrobe only. Orange arrows = covers.'}
                        </div>
                        <div ref={reactFlowWrapper} style={{ height: '300px', border: '1px solid var(--border)', borderRadius: '6px', overflow: 'hidden' }}>
                            <ReactFlow
                                nodes={nodes}
                                edges={edges}
                                onNodesChange={isReadOnly ? undefined : onNodesChange}
                                onEdgesChange={isReadOnly ? undefined : onEdgesChange}
                                onConnect={isReadOnly ? undefined : onConnect}
                                onReconnectStart={isReadOnly ? undefined : onReconnectStart}
                                onReconnectEnd={isReadOnly ? undefined : onReconnectEnd}
                                onNodeClick={(_, node) => setSelectedId(node.id)}
                                nodeTypes={nodeTypes}
                                connectionMode={ConnectionMode.Loose}
                                edgesReconnectable={!isReadOnly}
                                fitView
                                fitViewOptions={{ padding: 0.2 }}
                                colorMode="dark"
                                nodesDraggable={!isReadOnly}
                                nodesConnectable={!isReadOnly}
                                elementsSelectable={!isReadOnly}
                                panOnScroll={true}
                                minZoom={0.3}
                                maxZoom={3}
                                proOptions={{ hideAttribution: true }}
                                style={{ background: 'var(--social-bg)' }}
                            >
                                <Background gap={20} size={1} color="rgba(255,255,255,0.04)" />
                                <Controls showInteractive={false} />
                            </ReactFlow>
                        </div>
                        {!isReadOnly && (
                            <button type="button" className="editor-button editor-button-import" onClick={handleAdd} style={{ width: '100%' }}>
                                + Add Clothing
                            </button>
                        )}
                    </div>

                    {/* Node List */}
                    <div style={{ borderTop: '1px solid var(--border)', paddingTop: '8px' }}>
                        <label className="editor-label editor-label-small">All Clothing ({items.length})</label>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '120px', overflowY: 'auto' }}>
                            {items.map(item => (
                                <div
                                    key={item.id}
                                    onClick={() => setSelectedId(item.id)}
                                    style={{
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        padding: '6px 10px',
                                        borderRadius: '6px',
                                        border: `1px solid ${selectedId === item.id ? 'var(--accent-border)' : 'var(--border)'}`,
                                        background: selectedId === item.id ? 'var(--accent-bg)' : 'var(--social-bg)',
                                        cursor: 'pointer',
                                        transition: 'all 0.15s',
                                        minHeight: '32px',
                                    }}
                                >
                                    <span style={{
                                        fontSize: '0.75rem',
                                        fontWeight: selectedId === item.id ? 'bold' : 'normal',
                                        color: 'var(--text-h)',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                        flex: 1,
                                        minWidth: 0,
                                        textAlign: 'left',
                                    }}>
                                        {item.name || '(Unnamed)'}
                                    </span>
                                    <div style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                                        {item.initialWearingProbability >= 1 && (
                                            <span style={{ fontSize: '0.55rem', padding: '1px 4px', background: 'rgba(74, 222, 128, 0.2)', borderRadius: '3px', color: '#4ade80' }}>
                                                Always
                                            </span>
                                        )}
                                        {(item.regularExpressionActivationTriggers?.length ?? 0) > 0 && (
                                            <span style={{ fontSize: '0.55rem', padding: '1px 4px', background: 'rgba(96, 165, 250, 0.2)', borderRadius: '3px', color: '#93c5fd' }}>
                                                Trigger
                                            </span>
                                        )}
                                        {item.clothingIdBindings.length > 0 && (
                                            <span style={{ fontSize: '0.55rem', padding: '1px 4px', background: 'rgba(245, 158, 11, 0.15)', borderRadius: '3px', color: '#fbbf24' }}>
                                                Covers {item.clothingIdBindings.length}
                                            </span>
                                        )}
                                    </div>
                                </div>
                            ))}
                            {items.length === 0 && (
                                <div style={{ fontSize: '0.65rem', opacity: 0.4, fontStyle: 'italic', padding: '8px 0', textAlign: 'center' }}>
                                    No clothing yet.{!isReadOnly && ' Click "+ Add Clothing" above.'}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Editor Panel */}
                    {!selectedItem ? (
                        <div style={{ textAlign: 'center', padding: '20px 0', opacity: 0.5, fontStyle: 'italic', fontSize: '0.75rem' }}>
                            Select a clothing node to {isReadOnly ? 'view' : 'edit'}{!isReadOnly && ', or add a new one'}.
                        </div>
                    ) : (
                        <div style={{ borderTop: '1px solid var(--border)', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <span style={{ fontSize: '0.8rem', fontWeight: 'bold' }}>{isReadOnly ? 'View' : 'Edit'} Clothing</span>
                                {!isReadOnly && (
                                    <button
                                        type="button"
                                        onClick={() => handleRemove(selectedItem.id)}
                                        className="toolbar-button"
                                        title="Remove"
                                        style={{ width: '24px', height: '24px', fontSize: '0.8rem', color: '#ff4444' }}
                                    >×</button>
                                )}
                            </div>

                            <div>
                                <label className="editor-label editor-label-small">Name</label>
                                <input
                                    type="text"
                                    value={selectedItem.name}
                                    onChange={(e) => updateField(selectedItem.id, 'name', e.target.value)}
                                    className="editor-input"
                                    placeholder="e.g., Black Trench Coat"
                                    readOnly={isReadOnly}
                                />
                            </div>

                            <div>
                                <label className="editor-label editor-label-small">Description</label>
                                <textarea
                                    value={selectedItem.description || ''}
                                    onChange={(e) => updateField(selectedItem.id, 'description', e.target.value || undefined)}
                                    className="editor-textarea"
                                    placeholder="Visual description shown in appearance prompt when worn"
                                    rows={3}
                                    readOnly={isReadOnly}
                                />
                            </div>

                            <div style={{ borderTop: '1px solid var(--border)', paddingTop: '8px' }}>
                                <label className="editor-label editor-label-small">Initial Wearing Probability</label>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <input
                                        type="range"
                                        min="0"
                                        max="1"
                                        step="0.05"
                                        value={selectedItem.initialWearingProbability ?? 1}
                                        onChange={(e) => updateField(selectedItem.id, 'initialWearingProbability', Number(e.target.value))}
                                        style={{ flex: 1 }}
                                        disabled={isReadOnly}
                                    />
                                    <span style={{ fontSize: '0.7rem', minWidth: '40px', textAlign: 'right' }}>
                                        {Math.round((selectedItem.initialWearingProbability ?? 1) * 100)}%
                                    </span>
                                </div>
                                <div style={{ fontSize: '0.55rem', opacity: 0.5, marginTop: '2px' }}>
                                    Likelihood of being worn when this character joins a session. 100% = always worn at start. 0% = never worn at start.
                                </div>
                            </div>

                            <div style={{ borderTop: '1px solid var(--border)', paddingTop: '8px' }}>
                                <RegularExpressionTriggerEditor
                                    label="Wearing Activation"
                                    description="Character puts this on during conversation when any trigger matches. Without triggers, initial wearing probability is the only way this gets worn."
                                    triggers={selectedItem.regularExpressionActivationTriggers ?? []}
                                    onChange={(triggers) => updateField(selectedItem.id, 'regularExpressionActivationTriggers', triggers.length > 0 ? triggers : undefined)}
                                    isReadOnly={isReadOnly}
                                />
                            </div>

                            <div style={{ borderTop: '1px solid var(--border)', paddingTop: '8px' }}>
                                <RegularExpressionTriggerEditor
                                    label="Wearing Deactivation"
                                    description="Character takes this off during conversation when any trigger matches. Without triggers, initial wearing probability is the only way this gets off."
                                    triggers={selectedItem.regularExpressionDeactivationTriggers ?? []}
                                    onChange={(triggers) => updateField(selectedItem.id, 'regularExpressionDeactivationTriggers', triggers.length > 0 ? triggers : undefined)}
                                    isReadOnly={isReadOnly}
                                />
                            </div>

                            {selectedItem.clothingIdBindings.length > 0 && (
                                <div style={{ borderTop: '1px solid var(--border)', paddingTop: '8px' }}>
                                    <label className="editor-label editor-label-small">Covers ({selectedItem.clothingIdBindings.length})</label>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                                        {selectedItem.clothingIdBindings.map(boundId => {
                                            const boundItem = items.find(i => i.id === boundId);
                                            return (
                                                <span
                                                    key={boundId}
                                                    onClick={() => !isReadOnly && removeBinding(selectedItem.id, boundId)}
                                                    style={{
                                                        fontSize: '0.6rem', padding: '2px 6px',
                                                        background: 'rgba(245, 158, 11, 0.15)', border: '1px solid rgba(245, 158, 11, 0.3)',
                                                        borderRadius: '4px', color: '#fbbf24',
                                                        cursor: isReadOnly ? 'default' : 'pointer', transition: 'all 0.15s',
                                                        opacity: isReadOnly ? 0.8 : 1,
                                                    }}
                                                >
                                                    {boundItem?.name || '(Unknown)'}
                                                </span>
                                            );
                                        })}
                                    </div>
                                    <div style={{ fontSize: '0.5rem', opacity: 0.4, marginTop: '4px' }}>
                                        {isReadOnly ? 'Connected covers.' : 'Tap a chip to disconnect.'}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
