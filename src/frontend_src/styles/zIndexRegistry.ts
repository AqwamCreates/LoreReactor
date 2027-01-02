// src/frontend_src/styles/zIndexRegistry.ts

export const Z_INDEX_BANDS = {
    /** Global Root Layers (1 - 10) */
    ROOT: {
        base: 0,
        slots: {
            base: 1,                // 1 (--layer-base)
            stage: 2,               // 2 (--layer-stage)
            input: 3,               // 3 (--layer-input)
            codeEditorToggles: 3,   // 3 (--layer-code-editor-toggles)
            header: 4,              // 4 (--layer-header)
            contextPopup: 5,        // 5 (--layer-context-popup)
            dropdown: 6,            // 6 (--layer-dropdown)
            modal: 7,               // 7 (--layer-modal)
            modalNested: 8,         // 8 (--layer-modal-nested)
            toast: 9,               // 9 (--layer-toast)
            loadingScreen: 10,      // 10 (--layer-loading-screen)
        },
    },

    /** Scoped Stage Sub-Layers (1 - 5 inside isolated stage containers) */
    STAGE: {
        base: 0,
        slots: {
            spritesLayer: 1,        // 1 (--stage-sprites-layer)
            cardBuried: 1,          // 1 (--stage-card-buried)
            pipHeader: 1,           // 1 (--stage-pip-header)
            vnDialogueLayer: 2,     // 2 (--stage-vn-dialogue-layer)
            cardStack2: 2,          // 2 (--stage-card-stack-2)
            pipMenu: 2,             // 2 (--stage-pip-menu)
            stageControls: 3,       // 3 (--stage-controls: nav arrows & branch indicators)
            cardStack1: 3,          // 3 (--stage-card-stack-1)
            cardActive: 4,          // 4 (--stage-card-active)
            cardTransitioning: 5,   // 5 (--stage-card-transitioning)
        },
    },
} as const;

export type ZBand = keyof typeof Z_INDEX_BANDS;
export type ZSlot<B extends ZBand> = keyof (typeof Z_INDEX_BANDS)[B]['slots'];

/** Type-safe resolver for React inline styles */
export function getZIndex<B extends ZBand>(band: B, slot: ZSlot<B>): number {
    const bandDef = Z_INDEX_BANDS[band];
    const slots = bandDef.slots as Record<ZSlot<B>, number>;
    return bandDef.base + slots[slot];
}

/**
 * Clamps sprite depth (0..1) into a small local 1..10 z-index
 * inside `.visual-novel-sprites-layer`.
 */
export function getSpriteDepthZIndex(depth: number): number {
    return Math.max(1, Math.min(10, Math.round((1 - depth) * 10)));
}

/**
 * Runtime synchronization helper: injects `--layer-<slot>` and `--stage-<slot>`
 * CSS custom properties onto `:root` from `Z_INDEX_BANDS`.
 */
export function injectZIndexTokens(): void {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    for (const [bandName, bandDef] of Object.entries(Z_INDEX_BANDS)) {
        const prefix = bandName === 'ROOT' ? '--layer' : `--${bandName.toLowerCase()}`;
        for (const [slotName, offset] of Object.entries(bandDef.slots)) {
            const kebabSlot = slotName.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
            root.style.setProperty(`${prefix}-${kebabSlot}`, String(bandDef.base + (offset as number)));
        }
    }
}
