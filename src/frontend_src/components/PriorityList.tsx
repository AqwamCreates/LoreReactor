// src/frontend_src/components/PriorityList.tsx
import type React from 'react';
import { useState } from 'react';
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
    const [dragIndex, setDragIndex] = useState<number | null>(null);
    const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

    const disabledItems = allItems.filter(item => !activeItems.includes(item));

    const toggleItem = (item: T) => {
        if (disabled) return;
        if (activeItems.includes(item)) {
            onChange(activeItems.filter(x => x !== item));
        } else {
            onChange([...activeItems, item]);
        }
    };

    const handleDragStart = (index: number) => {
        if (disabled) return;
        setDragIndex(index);
    };

    const handleDragOver = (e: React.DragEvent, index: number) => {
        e.preventDefault();
        if (disabled) return;
        if (dragIndex !== null && dragIndex !== index) {
            setDragOverIndex(index);
        }
    };

    const handleDrop = (index: number) => {
        if (disabled || dragIndex === null || dragIndex === index) {
            setDragIndex(null);
            setDragOverIndex(null);
            return;
        }
        const next = [...activeItems];
        const [moved] = next.splice(dragIndex, 1);
        next.splice(index, 0, moved);
        onChange(next);
        setDragIndex(null);
        setDragOverIndex(null);
    };

    const handleDragEnd = () => {
        setDragIndex(null);
        setDragOverIndex(null);
    };

    return (
        <div>
            {title && <span className="editor-section-title">{title}</span>}
            {description && <div className="entity-ref-hint">{description}</div>}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {activeItems.map((item, index) => (
                    <div
                        key={item}
                        draggable={!disabled}
                        onDragStart={() => handleDragStart(index)}
                        onDragOver={e => handleDragOver(e, index)}
                        onDrop={() => handleDrop(index)}
                        onDragEnd={handleDragEnd}
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '4px 8px',
                            background: dragIndex === index ? 'var(--accent-dim, rgba(255,255,255,0.05))' : 'var(--social-bg)',
                            border: dragOverIndex === index ? '2px dashed var(--accent)' : '1px solid var(--border)',
                            borderRadius: '4px',
                            fontSize: '0.75rem',
                            cursor: disabled ? 'default' : 'grab',
                            opacity: dragIndex === index ? 0.5 : 1,
                            transition: 'border 0.15s, background 0.15s, opacity 0.15s',
                            userSelect: 'none',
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
                ))}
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
