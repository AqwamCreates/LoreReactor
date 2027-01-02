// src/frontend_src/components/ChatHistoryPanel.tsx

import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import type { ChatMessage } from '../types';
import { useCompiledMessageText } from '../hooks/useMessageDisplay';
import { normalizeTimelineId } from '../utilities/timelineLogic';
import {
    resolveDelayedDisplayNameFromCache,
    type DisplayNameCache,
} from '../utilities/immersionLogic';

interface ChatHistoryPanelProps {
    displayNameCache: DisplayNameCache | null;
    containerRef: React.RefObject<HTMLDivElement | null>;
    selectedCharacterId?: string;
    isOpen: boolean;
    onClose: () => void;
    onJumpToMessage: (messageId: string) => void;
}

// Memoized list item to prevent re-renders during search typing
const HistoryItem = React.memo(function HistoryItem({
    msg,
    displayName,
    isProtagonist,
    onClick,
}: {
    msg: ChatMessage;
    displayName: string;
    isProtagonist: boolean;
    onClick: (id: string) => void;
}) {
    const compiledText = useCompiledMessageText(msg);
    const firstLine = compiledText.split('\n')[0] || '';
    const truncated = firstLine.length > 60 ? `${firstLine.slice(0, 60)}…` : firstLine;

    return (
        <div
            className={`history-item ${isProtagonist ? 'history-item-protagonist' : ''}`}
            onClick={(e) => { e.stopPropagation(); onClick(msg.id); }}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onClick(msg.id);
                }
            }}
        >
            <div className="history-item-meta">
                <span className="history-item-name">{displayName}</span>
                <span className="history-item-time">
                    {new Date(msg.firstCreatedTimestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
            </div>
            <div className="history-item-text">{truncated}</div>
        </div>
    );
});

export const ChatHistoryPanel = React.memo(function ChatHistoryPanel({
    displayNameCache,
    containerRef,
    selectedCharacterId,
    isOpen,
    onClose,
    onJumpToMessage,
}: ChatHistoryPanelProps) {
    const [searchQuery, setSearchQuery] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);
    const panelRef = useRef<HTMLElement>(null);

    // Auto-focus search when opened
    useEffect(() => {
        if (isOpen && inputRef.current) {
            setTimeout(() => inputRef.current?.focus(), 100);
        }
    }, [isOpen]);

    // Close on outside click or Escape key
    useEffect(() => {
        if (!isOpen) return;

        const handleClickOutside = (e: MouseEvent) => {
            if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
                onClose();
            }
        };

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                onClose();
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [isOpen, onClose]);

    // Pre-resolve the delayed display name for each message at its exact chronological index
    const messagesWithDisplayNames = useMemo(() => {
        const messages = displayNameCache?.chatMessages ?? [];
        return messages.map((msg, index) => ({
            msg,
            displayName: resolveDelayedDisplayNameFromCache(displayNameCache, index, msg.character.id, msg.timelineId),
        }));
    }, [displayNameCache]);

    const filteredEntries = useMemo(() => {
        if (!searchQuery) return messagesWithDisplayNames;
        const q = searchQuery.toLowerCase();
        return messagesWithDisplayNames.filter(({ msg, displayName }) => {
            const compiled = msg.text?.toLowerCase() || '';
            return compiled.includes(q) || displayName.toLowerCase().includes(q);
        });
    }, [messagesWithDisplayNames, searchQuery]);

    const handleJumpToMessage = useCallback((msgId: string) => {
        onJumpToMessage(msgId);

        // Only try to scroll if the container actually renders a list (MessageApplication/Cinematic)
        const container = containerRef.current;
        if (container) {
            setTimeout(() => {
                const el = container.querySelector(`[data-message-id="${msgId}"]`) as HTMLElement | null;
                if (el) {
                    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    el.classList.add('history-jump-highlight');
                    setTimeout(() => el.classList.remove('history-jump-highlight'), 2000);
                }
            }, 50);
        }
        onClose();
    }, [containerRef, onJumpToMessage, onClose]);

    if (!isOpen) return null;

    const protagonistMaxTimelineId = displayNameCache?.protagonistMaxTimelineId;

    return (
        <section
            ref={panelRef}
            className="dropdown-panel"
            aria-label="Chat History"
            style={{ width: 360 }}
        >
            <div className="dropdown-panel-header" style={{ justifyContent: 'space-between' }}>
                <span className="history-panel-title">Chat History</span>
                <span className="history-panel-count">{messagesWithDisplayNames.length} messages</span>
            </div>

            <div className="history-search-wrapper">
                <input
                    ref={inputRef}
                    type="text"
                    className="history-search-input"
                    placeholder="Search messages or characters..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    aria-label="Search chat history"
                />
            </div>

            <div className="dropdown-panel-body history-list" style={{ padding: '8px 0' }} role="list">
                {filteredEntries.length === 0 ? (
                    <div className="history-empty">No messages found.</div>
                ) : (
                    filteredEntries.map(({ msg, displayName }) => (
                        <HistoryItem
                            key={msg.id}
                            msg={msg}
                            displayName={displayName}
                            isProtagonist={
                                msg.character.id === selectedCharacterId &&
                                normalizeTimelineId(msg.timelineId) === protagonistMaxTimelineId
                            }
                            onClick={handleJumpToMessage}
                        />
                    ))
                )}
            </div>
        </section>
    );
});

export default ChatHistoryPanel;