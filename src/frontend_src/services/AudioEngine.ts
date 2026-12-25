// src/frontend_src/services/AudioEngine.ts

import type {
    AudioTrack,
    InteractionData,
    PromptBlock,
    Location,
    RegularExpressionTrigger,
    Character,
    TextMessage,
    ChatMessage,
} from '../types';
import {
    getUniversalMessageFilterFlags,
    sanitizeThinkingSyntax,
    sanitizeToolSyntax,
} from '../utilities/promptLogic';
import { getAudioTrackUrl } from '../storages/serverStorage';
import { mediaCache, normalizeMediaCacheKey } from './MediaCache';
import { MultiplayerEvents } from './MultiplayerEvents';
import { getPerspectiveMessageHistory } from '../utilities/timelineLogic';
import { findLatestMessage } from '../utilities/messageLogic';
import { getCoLocatedParticipants } from '../utilities/locationLogic';
import { getTransportCurrentLocationId } from '../utilities/transportLogic';
import { evaluateEventsForCharacter } from '../utilities/eventLogic';
import { isEntityActiveWithCache, type CombinationCache } from '../utilities/triggerLogic';
import { characterExternalTextMessageTypes } from '../dictionaries/messageTypes';

interface ActiveTrackState {
    track: AudioTrack;
    source: AudioBufferSourceNode | null;
    gainNode: GainNode;
    targetVolume: number;
    isPlaying: boolean;
    isStopping: boolean;
    fadeInEndTime: number;
    stopTimeoutId: ReturnType<typeof setTimeout> | null;
}

const MEDIA_REQUEST_RETRY_COOLDOWN_MS = 10_000;

/**
 * Tests if any trigger in the array matches the given search space.
 */
function doesAnyTriggerMatch(triggers: RegularExpressionTrigger[] | undefined, searchSpace: string): boolean {
    if (!triggers || triggers.length === 0) return false;
    for (const trigger of triggers) {
        if (!trigger.trigger) continue;
        try {
            const regex = new RegExp(trigger.trigger, 'i');
            if (regex.test(searchSpace)) return true;
        } catch { /* invalid regex, skip */ }
    }
    return false;
}

export class AudioEngine {
    private context: AudioContext | null = null;
    private masterGain: GainNode | null = null;
    private activeTracks: Map<string, ActiveTrackState> = new Map();
    private stoppingStates: Set<ActiveTrackState> = new Set();
    private bufferCache: Map<string, AudioBuffer> = new Map();
    private inFlightLoads: Map<string, Promise<AudioBuffer | null>> = new Map();
    private pendingMediaRequests: Map<string, number> = new Map();
    private globalVolumeOverride = -1;
    private animationFrameId: number | null = null;
    private previousLocationIds: Map<string, string | undefined> = new Map();
    private mediaUnsubscribe: (() => void) | null = null;

    constructor() {
        this.mediaUnsubscribe = MultiplayerEvents.on('mediaCacheUpdated', (updatedPath: string) => {
            const updatedKey = normalizeMediaCacheKey(updatedPath);
            if (updatedKey) {
                this.pendingMediaRequests.delete(updatedKey);
            }

            for (const [trackId, state] of this.activeTracks.entries()) {
                if (state.isPlaying || state.isStopping) continue;

                const resolvedUrl = getAudioTrackUrl(state.track.id, state.track.filename);
                const cacheKey = `${state.track.id}:${state.track.filename}`;
                const hasCachedAudio =
                    (resolvedUrl ? mediaCache.has(resolvedUrl) : false) ||
                    mediaCache.has(cacheKey) ||
                    mediaCache.has(state.track.filename);

                if (!hasCachedAudio) continue;

                void this.loadBuffer(state.track.id, state.track.filename).then(buffer => {
                    if (!buffer || state.isStopping || this.activeTracks.get(trackId) !== state) return;
                    this.playTrackBuffer(state, buffer);
                });
            }
        });
    }

    private ensureContext(): AudioContext {
        if (!this.context) {
            this.context = new AudioContext();
            this.masterGain = this.context.createGain();
            this.masterGain.connect(this.context.destination);
            this.masterGain.gain.value = 1;
        }
        if (this.context.state === 'suspended') {
            void this.context.resume();
        }
        return this.context;
    }

    initialize(): void {
        this.ensureContext();
    }

    setGlobalVolume(volume: number): void {
        this.globalVolumeOverride = volume;
        for (const state of this.activeTracks.values()) {
            const effectiveVolume = volume >= 0 ? volume : state.track.volume;
            state.targetVolume = effectiveVolume;
        }
    }

    private getEffectiveVolume(track: AudioTrack): number {
        if (this.globalVolumeOverride >= 0) return this.globalVolumeOverride;
        return track.volume;
    }

    private requestRemoteAudioIfNeeded(requestPath: string): void {
        if (!requestPath || requestPath.startsWith('data:')) return;

        const normalizedKey = normalizeMediaCacheKey(requestPath);
        if (!normalizedKey) return;

        const now = Date.now();
        const lastRequestedAt = this.pendingMediaRequests.get(normalizedKey);
        if (lastRequestedAt !== undefined && now - lastRequestedAt < MEDIA_REQUEST_RETRY_COOLDOWN_MS) {
            return;
        }

        this.pendingMediaRequests.set(normalizedKey, now);
        MultiplayerEvents.emit('requestMediaAsset', {
            assetType: 'audio',
            pathOrFilename: requestPath,
        });
    }

    private async loadBuffer(audioTrackId: string, filename: string): Promise<AudioBuffer | null> {
        if (!filename) return null;

        const cacheKey = `${audioTrackId}:${filename}`;
        const cached = this.bufferCache.get(cacheKey);
        if (cached) return cached;

        const existingLoad = this.inFlightLoads.get(cacheKey);
        if (existingLoad) return existingLoad;

        const loadPromise = (async (): Promise<AudioBuffer | null> => {
            const isDirect =
                filename.startsWith('data:') ||
                filename.startsWith('http://') ||
                filename.startsWith('https://');
            const resolvedTrackUrl = isDirect ? null : getAudioTrackUrl(audioTrackId, filename);
            const requestPath = resolvedTrackUrl || filename;

            const fromMediaCache = !filename.startsWith('data:')
                ? ((resolvedTrackUrl ? mediaCache.get(resolvedTrackUrl) : undefined) ||
                    mediaCache.get(cacheKey) ||
                    mediaCache.get(filename))
                : undefined;

            const targetUrl = fromMediaCache || (isDirect ? filename : resolvedTrackUrl);
            if (!targetUrl) return null;

            let response: Response;
            try {
                response = await fetch(targetUrl);
            } catch (e) {
                if (!fromMediaCache && !filename.startsWith('data:')) {
                    this.requestRemoteAudioIfNeeded(requestPath);
                }
                console.warn(`Failed to fetch audio buffer for ${filename}:`, e);
                return null;
            }

            if (!response.ok) {
                if (!fromMediaCache && !filename.startsWith('data:')) {
                    this.requestRemoteAudioIfNeeded(requestPath);
                }
                return null;
            }

            try {
                const arrayBuffer = await response.arrayBuffer();
                const context = this.ensureContext();
                const buffer = await context.decodeAudioData(arrayBuffer);

                this.bufferCache.set(cacheKey, buffer);
                return buffer;
            } catch (e) {
                console.warn(`Failed to decode audio buffer for ${filename}:`, e);
                return null;
            }
        })().finally(() => {
            this.inFlightLoads.delete(cacheKey);
        });

        this.inFlightLoads.set(cacheKey, loadPromise);
        return loadPromise;
    }

    private playTrackBuffer(state: ActiveTrackState, buffer: AudioBuffer): void {
        if (state.isPlaying || state.isStopping) return;

        const context = this.ensureContext();
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.loop = state.track.loop;
        source.connect(state.gainNode);
        source.start(0);

        const now = context.currentTime;
        const fadeDuration = Math.max(0.01, state.track.startFadeDurationMs / 1000);
        state.gainNode.gain.cancelScheduledValues(now);
        state.gainNode.gain.setValueAtTime(0, now);
        state.gainNode.gain.linearRampToValueAtTime(state.targetVolume, now + fadeDuration);

        state.source = source;
        state.isPlaying = true;
        state.fadeInEndTime = now + fadeDuration;

        source.onended = () => {
            if (!state.track.loop && !state.isStopping && this.activeTracks.get(state.track.id) === state) {
                this.stopTrack(state.track.id);
            }
        };
    }

    startTrack(track: AudioTrack): void {
        if (this.activeTracks.has(track.id)) return;

        const context = this.ensureContext();
        const gainNode = context.createGain();
        gainNode.connect(this.masterGain!);
        gainNode.gain.value = 0;

        const state: ActiveTrackState = {
            track,
            source: null,
            gainNode,
            targetVolume: this.getEffectiveVolume(track),
            isPlaying: false,
            isStopping: false,
            fadeInEndTime: 0,
            stopTimeoutId: null,
        };

        this.activeTracks.set(track.id, state);

        void this.loadBuffer(track.id, track.filename).then(buffer => {
            if (!buffer || state.isStopping || this.activeTracks.get(track.id) !== state) return;
            this.playTrackBuffer(state, buffer);
        });
    }

    stopTrack(trackId: string): void {
        const state = this.activeTracks.get(trackId);
        if (!state || state.isStopping) return;

        state.isStopping = true;
        this.activeTracks.delete(trackId);

        const context = this.context;
        if (!context || !state.isPlaying || !state.source) {
            try {
                state.source?.stop();
            } catch { /* already stopped */ }
            state.gainNode.disconnect();
            return;
        }

        const now = context.currentTime;
        const currentGain = state.gainNode.gain.value;
        const fadeDuration = Math.max(0.01, state.track.endFadeDurationMs / 1000);

        state.gainNode.gain.cancelScheduledValues(now);
        state.gainNode.gain.setValueAtTime(currentGain, now);
        state.gainNode.gain.linearRampToValueAtTime(0, now + fadeDuration);

        this.stoppingStates.add(state);
        state.stopTimeoutId = setTimeout(() => {
            state.stopTimeoutId = null;
            this.stoppingStates.delete(state);
            try {
                state.source?.stop();
            } catch { /* already stopped */ }
            state.gainNode.disconnect();
        }, fadeDuration * 1000 + 50);
    }

    // Evaluates audio from the local user's perspective, including location, event, transport, context, and character bindings
    evaluate(interactionData: InteractionData, allPromptBlocks: PromptBlock[] = [], localProtagonistId?: string | null): void {
        const tracks = interactionData.audioTracks || [];
        const locations = interactionData.locations || [];

        // Use the explicitly passed localProtagonistId for perspective-specific audio triggers,
        // falling back to the session's primary protagonist if not provided.
        const activeProtagonistId = localProtagonistId ?? interactionData.protagonistIds?.[0];
        const protagonist = activeProtagonistId
            ? interactionData.participants?.find(p => p.id === activeProtagonistId)
            : interactionData.participants?.[0];

        this.checkLocationEnterTriggers(interactionData, tracks, locations);

        if (tracks.length === 0) {
            for (const id of [...this.activeTracks.keys()]) {
                this.stopTrack(id);
            }
            return;
        }

        // Pass character to get character-specific location
        const currentLocationId = protagonist ? this.getCurrentLocationId(interactionData, protagonist) : undefined;

        // Pass character to get character-specific visible message text (respects whispers)
        const latestMessageText = protagonist ? this.getLatestVisibleMessageText(interactionData, protagonist, allPromptBlocks) : '';

        // Build trigger history arrays for evaluating active Events, Transports, and Contexts
        const {
            characterIdArray,
            textArray,
            locationIdArray,
            allTextSearchSpace,
        } = this.buildVisibleHistoryArrays(interactionData, protagonist, allPromptBlocks);

        const protagonistIds = interactionData.protagonistIds || [];
        const selectedCharId = protagonist?.id || '';
        const combinationCache: CombinationCache = {};

        const effectiveContextSensitivity = (() => {
            const profileValue = interactionData.profile?.contextSensitivity;
            if (profileValue === undefined || profileValue === -1) return protagonist?.contextSensitivity ?? 1;
            return profileValue;
        })();

        // 1. Active Events
        const currentEventIds = new Set<string>();
        if (protagonist && (interactionData.events?.length ?? 0) > 0) {
            const eventEval = evaluateEventsForCharacter({
                events: interactionData.events || [],
                characterIdArray,
                textArray,
                locationIdArray,
                selectedCharacterId: selectedCharId,
                protagonistIds,
                currentLocationId,
                sensitivityMultiplier: effectiveContextSensitivity,
            });
            for (const ev of eventEval.activeLeafEvents) currentEventIds.add(ev.id);
            for (const ev of eventEval.newlyTriggeredEvents) currentEventIds.add(ev.id);
        }

        // 2. Active & Co-Located Transports
        const currentTransportIds = new Set<string>();
        if ((interactionData.transports?.length ?? 0) > 0) {
            for (const tr of interactionData.transports || []) {
                const parkedLocId = getTransportCurrentLocationId(interactionData, tr.id);
                if (currentLocationId && parkedLocId && parkedLocId !== currentLocationId) {
                    continue;
                }
                const isActive = isEntityActiveWithCache(
                    tr.regularExpressionActivationTriggers,
                    tr.regularExpressionDeactivationTriggers,
                    tr.regularExpressionExclusionActivationTriggers,
                    tr.regularExpressionExclusionDeactivationTriggers,
                    characterIdArray,
                    textArray,
                    selectedCharId,
                    protagonistIds,
                    allTextSearchSpace,
                    combinationCache,
                );
                if (isActive) currentTransportIds.add(tr.id);
            }
        }

        // 3. Co-Located Characters
        const currentCharacterIds = new Set<string>();
        if (protagonist) {
            currentCharacterIds.add(protagonist.id);
            for (const p of getCoLocatedParticipants(interactionData, protagonist)) {
                currentCharacterIds.add(p.id);
            }
        } else {
            for (const p of interactionData.participants || []) {
                currentCharacterIds.add(p.id);
            }
        }

        // 4. Active Contexts (respecting Context bindings + regex triggers)
        const currentContextIds = new Set<string>();
        for (const ctxItem of interactionData.contexts || []) {
            if (ctxItem.characterIdBindings?.length && !ctxItem.characterIdBindings.some(id => currentCharacterIds.has(id))) continue;
            if (ctxItem.locationIdBindings?.length && (!currentLocationId || !ctxItem.locationIdBindings.includes(currentLocationId))) continue;
            if (ctxItem.transportIdBindings?.length && !ctxItem.transportIdBindings.some(id => currentTransportIds.has(id))) continue;
            if (ctxItem.eventIdBindings?.length && !ctxItem.eventIdBindings.some(id => currentEventIds.has(id))) continue;

            const isCtxActive = isEntityActiveWithCache(
                ctxItem.regularExpressionActivationTriggers,
                ctxItem.regularExpressionDeactivationTriggers,
                ctxItem.regularExpressionExclusionActivationTriggers,
                ctxItem.regularExpressionExclusionDeactivationTriggers,
                characterIdArray,
                textArray,
                selectedCharId,
                protagonistIds,
                allTextSearchSpace,
                combinationCache,
                effectiveContextSensitivity,
            );
            if (isCtxActive) currentContextIds.add(ctxItem.id);
        }

        const shouldBeActive = new Set<string>();

        for (const track of tracks) {
            let active = false;

            const locBindings = track.locationIdBindings ?? [];
            const eventBindings = track.eventIdBindings ?? [];
            const transportBindings = track.transportIdBindings ?? [];
            const ctxBindings = track.contextIdBindings ?? [];
            const charBindings = track.characterIdBindings ?? [];

            if (latestMessageText && doesAnyTriggerMatch(track.regularExpressionActivationTriggers, latestMessageText)) {
                active = true;
            }

            if (!active && locBindings.length > 0 && currentLocationId) {
                if (locBindings.includes(currentLocationId)) active = true;
            }

            if (!active && eventBindings.length > 0) {
                for (const evId of eventBindings) {
                    if (currentEventIds.has(evId)) { active = true; break; }
                }
            }

            if (!active && transportBindings.length > 0) {
                for (const trId of transportBindings) {
                    if (currentTransportIds.has(trId)) { active = true; break; }
                }
            }

            if (!active && ctxBindings.length > 0) {
                for (const ctxId of ctxBindings) {
                    if (currentContextIds.has(ctxId)) { active = true; break; }
                }
            }

            if (!active && charBindings.length > 0) {
                for (const charId of charBindings) {
                    if (currentCharacterIds.has(charId)) { active = true; break; }
                }
            }

            const hasTriggers = (track.regularExpressionActivationTriggers?.length ?? 0) > 0;
            const hasBindings =
                locBindings.length > 0 ||
                eventBindings.length > 0 ||
                transportBindings.length > 0 ||
                ctxBindings.length > 0 ||
                charBindings.length > 0;

            if (!hasTriggers && !hasBindings) {
                active = true;
            }

            if (active && latestMessageText && doesAnyTriggerMatch(track.regularExpressionDeactivationTriggers, latestMessageText)) {
                active = false;
            }

            if (
                active &&
                latestMessageText &&
                doesAnyTriggerMatch(track.regularExpressionExclusionActivationTriggers, latestMessageText) &&
                !doesAnyTriggerMatch(track.regularExpressionExclusionDeactivationTriggers, latestMessageText)
            ) {
                active = false;
            }

            if (active) shouldBeActive.add(track.id);
        }

        for (const trackId of shouldBeActive) {
            if (!this.activeTracks.has(trackId)) {
                const track = tracks.find(t => t.id === trackId);
                if (track) this.startTrack(track);
            }
        }

        for (const [trackId] of this.activeTracks) {
            if (!shouldBeActive.has(trackId)) this.stopTrack(trackId);
        }

        for (const [trackId, state] of this.activeTracks) {
            const track = tracks.find(t => t.id === trackId);
            if (track) state.targetVolume = this.getEffectiveVolume(track);
        }
    }

    private buildVisibleHistoryArrays(
        interactionData: InteractionData,
        character: Character | undefined,
        allPromptBlocks: PromptBlock[],
    ): {
        characterIdArray: string[];
        textArray: string[];
        locationIdArray: (string | undefined)[];
        allTextSearchSpace: string;
    } {
        if (!character) {
            return {
                characterIdArray: [],
                textArray: [],
                locationIdArray: [],
                allTextSearchSpace: '',
            };
        }

        // Use perspective history so unconscious periods are excluded from audio trigger evaluation
        const localHistory = getPerspectiveMessageHistory(interactionData, character, characterExternalTextMessageTypes) as TextMessage[];
        if (localHistory.length === 0) {
            return {
                characterIdArray: [],
                textArray: [],
                locationIdArray: [],
                allTextSearchSpace: '',
            };
        }

        const msgLocationMap = new Map<string, string>();
        for (const [locId, messages] of Object.entries(interactionData.interactionHistories || {})) {
            for (const m of messages) msgLocationMap.set(m.id, locId);
        }

        const filterFlags = getUniversalMessageFilterFlags(
            localHistory,
            allPromptBlocks,
            interactionData.contexts || [],
            interactionData.locations || [],
        );

        const characterIdArray: string[] = [];
        const textArray: string[] = [];
        const locationIdArray: (string | undefined)[] = [];

        for (let i = 0; i < localHistory.length; i++) {
            if (filterFlags[i]) continue;
            const msg = localHistory[i];
            if (!('text' in msg) || !msg.text) continue;

            characterIdArray.push(msg.character.id);
            locationIdArray.push(msgLocationMap.get(msg.id));

            const isSelf = msg.character.id === character.id;
            let text = msg.text;
            if (!isSelf) {
                text = sanitizeThinkingSyntax(text);
            }
            textArray.push(sanitizeToolSyntax(text, (msg as ChatMessage).toolExecutionResults, true));
        }

        return {
            characterIdArray,
            textArray,
            locationIdArray,
            allTextSearchSpace: textArray.join('\n'),
        };
    }

    private checkLocationEnterTriggers(
        interactionData: InteractionData,
        tracks: AudioTrack[],
        locations: Location[],
    ): void {
        if (tracks.length === 0 || locations.length === 0) return;

        const participants = interactionData.participants || [];

        for (const participant of participants) {
            // Uses findLatestMessage (character-scoped) to get the specific character's current locationId
            const latest = findLatestMessage(interactionData, participant);
            const currentLocId = latest?.locationId;
            const previousLocId = this.previousLocationIds.get(participant.id);

            const hasTransitioned = previousLocId !== undefined && currentLocId !== undefined && currentLocId !== previousLocId;
            const firstAssignment = previousLocId === undefined && currentLocId !== undefined;

            if ((hasTransitioned || firstAssignment) && currentLocId) {
                const location = locations.find(l => l.id === currentLocId);
                if (location?.playAudioTrackOnEnterWeights) {
                    const sampledTrackId = this.sampleWeightedTrack(location.playAudioTrackOnEnterWeights);
                    if (sampledTrackId) {
                        const track = tracks.find(t => t.id === sampledTrackId);
                        if (track && !this.activeTracks.has(track.id)) {
                            this.startTrack(track);
                        }
                    }
                }
            }

            this.previousLocationIds.set(participant.id, currentLocId);
        }
    }

    private sampleWeightedTrack(weights: Record<string, number>): string | null {
        const entries = Object.entries(weights);
        if (entries.length === 0) return null;

        const totalWeight = entries.reduce((sum, [, w]) => sum + Math.max(0, w), 0);
        if (totalWeight <= 0) return null;

        let roll = Math.random() * totalWeight;
        for (const [trackId, weight] of entries) {
            roll -= Math.max(0, weight);
            if (roll <= 0) return trackId;
        }

        return entries[entries.length - 1][0];
    }

    private getCurrentLocationId(interactionData: InteractionData, character: Character): string | undefined {
        const latest = findLatestMessage(interactionData, character);
        return latest?.locationId;
    }

    private getLatestVisibleMessageText(
        interactionData: InteractionData,
        character: Character,
        allPromptBlocks: PromptBlock[],
    ): string {
        // Uses perspective history so the audio engine only reacts to messages the character actually perceived
        const localHistory = getPerspectiveMessageHistory(interactionData, character, characterExternalTextMessageTypes) as TextMessage[];
        if (localHistory.length === 0) return '';

        const filterFlags = getUniversalMessageFilterFlags(
            localHistory,
            allPromptBlocks,
            interactionData.contexts || [],
            interactionData.locations || [],
        );

        for (let i = localHistory.length - 1; i >= 0; i--) {
            const msg = localHistory[i];
            if (!filterFlags[i] && 'text' in msg && msg.text) {
                return msg.text;
            }
        }
        return '';
    }

    private tickVolumes(): void {
        if (!this.context) return;
        const now = this.context.currentTime;

        for (const state of this.activeTracks.values()) {
            if (!state.isPlaying || state.isStopping) continue;
            if (now < state.fadeInEndTime) continue;

            const current = state.gainNode.gain.value;
            const target = state.targetVolume;
            const diff = target - current;
            if (Math.abs(diff) < 0.001) {
                state.gainNode.gain.value = target;
            } else {
                state.gainNode.gain.value = current + diff * 0.1;
            }
        }
        this.animationFrameId = requestAnimationFrame(() => this.tickVolumes());
    }

    startVolumeTicker(): void {
        if (this.animationFrameId !== null) return;
        this.tickVolumes();
    }

    stopVolumeTicker(): void {
        if (this.animationFrameId !== null) {
            cancelAnimationFrame(this.animationFrameId);
            this.animationFrameId = null;
        }
    }

    stopAll(): void {
        for (const id of [...this.activeTracks.keys()]) {
            this.stopTrack(id);
        }
        this.stopVolumeTicker();
    }

    destroy(): void {
        this.stopAll();
        for (const state of this.stoppingStates) {
            if (state.stopTimeoutId !== null) {
                clearTimeout(state.stopTimeoutId);
                state.stopTimeoutId = null;
            }
            try {
                state.source?.stop();
            } catch { /* already stopped */ }
            state.gainNode.disconnect();
        }
        this.stoppingStates.clear();

        if (this.mediaUnsubscribe) {
            this.mediaUnsubscribe();
            this.mediaUnsubscribe = null;
        }
        this.inFlightLoads.clear();
        this.pendingMediaRequests.clear();
        this.bufferCache.clear();
        this.previousLocationIds.clear();
        if (this.context) {
            void this.context.close();
            this.context = null;
            this.masterGain = null;
        }
    }
}

let instance: AudioEngine | null = null;

export function getAudioEngine(): AudioEngine {
    if (!instance) instance = new AudioEngine();
    return instance;
}

export function destroyAudioEngine(): void {
    if (instance) {
        instance.destroy();
        instance = null;
    }
}