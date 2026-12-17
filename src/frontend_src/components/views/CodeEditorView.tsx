// src/frontend_src/components/views/CodeEditorView.tsx

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { ViewModeProps } from './types';
import type { Character, TextMessage } from '../../types';
import { useChatStore } from '../../hooks/useChatStore';
import { useGenerationStore } from '../../hooks/useGenerationStore';
import { useUIStore } from '../../hooks/useUIStore';
import {
    getLatestFileMessage,
    getActiveFiles,
    upsertFileInHistories,
    deleteFileInHistories,
    isTextFileEntry,
} from '../../utilities/fileHistoryLogic';
import { getCharacterTimelineInstances } from '../../utilities/messageLogic';
import { getCharacterTimelineKey } from '../../utilities/timelineLogic';
import { getCharacterImageUrl, saveRawInteractionData } from '../../storages/serverStorage';
import { resolveDelayedDisplayNameFromCache } from '../../utilities/immersionLogic';
import { MemoizedMessageText } from '../MemoizedMessageText';

const baseName = (path: string) => path.split(/[\\/]/).pop() || path;

const getFileExtensionLabel = (path: string | undefined): string => {
    if (!path) return 'PLAIN TEXT';
    const ext = path.split('.').pop()?.toLowerCase();
    const map: Record<string, string> = {
        ts: 'TYPESCRIPT',
        tsx: 'TYPESCRIPT JSX',
        js: 'JAVASCRIPT',
        jsx: 'JAVASCRIPT JSX',
        py: 'PYTHON',
        rs: 'RUST',
        json: 'JSON',
        css: 'CSS',
        html: 'HTML',
        md: 'MARKDOWN',
        lua: 'LUA',
        cpp: 'C++',
        c: 'C',
        cs: 'C#',
        go: 'GO',
        sh: 'SHELL',
        yml: 'YAML',
        yaml: 'YAML',
    };
    return (ext && map[ext]) || (ext ? ext.toUpperCase() : 'PLAIN TEXT');
};

export const CodeEditorView = React.memo(function CodeEditorView(props: ViewModeProps) {
    const {
        displayMessages,
        portraitUrlCache,
        displayNameCache,
        chatHistoryRef,
        messageEndRef,
        onAvatarClick,
        onPlayVoice,
        onResumeGeneration,
        onRegenerateFromMessage,
    } = props;

    const interactionData = useChatStore(s => s.interactionData);
    const setInteractionData = useChatStore(s => s.setInteractionData);
    const localProtagonist = useChatStore(s => s.localProtagonist);
    const isLoading = useGenerationStore(s => s.isLoading);
    const isNarrating = useGenerationStore(s => s.isNarrating);
    const streamingCharacter = useGenerationStore(s => s.streamingCharacter);

    const selectedFileId = useUIStore(s => s.selectedFileId);
    const setSelectedFileId = useUIStore(s => s.setSelectedFileId);
    const openTabIds = useUIStore(s => s.openTabIds);
    const openFileTab = useUIStore(s => s.openFileTab);
    const closeFileTab = useUIStore(s => s.closeFileTab);
    const panes = useUIStore(s => s.codeEditorPanes);
    const togglePane = useUIStore(s => s.toggleCodeEditorPane);

    const [query, setQuery] = useState('');
    const [newPath, setNewPath] = useState<string | null>(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
    const [isTyping, setIsTyping] = useState(false);
    const [typingTick, setTypingTick] = useState(0);
    const [cursorPos, setCursorPos] = useState<{ ln: number; col: number }>({ ln: 1, col: 1 });
    const [selectedCompanionKey, setSelectedCompanionKey] = useState<string | null>(null);

    const files = useMemo(() => getActiveFiles(interactionData), [interactionData]);
    const shownFiles = useMemo(() => {
        const q = query.toLowerCase().trim();
        return q ? files.filter(f => f.path.toLowerCase().includes(q) || `#${f.fileIndex}` === q) : files;
    }, [files, query]);

    useEffect(() => {
        if (files.length && !files.some(f => f.fileIndex === selectedFileId)) {
            openFileTab(files[0].fileIndex, true);
        }
    }, [files, selectedFileId, openFileTab]);

    useEffect(() => {
        if (!typingTick) return;
        setIsTyping(true);
        const id = setTimeout(() => setIsTyping(false), 3200);
        return () => clearTimeout(id);
    }, [typingTick]);

    const currentFile = useMemo(
        () => (selectedFileId && interactionData ? getLatestFileMessage(interactionData, selectedFileId) : null),
        [selectedFileId, interactionData],
    );

    // ── File operations ────────────────────────────────────────────────
    const persist = useCallback((updated: NonNullable<typeof interactionData>) => {
        setInteractionData(updated);
        setSaveState('saving');
        Promise.resolve(saveRawInteractionData(updated))
            .then(() => setSaveState('saved'))
            .catch(err => {
                console.warn(err);
                setSaveState('error');
            });
    }, [setInteractionData]);

    const writeCurrent = useCallback((content: string) => {
        if (!selectedFileId || !currentFile || !interactionData) return;
        persist(upsertFileInHistories(interactionData, currentFile.path, content, selectedFileId, Date.now()).updatedData);
        setTypingTick(t => t + 1);
    }, [selectedFileId, currentFile, interactionData, persist]);

    const createFile = () => {
        if (!newPath?.trim() || !interactionData) return;
        const { updatedData, fileIndex } = upsertFileInHistories(interactionData, newPath.trim(), '', undefined, Date.now());
        persist(updatedData);
        openFileTab(fileIndex, true);
        setNewPath(null);
    };

    const deleteFile = (fileIndex: string) => {
        if (!interactionData) return;
        persist(deleteFileInHistories(interactionData, fileIndex, Date.now()));
        closeFileTab(fileIndex);
        setConfirmDeleteId(null);
    };

    const updateCursorMetrics = (el: HTMLTextAreaElement) => {
        const pos = el.selectionStart ?? 0;
        const upToCursor = el.value.slice(0, pos);
        const linesUpTo = upToCursor.split('\n');
        setCursorPos({
            ln: linesUpTo.length,
            col: (linesUpTo[linesUpTo.length - 1]?.length ?? 0) + 1,
        });
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key !== 'Tab' || e.shiftKey) return;
        e.preventDefault();
        const el = e.currentTarget;
        const { selectionStart: start, selectionEnd: end, value } = el;
        writeCurrent(`${value.slice(0, start)}    ${value.slice(end)}`);
        requestAnimationFrame(() => {
            el.selectionStart = el.selectionEnd = start + 4;
            updateCursorMetrics(el);
        });
    };

    const toggleAiComment = (idx: number) => {
        if (!currentFile) return;
        const fileLines = currentFile.content.split('\n');
        const line = fileLines[idx] ?? '';
        fileLines[idx] = line.trim().startsWith('//')
            ? line.replace(/^\s*\/\/\s*(?:@AI:\s*)?/, '')
            : `// @AI: ${line}`;
        writeCurrent(fileLines.join('\n'));
    };

    // ── Companions ─────────────────────────────────────────────────────
    const protagonistId = localProtagonist?.id ?? interactionData?.protagonistIds?.[0] ?? null;

    const nameOf = useCallback(
        (character: Character, timelineId: number | undefined, index: number) =>
            displayNameCache
                ? resolveDelayedDisplayNameFromCache(displayNameCache, index, character.id, timelineId)
                : character.name,
        [displayNameCache],
    );

    const companions = useMemo(() => {
        if (!interactionData) return [];
        return getCharacterTimelineInstances(interactionData)
            .filter(i => !i.isProtagonistInstance || i.character.id !== protagonistId)
            .map(i => {
                const key = getCharacterTimelineKey(i.character.id, i.timelineId);
                const last = [...displayMessages].reverse().find(
                    m =>
                        m.messageType !== 'narration' &&
                        m.character &&
                        getCharacterTimelineKey(m.character.id, m.timelineId) === key,
                ) as TextMessage | undefined;
                const url =
                    (last ? portraitUrlCache.get(last.id) : null) ??
                    portraitUrlCache.get(key) ??
                    portraitUrlCache.get(`${i.character.id}`) ??
                    getCharacterImageUrl(i.character.id, 'neutral');
                return { ...i, key, url, name: nameOf(i.character, i.timelineId, displayMessages.length) };
            });
    }, [interactionData, protagonistId, displayMessages, portraitUrlCache, nameOf]);

    const lastCompanionMessage = [...displayMessages].reverse().find(
        m => m.messageType !== 'narration' && m.character && m.character.id !== protagonistId,
    ) as TextMessage | undefined;
    const speakerId = (isLoading && streamingCharacter?.id) || lastCompanionMessage?.character.id;

    // Automatically follow the speaking character or default to the first companion
    const activeCompanion = useMemo(() => {
        if (!companions.length) return null;
        if (isLoading && streamingCharacter) {
            const streamingMatch = companions.find(c => c.character.id === streamingCharacter.id);
            if (streamingMatch) return streamingMatch;
        }
        if (selectedCompanionKey) {
            const manualMatch = companions.find(c => c.key === selectedCompanionKey);
            if (manualMatch) return manualMatch;
        }
        return companions.find(c => c.character.id === speakerId) ?? companions[0];
    }, [companions, isLoading, streamingCharacter, selectedCompanionKey, speakerId]);

    const companionState = useMemo(() => {
        if (!activeCompanion) return { key: 'idle', label: 'Idle', dotClass: 'idle' };
        const isThisSpeaker = activeCompanion.character.id === speakerId;
        if (isLoading && streamingCharacter?.id === activeCompanion.character.id) {
            return { key: 'thinking', label: 'Thinking...', dotClass: 'thinking' };
        }
        if (isNarrating && isThisSpeaker) {
            return { key: 'speaking', label: 'Speaking', dotClass: 'speaking' };
        }
        if (isTyping) {
            return { key: 'attentive', label: 'Attentive', dotClass: 'attentive' };
        }
        return { key: 'listening', label: 'Listening', dotClass: 'listening' };
    }, [activeCompanion, speakerId, isLoading, streamingCharacter, isNarrating, isTyping]);

    const chatSlice = displayMessages.slice(-50);
    const lastText = (chatSlice[chatSlice.length - 1] as TextMessage | undefined)?.text;
    useEffect(() => {
        const el = chatHistoryRef.current;
        if (el && (el.scrollTop === 0 || el.scrollHeight - el.scrollTop - el.clientHeight < 160)) {
            el.scrollTop = el.scrollHeight;
        }
    }, [lastText, chatSlice.length, panes.chatHistory, chatHistoryRef]);

    const lines = currentFile?.content.split('\n') ?? [];
    const showSide = panes.chatHistory || panes.spriteViewer;

    return (
        <div className="ce-root">
            {/* Compact Workspace Toolbar */}
            <div className="ce-toolbar">
                <div className="ce-toolbar-left">
                    <span className="ce-toolbar-brand">💻 WORKSPACE</span>
                    {currentFile?.path && (
                        <span className="ce-toolbar-path" title={currentFile.path}>
                            {currentFile.path}
                        </span>
                    )}
                </div>

                <div className="ce-toggles">
                    {([
                        ['leftTray', '📁', 'Files'],
                        ['fileViewer', '📄', 'Editor'],
                        ['spriteViewer', '👤', 'Companion'],
                        ['chatHistory', '💬', 'Chat'],
                    ] as const).map(([id, icon, label]) => (
                        <button
                            key={id}
                            type="button"
                            className={`ce-pill ${panes[id] ? 'active' : ''}`}
                            aria-pressed={panes[id]}
                            title={`Toggle ${label} Pane`}
                            onClick={() => togglePane(id)}
                        >
                            <span>{icon}</span>
                            <span className="ce-pill-label">{label}</span>
                        </button>
                    ))}
                </div>
            </div>

            {/* 3-Column Body */}
            <div className="ce-body">
                {/* Left Column: Files Sidebar */}
                {panes.leftTray && (
                    <aside className="ce-card ce-files">
                        <div className="ce-head">
                            <span>FILES ({files.length})</span>
                            <button
                                type="button"
                                className="ce-icon-btn"
                                title="New file"
                                onClick={() => setNewPath(p => (p === null ? '' : null))}
                            >
                                ＋
                            </button>
                        </div>

                        {newPath !== null && (
                            <input
                                className="ce-input"
                                autoFocus
                                value={newPath}
                                placeholder="path/to/file.ext (Enter)"
                                onChange={e => setNewPath(e.target.value)}
                                onKeyDown={e => {
                                    if (e.key === 'Enter') createFile();
                                    if (e.key === 'Escape') setNewPath(null);
                                }}
                            />
                        )}

                        <input
                            className="ce-input"
                            value={query}
                            placeholder="Search files..."
                            onChange={e => setQuery(e.target.value)}
                        />

                        <div className="ce-list">
                            {shownFiles.map(f => (
                                <div
                                    key={f.fileIndex}
                                    className={`ce-file ${f.fileIndex === selectedFileId ? 'active' : ''}`}
                                    title={f.path}
                                >
                                    <button
                                        type="button"
                                        className="ce-file-name"
                                        onClick={() => openFileTab(f.fileIndex, true)}
                                    >
                                        <small>#{f.fileIndex}</small>
                                        <span>{baseName(f.path)}</span>
                                    </button>
                                    {confirmDeleteId === f.fileIndex ? (
                                        <div className="ce-file-actions">
                                            <button
                                                type="button"
                                                className="ce-icon-btn ce-danger"
                                                title="Confirm delete"
                                                onClick={() => deleteFile(f.fileIndex)}
                                            >
                                                ✓
                                            </button>
                                            <button
                                                type="button"
                                                className="ce-icon-btn"
                                                title="Cancel"
                                                onClick={() => setConfirmDeleteId(null)}
                                            >
                                                ✕
                                            </button>
                                        </div>
                                    ) : (
                                        <button
                                            type="button"
                                            className="ce-icon-btn ce-file-delete"
                                            title="Delete file"
                                            onClick={() => setConfirmDeleteId(f.fileIndex)}
                                        >
                                            🗑
                                        </button>
                                    )}
                                </div>
                            ))}
                            {!shownFiles.length && (
                                <p className="ce-empty">
                                    {query ? 'No matching files.' : 'No files yet. Click ＋ to create one.'}
                                </p>
                            )}
                        </div>
                    </aside>
                )}

                {/* Center Column: Code Editor */}
                {panes.fileViewer && (
                    <main className="ce-card ce-editor">
                        <div className="ce-tabs">
                            <div className="ce-tabs-scroll">
                                {openTabIds.map(id => {
                                    const file = getLatestFileMessage(interactionData, id);
                                    if (!file?.path) return null;
                                    const isActive = id === selectedFileId;
                                    return (
                                        <div
                                            key={id}
                                            className={`ce-tab ${isActive ? 'active' : ''}`}
                                            title={file.path}
                                        >
                                            <button
                                                type="button"
                                                className="ce-tab-label"
                                                onClick={() => setSelectedFileId(id)}
                                            >
                                                {baseName(file.path)}
                                            </button>
                                            <button
                                                type="button"
                                                className="ce-tab-close"
                                                title="Close tab"
                                                onClick={() => closeFileTab(id)}
                                            >
                                                ×
                                            </button>
                                        </div>
                                    );
                                })}
                            </div>
                            <span className={`ce-save ${saveState === 'error' ? 'ce-danger' : ''}`}>
                                {{
                                    idle: '',
                                    saving: 'Saving...',
                                    saved: '✓ Saved',
                                    error: 'Save failed',
                                }[saveState]}
                            </span>
                        </div>

                        {!currentFile?.path ? (
                            <div className="ce-empty-workspace">
                                <span className="ce-empty-icon">📄</span>
                                <p className="ce-empty">
                                    Select a file from the sidebar or click <strong>＋</strong> to create one.
                                </p>
                            </div>
                        ) : isTextFileEntry(currentFile.path, currentFile.content) ? (
                            <>
                                <div className="ce-scroll">
                                    <div className="ce-gutter">
                                        {lines.map((_, i) => (
                                            <div
                                                key={i}
                                                onDoubleClick={() => toggleAiComment(i)}
                                                title="Double-click line number to toggle // @AI:"
                                            >
                                                {i + 1}
                                            </div>
                                        ))}
                                    </div>
                                    <textarea
                                        className="ce-code"
                                        aria-label={currentFile.path}
                                        wrap="off"
                                        spellCheck={false}
                                        rows={Math.max(lines.length, 1)}
                                        value={currentFile.content}
                                        onChange={e => {
                                            writeCurrent(e.target.value);
                                            updateCursorMetrics(e.target);
                                        }}
                                        onKeyDown={handleKeyDown}
                                        onClick={e => updateCursorMetrics(e.currentTarget)}
                                        onKeyUp={e => updateCursorMetrics(e.currentTarget)}
                                    />
                                </div>
                                <div className="ce-statusbar">
                                    <span>{getFileExtensionLabel(currentFile.path)}</span>
                                    <span>
                                        Ln {cursorPos.ln}, Col {cursorPos.col}
                                    </span>
                                    <span>{lines.length} lines</span>
                                    <span>UTF-8</span>
                                </div>
                            </>
                        ) : currentFile.content.startsWith('data:image/') ? (
                            <div className="ce-preview-wrap">
                                <img className="ce-preview" src={currentFile.content} alt={currentFile.path} />
                            </div>
                        ) : (
                            <p className="ce-empty">Binary or unsupported file format ({currentFile.path}).</p>
                        )}
                    </main>
                )}

                {/* Right Column: Style 2 Elevated Portrait Card + Chat Log */}
                {showSide && (
                    <aside className="ce-side">
                        {panes.spriteViewer && (
                            <div className="ce-card ce-companion-card">
                                <div className="ce-head">
                                    <span>COMPANION</span>
                                    {companions.length > 1 && (
                                        <div className="ce-companion-switcher">
                                            {companions.map(c => (
                                                <button
                                                    key={c.key}
                                                    type="button"
                                                    className={`ce-companion-chip ${activeCompanion?.key === c.key ? 'active' : ''}`}
                                                    onClick={() => setSelectedCompanionKey(c.key)}
                                                    title={c.name}
                                                >
                                                    {c.name}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>

                                {activeCompanion ? (
                                    <div className="ce-portrait-stage">
                                        <button
                                            type="button"
                                            className={`ce-portrait-frame state-${companionState.key}`}
                                            title={`Click to interact with ${activeCompanion.name}`}
                                            onClick={e =>
                                                onAvatarClick(
                                                    e,
                                                    activeCompanion.key,
                                                    activeCompanion.character,
                                                    activeCompanion.timelineId,
                                                )
                                            }
                                        >
                                            <img
                                                src={activeCompanion.url}
                                                alt={activeCompanion.name}
                                                className="ce-portrait-img"
                                            />
                                        </button>

                                        <div className="ce-portrait-meta">
                                            <div className="ce-portrait-name">{activeCompanion.name}</div>
                                            <div className={`ce-status-badge state-${companionState.key}`}>
                                                <span className={`ce-status-dot ${companionState.dotClass}`} />
                                                <span>{companionState.label}</span>
                                            </div>
                                        </div>
                                    </div>
                                ) : (
                                    <p className="ce-empty">No companion in this session.</p>
                                )}
                            </div>
                        )}

                        {panes.chatHistory && (
                            <div className="ce-card ce-chat">
                                <div className="ce-head">
                                    <span>CHAT</span>
                                    <span className="ce-head-count">{displayMessages.length}</span>
                                </div>
                                <div className="ce-list ce-chat-list" ref={chatHistoryRef}>
                                    {chatSlice.map((msg, i) => {
                                        const index = displayMessages.length - chatSlice.length + i;
                                        const narration = msg.messageType === 'narration';
                                        const mine = !narration && msg.character?.id === protagonistId;
                                        return (
                                            <div
                                                key={msg.id}
                                                data-message-id={msg.id}
                                                className={`ce-msg ${mine ? 'mine' : ''} ${narration ? 'narration' : ''}`}
                                            >
                                                <div className="ce-meta">
                                                    <b className="ce-msg-author">
                                                        {narration
                                                            ? '✦ Narration'
                                                            : nameOf(msg.character, msg.timelineId, index)}
                                                    </b>
                                                    {!narration && (
                                                        <span className="ce-msg-actions">
                                                            <button
                                                                type="button"
                                                                className="ce-icon-btn"
                                                                title="Play voice"
                                                                onClick={() => onPlayVoice(msg.text, msg.character)}
                                                            >
                                                                🔊
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className="ce-icon-btn"
                                                                title="Continue generation"
                                                                disabled={isLoading}
                                                                onClick={() => onResumeGeneration(msg.id)}
                                                            >
                                                                ▶
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className="ce-icon-btn"
                                                                title="Regenerate"
                                                                disabled={isLoading}
                                                                onClick={() =>
                                                                    onRegenerateFromMessage(
                                                                        msg.id,
                                                                        interactionData?.protagonistIds || [],
                                                                    )
                                                                }
                                                            >
                                                                ↻
                                                            </button>
                                                        </span>
                                                    )}
                                                </div>
                                                <MemoizedMessageText text={msg.text || ''} />
                                            </div>
                                        );
                                    })}
                                    {!chatSlice.length && <p className="ce-empty">No messages yet.</p>}
                                    <div ref={messageEndRef} />
                                </div>
                            </div>
                        )}
                    </aside>
                )}
            </div>
        </div>
    );
});

export default CodeEditorView;