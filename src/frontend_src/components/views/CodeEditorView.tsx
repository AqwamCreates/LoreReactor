// src/frontend_src/components/views/CodeEditorView.tsx

import React, { useMemo, useState, useRef, useEffect, useCallback } from 'react';
import type { ViewModeProps } from './types';
import type { TextMessage } from '../../types';
import { useChatStore } from '../../hooks/useChatStore';
import { useUIStore } from '../../hooks/useUIStore';
import { useVisualNovelSpriteStates } from '../../hooks/useVisualNovelSpriteStates';
import {
    getLatestFileMessage,
    getActiveFiles,
    upsertFileInHistories,
    deleteFileInHistories,
    isTextFileEntry,
} from '../../utilities/fileHistoryLogic';
import { getCharacterTimelineInstances } from '../../utilities/messageLogic';
import { getCharacterTimelineKey } from '../../utilities/timelineLogic';
import { getSpriteDepthZIndex } from '../../styles/zIndexRegistry';
import { getCharacterImageUrl, saveRawInteractionData } from '../../storages/serverStorage';
import { MemoizedMessageText } from '../MemoizedMessageText';
import { resolveDelayedDisplayNameFromCache } from '../../utilities/immersionLogic';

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

    // UI-only tab & pane state in useUIStore
    const selectedFileId = useUIStore(s => s.selectedFileId);
    const setSelectedFileId = useUIStore(s => s.setSelectedFileId);
    const openTabIds = useUIStore(s => s.openTabIds);
    const openFileTab = useUIStore(s => s.openFileTab);
    const closeFileTab = useUIStore(s => s.closeFileTab);
    const panes = useUIStore(s => s.codeEditorPanes);
    const togglePane = useUIStore(s => s.toggleCodeEditorPane);

    const [fileSearchQuery, setFileSearchQuery] = useState('');
    const [newFilePath, setNewFilePath] = useState('');
    const [showNewFileInput, setShowNewFileInput] = useState(false);
    const editorRef = useRef<HTMLTextAreaElement | null>(null);

    const activeFiles = useMemo(() => getActiveFiles(interactionData), [interactionData]);

    useEffect(() => {
        if (!selectedFileId && activeFiles.length > 0) {
            openFileTab(activeFiles[0].fileIndex, true);
        } else if (
            selectedFileId &&
            activeFiles.length > 0 &&
            !activeFiles.some(f => f.fileIndex === selectedFileId)
        ) {
            openFileTab(activeFiles[0].fileIndex, true);
        }
    }, [selectedFileId, activeFiles, openFileTab]);

    const currentFile = useMemo(() => {
        if (!selectedFileId || !interactionData) return null;
        return getLatestFileMessage(interactionData, selectedFileId);
    }, [selectedFileId, interactionData]);

    const filteredFiles = useMemo(() => {
        const q = fileSearchQuery.toLowerCase().trim();
        if (!q) return activeFiles;
        return activeFiles.filter(
            f => f.path.toLowerCase().includes(q) || `#${f.fileIndex}` === q || f.fileIndex === q,
        );
    }, [activeFiles, fileSearchQuery]);

    const persistUpdatedData = useCallback(
        (updated: NonNullable<typeof interactionData>) => {
            setInteractionData(updated);
            saveRawInteractionData(updated).catch(console.warn);
        },
        [setInteractionData],
    );

    const handleCreateFile = useCallback(() => {
        if (!newFilePath.trim() || !interactionData) return;
        const { updatedData, fileIndex } = upsertFileInHistories(
            interactionData,
            newFilePath.trim(),
            '',
            undefined,
            Date.now(),
        );
        persistUpdatedData(updatedData);
        openFileTab(fileIndex, true);
        setNewFilePath('');
        setShowNewFileInput(false);
    }, [newFilePath, interactionData, persistUpdatedData, openFileTab]);

    const handleDeleteFile = useCallback(
        (fileIndex: string, e: React.MouseEvent) => {
            e.stopPropagation();
            if (!interactionData) return;
            const updated = deleteFileInHistories(interactionData, fileIndex, Date.now());
            persistUpdatedData(updated);
            closeFileTab(fileIndex);
        },
        [interactionData, persistUpdatedData, closeFileTab],
    );

    const handleEditorChange = useCallback(
        (e: React.ChangeEvent<HTMLTextAreaElement>) => {
            if (!selectedFileId || !currentFile || !interactionData) return;
            const { updatedData } = upsertFileInHistories(
                interactionData,
                currentFile.path,
                e.target.value,
                selectedFileId,
                Date.now(),
            );
            persistUpdatedData(updatedData);
        },
        [selectedFileId, currentFile, interactionData, persistUpdatedData],
    );

    const handleEditorKeyDown = useCallback(
        (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
            if (e.key === 'Tab') {
                e.preventDefault();
                const textarea = e.currentTarget;
                const start = textarea.selectionStart;
                const end = textarea.selectionEnd;
                const value = textarea.value;
                const nextValue = value.substring(0, start) + '    ' + value.substring(end);

                if (!selectedFileId || !currentFile || !interactionData) return;
                const { updatedData } = upsertFileInHistories(
                    interactionData,
                    currentFile.path,
                    nextValue,
                    selectedFileId,
                    Date.now(),
                );
                persistUpdatedData(updatedData);

                requestAnimationFrame(() => {
                    textarea.selectionStart = textarea.selectionEnd = start + 4;
                });
            }
        },
        [selectedFileId, currentFile, interactionData, persistUpdatedData],
    );

    const handleLineDoubleClick = useCallback(
        (lineIdx: number) => {
            if (!currentFile || !selectedFileId || !interactionData) return;
            const lines = currentFile.content.split('\n');
            const line = lines[lineIdx] ?? '';
            const isCommented = line.trim().startsWith('//');
            lines[lineIdx] = isCommented ? line.replace(/^\s*\/\/\s*(?:@AI:\s*)?/, '') : `// @AI: ${line}`;

            const { updatedData } = upsertFileInHistories(
                interactionData,
                currentFile.path,
                lines.join('\n'),
                selectedFileId,
                Date.now(),
            );
            persistUpdatedData(updatedData);
        },
        [currentFile, selectedFileId, interactionData, persistUpdatedData],
    );

    const localProtagonistId = localProtagonist?.id ?? interactionData?.protagonistIds?.[0] ?? null;
    const spriteInstances = useMemo(() => {
        if (!interactionData) return [];
        return getCharacterTimelineInstances(interactionData)
            .filter(inst => !inst.isProtagonistInstance || inst.character.id !== localProtagonistId)
            .map(inst => ({
                ...inst,
                spriteKey: getCharacterTimelineKey(inst.character.id, inst.timelineId),
            }));
    }, [interactionData, localProtagonistId]);

    const spriteCharacterIds = useMemo(() => spriteInstances.map(inst => inst.spriteKey), [spriteInstances]);
    const { spriteStates } = useVisualNovelSpriteStates({
        chatMessages: displayMessages.filter(
            (m): m is TextMessage => m.messageType === 'chat' || m.messageType === 'whisper',
        ),
        visibleCharacterIds: spriteCharacterIds,
        protagonistId: localProtagonistId ?? undefined,
        viewedMessageIndex: null,
    });

    return (
        <div className="fmt-code-editor-layout">
            {/* Collapsible Left File Explorer Tray */}
            {panes.leftTray && (
                <div className="fmt-sidebar-pane">
                    <div className="fmt-sidebar-header">
                        <span className="fmt-sidebar-title">Files</span>
                        <button
                            type="button"
                            className="fmt-btn-add"
                            onClick={() => setShowNewFileInput(prev => !prev)}
                            title="New File"
                        >
                            +
                        </button>
                    </div>

                    {showNewFileInput && (
                        <div className="fmt-new-file-bar">
                            <input
                                type="text"
                                className="fmt-input-text"
                                value={newFilePath}
                                onChange={e => setNewFilePath(e.target.value)}
                                onKeyDown={e => e.key === 'Enter' && handleCreateFile()}
                                placeholder="src/app.ts..."
                            />
                            <button type="button" className="fmt-btn-submit" onClick={handleCreateFile}>
                                Add
                            </button>
                        </div>
                    )}

                    <div className="fmt-search-box">
                        <input
                            type="text"
                            className="fmt-search-input"
                            value={fileSearchQuery}
                            onChange={e => setFileSearchQuery(e.target.value)}
                            placeholder="Filter files..."
                        />
                    </div>

                    <div className="fmt-file-list">
                        {filteredFiles.map(file => {
                            const shortLabel = file.path.split(/[\\/]/).pop() || file.path;
                            const isSelected = file.fileIndex === selectedFileId;
                            return (
                                <div
                                    key={file.fileIndex}
                                    className={`fmt-file-row ${isSelected ? 'is-selected' : ''}`}
                                    onClick={() => openFileTab(file.fileIndex, true)}
                                    title={`[File #${file.fileIndex}] ${file.path}`}
                                >
                                    <span className="fmt-file-index">#{file.fileIndex}</span>
                                    <span className="fmt-file-name">{shortLabel}</span>
                                    <button
                                        type="button"
                                        className="fmt-btn-delete"
                                        onClick={e => handleDeleteFile(file.fileIndex, e)}
                                        title="Delete File"
                                    >
                                        🗑️
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Collapsible Multi-Tabbed File Viewer & Code Editor */}
            {panes.fileViewer && (
                <div className="fmt-editor-pane">
                    <div className="fmt-tab-bar">
                        {openTabIds.map(tabIndex => {
                            const fileMsg = getLatestFileMessage(interactionData, tabIndex);
                            if (!fileMsg || fileMsg.path === '') return null;
                            const shortLabel = fileMsg.path.split(/[\\/]/).pop() || fileMsg.path;
                            const isSelected = tabIndex === selectedFileId;
                            return (
                                <div
                                    key={tabIndex}
                                    className={`fmt-tab-item ${isSelected ? 'is-selected' : ''}`}
                                    onClick={() => setSelectedFileId(tabIndex)}
                                    title={`[File #${tabIndex}] ${fileMsg.path}`}
                                >
                                    <span>#{tabIndex} {shortLabel}</span>
                                    <button
                                        type="button"
                                        className="fmt-tab-close"
                                        onClick={e => {
                                            e.stopPropagation();
                                            closeFileTab(tabIndex);
                                        }}
                                        title="Close Tab (keeps file active)"
                                    >
                                        ×
                                    </button>
                                </div>
                            );
                        })}
                    </div>

                    {currentFile && currentFile.path !== '' ? (
                        isTextFileEntry(currentFile.path, currentFile.content) ? (
                            <div className="fmt-editor-container">
                                <div className="fmt-editor-scroller">
                                    <div className="fmt-line-numbers">
                                        {currentFile.content.split('\n').map((_, idx) => (
                                            <div
                                                key={idx}
                                                className="fmt-line-number"
                                                onDoubleClick={() => handleLineDoubleClick(idx)}
                                                title="Double-click to toggle // @AI: comment"
                                            >
                                                {idx + 1}
                                            </div>
                                        ))}
                                    </div>
                                    <textarea
                                        ref={editorRef}
                                        className="fmt-editor-textarea"
                                        value={currentFile.content}
                                        onChange={handleEditorChange}
                                        onKeyDown={handleEditorKeyDown}
                                        spellCheck={false}
                                    />
                                </div>
                            </div>
                        ) : (
                            <div className="fmt-editor-binary-preview">
                                {currentFile.content.startsWith('data:image/') ? (
                                    <img src={currentFile.content} alt={currentFile.path} className="fmt-preview-img" />
                                ) : (
                                    <span>Binary attachment: {currentFile.path}</span>
                                )}
                            </div>
                        )
                    ) : (
                        <div className="fmt-editor-empty">
                            <span>Select or create a file in the explorer to start collaborating.</span>
                        </div>
                    )}
                </div>
            )}

            {/* Collapsible Compact Chat History */}
            {panes.chatHistory && (
                <div className="fmt-chat-pane">
                    <div className="fmt-pane-header">Chat Log</div>
                    <div className="fmt-chat-list" ref={chatHistoryRef}>
                        {displayMessages.slice(-50).map((msg, idx) => {
                            const isNarration = msg.messageType === 'narration';
                            const resolvedAuthor = isNarration
                                ? '✦ Narration'
                                : (msg.character && displayNameCache)
                                    ? resolveDelayedDisplayNameFromCache(displayNameCache, displayMessages.length, msg.character.id, msg.timelineId)
                                    : msg.character?.name || 'User';

                            return (
                                <div key={msg.id || idx} className={`fmt-chat-message ${isNarration ? 'is-narration' : ''}`}>
                                    <div className="fmt-chat-meta" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <span className="fmt-chat-author">{resolvedAuthor}</span>
                                        {!isNarration && msg.id && (
                                            <div style={{ display: 'flex', gap: 4 }}>
                                                {msg.character && (
                                                    <button
                                                        type="button"
                                                        className="fmt-tab-close"
                                                        onClick={() => onPlayVoice(msg.text, msg.character)}
                                                        title="Play Voice"
                                                    >
                                                        🔊
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    className="fmt-tab-close"
                                                    onClick={() => onResumeGeneration(msg.id)}
                                                    title="Continue"
                                                >
                                                    ▶
                                                </button>
                                                <button
                                                    type="button"
                                                    className="fmt-tab-close"
                                                    onClick={() =>
                                                        onRegenerateFromMessage(
                                                            msg.id,
                                                            interactionData?.protagonistIds || [],
                                                        )
                                                    }
                                                    title="Regenerate"
                                                >
                                                    ↻
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                    <div className="fmt-chat-text">
                                        <MemoizedMessageText text={(msg as TextMessage).text || ''} />
                                    </div>
                                </div>
                            );
                        })}
                        <div ref={messageEndRef} />
                    </div>
                </div>
            )}

            {/* Collapsible Character Sprite Stage */}
            {panes.spriteViewer && (
                <div className="fmt-sprite-pane">
                    <div className="fmt-pane-header">Characters</div>
                    <div className="fmt-sprite-stage">
                        {spriteInstances.map(inst => {
                            const { character, timelineId, spriteKey } = inst;
                            const state = spriteStates.get(spriteKey);
                            const portraitUrl =
                                portraitUrlCache.get(spriteKey) || getCharacterImageUrl(character.id, 'neutral');
                            if (!portraitUrl || !state) return null;

                            return (
                                <div
                                    key={spriteKey}
                                    className="fmt-sprite-wrapper"
                                    style={{
                                        left: `${state.screenX}%`,
                                        zIndex: getSpriteDepthZIndex(state.depth),
                                        transform: `translateX(-50%) scale(${state.scale})`,
                                    }}
                                    onClick={e => onAvatarClick(e, spriteKey, character, timelineId)}
                                >
                                    <img src={portraitUrl} alt={character.name} className="fmt-sprite-img" />
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Floating Pane Visibility Toggles */}
            <div className="fmt-pane-toggles">
                <button
                    type="button"
                    className={`fmt-toggle-btn ${panes.leftTray ? 'active' : ''}`}
                    onClick={() => togglePane('leftTray')}
                >
                    📁 Explorer
                </button>
                <button
                    type="button"
                    className={`fmt-toggle-btn ${panes.fileViewer ? 'active' : ''}`}
                    onClick={() => togglePane('fileViewer')}
                >
                    📄 Editor
                </button>
                <button
                    type="button"
                    className={`fmt-toggle-btn ${panes.chatHistory ? 'active' : ''}`}
                    onClick={() => togglePane('chatHistory')}
                >
                    💬 Chat
                </button>
                <button
                    type="button"
                    className={`fmt-toggle-btn ${panes.spriteViewer ? 'active' : ''}`}
                    onClick={() => togglePane('spriteViewer')}
                >
                    👥 Sprites
                </button>
            </div>
        </div>
    );
});