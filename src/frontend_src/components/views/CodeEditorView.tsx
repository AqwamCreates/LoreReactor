// src/frontend_src/components/views/CodeEditorView.tsx

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ViewModeProps } from './types';
import type { Character, FileMessage, NarrationMessage, TextMessage } from '../../types';
import { useChatStore } from '../../hooks/useChatStore';
import { useGenerationStore } from '../../hooks/useGenerationStore';
import { useUIStore } from '../../hooks/useUIStore';
import { useToast } from '../../contexts/ToastContext';
import { localURL } from '../../../configurations';
import {
    type ActiveFileEntry,
    getLatestFileMessage,
    getActiveFiles,
    getNextFileIndexKey,
    getFileFullPath,
    getFileBaseName,
    upsertFileInHistories,
    deleteFileInHistories,
    isTextFileEntry,
    sliceFileHistoriesUpToTimestamp,
} from '../../utilities/fileHistoryLogic';
import { inferMimeTypeFromPath, isTextOrCodeMimeOrPath } from '../../utilities/fileTypeHelper';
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

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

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

function readPendingFileAsDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(reader.error || new Error('Failed to read file as data URL'));
        reader.readAsDataURL(file);
    });
}

function createFileWithFullPath(
    bits: BlobPart[],
    fullPath: string,
    options?: FilePropertyBag,
): File {
    const fileName = fullPath.split(/[\\/]/).pop() || fullPath;
    const file = new File(bits, fileName, options);
    try {
        Object.defineProperty(file, 'customPath', {
            value: fullPath,
            writable: true,
            configurable: true,
        });
        Object.defineProperty(file, 'path', {
            value: fullPath,
            writable: true,
            configurable: true,
        });
    } catch {
        (file as File & { customPath?: string; path?: string }).customPath = fullPath;
        (file as File & { customPath?: string; path?: string }).path = fullPath;
    }
    return file;
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
    const commaIdx = dataUrl.indexOf(',');
    const header = commaIdx !== -1 ? dataUrl.slice(0, commaIdx) : '';
    const payload = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    if (header.includes(';base64')) {
        const binary = atob(payload);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }
        return bytes;
    }
    return new TextEncoder().encode(decodeURIComponent(payload));
}

export interface DiskCheckResult {
    existingPaths: string[];
    existingFiles: Record<string, string>;
}

/**
 * Checks which of the candidate paths already exist on disk and reads their current UTF-8 text content for diff preview.
 */
async function checkExistingFilesOnDisk(paths: string[]): Promise<DiskCheckResult> {
    if (paths.length === 0) return { existingPaths: [], existingFiles: {} };

    // 1. Try local Node/Express backend `/files/checkout` with `checkOnly: true`
    try {
        const response = await fetch(`${localURL}/files/checkout`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                checkOnly: true,
                files: paths.map(p => ({ path: p })),
            }),
        });
        if (response.ok) {
            const data = await response.json();
            if (Array.isArray(data?.existingPaths)) {
                return {
                    existingPaths: data.existingPaths,
                    existingFiles:
                        data.existingFiles && typeof data.existingFiles === 'object'
                            ? data.existingFiles
                            : {},
                };
            }
        }
    } catch {
        // Fall through to Tauri plugin:fs
    }

    // 2. Try Tauri v2 IPC `plugin:fs|exists` + `plugin:fs|read_text_file`
    const internals = typeof window !== 'undefined' ? (window as any).__TAURI_INTERNALS__ : null;
    if (internals && typeof internals.invoke === 'function') {
        const existingPaths: string[] = [];
        const existingFiles: Record<string, string> = {};
        let checkSucceededAtLeastOnce = false;
        for (const p of paths) {
            try {
                const exists = await internals.invoke('plugin:fs|exists', { path: p });
                checkSucceededAtLeastOnce = true;
                if (exists) {
                    existingPaths.push(p);
                    try {
                        const text = await internals.invoke('plugin:fs|read_text_file', { path: p });
                        if (typeof text === 'string') {
                            existingFiles[p] = text;
                        } else if (text instanceof Uint8Array || Array.isArray(text)) {
                            existingFiles[p] = new TextDecoder().decode(new Uint8Array(text));
                        }
                    } catch {
                        // Ignore binary/unreadable file content error
                    }
                }
            } catch {
                // Ignore individual check error
            }
        }
        if (checkSucceededAtLeastOnce) {
            return { existingPaths, existingFiles };
        }
    }

    // 3. Safe fallback: if a path looks like an absolute OS path (dropped from disk), mark it as existing
    return {
        existingPaths: paths.filter(p => /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\\\')),
        existingFiles: {},
    };
}

export interface DiffLineEntry {
    type: 'same' | 'add' | 'del';
    oldLineNum: number | null;
    newLineNum: number | null;
    text: string;
}

export interface ComputedDiff {
    lines: DiffLineEntry[];
    added: number;
    removed: number;
    identical: boolean;
}

/**
 * Computes a line-by-line unified diff between `oldText` (on disk) and `newText` (in workspace).
 */
function computeLineDiff(oldText: string, newText: string): ComputedDiff {
    const normOld = oldText.replace(/\r\n/g, '\n');
    const normNew = newText.replace(/\r\n/g, '\n');

    if (normOld === normNew) {
        const rawLines = normNew.split('\n');
        return {
            lines: rawLines.map((text, idx) => ({
                type: 'same',
                oldLineNum: idx + 1,
                newLineNum: idx + 1,
                text,
            })),
            added: 0,
            removed: 0,
            identical: true,
        };
    }

    const oldLines = normOld.split('\n');
    const newLines = normNew.split('\n');

    // Trim common prefix and suffix to keep LCS matrix fast even on large files
    let start = 0;
    while (
        start < oldLines.length &&
        start < newLines.length &&
        oldLines[start] === newLines[start]
    ) {
        start++;
    }

    let endOld = oldLines.length - 1;
    let endNew = newLines.length - 1;
    while (
        endOld >= start &&
        endNew >= start &&
        oldLines[endOld] === newLines[endNew]
    ) {
        endOld--;
        endNew--;
    }

    const prefixEntries: DiffLineEntry[] = [];
    for (let i = 0; i < start; i++) {
        prefixEntries.push({
            type: 'same',
            oldLineNum: i + 1,
            newLineNum: i + 1,
            text: oldLines[i],
        });
    }

    const midOld = oldLines.slice(start, endOld + 1);
    const midNew = newLines.slice(start, endNew + 1);
    const midEntries: DiffLineEntry[] = [];
    let added = 0;
    let removed = 0;

    const N = midOld.length;
    const M = midNew.length;

    if (N * M <= 400_000) {
        const dp = new Int32Array((N + 1) * (M + 1));
        const stride = M + 1;
        for (let i = N - 1; i >= 0; i--) {
            for (let j = M - 1; j >= 0; j--) {
                if (midOld[i] === midNew[j]) {
                    dp[i * stride + j] = 1 + dp[(i + 1) * stride + (j + 1)];
                } else {
                    const down = dp[(i + 1) * stride + j];
                    const right = dp[i * stride + (j + 1)];
                    dp[i * stride + j] = down >= right ? down : right;
                }
            }
        }

        let i = 0;
        let j = 0;
        while (i < N && j < M) {
            if (midOld[i] === midNew[j]) {
                midEntries.push({
                    type: 'same',
                    oldLineNum: start + i + 1,
                    newLineNum: start + j + 1,
                    text: midOld[i],
                });
                i++;
                j++;
            } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
                midEntries.push({
                    type: 'del',
                    oldLineNum: start + i + 1,
                    newLineNum: null,
                    text: midOld[i],
                });
                removed++;
                i++;
            } else {
                midEntries.push({
                    type: 'add',
                    oldLineNum: null,
                    newLineNum: start + j + 1,
                    text: midNew[j],
                });
                added++;
                j++;
            }
        }
        while (i < N) {
            midEntries.push({
                type: 'del',
                oldLineNum: start + i + 1,
                newLineNum: null,
                text: midOld[i],
            });
            removed++;
            i++;
        }
        while (j < M) {
            midEntries.push({
                type: 'add',
                oldLineNum: null,
                newLineNum: start + j + 1,
                text: midNew[j],
            });
            added++;
            j++;
        }
    } else {
        // Fallback for huge middle hunks
        for (let i = 0; i < N; i++) {
            midEntries.push({
                type: 'del',
                oldLineNum: start + i + 1,
                newLineNum: null,
                text: midOld[i],
            });
            removed++;
        }
        for (let j = 0; j < M; j++) {
            midEntries.push({
                type: 'add',
                oldLineNum: null,
                newLineNum: start + j + 1,
                text: midNew[j],
            });
            added++;
        }
    }

    const suffixEntries: DiffLineEntry[] = [];
    const suffixLen = oldLines.length - 1 - endOld;
    for (let k = 0; k < suffixLen; k++) {
        suffixEntries.push({
            type: 'same',
            oldLineNum: endOld + 1 + k + 1,
            newLineNum: endNew + 1 + k + 1,
            text: oldLines[endOld + 1 + k],
        });
    }

    return {
        lines: [...prefixEntries, ...midEntries, ...suffixEntries],
        added,
        removed,
        identical: added === 0 && removed === 0,
    };
}

async function writeFilesToDisk(
    filesToWrite: Array<{ path: string; content: string }>,
): Promise<{ succeeded: number; failed: number; errors: string[] }> {
    let succeeded = 0;
    let failed = 0;
    const errors: string[] = [];

    // 1. Try local Node/Express backend `/files/checkout` first
    try {
        const response = await fetch(`${localURL}/files/checkout`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                files: filesToWrite.map(f => ({
                    path: f.path,
                    content: f.content,
                })),
            }),
        });
        if (response.ok) {
            const data = await response.json();
            if (Array.isArray(data?.results)) {
                for (const r of data.results) {
                    if (r?.success) succeeded++;
                    else {
                        failed++;
                        if (r?.error) errors.push(`${r.path}: ${r.error}`);
                    }
                }
                return { succeeded, failed, errors };
            }
            return { succeeded: filesToWrite.length, failed: 0, errors: [] };
        }
    } catch {
        // Fall through to Tauri IPC plugin:fs if backend route is unavailable
    }

    // 2. Try Tauri v2 IPC `plugin:fs` (`write_file`)
    const internals = typeof window !== 'undefined' ? (window as any).__TAURI_INTERNALS__ : null;
    if (internals && typeof internals.invoke === 'function') {
        for (const item of filesToWrite) {
            try {
                const bytes = item.content.startsWith('data:')
                    ? dataUrlToUint8Array(item.content)
                    : new TextEncoder().encode(item.content);
                await internals.invoke('plugin:fs|write_file', {
                    path: item.path,
                    contents: Array.from(bytes),
                });
                succeeded++;
            } catch (err: any) {
                failed++;
                errors.push(`${item.path}: ${err?.message || 'Tauri fs write failed'}`);
            }
        }
        return { succeeded, failed, errors };
    }

    return {
        succeeded: 0,
        failed: filesToWrite.length,
        errors: ['Local file write endpoint (/files/checkout) or Tauri fs plugin is not reachable.'],
    };
}

const PANE_TOGGLES = [
    ['leftTray', '📁', 'Files Sidebar'],
    ['fileViewer', '📄', 'Code Editor'],
    ['spriteViewer', '🎭', 'Companion Stage'],
    ['chatHistory', '💬', 'Dialogue Box'],
] as const;

interface FileMenuTarget {
    x: number;
    y: number;
    fileIndex: string;
    path: string;
}

interface PendingOverwritePrompt {
    targetIndices: string[];
    existingPaths: string[];
    createCount: number;
    exitModeOnSuccess: boolean;
}

function computeClampedMenuPosition(
    target: FileMenuTarget | null,
    menuEl: HTMLDivElement | null,
    measuredDims: { width: number; height: number },
): { left: number; top: number } {
    if (!target) return { left: 0, top: 0 };
    const container =
        menuEl?.closest('.ce-root, .chat-container, #root') ||
        (typeof document !== 'undefined' ? document.querySelector('.ce-root, .chat-container, #root') : null);
    const bounds = container
        ? container.getBoundingClientRect()
        : {
              left: 0,
              top: 0,
              right: typeof window !== 'undefined' ? window.innerWidth : 1200,
              bottom: typeof window !== 'undefined' ? window.innerHeight : 800,
          };

    const menuWidth = measuredDims.width;
    const menuHeight = measuredDims.height;
    const offset = 10;
    const edge = 8;

    const spaceRight = bounds.right - (target.x + offset);
    const spaceLeft = target.x - offset - bounds.left;

    const fitsRight = spaceRight >= menuWidth + edge;
    const fitsLeft = spaceLeft >= menuWidth + edge;

    let placeLeft = false;
    if (!fitsRight && fitsLeft) placeLeft = true;
    else if (!fitsRight && !fitsLeft) placeLeft = spaceLeft > spaceRight;

    let left = placeLeft ? target.x - offset - menuWidth : target.x + offset;
    const minLeft = bounds.left + edge;
    const maxLeft = Math.max(minLeft, bounds.right - menuWidth - edge);
    left = Math.max(minLeft, Math.min(maxLeft, left));

    let top = target.y;
    const minTop = bounds.top + edge;
    const maxTop = Math.max(minTop, bounds.bottom - menuHeight - edge);
    if (top + menuHeight > bounds.bottom - edge) top = maxTop;
    top = Math.max(minTop, Math.min(maxTop, top));

    return { left, top };
}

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
        onResumeGeneration,
        onRegenerateFromMessage,
        onSaveEdit,
        onMassDeleteConfirm,
        onNavigateToBranchSource,
        parentInteractionDataName,
        canDelete,
        pendingFiles = [],
        setPendingFiles,
    } = props;

    const { addToast } = useToast();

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
    const closedTabIds = useUIStore(s => s.closedTabIds);
    const openFileTab = useUIStore(s => s.openFileTab);
    const closeFileTab = useUIStore(s => s.closeFileTab);
    const closeOtherFileTabs = useUIStore(s => s.closeOtherFileTabs);
    const closeFileTabsToRight = useUIStore(s => s.closeFileTabsToRight);
    const closeFileTabsToLeft = useUIStore(s => s.closeFileTabsToLeft);
    const closeAllFileTabs = useUIStore(s => s.closeAllFileTabs);
    const reopenClosedFileTab = useUIStore(s => s.reopenClosedFileTab);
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
    const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
    const [isTyping, setIsTyping] = useState(false);
    const [typingTick, setTypingTick] = useState(0);
    const [cursorPos, setCursorPos] = useState<{ ln: number; col: number }>({ ln: 1, col: 1 });
    const [selectedCompanionKey, setSelectedCompanionKey] = useState<string | null>(null);
    const [isReformatToggled, setIsReformatToggled] = useState(false);
    const [dmReformattedText, setDmReformattedText] = useState<string | null>(null);

    // ── Toggleable Write Files Mode, Per-File Disk Existence, Disk Content & Diff Preview State ──
    const [isWriteMode, setIsWriteMode] = useState(false);
    const [selectedWriteIds, setSelectedWriteIds] = useState<Set<string>>(() => new Set());
    const [existingDiskPathsSet, setExistingDiskPathsSet] = useState<Set<string>>(() => new Set());
    const [existingDiskContentsMap, setExistingDiskContentsMap] = useState<Record<string, string>>({});
    const [isDiffPreviewActive, setIsDiffPreviewActive] = useState(false);
    const [isWritingFiles, setIsWritingFiles] = useState(false);
    const [pendingOverwritePrompt, setPendingOverwritePrompt] = useState<PendingOverwritePrompt | null>(null);

    // ── Pending ChatInput Files Hydration Cache ────────────────────────
    const pendingContentMapRef = useRef<WeakMap<File, string>>(new WeakMap());
    const [pendingReadVersion, setPendingReadVersion] = useState(0);

    useEffect(() => {
        if (!pendingFiles.length) return;
        let cancelled = false;
        const unreadFiles = pendingFiles.filter(f => !pendingContentMapRef.current.has(f));
        if (unreadFiles.length === 0) return;

        Promise.all(
            unreadFiles.map(async file => {
                try {
                    const filePath = getFileFullPath(file);
                    const mime = file.type || inferMimeTypeFromPath(filePath);
                    const isText = isTextOrCodeMimeOrPath(mime, filePath);
                    const content = isText ? await file.text() : await readPendingFileAsDataUrl(file);
                    pendingContentMapRef.current.set(file, content);
                } catch {
                    pendingContentMapRef.current.set(file, '');
                }
            }),
        ).then(() => {
            if (!cancelled) {
                setPendingReadVersion(v => v + 1);
            }
        });

        return () => {
            cancelled = true;
        };
    }, [pendingFiles]);

    // ── 1) Tray / Sidebar File ActionMenu Popup State ──────────────────
    const [fileMenuTarget, setFileMenuTarget] = useState<FileMenuTarget | null>(null);
    const [filePathDraft, setFilePathDraft] = useState('');
    const fileMenuRef = useRef<HTMLDivElement | null>(null);
    const [measuredFileMenuDims, setMeasuredFileMenuDims] = useState<{ width: number; height: number }>({
        width: 240,
        height: 225,
    });

    // ── 2) Editor Tab ActionMenu Popup State ───────────────────────────
    const [tabMenuTarget, setTabMenuTarget] = useState<FileMenuTarget | null>(null);
    const tabMenuRef = useRef<HTMLDivElement | null>(null);
    const [measuredTabMenuDims, setMeasuredTabMenuDims] = useState<{ width: number; height: number }>({
        width: 230,
        height: 185,
    });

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
        return {
            ...interactionData,
            fileHistories: sliceFileHistoriesUpToTimestamp(
                interactionData.fileHistories,
                snapshotCutoffTimestamp,
                { inclusive: true },
            ),
        };
    }, [interactionData, snapshotCutoffTimestamp]);

    const committedFiles = useMemo(() => getActiveFiles(snapshotInteractionData), [snapshotInteractionData]);

    const nextBaseFileIndex = useMemo(
        () => Number.parseInt(getNextFileIndexKey(interactionData), 10) || 1,
        [interactionData],
    );

    const pendingFileEntries = useMemo<(ActiveFileEntry & { pendingIdx: number })[]>(() => {
        void pendingReadVersion;
        if (isViewingPastSnapshot || !pendingFiles.length) return [];
        return pendingFiles.map((file, idx) => {
            const fileIndex = String(nextBaseFileIndex + idx);
            const path = getFileFullPath(file);
            const content = pendingContentMapRef.current.get(file) ?? '';
            const ts = file.lastModified || 0;
            return {
                fileIndex,
                path,
                content,
                firstCreatedTimestamp: ts,
                lastUpdatedTimestamp: ts,
                pendingIdx: idx,
            };
        });
    }, [pendingFiles, nextBaseFileIndex, isViewingPastSnapshot, pendingReadVersion]);

    const pendingByFileIndex = useMemo(() => {
        const map = new Map<string, ActiveFileEntry & { pendingIdx: number }>();
        for (const entry of pendingFileEntries) {
            map.set(entry.fileIndex, entry);
        }
        return map;
    }, [pendingFileEntries]);

    const files = useMemo<ActiveFileEntry[]>(
        () => [...committedFiles, ...pendingFileEntries],
        [committedFiles, pendingFileEntries],
    );

    const validFileIdsSet = useMemo(() => new Set(files.map(f => f.fileIndex)), [files]);

    // Refresh disk existence status + disk file contents whenever Write Mode is active or file paths change
    useEffect(() => {
        if (!isWriteMode && !pendingOverwritePrompt) return;
        let cancelled = false;
        const allPaths = Array.from(new Set(files.map(f => f.path.trim()).filter(Boolean)));
        if (allPaths.length === 0) {
            setExistingDiskPathsSet(new Set());
            setExistingDiskContentsMap({});
            return;
        }
        checkExistingFilesOnDisk(allPaths).then(({ existingPaths, existingFiles }) => {
            if (!cancelled) {
                setExistingDiskPathsSet(new Set(existingPaths.map(p => p.trim())));
                setExistingDiskContentsMap(prev => ({ ...prev, ...existingFiles }));
            }
        });
        return () => {
            cancelled = true;
        };
    }, [isWriteMode, pendingOverwritePrompt, files]);

    useEffect(() => {
        setSelectedWriteIds(prev => {
            let changed = false;
            const next = new Set<string>();
            for (const id of prev) {
                if (validFileIdsSet.has(id)) {
                    next.add(id);
                } else {
                    changed = true;
                }
            }
            return changed ? next : prev;
        });
        if (files.length === 0 && isWriteMode) {
            setIsWriteMode(false);
            setIsDiffPreviewActive(false);
            setPendingOverwritePrompt(null);
        }
    }, [validFileIdsSet, files.length, isWriteMode]);

    const hasReopenableClosedTab = useMemo(
        () => closedTabIds.some(id => validFileIdsSet.has(id)),
        [closedTabIds, validFileIdsSet],
    );

    const resolveFileMessage = useCallback(
        (fileIndex: string | null | undefined): FileMessage | null => {
            if (!fileIndex) return null;
            const committed = snapshotInteractionData
                ? getLatestFileMessage(snapshotInteractionData, fileIndex)
                : undefined;
            if (committed && committed.path && committed.path.trim() !== '') {
                return committed;
            }
            const pending = pendingByFileIndex.get(String(fileIndex));
            if (pending) {
                return {
                    id: `pending-${pending.fileIndex}`,
                    path: pending.path,
                    content: pending.content,
                    firstCreatedTimestamp: pending.firstCreatedTimestamp,
                    lastUpdatedTimestamp: pending.lastUpdatedTimestamp,
                };
            }
            return null;
        },
        [snapshotInteractionData, pendingByFileIndex],
    );

    // Track which session files have already been auto-opened so closing tabs NEVER force-reopens them
    const lastSessionIdRef = useRef<string | undefined>(interactionData?.id);
    const autoOpenedIdsRef = useRef<Set<string>>(new Set());

    useEffect(() => {
        if (interactionData?.id !== lastSessionIdRef.current) {
            lastSessionIdRef.current = interactionData?.id;
            autoOpenedIdsRef.current.clear();
            setSelectedWriteIds(new Set());
            setIsWriteMode(false);
            setIsDiffPreviewActive(false);
            setPendingOverwritePrompt(null);
        }
    }, [interactionData?.id]);

    useEffect(() => {
        if (!files.length) return;
        const unseenFiles = files.filter(f => !autoOpenedIdsRef.current.has(f.fileIndex));
        if (unseenFiles.length === 0) return;

        for (const f of unseenFiles) {
            autoOpenedIdsRef.current.add(f.fileIndex);
        }

        unseenFiles.forEach((entry, idx) => {
            openFileTab(entry.fileIndex, idx === unseenFiles.length - 1);
        });
    }, [files, openFileTab]);

    // Remove tabs that point to files that no longer exist in the current snapshot
    useEffect(() => {
        for (const tabId of openTabIds) {
            if (!validFileIdsSet.has(tabId)) {
                closeFileTab(tabId);
            }
        }
    }, [validFileIdsSet, openTabIds, closeFileTab]);

    const shownFiles = useMemo(() => {
        const q = query.toLowerCase().trim();
        return q ? files.filter(f => f.path.toLowerCase().includes(q) || `#${f.fileIndex}` === q) : files;
    }, [files, query]);

    useEffect(() => {
        if (!typingTick) return;
        setIsTyping(true);
        const id = setTimeout(() => setIsTyping(false), 3200);
        return () => clearTimeout(id);
    }, [typingTick]);

    const currentFile = useMemo(
        () => resolveFileMessage(selectedFileId),
        [selectedFileId, resolveFileMessage],
    );

    const currentFileExistsOnDisk = useMemo(
        () => Boolean(currentFile?.path && existingDiskPathsSet.has(currentFile.path.trim())),
        [currentFile?.path, existingDiskPathsSet],
    );

    const currentFileDiskContent = useMemo(() => {
        if (!currentFile?.path) return undefined;
        const trimmed = currentFile.path.trim();
        return existingDiskContentsMap[trimmed] ?? existingDiskContentsMap[currentFile.path];
    }, [currentFile?.path, existingDiskContentsMap]);

    // Compute unified line-by-line diff when Diff Preview is active
    const currentFileDiff = useMemo<ComputedDiff | null>(() => {
        if (!isWriteMode || !isDiffPreviewActive || !currentFile || !isTextFileEntry(currentFile.path, currentFile.content)) {
            return null;
        }
        if (currentFileExistsOnDisk && typeof currentFileDiskContent === 'string') {
            return computeLineDiff(currentFileDiskContent, currentFile.content);
        }
        if (!currentFileExistsOnDisk) {
            const newLines = currentFile.content.replace(/\r\n/g, '\n').split('\n');
            return {
                lines: newLines.map((text, idx) => ({
                    type: 'add',
                    oldLineNum: null,
                    newLineNum: idx + 1,
                    text,
                })),
                added: newLines.length,
                removed: 0,
                identical: false,
            };
        }
        return null;
    }, [isWriteMode, isDiffPreviewActive, currentFile, currentFileExistsOnDisk, currentFileDiskContent]);

    // ── Write Files Mode, Per-File Status & Execution Handlers ─────────
    const handleEnterWriteMode = useCallback(() => {
        setIsWriteMode(true);
        setIsDiffPreviewActive(true);
        setPendingOverwritePrompt(null);
        setSelectedWriteIds(new Set(shownFiles.map(f => f.fileIndex)));
    }, [shownFiles]);

    const handleCancelWriteMode = useCallback(() => {
        setIsWriteMode(false);
        setIsDiffPreviewActive(false);
        setSelectedWriteIds(new Set());
        setPendingOverwritePrompt(null);
    }, []);

    const toggleWriteFileSelection = useCallback((fileIndex: string, e?: React.MouseEvent) => {
        e?.stopPropagation();
        setPendingOverwritePrompt(null);
        setSelectedWriteIds(prev => {
            const next = new Set(prev);
            if (next.has(fileIndex)) next.delete(fileIndex);
            else next.add(fileIndex);
            return next;
        });
    }, []);

    const allShownSelected = useMemo(
        () => shownFiles.length > 0 && shownFiles.every(f => selectedWriteIds.has(f.fileIndex)),
        [shownFiles, selectedWriteIds],
    );

    const toggleSelectAllShownFiles = useCallback(() => {
        setPendingOverwritePrompt(null);
        setSelectedWriteIds(prev => {
            const next = new Set(prev);
            if (allShownSelected) {
                for (const f of shownFiles) next.delete(f.fileIndex);
            } else {
                for (const f of shownFiles) next.add(f.fileIndex);
            }
            return next;
        });
    }, [allShownSelected, shownFiles]);

    // Count how many currently selected files will be overwritten (yellow) vs newly created (green)
    const writeSummaryCounts = useMemo(() => {
        let overwriteCount = 0;
        let createCount = 0;
        for (const id of selectedWriteIds) {
            const msg = resolveFileMessage(id);
            const p = msg?.path?.trim();
            if (!p) continue;
            if (existingDiskPathsSet.has(p)) {
                overwriteCount++;
            } else {
                createCount++;
            }
        }
        return { overwriteCount, createCount };
    }, [selectedWriteIds, resolveFileMessage, existingDiskPathsSet]);

    const performWriteToDisk = useCallback(
        async (targetIndices: string[], exitModeOnSuccess: boolean) => {
            const payload: Array<{ path: string; content: string }> = [];
            for (const idx of targetIndices) {
                const msg = resolveFileMessage(idx);
                if (msg && msg.path && msg.path.trim() !== '') {
                    payload.push({ path: msg.path.trim(), content: msg.content ?? '' });
                }
            }
            if (payload.length === 0) return;

            setIsWritingFiles(true);
            try {
                const { succeeded, failed, errors } = await writeFilesToDisk(payload);
                if (succeeded > 0 && failed === 0) {
                    addToast(
                        `Wrote ${succeeded} file${succeeded === 1 ? '' : 's'} to disk.`,
                        'success',
                    );
                    // Update disk existence and cached disk contents to match what was just written
                    setExistingDiskPathsSet(prev => {
                        const next = new Set(prev);
                        for (const item of payload) next.add(item.path);
                        return next;
                    });
                    setExistingDiskContentsMap(prev => {
                        const next = { ...prev };
                        for (const item of payload) next[item.path] = item.content;
                        return next;
                    });
                    setPendingOverwritePrompt(null);
                    if (exitModeOnSuccess) {
                        setIsWriteMode(false);
                        setIsDiffPreviewActive(false);
                        setSelectedWriteIds(new Set());
                    }
                } else if (succeeded > 0 && failed > 0) {
                    addToast(
                        `Wrote ${succeeded} file${succeeded === 1 ? '' : 's'} (${failed} failed: ${errors[0] || 'error'}).`,
                        'info',
                    );
                    setPendingOverwritePrompt(null);
                } else {
                    addToast(
                        errors[0] || 'Failed to write files to disk.',
                        'error',
                    );
                }
            } finally {
                setIsWritingFiles(false);
            }
        },
        [resolveFileMessage, addToast],
    );

    const requestWriteForFileIndices = useCallback(
        async (targetIndices: string[], exitModeOnSuccess = false) => {
            if (isWritingFiles || targetIndices.length === 0) return;

            const candidatePaths: string[] = [];
            for (const idx of targetIndices) {
                const msg = resolveFileMessage(idx);
                if (msg && msg.path && msg.path.trim() !== '') {
                    candidatePaths.push(msg.path.trim());
                }
            }
            if (candidatePaths.length === 0) return;

            setIsWritingFiles(true);
            let existingPaths: string[] = [];
            try {
                const res = await checkExistingFilesOnDisk(candidatePaths);
                existingPaths = res.existingPaths;
                setExistingDiskPathsSet(prev => {
                    const next = new Set(prev);
                    for (const p of res.existingPaths) next.add(p.trim());
                    return next;
                });
                setExistingDiskContentsMap(prev => ({ ...prev, ...res.existingFiles }));
            } finally {
                setIsWritingFiles(false);
            }

            if (existingPaths.length > 0) {
                // Ensure Write Files mode + Diff Preview are visible and focus the first existing file being overwritten
                setIsWriteMode(true);
                setIsDiffPreviewActive(true);
                setSelectedWriteIds(new Set(targetIndices));
                const existingSet = new Set(existingPaths.map(p => p.trim()));
                const firstExistingIdx =
                    targetIndices.find(idx => {
                        const m = resolveFileMessage(idx);
                        return m?.path && existingSet.has(m.path.trim());
                    }) ?? targetIndices[0];
                if (firstExistingIdx) {
                    openFileTab(firstExistingIdx, true);
                }
                setPendingOverwritePrompt({
                    targetIndices,
                    existingPaths,
                    createCount: Math.max(0, candidatePaths.length - existingPaths.length),
                    exitModeOnSuccess,
                });
                return;
            }

            await performWriteToDisk(targetIndices, exitModeOnSuccess);
        },
        [isWritingFiles, resolveFileMessage, openFileTab, performWriteToDisk],
    );

    const handleConfirmOverwrite = useCallback(() => {
        if (!pendingOverwritePrompt || isWritingFiles) return;
        const { exitModeOnSuccess } = pendingOverwritePrompt;
        const currentTargets = Array.from(selectedWriteIds);
        if (currentTargets.length === 0) {
            setPendingOverwritePrompt(null);
            return;
        }
        void performWriteToDisk(currentTargets, exitModeOnSuccess);
    }, [pendingOverwritePrompt, isWritingFiles, selectedWriteIds, performWriteToDisk]);

    const handleWriteSelectedFiles = useCallback(() => {
        const targets = Array.from(selectedWriteIds);
        void requestWriteForFileIndices(targets, true);
    }, [selectedWriteIds, requestWriteForFileIndices]);

    // ── File Operations (Create, Write, Rename Path, Delete, Download) ──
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
        const pendingEntry = pendingByFileIndex.get(selectedFileId);
        if (pendingEntry && setPendingFiles) {
            setPendingFiles(prev => {
                const target = prev[pendingEntry.pendingIdx];
                if (!target) return prev;
                const updatedFile = createFileWithFullPath([content], pendingEntry.path, {
                    type: target.type || inferMimeTypeFromPath(pendingEntry.path),
                    lastModified: Date.now(),
                });
                pendingContentMapRef.current.set(updatedFile, content);
                const next = [...prev];
                next[pendingEntry.pendingIdx] = updatedFile;
                return next;
            });
            setPendingReadVersion(v => v + 1);
            setTypingTick(t => t + 1);
            return;
        }
        if (isViewingPastSnapshot) {
            setFocusedMessageId(null);
        }
        persist(upsertFileInHistories(interactionData, currentFile.path, content, selectedFileId, Date.now()).updatedData);
        setTypingTick(t => t + 1);
    }, [selectedFileId, currentFile, interactionData, pendingByFileIndex, setPendingFiles, isViewingPastSnapshot, setFocusedMessageId, persist]);

    const createFile = () => {
        if (!newPath?.trim() || !interactionData) return;
        if (isViewingPastSnapshot) {
            setFocusedMessageId(null);
        }
        const { updatedData, fileIndex } = upsertFileInHistories(interactionData, newPath.trim(), '', undefined, Date.now());
        autoOpenedIdsRef.current.add(fileIndex);
        persist(updatedData);
        openFileTab(fileIndex, true);
        setNewPath(null);
    };

    const openFileMenu = useCallback((e: React.MouseEvent, fileIndex: string, path: string) => {
        e.preventDefault();
        e.stopPropagation();
        setTabMenuTarget(null);
        setFileMenuTarget(prev =>
            prev && prev.fileIndex === fileIndex
                ? null
                : { x: e.clientX, y: e.clientY, fileIndex, path },
        );
        setFilePathDraft(path);
    }, []);

    const closeFileMenu = useCallback(() => {
        setFileMenuTarget(null);
        setFilePathDraft('');
    }, []);

    const openTabMenu = useCallback((e: React.MouseEvent, fileIndex: string, path: string) => {
        e.preventDefault();
        e.stopPropagation();
        setFileMenuTarget(null);
        setFilePathDraft('');
        setTabMenuTarget(prev =>
            prev && prev.fileIndex === fileIndex
                ? null
                : { x: e.clientX, y: e.clientY, fileIndex, path },
        );
    }, []);

    const closeTabMenu = useCallback(() => {
        setTabMenuTarget(null);
    }, []);

    const closeAllMenus = useCallback(() => {
        setFileMenuTarget(null);
        setFilePathDraft('');
        setTabMenuTarget(null);
    }, []);

    const commitRenameFromMenu = useCallback(() => {
        if (!fileMenuTarget || !interactionData) return;
        const trimmed = filePathDraft.trim();
        if (!trimmed) return;
        const { fileIndex } = fileMenuTarget;

        const pendingEntry = pendingByFileIndex.get(fileIndex);
        if (pendingEntry && setPendingFiles) {
            if (pendingEntry.path !== trimmed) {
                setPendingFiles(prev => {
                    const target = prev[pendingEntry.pendingIdx];
                    if (!target) return prev;
                    const renamedFile = createFileWithFullPath([target], trimmed, {
                        type: target.type || inferMimeTypeFromPath(trimmed),
                        lastModified: Date.now(),
                    });
                    if (pendingContentMapRef.current.has(target)) {
                        pendingContentMapRef.current.set(
                            renamedFile,
                            pendingContentMapRef.current.get(target) ?? '',
                        );
                    }
                    const next = [...prev];
                    next[pendingEntry.pendingIdx] = renamedFile;
                    return next;
                });
                setPendingReadVersion(v => v + 1);
            }
            closeFileMenu();
            return;
        }

        const latest =
            getLatestFileMessage(snapshotInteractionData, fileIndex) ??
            getLatestFileMessage(interactionData, fileIndex);
        if (!latest) {
            closeFileMenu();
            return;
        }
        if (latest.path !== trimmed) {
            if (isViewingPastSnapshot) {
                setFocusedMessageId(null);
            }
            persist(upsertFileInHistories(interactionData, trimmed, latest.content, fileIndex, Date.now()).updatedData);
        }
        closeFileMenu();
    }, [fileMenuTarget, filePathDraft, interactionData, pendingByFileIndex, setPendingFiles, snapshotInteractionData, isViewingPastSnapshot, setFocusedMessageId, persist, closeFileMenu]);

    const deleteFile = useCallback((fileIndex: string) => {
        if (!interactionData) return;
        const pendingEntry = pendingByFileIndex.get(fileIndex);
        if (pendingEntry && setPendingFiles) {
            setPendingFiles(prev => prev.filter((_, idx) => idx !== pendingEntry.pendingIdx));
            closeFileTab(fileIndex);
            closeAllMenus();
            return;
        }
        if (isViewingPastSnapshot) {
            setFocusedMessageId(null);
        }
        persist(deleteFileInHistories(interactionData, fileIndex, Date.now()));
        closeFileTab(fileIndex);
        closeAllMenus();
    }, [interactionData, pendingByFileIndex, setPendingFiles, isViewingPastSnapshot, setFocusedMessageId, persist, closeFileTab, closeAllMenus]);

    const downloadFileFromMenu = useCallback((fileIndex: string) => {
        const fileMsg = resolveFileMessage(fileIndex);
        if (!fileMsg) return;
        const fileName = getFileBaseName(fileMsg.path);
        const a = document.createElement('a');
        if (fileMsg.content.startsWith('data:')) {
            a.href = fileMsg.content;
        } else {
            const blob = new Blob([fileMsg.content], { type: 'text/plain;charset=utf-8' });
            a.href = URL.createObjectURL(blob);
        }
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        if (!fileMsg.content.startsWith('data:')) {
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        }
        closeFileMenu();
    }, [resolveFileMessage, closeFileMenu]);

    // Measure & Clamp Floating File Menu & Tab Menu
    useIsomorphicLayoutEffect(() => {
        if (fileMenuRef.current) {
            const rect = fileMenuRef.current.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
                setMeasuredFileMenuDims(prev =>
                    prev.width !== rect.width || prev.height !== rect.height
                        ? { width: rect.width, height: rect.height }
                        : prev,
                );
            }
        }
    }, [fileMenuTarget, filePathDraft]);

    useIsomorphicLayoutEffect(() => {
        if (tabMenuRef.current) {
            const rect = tabMenuRef.current.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
                setMeasuredTabMenuDims(prev =>
                    prev.width !== rect.width || prev.height !== rect.height
                        ? { width: rect.width, height: rect.height }
                        : prev,
                );
            }
        }
    }, [tabMenuTarget, openTabIds.length, hasReopenableClosedTab]);

    useEffect(() => {
        if (!fileMenuTarget && !tabMenuTarget && !pendingOverwritePrompt) return;
        const handleKeyDownWindow = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                closeAllMenus();
                setPendingOverwritePrompt(null);
            }
        };
        window.addEventListener('keydown', handleKeyDownWindow);
        return () => window.removeEventListener('keydown', handleKeyDownWindow);
    }, [fileMenuTarget, tabMenuTarget, pendingOverwritePrompt, closeAllMenus]);

    const fileMenuPos = computeClampedMenuPosition(fileMenuTarget, fileMenuRef.current, measuredFileMenuDims);
    const tabMenuPos = computeClampedMenuPosition(tabMenuTarget, tabMenuRef.current, measuredTabMenuDims);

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
            // Geometric fallback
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
    const isFilesExpanded = !panes.fileViewer;

    // Tab position helpers for the currently targeted Editor Tab menu item
    const tabMenuTargetPos = tabMenuTarget ? openTabIds.indexOf(tabMenuTarget.fileIndex) : -1;
    const isTabMenuTargetOpen = tabMenuTargetPos !== -1;
    const hasTabsToLeft = isTabMenuTargetOpen && tabMenuTargetPos > 0;
    const hasTabsToRight = isTabMenuTargetOpen && tabMenuTargetPos < openTabIds.length - 1;
    const hasOtherOpenTabs = isTabMenuTargetOpen ? openTabIds.length > 1 : openTabIds.length > 0;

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
        <div className="ce-root" onClick={closeAllMenus}>
            {/* Fallback Top Bar if Editor Pane is Hidden */}
            {!panes.fileViewer && (
                <div className="ce-floating-toggles">
                    {renderTimelineSnapshotBar()}
                    {renderPaneToggles()}
                </div>
            )}

            {/* 3-Column Body */}
            <div className="ce-body">
                {/* Left Column: Headerless Files Sidebar (Top bar is ONLY Search + Add; Bottom footer bar handles Write Files!) */}
                {panes.leftTray && (
                    <aside className={`ce-card ce-files ${isFilesExpanded ? 'ce-files-expanded' : ''}`}>
                        <div className="ce-files-top">
                            <input
                                className="ce-input"
                                value={query}
                                placeholder={
                                    isFilesExpanded
                                        ? `Search ${files.length} workspace file${files.length === 1 ? '' : 's'} by path or #index...`
                                        : 'Search files...'
                                }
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
                            {shownFiles.map(f => {
                                const isMenuOpenForThis = fileMenuTarget?.fileIndex === f.fileIndex;
                                const isSelectedForWrite = selectedWriteIds.has(f.fileIndex);
                                const existsOnDisk = existingDiskPathsSet.has(f.path.trim());
                                const writeRowClass =
                                    isWriteMode && isSelectedForWrite
                                        ? existsOnDisk
                                            ? 'checkout-overwrite'
                                            : 'checkout-create'
                                        : '';
                                const displayLabel = isFilesExpanded ? f.path : getFileBaseName(f.path);
                                const isText = isTextFileEntry(f.path, f.content);
                                const lineCount = isText ? (f.content ? f.content.split('\n').length : 0) : null;
                                const extBadge = getFileExtensionLabel(f.path);

                                return (
                                    <div
                                        key={f.fileIndex}
                                        className={`ce-file ${f.fileIndex === selectedFileId ? 'active' : ''} ${
                                            isMenuOpenForThis ? 'menu-open' : ''
                                        } ${writeRowClass}`}
                                        title={
                                            isWriteMode
                                                ? `${f.path} — ${
                                                      existsOnDisk
                                                          ? 'Will OVERWRITE existing file on disk (Click to inspect Diff)'
                                                          : 'Will CREATE new file on disk (Click to inspect Preview)'
                                                  }`
                                                : `${f.path} (Right-click or click #${f.fileIndex} for File Menu)`
                                        }
                                        onContextMenu={e => openFileMenu(e, f.fileIndex, f.path)}
                                    >
                                        {isWriteMode && (
                                            <input
                                                type="checkbox"
                                                className={`ce-file-checkbox ${
                                                    existsOnDisk ? 'is-overwrite' : 'is-create'
                                                }`}
                                                checked={isSelectedForWrite}
                                                title={
                                                    existsOnDisk
                                                        ? `Overwrite existing file: ${f.path}`
                                                        : `Create new file: ${f.path}`
                                                }
                                                onChange={() => toggleWriteFileSelection(f.fileIndex)}
                                                onClick={e => e.stopPropagation()}
                                            />
                                        )}

                                        <button
                                            type="button"
                                            className="ce-file-name"
                                            onClick={() => openFileTab(f.fileIndex, true)}
                                            onContextMenu={e => openFileMenu(e, f.fileIndex, f.path)}
                                        >
                                            <span>{displayLabel}</span>
                                        </button>

                                        {isWriteMode && isFilesExpanded && (
                                            <span
                                                className={`ce-checkout-status-tag ${
                                                    existsOnDisk ? 'is-overwrite' : 'is-create'
                                                }`}
                                                title={
                                                    existsOnDisk
                                                        ? 'File already exists on disk — will be overwritten'
                                                        : 'File does not exist on disk yet — will be created'
                                                }
                                            >
                                                {existsOnDisk ? 'OVERWRITE' : 'NEW'}
                                            </span>
                                        )}

                                        {isFilesExpanded && (
                                            <div className="ce-file-expanded-meta">
                                                <span className="ce-file-meta-pill">{extBadge}</span>
                                                {lineCount !== null && (
                                                    <span className="ce-file-meta-lines">
                                                        {lineCount} {lineCount === 1 ? 'line' : 'lines'}
                                                    </span>
                                                )}
                                            </div>
                                        )}

                                        <button
                                            type="button"
                                            className="ce-file-index-badge"
                                            title="File options (Rename path / Write / Copy / Download)"
                                            onClick={e => openFileMenu(e, f.fileIndex, f.path)}
                                            onContextMenu={e => openFileMenu(e, f.fileIndex, f.path)}
                                        >
                                            #{f.fileIndex}
                                        </button>
                                        <button
                                            type="button"
                                            className="ce-tab-close"
                                            title="Delete file"
                                            onClick={e => {
                                                e.stopPropagation();
                                                deleteFile(f.fileIndex);
                                            }}
                                            onContextMenu={e => openFileMenu(e, f.fileIndex, f.path)}
                                        >
                                            ×
                                        </button>
                                    </div>
                                );
                            })}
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

                        {/* Dedicated Bottom Footer Bar for File Tray Write Files + Color-Coded Overwrite/Create Confirmation */}
                        {files.length > 0 && (
                            <div className="ce-files-footer">
                                {pendingOverwritePrompt ? (
                                    <div className="ce-footer-checkout-bar">
                                        <button
                                            type="button"
                                            className="ce-footer-confirm-btn ce-footer-overwrite-warn"
                                            disabled={isWritingFiles || selectedWriteIds.size === 0}
                                            onClick={handleConfirmOverwrite}
                                            title={`Confirm writing ${selectedWriteIds.size} selected file(s) (${writeSummaryCounts.overwriteCount} overwrite, ${writeSummaryCounts.createCount} new)`}
                                        >
                                            {isWritingFiles
                                                ? 'Writing...'
                                                : writeSummaryCounts.createCount > 0
                                                  ? `⚠️ Overwrite ${writeSummaryCounts.overwriteCount}, +${writeSummaryCounts.createCount} New`
                                                  : `⚠️ Overwrite (${writeSummaryCounts.overwriteCount})`}
                                        </button>
                                        <button
                                            type="button"
                                            className="ce-footer-cancel-btn"
                                            onClick={() => setPendingOverwritePrompt(null)}
                                            title="Back to selection"
                                        >
                                            ✕
                                        </button>
                                    </div>
                                ) : !isWriteMode ? (
                                    <button
                                        type="button"
                                        className="ce-footer-checkout-trigger"
                                        onClick={handleEnterWriteMode}
                                        title="Select files to write / overwrite to their full file paths on disk"
                                    >
                                        <span>📤 Write Files</span>
                                        <span className="ce-footer-count">{files.length}</span>
                                    </button>
                                ) : (
                                    <div className="ce-footer-checkout-bar">
                                        <button
                                            type="button"
                                            className={`ce-footer-select-btn ${allShownSelected ? 'active' : ''}`}
                                            onClick={toggleSelectAllShownFiles}
                                            title={allShownSelected ? 'Deselect all' : 'Select all'}
                                        >
                                            {allShownSelected ? '☑ All' : '☐ All'}
                                        </button>
                                        <button
                                            type="button"
                                            className={`ce-footer-confirm-btn ${
                                                writeSummaryCounts.overwriteCount > 0
                                                    ? 'ce-footer-overwrite-warn'
                                                    : 'ce-footer-create-new'
                                            }`}
                                            disabled={isWritingFiles || selectedWriteIds.size === 0}
                                            onClick={handleWriteSelectedFiles}
                                            title={`Selected: ${writeSummaryCounts.overwriteCount} to overwrite (Yellow), ${writeSummaryCounts.createCount} new to create (Green)`}
                                        >
                                            {isWritingFiles
                                                ? 'Checking...'
                                                : `📤 Write (${selectedWriteIds.size})`}
                                        </button>
                                        <button
                                            type="button"
                                            className="ce-footer-cancel-btn"
                                            onClick={handleCancelWriteMode}
                                            title="Cancel Write Files selection"
                                        >
                                            ✕
                                        </button>
                                    </div>
                                )}
                            </div>
                        )}
                    </aside>
                )}

                {/* Popup 1: Tray / Sidebar File ActionMenu Popup (Rename Path, Write to Path, Copy, Download) */}
                {fileMenuTarget && (
                    <div
                        ref={fileMenuRef}
                        className="action-menu-container ce-file-action-menu"
                        style={
                            {
                                left: `${fileMenuPos.left}px`,
                                top: `${fileMenuPos.top}px`,
                                transform: 'none',
                                '--menu-left': `${fileMenuPos.left}px`,
                                '--menu-top': `${fileMenuPos.top}px`,
                                '--menu-transform': 'none',
                                zIndex: 9999,
                            } as React.CSSProperties
                        }
                        onClick={e => e.stopPropagation()}
                    >
                        <div className="action-menu-header">
                            <span>
                                File #{fileMenuTarget.fileIndex} — {getFileBaseName(fileMenuTarget.path)}
                            </span>
                            <button
                                type="button"
                                className={`action-format-toggle ${
                                    filePathDraft.trim() && filePathDraft.trim() !== fileMenuTarget.path
                                        ? 'action-format-toggle-active'
                                        : ''
                                }`}
                                onClick={commitRenameFromMenu}
                                title="Save updated file path"
                            >
                                Save
                            </button>
                        </div>

                        <div style={{ position: 'relative', marginBottom: '4px' }}>
                            <input
                                className="action-menu-search"
                                type="text"
                                autoFocus
                                value={filePathDraft}
                                onChange={e => setFilePathDraft(e.target.value)}
                                onKeyDown={e => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault();
                                        commitRenameFromMenu();
                                    } else if (e.key === 'Escape') {
                                        e.preventDefault();
                                        closeFileMenu();
                                    }
                                }}
                                placeholder="path/to/file.ext (Enter to rename)"
                                style={{
                                    paddingRight: filePathDraft !== fileMenuTarget.path ? '28px' : undefined,
                                    width: '100%',
                                    boxSizing: 'border-box',
                                }}
                            />
                            {filePathDraft !== fileMenuTarget.path && (
                                <button
                                    type="button"
                                    onClick={e => {
                                        e.stopPropagation();
                                        setFilePathDraft(fileMenuTarget.path);
                                    }}
                                    style={{
                                        position: 'absolute',
                                        right: '6px',
                                        top: '50%',
                                        transform: 'translateY(-50%)',
                                        background: 'transparent',
                                        border: 'none',
                                        color: 'var(--text-h)',
                                        cursor: 'pointer',
                                        fontSize: '0.8rem',
                                        opacity: 0.6,
                                        padding: '4px',
                                    }}
                                    title="Reset path"
                                >
                                    ↺
                                </button>
                            )}
                        </div>

                        <div className="action-menu-list">
                            <div
                                className="action-menu-item"
                                role="button"
                                tabIndex={0}
                                onClick={() => {
                                    const targetIdx = fileMenuTarget.fileIndex;
                                    closeFileMenu();
                                    void requestWriteForFileIndices([targetIdx], false);
                                }}
                            >
                                <span className="action-menu-item-label">📤 Write to Path</span>
                            </div>

                            <div
                                className="action-menu-item"
                                role="button"
                                tabIndex={0}
                                onClick={() => {
                                    copyToClipboard(fileMenuTarget.path);
                                    closeFileMenu();
                                }}
                            >
                                <span className="action-menu-item-label">📋 Copy File Path</span>
                            </div>

                            <div
                                className="action-menu-item"
                                role="button"
                                tabIndex={0}
                                onClick={() => {
                                    copyToClipboard(getFileBaseName(fileMenuTarget.path));
                                    closeFileMenu();
                                }}
                            >
                                <span className="action-menu-item-label">📄 Copy File Name</span>
                            </div>

                            <div
                                className="action-menu-item"
                                role="button"
                                tabIndex={0}
                                onClick={() => {
                                    const msg = resolveFileMessage(fileMenuTarget.fileIndex);
                                    if (msg) copyToClipboard(msg.content);
                                    closeFileMenu();
                                }}
                            >
                                <span className="action-menu-item-label">📝 Copy File Content</span>
                            </div>

                            <div
                                className="action-menu-item"
                                role="button"
                                tabIndex={0}
                                onClick={() => downloadFileFromMenu(fileMenuTarget.fileIndex)}
                            >
                                <span className="action-menu-item-label">⬇️ Download File</span>
                            </div>
                        </div>
                    </div>
                )}

                {/* Popup 2: Editor Tab ActionMenu Popup (Bulk Tab Closing & Reopening Operations) */}
                {tabMenuTarget && (
                    <div
                        ref={tabMenuRef}
                        className="action-menu-container ce-file-action-menu"
                        style={
                            {
                                left: `${tabMenuPos.left}px`,
                                top: `${tabMenuPos.top}px`,
                                transform: 'none',
                                '--menu-left': `${tabMenuPos.left}px`,
                                '--menu-top': `${tabMenuPos.top}px`,
                                '--menu-transform': 'none',
                                zIndex: 9999,
                            } as React.CSSProperties
                        }
                        onClick={e => e.stopPropagation()}
                    >
                        <div className="action-menu-header">
                            <span>
                                Tab #{tabMenuTarget.fileIndex} — {getFileBaseName(tabMenuTarget.path)}
                            </span>
                        </div>

                        <div className="action-menu-list">
                            <div
                                className={`action-menu-item ${!hasOtherOpenTabs ? 'action-menu-item-disabled' : ''}`}
                                role="button"
                                tabIndex={0}
                                onClick={() => {
                                    if (!hasOtherOpenTabs) return;
                                    closeOtherFileTabs(tabMenuTarget.fileIndex);
                                    closeTabMenu();
                                }}
                            >
                                <span className="action-menu-item-label">↔ Close Other Tabs</span>
                            </div>

                            <div
                                className={`action-menu-item ${!hasTabsToRight ? 'action-menu-item-disabled' : ''}`}
                                role="button"
                                tabIndex={0}
                                onClick={() => {
                                    if (!hasTabsToRight) return;
                                    closeFileTabsToRight(tabMenuTarget.fileIndex);
                                    closeTabMenu();
                                }}
                            >
                                <span className="action-menu-item-label">⇥ Close Tabs to the Right</span>
                            </div>

                            <div
                                className={`action-menu-item ${!hasTabsToLeft ? 'action-menu-item-disabled' : ''}`}
                                role="button"
                                tabIndex={0}
                                onClick={() => {
                                    if (!hasTabsToLeft) return;
                                    closeFileTabsToLeft(tabMenuTarget.fileIndex);
                                    closeTabMenu();
                                }}
                            >
                                <span className="action-menu-item-label">⇤ Close Tabs to the Left</span>
                            </div>

                            <div
                                className={`action-menu-item ${openTabIds.length === 0 ? 'action-menu-item-disabled' : ''}`}
                                role="button"
                                tabIndex={0}
                                onClick={() => {
                                    if (openTabIds.length === 0) return;
                                    closeAllFileTabs();
                                    closeTabMenu();
                                }}
                            >
                                <span className="action-menu-item-label">🧹 Close All Tabs</span>
                            </div>

                            <div
                                className={`action-menu-item ${!hasReopenableClosedTab ? 'action-menu-item-disabled' : ''}`}
                                role="button"
                                tabIndex={0}
                                onClick={() => {
                                    if (!hasReopenableClosedTab) return;
                                    reopenClosedFileTab(validFileIdsSet);
                                    closeTabMenu();
                                }}
                            >
                                <span className="action-menu-item-label">↺ Open Previously Closed Tab</span>
                            </div>
                        </div>
                    </div>
                )}

                {/* Center Column: Code Editor + Diff Preview + Workspace Timeline Bar */}
                {panes.fileViewer && (
                    <main className="ce-card ce-editor">
                        <div className="ce-tabs">
                            <div className="ce-tabs-scroll">
                                {openTabIds.map(id => {
                                    const file = resolveFileMessage(id);
                                    if (!file?.path) return null;
                                    const isActive = id === selectedFileId;
                                    const isTabMenuOpenForThis = tabMenuTarget?.fileIndex === id;
                                    return (
                                        <div
                                            key={id}
                                            className={`ce-tab ${isActive ? 'active' : ''} ${
                                                isTabMenuOpenForThis ? 'menu-open' : ''
                                            }`}
                                            title={`${file.path} (Right-click anywhere on tab for Tab Menu)`}
                                            onContextMenu={e => openTabMenu(e, id, file.path)}
                                        >
                                            <button
                                                type="button"
                                                className="ce-tab-label"
                                                onClick={() => setSelectedFileId(id)}
                                                onContextMenu={e => openTabMenu(e, id, file.path)}
                                            >
                                                {getFileBaseName(file.path)}
                                            </button>
                                            <button
                                                type="button"
                                                className="ce-tab-close"
                                                title="Close tab (keeps file in workspace)"
                                                onClick={e => {
                                                    e.stopPropagation();
                                                    closeFileTab(id);
                                                }}
                                                onContextMenu={e => openTabMenu(e, id, file.path)}
                                            >
                                                ×
                                            </button>
                                        </div>
                                    );
                                })}
                            </div>
                            <div className="ce-tabs-right">
                                {isWriteMode && currentFile && isTextFileEntry(currentFile.path, currentFile.content) && (
                                    <button
                                        type="button"
                                        className={`ce-diff-mode-pill ${isDiffPreviewActive ? 'active' : ''}`}
                                        onClick={() => setIsDiffPreviewActive(v => !v)}
                                        title={
                                            isDiffPreviewActive
                                                ? 'Switch to editable Code View'
                                                : 'Inspect Diff Preview against file on disk'
                                        }
                                    >
                                        {isDiffPreviewActive ? '⇄ Diff Preview' : '✎ Edit Code'}
                                    </button>
                                )}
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

                        {/* Diff Preview Banner when Write Files Mode & Diff Preview are Active */}
                        {isWriteMode && isDiffPreviewActive && currentFile && isTextFileEntry(currentFile.path, currentFile.content) && (
                            <div
                                className={`ce-diff-banner ${
                                    currentFileExistsOnDisk ? 'is-overwrite' : 'is-create'
                                }`}
                            >
                                <div className="ce-diff-banner-left">
                                    <span className="ce-diff-badge">
                                        {currentFileExistsOnDisk ? '⚠️ OVERWRITE DIFF' : '✨ NEW FILE PREVIEW'}
                                    </span>
                                    <span className="ce-diff-path" title={currentFile.path}>
                                        {currentFile.path}
                                    </span>
                                </div>
                                <div className="ce-diff-banner-right">
                                    {currentFileDiff ? (
                                        currentFileExistsOnDisk && currentFileDiff.identical ? (
                                            <span className="ce-diff-stat-same">No changes (identical to disk)</span>
                                        ) : (
                                            <>
                                                <span className="ce-diff-stat-add">+{currentFileDiff.added}</span>
                                                <span className="ce-diff-stat-del">-{currentFileDiff.removed}</span>
                                            </>
                                        )
                                    ) : (
                                        <span className="ce-diff-stat-same">Disk comparison unavailable</span>
                                    )}
                                    <button
                                        type="button"
                                        className="ce-diff-toggle-inline"
                                        onClick={() => setIsDiffPreviewActive(false)}
                                    >
                                        Edit Code
                                    </button>
                                </div>
                            </div>
                        )}

                        {!currentFile?.path ? (
                            <div className="ce-empty-workspace">
                                <span className="ce-empty-icon">📄</span>
                                <p className="ce-empty">
                                    Select a file from the sidebar or click <strong>＋</strong> to create one.
                                </p>
                                {hasReopenableClosedTab && (
                                    <button
                                        type="button"
                                        className="ce-snapshot-return-btn"
                                        style={{ marginTop: '8px' }}
                                        onClick={() => reopenClosedFileTab(validFileIdsSet)}
                                    >
                                        ↺ Open Previously Closed Tab
                                    </button>
                                )}
                            </div>
                        ) : isTextFileEntry(currentFile.path, currentFile.content) ? (
                            isWriteMode && isDiffPreviewActive && currentFileDiff ? (
                                <>
                                    <div className="ce-scroll ce-diff-scroll">
                                        <div className="ce-diff-table">
                                            {currentFileDiff.lines.map((row, idx) => (
                                                <div key={idx} className={`ce-diff-row ce-diff-${row.type}`}>
                                                    <span className="ce-diff-ln">
                                                        {row.oldLineNum ?? ''}
                                                    </span>
                                                    <span className="ce-diff-ln">
                                                        {row.newLineNum ?? ''}
                                                    </span>
                                                    <span className="ce-diff-sign">
                                                        {row.type === 'add'
                                                            ? '+'
                                                            : row.type === 'del'
                                                              ? '-'
                                                              : ' '}
                                                    </span>
                                                    <span className="ce-diff-text">{row.text || ' '}</span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                    <div className="ce-statusbar">
                                        <button
                                            type="button"
                                            className="ce-statusbar-path"
                                            title={`${currentFile.path} (Click to open File Menu)`}
                                            onClick={e => {
                                                if (selectedFileId) {
                                                    openFileMenu(e, selectedFileId, currentFile.path);
                                                }
                                            }}
                                        >
                                            <span>{getFileBaseName(currentFile.path)}</span>
                                        </button>
                                        <div className="ce-statusbar-metrics">
                                            <span>DIFF PREVIEW</span>
                                            <span>+{currentFileDiff.added} / -{currentFileDiff.removed}</span>
                                            <span>{lines.length} lines</span>
                                            <span>UTF-8</span>
                                        </div>
                                    </div>
                                </>
                            ) : (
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
                                        <button
                                            type="button"
                                            className="ce-statusbar-path"
                                            title={`${currentFile.path} (Click to open File Menu)`}
                                            onClick={e => {
                                                if (selectedFileId) {
                                                    openFileMenu(e, selectedFileId, currentFile.path);
                                                }
                                            }}
                                        >
                                            <span>{getFileBaseName(currentFile.path)}</span>
                                        </button>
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
                            )
                        ) : currentFile.content.startsWith('data:image/') ? (
                            <div className="ce-preview-wrap">
                                <img className="ce-preview" src={currentFile.content} alt={getFileBaseName(currentFile.path)} />
                            </div>
                        ) : (
                            <p className="ce-empty">Binary or unsupported file format ({getFileBaseName(currentFile.path)}).</p>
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

                        {/* Frameless CompanionOverlay Avatar Stage + Spacer ONLY when Sprite is Visible */}
                        {panes.spriteViewer && (
                            <>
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
                                <div className="pip-content-spacer" />
                            </>
                        )}

                        {/* Floating CompanionOverlay Dialogue Box (Fills 100% of Card When Sprite is Hidden!) */}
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