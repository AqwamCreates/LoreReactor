// src/frontend_src/hooks/useServerSync.ts

import { useEffect, useRef } from 'react';
import { clientId, localURL } from '../../configurations';
import {
    loadInterjectableActions,
    loadRawModelUsageData,
} from '../storages/serverStorage';
import { isServerAvailable } from '../utilities/serverAvailability';
import {
    useRuntimeStore,
    type RuntimeAssetCollection,
} from './useRuntimeStore';
import { useGenerationStore } from './useGenerationStore';

export interface UseServerSyncOptions {
    onMultiplayerCharactersSync?: () => void;
}

const DIRECTORY_TO_COLLECTION: Record<string, RuntimeAssetCollection> = {
    character_data: 'characters',
    context_data: 'contexts',
    location_data: 'locations',
    audio_track_data: 'audioTracks',
    transport_data: 'transports',
    event_data: 'events',
    world_data: 'worlds',
    language_model_data: 'languageModels',
    text_to_speech_model_data: 'textToSpeechModels',
    speech_to_text_model_data: 'speechToTextModels',
    image_generation_model_data: 'imageGenerationModels',
    video_generation_model_data: 'videoGenerationModels',
    decision_model_data: 'decisionModels',
    prompt_block_data: 'promptBlocks',
    token_sampler_data: 'tokenSamplers',
    stop_pattern_data: 'stopPatterns',
    summarizer_data: 'summarizers',
    retrieval_configuration_data: 'retrievalConfigurations',
    application_programming_interface_key_container_data: 'apiKeyContainers',
    profile_data: 'profiles',
    language_model_strategy_data: 'languageModelStrategies',
    text_to_speech_model_strategy_data: 'textToSpeechModelStrategies',
    speech_to_text_model_strategy_data: 'speechToTextModelStrategies',
    image_generation_model_strategy_data: 'imageGenerationModelStrategies',
    video_generation_model_strategy_data: 'videoGenerationModelStrategies',
    decision_model_strategy_data: 'decisionModelStrategies',
    account_data: 'accounts',
    multiplayer_data: 'multiplayerData',
    entity_folders: 'entityFolders',
    memory_data: 'memories',
};

export function useServerSync(options?: UseServerSyncOptions) {
    const onMultiplayerCharactersSyncRef = useRef(options?.onMultiplayerCharactersSync);

    useEffect(() => {
        onMultiplayerCharactersSyncRef.current = options?.onMultiplayerCharactersSync;
    }, [options?.onMultiplayerCharactersSync]);

    useEffect(() => {
        let cancelled = false;
        let es: EventSource | null = null;

        (async () => {
            if (!(await isServerAvailable()) || cancelled) return;

            es = new EventSource(`${localURL}/sync`);

            es.onmessage = async (event) => {
                try {
                    const data = JSON.parse(event.data);
                    if (data.clientId === clientId) return;

                    const rawPath: unknown = data.path;
                    if (typeof rawPath !== 'string' || !rawPath) return;

                    const path = rawPath.replace(/^\/+/, '');
                    const slashIdx = path.indexOf('/');
                    const topDirectory = slashIdx !== -1 ? path.slice(0, slashIdx) : null;
                    const store = useRuntimeStore.getState();

                    if (
                        topDirectory === 'interaction_data' ||
                        topDirectory === 'interaction_messages'
                    ) {
                        const changedChatId =
                            topDirectory === 'interaction_data'
                                ? path.slice(slashIdx + 1).replace(/\.json$/, '') || null
                                : null;

                        await store.refreshInteractionShells();

                        const currentChat = useRuntimeStore.getState().interactionData;
                        const activeChatId = currentChat?.id ?? null;

                        if (changedChatId && changedChatId === activeChatId) {
                            if (useGenerationStore.getState().isLoading) return;

                            const freshShell = useRuntimeStore
                                .getState()
                                .interactionShells.find((s) => s.id === changedChatId);

                            if (!freshShell) return;

                            if (
                                freshShell.lastUpdatedTimestamp !== undefined &&
                                currentChat &&
                                freshShell.lastUpdatedTimestamp < currentChat.lastUpdatedTimestamp
                            ) {
                                return;
                            }

                            try {
                                await useRuntimeStore.getState().refreshInteraction();
                            } catch (e) {
                                console.error('Failed to hot-reload active chat from server sync:', e);
                            }
                        }
                        return;
                    }

                    if (topDirectory && topDirectory in DIRECTORY_TO_COLLECTION) {
                        const collection = DIRECTORY_TO_COLLECTION[topDirectory];
                        await store.refreshAssetCollection(collection);
                        return;
                    }

                    if (topDirectory === 'multiplayer_character_data') {
                        onMultiplayerCharactersSyncRef.current?.();
                        return;
                    }

                    if (path === 'tool_permissions.json' || path.startsWith('tool_permission')) {
                        await store.refreshToolPermissions();
                        return;
                    }

                    if (path === 'interjectable_actions.json') {
                        const actions = await loadInterjectableActions();
                        useRuntimeStore.getState().setActions(actions);
                        return;
                    }

                    if (path === 'model_usage_data.json') {
                        const usageData = await loadRawModelUsageData();
                        useRuntimeStore.getState().setModelUsageData(usageData);
                    }
                } catch (e) {
                    console.error('Sync parse error', e);
                }
            };

            es.onerror = () => {
                if (es?.readyState === EventSource.CLOSED) return;
                isServerAvailable(true).then((available) => {
                    if (!available && es) {
                        es.close();
                        es = null;
                    }
                });
            };
        })();

        return () => {
            cancelled = true;
            es?.close();
        };
    }, []);
}
