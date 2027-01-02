// src/frontend_src/hooks/useChatRestoration.ts

import { useState, useRef, useEffect } from 'react';
import type { Character, InteractionData } from '../types';
import { loadRawChatManifest } from '../storages/serverStorage';
import { createEmptyInteractionData } from '../utilities/emptyObjectLogic';
import { useRuntimeStore } from './useRuntimeStore';

export interface UseChatRestorationOptions {
    setSelectedCharacter: (char: Character | null) => void;
    setSelectedLanguageModelId?: (id: string | null) => void;
    startNewChat: (char: Character) => void;
    /** Skip active chat loading (e.g., when joiner has persisted join state) */
    skipRestoration?: boolean;
}

function resolveInitialCharacter(chat: InteractionData): Character | null {
    const primaryProtagonistId = chat.protagonistIds?.[0];
    if (primaryProtagonistId) {
        const primary = chat.participants.find((p) => p.id === primaryProtagonistId);
        if (primary) return primary;
    }
    return chat.participants[0] ?? null;
}

export function useChatRestoration(options: UseChatRestorationOptions) {
    const {
        setSelectedCharacter,
        setSelectedLanguageModelId,
        startNewChat,
        skipRestoration = false,
    } = options;

    const isReady = useRuntimeStore((s) => s.isReady);
    const loadError = useRuntimeStore((s) => s.loadError);

    const [activeChatRestored, setActiveChatRestored] = useState(false);
    const restorationDoneRef = useRef(false);

    useEffect(() => {
        const state = useRuntimeStore.getState();
        if (!state.isReady && !state.isLoading && !state.loadError) {
            void state.initialize({ skipInteractionRestore: skipRestoration });
        }
    }, [skipRestoration]);

    useEffect(() => {
        if (restorationDoneRef.current) return;
        if (!isReady && !loadError) return;
        restorationDoneRef.current = true;

        const finishRestoration = async () => {
            const store = useRuntimeStore.getState();

            try {
                if (skipRestoration) {
                    console.log('[Restoration] Skipping active chat restoration (joiner mode)');
                    store.setInteractionData(createEmptyInteractionData());
                    return;
                }

                const savedModelId = store.session.selectedLanguageModelId;
                if (savedModelId && setSelectedLanguageModelId) {
                    setTimeout(() => setSelectedLanguageModelId(savedModelId), 0);
                }

                // 1. Already restored & hydrated by useRuntimeStore.initialize()
                if (store.interactionData) {
                    const selected = resolveInitialCharacter(store.interactionData);
                    store.setLocalProtagonist(selected);
                    setSelectedCharacter(selected);
                    return;
                }

                // 2. Manifest fallback (covers demoChat when interactionShells is empty)
                const manifestIds = await loadRawChatManifest();
                const firstManifestChatId = manifestIds[0];
                if (firstManifestChatId) {
                    try {
                        const opened = await store.openInteraction(firstManifestChatId);
                        setSelectedCharacter(resolveInitialCharacter(opened));
                        return;
                    } catch (e) {
                        console.warn('[Restoration] Manifest fallback chat failed to open:', e);
                    }
                }

                // 3. First available character -> start new chat, otherwise empty chat
                const firstChar = store.assets.characters[0];
                if (firstChar) {
                    const fullFirstChar =
                        (await store.loadFullCharacter(firstChar.id)) || firstChar;
                    startNewChat(fullFirstChar);
                } else {
                    store.setLocalProtagonist(null);
                    setSelectedCharacter(null);
                    store.setInteractionData(createEmptyInteractionData());
                }
            } catch (e) {
                console.error('Failed to finalize chat restoration:', e);
                store.setInteractionData(createEmptyInteractionData());
            } finally {
                setActiveChatRestored(true);
            }
        };

        void finishRestoration();
    }, [
        isReady,
        loadError,
        skipRestoration,
        setSelectedCharacter,
        setSelectedLanguageModelId,
        startNewChat,
    ]);

    return { activeChatRestored };
}