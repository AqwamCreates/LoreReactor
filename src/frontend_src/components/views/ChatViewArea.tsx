// src/frontend_src/components/views/ChatViewArea.tsx

import { useMemo, useEffect } from 'react';
import type { ViewModeProps } from './types';
import type { ChatMessage, NarrationMessage, TextMessage, viewMode, WhisperMessage } from '../../types';
import { useRuntimeStore } from '../../hooks/useRuntimeStore';
import { useGenerationStore } from '../../hooks/useGenerationStore';
import {
    normalizeTimelineId,
    getMaxCharacterTimelineId,
    parseCharacterTimelineKey,
} from '../../utilities/timelineLogic';
import { sceneEngine } from '../../services/SceneEngine';
import { getViewModeDefinition } from './viewRegistry';
import type { DisplayNameCache } from '../../utilities/immersionLogic';

interface ChatViewAreaProps {
    viewMode: viewMode;
    baseProps: ViewModeProps;
    safeMessages: (TextMessage | NarrationMessage)[];
    displayNameCache: DisplayNameCache | null;
    isMultiplayerChat: boolean;
}

export function ChatViewArea({
    viewMode,
    baseProps,
    safeMessages,
    displayNameCache,
    isMultiplayerChat,
}: ChatViewAreaProps) {
    const interactionData = useRuntimeStore((s) => s.interactionData);
    const localProtagonistId = useRuntimeStore((s) => s.localProtagonist?.id ?? s.interactionData?.protagonistIds?.[0] ?? null);
    const streamingText = useGenerationStore((s) => s.streamingText);
    const streamingCharacter = useGenerationStore((s) => s.streamingCharacter);
    const streamingMessageId = useGenerationStore((s) => s.streamingMessageId);
    const isLoading = useGenerationStore((s) => s.isLoading);

    const activeViewDef = getViewModeDefinition(viewMode);

    useEffect(() => {
        sceneEngine.setIsEnabled(activeViewDef.usesSceneEngine);
        return () => sceneEngine.setIsEnabled(false);
    }, [activeViewDef.usesSceneEngine]);

    const protagonistMaxTimelineId = useMemo(() => {
        if (!interactionData || !localProtagonistId) return undefined;
        return getMaxCharacterTimelineId(interactionData, localProtagonistId);
    }, [interactionData, localProtagonistId]);

    const displayMessages = useMemo(() => {
        let base = [...safeMessages];

        if (isMultiplayerChat && localProtagonistId) {
            base = base.filter((msg) => {
                if (msg.messageType === 'whisper') {
                    const w = msg as WhisperMessage;
                    const isSentByActiveProtagonist =
                        w.character.id === localProtagonistId &&
                        normalizeTimelineId(w.timelineId) === protagonistMaxTimelineId;
                    if (isSentByActiveProtagonist) return true;

                    return (w.targetCharacterIds || []).some((rawTargetId) => {
                        const parsed = parseCharacterTimelineKey(rawTargetId);
                        if (parsed.characterId !== localProtagonistId) return false;
                        if (parsed.explicitBaseTimeline || parsed.timelineId !== undefined) {
                            return parsed.timelineId === protagonistMaxTimelineId;
                        }
                        return true;
                    });
                }
                return true;
            });
        }

        // Fast update: if actively streaming into an existing message, ensure immediate render
        if (isLoading && streamingText && streamingCharacter && streamingMessageId) {
            const idx = base.findIndex(m => m.id === streamingMessageId);
            if (idx !== -1) {
                base[idx] = {
                    ...base[idx],
                    text: streamingText,
                } as TextMessage;
            }
        }

        return base as ChatMessage[];
    }, [
        safeMessages,
        isLoading,
        streamingText,
        streamingCharacter,
        streamingMessageId,
        isMultiplayerChat,
        localProtagonistId,
        protagonistMaxTimelineId,
    ]);

    const activeViewProps: ViewModeProps = {
        ...baseProps,
        displayMessages,
        displayNameCache,
    };

    const ActiveViewComponent = activeViewDef.component;

    return <ActiveViewComponent {...activeViewProps} />;
}