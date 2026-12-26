// src/frontend_src/hooks/usePointerReorder.ts

import type React from 'react';
import { useCallback, useRef, useState } from 'react';

const INTERACTIVE_SELECTOR =
    'button, input, textarea, select, a, [role="button"], [data-no-drag]';

export interface UsePointerReorderOptions<T extends string = string> {
    items: ReadonlyArray<T>;
    onReorder: (nextItems: T[]) => void;
    disabled?: boolean;
}

export interface UsePointerReorderReturn<T extends string = string> {
    displayedItems: ReadonlyArray<T>;
    draggedItem: T | null;
    containerProps: {
        ref: React.RefObject<HTMLDivElement | null>;
        onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
        onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => void;
        onPointerCancel: (e: React.PointerEvent<HTMLDivElement>) => void;
        onLostPointerCapture: () => void;
    };
    getItemProps: () => {
        'data-reorder-item': '';
    };
    getHandleProps: (item: T) => {
        onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
    };
}

export function usePointerReorder<T extends string = string>({
    items,
    onReorder,
    disabled = false,
}: UsePointerReorderOptions<T>): UsePointerReorderReturn<T> {
    const listRef = useRef<HTMLDivElement | null>(null);
    const activePointerIdRef = useRef<number | null>(null);
    const draggedItemRef = useRef<T | null>(null);
    const previewItemsRef = useRef<T[] | null>(null);

    // Keep latest props in refs so pointer handlers never read stale closures
    const itemsRef = useRef(items);
    itemsRef.current = items;
    const onReorderRef = useRef(onReorder);
    onReorderRef.current = onReorder;
    const disabledRef = useRef(disabled);
    disabledRef.current = disabled;

    const [draggedItem, setDraggedItem] = useState<T | null>(null);
    const [previewItems, setPreviewItems] = useState<T[] | null>(null);

    const resetDragState = useCallback((pointerId?: number) => {
        if (
            pointerId !== undefined &&
            listRef.current?.hasPointerCapture(pointerId)
        ) {
            listRef.current.releasePointerCapture(pointerId);
        }
        activePointerIdRef.current = null;
        draggedItemRef.current = null;
        previewItemsRef.current = null;
        setDraggedItem(null);
        setPreviewItems(null);
    }, []);

    const handlePointerDown = useCallback(
        (e: React.PointerEvent<HTMLElement>, item: T) => {
            if (disabledRef.current || e.button !== 0) return;

            // Ignore clicks on nested buttons/inputs unless the handle itself is that element
            const target = e.target as HTMLElement;
            const interactiveAncestor = target.closest(INTERACTIVE_SELECTOR);
            if (interactiveAncestor && interactiveAncestor !== e.currentTarget) {
                return;
            }

            e.preventDefault();
            listRef.current?.setPointerCapture(e.pointerId);
            activePointerIdRef.current = e.pointerId;
            draggedItemRef.current = item;

            const initialOrder = [...itemsRef.current];
            previewItemsRef.current = initialOrder;
            setDraggedItem(item);
            setPreviewItems(initialOrder);
        },
        []
    );

    const handlePointerMove = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
            if (activePointerIdRef.current !== e.pointerId) return;

            if (disabledRef.current) {
                resetDragState(e.pointerId);
                return;
            }

            const activeItem = draggedItemRef.current;
            const currentOrder = previewItemsRef.current;
            const container = listRef.current;
            if (!activeItem || !currentOrder || !container) return;

            const currentIndex = currentOrder.indexOf(activeItem);
            if (currentIndex === -1) return;

            const rowElements = container.querySelectorAll<HTMLElement>(
                ':scope > [data-reorder-item]'
            );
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
        },
        [resetDragState]
    );

    const handlePointerUp = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
            if (activePointerIdRef.current !== e.pointerId) return;

            const finalOrder = previewItemsRef.current;
            const originalItems = itemsRef.current;
            resetDragState(e.pointerId);

            if (
                finalOrder &&
                (finalOrder.length !== originalItems.length ||
                    finalOrder.some((item, idx) => item !== originalItems[idx]))
            ) {
                onReorderRef.current(finalOrder);
            }
        },
        [resetDragState]
    );

    const handlePointerCancel = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
            if (activePointerIdRef.current !== e.pointerId) return;
            resetDragState(e.pointerId);
        },
        [resetDragState]
    );

    const handleLostPointerCapture = useCallback(() => {
        if (activePointerIdRef.current !== null) {
            resetDragState();
        }
    }, [resetDragState]);

    const getItemProps = useCallback(
        () => ({ 'data-reorder-item': '' as const }),
        []
    );

    const getHandleProps = useCallback(
        (item: T) => ({
            onPointerDown: (e: React.PointerEvent<HTMLElement>) =>
                handlePointerDown(e, item),
        }),
        [handlePointerDown]
    );

    return {
        displayedItems: previewItems ?? items,
        draggedItem,
        containerProps: {
            ref: listRef,
            onPointerMove: handlePointerMove,
            onPointerUp: handlePointerUp,
            onPointerCancel: handlePointerCancel,
            onLostPointerCapture: handleLostPointerCapture,
        },
        getItemProps,
        getHandleProps,
    };
}
