// src/frontend_src/hooks/useInteractionDataOperations.ts

import type React from 'react';
import { useState, useCallback, useRef } from 'react';
import type { Character, InteractionData } from '../types';
import { saveRawInteractionData } from '../storages/serverStorage';
import { clearFetchCache } from '../utilities/linkFetcher';
import { getLanguageModelEngine } from '../services/LanguageModelEngine';
import { chatSessionCoordinator } from '../services/ChatSessionCoordinator';
import { isChatSaveable } from '../utilities/chatSaveHelper';
import { speculativeMarkovEngine } from '../services/SpeculativeMarkovEngine';
import { useRuntimeStore } from './useRuntimeStore';

const tokenEngine = getLanguageModelEngine();

interface UseChatOperationsOptions {
    interactionData: InteractionData | null;
    currentCharacter: Character | null;
    setInteractionData: (data: InteractionData) => void;
    setSelectedCharacter: (char: Character | null) => void;
    refreshChatList?: () => void;
    startNewChat: (char: Character) => void;
    deleteChatFromList?: (id: string) => Promise<boolean>;
    addToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function useInteractionDataOperations(options: UseChatOperationsOptions) {
    const {
        interactionData,
        currentCharacter,
        setInteractionData,
        setSelectedCharacter,
        refreshChatList,
        startNewChat,
        deleteChatFromList,
        addToast,
    } = options;

    const allCharacters = useRuntimeStore((s) => s.assets.characters);
    const loadFullCharacter = useRuntimeStore((s) => s.loadFullCharacter);
    const selectedCharacterId = useRuntimeStore((s) => s.selectedCharacterId);

    const [isEditingTitle, setIsEditingTitle] = useState(false);
    const [editTitleValue, setEditTitleValue] = useState('');

    // Sequence & serialization gate to prevent race conditions during rapid chat switching
    const switchSeqRef = useRef(0);
    const inFlightOpenRef = useRef<Promise<unknown>>(Promise.resolve());

    const safeAutoSave = useCallback(async (data: InteractionData | null) => {
        if (!data || !isChatSaveable(data)) return;
        try {
            await saveRawInteractionData(data);
            void useRuntimeStore.getState().refreshInteractionShells();
        } catch (e) {
            console.error('[useInteractionDataOperations] Auto-save failed:', e);
        }
    }, []);

    const hydrateCharacter = useCallback(
        async (char: Character | null): Promise<Character | null> => {
            if (!char) return null;
            try {
                const full = await loadFullCharacter(char.id);
                return full || char;
            } catch (e) {
                console.warn(
                    `[useInteractionDataOperations] Failed to hydrate character ${char.id}:`,
                    e,
                );
                return char;
            }
        },
        [loadFullCharacter],
    );

    const handleSwitchInteractionData = useCallback(
        async (id: string) => {
            if (interactionData?.id === id) return;

            const currentSeq = ++switchSeqRef.current;

            // Preempt any active/real-time turn and abort in-flight web fetches before awaiting I/O
            chatSessionCoordinator.prepareForSessionSwitch();
            clearFetchCache();
            tokenEngine.clearTokenCache();

            const cleanCurrentData =
                useRuntimeStore.getState().interactionData ?? interactionData;
            await safeAutoSave(cleanCurrentData);

            // Wait for any prior in-flight openInteraction so an older slower load cannot overwrite a newer switch
            await inFlightOpenRef.current.catch((error) => console.debug('[useInteractionDataOperations] Previous open request failed:', error));
            if (currentSeq !== switchSeqRef.current) return;

            let fullChat: InteractionData | null = null;
            const openPromise = useRuntimeStore.getState().openInteraction(id);
            inFlightOpenRef.current = openPromise;

            try {
                fullChat = await openPromise;
            } catch (e) {
                console.warn('[useInteractionDataOperations] Failed to load chat:', e);
            }

            if (currentSeq !== switchSeqRef.current) return;

            if (fullChat) {
                chatSessionCoordinator.prepareForSessionSwitch();
                clearFetchCache();

                setInteractionData(fullChat);

                const activeProtagonistId = fullChat.protagonistIds?.[0];
                const activeProtagonist = activeProtagonistId
                    ? fullChat.participants.find((p) => p.id === activeProtagonistId)
                    : fullChat.participants?.[0] || null;

                if (activeProtagonist) {
                    setSelectedCharacter(activeProtagonist);
                }
            } else {
                addToast('Failed to load chat.', 'error');
            }
        },
        [interactionData, setInteractionData, setSelectedCharacter, addToast, safeAutoSave],
    );

    const handleNewInteractionData = useCallback(async () => {
        const currentSeq = ++switchSeqRef.current;

        chatSessionCoordinator.prepareForSessionSwitch();
        clearFetchCache();
        tokenEngine.clearTokenCache();

        const cleanCurrentData =
            useRuntimeStore.getState().interactionData ?? interactionData;
        await safeAutoSave(cleanCurrentData);

        await useRuntimeStore.getState().updateSession({ activeChatId: null });

        const fallbackChar =
            currentCharacter ||
            (selectedCharacterId
                ? allCharacters.find((x) => x.id === selectedCharacterId) ?? null
                : null) ||
            allCharacters[0] ||
            null;

        const targetChar = await hydrateCharacter(fallbackChar);
        if (currentSeq !== switchSeqRef.current) return;

        if (targetChar) {
            chatSessionCoordinator.prepareForSessionSwitch();
            clearFetchCache();
            startNewChat(targetChar);
        } else {
            addToast('No characters available to start a chat.', 'error');
        }
    }, [
        interactionData,
        currentCharacter,
        selectedCharacterId,
        allCharacters,
        hydrateCharacter,
        startNewChat,
        safeAutoSave,
        addToast,
    ]);

    const handleDeleteInteractionData = useCallback(
        async (e: React.MouseEvent, id: string) => {
            e.stopPropagation();

            const isDeletingCurrent = interactionData?.id === id;
            if (isDeletingCurrent) {
                chatSessionCoordinator.prepareForSessionSwitch();
                clearFetchCache();
                tokenEngine.clearTokenCache();
            }

            const cleanCurrentData =
                useRuntimeStore.getState().interactionData ?? interactionData;
            if (!isDeletingCurrent) {
                await safeAutoSave(cleanCurrentData);
            }

            let deleted = false;
            if (deleteChatFromList) {
                deleted = await deleteChatFromList(id);
            } else {
                try {
                    await useRuntimeStore.getState().deleteInteraction(id);
                    deleted = true;
                } catch (err) {
                    console.error('[useInteractionDataOperations] Delete failed:', err);
                }
            }

            if (deleted) {
                speculativeMarkovEngine.clearSession(id);
                addToast('Chat session deleted.', 'info');

                if (isDeletingCurrent) {
                    const currentSeq = ++switchSeqRef.current;
                    await useRuntimeStore.getState().updateSession({ activeChatId: null });

                    const fallbackChar =
                        currentCharacter ||
                        (selectedCharacterId
                            ? allCharacters.find((x) => x.id === selectedCharacterId) ?? null
                            : null) ||
                        allCharacters[0] ||
                        null;

                    const nextChar = await hydrateCharacter(fallbackChar);
                    if (currentSeq !== switchSeqRef.current) return;

                    if (nextChar) {
                        chatSessionCoordinator.prepareForSessionSwitch();
                        clearFetchCache();
                        startNewChat(nextChar);
                    }
                }
            } else {
                addToast('Failed to delete chat.', 'error');
            }
        },
        [
            interactionData,
            currentCharacter,
            selectedCharacterId,
            allCharacters,
            hydrateCharacter,
            deleteChatFromList,
            startNewChat,
            addToast,
            safeAutoSave,
        ],
    );

    const handleStartEditTitle = useCallback(
        (e: React.MouseEvent) => {
            e.stopPropagation();
            setEditTitleValue(interactionData?.name || '');
            setIsEditingTitle(true);
        },
        [interactionData],
    );

    const handleSaveTitle = useCallback(async () => {
        if (!interactionData) return;
        const newTitle = editTitleValue || 'Untitled Session';
        const updatedChat: InteractionData = {
            ...interactionData,
            name: newTitle,
            lastUpdatedTimestamp: Date.now(),
        };

        setInteractionData(updatedChat);
        useRuntimeStore.getState().setInteractionData(updatedChat);
        setIsEditingTitle(false);

        try {
            await useRuntimeStore.getState().saveInteraction();
            refreshChatList?.();
            addToast('Chat title updated', 'success');
        } catch (e) {
            console.error('[useInteractionDataOperations] Failed to save title:', e);
            addToast('Failed to save title update.', 'error');
        }
    }, [interactionData, editTitleValue, setInteractionData, refreshChatList, addToast]);

    const cancelEditTitle = useCallback(() => {
        setIsEditingTitle(false);
    }, []);

    return {
        isEditingTitle,
        setIsEditingTitle,
        editTitleValue,
        setEditTitleValue,
        safeAutoSave,
        handleSwitchInteractionData,
        handleNewInteractionData,
        handleDeleteInteractionData,
        handleStartEditTitle,
        handleSaveTitle,
        cancelEditTitle,
    };
}
