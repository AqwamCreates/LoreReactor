// src/frontend_src/components/PriorityList.tsx

import { usePointerReorder } from '../hooks/usePointerReorder';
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
    const {
        displayedItems,
        draggedItem,
        containerProps,
        getItemProps,
        getHandleProps,
    } = usePointerReorder({
        items: activeItems,
        onReorder: onChange,
        disabled,
    });

    const disabledItems = allItems.filter(item => !activeItems.includes(item));

    const toggleItem = (item: T) => {
        if (disabled) return;
        if (activeItems.includes(item)) {
            onChange(activeItems.filter(x => x !== item));
        } else {
            onChange([...activeItems, item]);
        }
    };

    return (
        <div>
            {title && <span className="editor-section-title">{title}</span>}
            {description && <div className="entity-ref-hint">{description}</div>}
            <div
                {...containerProps}
                style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}
            >
                {displayedItems.map((item, index) => {
                    const isDraggingThis = draggedItem === item;
                    return (
                        <div
                            key={item}
                            {...getItemProps()}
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
                                opacity: isDraggingThis ? 0.85 : 1,
                                boxShadow: isDraggingThis
                                    ? '0 4px 12px rgba(0, 0, 0, 0.25)'
                                    : 'none',
                                zIndex: isDraggingThis ? 2 : 1,
                                position: 'relative',
                                transition: 'border 0.15s, background 0.15s, box-shadow 0.15s',
                            }}
                        >
                            <span
                                {...getHandleProps(item, {
                                    opacity: isDraggingThis ? 0.85 : 0.4,
                                    fontSize: '0.85rem',
                                    minWidth: '28px',
                                    padding: '4px 6px',
                                    margin: '-4px 0 -4px -6px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                })}
                                title={disabled ? undefined : 'Drag to reorder'}
                            >
                                ☰
                            </span>
                            <span
                                style={{
                                    opacity: 0.5,
                                    minWidth: '16px',
                                    textAlign: 'center',
                                    userSelect: 'none',
                                }}
                            >
                                {index + 1}
                            </span>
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