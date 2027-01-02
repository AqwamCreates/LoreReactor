// src/frontend_src/utilities/textDisplayFormatter.tsx

import type React from 'react';
import { useState, useEffect } from 'react';
import type { InteractionData, textType } from '../types';
import { useRuntimeStore } from '../hooks/useRuntimeStore';
import { useGenerationStore } from '../hooks/useGenerationStore';
import { chatSessionCoordinator } from '../services/ChatSessionCoordinator';
import { getModelThinkTokenPairs } from '../dictionaries/modelTemplates';
import {
    hideStartString,
    hideEndString,
    silentStartString,
    silentEndString,
    invisibleStartString,
    invisibleEndString,
    imperceptibleStartString,
    imperceptibleEndString,
    draftStartString,
    draftEndString,
    interruptStartString,
    interruptEndString,
    outputFileStartString,
    outputFileEndString,
    differenceCommandStartString,
    differenceCommandEndString,
    differenceInputStartString,
    differenceInputEndString,
} from '../dictionaries/stringList';
import { inferMimeTypeFromPath } from './fileTypeHelper';
import { getActiveFiles, getFileBaseName, getLatestFileMessage } from './fileHistoryLogic';
import { loadRawFileContent } from '../storages/serverStorage';

const LEFT_DOUBLE_QUOTE = '\u201C';
const RIGHT_DOUBLE_QUOTE = '\u201D';
const MAX_BLOCK_QUOTE_DEPTH = 10;

type FormatterMatchType =
    | textType
    | 'output_file'
    | 'bold_italic'
    | 'curly_quote'
    | 'newline'
    | 'list_item';

interface MatchCandidate {
    type: FormatterMatchType;
    index: number;
    length: number;
    innerContent?: string;
    diffCommand?: string;
    bullet?: string;
    indent?: number;
    headerLevel?: number;
    language?: string;
    blockKey?: string;
    isUnclosed?: boolean;
}

function escapeRegex(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const isWordChar = (ch: string): boolean => /[\p{L}\p{N}]/u.test(ch);

const thinkPairs = getModelThinkTokenPairs();
const thinkStartPattern = thinkPairs.length > 0
    ? thinkPairs.map(p => escapeRegex(p.start)).join('|')
    : '<think>|\\[THINK\\]|<\\|channel>thought';
const thinkEndPattern = thinkPairs.length > 0
    ? thinkPairs.map(p => escapeRegex(p.end)).join('|')
    : '<\\/think>|\\[\\/THINK\\]|<channel\\|>';

// Difference command + input regex (⟮command⟯⦃input⦄), safely falls back to ($) if unclosed during streaming
const diffCmdStartEsc = escapeRegex(differenceCommandStartString);
const diffCmdEndEsc = escapeRegex(differenceCommandEndString);
const diffInpStartEsc = escapeRegex(differenceInputStartString);
const diffInpEndEsc = escapeRegex(differenceInputEndString);
const diffRegex = new RegExp(
    `${diffCmdStartEsc}([^${diffCmdEndEsc}\\r\\n]+)${diffCmdEndEsc}\\s*${diffInpStartEsc}([\\s\\S]*?)(?:${diffInpEndEsc}|$)`
);
const diffEndCheckRegex = new RegExp(`${diffInpEndEsc}`);

// Hide regex safely falls back to the end of the string ($) if unclosed during streaming
const hideStartEsc = escapeRegex(hideStartString);
const hideEndEsc = escapeRegex(hideEndString);
const hideRegex = new RegExp(`${hideStartEsc}([\\s\\S]*?)(?:${hideEndEsc}|$)`);
const hideEndCheckRegex = new RegExp(`${hideEndEsc}`);

// Invisible, Imperceptible, Scratch and Interrupted blocks are never displayed in the UI (even if unclosed during streaming)
const invisibleStartEsc = escapeRegex(invisibleStartString);
const invisibleEndEsc = escapeRegex(invisibleEndString);
const imperceptibleStartEsc = escapeRegex(imperceptibleStartString);
const imperceptibleEndEsc = escapeRegex(imperceptibleEndString);
const draftStartEsc = escapeRegex(draftStartString);
const draftEndEsc = escapeRegex(draftEndString);
const interruptStartEsc = escapeRegex(interruptStartString);
const interruptEndEsc = escapeRegex(interruptEndString);
const hiddenBlock =
    `(?:${invisibleStartEsc}[\\s\\S]*?(?:${invisibleEndEsc}|$)` +
    `|${imperceptibleStartEsc}[\\s\\S]*?(?:${imperceptibleEndEsc}|$)` +
    `|${draftStartEsc}[\\s\\S]*?(?:${draftEndEsc}|$)` +
    `|${interruptStartEsc}[\\s\\S]*?(?:${interruptEndEsc}|$))`;
// Adjacent hidden blocks are treated as one, so their whitespace doesn't pile up
const hiddenRunRegex = new RegExp(`${hiddenBlock}(?:\\s*${hiddenBlock})*`, 'g');

// Silent delimiters are stripped out so their inner text renders as normal/formatted text in the UI
const silentDelimiterRegex = new RegExp(
    `(?:${escapeRegex(silentStartString)}|${escapeRegex(silentEndString)})`,
    'g'
);

// Think regex safely falls back to the end of the string ($) if unclosed
const thinkRegex = new RegExp(`(?:${thinkStartPattern})([\\s\\S]*?)(?:${thinkEndPattern}|$)`, 'i');
const thinkEndCheckRegex = new RegExp(`(?:${thinkEndPattern})`, 'i');

// Generated file regex (⟬filename⟭)
const genFileStartEsc = escapeRegex(outputFileStartString);
const genFileEndEsc = escapeRegex(outputFileEndString);
const outputFileRegex = new RegExp(`${genFileStartEsc}([^${genFileEndEsc}\\r\\n]+)${genFileEndEsc}`);

/** Joins the text on either side of a removed block, absorbing the whitespace it leaves. */
function joinAroundHidden(left: string, right: string): string {
    const head = left.trimEnd();
    const tail = right.trimStart();
    const before = left.slice(head.length);
    const after = right.slice(0, right.length - tail.length);
    const startsLine = !head || before.includes('\n');
    const endsLine = !tail || after.includes('\n');

    let gap: string;
    if (startsLine && endsLine) {
        // Block had its own line(s): keep only the larger of the two breaks
        const breaks = Math.max(before.split('\n').length, after.split('\n').length) - 1;
        const indent = after.slice(after.lastIndexOf('\n') + 1); // preserve list nesting
        gap = !tail ? '' : !head ? indent : '\n'.repeat(breaks) + indent;
    } else if (startsLine) {
        gap = head ? before : '';
    } else if (endsLine) {
        gap = tail ? after : '';
    } else if (/^[.,!?;:]/.test(tail)) {
        gap = after; // no stray space before punctuation
    } else {
        gap = before || after; // inline: one space, not two
    }
    return head + gap + tail;
}

function preprocessDisplayText(rawText: string): string {
    if (!rawText) return '';
    const [first, ...rest] = rawText.split(hiddenRunRegex);
    return rest.reduce(joinAroundHidden, first).replace(silentDelimiterRegex, '');
}

// ─────────────────────────────────────────────────────────────────────────────
// Block-level regexes (block quote, ATX header, list item)
//
// These must only be allowed to match at the *start of a line*. The scanner slices
// `remaining` after every match, so the beginning of `remaining` is NOT necessarily
// the beginning of a line (e.g. `**Name** - text` leaves ` - text`). Two variants:
//   • line-start variant: `^` (start of remaining) OR a preceding newline
//   • mid-line variant:   a preceding newline only
// ─────────────────────────────────────────────────────────────────────────────
const buildBlockRegexes = (prefix: string) => ({
    blockQuote: new RegExp(
        String.raw`${prefix}([ \t]*>(?:[ \t]*>)*(?:[ \t][^\r\n]*|(?=\r?\n|$))(?:\r?\n[ \t]*>(?:[ \t]*>)*(?:[ \t][^\r\n]*|(?=\r?\n|$)))*)(?:\r?\n)?`
    ),
    header: new RegExp(
        String.raw`${prefix}[ \t]*(#{1,6})[ \t]+([^\r\n\t ][^\r\n]*)(?:\r?\n)?`
    ),
    // The trailing (?:\r?\n)? consumes the line break, so a list item followed by text
    // doesn't emit an extra <br/> (which renders as a blank line after a flex row).
    listItem: new RegExp(
        String.raw`${prefix}([ \t]*)([-*+•]|\d{1,3}[.)])[ \t]+([^\r\n]*)(?:\r?\n)?`
    ),
});
const BLOCK_RE_LINE_START = buildBlockRegexes('(?:^|\\r?\\n)');
const BLOCK_RE_MID_LINE = buildBlockRegexes('\\r?\\n');

const THINK_STATE_MAX = 500;
const thinkExpansionState = new Map<string, boolean>();

function setThinkState(key: string, state: boolean) {
    if (thinkExpansionState.size > THINK_STATE_MAX) {
        const firstKey = thinkExpansionState.keys().next().value;
        if (firstKey !== undefined) thinkExpansionState.delete(firstKey);
    }
    thinkExpansionState.set(key, state);
}

function toDownloadableHref(content: string, mimeType: string): string {
    if (!content) return '';
    if (
        content.startsWith('data:') ||
        content.startsWith('http://') ||
        content.startsWith('https://') ||
        content.startsWith('blob:')
    ) {
        return content;
    }
    return `data:${mimeType};charset=utf-8,${encodeURIComponent(content)}`;
}

function getFileDisplayKind(mimeType: string): 'image' | 'video' | 'audio' | 'file' {
    if (mimeType.startsWith('image/')) return 'image';
    if (mimeType.startsWith('video/')) return 'video';
    if (mimeType.startsWith('audio/')) return 'audio';
    return 'file';
}

function resolveFileDisplayMeta(
    fileRef: string,
    interactionData?: InteractionData | null,
): {
    fileId?: string;
    url: string;
    filename: string;
    mimeType: string;
    kind: 'image' | 'video' | 'audio' | 'file';
} {
    const trimmed = fileRef.trim();
    if (!trimmed) {
        return { url: '', filename: 'file', mimeType: 'application/octet-stream', kind: 'file' };
    }

    if (trimmed.startsWith('data:')) {
        const commaIdx = trimmed.indexOf(',');
        const header = commaIdx !== -1 ? trimmed.slice(5, commaIdx) : '';
        const parts = header.split(';');
        const mimeType = parts[0] ? parts[0].toLowerCase() : 'application/octet-stream';
        const namePart = parts.find(p => p.startsWith('name='));
        let filename = '';
        if (namePart) {
            try {
                filename = decodeURIComponent(namePart.slice(5));
            } catch {
                filename = namePart.slice(5);
            }
        } else {
            const ext = mimeType.split('/')[1]?.split('+')[0] || 'bin';
            filename = `generated.${ext}`;
        }
        return { url: trimmed, filename, mimeType, kind: getFileDisplayKind(mimeType) };
    }

    if (
        trimmed.startsWith('http://') ||
        trimmed.startsWith('https://') ||
        trimmed.startsWith('blob:')
    ) {
        const cleanName = trimmed.split('?')[0].split('#')[0].split('/').pop() || trimmed;
        const filename = cleanName.replace(/^[0-9a-f]{8}_/i, '');
        const mimeType = inferMimeTypeFromPath(cleanName);
        return { url: trimmed, filename, mimeType, kind: getFileDisplayKind(mimeType) };
    }

    const activeInteractionData = interactionData ?? useRuntimeStore.getState().interactionData;
    const cleanRef = trimmed.replace(/^#/, '');
    const lowerRef = cleanRef.toLowerCase();
    const strippedRef = lowerRef.replace(/^[0-9a-f]{8}_/i, '');

    let matchedId = '';
    let matchedPath = '';
    let matchedMimeType = '';
    let matchedInlineContent = '';

    if (/^\d+$/.test(cleanRef)) {
        const byIndex = getLatestFileMessage(activeInteractionData, cleanRef);
        if (byIndex && byIndex.path) {
            matchedId = byIndex.id;
            matchedPath = byIndex.path;
            matchedMimeType = byIndex.mimeType || '';
            matchedInlineContent = byIndex.content || '';
        }
    }

    if (!matchedPath && activeInteractionData) {
        const activeFiles = getActiveFiles(activeInteractionData);
        const match =
            activeFiles.find(f => f.path.toLowerCase() === lowerRef) ||
            activeFiles.find(f => getFileBaseName(f.path).toLowerCase() === lowerRef) ||
            activeFiles.find(f => getFileBaseName(f.path).toLowerCase().replace(/^[0-9a-f]{8}_/i, '') === strippedRef);
        if (match) {
            matchedId = match.id;
            matchedPath = match.path;
            matchedMimeType = match.mimeType || '';
            const latestMsg = getLatestFileMessage(activeInteractionData, match.fileIndex);
            matchedInlineContent = latestMsg?.content || '';
        }
    }

    if (matchedPath) {
        const baseName = getFileBaseName(matchedPath);
        const filename = baseName.replace(/^[0-9a-f]{8}_/i, '');
        const mimeType = (
            matchedInlineContent.startsWith('data:')
                ? (matchedInlineContent.slice(5, matchedInlineContent.indexOf(',')).split(';')[0] || matchedMimeType || inferMimeTypeFromPath(baseName))
                : (matchedMimeType || inferMimeTypeFromPath(baseName))
        ).toLowerCase();
        const url = matchedInlineContent ? toDownloadableHref(matchedInlineContent, mimeType) : '';
        return {
            fileId: matchedId || undefined,
            url,
            filename,
            mimeType,
            kind: getFileDisplayKind(mimeType),
        };
    }

    const cleanName = trimmed.split('?')[0].split('#')[0].split('/').pop() || trimmed;
    const filename = cleanName.replace(/^[0-9a-f]{8}_/i, '');
    const mimeType = inferMimeTypeFromPath(cleanName);

    return { url: '', filename, mimeType, kind: getFileDisplayKind(mimeType) };
}

function InlineOutputFile({ fileRef }: { fileRef: string }) {
    const [imgError, setImgError] = useState(false);
    const [lazyContent, setLazyContent] = useState<string | null>(null);
    const interactionData = useRuntimeStore(s => s.interactionData);

    const { fileId, url: initialUrl, filename, mimeType, kind: initialKind } = resolveFileDisplayMeta(fileRef, interactionData);

    useEffect(() => {
        setImgError(false);
    }, [fileRef, fileId]);

    useEffect(() => {
        if (initialUrl || !fileId) {
            setLazyContent(null);
            return;
        }
        let cancelled = false;
        loadRawFileContent(fileId)
            .then(raw => {
                if (!cancelled && raw !== null && raw !== undefined) {
                    setLazyContent(raw);
                }
            })
            .catch((error) => console.warn('[textDisplayFormatter] Failed to load output file content:', error));
        return () => {
            cancelled = true;
        };
    }, [fileId, initialUrl]);

    const effectiveMimeType =
        lazyContent && lazyContent.startsWith('data:')
            ? (lazyContent.slice(5, lazyContent.indexOf(',')).split(';')[0] || mimeType).toLowerCase()
            : mimeType;
    const url = initialUrl || (lazyContent ? toDownloadableHref(lazyContent, effectiveMimeType) : '');
    const kind = lazyContent && lazyContent.startsWith('data:')
        ? getFileDisplayKind(effectiveMimeType)
        : initialKind;

    if (!url) return null;

    if (kind === 'image' && !imgError) {
        return (
            <span className="fmt-generated-media-wrapper" style={{ display: 'block', margin: '8px 0' }}>
                <img
                    src={url}
                    alt={filename}
                    title={filename}
                    className="fmt-generated-image"
                    onError={() => setImgError(true)}
                    onClick={(e) => {
                        e.stopPropagation();
                        window.open(url, '_blank', 'noopener,noreferrer');
                    }}
                    style={{
                        maxWidth: '100%',
                        maxHeight: '420px',
                        borderRadius: '8px',
                        objectFit: 'contain',
                        cursor: 'pointer',
                        display: 'block',
                    }}
                />
            </span>
        );
    }

    if (kind === 'video') {
        return (
            <span className="fmt-generated-media-wrapper" style={{ display: 'block', margin: '8px 0' }}>
                <video
                    src={url}
                    controls
                    preload="metadata"
                    className="fmt-generated-video"
                    onClick={(e) => e.stopPropagation()}
                    style={{
                        maxWidth: '100%',
                        maxHeight: '420px',
                        borderRadius: '8px',
                        display: 'block',
                    }}
                />
            </span>
        );
    }

    if (kind === 'audio') {
        return (
            <span className="fmt-generated-media-wrapper" style={{ display: 'block', margin: '6px 0' }}>
                <audio
                    src={url}
                    controls
                    preload="metadata"
                    className="fmt-generated-audio"
                    onClick={(e) => e.stopPropagation()}
                    style={{ maxWidth: '100%', display: 'block' }}
                />
            </span>
        );
    }

    return (
        <a
            href={url}
            download={filename}
            target="_blank"
            rel="noopener noreferrer"
            className="fmt-generated-file-card"
            onClick={(e) => e.stopPropagation()}
            style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '4px 10px',
                margin: '4px 2px',
                borderRadius: '6px',
                background: 'rgba(255, 255, 255, 0.08)',
                border: '1px solid rgba(255, 255, 255, 0.15)',
                color: 'inherit',
                textDecoration: 'none',
                fontSize: '0.85em',
            }}
        >
            <span>📎</span>
            <span>{filename}</span>
        </a>
    );
}

function formatDiffHeaderLabel(command: string): string {
    const trimmed = command.trim();
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx !== -1) {
        const fileIdx = trimmed.slice(0, colonIdx).trim();
        const op = trimmed.slice(colonIdx + 1).trim();
        if (/^\d+$/.test(fileIdx) && op) {
            return `Edit #${fileIdx} (${op})`;
        }
    }
    return `Edit (${trimmed})`;
}

function CollapsibleDiffBlock({
    command, rawContent, blockKey, isUnclosed = false,
}: {
    command: string; rawContent: string; blockKey: string; isUnclosed?: boolean;
}) {
    const [isExpanded, setIsExpanded] = useState<boolean>(() => thinkExpansionState.get(blockKey) ?? false);
    const [copied, setCopied] = useState(false);

    useEffect(() => {
        const cached = thinkExpansionState.get(blockKey);
        if (cached !== undefined && cached !== isExpanded) setIsExpanded(cached);
    }, [blockKey, isExpanded]);

    const handleToggle = () => {
        setIsExpanded(prev => {
            const next = !prev;
            setThinkState(blockKey, next);
            return next;
        });
    };

    const handleCopy = (e: React.MouseEvent) => {
        e.stopPropagation();
        navigator.clipboard.writeText(rawContent);
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
    };

    // Strip a single boundary newline if present so the line count matches what fileHistoryLogic applies
    const displayCode = rawContent.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
    const isDeletion = displayCode.length === 0 && !isUnclosed;
    const lineCount = displayCode.length === 0 ? 0 : displayCode.split(/\r?\n/).length;
    const countLabel = isUnclosed
        ? 'editing...'
        : isDeletion
        ? 'delete'
        : `${lineCount} line${lineCount !== 1 ? 's' : ''}`;

    return (
        <div className={`fmt-think-container fmt-diff-container ${isExpanded ? 'is-expanded' : 'is-collapsed'}`}>
            <button type="button" className="fmt-think-header" onClick={handleToggle} aria-expanded={isExpanded}>
                <div className="fmt-think-label">
                    <span className="fmt-think-icon">📝</span>
                    <span className="fmt-think-title">{formatDiffHeaderLabel(command)}</span>
                    <span className="fmt-think-count">{countLabel}</span>
                </div>
                <div className="fmt-think-actions">
                    {isExpanded && !isDeletion && (
                        <button type="button" className="fmt-code-copy-btn" onClick={handleCopy}>
                            {copied ? 'Copied!' : 'Copy'}
                        </button>
                    )}
                    <span className="fmt-think-chevron">{isExpanded ? '▾' : '▸'}</span>
                </div>
            </button>
            {isExpanded && (
                <div className="fmt-think-body" style={{ padding: 0 }}>
                    {isDeletion ? (
                        <div style={{ padding: '8px 12px', opacity: 0.7, fontStyle: 'italic' }}>
                            (Deletes target line range)
                        </div>
                    ) : (
                        <pre className="fmt-code-block-pre"><code>{displayCode}</code></pre>
                    )}
                </div>
            )}
        </div>
    );
}

function CodeBlock({ code, language, isUnclosed }: { code: string; language?: string; isUnclosed?: boolean }) {
    const [copied, setCopied] = useState(false);
    const handleCopy = () => {
        navigator.clipboard.writeText(code.trim());
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };
    return (
        <div className={`fmt-code-block-container ${isUnclosed ? 'is-unclosed' : ''}`}>
            <div className="fmt-code-block-header">
                <span className="fmt-code-language">{language || 'text'}</span>
                <button className="fmt-code-copy-btn" onClick={handleCopy}>{copied ? 'Copied!' : 'Copy'}</button>
            </div>
            <pre className="fmt-code-block-pre"><code>{code.trim()}</code></pre>
        </div>
    );
}

function CollapsibleHideBlock({
    children, rawContent, blockKey,
}: {
    children: React.ReactNode; rawContent: string; blockKey: string;
}) {
    const [isExpanded, setIsExpanded] = useState<boolean>(() => thinkExpansionState.get(blockKey) ?? false);

    useEffect(() => {
        const cached = thinkExpansionState.get(blockKey);
        if (cached !== undefined && cached !== isExpanded) setIsExpanded(cached);
    }, [blockKey, isExpanded]);

    const handleToggle = () => {
        setIsExpanded(prev => {
            const next = !prev;
            setThinkState(blockKey, next);
            return next;
        });
    };

    const wordCount = rawContent.trim() ? rawContent.trim().split(/\s+/).length : 0;

    return (
        <div className={`fmt-think-container ${isExpanded ? 'is-expanded' : 'is-collapsed'}`}>
            <button type="button" className="fmt-think-header" onClick={handleToggle} aria-expanded={isExpanded}>
                <div className="fmt-think-label">
                    <span className="fmt-think-count">{wordCount} word{(wordCount > 1) ? 's' : ''}</span>
                </div>
                <div className="fmt-think-actions">
                    <span className="fmt-think-chevron">{isExpanded ? '▾' : '▸'}</span>
                </div>
            </button>
            {isExpanded && <div className="fmt-think-body">{children}</div>}
        </div>
    );
}

function CollapsibleThinkBlock({
    children, rawContent, blockKey, isUnclosed = false,
}: {
    children: React.ReactNode; rawContent: string; blockKey: string; isUnclosed?: boolean;
}) {
    const [isExpanded, setIsExpanded] = useState<boolean>(() => thinkExpansionState.get(blockKey) ?? false);
    const isLoading = useGenerationStore(s => s.isLoading);
    const canSkip = isLoading && isUnclosed;

    useEffect(() => {
        const cached = thinkExpansionState.get(blockKey);
        if (cached !== undefined && cached !== isExpanded) setIsExpanded(cached);
    }, [blockKey, isExpanded]);

    const handleToggle = () => {
        setIsExpanded(prev => {
            const next = !prev;
            setThinkState(blockKey, next);
            return next;
        });
    };

    const handleSkip = (e: React.MouseEvent) => {
        e.stopPropagation();
        chatSessionCoordinator.skipThinking();
    };

    const wordCount = rawContent.trim() ? rawContent.trim().split(/\s+/).length : 0;

    return (
        <div className={`fmt-think-container ${isExpanded ? 'is-expanded' : 'is-collapsed'}`}>
            <button type="button" className="fmt-think-header" onClick={handleToggle} aria-expanded={isExpanded}>
                <div className="fmt-think-label">
                    <span className="fmt-think-title">Thinking</span>
                    <span className="fmt-think-count">{wordCount} word{(wordCount > 1) ? 's' : ''}</span>
                </div>
                <div className="fmt-think-actions">
                    {canSkip && (
                        <button type="button" className="fmt-think-skip-btn" onClick={handleSkip} title="Force model to finish thinking and answer now">Skip Thinking</button>
                    )}
                    <span className="fmt-think-chevron">{isExpanded ? '▾' : '▸'}</span>
                </div>
            </button>
            {isExpanded && <div className="fmt-think-body">{children}</div>}
        </div>
    );
}

// Robust depth-counting scanner for identical paired markers (*, **, ***, _, ~~)
function findPairedFormat(text: string, marker: string): { index: number, length: number, innerContent: string } | null {
    const mLen = marker.length;
    const baseChar = marker[0];
    const disallowIntraword = marker === '_';
    // The "orphaned middle marker" recovery rewrites the displayed text (it deletes the
    // orphan markers), so it is only safe for emphasis markers. For quotes (inch marks,
    // multi-paragraph dialogue) and underscores it would silently delete real characters.
    const allowOrphanFallback = baseChar === '*' || baseChar === '~';

    const isMarker = (str: string, idx: number): boolean => {
        if (idx < 0 || idx > str.length - mLen) return false;
        if (str.substring(idx, idx + mLen) !== marker) return false;
        const charBefore = idx > 0 ? str[idx - 1] : '';
        const charAfter = str[idx + mLen] || '';
        if (charBefore === baseChar || charAfter === baseChar) return false;
        return true;
    };

    const getMarkerRoles = (str: string, idx: number) => {
        const before = idx > 0 ? str[idx - 1] : '';
        const after = str[idx + mLen] || '';
        const canOpen = !/\s/.test(after) && (!disallowIntraword || !isWordChar(before));
        const canClose = !/\s/.test(before) && (!disallowIntraword || !isWordChar(after));
        return { canOpen, canClose };
    };

    let startIdx = -1;
    for (let i = 0; i <= text.length - mLen; i++) {
        if (isMarker(text, i)) {
            const { canOpen } = getMarkerRoles(text, i);
            if (canOpen) {
                startIdx = i;
                break;
            }
        }
    }

    if (startIdx === -1) return null;

    let paraEnd = text.indexOf('\n\n', startIdx);
    if (paraEnd === -1) paraEnd = text.length;
    const crlfEnd = text.indexOf('\r\n\r\n', startIdx);
    if (crlfEnd !== -1 && (paraEnd === -1 || crlfEnd < paraEnd)) paraEnd = crlfEnd;

    const markerIndices: number[] = [];
    for (let j = startIdx; j <= paraEnd - mLen; j++) {
        if (isMarker(text, j)) {
            const { canOpen, canClose } = getMarkerRoles(text, j);
            if (canOpen || canClose) {
                markerIndices.push(j);
            }
        }
    }

    // Forgiving fallback with consumption for orphaned middle markers (emphasis markers only)
    if (allowOrphanFallback && markerIndices.length >= 3 && markerIndices.length % 2 !== 0) {
        const lastIdx = markerIndices[markerIndices.length - 1];
        const afterLast = text.substring(lastIdx + mLen, paraEnd).trim();
        if (afterLast === '' || /^[.!?',"]+$/.test(afterLast)) {
            let cleanInner = '';
            let prevEnd = startIdx + mLen;
            for (let i = 1; i < markerIndices.length - 1; i++) {
                const orphanIdx = markerIndices[i];
                cleanInner += text.substring(prevEnd, orphanIdx);
                prevEnd = orphanIdx + mLen;
            }
            cleanInner += text.substring(prevEnd, lastIdx);
            return { index: startIdx, length: lastIdx + mLen - startIdx, innerContent: cleanInner };
        }
    }

    let depth = 1;
    let i = startIdx + mLen;

    while (i < paraEnd) {
        if (isMarker(text, i)) {
            const { canOpen, canClose } = getMarkerRoles(text, i);

            if (canClose && !canOpen) depth--;
            else if (!canClose && canOpen) depth++;
            else if (canClose && canOpen) {
                if (depth > 0) depth--;
                else depth++;
            }

            if (depth === 0) {
                return { index: startIdx, length: i + mLen - startIdx, innerContent: text.substring(startIdx + mLen, i) };
            }
            i += mLen;
        } else {
            i++;
        }
    }
    return null;
}

// Robust depth-counting scanner for distinct paired markers ((), [], {}, etc)
function findDistinctPairedFormat(text: string, openChar: string, closeChar: string): { index: number, length: number, innerContent: string } | null {
    let startIdx = -1;

    const isOpening = (idx: number): boolean => {
        if (idx < 0 || idx >= text.length) return false;
        if (text[idx] !== openChar) return false;
        const after = text[idx + 1] || '';
        return !/\s/.test(after);
    };

    const isClosing = (idx: number): boolean => {
        if (idx < 0 || idx >= text.length) return false;
        if (text[idx] !== closeChar) return false;
        const before = idx > 0 ? text[idx - 1] : '';
        return !/\s/.test(before);
    };

    for (let i = 0; i < text.length; i++) {
        if (isOpening(i)) { startIdx = i; break; }
    }
    if (startIdx === -1) return null;

    let depth = 1;
    let i = startIdx + 1;
    while (i < text.length) {
        if (text[i] === '\n' && text[i + 1] === '\n') return null;
        if (text[i] === '\r' && text[i + 1] === '\n' && text[i + 2] === '\r' && text[i + 3] === '\n') return null;

        if (text[i] === openChar && isOpening(i)) depth++;
        else if (text[i] === closeChar && isClosing(i)) {
            depth--;
            if (depth === 0) return { index: startIdx, length: i - startIdx + 1, innerContent: text.substring(startIdx + 1, i) };
        }
        i++;
    }
    return null;
}

/**
 * @param atLineStart Whether the very beginning of `text` is the beginning of a line.
 *   true  → top-level text and block contents (think / hide / block quote)
 *   false → inline contents (bold, italic, quotes, brackets, header text, list item text…)
 *   It is also recomputed after every match, so leftovers like ` - text` after `**Name**`
 *   are never mistaken for a list item / header / block quote.
 */
function parseFormattedText(
    text: string,
    isTopLevel: boolean,
    keyGen: { next: () => number },
    quoteDepth = 0,
    atLineStart = true
): React.ReactNode[] {
    if (!text) return [];

    const nodes: React.ReactNode[] = [];
    let remaining = text;
    // Offset of `remaining` inside `text`; used to build unique, stable block keys
    // (match.index alone is relative to the already-sliced `remaining`, so two blocks
    // in the same message could otherwise both be "index 0").
    let consumedBefore = 0;

    const inline = (s?: string) => parseFormattedText(s ?? '', false, keyGen, quoteDepth, false);
    const inlineInheritTop = (s?: string) => parseFormattedText(s ?? '', isTopLevel, keyGen, quoteDepth, false);
    const blockContent = (s?: string) => parseFormattedText(s ?? '', false, keyGen, quoteDepth, true);

    while (remaining.length > 0) {
        const candidates: MatchCandidate[] = [];
        const blockRe = atLineStart ? BLOCK_RE_LINE_START : BLOCK_RE_MID_LINE;

        // 1. quote ("..." and “...”)
        const quoteMatch = findPairedFormat(remaining, '"');
        if (quoteMatch) candidates.push({ type: 'quote', index: quoteMatch.index, length: quoteMatch.length, innerContent: quoteMatch.innerContent });

        const curlyMatch = findDistinctPairedFormat(remaining, LEFT_DOUBLE_QUOTE, RIGHT_DOUBLE_QUOTE);
        if (curlyMatch) candidates.push({ type: 'curly_quote', index: curlyMatch.index, length: curlyMatch.length, innerContent: curlyMatch.innerContent });

        // 2. bold_italic (***), bold (**), italic (*)
        const biMatch = findPairedFormat(remaining, '***');
        if (biMatch) candidates.push({ type: 'bold_italic', index: biMatch.index, length: biMatch.length, innerContent: biMatch.innerContent });

        const boldMatch = findPairedFormat(remaining, '**');
        if (boldMatch) candidates.push({ type: 'bold', index: boldMatch.index, length: boldMatch.length, innerContent: boldMatch.innerContent });

        const italicMatch = findPairedFormat(remaining, '*');
        if (italicMatch) candidates.push({ type: 'italic', index: italicMatch.index, length: italicMatch.length, innerContent: italicMatch.innerContent });

        // 3. underline (_)
        const underlineMatch = findPairedFormat(remaining, '_');
        if (underlineMatch) candidates.push({ type: 'underline', index: underlineMatch.index, length: underlineMatch.length, innerContent: underlineMatch.innerContent });

        // 4. parenthesis (())
        const parenMatch = findDistinctPairedFormat(remaining, '(', ')');
        if (parenMatch) candidates.push({ type: 'parenthesis', index: parenMatch.index, length: parenMatch.length, innerContent: parenMatch.innerContent });

        // 5. bracket ([])
        const bracketMatch = findDistinctPairedFormat(remaining, '[', ']');
        if (bracketMatch) candidates.push({ type: 'bracket', index: bracketMatch.index, length: bracketMatch.length, innerContent: bracketMatch.innerContent });

        // 6. brace ({})
        const braceMatch = findDistinctPairedFormat(remaining, '{', '}');
        if (braceMatch) candidates.push({ type: 'brace', index: braceMatch.index, length: braceMatch.length, innerContent: braceMatch.innerContent });

        // 7. strikethrough (~~)
        const strikeMatch = findPairedFormat(remaining, '~~');
        if (strikeMatch) candidates.push({ type: 'strikethrough', index: strikeMatch.index, length: strikeMatch.length, innerContent: strikeMatch.innerContent });

        // 8. code_difference (⟮command⟯⦃input⦄)
        const diffMatch = remaining.match(diffRegex);
        if (diffMatch && diffMatch.index !== undefined) {
            const diffCmd = diffMatch[1].trim();
            const diffInp = diffMatch[2];
            const hasClosedTag = diffEndCheckRegex.test(diffMatch[0]);
            const blockKey = `diff_${consumedBefore + diffMatch.index}_${diffCmd}`;
            candidates.push({
                type: 'code_difference',
                index: diffMatch.index,
                length: diffMatch[0].length,
                diffCommand: diffCmd,
                innerContent: diffInp,
                blockKey,
                isUnclosed: !hasClosedTag,
            });
        }

        // 9. code (`...`)
        const inlineCodeMatch = remaining.match(/(?<!`)`([^`\r\n]+)`(?!`)/);
        if (inlineCodeMatch && inlineCodeMatch.index !== undefined) {
            candidates.push({
                type: 'code',
                index: inlineCodeMatch.index,
                length: inlineCodeMatch[0].length,
                innerContent: inlineCodeMatch[1],
            });
        }

        // 10. code_block (```...```)
        const codeBlockMatch = remaining.match(/```(?:([a-zA-Z0-9_+-]+)\r?\n)?([\s\S]*?)(?:```|$)/);
        if (codeBlockMatch && codeBlockMatch.index !== undefined) {
            const isClosed = codeBlockMatch[0].endsWith('```');
            candidates.push({
                type: 'code_block',
                index: codeBlockMatch.index,
                length: codeBlockMatch[0].length,
                language: codeBlockMatch[1],
                innerContent: codeBlockMatch[2],
                isUnclosed: !isClosed,
            });
        }

        // 11. block_quote (> / >>)
        if (quoteDepth < MAX_BLOCK_QUOTE_DEPTH) {
            const blockQuoteMatch = remaining.match(blockRe.blockQuote);
            if (blockQuoteMatch && blockQuoteMatch.index !== undefined) {
                const strippedContent = blockQuoteMatch[1]
                    .split(/\r?\n/)
                    .map(line => line.replace(/^[ \t]*>[ \t]?/, ''))
                    .join('\n');

                candidates.push({
                    type: 'block_quote',
                    index: blockQuoteMatch.index,
                    length: blockQuoteMatch[0].length,
                    innerContent: strippedContent,
                });
            }
        }

        // 12. header (# through ######)
        const headerMatch = remaining.match(blockRe.header);
        if (headerMatch && headerMatch.index !== undefined) {
            const cleanedHeader = headerMatch[2]
                .replace(/[ \t]+#+[ \t]*$/, '')
                .replace(/[ \t]+$/, '');
            candidates.push({
                type: 'header',
                index: headerMatch.index,
                length: headerMatch[0].length,
                headerLevel: headerMatch[1].length,
                innerContent: cleanedHeader,
            });
        }

        // 13. hide (⦅ ... ⦆)
        const hideMatch = remaining.match(hideRegex);
        if (hideMatch && hideMatch.index !== undefined) {
            const inner = hideMatch[1].trim();
            const hasClosedTag = hideEndCheckRegex.test(hideMatch[0]);
            const blockKey = `hide_${consumedBefore + hideMatch.index}_${inner.slice(0, 40).trim()}`;
            candidates.push({
                type: 'hide',
                index: hideMatch.index,
                length: hideMatch[0].length,
                innerContent: inner,
                blockKey,
                isUnclosed: !hasClosedTag,
            });
        }

        // 14. think_block (<think>...</think>)
        const thinkMatch = remaining.match(thinkRegex);
        if (thinkMatch && thinkMatch.index !== undefined) {
            const inner = thinkMatch[1].trim();
            const hasClosedTag = thinkEndCheckRegex.test(thinkMatch[0]);
            const blockKey = `think_${consumedBefore + thinkMatch.index}_${inner.slice(0, 40).trim()}`;
            candidates.push({
                type: 'think_block',
                index: thinkMatch.index,
                length: thinkMatch[0].length,
                innerContent: inner,
                blockKey,
                isUnclosed: !hasClosedTag,
            });
        }

        // Extra UI-only matchers (output_file, list_item, newline)
        const genFileMatch = remaining.match(outputFileRegex);
        if (genFileMatch && genFileMatch.index !== undefined) {
            candidates.push({
                type: 'output_file',
                index: genFileMatch.index,
                length: genFileMatch[0].length,
                innerContent: genFileMatch[1],
            });
        }

        const listMatch = remaining.match(blockRe.listItem);
        if (listMatch && listMatch.index !== undefined) {
            // Normalise tabs so tab-indented nesting works (tab = 2 columns)
            const indentStr = (listMatch[1] ?? '').replace(/\t/g, '  ');
            const indentLevel = Math.min(4, Math.floor(indentStr.length / 2));
            candidates.push({
                type: 'list_item',
                index: listMatch.index,
                length: listMatch[0].length,
                bullet: listMatch[2],
                innerContent: listMatch[3] ?? '',
                indent: indentLevel,
            });
        }

        const nlMatch = remaining.match(/\r?\n/);
        if (nlMatch && nlMatch.index !== undefined) {
            candidates.push({ type: 'newline', index: nlMatch.index, length: nlMatch[0].length });
        }

        if (candidates.length === 0) {
            if (isTopLevel) nodes.push(<span key={keyGen.next()} className="fmt-normal">{remaining}</span>);
            else nodes.push(remaining);
            break;
        }

        candidates.sort((a, b) => a.index - b.index || b.length - a.length);
        const match = candidates[0];

        if (match.index > 0) {
            const before = remaining.slice(0, match.index);
            if (isTopLevel) nodes.push(<span key={keyGen.next()} className="fmt-normal">{before}</span>);
            else nodes.push(before);
        }

        switch (match.type) {
            case 'quote':
                nodes.push(<span key={keyGen.next()} className="fmt-quote">"{inline(match.innerContent)}"</span>);
                break;
            case 'curly_quote':
                nodes.push(<span key={keyGen.next()} className="fmt-quote">{LEFT_DOUBLE_QUOTE}{inline(match.innerContent)}{RIGHT_DOUBLE_QUOTE}</span>);
                break;
            case 'bold_italic':
                nodes.push(<span key={keyGen.next()} className="fmt-bold fmt-italic">{inline(match.innerContent)}</span>);
                break;
            case 'bold':
                nodes.push(<span key={keyGen.next()} className="fmt-bold">{inline(match.innerContent)}</span>);
                break;
            case 'italic':
                nodes.push(<span key={keyGen.next()} className="fmt-italic">{inline(match.innerContent)}</span>);
                break;
            case 'underline':
                nodes.push(<span key={keyGen.next()} className="fmt-underline" style={{ textDecoration: 'underline', textDecorationColor: 'inherit', color: 'inherit' }}>{inlineInheritTop(match.innerContent)}</span>);
                break;
            case 'parenthesis':
                nodes.push(<span key={keyGen.next()} className="fmt-parenthesis">({inline(match.innerContent)})</span>);
                break;
            case 'bracket':
                nodes.push(<span key={keyGen.next()} className="fmt-bracket">[{inline(match.innerContent)}]</span>);
                break;
            case 'brace':
                nodes.push(<span key={keyGen.next()} className="fmt-brace">{'{'}{inline(match.innerContent)}{'}'}</span>);
                break;
            case 'strikethrough':
                nodes.push(<span key={keyGen.next()} className="fmt-strikethrough" style={{ textDecoration: 'line-through', textDecorationColor: 'inherit', color: 'inherit' }}>{inlineInheritTop(match.innerContent)}</span>);
                break;
            case 'code_difference':
                nodes.push(
                    <CollapsibleDiffBlock
                        key={`diff_node_${keyGen.next()}`}
                        blockKey={match.blockKey || `diff_${consumedBefore + match.index}`}
                        command={match.diffCommand ?? ''}
                        rawContent={match.innerContent ?? ''}
                        isUnclosed={match.isUnclosed}
                    />
                );
                break;
            case 'code':
                nodes.push(<code key={keyGen.next()} className="fmt-inline-code">{match.innerContent}</code>);
                break;
            case 'code_block':
                nodes.push(
                    <CodeBlock
                        key={keyGen.next()}
                        code={match.innerContent || ''}
                        language={match.language}
                        isUnclosed={match.isUnclosed}
                    />
                );
                break;
            case 'block_quote':
                nodes.push(
                    <blockquote key={keyGen.next()} className="fmt-blockquote">
                        {parseFormattedText(match.innerContent ?? '', isTopLevel, keyGen, quoteDepth + 1, true)}
                    </blockquote>
                );
                break;
            case 'header': {
                const level = match.headerLevel ?? 1;
                nodes.push(
                    <div
                        key={keyGen.next()}
                        className={`fmt-heading fmt-heading-${level}`}
                        role="heading"
                        aria-level={level}
                    >
                        {inline(match.innerContent)}
                    </div>
                );
                break;
            }
            case 'hide':
                nodes.push(
                    <CollapsibleHideBlock
                        key={`hide_node_${keyGen.next()}`}
                        blockKey={match.blockKey || `hide_${consumedBefore + match.index}`}
                        rawContent={match.innerContent ?? ''}
                    >
                        {blockContent(match.innerContent)}
                    </CollapsibleHideBlock>
                );
                break;
            case 'think_block':
                nodes.push(
                    <CollapsibleThinkBlock
                        key={`think_node_${keyGen.next()}`}
                        blockKey={match.blockKey || `think_${consumedBefore + match.index}`}
                        rawContent={match.innerContent ?? ''}
                        isUnclosed={match.isUnclosed}
                    >
                        {blockContent(match.innerContent)}
                    </CollapsibleThinkBlock>
                );
                break;
            case 'output_file':
                nodes.push(
                    <InlineOutputFile
                        key={`gen_file_${keyGen.next()}`}
                        fileRef={match.innerContent ?? ''}
                    />
                );
                break;
            case 'list_item': {
                const isBullet = /^[-*+•]$/.test(match.bullet ?? '');
                const displayBullet = isBullet ? '•' : match.bullet;
                nodes.push(
                    <span key={keyGen.next()} className="fmt-list-row" style={match.indent && match.indent > 0 ? { paddingLeft: `${match.indent * 16}px` } : undefined}>
                        <span className="fmt-list-bullet">{displayBullet}</span>
                        <span className="fmt-list-content">{inline(match.innerContent)}</span>
                    </span>
                );
                break;
            }
            case 'newline':
                nodes.push(<br key={keyGen.next()} />);
                break;
        }

        // Advance. Whether the next chunk starts on a fresh line depends on whether the
        // text we just consumed ended with a line break (newline, header, list item, block quote).
        const consumedLength = match.index + match.length;
        atLineStart = remaining.slice(0, consumedLength).endsWith('\n');
        remaining = remaining.slice(consumedLength);
        consumedBefore += consumedLength;
    }

    return nodes;
}

export function formatDisplayMessageText(text: string): React.ReactNode {
    if (!text) return null;
    const cleaned = preprocessDisplayText(text);
    if (!cleaned) return null;
    let keyId = 0;
    const keyGen = { next: () => keyId++ };
    const nodes = parseFormattedText(cleaned, true, keyGen);
    return <>{nodes}</>;
}