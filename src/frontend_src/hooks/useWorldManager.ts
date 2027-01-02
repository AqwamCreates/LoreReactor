// src/frontend_src/hooks/useWorldManager.ts

import { useCallback } from 'react';
import { v4 as uuidv4 } from 'uuid';
import type { World } from '../types';
import { useRuntimeStore } from './useRuntimeStore';

export function useWorldManager() {
    const worlds = useRuntimeStore((s) => s.assets.worlds);
    const isLoading = useRuntimeStore(
        (s) => !s.isReady || Boolean(s.assetLoading.worlds),
    );

    const refresh = useCallback(async () => {
        try {
            await useRuntimeStore.getState().refreshAssetCollection('worlds');
        } catch (e) {
            console.error('Failed to load worlds:', e);
        }
    }, []);

    const saveWorld = useCallback(async (world: World): Promise<boolean> => {
        try {
            await useRuntimeStore.getState().saveAsset('worlds', world);
            return true;
        } catch (e) {
            console.error('Failed to save world:', e);
            return false;
        }
    }, []);

    const deleteWorld = useCallback(async (id: string): Promise<boolean> => {
        try {
            await useRuntimeStore.getState().deleteAsset('worlds', id);
            return true;
        } catch (e) {
            console.error('Failed to delete world:', e);
            return false;
        }
    }, []);

    const createWorld = useCallback(
        async (name: string): Promise<World | null> => {
            const now = Date.now();
            const world: World = {
                id: uuidv4(),
                name,
                description: '',
                characterIds: [],
                contextIds: [],
                locationIds: [],
                audioTrackIds: [],
                transportIds: [],
                eventIds: [],
                firstCreatedTimestamp: now,
                lastUpdatedTimestamp: now,
            };
            if (!(await saveWorld(world))) return null;
            return (
                useRuntimeStore
                    .getState()
                    .assets.worlds.find((w) => w.id === world.id) ?? world
            );
        },
        [saveWorld],
    );

    const snapshotFromChat = useCallback(
        async (
            name: string,
            characterIds: string[],
            contextIds: string[],
            locationIds: string[],
            audioTrackIds: string[],
            transportIds: string[] = [],
            eventIds: string[] = [],
            profileId?: string,
        ): Promise<World | null> => {
            const now = Date.now();
            const world: World = {
                id: uuidv4(),
                name,
                description: 'Snapshot from chat',
                characterIds: [...characterIds],
                contextIds: [...contextIds],
                locationIds: [...locationIds],
                audioTrackIds: [...audioTrackIds],
                transportIds: [...transportIds],
                eventIds: [...eventIds],
                profileId,
                firstCreatedTimestamp: now,
                lastUpdatedTimestamp: now,
            };
            if (!(await saveWorld(world))) return null;
            return (
                useRuntimeStore
                    .getState()
                    .assets.worlds.find((w) => w.id === world.id) ?? world
            );
        },
        [saveWorld],
    );

    return {
        worlds,
        isLoading,
        refresh,
        saveWorld,
        deleteWorld,
        createWorld,
        snapshotFromChat,
    };
}