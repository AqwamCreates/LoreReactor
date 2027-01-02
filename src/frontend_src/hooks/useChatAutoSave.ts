// src/frontend_src/hooks/useChatAutoSave.ts

import { useRef, useEffect } from 'react';
import type { InteractionData, RawInteractionData, TextMessage } from '../types';
import { saveRawInteractionData } from '../storages/serverStorage';
import { isChatSaveable } from '../utilities/chatSaveHelper';
import { useRuntimeStore } from './useRuntimeStore';

interface MessageFingerprint {
    id: string;
    charId: string;
    ts: number;
    text?: string;
}

interface AuxNodeFingerprint {
    id: string;
    ts: number;
}

interface InteractionBaseline {
    id: string;
    name: string;
    description?: string;
    protagonistIds: string[];
    worldIds: string[];
    profileId?: string;
    profileTs?: number;
    participants: Map<string, number | undefined>;
    contexts: Map<string, number | undefined>;
    locations: Map<string, number | undefined>;
    audioTracks: Map<string, number | undefined>;
    transports: Map<string, number | undefined>;
    events: Map<string, number | undefined>;
    scenes: Map<string, string>;
    totalMessages: number;
    interactionHistories: Record<string, MessageFingerprint[]>;
    locationHistories: Record<string, AuxNodeFingerprint[]>;
    transportHistories: Record<string, AuxNodeFingerprint[]>;
    fileHistories: Record<string, AuxNodeFingerprint[]>;
}

function buildEntityTimestampMap<T extends { id: string; lastUpdatedTimestamp?: number }>(
    items: T[] | undefined,
): Map<string, number | undefined> {
    const map = new Map<string, number | undefined>();
    if (!items) return map;
    for (const item of items) {
        map.set(item.id, item.lastUpdatedTimestamp);
    }
    return map;
}

function areTimestampMapsEqual(
    a: Map<string, number | undefined>,
    b: Map<string, number | undefined>,
): boolean {
    if (a.size !== b.size) return false;
    for (const [id, ts] of a) {
        if (!b.has(id)) return false;
        const nextTs = b.get(id);
        if (nextTs !== undefined && ts !== nextTs) return false;
    }
    return true;
}

function areStringArraysEqual(a: string[], b: string[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return false;
    }
    return true;
}

function snapshotAuxHistories<T extends { id: string; lastUpdatedTimestamp: number }>(
    histories: Record<string, T[]> | undefined,
): Record<string, AuxNodeFingerprint[]> {
    const out: Record<string, AuxNodeFingerprint[]> = {};
    for (const [key, list] of Object.entries(histories || {})) {
        out[key] = (list || []).map((item) => ({
            id: item.id,
            ts: item.lastUpdatedTimestamp,
        }));
    }
    return out;
}

function areAuxHistoriesEqual(
    a: Record<string, AuxNodeFingerprint[]>,
    b: Record<string, AuxNodeFingerprint[]>,
): boolean {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    for (const k of aKeys) {
        const aList = a[k];
        const bList = b[k];
        if (!bList || aList.length !== bList.length) return false;
        for (let i = 0; i < aList.length; i++) {
            if (aList[i].id !== bList[i].id || aList[i].ts !== bList[i].ts) {
                return false;
            }
        }
    }
    return true;
}

function createBaseline(data: InteractionData, totalMessages: number): InteractionBaseline {
    const scenes = new Map<string, string>();
    for (const [msgId, scene] of Object.entries(data.scenes || {})) {
        scenes.set(msgId, `${scene.type}:${scene.file}:${scene.text}`);
    }

    const interactionHistories: Record<string, MessageFingerprint[]> = {};
    for (const [locId, msgs] of Object.entries(data.interactionHistories || {})) {
        interactionHistories[locId] = (msgs || []).map((m) => ({
            id: m.id,
            charId: m.character?.id ?? '',
            ts: m.lastUpdatedTimestamp,
            text: 'text' in m ? (m as TextMessage).text : undefined,
        }));
    }

    return {
        id: data.id,
        name: data.name,
        description: data.description,
        protagonistIds: [...(data.protagonistIds || [])],
        worldIds: [...(data.worldIds || [])],
        profileId: data.profile?.id,
        profileTs: data.profile?.lastUpdatedTimestamp,
        participants: buildEntityTimestampMap(data.participants),
        contexts: buildEntityTimestampMap(data.contexts),
        locations: buildEntityTimestampMap(data.locations),
        audioTracks: buildEntityTimestampMap(data.audioTracks),
        transports: buildEntityTimestampMap(data.transports),
        events: buildEntityTimestampMap(data.events),
        scenes,
        totalMessages,
        interactionHistories,
        locationHistories: snapshotAuxHistories(data.locationHistories),
        transportHistories: snapshotAuxHistories(data.transportHistories),
        fileHistories: snapshotAuxHistories(data.fileHistories),
    };
}

function hasBaselineChanged(prev: InteractionBaseline, curr: InteractionBaseline): boolean {
    if (
        prev.name !== curr.name ||
        prev.description !== curr.description ||
        prev.profileId !== curr.profileId ||
        prev.profileTs !== curr.profileTs ||
        !areStringArraysEqual(prev.protagonistIds, curr.protagonistIds) ||
        !areStringArraysEqual(prev.worldIds, curr.worldIds) ||
        !areTimestampMapsEqual(prev.participants, curr.participants) ||
        !areTimestampMapsEqual(prev.contexts, curr.contexts) ||
        !areTimestampMapsEqual(prev.locations, curr.locations) ||
        !areTimestampMapsEqual(prev.audioTracks, curr.audioTracks) ||
        !areTimestampMapsEqual(prev.transports, curr.transports) ||
        !areTimestampMapsEqual(prev.events, curr.events) ||
        !areAuxHistoriesEqual(prev.locationHistories, curr.locationHistories) ||
        !areAuxHistoriesEqual(prev.transportHistories, curr.transportHistories) ||
        !areAuxHistoriesEqual(prev.fileHistories, curr.fileHistories)
    ) {
        return true;
    }

    if (prev.scenes.size !== curr.scenes.size) return true;
    for (const [k, v] of prev.scenes) {
        if (curr.scenes.get(k) !== v) return true;
    }

    const prevLocIds = Object.keys(prev.interactionHistories);
    const currLocIds = Object.keys(curr.interactionHistories);
    if (prevLocIds.length !== currLocIds.length) return true;

    for (const locId of currLocIds) {
        const pMsgs = prev.interactionHistories[locId];
        const cMsgs = curr.interactionHistories[locId];
        if (!pMsgs || pMsgs.length !== cMsgs.length) return true;

        for (let i = 0; i < pMsgs.length; i++) {
            const p = pMsgs[i];
            const c = cMsgs[i];
            if (
                p.id !== c.id ||
                p.charId !== c.charId ||
                p.ts !== c.ts ||
                p.text !== c.text
            ) {
                return true;
            }
        }
    }

    return false;
}

export interface UseChatAutoSaveOptions {
    interactionData?: InteractionData | null;
    allRawInteractionDataShells?: RawInteractionData[];
    refreshChatList?: () => unknown;
}

export function useChatAutoSave(options?: UseChatAutoSaveOptions) {
    const storeInteractionData = useRuntimeStore((s) => s.interactionData);
    const interactionData =
        options?.interactionData !== undefined ? options.interactionData : storeInteractionData;
    const refreshChatList = options?.refreshChatList;

    const prevBaselineRef = useRef<InteractionBaseline | null>(null);
    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const isFirstRunRef = useRef(true);

    useEffect(() => {
        if (!interactionData || !interactionData.id) return;

        const totalMessages = Object.values(interactionData.interactionHistories || {}).reduce(
            (acc, curr) => acc + curr.length,
            0,
        );

        const syncedData: InteractionData = {
            ...interactionData,
            numberOfMessages: totalMessages,
        };

        if (!isChatSaveable(syncedData)) return;

        const nextBaseline = createBaseline(syncedData, totalMessages);

        if (isFirstRunRef.current) {
            isFirstRunRef.current = false;
            prevBaselineRef.current = nextBaseline;
            return;
        }

        const prev = prevBaselineRef.current;

        // Switched to a different chat — reset baseline without auto-saving
        if (prev && prev.id !== nextBaseline.id) {
            prevBaselineRef.current = nextBaseline;
            return;
        }

        // Safeguard: never overwrite an existing chat if message count suddenly drops to 0
        if (prev && prev.totalMessages > 0 && totalMessages === 0) {
            console.warn(
                '[useChatAutoSave] Blocked save: Message count dropped to 0. Possible load failure.',
            );
            return;
        }

        if (!prev || hasBaselineChanged(prev, nextBaseline)) {
            prevBaselineRef.current = nextBaseline;

            if (saveTimerRef.current) {
                clearTimeout(saveTimerRef.current);
            }

            const currentDataToSave = syncedData;
            saveTimerRef.current = setTimeout(async () => {
                try {
                    await saveRawInteractionData(currentDataToSave);
                    if (refreshChatList) {
                        await refreshChatList();
                    } else {
                        await useRuntimeStore.getState().refreshInteractionShells();
                    }
                } catch (e: unknown) {
                    console.error('[useChatAutoSave] Failed to save chat:', e);
                } finally {
                    saveTimerRef.current = null;
                }
            }, 600);
        }
    }, [interactionData, refreshChatList]);

    useEffect(() => {
        return () => {
            if (saveTimerRef.current) {
                clearTimeout(saveTimerRef.current);
            }
        };
    }, []);
}
