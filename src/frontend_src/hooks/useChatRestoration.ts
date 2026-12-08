// src/frontend_src/hooks/useChatRestoration.ts

import { useState, useRef, useEffect } from 'react';
import type { Character, InteractionData, HistoryMessage, TextMessage } from '../types';
import { loadRawChatManifest, loadRawInteractionData, loadRawSessionData, saveRawSessionData } from '../storages/serverStorage';
import { speculativeMarkovEngine } from '../services/SpeculativeMarkovEngine';
import { useEntitiesStore } from './useEntitiesStore';
import { v4 as uuidv4 } from 'uuid';

interface UseChatRestorationOptions {
    charsLoading: boolean;
    chatsLoading: boolean;
    contextsLoading: boolean;
    locationsLoading: boolean;
    profilesLoading: boolean;
    sessionLoaded: boolean;
    loadFullCharacter: (id: string) => Promise<Character | null>;
    setInteractionData: (data: InteractionData) => void;
    setSelectedCharacter: (char: Character | null) => void;
    setSelectedLanguageModelId: (id: string | null) => void;
    startNewChat: (char: Character) => void;
    /** Skip active chat loading (e.g., when joiner has persisted join state) */
    skipRestoration?: boolean;
}

function createEmptyChat(): InteractionData {
    return {
        id: uuidv4(),
        name: 'Untitled Session',
        protagonistIds: [],
        participants: [],
        contexts: [],
        locations: [],
        audioTracks: [],
        transports: [],
        events: [],
        interactionHistories: {},
        transportHistory: [],
        locationHistory:[],
        scenes: {},
        firstCreatedTimestamp: Date.now(),
        lastUpdatedTimestamp: Date.now(),
        parentInteractionDataId: null,
        parentMessageId: null,
    };
}

export function useChatRestoration(options: UseChatRestorationOptions) {
    const {
        charsLoading, chatsLoading, contextsLoading, locationsLoading, profilesLoading,
        loadFullCharacter,
        setInteractionData, setSelectedCharacter, setSelectedLanguageModelId, startNewChat,
        skipRestoration = false,
    } = options;

    const allCharacters = useEntitiesStore(s => s.allCharacters);
    const allRawInteractionDataShells = useEntitiesStore(s => s.allRawInteractionDataShells);

    const [activeChatRestored, setActiveChatRestored] = useState(false);
    const restorationDoneRef = useRef(false);

    useEffect(() => {
        if (restorationDoneRef.current) return;
        if (charsLoading || chatsLoading || contextsLoading || locationsLoading || profilesLoading) return;
        restorationDoneRef.current = true;

        const activateChat = async (chat: InteractionData) => {
            const currentChars = useEntitiesStore.getState().allCharacters;
            const hydratedParticipants = await Promise.all(
                (chat.participants || []).map(async (p) => {
                    const exists = currentChars.some(c => c.id === p.id);
                    if (!exists) {
                        console.warn(`Participant ${p.id} not found in character list after load. Keeping shell.`);
                        return p;
                    }
                    const fullChar = await loadFullCharacter(p.id);
                    return fullChar || p;
                })
            );

            const participantMap = new Map<string, Character>();
            for (const p of hydratedParticipants) participantMap.set(p.id, p);

            const remappedHistories: Record<string, HistoryMessage[]> = {};
            for (const [locId, msgs] of Object.entries(chat.interactionHistories || {})) {
                remappedHistories[locId] = msgs.map(m => {
                    const hydratedChar = m.character?.id ? participantMap.get(m.character.id) : undefined;
                    return hydratedChar ? { ...m, character: hydratedChar } : m;
                });
            }

            const hydratedChat: InteractionData = {
                ...chat,
                participants: hydratedParticipants,
                interactionHistories: remappedHistories,
            };

            setInteractionData(hydratedChat);

            const allMessages = Object.values(hydratedChat.interactionHistories || {}).flat();
            
            if (hydratedChat.id && allMessages.length > 0) {
                const trainingMessages = allMessages
                    .filter((m): m is TextMessage => 
                        (m.messageType === 'chat' || m.messageType === 'whisper') && !!m.character?.id && !!(m as TextMessage).textContent
                    )
                    .map(m => ({
                        textContent: (m as TextMessage).textContent,
                        lastUpdatedTimestamp: m.lastUpdatedTimestamp || m.firstCreatedTimestamp || 0,
                        characterId: m.character.id,
                    }));

                speculativeMarkovEngine.fullTrain(trainingMessages, hydratedChat.id);
            }

            const primaryProtagonistId = hydratedChat.protagonistIds?.[0];
            const primaryProtagonist = primaryProtagonistId 
                ? hydratedParticipants.find(p => p.id === primaryProtagonistId) 
                : null;

            if (primaryProtagonist) {
                setSelectedCharacter(primaryProtagonist);
            } else if (hydratedParticipants.length > 0) {
                setSelectedCharacter(hydratedParticipants[0]);
            } else {
                setSelectedCharacter(null);
            }
        };

        /** Fallback chain: first chat shell / manifest (which includes demoChat when empty) → first character → empty chat */
        const fallbackRestore = async () => {
            const currentShells = useEntitiesStore.getState().allRawInteractionDataShells;
            const currentChars = useEntitiesStore.getState().allCharacters;

            let firstChatId = currentShells[0]?.id;
            if (!firstChatId) {
                const manifestIds = await loadRawChatManifest();
                firstChatId = manifestIds[0];
            }

            if (firstChatId) {
                const loaded = await loadRawInteractionData(firstChatId, currentChars);
                if (loaded) {
                    await activateChat(loaded);
                    await saveRawSessionData({ activeChatId: firstChatId });
                    return;
                }
            }

            if (currentChars.length > 0) {
                const fullFirstChar = (await loadFullCharacter(currentChars[0].id)) || currentChars[0];
                startNewChat(fullFirstChar);
            } else {
                setSelectedCharacter(null);
                setInteractionData(createEmptyChat());
            }
        };

        const restore = async () => {
            try {
                const session = await loadRawSessionData();
                const currentChars = useEntitiesStore.getState().allCharacters;

                if (skipRestoration) {
                    console.log('[Restoration] Skipping active chat restoration (joiner mode)');
                    setInteractionData(createEmptyChat());
                    return;
                }

                if (session.selectedLanguageModelId) {
                    setTimeout(() => setSelectedLanguageModelId(session.selectedLanguageModelId!), 0);
                }

                const savedChatId = session.activeChatId;

                if (!savedChatId) {
                    await fallbackRestore();
                    return;
                }

                const interactionDataResult = await loadRawInteractionData(savedChatId, currentChars);
                if (interactionDataResult) {
                    await activateChat(interactionDataResult);
                } else {
                    console.warn('Active chat not found, falling back.');
                    await fallbackRestore();
                }
            } catch (e) {
                console.error('Failed to restore active chat:', e);
                await fallbackRestore();
            } finally {
                setActiveChatRestored(true);
            }
        };

        restore();
    }, [
        charsLoading, chatsLoading, contextsLoading, locationsLoading, profilesLoading, 
        allCharacters, allRawInteractionDataShells, loadFullCharacter, setInteractionData, 
        setSelectedCharacter, setSelectedLanguageModelId, startNewChat, skipRestoration
    ]);

    return { activeChatRestored };
}