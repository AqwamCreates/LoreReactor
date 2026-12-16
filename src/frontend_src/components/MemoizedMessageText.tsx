// src/frontend_src/components/MemoizedMessageText.tsx
import React from 'react';
import { formatDisplayMessageText } from '../utilities/textDisplayFormatter';

// LRU cache for formatted message output
const CACHE_MAX_SIZE = 300;
const formatCache = new Map<string, React.ReactNode>();

function getCachedFormat(text: string): React.ReactNode {
    const cached = formatCache.get(text);
    if (cached !== undefined) {
        // Move to end (most recently used)
        formatCache.delete(text);
        formatCache.set(text, cached);
        return cached;
    }

    const result = formatDisplayMessageText(text);
    formatCache.set(text, result);

    // Evict oldest entries when over capacity
    if (formatCache.size > CACHE_MAX_SIZE) {
        const firstKey = formatCache.keys().next().value;
        if (firstKey !== undefined) {
            formatCache.delete(firstKey);
        }
    }

    return result;
}

export const MemoizedMessageText = React.memo(function MemoizedMessageText({ text }: { text: string }) {
    const content = getCachedFormat(text);
    // Nothing visible (e.g. the message is entirely hidden content): render no wrapper at all
    if (content === null) return null;
    return <div className="message-text">{content}</div>;
});