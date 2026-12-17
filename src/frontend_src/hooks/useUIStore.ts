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
        
        set({
            openTabIds: updatedTabs,
            ...(select ? { selectedFileId: fileIndex } : {}),
        });
    },
    closeFileTab: (fileIndex) => {
        const currentTabs = get().openTabIds;
        const updatedTabs = currentTabs.filter(id => id !== fileIndex);
        let nextSelected = get().selectedFileId;

        if (nextSelected === fileIndex) {
            nextSelected = updatedTabs.length > 0 ? updatedTabs[updatedTabs.length - 1] : null;
        }

        set({
            openTabIds: updatedTabs,
            selectedFileId: nextSelected,
        });
    }
}));