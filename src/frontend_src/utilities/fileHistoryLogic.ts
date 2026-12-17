// src/frontend_src/utilities/fileHistoryLogic.ts

import type { FileMessage, InteractionData } from '../types';
import {
    segmentMarkerStartString,
    segmentMarkerEndString,
    differenceCommandStartString,
    differenceCommandEndString,
    differenceInputStartString,
    differenceInputEndString,
} from '../dictionaries/stringList';
import { inferMimeTypeFromPath, isTextOrCodeMimeOrPath } from './fileTypeHelper';

export interface ActiveFileEntry {
    fileIndex: string; // "1", "2", "3", ... (direct key in interactionData.fileHistories)
    path: string;
    content: string;
    firstCreatedTimestamp: number;
    lastUpdatedTimestamp: number;
}

export interface ParsedDifferenceOperation {
    rawMatch: string;
    fileIndex: string; // "1", "2", "3", ...
    newPath?: string;  // Optional path when creating/renaming via ⟮Index:path:*⟯
    command: string;
    input: string;
    kind: 'replace' | 'insert_after' | 'overwrite';
    startLine: number;
    endLine: number;
}

function escapeRegExp(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function getFileBaseName(filePath: string): string {
    const trimmed = filePath.trim().replace(/\\/g, '/');
    const parts = trimmed.split('/').filter(Boolean);
    return parts.length > 0 ? parts[parts.length - 1] : trimmed || 'untitled.txt';
}

export function isTextFileEntry(path: string, content: string): boolean {
    const fileName = getFileBaseName(path);
    const mimeType = inferMimeTypeFromPath(fileName);
    if (content.startsWith('data:') && !isTextOrCodeMimeOrPath(mimeType, fileName)) {
        return false;
    }
    return isTextOrCodeMimeOrPath(mimeType, fileName);
}

/**
 * Computes the next sequential 1-based integer key ("1", "2", "3", ...).
 */
export function getNextFileIndexKey(interactionData: InteractionData | null | undefined): string {
    const histories = interactionData?.fileHistories;
    if (!histories) return '1';
    let maxIdx = 0;
    for (const key of Object.keys(histories)) {
        const n = Number.parseInt(key, 10);
        if (!Number.isNaN(n) && n > maxIdx) maxIdx = n;
    }
    return String(maxIdx + 1);
}

/**
 * O(1) lookup of the latest FileMessage for a given fileIndex ("1", "2", ...).
 */
export function getLatestFileMessage(
    interactionData: InteractionData | null | undefined,
    fileIndex: string | number,
): FileMessage | undefined {
    const history = interactionData?.fileHistories?.[String(fileIndex)];
    if (!history || history.length === 0) return undefined;
    return history[history.length - 1];
}

/**
 * Returns all currently active (non-deleted, i.e., latest.path !== '') files in `interactionData.fileHistories`.
 * Zero sorting—iterates keys directly.
 */
export function getActiveFiles(
    interactionData: InteractionData | null | undefined,
): ActiveFileEntry[] {
    const histories = interactionData?.fileHistories;
    if (!histories) return [];

    const active: ActiveFileEntry[] = [];
    for (const [fileIndex, messages] of Object.entries(histories)) {
        if (!messages || messages.length === 0) continue;
        const latest = messages[messages.length - 1];
        if (!latest || !latest.path || latest.path.trim() === '') continue;

        active.push({
            fileIndex,
            path: latest.path,
            content: latest.content ?? '',
            firstCreatedTimestamp: latest.firstCreatedTimestamp,
            lastUpdatedTimestamp: latest.lastUpdatedTimestamp,
        });
    }

    return active;
}

/**
 * Checks whether `interactionData.fileHistories` has at least one active text/code file.
 */
export function hasActiveTextOrCodeFile(
    interactionData: InteractionData | null | undefined,
): boolean {
    const active = getActiveFiles(interactionData);
    return active.some(f => isTextFileEntry(f.path, f.content));
}

function readFileAsDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(reader.error || new Error('Failed to read file as data URL'));
        reader.readAsDataURL(file);
    });
}

function dataUrlToFile(dataUrl: string, fileName: string, fallbackMimeType: string): File {
    if (dataUrl.startsWith('data:')) {
        const commaIdx = dataUrl.indexOf(',');
        if (commaIdx !== -1) {
            const header = dataUrl.slice(5, commaIdx);
            const payload = dataUrl.slice(commaIdx + 1);
            const parts = header.split(';');
            const mimeType = parts[0] || fallbackMimeType || 'application/octet-stream';
            const isBase64 = parts.includes('base64');

            if (isBase64) {
                try {
                    const binStr = atob(payload);
                    const bytes = new Uint8Array(binStr.length);
                    for (let i = 0; i < binStr.length; i++) {
                        bytes[i] = binStr.charCodeAt(i);
                    }
                    return new File([bytes], fileName, { type: mimeType });
                } catch {
                    // Fall through
                }
            } else {
                try {
                    const decoded = decodeURIComponent(payload);
                    return new File([decoded], fileName, { type: mimeType });
                } catch {
                    // Fall through
                }
            }
        }
    }
    return new File([dataUrl], fileName, { type: fallbackMimeType || 'application/octet-stream' });
}

/**
 * Prefixes every line (1-indexed) of `content` with `⟦1⟧`, `⟦2⟧`, ...
 */
export function formatFileContentWithLineMarkers(content: string): string {
    const normalized = (content ?? '').replace(/\r\n/g, '\n');
    const lines = normalized.split('\n');
    return lines
        .map((line, idx) => `${segmentMarkerStartString}${idx + 1}${segmentMarkerEndString}${line}`)
        .join('\n');
}

/**
 * Strips leading `⟦N⟧` line markers from a string if a model echoed them inside `⦃input⦄`.
 */
export function stripLineMarkersFromInput(input: string): string {
    const startEsc = escapeRegExp(segmentMarkerStartString);
    const endEsc = escapeRegExp(segmentMarkerEndString);
    const lineMarkerRe = new RegExp(`^${startEsc}\\d+${endEsc}`, 'gm');
    return input.replace(lineMarkerRe, '');
}

/**
 * Parses an Indexed Style B command inside `⟮...⟯`:
 * - `⟮Index:N-M⟯⦃new code⦄` -> replace/delete lines N..M of file `Index`
 * - `⟮Index:+N⟯⦃new code⦄`  -> insert after line N of file `Index` (`+0` = top of file)
 * - `⟮Index:*⟯⦃new code⦄`   -> overwrite file `Index` (or create new file at `Index` if it doesn't exist)
 * - `⟮Index:path/to/file.ts:*⟯⦃new code⦄` -> create/overwrite file `Index` with explicit path
 * - Fallback: if `Index:` is omitted (`⟮3-4⟯`), defaults to `fileIndex: "1"`.
 */
export function parseDifferenceCommandSpec(
    rawCommand: string,
    rawInput: string,
    rawMatch = '',
): ParsedDifferenceOperation | null {
    const startEsc = escapeRegExp(segmentMarkerStartString);
    const endEsc = escapeRegExp(segmentMarkerEndString);
    const cleanedCmd = rawCommand
        .replace(new RegExp(`${startEsc}|${endEsc}`, 'g'), '')
        .trim();

    if (!cleanedCmd) return null;

    let fileIndex = '1';
    let newPath: string | undefined = undefined;
    let actionCmd = cleanedCmd;

    const firstColon = cleanedCmd.indexOf(':');
    if (firstColon !== -1) {
        const prefix = cleanedCmd.slice(0, firstColon).trim();
        const rest = cleanedCmd.slice(firstColon + 1).trim();
        if (/^\d+$/.test(prefix) && Number.parseInt(prefix, 10) >= 1) {
            fileIndex = String(Number.parseInt(prefix, 10));
            const lastColon = rest.lastIndexOf(':');
            if (lastColon !== -1) {
                const candidatePath = rest.slice(0, lastColon).trim();
                const candidateAction = rest.slice(lastColon + 1).trim();
                if (candidatePath && candidateAction) {
                    newPath = candidatePath;
                    actionCmd = candidateAction;
                } else {
                    actionCmd = rest;
                }
            } else {
                actionCmd = rest;
            }
        }
    }

    let normalizedInput = rawInput.replace(/\r\n/g, '\n');
    if (normalizedInput.startsWith('\n')) {
        normalizedInput = normalizedInput.slice(1);
    }
    if (normalizedInput.endsWith('\n')) {
        normalizedInput = normalizedInput.slice(0, -1);
    }
    normalizedInput = stripLineMarkersFromInput(normalizedInput);

    if (actionCmd === '*') {
        return {
            rawMatch,
            fileIndex,
            ...(newPath ? { newPath } : {}),
            command: actionCmd,
            input: normalizedInput,
            kind: 'overwrite',
            startLine: 1,
            endLine: Number.MAX_SAFE_INTEGER,
        };
    }

    const insertMatch = actionCmd.match(/^\+\s*(\d+)$/);
    if (insertMatch) {
        const lineNum = Number.parseInt(insertMatch[1], 10);
        if (Number.isNaN(lineNum) || lineNum < 0) return null;
        return {
            rawMatch,
            fileIndex,
            ...(newPath ? { newPath } : {}),
            command: actionCmd,
            input: normalizedInput,
            kind: 'insert_after',
            startLine: lineNum,
            endLine: lineNum,
        };
    }

    const rangeMatch = actionCmd.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (rangeMatch) {
        const start = Number.parseInt(rangeMatch[1], 10);
        const end = rangeMatch[2] !== undefined ? Number.parseInt(rangeMatch[2], 10) : start;
        if (Number.isNaN(start) || Number.isNaN(end) || start < 1 || end < 1) return null;
        return {
            rawMatch,
            fileIndex,
            ...(newPath ? { newPath } : {}),
            command: actionCmd,
            input: normalizedInput,
            kind: 'replace',
            startLine: Math.min(start, end),
            endLine: Math.max(start, end),
        };
    }

    return null;
}

/**
 * Extracts all `⟮command⟯⦃input⦄` operations from a response string.
 */
export function extractDifferenceOperations(text: string): ParsedDifferenceOperation[] {
    if (!text) return [];

    const cmdStart = escapeRegExp(differenceCommandStartString);
    const cmdEnd = escapeRegExp(differenceCommandEndString);
    const inpStart = escapeRegExp(differenceInputStartString);
    const inpEnd = escapeRegExp(differenceInputEndString);

    const diffPairRegex = new RegExp(
        `${cmdStart}([\\s\\S]*?)${cmdEnd}\\s*${inpStart}([\\s\\S]*?)${inpEnd}`,
        'g',
    );

    const operations: ParsedDifferenceOperation[] = [];
    for (const match of text.matchAll(diffPairRegex)) {
        const op = parseDifferenceCommandSpec(match[1], match[2], match[0]);
        if (op) {
            operations.push(op);
        }
    }
    return operations;
}

/**
 * Applies a list of operations targeting a single file in bottom-to-top line order.
 */
export function applyDiffOperationsToFile(
    currentContent: string,
    fileOps: ParsedDifferenceOperation[],
): string {
    if (fileOps.length === 0) return currentContent;

    const overwriteOps = fileOps.filter(op => op.kind === 'overwrite');
    if (overwriteOps.length > 0) {
        return overwriteOps[overwriteOps.length - 1].input;
    }

    let lines = (currentContent ?? '').replace(/\r\n/g, '\n').split('\n');
    if (lines.length === 1 && lines[0] === '' && currentContent === '') {
        lines = [];
    }

    const sortedOps = [...fileOps].sort((a, b) => {
        if (b.startLine !== a.startLine) return b.startLine - a.startLine;
        return b.endLine - a.endLine;
    });

    for (const op of sortedOps) {
        if (op.kind === 'insert_after') {
            const insertIdx = Math.max(0, Math.min(lines.length, op.startLine));
            const newLines = op.input.length > 0 ? op.input.split('\n') : [''];
            lines.splice(insertIdx, 0, ...newLines);
        } else if (op.kind === 'replace') {
            const startIdx = Math.max(0, op.startLine - 1);
            const deleteCount = Math.max(0, Math.min(lines.length - startIdx, op.endLine - op.startLine + 1));
            if (op.input === '') {
                lines.splice(startIdx, deleteCount);
            } else {
                const replacementLines = op.input.split('\n');
                lines.splice(startIdx, deleteCount, ...replacementLines);
            }
        }
    }

    return lines.join('\n');
}

/**
 * Appends a new `FileMessage` snapshot to `interactionData.fileHistories[targetIndex]`.
 * - If `targetIndex` is provided, writes directly to `fileHistories[String(targetIndex)]` (creating it if it doesn't exist).
 * - If `targetIndex` is omitted, allocates the next sequential index ("1", "2", "3", ...).
 */
export function upsertFileInHistories(
    interactionData: InteractionData,
    path: string,
    content: string,
    targetIndex?: string | number | null,
    timestamp = Date.now(),
): { updatedData: InteractionData; fileIndex: string; fileMessage: FileMessage } {
    const currentHistories = { ...(interactionData.fileHistories || {}) };

    const resolvedIndex =
        targetIndex !== undefined && targetIndex !== null && String(targetIndex).trim() !== ''
            ? String(targetIndex).trim()
            : getNextFileIndexKey(interactionData);

    const prevList = currentHistories[resolvedIndex] ? [...currentHistories[resolvedIndex]] : [];
    const lastActivePath = prevList.length > 0 ? prevList[prevList.length - 1].path : '';
    const resolvedPath =
        path.trim() !== ''
            ? path.trim()
            : lastActivePath !== ''
              ? lastActivePath
              : `untitled_${resolvedIndex}.txt`;

    const newMsg: FileMessage = {
        path: resolvedPath,
        content,
        firstCreatedTimestamp: timestamp,
        lastUpdatedTimestamp: timestamp,
    };

    prevList.push(newMsg);
    currentHistories[resolvedIndex] = prevList;

    const updatedData: InteractionData = {
        ...interactionData,
        fileHistories: currentHistories,
        lastUpdatedTimestamp: timestamp,
    };

    return {
        updatedData,
        fileIndex: resolvedIndex,
        fileMessage: newMsg,
    };
}

/**
 * Applies all `⟮Index:Command⟯⦃input⦄` blocks from an AI response across `interactionData.fileHistories`.
 * If an operation targets a `fileIndex` that does not exist yet (or was deleted), a new file is created at that index.
 */
export function applyAllDifferenceCommandsToHistories(
    interactionData: InteractionData,
    rawResponseText: string,
    timestamp = Date.now(),
): {
    updatedData: InteractionData;
    modifiedFiles: { fileIndex: string; path: string; content: string; isNew: boolean }[];
} {
    const operations = extractDifferenceOperations(rawResponseText);
    if (operations.length === 0) {
        return { updatedData: interactionData, modifiedFiles: [] };
    }

    const opsByIndex = new Map<string, ParsedDifferenceOperation[]>();
    for (const op of operations) {
        let group = opsByIndex.get(op.fileIndex);
        if (!group) {
            group = [];
            opsByIndex.set(op.fileIndex, group);
        }
        group.push(op);
    }

    let workingData = interactionData;
    const modifiedFiles: { fileIndex: string; path: string; content: string; isNew: boolean }[] = [];
    let seqTime = timestamp;

    for (const [fileIndex, fileOps] of opsByIndex.entries()) {
        const existingMsg = getLatestFileMessage(workingData, fileIndex);
        const isExistingActive = Boolean(existingMsg && existingMsg.path && existingMsg.path.trim() !== '');
        const baseContent = isExistingActive ? existingMsg!.content : '';
        const updatedContent = applyDiffOperationsToFile(baseContent, fileOps);

        const explicitPathOp = [...fileOps].reverse().find(op => op.newPath && op.newPath.trim() !== '');
        const targetPath = explicitPathOp?.newPath
            || (isExistingActive ? existingMsg!.path : `untitled_${fileIndex}.txt`);

        const upserted = upsertFileInHistories(
            workingData,
            targetPath,
            updatedContent,
            fileIndex,
            seqTime++,
        );
        workingData = upserted.updatedData;
        modifiedFiles.push({
            fileIndex: upserted.fileIndex,
            path: upserted.fileMessage.path,
            content: updatedContent,
            isNew: !isExistingActive,
        });
    }

    return { updatedData: workingData, modifiedFiles };
}

/**
 * Marks a file at `interactionData.fileHistories[fileIndex]` as deleted by appending `{ path: '', content: '' }`.
 */
export function deleteFileInHistories(
    interactionData: InteractionData,
    fileIndex: string | number,
    timestamp = Date.now(),
): InteractionData {
    const key = String(fileIndex);
    const currentHistories = { ...(interactionData.fileHistories || {}) };
    const prevList = currentHistories[key];
    if (!prevList || prevList.length === 0) return interactionData;

    const latest = prevList[prevList.length - 1];
    if (latest.path === '') return interactionData;

    const deletedMsg: FileMessage = {
        path: '',
        content: '',
        firstCreatedTimestamp: timestamp,
        lastUpdatedTimestamp: timestamp,
    };

    currentHistories[key] = [...prevList, deletedMsg];

    return {
        ...interactionData,
        fileHistories: currentHistories,
        lastUpdatedTimestamp: timestamp,
    };
}

/**
 * Unified interception helper between `sendMessage` and `uploadOutputFile`:
 * 1. Registers all newly uploaded `File`s into `interactionData.fileHistories` under new sequential integer keys ("1", "2", ...).
 * 2. Emits all active files from `interactionData.fileHistories` as `File[]` ready for `uploadOutputFile`:
 *    - Text/code files have `⟦1⟧`..`⟦N⟧` line markers prepended to every line, and their emitted filename is prefixed
 *      with `[File #Index] ` so the AI knows the exact index key for `⟮Index:Command⟯` without needing duplicate prompt blocks.
 *    - Non-text/binary files are reconstructed into `File` objects without line markers.
 */
export async function registerAndEmitLineMarkedFiles(
    interactionData: InteractionData,
    incomingFiles?: File[],
): Promise<{
    updatedData: InteractionData;
    emittedFiles: File[];
    newlyRegisteredFileIndices: string[];
}> {
    let workingData = interactionData;
    const newlyRegisteredFileIndices: string[] = [];
    let sequenceNow = Date.now();

    if (incomingFiles && incomingFiles.length > 0) {
        for (const file of incomingFiles) {
            const mime = file.type || inferMimeTypeFromPath(file.name);
            const isText = isTextOrCodeMimeOrPath(mime, file.name);
            const filePath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
            const rawContent = isText ? await file.text() : await readFileAsDataUrl(file);

            const upserted = upsertFileInHistories(
                workingData,
                filePath,
                rawContent,
                undefined,
                sequenceNow++,
            );
            workingData = upserted.updatedData;
            newlyRegisteredFileIndices.push(upserted.fileIndex);
        }
    }

    const activeFiles = getActiveFiles(workingData);
    const emittedFiles: File[] = activeFiles.map(active => {
        const baseName = getFileBaseName(active.path);
        const mimeType = inferMimeTypeFromPath(baseName) || 'text/plain';
        const indexedFileName = `[File #${active.fileIndex}] ${ active.path }`;
        if (isTextFileEntry(active.path, active.content)) {
            const lineMarkedContent = formatFileContentWithLineMarkers(active.content);
            return new File([lineMarkedContent], indexedFileName, { type: mimeType });
        }
        return dataUrlToFile(active.content, baseName, mimeType);
    });

    return {
        updatedData: workingData,
        emittedFiles,
        newlyRegisteredFileIndices,
    };
}