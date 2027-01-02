// src/frontend_src/hooks/useMultiplayerDataManager.ts

import { useCallback } from 'react';
import type { MultiplayerData } from '../types';
import { useRuntimeStore } from './useRuntimeStore';

export function useMultiplayerDataManager() {
    const multiplayerData = useRuntimeStore((s) => s.assets.multiplayerData);
    const isLoading = useRuntimeStore(
        (s) => !s.isReady || Boolean(s.assetLoading.multiplayerData),
    );

    const loadAll = useCallback(async (): Promise<MultiplayerData[]> => {
        try {
            await useRuntimeStore
                .getState()
                .refreshAssetCollection('multiplayerData');
            return useRuntimeStore.getState().assets.multiplayerData;
        } catch (error) {
            console.error('Failed to reload multiplayer data:', error);
            return useRuntimeStore.getState().assets.multiplayerData;
        }
    }, []);

    const saveMultiplayerData = useCallback(
        async (data: MultiplayerData): Promise<boolean> => {
            try {
                await useRuntimeStore
                    .getState()
                    .saveAsset('multiplayerData', data);
                const saved =
                    useRuntimeStore
                        .getState()
                        .assets.multiplayerData.find((m) => m.id === data.id) ??
                    data;
                useRuntimeStore.setState({ multiplayerData: saved });
                return true;
            } catch (error) {
                console.error('Failed to save multiplayer data:', error);
                return false;
            }
        },
        [],
    );

    const deleteMultiplayerData = useCallback(
        async (id: string): Promise<boolean> => {
            try {
                await useRuntimeStore
                    .getState()
                    .deleteAsset('multiplayerData', id);
                if (useRuntimeStore.getState().multiplayerData?.id === id) {
                    useRuntimeStore.setState({ multiplayerData: null });
                }
                return true;
            } catch (error) {
                console.error('Failed to delete multiplayer data:', error);
                return false;
            }
        },
        [],
    );

    /** Find the MultiplayerData that contains a given chat ID */
    const findByChatId = useCallback(
        (chatId: string): MultiplayerData | null => {
            return (
                multiplayerData.find((md) =>
                    md.interactionDataIds.includes(chatId),
                ) ?? null
            );
        },
        [multiplayerData],
    );

    /** Load multiplayer data for a specific chat into the store */
    const loadForChat = useCallback(
        async (chatId: string): Promise<MultiplayerData | null> => {
            const state = useRuntimeStore.getState();
            if (state.multiplayerData?.interactionDataIds?.includes(chatId)) {
                return state.multiplayerData;
            }

            const existing =
                state.assets.multiplayerData.find((md) =>
                    md.interactionDataIds.includes(chatId),
                ) ?? null;
            if (existing) {
                useRuntimeStore.setState({ multiplayerData: existing });
                return existing;
            }

            const freshData = await loadAll();
            const reloaded =
                freshData.find((md) => md.interactionDataIds.includes(chatId)) ??
                null;
            if (reloaded) {
                useRuntimeStore.setState({ multiplayerData: reloaded });
            }
            return reloaded;
        },
        [loadAll],
    );

    return {
        multiplayerData,
        isLoading,
        saveMultiplayerData,
        deleteMultiplayerData,
        refresh: loadAll,
        findByChatId,
        loadForChat,
    };
}