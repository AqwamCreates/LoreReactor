// src/frontend_src/components/PriorityList.tsx

import type React from 'react';
import { useRef, useState } from 'react';
import '../main.css';

export interface PriorityListProps<T extends string = string> {
    title?: string;
    description?: string;
    allItems: ReadonlyArray<T>;
    activeItems: ReadonlyArray<T>;
    onChange: (items: T[]) => void;
    labels: Record<T, string>;
    shortLabels?: Partial<Record<T, string>>;
    disabled?: boolean;
}

export function PriorityList<T extends string = string>({
    title,
    description = 'Drag to reorder. × to disable.',
    allItems,
    activeItems,
    onChange,
    labels,
    shortLabels,
    disabled = false,
}: PriorityListProps<T>) {
    const listRef = useRef<HTMLDivElement | null>(null);
    const activePointerIdRef = useRef<number | null>(null);
    const previewItemsRef = useRef<T[] | null>(null);

    const [draggedItem, setDraggedItem] = useState<T | null>(null);
    const [previewItems, setPreviewItems] = useState<T[] | null>(null);

    const displayedItems = previewItems ?? activeItems;
    const disabledItems = allItems.filter(item => !activeItems.includes(item));

    const toggleItem = (item: T) => {
        if (disabled) return;
        if (activeItems.includes(item)) {
            onChange(activeItems.filter(x => x !== item));
        } else {
            onChange([...activeItems, item]);
        }
    };

    const resetDragState = (pointerId?: number) => {
        if (
            pointerId !== undefined &&
            listRef.current?.hasPointerCapture(pointerId)
        ) {
            listRef.current.releasePointerCapture(pointerId);
        }
        activePointerIdRef.current = null;
        previewItemsRef.current = null;
        setDraggedItem(null);
        setPreviewItems(null);
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>, item: T) => {
        if (disabled || e.button !== 0) return;
        // Let clicks on the "×" remove button pass through normally
        if ((e.target as HTMLElement).closest('button')) return;

        e.preventDefault();
        listRef.current?.setPointerCapture(e.pointerId);
        activePointerIdRef.current = e.pointerId;

        const initialOrder = [...activeItems];
        previewItemsRef.current = initialOrder;
        setDraggedItem(item);
        setPreviewItems(initialOrder);
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
        if (
            disabled ||
            activePointerIdRef.current !== e.pointerId ||
            !draggedItem ||
            !previewItemsRef.current ||
            !listRef.current
        ) {
            return;
        }

        const currentOrder = previewItemsRef.current;
        const currentIndex = currentOrder.indexOf(draggedItem);
        if (currentIndex === -1) return;

        const rowElements = listRef.current.children;
        let targetIndex = currentIndex;

        // Check downward displacement across row midpoints
        for (let i = currentIndex + 1; i < rowElements.length; i++) {
            const rect = rowElements[i].getBoundingClientRect();
            if (e.clientY > rect.top + rect.height / 2) {
                targetIndex = i;
            } else {
                break;
            }
        }

        // Check upward displacement if we didn't move down
        if (targetIndex === currentIndex) {
            for (let i = currentIndex - 1; i >= 0; i--) {
                const rect = rowElements[i].getBoundingClientRect();
                if (e.clientY < rect.top + rect.height / 2) {
                    targetIndex = i;
                } else {
                    break;
                }
            }
        }

        if (targetIndex !== currentIndex) {
            const nextOrder = [...currentOrder];
            const [moved] = nextOrder.splice(currentIndex, 1);
            nextOrder.splice(targetIndex, 0, moved);
            previewItemsRef.current = nextOrder;
            setPreviewItems(nextOrder);
        }
    };

    const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
        if (activePointerIdRef.current !== e.pointerId) return;

        const finalOrder = previewItemsRef.current;
        resetDragState(e.pointerId);

        if (
            finalOrder &&
            (finalOrder.length !== activeItems.length ||
                finalOrder.some((item, idx) => item !== activeItems[idx]))
        ) {
            onChange(finalOrder);
        }
    };

    const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
        if (activePointerIdRef.current !== e.pointerId) return;
        resetDragState(e.pointerId);
    };

    return (
        <div>
            {title && <span className="editor-section-title">{title}</span>}
            {description && <div className="entity-ref-hint">{description}</div>}
            <div
                ref={listRef}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerCancel}
                onLostPointerCapture={() => {
                    if (activePointerIdRef.current !== null) {
                        resetDragState();
                    }
                }}
                style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}
            >
                {displayedItems.map((item, index) => {
                    const isDraggingThis = draggedItem === item;
                    return (
                        <div
                            key={item}
                            onPointerDown={e => handlePointerDown(e, item)}
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px',
                                padding: '4px 8px',
                                background: isDraggingThis
                                    ? 'var(--accent-dim, rgba(255,255,255,0.05))'
                                    : 'var(--social-bg)',
                                border: isDraggingThis
                                    ? '1px dashed var(--accent)'
                                    : '1px solid var(--border)',
                                borderRadius: '4px',
                                fontSize: '0.75rem',
                                cursor: disabled
                                    ? 'default'
                                    : isDraggingThis
                                      ? 'grabbing'
                                      : 'grab',
                                opacity: isDraggingThis ? 0.85 : 1,
                                boxShadow: isDraggingThis
                                    ? '0 4px 12px rgba(0, 0, 0, 0.25)'
                                    : 'none',
                                zIndex: isDraggingThis ? 2 : 1,
                                position: 'relative',
                                transition: 'border 0.15s, background 0.15s, box-shadow 0.15s',
                                userSelect: 'none',
                                touchAction: disabled ? 'auto' : 'none',
                            }}
                        >
                            <span style={{ opacity: 0.3, fontSize: '0.8rem', minWidth: '16px', textAlign: 'center' }}>☰</span>
                            <span style={{ opacity: 0.5, minWidth: '16px', textAlign: 'center' }}>{index + 1}</span>
                            <span style={{ flex: 1 }}>{labels[item] ?? item}</span>
                            {!disabled && (
                                <button
                                    type="button"
                                    onClick={() => toggleItem(item)}
                                    className="context-character-binding-remove"
                                    title="Remove"
                                >
                                    ×
                                </button>
                            )}
                        </div>
                    );
                })}
            </div>
            {disabledItems.length > 0 && !disabled && (
                <div style={{ marginTop: '6px', display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                    {disabledItems.map(item => (
                        <button
                            key={item}
                            type="button"
                            onClick={() => toggleItem(item)}
                            className="editor-button editor-button-cancel"
                            style={{ fontSize: '0.6rem', padding: '2px 8px', minHeight: '22px', opacity: 0.6 }}
                        >
                            + {shortLabels?.[item] ?? labels[item] ?? item}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

export default PriorityList;