// src/frontend_src/hooks/useEntityToggles.ts
import { useCallback } from 'react';
import type {
    Character,
    Context,
    Location,
    AudioTrack,
    Profile,
    LanguageModelStrategy,
    TextToSpeechModelStrategy,
    SpeechToTextModelStrategy,
    ImageGenerationModelStrategy,
    VideoGenerationModelStrategy,
    DecisionModelStrategy,
    InteractionData,
    MultiplayerData,
    HistoryMessage,
} from '../types';
import { loadRawContext, loadRawLocation, loadRawAudioTrack, saveRawMultiplayerData, saveRawSessionData } from '../storages/serverStorage';
import { assignInitialLocationsIfNeeded } from '../utilities/locationLogic';
import { useChatStore } from './useChatStore';
import { createDefaultMultiplayerData } from '../dictionaries/defaults';

interface UseEntityTogglesOptions {
    interactionData: InteractionData | null;
    allCharacters: Character[];
    activeExtensionIds: string[];
    setActiveExtensionIds: (ids: string[]) => void;
    allProfiles: Profile[];

    allLanguageModelStrategies: LanguageModelStrategy[];
    setActiveLanguageModelStrategy: (strategy: LanguageModelStrategy | null) => void;
    selectedLanguageModelStrategyId: string | null;
    setSelectedLanguageModelStrategyId: (id: string | null) => void;
    setSelectedLanguageModelId?: (id: string | null) => void;
    unloadAllRunningLanguageModels?: () => Promise<void>;

    allTextToSpeechModelStrategies?: TextToSpeechModelStrategy[];
    setActiveTextToSpeechModelStrategy?: (strategy: TextToSpeechModelStrategy | null) => void;
    selectedTextToSpeechModelStrategyId?: string | null;
    setSelectedTextToSpeechModelStrategyId?: (id: string | null) => void;
    setSelectedTextToSpeechModelId?: (id: string | null) => void;
    unloadAllRunningTextToSpeechModels?: () => Promise<void>;

    allSpeechToTextModelStrategies?: SpeechToTextModelStrategy[];
    setActiveSpeechToTextModelStrategy?: (strategy: SpeechToTextModelStrategy | null) => void;
    selectedSpeechToTextModelStrategyId?: string | null;
    setSelectedSpeechToTextModelStrategyId?: (id: string | null) => void;
    setSelectedSpeechToTextModelId?: (id: string | null) => void;
    unloadAllRunningSpeechToTextModels?: () => Promise<void>;

    allImageGenerationModelStrategies?: ImageGenerationModelStrategy[];
    setActiveImageGenerationModelStrategy?: (strategy: ImageGenerationModelStrategy | null) => void;
    selectedImageGenerationModelStrategyId?: string | null;
    setSelectedImageGenerationModelStrategyId?: (id: string | null) => void;
    setSelectedImageGenerationModelId?: (id: string | null) => void;
    unloadAllRunningImageGenerationModels?: () => Promise<void>;

    allVideoGenerationModelStrategies?: VideoGenerationModelStrategy[];
    setActiveVideoGenerationModelStrategy?: (strategy: VideoGenerationModelStrategy | null) => void;
    selectedVideoGenerationModelStrategyId?: string | null;
    setSelectedVideoGenerationModelStrategyId?: (id: string | null) => void;
    setSelectedVideoGenerationModelId?: (id: string | null) => void;
    unloadAllRunningVideoGenerationModels?: () => Promise<void>;

    allDecisionModelStrategies?: DecisionModelStrategy[];
    setActiveDecisionModelStrategy?: (strategy: DecisionModelStrategy | null) => void;
    selectedDecisionModelStrategyId?: string | null;
    setSelectedDecisionModelStrategyId?: (id: string | null) => void;
    setSelectedDecisionModelId?: (id: string | null) => void;
    unloadAllRunningDecisionModels?: () => Promise<void>;

    setInteractionData: (data: InteractionData) => void;
    setSelectedCharacter: (char: Character | null) => void;
    setSelectedCharacterId: (id: string | null) => void;
    loadFullCharacter: (id: string) => Promise<Character | null>;
    addToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function useEntityToggles(options: UseEntityTogglesOptions) {
    const {
        interactionData,
        allCharacters,
        activeExtensionIds,
        setActiveExtensionIds,
        allProfiles,

        allLanguageModelStrategies,
        setActiveLanguageModelStrategy,
        selectedLanguageModelStrategyId,
        setSelectedLanguageModelStrategyId,
        setSelectedLanguageModelId,
        unloadAllRunningLanguageModels,

        allTextToSpeechModelStrategies = [],
        setActiveTextToSpeechModelStrategy,
        selectedTextToSpeechModelStrategyId = null,
        setSelectedTextToSpeechModelStrategyId,
        setSelectedTextToSpeechModelId,
        unloadAllRunningTextToSpeechModels,

        allSpeechToTextModelStrategies = [],
        setActiveSpeechToTextModelStrategy,
        selectedSpeechToTextModelStrategyId = null,
        setSelectedSpeechToTextModelStrategyId,
        setSelectedSpeechToTextModelId,
        unloadAllRunningSpeechToTextModels,

        allImageGenerationModelStrategies = [],
        setActiveImageGenerationModelStrategy,
        selectedImageGenerationModelStrategyId = null,
        setSelectedImageGenerationModelStrategyId,
        setSelectedImageGenerationModelId,
        unloadAllRunningImageGenerationModels,

        allVideoGenerationModelStrategies = [],
        setActiveVideoGenerationModelStrategy,
        selectedVideoGenerationModelStrategyId = null,
        setSelectedVideoGenerationModelStrategyId,
        setSelectedVideoGenerationModelId,
        unloadAllRunningVideoGenerationModels,

        allDecisionModelStrategies = [],
        setActiveDecisionModelStrategy,
        selectedDecisionModelStrategyId = null,
        setSelectedDecisionModelStrategyId,
        setSelectedDecisionModelId,
        unloadAllRunningDecisionModels,

        setInteractionData,
        setSelectedCharacter,
        setSelectedCharacterId,
        loadFullCharacter,
        addToast,
    } = options;

    const currentAccountId = useChatStore(s => s.currentAccountId);
    const multiplayerData = useChatStore(s => s.multiplayerData);

    const checkAndCleanHistories = (histories: Record<string, HistoryMessage[]> | undefined, id: string) => {
        let hasChatMessages = false;
        const newHistories: Record<string, HistoryMessage[]> = {};

        for (const messages of Object.values(histories || {})) {
            if (messages.some(m => m.character.id === id && m.messageType === 'chat')) {
                hasChatMessages = true;
                break;
            }
        }

        if (hasChatMessages) {
            return { hasChatMessages, histories };
        }

        for (const [locId, messages] of Object.entries(histories || {})) {
            const filtered = messages.filter(m => m.character.id !== id);
            if (filtered.length > 0) {
                newHistories[locId] = filtered;
            }
        }
        return { hasChatMessages, histories: newHistories };
    };

    const handleToggleParticipant = useCallback(async (charId: string) => {
        if (!interactionData) return;

        const isParticipant = interactionData.participants.some(p => p.id === charId);
        const isProtagonist = (interactionData.protagonistIds || []).includes(charId);

        if (isParticipant) {
            if (isProtagonist) {
                const protagonistCount = interactionData.protagonistIds?.length || 0;
                if (protagonistCount <= 1) {
                    addToast('Cannot remove the only protagonist.', 'error');
                    return;
                }

                const updatedProtagonistIds = (interactionData.protagonistIds || []).filter(id => id !== charId);
                const newActiveProtagonistId = updatedProtagonistIds[0];

                const np = interactionData.participants.filter(p => p.id !== charId);
                const newActiveProtagonist = newActiveProtagonistId
                    ? np.find(p => p.id === newActiveProtagonistId) || allCharacters.find(c => c.id === newActiveProtagonistId) || null
                    : null;

                const { histories: updatedHistories } = checkAndCleanHistories(interactionData.interactionHistories, charId);

                const updatedData: InteractionData = {
                    ...interactionData,
                    participants: np,
                    protagonistIds: updatedProtagonistIds,
                    interactionHistories: updatedHistories as Record<string, HistoryMessage[]>,
                    lastUpdatedTimestamp: Date.now(),
                };

                setInteractionData(updatedData);
                setSelectedCharacter(newActiveProtagonist);
                if (newActiveProtagonist) setSelectedCharacterId(newActiveProtagonist.id);
                addToast('Protagonist removed.', 'info');
            } else {
                const np = interactionData.participants.filter(p => p.id !== charId);
                const { histories: cleanedHistories } = checkAndCleanHistories(interactionData.interactionHistories, charId);

                const updatedData: InteractionData = {
                    ...interactionData,
                    participants: np,
                    interactionHistories: cleanedHistories as Record<string, HistoryMessage[]>,
                    lastUpdatedTimestamp: Date.now(),
                };

                setInteractionData(updatedData);
                addToast('Participant removed.', 'info');
            }
        } else {
            const sh = allCharacters.find(c => c.id === charId);
            if (!sh) return;

            let ch: Character | null = null;
            try {
                ch = sh.languageModelTokenSampler ? sh : await loadFullCharacter(charId);
            } catch (e) {
                console.error('[useEntityToggles] Failed to load character:', e);
            }
            if (!ch) return;

            const np = [...interactionData.participants, ch];
            let updatedData = { ...interactionData, participants: np, lastUpdatedTimestamp: Date.now() };
            updatedData = assignInitialLocationsIfNeeded(updatedData);

            setInteractionData(updatedData);
            addToast('Participant added.', 'info');
        }
    }, [interactionData, allCharacters, setInteractionData, setSelectedCharacter, setSelectedCharacterId, loadFullCharacter, addToast]);

    const handleToggleContext = useCallback(async (contextId: string) => {
        if (!interactionData) return;
        const currentContexts = interactionData.contexts || [];
        const ids = currentContexts.map(c => c.id);

        try {
            let nc: Context[];
            if (ids.includes(contextId)) {
                nc = currentContexts.filter(c => c.id !== contextId);
            } else {
                const loaded = await loadRawContext(contextId);
                nc = loaded ? [...currentContexts, loaded] : currentContexts;
            }

            setInteractionData({ ...interactionData, contexts: nc, lastUpdatedTimestamp: Date.now() });
            addToast('Contexts updated.', 'info');
        } catch (e) {
            console.error('[useEntityToggles] Context toggle error:', e);
            addToast('Failed to update context.', 'error');
        }
    }, [interactionData, setInteractionData, addToast]);

    const handleToggleLocation = useCallback(async (locationId: string) => {
        if (!interactionData) return;
        const currentLocations = interactionData.locations || [];
        const ids = currentLocations.map(l => l.id);

        try {
            let nl: Location[];
            if (ids.includes(locationId)) {
                nl = currentLocations.filter(l => l.id !== locationId);
            } else {
                const loaded = await loadRawLocation(locationId);
                nl = loaded ? [...currentLocations, loaded] : currentLocations;
            }

            setInteractionData({ ...interactionData, locations: nl, lastUpdatedTimestamp: Date.now() });
            addToast('Locations updated.', 'info');
        } catch (e) {
            console.error('[useEntityToggles] Location toggle error:', e);
            addToast('Failed to update location.', 'error');
        }
    }, [interactionData, setInteractionData, addToast]);

    const handleToggleAudioTrack = useCallback(async (trackId: string) => {
        if (!interactionData) return;
        const currentTracks = interactionData.audioTracks || [];
        const ids = currentTracks.map(t => t.id);

        try {
            let nt: AudioTrack[];
            if (ids.includes(trackId)) {
                nt = currentTracks.filter(t => t.id !== trackId);
            } else {
                const loaded = await loadRawAudioTrack(trackId);
                nt = loaded ? [...currentTracks, loaded] : currentTracks;
            }

            setInteractionData({ ...interactionData, audioTracks: nt, lastUpdatedTimestamp: Date.now() });
            addToast('Audio tracks updated.', 'info');
        } catch (e) {
            console.error('[useEntityToggles] Audio track toggle error:', e);
            addToast('Failed to update audio track.', 'error');
        }
    }, [interactionData, setInteractionData, addToast]);

    const handleSetChatProtagonist = useCallback(async (charId: string) => {
        if (!interactionData) return;
        const sh = allCharacters.find(c => c.id === charId);
        if (!sh) return;

        let ch: Character | null = null;
        try {
            ch = sh.languageModelTokenSampler ? sh : await loadFullCharacter(charId);
        } catch (e) {
            console.error('[useEntityToggles] Failed to load character:', e);
        }
        if (!ch) return;

        const previousProtagonistId = currentAccountId && multiplayerData
            ? multiplayerData.multiplayerDataAccountConfigurations?.[currentAccountId]?.protagonistCharacterId
            : interactionData.protagonistIds?.[0];

        const otherAccountProtagonistIds = new Set<string>();
        if (multiplayerData?.multiplayerDataAccountConfigurations) {
            for (const [accId, config] of Object.entries(multiplayerData.multiplayerDataAccountConfigurations)) {
                if (accId !== currentAccountId && config?.protagonistCharacterId) {
                    otherAccountProtagonistIds.add(config.protagonistCharacterId);
                }
            }
        }

        const existingProtagonistIds = interactionData.protagonistIds || [];
        const filteredProtagonistIds = existingProtagonistIds.filter(pId => {
            if (pId === charId) return false;
            if (pId === previousProtagonistId && !otherAccountProtagonistIds.has(pId)) {
                return false;
            }
            if (!currentAccountId || otherAccountProtagonistIds.size === 0) {
                return false;
            }
            return otherAccountProtagonistIds.has(pId);
        });

        const updatedProtagonistIds = [charId, ...filteredProtagonistIds];

        let updatedMultiplayerData: MultiplayerData | undefined = multiplayerData ? { ...multiplayerData } : undefined;
        if (currentAccountId) {
            if (!updatedMultiplayerData) {
                updatedMultiplayerData = createDefaultMultiplayerData();
            }

            const existingCfg = updatedMultiplayerData.multiplayerDataAccountConfigurations?.[currentAccountId] || {
                isWhitelisted: true, isBlacklisted: false, isAdministrator: false,
                canUseJoinerCharacterIds: true,
                joinerCharacterIdsRequiresHosterApproval: false,
                sharedHosterCharacterIds: [],
                hosterCharacterIdsRequiresHosterApproval: false,
                whitelistedCharacterIds: [], blacklistedCharacterIds: [], pendingCharacterIds: []
            };

            updatedMultiplayerData = {
                ...updatedMultiplayerData,
                multiplayerDataAccountConfigurations: {
                    ...(updatedMultiplayerData.multiplayerDataAccountConfigurations ?? {}),
                    [currentAccountId]: {
                        ...existingCfg,
                        protagonistCharacterId: charId,
                    }
                },
                lastUpdatedTimestamp: Date.now(),
            };

            useChatStore.setState({ multiplayerData: updatedMultiplayerData });
            saveRawMultiplayerData(updatedMultiplayerData).catch((e: unknown) => {
                console.error('[useEntityToggles] Failed to save multiplayer data:', e);
            });
        }

        let uc: InteractionData = {
            ...interactionData,
            protagonistIds: updatedProtagonistIds,
            lastUpdatedTimestamp: Date.now(),
        };

        if (!uc.participants.find(p => p.id === charId)) {
            uc.participants = [ch, ...uc.participants];
        }

        uc = assignInitialLocationsIfNeeded(uc);
        setInteractionData(uc);
        setSelectedCharacter(ch);
        setSelectedCharacterId(charId);
        addToast(`Switched to ${ch.name}.`, 'success');
    }, [interactionData, allCharacters, currentAccountId, multiplayerData, setInteractionData, setSelectedCharacter, setSelectedCharacterId, loadFullCharacter, addToast]);

    const handleToggleExtension = useCallback((extId: string) => {
        const nextIds = activeExtensionIds.includes(extId)
            ? activeExtensionIds.filter(id => id !== extId)
            : [...activeExtensionIds, extId];
        setActiveExtensionIds(nextIds);
        addToast('Extensions updated.', 'info');
    }, [activeExtensionIds, setActiveExtensionIds, addToast]);

    // ─── MUTUALLY EXCLUSIVE: Activating/Deactivating a Language Model Strategy cleans up local VRAM ───
    const handleActivateLanguageModelStrategy = useCallback(async (sid: string | null) => {
        if (!sid || selectedLanguageModelStrategyId === sid) {
            setSelectedLanguageModelStrategyId(null);
            setActiveLanguageModelStrategy(null);
            saveRawSessionData({ selectedLanguageModelStrategyId: null });
            if (unloadAllRunningLanguageModels) {
                await unloadAllRunningLanguageModels();
            }
            addToast('Language model strategy deactivated.', 'info');
        } else {
            const strategy = allLanguageModelStrategies.find(s => s.id === sid);
            setSelectedLanguageModelStrategyId(sid);
            setActiveLanguageModelStrategy(strategy ?? null);
            saveRawSessionData({ selectedLanguageModelStrategyId: sid });

            // Deselect any active model from session state
            setSelectedLanguageModelId?.(null);
            useChatStore.setState({ selectedLanguageModel: null, selectedLanguageModelId: null });
            saveRawSessionData({ selectedLanguageModelId: null });

            // Unload all currently running local models from VRAM
            if (unloadAllRunningLanguageModels) {
                await unloadAllRunningLanguageModels();
            }

            addToast(`Language model strategy "${strategy?.name || sid}" activated!`, 'success');
        }
    }, [selectedLanguageModelStrategyId, allLanguageModelStrategies, setSelectedLanguageModelStrategyId, setActiveLanguageModelStrategy, setSelectedLanguageModelId, unloadAllRunningLanguageModels, addToast]);

    // ─── MUTUALLY EXCLUSIVE: Activating/Deactivating a Text to Speech Model Strategy cleans up local VRAM ───
    const handleActivateTextToSpeechModelStrategy = useCallback(async (sid: string | null) => {
        if (!sid || selectedTextToSpeechModelStrategyId === sid) {
            setSelectedTextToSpeechModelStrategyId?.(null);
            setActiveTextToSpeechModelStrategy?.(null);
            useChatStore.setState({ activeTextToSpeechModelStrategy: null, selectedTextToSpeechModelStrategyId: null });
            saveRawSessionData({ selectedTextToSpeechModelStrategyId: null });
            if (unloadAllRunningTextToSpeechModels) {
                await unloadAllRunningTextToSpeechModels();
            }
            addToast('Text to speech model strategy deactivated.', 'info');
        } else {
            const strategy = allTextToSpeechModelStrategies.find(s => s.id === sid);
            setSelectedTextToSpeechModelStrategyId?.(sid);
            setActiveTextToSpeechModelStrategy?.(strategy ?? null);
            useChatStore.setState({ activeTextToSpeechModelStrategy: strategy ?? null, selectedTextToSpeechModelStrategyId: sid });
            saveRawSessionData({ selectedTextToSpeechModelStrategyId: sid });

            // Deselect any active text to speech model from session state
            setSelectedTextToSpeechModelId?.(null);
            useChatStore.setState({ selectedTextToSpeechModel: null, selectedTextToSpeechModelId: null });
            saveRawSessionData({ selectedTextToSpeechModelId: null });

            // Unload all currently running local text to speech models from VRAM
            if (unloadAllRunningTextToSpeechModels) {
                await unloadAllRunningTextToSpeechModels();
            }

            addToast(`Text to speech model strategy "${strategy?.name || sid}" activated!`, 'success');
        }
    }, [selectedTextToSpeechModelStrategyId, allTextToSpeechModelStrategies, setSelectedTextToSpeechModelStrategyId, setActiveTextToSpeechModelStrategy, setSelectedTextToSpeechModelId, unloadAllRunningTextToSpeechModels, addToast]);

    // ─── MUTUALLY EXCLUSIVE: Activating/Deactivating a Speech to Text Model Strategy cleans up local VRAM ───
    const handleActivateSpeechToTextModelStrategy = useCallback(async (sid: string | null) => {
        if (!sid || selectedSpeechToTextModelStrategyId === sid) {
            setSelectedSpeechToTextModelStrategyId?.(null);
            setActiveSpeechToTextModelStrategy?.(null);
            useChatStore.setState({ activeSpeechToTextModelStrategy: null, selectedSpeechToTextModelStrategyId: null });
            saveRawSessionData({ selectedSpeechToTextModelStrategyId: null });
            if (unloadAllRunningSpeechToTextModels) {
                await unloadAllRunningSpeechToTextModels();
            }
            addToast('Speech to text model strategy deactivated.', 'info');
        } else {
            const strategy = allSpeechToTextModelStrategies.find(s => s.id === sid);
            setSelectedSpeechToTextModelStrategyId?.(sid);
            setActiveSpeechToTextModelStrategy?.(strategy ?? null);
            useChatStore.setState({ activeSpeechToTextModelStrategy: strategy ?? null, selectedSpeechToTextModelStrategyId: sid });
            saveRawSessionData({ selectedSpeechToTextModelStrategyId: sid });

            // Deselect any active speech to text model from session state
            setSelectedSpeechToTextModelId?.(null);
            useChatStore.setState({ selectedSpeechToTextModel: null, selectedSpeechToTextModelId: null });
            saveRawSessionData({ selectedSpeechToTextModelId: null });

            // Unload all currently running local speech to text models from VRAM
            if (unloadAllRunningSpeechToTextModels) {
                await unloadAllRunningSpeechToTextModels();
            }

            addToast(`Speech to text model strategy "${strategy?.name || sid}" activated!`, 'success');
        }
    }, [selectedSpeechToTextModelStrategyId, allSpeechToTextModelStrategies, setSelectedSpeechToTextModelStrategyId, setActiveSpeechToTextModelStrategy, setSelectedSpeechToTextModelId, unloadAllRunningSpeechToTextModels, addToast]);

    // ─── MUTUALLY EXCLUSIVE: Activating/Deactivating an Image Generation Model Strategy cleans up local VRAM ───
    const handleActivateImageGenerationModelStrategy = useCallback(async (sid: string | null) => {
        if (!sid || selectedImageGenerationModelStrategyId === sid) {
            setSelectedImageGenerationModelStrategyId?.(null);
            setActiveImageGenerationModelStrategy?.(null);
            useChatStore.setState({ activeImageGenerationModelStrategy: null, selectedImageGenerationModelStrategyId: null });
            saveRawSessionData({ selectedImageGenerationModelStrategyId: null });
            if (unloadAllRunningImageGenerationModels) {
                await unloadAllRunningImageGenerationModels();
            }
            addToast('Image generation model strategy deactivated.', 'info');
        } else {
            const strategy = allImageGenerationModelStrategies.find(s => s.id === sid);
            setSelectedImageGenerationModelStrategyId?.(sid);
            setActiveImageGenerationModelStrategy?.(strategy ?? null);
            useChatStore.setState({ activeImageGenerationModelStrategy: strategy ?? null, selectedImageGenerationModelStrategyId: sid });
            saveRawSessionData({ selectedImageGenerationModelStrategyId: sid });

            // Deselect any active image model from session state
            setSelectedImageGenerationModelId?.(null);
            useChatStore.setState({ selectedImageGenerationModel: null, selectedImageGenerationModelId: null });
            saveRawSessionData({ selectedImageGenerationModelId: null });

            // Unload all currently running local image models from VRAM
            if (unloadAllRunningImageGenerationModels) {
                await unloadAllRunningImageGenerationModels();
            }

            addToast(`Image generation model strategy "${strategy?.name || sid}" activated!`, 'success');
        }
    }, [selectedImageGenerationModelStrategyId, allImageGenerationModelStrategies, setSelectedImageGenerationModelStrategyId, setActiveImageGenerationModelStrategy, setSelectedImageGenerationModelId, unloadAllRunningImageGenerationModels, addToast]);

    // ─── MUTUALLY EXCLUSIVE: Activating/Deactivating a Video Generation Model Strategy cleans up local VRAM ───
    const handleActivateVideoGenerationModelStrategy = useCallback(async (sid: string | null) => {
        if (!sid || selectedVideoGenerationModelStrategyId === sid) {
            setSelectedVideoGenerationModelStrategyId?.(null);
            setActiveVideoGenerationModelStrategy?.(null);
            useChatStore.setState({ activeVideoGenerationModelStrategy: null, selectedVideoGenerationModelStrategyId: null });
            saveRawSessionData({ selectedVideoGenerationModelStrategyId: null });
            if (unloadAllRunningVideoGenerationModels) {
                await unloadAllRunningVideoGenerationModels();
            }
            addToast('Video generation model strategy deactivated.', 'info');
        } else {
            const strategy = allVideoGenerationModelStrategies.find(s => s.id === sid);
            setSelectedVideoGenerationModelStrategyId?.(sid);
            setActiveVideoGenerationModelStrategy?.(strategy ?? null);
            useChatStore.setState({ activeVideoGenerationModelStrategy: strategy ?? null, selectedVideoGenerationModelStrategyId: sid });
            saveRawSessionData({ selectedVideoGenerationModelStrategyId: sid });

            // Deselect any active video model from session state
            setSelectedVideoGenerationModelId?.(null);
            useChatStore.setState({ selectedVideoGenerationModel: null, selectedVideoGenerationModelId: null });
            saveRawSessionData({ selectedVideoGenerationModelId: null });

            // Unload all currently running local video models from VRAM
            if (unloadAllRunningVideoGenerationModels) {
                await unloadAllRunningVideoGenerationModels();
            }

            addToast(`Video generation model strategy "${strategy?.name || sid}" activated!`, 'success');
        }
    }, [selectedVideoGenerationModelStrategyId, allVideoGenerationModelStrategies, setSelectedVideoGenerationModelStrategyId, setActiveVideoGenerationModelStrategy, setSelectedVideoGenerationModelId, unloadAllRunningVideoGenerationModels, addToast]);

    // ─── MUTUALLY EXCLUSIVE: Activating/Deactivating a Decision Model Strategy cleans up local VRAM ───
    const handleActivateDecisionModelStrategy = useCallback(async (sid: string | null) => {
        if (!sid || selectedDecisionModelStrategyId === sid) {
            setSelectedDecisionModelStrategyId?.(null);
            setActiveDecisionModelStrategy?.(null);
            useChatStore.setState({ activeDecisionModelStrategy: null, selectedDecisionModelStrategyId: null });
            saveRawSessionData({ selectedDecisionModelStrategyId: null });
            if (unloadAllRunningDecisionModels) {
                await unloadAllRunningDecisionModels();
            }
            addToast('Decision model strategy deactivated.', 'info');
        } else {
            const strategy = allDecisionModelStrategies.find(s => s.id === sid);
            setSelectedDecisionModelStrategyId?.(sid);
            setActiveDecisionModelStrategy?.(strategy ?? null);
            useChatStore.setState({ activeDecisionModelStrategy: strategy ?? null, selectedDecisionModelStrategyId: sid });
            saveRawSessionData({ selectedDecisionModelStrategyId: sid });

            // Deselect any active decision model from session state
            setSelectedDecisionModelId?.(null);
            useChatStore.setState({ selectedDecisionModel: null, selectedDecisionModelId: null });
            saveRawSessionData({ selectedDecisionModelId: null });

            // Unload all currently running local decision models from VRAM
            if (unloadAllRunningDecisionModels) {
                await unloadAllRunningDecisionModels();
            }

            addToast(`Decision model strategy "${strategy?.name || sid}" activated!`, 'success');
        }
    }, [selectedDecisionModelStrategyId, allDecisionModelStrategies, setSelectedDecisionModelStrategyId, setActiveDecisionModelStrategy, setSelectedDecisionModelId, unloadAllRunningDecisionModels, addToast]);

    const handleActivateProfile = useCallback((pid: string) => {
        if (!interactionData) return;
        if (interactionData.profile?.id === pid) {
            const uc = { ...interactionData, profile: undefined, lastUpdatedTimestamp: Date.now() };
            setInteractionData(uc);
            addToast('Profile deactivated.', 'info');
        } else {
            const p = allProfiles.find(x => x.id === pid);
            if (!p) return;
            const uc = { ...interactionData, profile: p, lastUpdatedTimestamp: Date.now() };
            setInteractionData(uc);
            addToast(`Profile "${p.name}" activated!`, 'success');
        }
    }, [interactionData, allProfiles, setInteractionData, addToast]);

    return {
        handleToggleParticipant,
        handleToggleContext,
        handleToggleLocation,
        handleToggleAudioTrack,
        handleSetChatProtagonist,
        handleToggleExtension,
        handleActivateLanguageModelStrategy,
        handleActivateTextToSpeechModelStrategy,
        handleActivateSpeechToTextModelStrategy,
        handleActivateImageGenerationModelStrategy,
        handleActivateVideoGenerationModelStrategy,
        handleActivateDecisionModelStrategy,
        handleActivateProfile,
    };
}