// src/frontend_src/utilities/fileHistoryLogic.ts

import { v4 as uuidv4 } from 'uuid';
import type { FileMessage, InteractionData } from '../types';
import type { DecisionImageInput } from '../services/DecisionModelEngine';
import {
    segmentMarkerStartString,
    segmentMarkerEndString,
    differenceCommandStartString,
    differenceCommandEndString,
    differenceInputStartString,
    differenceInputEndString,
} from '../dictionaries/stringList';
import {
    inferMimeTypeFromPath,
    inferExtensionFromMimeType,
    isTextOrCodeMimeOrPath,
} from './fileTypeHelper';
import {
    loadRawFileContent,
    saveRawFileMessage,
} from '../storages/serverStorage';

export interface ActiveFileEntry {
    id: string;        // FileMessage UUID (key for /user_data/files/<id>.json)
    fileIndex: string; // "1", "2", "3", ... (direct key in interactionData.fileHistories)
    path: string;
    byteSize: number;
    mimeType: string;
    content?: string;
    firstCreatedTimestamp: number;
    lastUpdatedTimestamp: number;
}

export interface ParsedAttachment {
    filename: string;
    mimeType: string;
    base64Data: string;
    isImage: boolean;
    isText: boolean;
    byteSize: number;
}

export interface ParsedDifferenceOperation {
    rawMatch: string;
    fileIndex: string; // "1", "2", "3", ...
    newPath?: string;  // Optional path when creating/renaming via ⟮Index:path:*⟯ or ⟮Index:"⟯⦃new/path⦄
    command: string;
    input: string;
    kind: 'replace' | 'insert_after' | 'overwrite' | 'rename' | 'delete_file';
    startLine: number;
    endLine: number;
}

/**
 * In-memory write-through cache keyed by `FileMessage.id`.
 * Prevents async race conditions where `loadRawFileContent(id)` is called
 * immediately after `upsertFileInHistories` before `saveRawFileMessage` finishes writing to disk.
 */
const inMemoryFileContentCache = new Map<string, string>();

export function cacheFileContentInMemory(id: string, content: string): void {
    if (!id) return;
    inMemoryFileContentCache.set(id, content);
}

export async function readFileContentSafe(
    idOrEntry: string | { id: string; content?: string } | null | undefined,
): Promise<string | null> {
    if (!idOrEntry) return null;
    const id = typeof idOrEntry === 'string' ? idOrEntry : idOrEntry.id;
    const inlineContent = typeof idOrEntry === 'object' ? idOrEntry.content : undefined;

    if (typeof inlineContent === 'string') {
        inMemoryFileContentCache.set(id, inlineContent);
        return inlineContent;
    }

    if (inMemoryFileContentCache.has(id)) {
        return inMemoryFileContentCache.get(id)!;
    }

    const loaded = await loadRawFileContent(id);
    if (typeof loaded === 'string') {
        inMemoryFileContentCache.set(id, loaded);
    }
    return loaded;
}

function escapeRegExp(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function getFileBaseName(filePath: string): string {
    const trimmed = filePath.trim().replace(/\\/g, '/');
    const parts = trimmed.split('/').filter(Boolean);
    return parts.length > 0 ? parts[parts.length - 1] : trimmed || 'untitled.txt';
}

export function getFileFullPath(file: File): string {
    const f = file as File & {
        customPath?: string;
        path?: string;
        webkitRelativePath?: string;
    };
    return (
        (typeof f.customPath === 'string' && f.customPath.trim()) ||
        (typeof f.path === 'string' && f.path.trim()) ||
        (typeof f.webkitRelativePath === 'string' && f.webkitRelativePath.trim()) ||
        file.name
    );
}

export function isTextFileEntry(path: string, mimeType?: string): boolean {
    const fileName = getFileBaseName(path);
    const resolvedMime = mimeType || inferMimeTypeFromPath(fileName);
    return isTextOrCodeMimeOrPath(resolvedMime, fileName);
}

export function inferImageMimeType(base64Data: string): string {
    if (base64Data.startsWith('/9j/')) return 'image/jpeg';
    if (base64Data.startsWith('iVBOR')) return 'image/png';
    if (base64Data.startsWith('UklGR')) return 'image/webp';
    if (base64Data.startsWith('R0lGOD')) return 'image/gif';
    return 'image/jpeg';
}

export function toDecisionImageInput(dataOrUrl: string, mimeType?: string): DecisionImageInput | null {
    if (!dataOrUrl) return null;
    if (dataOrUrl.startsWith('data:') || dataOrUrl.startsWith('http://') || dataOrUrl.startsWith('https://')) {
        return { dataUrl: dataOrUrl, ...(mimeType ? { mimeType } : {}) };
    }
    const inferredMime = mimeType || inferImageMimeType(dataOrUrl);
    return {
        dataUrl: `data:${inferredMime};base64,${dataOrUrl}`,
        mimeType: inferredMime,
    };
}

export function parseAttachmentDataUrl(rawDataUrl: string, fallbackName = 'attachment'): ParsedAttachment | null {
    if (!rawDataUrl || typeof rawDataUrl !== 'string') return null;

    if (!rawDataUrl.startsWith('data:')) {
        const isImage = !rawDataUrl.startsWith('http');
        const mimeType = isImage ? inferImageMimeType(rawDataUrl) : inferMimeTypeFromPath(fallbackName);
        const isText = isTextOrCodeMimeOrPath(mimeType, fallbackName);
        const byteSize = isImage ? Math.floor((rawDataUrl.length * 3) / 4) : rawDataUrl.length;
        return {
            filename: fallbackName,
            mimeType,
            base64Data: rawDataUrl,
            isImage,
            isText,
            byteSize,
        };
    }

    const commaIdx = rawDataUrl.indexOf(',');
    if (commaIdx === -1) return null;

    const header = rawDataUrl.slice(5, commaIdx);
    const payload = rawDataUrl.slice(commaIdx + 1);
    const parts = header.split(';');
    const mimeType = (parts[0] || 'application/octet-stream').toLowerCase();

    let filename = '';
    for (const part of parts.slice(1)) {
        if (part.startsWith('name=')) {
            const rawName = part.slice(5);
            try {
                filename = decodeURIComponent(rawName);
            } catch {
                filename = rawName;
            }
            break;
        }
    }

    if (!filename) {
        filename = `${fallbackName}.${inferExtensionFromMimeType(mimeType)}`;
    }

    const isBase64 = parts.includes('base64');
    const isImage = mimeType.startsWith('image/');
    const isText = isTextOrCodeMimeOrPath(mimeType, filename);
    const byteSize = isBase64 ? Math.floor((payload.length * 3) / 4) : payload.length;

    return {
        filename,
        mimeType,
        base64Data: payload,
        isImage,
        isText,
        byteSize,
    };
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
 * Zero sorting—iterates keys directly using metadata only.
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

        const fileName = getFileBaseName(latest.path);
        const mimeType = latest.mimeType || inferMimeTypeFromPath(fileName) || 'text/plain';
        const byteSize = latest.byteSize ?? 0;

        active.push({
            id: latest.id,
            fileIndex,
            path: latest.path,
            byteSize,
            mimeType,
            ...(latest.content !== undefined ? { content: latest.content } : {}),
            firstCreatedTimestamp: latest.firstCreatedTimestamp,
            lastUpdatedTimestamp: latest.lastUpdatedTimestamp,
        });
    }

    return active;
}

/**
 * Lazily loads and appends active workspace image files from `interactionData.fileHistories`
 * into a DecisionModel `images` array, deduplicating via `seenImagePayloads`.
 */
export async function appendActiveImageInputs(
    data: InteractionData | null | undefined,
    seenImagePayloads: Set<string>,
    images: DecisionImageInput[],
): Promise<void> {
    if (!data) return;
    for (const activeFile of getActiveFiles(data)) {
        if (isTextFileEntry(activeFile.path, activeFile.mimeType)) continue;
        const content = await readFileContentSafe(activeFile);
        if (!content) continue;
        const parsed = parseAttachmentDataUrl(content, activeFile.path || `file_${activeFile.fileIndex}`);
        if (!parsed || !parsed.isImage || !parsed.base64Data) continue;
        if (seenImagePayloads.has(parsed.base64Data)) continue;
        seenImagePayloads.add(parsed.base64Data);
        const sourceUrlOrB64 = content.startsWith('data:') ? content : parsed.base64Data;
        const input = toDecisionImageInput(sourceUrlOrB64, parsed.mimeType);
        if (input) images.push(input);
    }
}

/**
 * Checks whether `interactionData.fileHistories` has at least one active text/code file.
 */
export function hasActiveTextOrCodeFile(
    interactionData: InteractionData | null | undefined,
): boolean {
    const active = getActiveFiles(interactionData);
    return active.some(f => isTextFileEntry(f.path, f.mimeType));
}

/**
 * Lazily loads and formats all active text/code files in `interactionData.fileHistories`
 * with `[File #Index] path` headers and `⟦1⟧..⟦N⟧` line markers for prompt injection.
 */
export async function buildActiveTextFilesPromptLines(
    interactionData: InteractionData | null | undefined,
): Promise<string[]> {
    const active = getActiveFiles(interactionData);
    const blocks: string[] = [];
    for (const entry of active) {
        if (!isTextFileEntry(entry.path, entry.mimeType)) continue;
        const content = (await readFileContentSafe(entry)) ?? '';
        const lineMarked = formatFileContentWithLineMarkers(content);
        blocks.push(`[File #${entry.fileIndex}] ${entry.path}\n${lineMarked}`);
    }
    return blocks;
}

/**
 * Deep-clones a `fileHistories` dictionary so mutations never leak across references.
 */
export function cloneFileHistories(
    fileHistories: Record<string, FileMessage[]> | undefined,
): Record<string, FileMessage[]> {
    if (!fileHistories) return {};
    const cloned: Record<string, FileMessage[]> = {};
    for (const [fileIndex, history] of Object.entries(fileHistories)) {
        if (!Array.isArray(history)) continue;
        cloned[fileIndex] = history.map(fm => ({ ...fm }));
    }
    return cloned;
}

/**
 * Slices `fileHistories` up to `cutoffTimestamp` (inclusive when `inclusive = true`, exclusive when `inclusive = false`).
 * Optionally overrides `firstCreatedTimestamp` / `lastUpdatedTimestamp` on the kept entries (used when cloning a chat).
 */
export function sliceFileHistoriesUpToTimestamp(
    fileHistories: Record<string, FileMessage[]> | undefined,
    cutoffTimestamp: number,
    options?: { inclusive?: boolean; timestampOverride?: number },
): Record<string, FileMessage[]> {
    if (!fileHistories) return {};
    const inclusive = options?.inclusive ?? true;
    const timestampOverride = options?.timestampOverride;
    const sliced: Record<string, FileMessage[]> = {};

    for (const [fileIndex, history] of Object.entries(fileHistories)) {
        if (!Array.isArray(history)) continue;
        const kept = history
            .filter(entry => {
                const ts = entry?.firstCreatedTimestamp ?? entry?.lastUpdatedTimestamp ?? 0;
                return inclusive ? ts <= cutoffTimestamp : ts < cutoffTimestamp;
            })
            .map(entry =>
                timestampOverride !== undefined
                    ? {
                          ...entry,
                          firstCreatedTimestamp: timestampOverride,
                          lastUpdatedTimestamp: timestampOverride,
                      }
                    : { ...entry }
            );
        if (kept.length > 0) {
            sliced[fileIndex] = kept;
        }
    }

    return sliced;
}

function readFileAsDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(reader.error || new Error('Failed to read file as data URL'));
        reader.readAsDataURL(file);
    });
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
 * - `⟮Index:"⟯⦃new/path/to/file.ts⦄` (or `⟮Index:new/path/to/file.ts:"⟯⦃⦄`) -> rename file `Index` path using `"` operator
 * - `⟮Index:-⟯⦃⦄` (or `⟮Index:~⟯⦃⦄`) -> delete file `Index`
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

    // 1. Rename operator `"` (e.g. ⟮Index:"⟯⦃new/path.ts⦄ or ⟮Index:"new/path.ts"⟯⦃⦄ or ⟮Index:new/path.ts:"⟯⦃⦄)
    if (
        actionCmd === '"' ||
        (actionCmd.startsWith('"') && actionCmd.length > 1)
    ) {
        const inlineQuotedPath =
            actionCmd === '"'
                ? ''
                : actionCmd.replace(/^"+|"+$/g, '').trim();
        const resolvedRenamePath = (
            normalizedInput.trim().replace(/^"+|"+$/g, '').trim() ||
            newPath ||
            inlineQuotedPath
        ).trim();

        if (!resolvedRenamePath) return null;

        return {
            rawMatch,
            fileIndex,
            newPath: resolvedRenamePath,
            command: '"',
            input: resolvedRenamePath,
            kind: 'rename',
            startLine: 0,
            endLine: 0,
        };
    }

    // 2. Delete entire file operator `-` (or `~` / `-*`)
    if (actionCmd === '-' || actionCmd === '~' || actionCmd === '-*') {
        return {
            rawMatch,
            fileIndex,
            command: actionCmd,
            input: '',
            kind: 'delete_file',
            startLine: 0,
            endLine: 0,
        };
    }

    // 3. Overwrite / Create file operator `*`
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

    // 4. Insert after line N (`+N`)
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

    // 5. Replace / Delete line range (`N` or `N-M`)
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
 * Applies a list of line/content operations targeting a single file in bottom-to-top line order.
 */
export function applyDiffOperationsToFile(
    currentContent: string,
    fileOps: ParsedDifferenceOperation[],
): string {
    const contentOps = fileOps.filter(
        op => op.kind === 'overwrite' || op.kind === 'insert_after' || op.kind === 'replace',
    );
    if (contentOps.length === 0) return currentContent;

    const overwriteOps = contentOps.filter(op => op.kind === 'overwrite');
    if (overwriteOps.length > 0) {
        return overwriteOps[overwriteOps.length - 1].input;
    }

    let lines = (currentContent ?? '').replace(/\r\n/g, '\n').split('\n');
    if (lines.length === 1 && lines[0] === '' && currentContent === '') {
        lines = [];
    }

    const sortedOps = [...contentOps].sort((a, b) => {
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
 * Appends a new `FileMessage` metadata snapshot to `interactionData.fileHistories[targetIndex]`
 * and persists the decoupled `content` to `/user_data/files/<id>.json`.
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

    const fileName = getFileBaseName(resolvedPath);
    const inferredMime = inferMimeTypeFromPath(fileName);
    const isText = isTextOrCodeMimeOrPath(inferredMime, fileName) && !content.startsWith('data:');

    let mimeType = inferredMime;
    let byteSize = content.length;

    if (content.startsWith('data:')) {
        const parsed = parseAttachmentDataUrl(content, resolvedPath);
        if (parsed) {
            mimeType = parsed.mimeType;
            byteSize = parsed.byteSize;
        }
    } else if (!isText) {
        byteSize = new TextEncoder().encode(content).length;
    } else {
        byteSize = new TextEncoder().encode(content).length;
        mimeType = inferredMime || 'text/plain';
    }

    const newId = uuidv4();
    cacheFileContentInMemory(newId, content);

    const newMsg: FileMessage = {
        id: newId,
        path: resolvedPath,
        byteSize,
        mimeType,
        content,
        firstCreatedTimestamp: timestamp,
        lastUpdatedTimestamp: timestamp,
    };

    void saveRawFileMessage(newMsg, content);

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
 * Mutates `interactionData.fileHistories` in-place (for in-turn tool executions that share the same `interactionData` reference)
 * and returns the assigned `fileIndex`.
 */
export function recordFileInInteractionData(
    interactionData: InteractionData,
    path: string,
    content: string,
    targetIndex?: string | number | null,
    timestamp = Date.now(),
): string {
    const { updatedData, fileIndex } = upsertFileInHistories(
        interactionData,
        path,
        content,
        targetIndex,
        timestamp,
    );
    interactionData.fileHistories = updatedData.fileHistories;
    return fileIndex;
}

/**
 * Applies all `⟮Index:Command⟯⦃input⦄` blocks from an AI response across `interactionData.fileHistories`.
 * Lazily fetches existing file content via `readFileContentSafe` only for files being modified.
 * Supports:
 * - Line edits (`replace`, `insert_after`)
 * - Full file create/overwrite (`overwrite`)
 * - File path rename (`rename` via `"`)
 * - File deletion (`delete_file` via `-`)
 */
export async function applyAllDifferenceCommandsToHistories(
    interactionData: InteractionData,
    rawResponseText: string,
    timestamp = Date.now(),
): Promise<{
    updatedData: InteractionData;
    modifiedFiles: { fileIndex: string; path: string; content: string; isNew: boolean; isDeleted?: boolean }[];
}> {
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
    const modifiedFiles: { fileIndex: string; path: string; content: string; isNew: boolean; isDeleted?: boolean }[] = [];
    let seqTime = timestamp;

    for (const [fileIndex, fileOps] of opsByIndex.entries()) {
        const existingMsg = getLatestFileMessage(workingData, fileIndex);
        const isExistingActive = Boolean(existingMsg && existingMsg.path && existingMsg.path.trim() !== '');

        // Check if the final operation for this fileIndex is a file deletion (`-`)
        const lastOp = fileOps[fileOps.length - 1];
        if (lastOp.kind === 'delete_file') {
            if (isExistingActive) {
                workingData = deleteFileInHistories(workingData, fileIndex, seqTime++);
                modifiedFiles.push({
                    fileIndex,
                    path: '',
                    content: '',
                    isNew: false,
                    isDeleted: true,
                });
            }
            continue;
        }

        // Filter out any intermediate delete_file ops if the file was recreated/edited afterwards in the same turn
        const activeOps = fileOps.filter(op => op.kind !== 'delete_file');
        if (activeOps.length === 0) continue;

        const hasOnlyRenameOps = activeOps.every(op => op.kind === 'rename');
        if (hasOnlyRenameOps && !isExistingActive) {
            const renameTarget = activeOps[activeOps.length - 1].newPath?.trim();
            if (!renameTarget) continue;
        }

        const needsExistingContent =
            isExistingActive && !activeOps.some(op => op.kind === 'overwrite');
        const baseContent = needsExistingContent
            ? (await readFileContentSafe(existingMsg!)) ?? ''
            : '';
        const updatedContent = applyDiffOperationsToFile(baseContent, activeOps);

        const explicitPathOp = [...activeOps].reverse().find(op => op.newPath && op.newPath.trim() !== '');
        const targetPath =
            explicitPathOp?.newPath?.trim() ||
            (isExistingActive ? existingMsg!.path : `untitled_${fileIndex}.txt`);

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
 * Marks a file at `interactionData.fileHistories[fileIndex]` as deleted by appending `{ path: '' }`.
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

    const newId = uuidv4();
    cacheFileContentInMemory(newId, '');

    const deletedMsg: FileMessage = {
        id: newId,
        path: '',
        byteSize: 0,
        mimeType: 'application/octet-stream',
        content: '',
        firstCreatedTimestamp: timestamp,
        lastUpdatedTimestamp: timestamp,
    };

    void saveRawFileMessage(deletedMsg, '');

    currentHistories[key] = [...prevList, deletedMsg];

    return {
        ...interactionData,
        fileHistories: currentHistories,
        lastUpdatedTimestamp: timestamp,
    };
}

/**
 * Registers newly uploaded `File`s into `interactionData.fileHistories` under sequential integer keys ("1", "2", ...).
 */
export async function registerFilesInHistories(
    interactionData: InteractionData,
    incomingFiles?: File[],
): Promise<InteractionData> {
    if (!incomingFiles || incomingFiles.length === 0) {
        return interactionData;
    }

    let workingData = interactionData;
    let sequenceNow = Date.now();

    for (const file of incomingFiles) {
        const filePath = getFileFullPath(file);
        const mime = file.type || inferMimeTypeFromPath(filePath);
        const isText = isTextOrCodeMimeOrPath(mime, filePath);
        const rawContent = isText ? await file.text() : await readFileAsDataUrl(file);

        const upserted = upsertFileInHistories(
            workingData,
            filePath,
            rawContent,
            undefined,
            sequenceNow++,
        );
        workingData = upserted.updatedData;
    }

    return workingData;
}