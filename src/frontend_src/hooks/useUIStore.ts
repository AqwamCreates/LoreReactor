// src/frontend_src/hooks/useUIStore.ts

import { create } from 'zustand';

export type ContextCategoryId = 'universe' | 'assets' | 'models' | 'components' | 'strategies';

interface UIState {
    editingId: string | null;
    editDraft: string;
    massDeleteId: string | null;
    activeToolbarId: string | null;
    isTopUiHidden: boolean;
    isBottomUiHidden: boolean;
    isCutsceneActive: boolean;
    activeContextCategory: ContextCategoryId | null;

    setEditingState: (id: string | null, draft?: string) => void;
    setEditDraft: (draft: string) => void;
    setMassDeleteId: (id: string | null) => void;
    setActiveToolbarId: (id: string | null) => void;
    setIsTopUiHidden: (hidden: boolean) => void;
    setIsBottomUiHidden: (hidden: boolean) => void;
    setIsCutsceneActive: (active: boolean) => void;
    setActiveContextCategory: (category: ContextCategoryId | null) => void;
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
}));