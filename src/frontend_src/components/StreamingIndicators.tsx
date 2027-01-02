// src/frontend_src/components/StreamingIndicators.tsx
import type React from 'react';
import type { Character } from '../types';
import { getDelayedDisplayName } from '../utilities/immersionLogic';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { useGenerationStore } from '../hooks/useGenerationStore';
import { MemoizedMessageText } from './MemoizedMessageText';

interface StreamingIndicatorsProps {
    streamingText: string | null;
    viewMode: 'messaging application' | 'cinematic' | 'visual novel';
    selectedCharacterId: string | undefined;
    streamingPortraitUrl: string | null;
    messagesLength: number;
    onAvatarClick: (e: React.MouseEvent, id: string, char: Character) => void;
}

export function StreamingIndicators({
    streamingText,
    viewMode, streamingPortraitUrl,
    messagesLength, onAvatarClick,
}: StreamingIndicatorsProps) {
    const isLoading = useGenerationStore(s => s.isLoading);
    const streamingCharacter = useGenerationStore(s => s.streamingCharacter);
    const streamingMessageId = useGenerationStore(s => s.streamingMessageId);
    const interactionData = useRuntimeStore(s => s.interactionData);

    const localProtagonistId = useRuntimeStore(s => s.localProtagonist?.id ?? s.interactionData?.protagonistIds?.[0] ?? null);
    const protagonistIds = useRuntimeStore(s => s.interactionData?.protagonistIds || []);

    // 🛠️ CRITICAL FIX: Only bail if not loading, OR if text has already started arriving into the message.
    // While streamingText is empty (warmup/TTFT/thinking), keep this indicator visible!
    if (!isLoading || (streamingMessageId && streamingText)) return null;

    // If streamingCharacter is null while isLoading is true, it's an ambient narration stream
    const isNarration = !streamingCharacter;

    const isProtagonist = streamingCharacter 
        ? (localProtagonistId ? streamingCharacter.id === localProtagonistId : protagonistIds.includes(streamingCharacter.id)) 
        : false;
        
    const isNotProtagOrAmbient = !isProtagonist && !isNarration;
    
    const dn = interactionData && streamingCharacter
        ? getDelayedDisplayName(interactionData, streamingCharacter, Math.max(0, messagesLength - 1), localProtagonistId)
        : (streamingCharacter?.name || '✦ Narration');

    const avatarColumn = isNotProtagOrAmbient && viewMode === 'messaging application' && streamingCharacter && (
        <div className="avatar-column">
            <div style={{ position: 'relative' }}>
                {streamingPortraitUrl ? (
                    <img src={streamingPortraitUrl} alt={streamingCharacter.name} className="character-avatar"
                        onClick={e => onAvatarClick(e, 'streaming-message', streamingCharacter)}
                        onError={e => { e.currentTarget.style.display = 'none'; }} style={{ cursor: 'pointer', opacity: 0.5 }} />
                ) : (
                    <div className="character-avatar placeholder"
                        onClick={e => onAvatarClick(e, 'streaming-message', streamingCharacter)}
                        style={{ cursor: 'pointer', opacity: 0.5 }} />
                )}
            </div>
            <span className="avatar-name" style={{ opacity: streamingText ? 1 : 0.5 }}>{dn}</span>
        </div>
    );

    // ── Thinking / Warmup Phase Indicator (before first token) ───────────────
    if (!streamingText) {
        return (
            <div className={`message-row ${viewMode === 'cinematic' ? '' : 'message-left'}`} data-message-id="thinking-message">
                {avatarColumn}
                <div className={`message-bubble ${viewMode === 'cinematic' ? 'cinematic-bubble' : ''} bubble-ai thinking-bubble ${isNarration ? 'bubble-ambient' : ''}`}>
                    {viewMode === 'cinematic' && (
                        <div className={`cinematic-bubble-header ${isNarration ? 'cinematic-bubble-header-ambient' : ''}`}>
                            <span>{isNarration ? '✦' : dn}</span>
                        </div>
                    )}
                    <span className="thinking-indicator">
                        <span className="thinking-text">Thinking</span>
                        <span className="thinking-dots"><span>.</span><span>.</span><span>.</span></span>
                    </span>
                </div>
            </div>
        );
    }

    const bubbleClass = `message-bubble ${viewMode === 'cinematic' ? 'cinematic-bubble' : ''} ${isNarration ? 'bubble-ambient' : 'bubble-ai'}`;

    return (
        <div className={`message-row ${viewMode === 'cinematic' ? '' : 'message-left'}`} data-message-id="streaming-message">
            {avatarColumn}
            <div className={bubbleClass}>
                {viewMode === 'cinematic' && (
                    <div className={`cinematic-bubble-header ${isNarration ? 'cinematic-bubble-header-ambient' : ''}`}>
                        <span>{isNarration ? '✦' : dn}</span>
                    </div>
                )}
                <div style={{ display: 'inline', whiteSpace: 'pre-wrap' }}>
                    <span className="message-text" style={{ display: 'inline' }}>
                        {streamingText ? <MemoizedMessageText text={streamingText} /> : null}
                    </span>
                    <span className="cursor-blink" style={{ display: 'inline' }}>&nbsp;▋</span>
                </div>
            </div>
        </div>
    );
}