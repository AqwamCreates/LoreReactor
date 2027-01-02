// src/frontend_src/hooks/useUIStore.ts

import { create } from 'zustand';

export type ContextCategoryId = 'universe' | 'assets' | 'models' | 'components' | 'strategies';

export interface CodeEditorPaneVisibility {
    fileViewer: boolean;
    chatHistory: boolean;
    spriteViewer: boolean;
    leftTray: boolean;
}

interface UIState {
    editingId: string | null;
    editDraft: string;
    massDeleteId: string | null;
    activeToolbarId: string | null;
    isTopUiHidden: boolean;
    isBottomUiHidden: boolean;
    isCutsceneActive: boolean;
    activeContextCategory: ContextCategoryId | null;

    // Code Editor View states
    codeEditorPanes: CodeEditorPaneVisibility;
    selectedFileId: string | null; // Represents the 1-based integer string of the active file index ("1", "2", ...)
    openTabIds: string[];          // Array of active 1-based integer strings representing open editor tabs
    closedTabIds: string[];        // Stack of recently closed tab fileIndex strings for "Open Previously Closed Tab"

    setEditingState: (id: string | null, draft?: string) => void;
    setEditDraft: (draft: string) => void;
    setMassDeleteId: (id: string | null) => void;
    setActiveToolbarId: (id: string | null) => void;
    setIsTopUiHidden: (hidden: boolean) => void;
    setIsBottomUiHidden: (hidden: boolean) => void;
    setIsCutsceneActive: (active: boolean) => void;
    setActiveContextCategory: (category: ContextCategoryId | null) => void;

    // Code Editor View actions
    setCodeEditorPaneVisible: (pane: keyof CodeEditorPaneVisibility, visible: boolean) => void;
    toggleCodeEditorPane: (pane: keyof CodeEditorPaneVisibility) => void;
    setSelectedFileId: (fileIndex: string | null) => void;
    openFileTab: (fileIndex: string, select?: boolean) => void;
    closeFileTab: (fileIndex: string) => void;
    closeOtherFileTabs: (fileIndex: string) => void;
    closeFileTabsToRight: (fileIndex: string) => void;
    closeFileTabsToLeft: (fileIndex: string) => void;
    closeAllFileTabs: () => void;
    reopenClosedFileTab: (validFileIds?: Set<string>) => string | null;
}

export const useUIStore = create<UIState>()((set, get) => ({
    editingId: null,
    editDraft: '',
    massDeleteId: null,
    activeToolbarId: null,
    isTopUiHidden: false,
    isBottomUiHidden: false,
    isCutsceneActive: false,
    activeContextCategory: null,

    // Initial Code Editor View States
    codeEditorPanes: {
        fileViewer: true,
        chatHistory: true,
        spriteViewer: true,
        leftTray: true,
    },
    selectedFileId: null,
    openTabIds: [],
    closedTabIds: [],

    setEditingState: (id, draft = '') => set({
        editingId: id,
        editDraft: draft,
        activeToolbarId: id ? null : get().activeToolbarId,
    }),
    setEditDraft: (draft) => set({ editDraft: draft }),
    setMassDeleteId: (id) => set({ massDeleteId: id }),
    setActiveToolbarId: (id) => set({ activeToolbarId: id }),
    setIsTopUiHidden: (hidden) => set({
        isTopUiHidden: hidden,
    }),
    setIsBottomUiHidden: (hidden) => set({ isBottomUiHidden: hidden }),
    setIsCutsceneActive: (active) => set({ isCutsceneActive: active }),
    setActiveContextCategory: (category) => set({ activeContextCategory: category }),

    // Code Editor View Action Implementations
    setCodeEditorPaneVisible: (pane, visible) => set((state) => ({
        codeEditorPanes: { ...state.codeEditorPanes, [pane]: visible }
    })),
    toggleCodeEditorPane: (pane) => set((state) => ({
        codeEditorPanes: { ...state.codeEditorPanes, [pane]: !state.codeEditorPanes[pane] }
    })),
    setSelectedFileId: (fileIndex) => set({ selectedFileId: fileIndex }),
    openFileTab: (fileIndex, select = true) => {
        const currentTabs = get().openTabIds;
        const updatedTabs = currentTabs.includes(fileIndex)
            ? currentTabs
            : [...currentTabs, fileIndex];
        const updatedClosed = get().closedTabIds.filter(id => id !== fileIndex);

        set({
            openTabIds: updatedTabs,
            closedTabIds: updatedClosed,
            ...(select ? { selectedFileId: fileIndex } : {}),
        });
    },
    closeFileTab: (fileIndex) => {
        const currentTabs = get().openTabIds;
        const closingIdx = currentTabs.indexOf(fileIndex);
        if (closingIdx === -1) return;

        const updatedTabs = currentTabs.filter(id => id !== fileIndex);
        const currentClosed = get().closedTabIds.filter(id => id !== fileIndex);
        const updatedClosed = [...currentClosed, fileIndex];

        let nextSelected = get().selectedFileId;
        if (nextSelected === fileIndex) {
            if (updatedTabs.length > 0) {
                const fallbackIdx = Math.min(closingIdx, updatedTabs.length - 1);
                nextSelected = updatedTabs[fallbackIdx];
            } else {
                nextSelected = null;
            }
        }

        set({
            openTabIds: updatedTabs,
            closedTabIds: updatedClosed,
            selectedFileId: nextSelected,
        });
    },
    closeOtherFileTabs: (fileIndex) => {
        const currentTabs = get().openTabIds;
        const removed = currentTabs.filter(id => id !== fileIndex);
        if (removed.length === 0) return;

        const updatedTabs = currentTabs.includes(fileIndex) ? [fileIndex] : [];
        const currentClosed = get().closedTabIds.filter(id => !removed.includes(id));

        set({
            openTabIds: updatedTabs,
            closedTabIds: [...currentClosed, ...removed],
            selectedFileId: updatedTabs.length > 0 ? fileIndex : null,
        });
    },
    closeFileTabsToRight: (fileIndex) => {
        const currentTabs = get().openTabIds;
        const pivot = currentTabs.indexOf(fileIndex);
        if (pivot === -1 || pivot === currentTabs.length - 1) return;

        const updatedTabs = currentTabs.slice(0, pivot + 1);
        const removed = currentTabs.slice(pivot + 1);
        const currentClosed = get().closedTabIds.filter(id => !removed.includes(id));
        const currentSelected = get().selectedFileId;

        set({
            openTabIds: updatedTabs,
            closedTabIds: [...currentClosed, ...removed],
            selectedFileId:
                currentSelected && updatedTabs.includes(currentSelected)
                    ? currentSelected
                    : fileIndex,
        });
    },
    closeFileTabsToLeft: (fileIndex) => {
        const currentTabs = get().openTabIds;
        const pivot = currentTabs.indexOf(fileIndex);
        if (pivot <= 0) return;

        const removed = currentTabs.slice(0, pivot);
        const updatedTabs = currentTabs.slice(pivot);
        const currentClosed = get().closedTabIds.filter(id => !removed.includes(id));
        const currentSelected = get().selectedFileId;

        set({
            openTabIds: updatedTabs,
            closedTabIds: [...currentClosed, ...removed],
            selectedFileId:
                currentSelected && updatedTabs.includes(currentSelected)
                    ? currentSelected
                    : fileIndex,
        });
    },
    closeAllFileTabs: () => {
        const currentTabs = get().openTabIds;
        if (currentTabs.length === 0) {
            set({ selectedFileId: null });
            return;
        }
        const currentClosed = get().closedTabIds.filter(id => !currentTabs.includes(id));
        set({
            openTabIds: [],
            closedTabIds: [...currentClosed, ...currentTabs],
            selectedFileId: null,
        });
    },
    reopenClosedFileTab: (validFileIds) => {
        const stack = [...get().closedTabIds];
        while (stack.length > 0) {
            const candidate = stack.pop()!;
            if (!validFileIds || validFileIds.has(candidate)) {
                const currentTabs = get().openTabIds;
                const updatedTabs = currentTabs.includes(candidate)
                    ? currentTabs
                    : [...currentTabs, candidate];
                set({
                    openTabIds: updatedTabs,
                    closedTabIds: stack,
                    selectedFileId: candidate,
                });
                return candidate;
            }
        }
        set({ closedTabIds: [] });
        return null;
    },
}));