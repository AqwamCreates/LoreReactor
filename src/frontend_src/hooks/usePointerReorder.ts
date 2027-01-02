// src/frontend_src/hooks/usePointerReorder.ts

import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';

const INTERACTIVE_SELECTOR =
    'button, input, textarea, select, a, [role="button"], [data-no-drag]';
const AUTO_SCROLL_EDGE_PX = 48;
const AUTO_SCROLL_MAX_STEP_PX = 12;

function findScrollableAncestor(element: HTMLElement | null): HTMLElement | null {
    let current = element?.parentElement ?? null;
    while (current) {
        const style = window.getComputedStyle(current);
        const overflowY = style.overflowY;
        const isScrollableY =
            overflowY === 'auto' ||
            overflowY === 'scroll' ||
            overflowY === 'overlay';
        if (isScrollableY && current.scrollHeight > current.clientHeight) {
            return current;
        }
        current = current.parentElement;
    }
    return null;
}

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
    getHandleProps: (
        item: T,
        extraStyle?: React.CSSProperties
    ) => {
        onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
        style: React.CSSProperties;
    };
}

export function usePointerReorder<T extends string = string>({
    items,
    onReorder,
    disabled = false,
}: UsePointerReorderOptions<T>): UsePointerReorderReturn<T> {
    const listRef = useRef<HTMLDivElement | null>(null);
    const scrollAncestorRef = useRef<HTMLElement | null>(null);
    const activePointerIdRef = useRef<number | null>(null);
    const draggedItemRef = useRef<T | null>(null);
    const previewItemsRef = useRef<T[] | null>(null);
    const lastClientYRef = useRef<number | null>(null);
    const autoScrollFrameRef = useRef<number | null>(null);

    // Keep latest props in refs so pointer & RAF callbacks never read stale closures
    const itemsRef = useRef(items);
    itemsRef.current = items;
    const onReorderRef = useRef(onReorder);
    onReorderRef.current = onReorder;
    const disabledRef = useRef(disabled);
    disabledRef.current = disabled;

    const [draggedItem, setDraggedItem] = useState<T | null>(null);
    const [previewItems, setPreviewItems] = useState<T[] | null>(null);

    const stopAutoScroll = useCallback(() => {
        if (autoScrollFrameRef.current !== null) {
            cancelAnimationFrame(autoScrollFrameRef.current);
            autoScrollFrameRef.current = null;
        }
    }, []);

    const resetDragState = useCallback(
        (pointerId?: number) => {
            stopAutoScroll();
            if (
                pointerId !== undefined &&
                listRef.current?.hasPointerCapture(pointerId)
            ) {
                listRef.current.releasePointerCapture(pointerId);
            }
            activePointerIdRef.current = null;
            draggedItemRef.current = null;
            previewItemsRef.current = null;
            lastClientYRef.current = null;
            scrollAncestorRef.current = null;
            setDraggedItem(null);
            setPreviewItems(null);
        },
        [stopAutoScroll]
    );

    useEffect(() => {
        return () => {
            stopAutoScroll();
        };
    }, [stopAutoScroll]);

    const recalculateOrderAtY = useCallback((clientY: number) => {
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
            if (clientY > rect.top + rect.height / 2) {
                targetIndex = i;
            } else {
                break;
            }
        }

        // Check upward displacement if we didn't move down
        if (targetIndex === currentIndex) {
            for (let i = currentIndex - 1; i >= 0; i--) {
                const rect = rowElements[i].getBoundingClientRect();
                if (clientY < rect.top + rect.height / 2) {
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
    }, []);

    const updateAutoScroll = useCallback(() => {
        const scrollEl = scrollAncestorRef.current;
        const clientY = lastClientYRef.current;

        if (
            !scrollEl ||
            clientY === null ||
            activePointerIdRef.current === null ||
            disabledRef.current
        ) {
            stopAutoScroll();
            return;
        }

        const rect = scrollEl.getBoundingClientRect();
        const distFromTop = clientY - rect.top;
        const distFromBottom = rect.bottom - clientY;

        let scrollDelta = 0;
        if (distFromTop < AUTO_SCROLL_EDGE_PX && scrollEl.scrollTop > 0) {
            const ratio = Math.min(
                1,
                (AUTO_SCROLL_EDGE_PX - distFromTop) / AUTO_SCROLL_EDGE_PX
            );
            scrollDelta = -Math.ceil(ratio * AUTO_SCROLL_MAX_STEP_PX);
        } else if (
            distFromBottom < AUTO_SCROLL_EDGE_PX &&
            scrollEl.scrollTop + scrollEl.clientHeight < scrollEl.scrollHeight
        ) {
            const ratio = Math.min(
                1,
                (AUTO_SCROLL_EDGE_PX - distFromBottom) / AUTO_SCROLL_EDGE_PX
            );
            scrollDelta = Math.ceil(ratio * AUTO_SCROLL_MAX_STEP_PX);
        }

        if (scrollDelta === 0) {
            stopAutoScroll();
            return;
        }

        const prevScrollTop = scrollEl.scrollTop;
        scrollEl.scrollTop += scrollDelta;

        if (scrollEl.scrollTop !== prevScrollTop) {
            recalculateOrderAtY(clientY);
            autoScrollFrameRef.current = requestAnimationFrame(updateAutoScroll);
        } else {
            stopAutoScroll();
        }
    }, [recalculateOrderAtY, stopAutoScroll]);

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
            scrollAncestorRef.current = findScrollableAncestor(listRef.current);
            activePointerIdRef.current = e.pointerId;
            draggedItemRef.current = item;
            lastClientYRef.current = e.clientY;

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

            lastClientYRef.current = e.clientY;
            recalculateOrderAtY(e.clientY);

            if (scrollAncestorRef.current && autoScrollFrameRef.current === null) {
                updateAutoScroll();
            }
        },
        [recalculateOrderAtY, resetDragState, updateAutoScroll]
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
        (item: T, extraStyle?: React.CSSProperties) => ({
            onPointerDown: (e: React.PointerEvent<HTMLElement>) =>
                handlePointerDown(e, item),
            style: {
                cursor: disabled
                    ? 'default'
                    : draggedItem === item
                      ? 'grabbing'
                      : 'grab',
                touchAction: disabled ? 'auto' : 'none',
                userSelect: 'none',
                WebkitUserSelect: 'none',
                WebkitTouchCallout: 'none',
                ...extraStyle,
            } as React.CSSProperties,
        }),
        [disabled, draggedItem, handlePointerDown]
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