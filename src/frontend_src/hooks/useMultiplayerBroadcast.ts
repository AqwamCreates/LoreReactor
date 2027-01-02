// src/frontend_src/hooks/useMultiplayerBroadcast.ts

import { useCallback } from 'react';
import type { InteractionData } from '../types';
import { useRuntimeStore } from './useRuntimeStore';
import type { useMultiplayerSync } from './useMultiplayerSync';

interface UseMultiplayerBroadcastOptions {
    handleSetChatProtagonist: (id: string) => void;
    handleToggleParticipant: (id: string) => void;
    handleToggleContext: (id: string) => void;
    handleToggleLocation: (id: string) => void;
    handleToggleAudioTrack: (id: string) => void;
    handleToggleTransport: (id: string) => void;
    handleToggleEvent: (id: string) => void;
    handleActivateProfile: (id: string) => void;
    isMultiplayerChat: boolean;
    canBroadcastState: boolean;
    multiplayerSync: ReturnType<typeof useMultiplayerSync>; // type-only import, so no runtime cycle
    interactionData: InteractionData | null;
}

export function useMultiplayerBroadcast(options: UseMultiplayerBroadcastOptions) {
    const {
        handleSetChatProtagonist,
        handleToggleParticipant,
        handleToggleContext,
        handleToggleLocation,
        handleToggleAudioTrack,
        handleToggleTransport,
        handleToggleEvent,
        handleActivateProfile,
        isMultiplayerChat,
        canBroadcastState,
        multiplayerSync,
        interactionData,
    } = options;

    const allCharacters = useRuntimeStore(s => s.allCharacters);
    const allContexts = useRuntimeStore(s => s.allContexts);
    const allLocations = useRuntimeStore(s => s.allLocations);
    const allAudioTracks = useRuntimeStore(s => s.allAudioTracks);
    const allTransports = useRuntimeStore(s => s.allTransports);
    const allEvents = useRuntimeStore(s => s.allEvents);
    const allProfiles = useRuntimeStore(s => s.allProfiles);

    const handleSetProtagonistAndBroadcast = useCallback((charId: string) => {
        handleSetChatProtagonist(charId);

        if (isMultiplayerChat && multiplayerSync?.isConnected) {
            const char = allCharacters.find(c => c.id === charId)
                      || interactionData?.participants.find(p => p.id === charId);

            if (char) {
                multiplayerSync.sendProtagonist(char);
            }
        }
    }, [handleSetChatProtagonist, isMultiplayerChat, multiplayerSync, allCharacters, interactionData]);

    const handleToggleParticipantAndBroadcast = useCallback((charId: string) => {
        handleToggleParticipant(charId);
        if (canBroadcastState && interactionData) {
            const exists = interactionData.participants?.some(p => p.id === charId);
            const nextParticipants = exists
                ? interactionData.participants.filter(p => p.id !== charId)
                : (() => {
                    const found = allCharacters.find(c => c.id === charId);
                    return found ? [...interactionData.participants, found] : interactionData.participants;
                })();
            multiplayerSync.broadcastStateSync?.({ participants: nextParticipants });
        }
    }, [handleToggleParticipant, canBroadcastState, interactionData, allCharacters, multiplayerSync]);

    const handleToggleContextAndBroadcast = useCallback((contextId: string) => {
        handleToggleContext(contextId);
        if (canBroadcastState && interactionData) {
            const exists = interactionData.contexts?.some(c => c.id === contextId);
            const nextContexts = exists
                ? (interactionData.contexts || []).filter(c => c.id !== contextId)
                : (() => {
                    const found = allContexts.find(c => c.id === contextId);
                    return found ? [...(interactionData.contexts || []), found] : (interactionData.contexts || []);
                })();
            multiplayerSync.broadcastStateSync?.({ contexts: nextContexts });
        }
    }, [handleToggleContext, canBroadcastState, interactionData, allContexts, multiplayerSync]);

    const handleToggleLocationAndBroadcast = useCallback((locationId: string) => {
        handleToggleLocation(locationId);
        if (canBroadcastState && interactionData) {
            const exists = interactionData.locations?.some(l => l.id === locationId);
            const nextLocations = exists
                ? (interactionData.locations || []).filter(l => l.id !== locationId)
                : (() => {
                    const found = allLocations.find(l => l.id === locationId);
                    return found ? [...(interactionData.locations || []), found] : (interactionData.locations || []);
                })();
            multiplayerSync.broadcastStateSync?.({ locations: nextLocations });
        }
    }, [handleToggleLocation, canBroadcastState, interactionData, allLocations, multiplayerSync]);

    const handleToggleAudioTrackAndBroadcast = useCallback((trackId: string) => {
        handleToggleAudioTrack(trackId);
        if (canBroadcastState && interactionData) {
            const exists = interactionData.audioTracks?.some(t => t.id === trackId);
            const nextTracks = exists
                ? (interactionData.audioTracks || []).filter(t => t.id !== trackId)
                : (() => {
                    const found = allAudioTracks.find(t => t.id === trackId);
                    return found ? [...(interactionData.audioTracks || []), found] : (interactionData.audioTracks || []);
                })();
            multiplayerSync.broadcastStateSync?.({ audioTracks: nextTracks });
        }
    }, [handleToggleAudioTrack, canBroadcastState, interactionData, allAudioTracks, multiplayerSync]);

    const handleToggleTransportAndBroadcast = useCallback((transportId: string) => {
        handleToggleTransport(transportId);
        if (canBroadcastState && interactionData) {
            const exists = interactionData.transports?.some(t => t.id === transportId);
            const nextTransports = exists
                ? (interactionData.transports || []).filter(t => t.id !== transportId)
                : (() => {
                    const found = allTransports.find(t => t.id === transportId);
                    return found ? [...(interactionData.transports || []), found] : (interactionData.transports || []);
                })();
            multiplayerSync.broadcastStateSync?.({ transports: nextTransports });
        }
    }, [handleToggleTransport, canBroadcastState, interactionData, allTransports, multiplayerSync]);

    const handleToggleEventAndBroadcast = useCallback((eventId: string) => {
        handleToggleEvent(eventId);
        if (canBroadcastState && interactionData) {
            const exists = interactionData.events?.some(ev => ev.id === eventId);
            const nextEvents = exists
                ? (interactionData.events || []).filter(ev => ev.id !== eventId)
                : (() => {
                    const found = allEvents.find(ev => ev.id === eventId);
                    return found ? [...(interactionData.events || []), found] : (interactionData.events || []);
                })();
            multiplayerSync.broadcastStateSync?.({ events: nextEvents });
        }
    }, [handleToggleEvent, canBroadcastState, interactionData, allEvents, multiplayerSync]);

    const handleActivateProfileAndBroadcast = useCallback((profileId: string) => {
        handleActivateProfile(profileId);
        if (canBroadcastState && interactionData) {
            const targetProfile = interactionData.profile?.id === profileId
                ? undefined
                : allProfiles.find(p => p.id === profileId);
            multiplayerSync.broadcastStateSync?.({ profile: targetProfile });
        }
    }, [handleActivateProfile, canBroadcastState, interactionData, allProfiles, multiplayerSync]);

    return {
        handleSetProtagonistAndBroadcast,
        handleToggleParticipantAndBroadcast,
        handleToggleContextAndBroadcast,
        handleToggleLocationAndBroadcast,
        handleToggleAudioTrackAndBroadcast,
        handleToggleTransportAndBroadcast,
        handleToggleEventAndBroadcast,
        handleActivateProfileAndBroadcast,
    };
}