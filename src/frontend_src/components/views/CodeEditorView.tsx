// src/frontend_src/components/views/CodeEditorView.tsx

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ViewModeProps } from './types';
import type { Character, NarrationMessage, TextMessage } from '../../types';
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
import { getCharacterTimelineInstances, getMessageById } from '../../utilities/messageLogic';
import { getCharacterTimelineKey } from '../../utilities/timelineLogic';
import { getCharacterImageUrl, saveRawInteractionData } from '../../storages/serverStorage';
import { resolveDelayedDisplayNameFromCache } from '../../utilities/immersionLogic';
import { useCompiledMessageText } from '../../hooks/useMessageDisplay';
import { getDecisionModelEngine } from '../../services/DecisionModelEngine';
import {
    detectFormatSegments,
    buildCategoryConversionsWithLearning,
    applyConversions,
    reformatTextPerSentenceAsync,
    learnFromManualEdits,
} from '../../utilities/textDisplayReformatter';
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

const PANE_TOGGLES = [
    ['leftTray', '📁', 'Files Sidebar'],
    ['fileViewer', '📄', 'Code Editor'],
    ['spriteViewer', '🎭', 'Companion Stage'],
    ['chatHistory', '💬', 'Dialogue Box'],
] as const;

export const CodeEditorView = React.memo(function CodeEditorView(props: ViewModeProps) {
    const {
        locationBackgroundUrl,
        displayMessages,
        portraitUrlCache,
        displayNameCache,
        messageEndRef,
        editTextAreaRef,
        focusedMessageId,
        setFocusedMessageId,
        onAvatarClick,
        onPlayVoice,
        onResumeGeneration,
        onRegenerateFromMessage,
        onSaveEdit,
        onMassDeleteConfirm,
        onNavigateToBranchSource,
        parentInteractionDataName,
        canDelete,
    } = props;

    const interactionData = useChatStore(s => s.interactionData);
    const setInteractionData = useChatStore(s => s.setInteractionData);
    const localProtagonist = useChatStore(s => s.localProtagonist);
    const copyToClipboard = useChatStore(s => s.copyToClipboard);
    const deleteMessage = useChatStore(s => s.deleteMessage);
    const branchChat = useChatStore(s => s.branchChat);
    const cloneChat = useChatStore(s => s.cloneChat);
    const selectedDecisionModel = useChatStore(s => (s as any).selectedDecisionModel ?? null);
    const runningDecisionModels = useChatStore(s => (s as any).runningDecisionModels ?? {});

    const isLoading = useGenerationStore(s => s.isLoading);
    const isNarrating = useGenerationStore(s => s.isNarrating);
    const streamingCharacter = useGenerationStore(s => s.streamingCharacter);
    const streamingText = useGenerationStore(s => s.streamingText);
    const stopGeneration = useGenerationStore(s => s.stopGeneration);

    const selectedFileId = useUIStore(s => s.selectedFileId);
    const setSelectedFileId = useUIStore(s => s.setSelectedFileId);
    const openTabIds = useUIStore(s => s.openTabIds);
    const openFileTab = useUIStore(s => s.openFileTab);
    const closeFileTab = useUIStore(s => s.closeFileTab);
    const panes = useUIStore(s => s.codeEditorPanes);
    const togglePane = useUIStore(s => s.toggleCodeEditorPane);

    const editingId = useUIStore(s => s.editingId);
    const editDraft = useUIStore(s => s.editDraft);
    const setEditDraft = useUIStore(s => s.setEditDraft);
    const setEditingState = useUIStore(s => s.setEditingState);
    const massDeleteId = useUIStore(s => s.massDeleteId);
    const setMassDeleteId = useUIStore(s => s.setMassDeleteId);

    const [query, setQuery] = useState('');
    const [newPath, setNewPath] = useState<string | null>(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
    const [isTyping, setIsTyping] = useState(false);
    const [typingTick, setTypingTick] = useState(0);
    const [cursorPos, setCursorPos] = useState<{ ln: number; col: number }>({ ln: 1, col: 1 });
    const [selectedCompanionKey, setSelectedCompanionKey] = useState<string | null>(null);
    const [isReformatToggled, setIsReformatToggled] = useState(false);
    const [dmReformattedText, setDmReformattedText] = useState<string | null>(null);

    const hitCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const dialogueTextRef = useRef<HTMLDivElement | null>(null);

    // ── Workspace Snapshot / Timeline Playhead Resolution ──────────────
    const viewIndex = useMemo(() => {
        if (!focusedMessageId) return null;
        const idx = displayMessages.findIndex(m => m.id === focusedMessageId);
        return idx !== -1 ? idx : null;
    }, [focusedMessageId, displayMessages]);

    const prevMsgCountRef = useRef(displayMessages.length);
    useEffect(() => {
        if (displayMessages.length > prevMsgCountRef.current && focusedMessageId) {
            setFocusedMessageId(null);
        }
        prevMsgCountRef.current = displayMessages.length;
    }, [displayMessages.length, focusedMessageId, setFocusedMessageId]);

    const currentIndex = viewIndex !== null ? viewIndex : Math.max(0, displayMessages.length - 1);
    const displayedMessage = displayMessages[currentIndex] ?? null;
    const isViewingPastSnapshot = viewIndex !== null && viewIndex < displayMessages.length - 1;
    const snapshotCutoffTimestamp = isViewingPastSnapshot ? displayedMessage?.firstCreatedTimestamp : undefined;

    const canGoBack = displayMessages.length > 1 && currentIndex > 0;
    const canGoForward = viewIndex !== null && viewIndex < displayMessages.length - 1;

    const handleGoBack = useCallback(() => {
        if (displayMessages.length < 2) return;
        const targetIdx = viewIndex === null ? displayMessages.length - 2 : Math.max(0, viewIndex - 1);
        const targetMsg = displayMessages[targetIdx];
        if (targetMsg) setFocusedMessageId(targetMsg.id);
    }, [displayMessages, viewIndex, setFocusedMessageId]);

    const handleGoForward = useCallback(() => {
        if (viewIndex === null) return;
        if (viewIndex < displayMessages.length - 2) {
            setFocusedMessageId(displayMessages[viewIndex + 1].id);
        } else {
            setFocusedMessageId(null);
        }
    }, [viewIndex, displayMessages, setFocusedMessageId]);

    const handleSkipToFirst = useCallback(() => {
        if (displayMessages.length > 0) {
            setFocusedMessageId(displayMessages[0].id);
        }
    }, [displayMessages, setFocusedMessageId]);

    const handleSkipToLatest = useCallback(() => {
        setFocusedMessageId(null);
    }, [setFocusedMessageId]);

    // ── Snapshot-Aware File Resolution (Syncs Files with Timeline Turn!) ──
    const snapshotInteractionData = useMemo(() => {
        if (!interactionData || snapshotCutoffTimestamp === undefined || !interactionData.fileHistories) {
            return interactionData;
        }
        const filteredHistories: typeof interactionData.fileHistories = {};
        for (const [fileIndex, history] of Object.entries(interactionData.fileHistories)) {
            if (!Array.isArray(history)) continue;
            const upToTurn = history.filter((entry: any) => {
                const ts = entry?.firstCreatedTimestamp ?? entry?.lastUpdatedTimestamp ?? 0;
                return ts <= snapshotCutoffTimestamp;
            });
            if (upToTurn.length > 0) {
                filteredHistories[fileIndex] = upToTurn;
            }
        }
        return {
            ...interactionData,
            fileHistories: filteredHistories,
        };
    }, [interactionData, snapshotCutoffTimestamp]);

    const files = useMemo(() => getActiveFiles(snapshotInteractionData), [snapshotInteractionData]);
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
        () => (selectedFileId && snapshotInteractionData ? getLatestFileMessage(snapshotInteractionData, selectedFileId) : null),
        [selectedFileId, snapshotInteractionData],
    );

    // ── File Operations ────────────────────────────────────────────────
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
        if (isViewingPastSnapshot) {
            setFocusedMessageId(null);
        }
        persist(upsertFileInHistories(interactionData, currentFile.path, content, selectedFileId, Date.now()).updatedData);
        setTypingTick(t => t + 1);
    }, [selectedFileId, currentFile, interactionData, isViewingPastSnapshot, setFocusedMessageId, persist]);

    const createFile = () => {
        if (!newPath?.trim() || !interactionData) return;
        if (isViewingPastSnapshot) {
            setFocusedMessageId(null);
        }
        const { updatedData, fileIndex } = upsertFileInHistories(interactionData, newPath.trim(), '', undefined, Date.now());
        persist(updatedData);
        openFileTab(fileIndex, true);
        setNewPath(null);
    };

    const deleteFile = (fileIndex: string) => {
        if (!interactionData) return;
        if (isViewingPastSnapshot) {
            setFocusedMessageId(null);
        }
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

    // ── Companions & Frameless Stage Resolution ────────────────────────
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
        const sliceUpToView = displayMessages.slice(0, currentIndex + 1);
        return getCharacterTimelineInstances(interactionData)
            .filter(i => !i.isProtagonistInstance || i.character.id !== protagonistId)
            .map(i => {
                const key = getCharacterTimelineKey(i.character.id, i.timelineId);
                const last = [...sliceUpToView].reverse().find(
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
                return { ...i, key, url, name: nameOf(i.character, i.timelineId, currentIndex) };
            });
    }, [interactionData, protagonistId, displayMessages, currentIndex, portraitUrlCache, nameOf]);

    const lastCompanionMessage = useMemo(() => {
        const sliceUpToView = displayMessages.slice(0, currentIndex + 1);
        return [...sliceUpToView].reverse().find(
            m => m.messageType !== 'narration' && m.character && m.character.id !== protagonistId,
        ) as TextMessage | undefined;
    }, [displayMessages, currentIndex, protagonistId]);

    const speakerId = (!isViewingPastSnapshot && isLoading && streamingCharacter?.id) || lastCompanionMessage?.character.id;

    const activeCompanion = useMemo(() => {
        if (!companions.length) return null;
        if (!isViewingPastSnapshot && isLoading && streamingCharacter) {
            const streamingMatch = companions.find(c => c.character.id === streamingCharacter.id);
            if (streamingMatch) return streamingMatch;
        }
        if (selectedCompanionKey) {
            const manualMatch = companions.find(c => c.key === selectedCompanionKey);
            if (manualMatch) return manualMatch;
        }
        if (displayedMessage && displayedMessage.messageType !== 'narration' && displayedMessage.character?.id !== protagonistId) {
            const msgMatch = companions.find(c => c.character.id === displayedMessage.character.id);
            if (msgMatch) return msgMatch;
        }
        return companions.find(c => c.character.id === speakerId) ?? companions[0];
    }, [companions, isViewingPastSnapshot, isLoading, streamingCharacter, selectedCompanionKey, displayedMessage, protagonistId, speakerId]);

    const companionState = useMemo(() => {
        if (!activeCompanion) return { key: 'idle', label: 'Idle', dotClass: 'idle' };
        const isThisSpeaker = activeCompanion.character.id === speakerId;
        if (!isViewingPastSnapshot && isLoading && streamingCharacter?.id === activeCompanion.character.id) {
            return { key: 'thinking', label: 'Responding', dotClass: 'active' };
        }
        if (isNarrating && isThisSpeaker) {
            return { key: 'speaking', label: 'Speaking', dotClass: 'active' };
        }
        if (isTyping) {
            return { key: 'attentive', label: 'Attentive', dotClass: 'active' };
        }
        return { key: 'listening', label: 'Live', dotClass: '' };
    }, [activeCompanion, speakerId, isViewingPastSnapshot, isLoading, streamingCharacter, isNarrating, isTyping]);

    // ── Pixel-Accurate Sprite Hit Detection (From CompanionOverlay) ────
    const isPointOnCharacter = useCallback((img: HTMLImageElement, clientX: number, clientY: number): boolean => {
        if (!img.naturalWidth || !img.naturalHeight) return true;
        const rect = img.getBoundingClientRect();
        const clickX = clientX - rect.left;
        const clickY = clientY - rect.top;
        const elemWidth = rect.width;
        const elemHeight = rect.height;
        const imgRatio = img.naturalWidth / img.naturalHeight;
        const elemRatio = elemWidth / elemHeight;

        let renderWidth: number;
        let renderHeight: number;
        let renderLeft: number;
        let renderTop: number;

        if (elemRatio > imgRatio) {
            renderHeight = elemHeight;
            renderWidth = elemHeight * imgRatio;
            renderLeft = (elemWidth - renderWidth) / 2;
            renderTop = 0;
        } else {
            renderWidth = elemWidth;
            renderHeight = elemWidth / imgRatio;
            renderLeft = 0;
            renderTop = elemHeight - renderHeight;
        }

        if (
            clickX < renderLeft ||
            clickX > renderLeft + renderWidth ||
            clickY < renderTop ||
            clickY > renderTop + renderHeight
        ) {
            return false;
        }

        try {
            if (!hitCanvasRef.current) {
                hitCanvasRef.current = document.createElement('canvas');
                hitCanvasRef.current.width = 1;
                hitCanvasRef.current.height = 1;
            }
            const ctx = hitCanvasRef.current.getContext('2d', { willReadFrequently: true });
            if (ctx) {
                const normalizedX = (clickX - renderLeft) / renderWidth;
                const normalizedY = (clickY - renderTop) / renderHeight;
                const naturalX = Math.floor(normalizedX * img.naturalWidth);
                const naturalY = Math.floor(normalizedY * img.naturalHeight);
                ctx.clearRect(0, 0, 1, 1);
                ctx.drawImage(img, naturalX, naturalY, 1, 1, 0, 0, 1, 1);
                const pixel = ctx.getImageData(0, 0, 1, 1).data;
                if (pixel[3] < 30) return false;
            }
        } catch {
            // Geometric fallback if CORS blocks canvas read
        }
        return true;
    }, []);

    const handleSpriteClick = useCallback(
        (e: React.MouseEvent<HTMLImageElement>) => {
            if (!activeCompanion) return;
            if (!isPointOnCharacter(e.currentTarget, e.clientX, e.clientY)) return;
            e.stopPropagation();
            onAvatarClick(e, activeCompanion.key, activeCompanion.character, activeCompanion.timelineId);
        },
        [activeCompanion, isPointOnCharacter, onAvatarClick],
    );

    const handleSpriteMouseMove = useCallback(
        (e: React.MouseEvent<HTMLImageElement>) => {
            e.currentTarget.style.cursor = isPointOnCharacter(e.currentTarget, e.clientX, e.clientY)
                ? 'pointer'
                : 'default';
        },
        [isPointOnCharacter],
    );

    // ── Dialogue Box Text, Reformatter & Inline Editing ────────────────
    const isNarration = displayedMessage?.messageType === 'narration';
    const compiledMsgText = useCompiledMessageText(isNarration ? null : (displayedMessage as TextMessage | undefined));
    const baseDisplayedText = isNarration && displayedMessage
        ? (displayedMessage as NarrationMessage).text
        : compiledMsgText;

    useEffect(() => {
        setIsReformatToggled(false);
        setDmReformattedText(null);
    }, [displayedMessage?.id]);

    const isDecisionModelReady = useMemo(() => {
        void selectedDecisionModel;
        void runningDecisionModels;
        return getDecisionModelEngine().isReady();
    }, [selectedDecisionModel, runningDecisionModels]);

    useEffect(() => {
        if (!isReformatToggled || isLoading || !baseDisplayedText || !isDecisionModelReady) {
            if (!isReformatToggled) setDmReformattedText(null);
            return;
        }
        const ctrl = new AbortController();
        reformatTextPerSentenceAsync(baseDisplayedText, { signal: ctrl.signal })
            .then(res => {
                if (!ctrl.signal.aborted) {
                    setDmReformattedText(res.reformattedText);
                }
            })
            .catch(() => {});
        return () => ctrl.abort();
    }, [isReformatToggled, isLoading, baseDisplayedText, isDecisionModelReady]);

    const { finalDialogueText, hasFormats } = useMemo(() => {
        if (!baseDisplayedText) return { finalDialogueText: '', hasFormats: false };
        if (dmReformattedText !== null) {
            return { finalDialogueText: dmReformattedText, hasFormats: true };
        }
        const segments = detectFormatSegments(baseDisplayedText);
        const hasSegments = segments.some(s => s.category !== 'normal');
        const conversions = buildCategoryConversionsWithLearning(baseDisplayedText, segments);
        const conversionMap: Record<string, string> = {};
        for (const c of conversions) conversionMap[c.detected] = c.target;
        const reformatted = applyConversions(baseDisplayedText, conversionMap as any);
        const changed = reformatted !== baseDisplayedText;
        return {
            finalDialogueText: isReformatToggled && changed ? reformatted : baseDisplayedText,
            hasFormats: isDecisionModelReady || (hasSegments && changed),
        };
    }, [baseDisplayedText, dmReformattedText, isDecisionModelReady, isReformatToggled]);

    const isEditingDisplayed = Boolean(editingId && displayedMessage?.id === editingId);
    const isStemDisplayed = Boolean(displayedMessage && interactionData && !getMessageById(interactionData, displayedMessage.id));
    const isMassDeletingDisplayed = Boolean(massDeleteId && displayedMessage?.id === massDeleteId);

    const displayedSpeakerName = useMemo(() => {
        if (!isViewingPastSnapshot && isLoading && streamingCharacter) {
            return nameOf(streamingCharacter, undefined, displayMessages.length);
        }
        if (!displayedMessage) return activeCompanion?.name || 'Companion';
        if (displayedMessage.messageType === 'narration') return '✦ Narration';
        return nameOf(displayedMessage.character, displayedMessage.timelineId, currentIndex);
    }, [isViewingPastSnapshot, isLoading, streamingCharacter, displayedMessage, activeCompanion, nameOf, displayMessages.length, currentIndex]);

    const isMessageFromUser = useMemo(() => {
        if (!isViewingPastSnapshot && isLoading) return false;
        if (!displayedMessage || displayedMessage.messageType === 'narration') return false;
        return Boolean(protagonistId && displayedMessage.character?.id === protagonistId);
    }, [isViewingPastSnapshot, isLoading, displayedMessage, protagonistId]);

    useEffect(() => {
        if (dialogueTextRef.current && !isEditingDisplayed && !isViewingPastSnapshot) {
            dialogueTextRef.current.scrollTop = dialogueTextRef.current.scrollHeight;
        }
    }, [finalDialogueText, streamingText, isLoading, isEditingDisplayed, isViewingPastSnapshot]);

    const handleStartEditMessage = useCallback(() => {
        if (!displayedMessage) return;
        setEditingState(displayedMessage.id, displayedMessage.text || '');
    }, [displayedMessage, setEditingState]);

    const handleCancelEditMessage = useCallback(() => {
        setEditingState(null, '');
    }, [setEditingState]);

    const handleSaveEditMessage = useCallback(() => {
        if (displayedMessage) {
            learnFromManualEdits(displayedMessage.text, editDraft);
        }
        onSaveEdit();
    }, [displayedMessage, editDraft, onSaveEdit]);

    const hasParentBranch = Boolean(interactionData?.parentInteractionDataId);
    const lines = currentFile?.content.split('\n') ?? [];
    const showSide = panes.chatHistory || panes.spriteViewer;

    const renderPaneToggles = () => (
        <div className="ce-toggles">
            {PANE_TOGGLES.map(([id, icon, label]) => (
                <button
                    key={id}
                    type="button"
                    className={`ce-pill-icon ${panes[id] ? 'active' : ''}`}
                    aria-pressed={panes[id]}
                    title={`Toggle ${label}`}
                    onClick={() => togglePane(id)}
                >
                    {icon}
                </button>
            ))}
        </div>
    );

    const renderTimelineSnapshotBar = () => (
        <div className="ce-timeline-group" title="Workspace Snapshot Timeline (Controls Files, Characters & Messages together)">
            {hasParentBranch && onNavigateToBranchSource && (
                <button
                    type="button"
                    className="ce-branch-origin-pill"
                    onClick={onNavigateToBranchSource}
                    title={`Branched from ${parentInteractionDataName || 'Source'} (Click to open parent session)`}
                >
                    🌿 {parentInteractionDataName || 'Source'}
                </button>
            )}

            <div className="ce-turn-stepper">
                <button
                    type="button"
                    className="ce-step-btn"
                    disabled={!canGoBack}
                    onClick={handleSkipToFirst}
                    title="First workspace turn (⏮)"
                >
                    ⏮
                </button>
                <button
                    type="button"
                    className="ce-step-btn"
                    disabled={!canGoBack}
                    onClick={handleGoBack}
                    title="Previous workspace turn (◀)"
                >
                    ◀
                </button>
                <span className={`ce-turn-counter ${isViewingPastSnapshot ? 'is-past' : ''}`}>
                    {displayMessages.length > 0 ? `${currentIndex + 1} / ${displayMessages.length}` : '0 / 0'}
                </span>
                <button
                    type="button"
                    className="ce-step-btn"
                    disabled={!canGoForward}
                    onClick={handleGoForward}
                    title="Next workspace turn (▶)"
                >
                    ▶
                </button>
                <button
                    type="button"
                    className="ce-step-btn"
                    disabled={!canGoForward}
                    onClick={handleSkipToLatest}
                    title="Latest workspace turn (⏭)"
                >
                    ⏭
                </button>
            </div>

            {displayedMessage && !isStemDisplayed && (
                <div className="ce-snapshot-actions">
                    <button
                        type="button"
                        className="ce-step-btn"
                        disabled={isLoading}
                        onClick={() => {
                            setFocusedMessageId(null);
                            branchChat(displayedMessage.id);
                        }}
                        title="Branch Workspace from this Turn (Files + Characters + Messages)"
                    >
                        🌿
                    </button>
                    <button
                        type="button"
                        className="ce-step-btn"
                        disabled={isLoading}
                        onClick={() => cloneChat(displayedMessage.id)}
                        title="Clone Workspace up to this Turn (Files + Characters + Messages)"
                    >
                        ⑂
                    </button>
                    {canDelete && (
                        <button
                            type="button"
                            className="ce-step-btn ce-step-danger"
                            onClick={() => deleteMessage(displayedMessage.id)}
                            title="Delete this Turn"
                        >
                            🗑
                        </button>
                    )}
                    {isMassDeletingDisplayed ? (
                        <>
                            <button
                                type="button"
                                className="ce-step-btn ce-step-confirm"
                                onClick={onMassDeleteConfirm}
                                title="Confirm Rollback / Mass Delete from this Turn"
                            >
                                ✓
                            </button>
                            <button
                                type="button"
                                className="ce-step-btn"
                                onClick={() => setMassDeleteId(null)}
                                title="Cancel Rollback"
                            >
                                ✕
                            </button>
                        </>
                    ) : (
                        canDelete && (
                            <button
                                type="button"
                                className="ce-step-btn ce-step-warn"
                                onClick={() => setMassDeleteId(displayedMessage.id)}
                                title="Rollback / Mass Delete Workspace from this Turn onward"
                            >
                                🗑️↓
                            </button>
                        )
                    )}
                </div>
            )}
        </div>
    );

    return (
        <div className="ce-root">
            {/* Fallback Top Bar if Editor Pane is Hidden */}
            {!panes.fileViewer && (
                <div className="ce-floating-toggles">
                    {renderTimelineSnapshotBar()}
                    {renderPaneToggles()}
                </div>
            )}

            {/* 3-Column Body */}
            <div className="ce-body">
                {/* Left Column: Headerless Files Sidebar */}
                {panes.leftTray && (
                    <aside className="ce-card ce-files">
                        <div className="ce-files-top">
                            <input
                                className="ce-input"
                                value={query}
                                placeholder="Search files..."
                                onChange={e => setQuery(e.target.value)}
                            />
                            <button
                                type="button"
                                className={`ce-add-btn ${newPath !== null ? 'active' : ''}`}
                                title="New file"
                                onClick={() => setNewPath(p => (p === null ? '' : null))}
                            >
                                ＋
                            </button>
                        </div>

                        {newPath !== null && (
                            <input
                                className="ce-input ce-new-input"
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
                                    {query
                                        ? 'No matching files.'
                                        : isViewingPastSnapshot
                                          ? 'No files existed at this turn.'
                                          : 'No files yet. Click ＋ to create one.'}
                                </p>
                            )}
                        </div>
                    </aside>
                )}

                {/* Center Column: Code Editor + Workspace Timeline Bar */}
                {panes.fileViewer && (
                    <main className="ce-card ce-editor">
                        <div className="ce-tabs">
                            <div className="ce-tabs-scroll">
                                {openTabIds.map(id => {
                                    const file = getLatestFileMessage(snapshotInteractionData, id);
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

                            <div className="ce-tabs-right">
                                {saveState !== 'idle' && (
                                    <span className={`ce-save ${saveState === 'error' ? 'ce-danger' : ''}`}>
                                        {{
                                            saving: 'Saving...',
                                            saved: '✓ Saved',
                                            error: 'Save failed',
                                        }[saveState]}
                                    </span>
                                )}
                                {renderTimelineSnapshotBar()}
                                {renderPaneToggles()}
                            </div>
                        </div>

                        {isViewingPastSnapshot && (
                            <div className="ce-snapshot-banner">
                                <span>
                                    🕒 Inspecting Historical Workspace Snapshot — <strong>Turn {currentIndex + 1} of {displayMessages.length}</strong> (Files, Characters & Messages synced)
                                </span>
                                <button type="button" className="ce-snapshot-return-btn" onClick={handleSkipToLatest}>
                                    Return to Latest ⏭
                                </button>
                            </div>
                        )}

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
                                    <span className="ce-statusbar-path" title={currentFile.path}>
                                        {currentFile.path}
                                    </span>
                                    <div className="ce-statusbar-metrics">
                                        <span>{getFileExtensionLabel(currentFile.path)}</span>
                                        <span>
                                            Ln {cursorPos.ln}, Col {cursorPos.col}
                                        </span>
                                        <span>{lines.length} lines</span>
                                        <span>UTF-8</span>
                                    </div>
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

                {/* Right Column: Merged CompanionOverlay Stage (Frameless Sprite + Floating Dialogue Box) */}
                {showSide && (
                    <aside className="ce-card ce-side ce-pip-stage-card">
                        {/* Top Floating Stage Pills (Multi-Companion Switcher Left + Live Status Pinned Right) */}
                        {panes.spriteViewer && activeCompanion && (
                            <div className="ce-stage-top-bar">
                                {companions.length > 1 ? (
                                    <div className="ce-companion-switcher">
                                        {companions.map(c => (
                                            <button
                                                key={c.key}
                                                type="button"
                                                className={`ce-companion-chip ${activeCompanion.key === c.key ? 'active' : ''}`}
                                                onClick={() => setSelectedCompanionKey(c.key)}
                                                title={c.name}
                                            >
                                                {c.name}
                                            </button>
                                        ))}
                                    </div>
                                ) : (
                                    <div />
                                )}

                                <div className="pip-status-indicator ce-stage-status-pill">
                                    <div className={`pip-status-dot ${companionState.dotClass}`} />
                                    <span>{companionState.label}</span>
                                </div>
                            </div>
                        )}

                        {/* Frameless CompanionOverlay Avatar Stage */}
                        {panes.spriteViewer && (
                            <div className="pip-avatar-stage ce-pip-avatar-stage">
                                {activeCompanion?.url && locationBackgroundUrl && (
                                    <>
                                        <div
                                            className="pip-location-bg"
                                            style={{ backgroundImage: `url(${locationBackgroundUrl})` }}
                                        />
                                        <div className="pip-location-vignette" />
                                    </>
                                )}

                                {activeCompanion?.url ? (
                                    <img
                                        src={activeCompanion.url}
                                        alt={activeCompanion.name}
                                        title={`Click to interact with ${activeCompanion.name}`}
                                        crossOrigin="anonymous"
                                        className={`pip-avatar-img ce-pip-avatar-img ${
                                            companionState.key === 'speaking' || companionState.key === 'thinking'
                                                ? 'speaking'
                                                : ''
                                        } ${companionState.key === 'attentive' ? 'attentive' : ''}`}
                                        onClick={handleSpriteClick}
                                        onMouseMove={handleSpriteMouseMove}
                                    />
                                ) : (
                                    <div className="pip-anonymous-fullscreen">
                                        <div className="pip-anonymous-dots">
                                            <span />
                                            <span />
                                            <span />
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="pip-content-spacer" />

                        {/* Floating CompanionOverlay Dialogue Box */}
                        {panes.chatHistory && (
                            <div className={`pip-dialogue-box ce-pip-dialogue-box ${!panes.spriteViewer ? 'ce-dialogue-full' : ''}`}>
                                <div className={`pip-dialogue-name ${isMessageFromUser ? 'user' : ''}`}>
                                    {displayedSpeakerName}
                                </div>

                                <div className="pip-dialogue-actions">
                                    {isEditingDisplayed ? (
                                        <>
                                            <button
                                                type="button"
                                                className="pip-dialogue-action-btn"
                                                onClick={handleCancelEditMessage}
                                                title="Cancel Edit"
                                            >
                                                ✕
                                            </button>
                                            <button
                                                type="button"
                                                className="pip-dialogue-action-btn pip-dialogue-action-btn-save"
                                                onClick={handleSaveEditMessage}
                                                title="Save Edit"
                                            >
                                                💾
                                            </button>
                                        </>
                                    ) : (
                                        <>
                                            {!isLoading && displayedMessage && (
                                                <button
                                                    type="button"
                                                    className={`pip-dialogue-action-btn ${
                                                        isReformatToggled ? 'pip-dialogue-action-btn-active' : ''
                                                    }`}
                                                    onClick={() => setIsReformatToggled(prev => !prev)}
                                                    title={
                                                        isReformatToggled
                                                            ? 'Revert to Raw Text'
                                                            : 'Apply Auto-Reformat'
                                                    }
                                                    disabled={!hasFormats}
                                                >
                                                    ✨
                                                </button>
                                            )}

                                            {displayedMessage && (
                                                <button
                                                    type="button"
                                                    className="pip-dialogue-action-btn"
                                                    onClick={() => copyToClipboard(finalDialogueText)}
                                                    title="Copy Message Text"
                                                >
                                                    📋
                                                </button>
                                            )}

                                            {displayedMessage && !isNarration && onPlayVoice && (
                                                <button
                                                    type="button"
                                                    className="pip-dialogue-action-btn"
                                                    onClick={() =>
                                                        onPlayVoice(
                                                            displayedMessage.text,
                                                            displayedMessage.character as Character,
                                                        )
                                                    }
                                                    title="Play Voice"
                                                >
                                                    🔊
                                                </button>
                                            )}

                                            {isLoading && !isViewingPastSnapshot ? (
                                                <button
                                                    type="button"
                                                    className="pip-dialogue-action-btn pip-dialogue-action-btn-stop"
                                                    onClick={stopGeneration}
                                                    title="Stop Generation"
                                                >
                                                    ⏹
                                                </button>
                                            ) : (
                                                displayedMessage &&
                                                !isNarration &&
                                                !isStemDisplayed && (
                                                    <button
                                                        type="button"
                                                        className="pip-dialogue-action-btn"
                                                        onClick={() => onResumeGeneration(displayedMessage.id)}
                                                        title="Continue Generation"
                                                    >
                                                        ▶
                                                    </button>
                                                )
                                            )}

                                            {!isLoading && displayedMessage && !isNarration && !isStemDisplayed && (
                                                <button
                                                    type="button"
                                                    className="pip-dialogue-action-btn"
                                                    onClick={() => {
                                                        setFocusedMessageId(null);
                                                        onRegenerateFromMessage(
                                                            displayedMessage.id,
                                                            interactionData?.protagonistIds || [],
                                                        );
                                                    }}
                                                    title="Regenerate Response"
                                                >
                                                    ↻
                                                </button>
                                            )}

                                            {!isLoading && displayedMessage && !isStemDisplayed && (
                                                <button
                                                    type="button"
                                                    className="pip-dialogue-action-btn"
                                                    onClick={handleStartEditMessage}
                                                    title="Edit Message"
                                                >
                                                    ✎
                                                </button>
                                            )}
                                        </>
                                    )}
                                </div>

                                <div
                                    className={`pip-dialogue-text ${
                                        isEditingDisplayed ? 'pip-dialogue-text-editing' : ''
                                    }`}
                                    ref={dialogueTextRef}
                                >
                                    {isLoading && !isViewingPastSnapshot && !streamingText && !finalDialogueText ? (
                                        <div className="pip-thinking-dots">
                                            <span />
                                            <span />
                                            <span />
                                        </div>
                                    ) : isEditingDisplayed ? (
                                        <textarea
                                            ref={editTextAreaRef}
                                            value={editDraft}
                                            onChange={e => setEditDraft(e.target.value)}
                                            onKeyDown={e => {
                                                if (e.key === 'Escape') {
                                                    e.preventDefault();
                                                    handleCancelEditMessage();
                                                }
                                            }}
                                            className="pip-edit-textarea"
                                        />
                                    ) : finalDialogueText ? (
                                        <MemoizedMessageText text={finalDialogueText} />
                                    ) : (
                                        <div className="pip-empty-state">No messages yet.</div>
                                    )}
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