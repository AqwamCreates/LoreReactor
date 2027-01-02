// src/frontend_src/hooks/useEntityToggles.ts

import { useCallback, useMemo } from 'react';
import type {
    Character,
    Context,
    Location,
    AudioTrack,
    Transport,
    Event,
    InteractionData,
    MultiplayerData,
    HistoryMessage,
    SessionData,
} from '../types';
import {
    loadRawContext,
    loadRawLocation,
    loadRawAudioTrack,
    loadRawTransport,
    loadRawEvent,
} from '../storages/serverStorage';
import { useRuntimeStore, type RuntimeStoreState } from './useRuntimeStore';
import { createDefaultMultiplayerData } from '../dictionaries/defaults';
import { assignInitialLocationsIfNeeded } from '../utilities/initialPlacementLogic';

interface UseEntityTogglesOptions {
    interactionData: InteractionData | null;
    activeExtensionIds: string[];
    setActiveExtensionIds: (ids: string[]) => void;

    setSelectedLanguageModelId?: (id: string | null) => void;
    unloadAllRunningLanguageModels?: () => Promise<void>;

    setSelectedTextToSpeechModelId?: (id: string | null) => void;
    unloadAllRunningTextToSpeechModels?: () => Promise<void>;

    setSelectedSpeechToTextModelId?: (id: string | null) => void;
    unloadAllRunningSpeechToTextModels?: () => Promise<void>;

    setSelectedImageGenerationModelId?: (id: string | null) => void;
    unloadAllRunningImageGenerationModels?: () => Promise<void>;

    setSelectedVideoGenerationModelId?: (id: string | null) => void;
    unloadAllRunningVideoGenerationModels?: () => Promise<void>;

    setSelectedDecisionModelId?: (id: string | null) => void;
    unloadAllRunningDecisionModels?: () => Promise<void>;

    setInteractionData: (data: InteractionData) => void;
    setSelectedCharacter: (char: Character | null) => void;
    loadFullCharacter: (id: string) => Promise<Character | null>;
    addToast: (msg: string, type: 'success' | 'error' | 'info') => void;
}

type StrategyIdField =
    | 'selectedLanguageModelStrategyId'
    | 'selectedTextToSpeechModelStrategyId'
    | 'selectedSpeechToTextModelStrategyId'
    | 'selectedImageGenerationModelStrategyId'
    | 'selectedVideoGenerationModelStrategyId'
    | 'selectedDecisionModelStrategyId';

type ActiveStrategyField =
    | 'activeLanguageModelStrategy'
    | 'activeTextToSpeechModelStrategy'
    | 'activeSpeechToTextModelStrategy'
    | 'activeImageGenerationModelStrategy'
    | 'activeVideoGenerationModelStrategy'
    | 'activeDecisionModelStrategy';

type SelectedModelField =
    | 'selectedLanguageModel'
    | 'selectedTextToSpeechModel'
    | 'selectedSpeechToTextModel'
    | 'selectedImageGenerationModel'
    | 'selectedVideoGenerationModel'
    | 'selectedDecisionModel';

type SelectedModelIdField =
    | 'selectedLanguageModelId'
    | 'selectedTextToSpeechModelId'
    | 'selectedSpeechToTextModelId'
    | 'selectedImageGenerationModelId'
    | 'selectedVideoGenerationModelId'
    | 'selectedDecisionModelId';

export function useEntityToggles(options: UseEntityTogglesOptions) {
    const {
        interactionData,
        activeExtensionIds,
        setActiveExtensionIds,

        setSelectedLanguageModelId,
        unloadAllRunningLanguageModels,

        setSelectedTextToSpeechModelId,
        unloadAllRunningTextToSpeechModels,

        setSelectedSpeechToTextModelId,
        unloadAllRunningSpeechToTextModels,

        setSelectedImageGenerationModelId,
        unloadAllRunningImageGenerationModels,

        setSelectedVideoGenerationModelId,
        unloadAllRunningVideoGenerationModels,

        setSelectedDecisionModelId,
        unloadAllRunningDecisionModels,

        setInteractionData,
        setSelectedCharacter,
        loadFullCharacter,
        addToast,
    } = options;

    const allCharacters = useRuntimeStore((s) => s.assets.characters);
    const allProfiles = useRuntimeStore((s) => s.assets.profiles);
    const currentAccountId = useRuntimeStore((s) => s.currentAccountId);
    const multiplayerData = useRuntimeStore((s) => s.multiplayerData);
    const setSelectedCharacterId = useRuntimeStore((s) => s.setSelectedCharacterId);

    const checkAndCleanHistories = (
        histories: Record<string, HistoryMessage[]> | undefined,
        id: string,
    ) => {
        let hasChatMessages = false;
        const newHistories: Record<string, HistoryMessage[]> = {};

        for (const messages of Object.values(histories || {})) {
            if (messages.some((m) => m.character.id === id && m.messageType === 'chat')) {
                hasChatMessages = true;
                break;
            }
        }

        if (hasChatMessages) {
            return { hasChatMessages, histories };
        }

        for (const [locId, messages] of Object.entries(histories || {})) {
            const filtered = messages.filter((m) => m.character.id !== id);
            if (filtered.length > 0) {
                newHistories[locId] = filtered;
            }
        }
        return { hasChatMessages, histories: newHistories };
    };

    const handleToggleParticipant = useCallback(
        async (charId: string) => {
            if (!interactionData) return;

            const isParticipant = interactionData.participants.some((p) => p.id === charId);
            const isProtagonist = (interactionData.protagonistIds || []).includes(charId);

            if (isParticipant) {
                if (isProtagonist) {
                    const protagonistCount = interactionData.protagonistIds?.length || 0;
                    if (protagonistCount <= 1) {
                        addToast('Cannot remove the only protagonist.', 'error');
                        return;
                    }

                    const updatedProtagonistIds = (interactionData.protagonistIds || []).filter(
                        (id) => id !== charId,
                    );
                    const newActiveProtagonistId = updatedProtagonistIds[0];

                    const np = interactionData.participants.filter((p) => p.id !== charId);
                    const newActiveProtagonist = newActiveProtagonistId
                        ? np.find((p) => p.id === newActiveProtagonistId) ||
                          allCharacters.find((c) => c.id === newActiveProtagonistId) ||
                          null
                        : null;

                    const { histories: updatedHistories } = checkAndCleanHistories(
                        interactionData.interactionHistories,
                        charId,
                    );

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
                    const np = interactionData.participants.filter((p) => p.id !== charId);
                    const { histories: cleanedHistories } = checkAndCleanHistories(
                        interactionData.interactionHistories,
                        charId,
                    );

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
                const sh = allCharacters.find((c) => c.id === charId);
                if (!sh) return;

                let ch: Character | null = null;
                try {
                    ch = sh.languageModelTokenSampler ? sh : await loadFullCharacter(charId);
                } catch (e) {
                    console.error('[useEntityToggles] Failed to load character:', e);
                }
                if (!ch) return;

                const np = [...interactionData.participants, ch];
                let updatedData: InteractionData = {
                    ...interactionData,
                    participants: np,
                    lastUpdatedTimestamp: Date.now(),
                };
                updatedData = assignInitialLocationsIfNeeded(updatedData);

                setInteractionData(updatedData);
                addToast('Participant added.', 'info');
            }
        },
        [
            interactionData,
            allCharacters,
            setInteractionData,
            setSelectedCharacter,
            setSelectedCharacterId,
            loadFullCharacter,
            addToast,
        ],
    );

    const handleToggleContext = useCallback(
        async (contextId: string) => {
            if (!interactionData) return;
            const currentContexts = interactionData.contexts || [];

            try {
                let nc: Context[];
                if (currentContexts.some((c) => c.id === contextId)) {
                    nc = currentContexts.filter((c) => c.id !== contextId);
                } else {
                    const fromCatalog = useRuntimeStore
                        .getState()
                        .assets.contexts.find((c) => c.id === contextId);
                    const loaded = fromCatalog ?? (await loadRawContext(contextId));
                    nc = loaded ? [...currentContexts, loaded] : currentContexts;
                }

                setInteractionData({
                    ...interactionData,
                    contexts: nc,
                    lastUpdatedTimestamp: Date.now(),
                });
                addToast('Contexts updated.', 'info');
            } catch (e) {
                console.error('[useEntityToggles] Context toggle error:', e);
                addToast('Failed to update context.', 'error');
            }
        },
        [interactionData, setInteractionData, addToast],
    );

    const handleToggleLocation = useCallback(
        async (locationId: string) => {
            if (!interactionData) return;
            const currentLocations = interactionData.locations || [];

            try {
                let nl: Location[];
                if (currentLocations.some((l) => l.id === locationId)) {
                    nl = currentLocations.filter((l) => l.id !== locationId);
                } else {
                    const fromCatalog = useRuntimeStore
                        .getState()
                        .assets.locations.find((l) => l.id === locationId);
                    const loaded = fromCatalog ?? (await loadRawLocation(locationId));
                    nl = loaded ? [...currentLocations, loaded] : currentLocations;
                }

                setInteractionData({
                    ...interactionData,
                    locations: nl,
                    lastUpdatedTimestamp: Date.now(),
                });
                addToast('Locations updated.', 'info');
            } catch (e) {
                console.error('[useEntityToggles] Location toggle error:', e);
                addToast('Failed to update location.', 'error');
            }
        },
        [interactionData, setInteractionData, addToast],
    );

    const handleToggleAudioTrack = useCallback(
        async (trackId: string) => {
            if (!interactionData) return;
            const currentTracks = interactionData.audioTracks || [];

            try {
                let nt: AudioTrack[];
                if (currentTracks.some((t) => t.id === trackId)) {
                    nt = currentTracks.filter((t) => t.id !== trackId);
                } else {
                    const fromCatalog = useRuntimeStore
                        .getState()
                        .assets.audioTracks.find((t) => t.id === trackId);
                    const loaded = fromCatalog ?? (await loadRawAudioTrack(trackId));
                    nt = loaded ? [...currentTracks, loaded] : currentTracks;
                }

                setInteractionData({
                    ...interactionData,
                    audioTracks: nt,
                    lastUpdatedTimestamp: Date.now(),
                });
                addToast('Audio tracks updated.', 'info');
            } catch (e) {
                console.error('[useEntityToggles] Audio track toggle error:', e);
                addToast('Failed to update audio track.', 'error');
            }
        },
        [interactionData, setInteractionData, addToast],
    );

    const handleToggleTransport = useCallback(
        async (transportId: string) => {
            if (!interactionData) return;
            const currentTransports = interactionData.transports || [];

            try {
                let nt: Transport[];
                if (currentTransports.some((t) => t.id === transportId)) {
                    nt = currentTransports.filter((t) => t.id !== transportId);
                } else {
                    const fromCatalog = useRuntimeStore
                        .getState()
                        .assets.transports.find((t) => t.id === transportId);
                    const loaded = fromCatalog ?? (await loadRawTransport(transportId));
                    nt = loaded ? [...currentTransports, loaded] : currentTransports;
                }

                setInteractionData({
                    ...interactionData,
                    transports: nt,
                    lastUpdatedTimestamp: Date.now(),
                });
                addToast('Transports updated.', 'info');
            } catch (e) {
                console.error('[useEntityToggles] Transport toggle error:', e);
                addToast('Failed to update transport.', 'error');
            }
        },
        [interactionData, setInteractionData, addToast],
    );

    const handleToggleEvent = useCallback(
        async (eventId: string) => {
            if (!interactionData) return;
            const currentEvents = interactionData.events || [];

            try {
                let ne: Event[];
                if (currentEvents.some((ev) => ev.id === eventId)) {
                    ne = currentEvents.filter((ev) => ev.id !== eventId);
                } else {
                    const fromCatalog = useRuntimeStore
                        .getState()
                        .assets.events.find((ev) => ev.id === eventId);
                    const loaded = fromCatalog ?? (await loadRawEvent(eventId));
                    ne = loaded ? [...currentEvents, loaded] : currentEvents;
                }

                setInteractionData({
                    ...interactionData,
                    events: ne,
                    lastUpdatedTimestamp: Date.now(),
                });
                addToast('Events updated.', 'info');
            } catch (e) {
                console.error('[useEntityToggles] Event toggle error:', e);
                addToast('Failed to update event.', 'error');
            }
        },
        [interactionData, setInteractionData, addToast],
    );

    const handleSetChatProtagonist = useCallback(
        async (charId: string) => {
            if (!interactionData) return;
            const sh = allCharacters.find((c) => c.id === charId);
            if (!sh) return;

            let ch: Character | null = null;
            try {
                ch = sh.languageModelTokenSampler ? sh : await loadFullCharacter(charId);
            } catch (e) {
                console.error('[useEntityToggles] Failed to load character:', e);
            }
            if (!ch) return;

            const previousProtagonistId =
                currentAccountId && multiplayerData
                    ? multiplayerData.multiplayerDataAccountConfigurations?.[currentAccountId]
                          ?.protagonistCharacterId
                    : interactionData.protagonistIds?.[0];

            const otherAccountProtagonistIds = new Set<string>();
            if (multiplayerData?.multiplayerDataAccountConfigurations) {
                for (const [accId, config] of Object.entries(
                    multiplayerData.multiplayerDataAccountConfigurations,
                )) {
                    if (accId !== currentAccountId && config?.protagonistCharacterId) {
                        otherAccountProtagonistIds.add(config.protagonistCharacterId);
                    }
                }
            }

            const existingProtagonistIds = interactionData.protagonistIds || [];
            const filteredProtagonistIds = existingProtagonistIds.filter((pId) => {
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

            if (currentAccountId) {
                const baseMp: MultiplayerData = multiplayerData
                    ? { ...multiplayerData }
                    : createDefaultMultiplayerData();

                const existingCfg =
                    baseMp.multiplayerDataAccountConfigurations?.[currentAccountId] || {
                        isWhitelisted: true,
                        isBlacklisted: false,
                        isAdministrator: false,
                        canUseJoinerCharacterIds: true,
                        joinerCharacterIdsRequiresHosterApproval: false,
                        sharedHosterCharacterIds: [],
                        hosterCharacterIdsRequiresHosterApproval: false,
                        whitelistedCharacterIds: [],
                        blacklistedCharacterIds: [],
                        pendingCharacterIds: [],
                    };

                const updatedMultiplayerData: MultiplayerData = {
                    ...baseMp,
                    multiplayerDataAccountConfigurations: {
                        ...(baseMp.multiplayerDataAccountConfigurations ?? {}),
                        [currentAccountId]: {
                            ...existingCfg,
                            protagonistCharacterId: charId,
                        },
                    },
                    lastUpdatedTimestamp: Date.now(),
                };

                useRuntimeStore.setState({ multiplayerData: updatedMultiplayerData });
                void useRuntimeStore
                    .getState()
                    .saveAsset('multiplayerData', updatedMultiplayerData)
                    .catch((e: unknown) => {
                        console.error('[useEntityToggles] Failed to save multiplayer data:', e);
                    });
            }

            let uc: InteractionData = {
                ...interactionData,
                protagonistIds: updatedProtagonistIds,
                lastUpdatedTimestamp: Date.now(),
            };

            if (!uc.participants.find((p) => p.id === charId)) {
                uc.participants = [ch, ...uc.participants];
            }

            uc = assignInitialLocationsIfNeeded(uc);
            setInteractionData(uc);
            setSelectedCharacter(ch);
            setSelectedCharacterId(charId);
            addToast(`Switched to ${ch.name}.`, 'success');
        },
        [
            interactionData,
            allCharacters,
            currentAccountId,
            multiplayerData,
            setInteractionData,
            setSelectedCharacter,
            setSelectedCharacterId,
            loadFullCharacter,
            addToast,
        ],
    );

    const handleToggleExtension = useCallback(
        (extId: string) => {
            const nextIds = activeExtensionIds.includes(extId)
                ? activeExtensionIds.filter((id) => id !== extId)
                : [...activeExtensionIds, extId];
            setActiveExtensionIds(nextIds);
            addToast('Extensions updated.', 'info');
        },
        [activeExtensionIds, setActiveExtensionIds, addToast],
    );

    // ─── Unified Strategy Activator Across All 6 Modalities ───
    const toggleStrategyByModality = useCallback(
        async <T extends { id: string; name?: string }>(config: {
            sid: string | null;
            label: string;
            strategies: T[];
            selectedStrategyKey: StrategyIdField;
            activeStrategyKey: ActiveStrategyField;
            selectedModelKey: SelectedModelField;
            selectedModelIdKey: SelectedModelIdField;
            setManagerModelId?: (id: string | null) => void;
            unloadRunningModels?: () => Promise<void>;
        }) => {
            const store = useRuntimeStore.getState();
            const currentSelectedStrategyId = store[config.selectedStrategyKey] ?? null;

            if (!config.sid || currentSelectedStrategyId === config.sid) {
                useRuntimeStore.setState({
                    [config.activeStrategyKey]: null,
                } as Partial<RuntimeStoreState>);
                await store.updateSession({
                    [config.selectedStrategyKey]: null,
                } as Partial<SessionData>);

                if (config.unloadRunningModels) {
                    await config.unloadRunningModels();
                }
                addToast(`${config.label} strategy deactivated.`, 'info');
            } else {
                const strategy = config.strategies.find((s) => s.id === config.sid) ?? null;
                useRuntimeStore.setState({
                    [config.activeStrategyKey]: strategy,
                    [config.selectedModelKey]: null,
                } as Partial<RuntimeStoreState>);
                config.setManagerModelId?.(null);

                await store.updateSession({
                    [config.selectedStrategyKey]: config.sid,
                    [config.selectedModelIdKey]: null,
                } as Partial<SessionData>);

                if (config.unloadRunningModels) {
                    await config.unloadRunningModels();
                }

                addToast(
                    `${config.label} strategy "${strategy?.name || config.sid}" activated!`,
                    'success',
                );
            }
        },
        [addToast],
    );

    const handleActivateLanguageModelStrategy = useCallback(
        (sid: string | null) =>
            toggleStrategyByModality({
                sid,
                label: 'Language model',
                strategies: useRuntimeStore.getState().assets.languageModelStrategies,
                selectedStrategyKey: 'selectedLanguageModelStrategyId',
                activeStrategyKey: 'activeLanguageModelStrategy',
                selectedModelKey: 'selectedLanguageModel',
                selectedModelIdKey: 'selectedLanguageModelId',
                setManagerModelId: setSelectedLanguageModelId,
                unloadRunningModels: unloadAllRunningLanguageModels,
            }),
        [toggleStrategyByModality, setSelectedLanguageModelId, unloadAllRunningLanguageModels],
    );

    const handleActivateTextToSpeechModelStrategy = useCallback(
        (sid: string | null) =>
            toggleStrategyByModality({
                sid,
                label: 'Text to speech model',
                strategies: useRuntimeStore.getState().assets.textToSpeechModelStrategies,
                selectedStrategyKey: 'selectedTextToSpeechModelStrategyId',
                activeStrategyKey: 'activeTextToSpeechModelStrategy',
                selectedModelKey: 'selectedTextToSpeechModel',
                selectedModelIdKey: 'selectedTextToSpeechModelId',
                setManagerModelId: setSelectedTextToSpeechModelId,
                unloadRunningModels: unloadAllRunningTextToSpeechModels,
            }),
        [toggleStrategyByModality, setSelectedTextToSpeechModelId, unloadAllRunningTextToSpeechModels],
    );

    const handleActivateSpeechToTextModelStrategy = useCallback(
        (sid: string | null) =>
            toggleStrategyByModality({
                sid,
                label: 'Speech to text model',
                strategies: useRuntimeStore.getState().assets.speechToTextModelStrategies,
                selectedStrategyKey: 'selectedSpeechToTextModelStrategyId',
                activeStrategyKey: 'activeSpeechToTextModelStrategy',
                selectedModelKey: 'selectedSpeechToTextModel',
                selectedModelIdKey: 'selectedSpeechToTextModelId',
                setManagerModelId: setSelectedSpeechToTextModelId,
                unloadRunningModels: unloadAllRunningSpeechToTextModels,
            }),
        [toggleStrategyByModality, setSelectedSpeechToTextModelId, unloadAllRunningSpeechToTextModels],
    );

    const handleActivateImageGenerationModelStrategy = useCallback(
        (sid: string | null) =>
            toggleStrategyByModality({
                sid,
                label: 'Image generation model',
                strategies: useRuntimeStore.getState().assets.imageGenerationModelStrategies,
                selectedStrategyKey: 'selectedImageGenerationModelStrategyId',
                activeStrategyKey: 'activeImageGenerationModelStrategy',
                selectedModelKey: 'selectedImageGenerationModel',
                selectedModelIdKey: 'selectedImageGenerationModelId',
                setManagerModelId: setSelectedImageGenerationModelId,
                unloadRunningModels: unloadAllRunningImageGenerationModels,
            }),
        [toggleStrategyByModality, setSelectedImageGenerationModelId, unloadAllRunningImageGenerationModels],
    );

    const handleActivateVideoGenerationModelStrategy = useCallback(
        (sid: string | null) =>
            toggleStrategyByModality({
                sid,
                label: 'Video generation model',
                strategies: useRuntimeStore.getState().assets.videoGenerationModelStrategies,
                selectedStrategyKey: 'selectedVideoGenerationModelStrategyId',
                activeStrategyKey: 'activeVideoGenerationModelStrategy',
                selectedModelKey: 'selectedVideoGenerationModel',
                selectedModelIdKey: 'selectedVideoGenerationModelId',
                setManagerModelId: setSelectedVideoGenerationModelId,
                unloadRunningModels: unloadAllRunningVideoGenerationModels,
            }),
        [toggleStrategyByModality, setSelectedVideoGenerationModelId, unloadAllRunningVideoGenerationModels],
    );

    const handleActivateDecisionModelStrategy = useCallback(
        (sid: string | null) =>
            toggleStrategyByModality({
                sid,
                label: 'Decision model',
                strategies: useRuntimeStore.getState().assets.decisionModelStrategies,
                selectedStrategyKey: 'selectedDecisionModelStrategyId',
                activeStrategyKey: 'activeDecisionModelStrategy',
                selectedModelKey: 'selectedDecisionModel',
                selectedModelIdKey: 'selectedDecisionModelId',
                setManagerModelId: setSelectedDecisionModelId,
                unloadRunningModels: unloadAllRunningDecisionModels,
            }),
        [toggleStrategyByModality, setSelectedDecisionModelId, unloadAllRunningDecisionModels],
    );

    const handleActivateProfile = useCallback(
        (pid: string) => {
            if (!interactionData) return;
            if (interactionData.profile?.id === pid) {
                const uc: InteractionData = {
                    ...interactionData,
                    profile: undefined,
                    lastUpdatedTimestamp: Date.now(),
                };
                setInteractionData(uc);
                void useRuntimeStore.getState().updateSession({ selectedProfileId: null });
                addToast('Profile deactivated.', 'info');
            } else {
                const p = allProfiles.find((x) => x.id === pid);
                if (!p) return;
                const uc: InteractionData = {
                    ...interactionData,
                    profile: p,
                    lastUpdatedTimestamp: Date.now(),
                };
                setInteractionData(uc);
                void useRuntimeStore.getState().updateSession({ selectedProfileId: p.id });
                addToast(`Profile "${p.name}" activated!`, 'success');
            }
        },
        [interactionData, allProfiles, setInteractionData, addToast],
    );

    return useMemo(
        () => ({
            handleToggleParticipant,
            handleToggleContext,
            handleToggleLocation,
            handleToggleAudioTrack,
            handleToggleTransport,
            handleToggleEvent,
            handleSetChatProtagonist,
            handleToggleExtension,
            handleActivateLanguageModelStrategy,
            handleActivateTextToSpeechModelStrategy,
            handleActivateSpeechToTextModelStrategy,
            handleActivateImageGenerationModelStrategy,
            handleActivateVideoGenerationModelStrategy,
            handleActivateDecisionModelStrategy,
            handleActivateProfile,
        }),
        [
            handleToggleParticipant,
            handleToggleContext,
            handleToggleLocation,
            handleToggleAudioTrack,
            handleToggleTransport,
            handleToggleEvent,
            handleSetChatProtagonist,
            handleToggleExtension,
            handleActivateLanguageModelStrategy,
            handleActivateTextToSpeechModelStrategy,
            handleActivateSpeechToTextModelStrategy,
            handleActivateImageGenerationModelStrategy,
            handleActivateVideoGenerationModelStrategy,
            handleActivateDecisionModelStrategy,
            handleActivateProfile,
        ],
    );
}