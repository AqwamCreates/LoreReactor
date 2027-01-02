// src/frontend_src/components/FileDropArea.tsx

import type React from 'react';
import { useState, useRef, useEffect, useCallback } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { convertFileSrc } from '@tauri-apps/api/core';
import {
    type AcceptedFileCategory,
    filterFilesByAcceptedTypes,
    inferMimeTypeFromFileName,
} from '../utilities/fileTypeHelper';

export type { AcceptedFileCategory };

export type FileWithPath = File & {
    customPath?: string;
    path?: string;
    webkitRelativePath?: string;
};

// Stores recent full OS paths from Tauri's native drag-drop event
let recentNativeDropPaths: string[] = [];

function normalizeFileUriOrPath(raw: string): string | null {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) return null;

    if (trimmed.startsWith('file://')) {
        try {
            let decoded = decodeURIComponent(trimmed.replace(/^file:\/\/(localhost)?/i, ''));
            if (/^\/[A-Za-z]:[\\/]/.test(decoded)) {
                decoded = decoded.slice(1);
            }
            return decoded;
        } catch (error) {
            console.debug('[FileDropArea] Using the fallback in normalizeFileUriOrPath() after an error:', error);
            return null;
        }
    }

    if (/^[A-Za-z]:[\\/]/.test(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('\\\\')) {
        return trimmed;
    }

    return null;
}

function extractFullPathsFromDataTransfer(dataTransfer: DataTransfer): string[] {
    const collected: string[] = [];

    // 1. VS Code / Cursor 'codefiles' DataTransfer payload (JSON array of full OS paths)
    try {
        const codeFilesRaw = dataTransfer.getData('codefiles');
        if (codeFilesRaw) {
            const parsed = JSON.parse(codeFilesRaw);
            if (Array.isArray(parsed)) {
                for (const item of parsed) {
                    if (typeof item === 'string' && item.trim()) {
                        collected.push(item.trim());
                    }
                }
            }
        }
    } catch (error) {
        // Ignore
        console.debug('[FileDropArea] Could not parse dragged codefiles data:', error);
    }

    // 2. URI list / plain text fallbacks
    for (const mime of ['application/vnd.code.uri-list', 'text/uri-list', 'text/plain', 'DownloadURL']) {
        try {
            const rawData = dataTransfer.getData(mime);
            if (!rawData) continue;
            for (const line of rawData.split(/\r?\n/)) {
                const normalized = normalizeFileUriOrPath(line);
                if (normalized && !collected.includes(normalized)) {
                    collected.push(normalized);
                }
            }
        } catch (error) {
            // Ignore
            console.debug(`[FileDropArea] Could not read dragged ${mime} data:`, error);
        }
    }

    return collected;
}

function attachFullPathToFile(file: File, resolvedPath: string): FileWithPath {
    const f = file as FileWithPath;
    const cleanPath = resolvedPath.trim() || file.name;
    try {
        Object.defineProperty(f, 'customPath', {
            value: cleanPath,
            writable: true,
            configurable: true,
        });
        Object.defineProperty(f, 'path', {
            value: cleanPath,
            writable: true,
            configurable: true,
        });
    } catch {
        f.customPath = cleanPath;
        f.path = cleanPath;
    }
    return f;
}

function matchFullPathForFile(
    file: File,
    index: number,
    candidatePaths: string[],
    fallbackPath?: string,
): string {
    const f = file as FileWithPath;
    if (typeof f.customPath === 'string' && f.customPath.trim()) return f.customPath.trim();
    if (typeof f.path === 'string' && f.path.trim()) return f.path.trim();

    const lowerName = file.name.toLowerCase();
    const byNameMatch = candidatePaths.find((p) => {
        const base = p.split(/[\\/]/).pop()?.toLowerCase();
        return base === lowerName;
    });
    if (byNameMatch) return byNameMatch;

    if (candidatePaths[index]) return candidatePaths[index];

    if (typeof f.webkitRelativePath === 'string' && f.webkitRelativePath.trim()) {
        return f.webkitRelativePath.trim();
    }

    if (fallbackPath && fallbackPath.trim()) {
        return fallbackPath.trim();
    }

    return file.name;
}

/**
 * Converts a native OS file path from Tauri's `onDragDropEvent` into a browser `File` object
 * with `.customPath` and `.path` set to the exact full OS path.
 */
async function createFileFromTauriNativePath(fullOsPath: string): Promise<FileWithPath | null> {
    const fileName = fullOsPath.split(/[\\/]/).pop() || fullOsPath;
    // '' rather than a default type, so unknown files aren't mislabelled and the
    // fallbacks below can apply.
    const mimeType = inferMimeTypeFromFileName(fileName, '');

    // Strategy 1: Tauri asset protocol via convertFileSrc
    try {
        const assetUrl = convertFileSrc(fullOsPath);
        const res = await fetch(assetUrl);
        if (res.ok) {
            const blob = await res.blob();
            const file = new File([blob], fileName, {
                type: mimeType || blob.type || 'application/octet-stream',
                lastModified: Date.now(),
            });
            return attachFullPathToFile(file, fullOsPath);
        }
    } catch (error) {
        // Fall through to Strategy 2
        console.debug('[FileDropArea] Asset URL fetch failed, trying the next strategy:', error);
    }

    // Strategy 2: Tauri fs plugin invoke (plugin:fs|read_file) if registered
    try {
        const internals = window.__TAURI_INTERNALS__;
        if (internals && typeof internals.invoke === 'function') {
            const rawBytes = await internals.invoke<number[] | Uint8Array<ArrayBuffer>>('plugin:fs|read_file', {
                path: fullOsPath,
            });
            if (rawBytes) {
                const uint8 = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes);
                const file = new File([uint8], fileName, {
                    type: mimeType || 'application/octet-stream',
                    lastModified: Date.now(),
                });
                return attachFullPathToFile(file, fullOsPath);
            }
        }
    } catch (error) {
        // Fall through
        console.debug('[FileDropArea] Tauri file read failed, trying the next strategy:', error);
    }

    return null;
}

async function readAllDirectoryEntries(dirReader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
    const entries: FileSystemEntry[] = [];
    while (true) {
        const batch = await new Promise<FileSystemEntry[]>((resolve) => {
            dirReader.readEntries(
                (results) => resolve(results || []),
                () => resolve([]),
            );
        });
        if (!batch.length) break;
        entries.push(...batch);
    }
    return entries;
}

async function traverseFileSystemEntry(
    entry: FileSystemEntry | null | undefined,
    parentPath = '',
    candidatePaths: string[] = [],
): Promise<FileWithPath[]> {
    if (!entry) return [];
    const entryFullPath =
        typeof entry.fullPath === 'string' && entry.fullPath.trim()
            ? entry.fullPath.replace(/^\/+/, '')
            : parentPath
              ? `${parentPath}/${entry.name}`
              : entry.name;

    if (entry.isFile) {
        const file: File | null = await new Promise((resolve) => {
            (entry as FileSystemFileEntry).file(
                (f: File) => resolve(f),
                () => resolve(null),
            );
        });
        if (!file) return [];
        const matched = matchFullPathForFile(file, -1, candidatePaths, entryFullPath);
        return [attachFullPathToFile(file, matched)];
    }

    if (entry.isDirectory && typeof (entry as FileSystemDirectoryEntry).createReader === 'function') {
        const reader = (entry as FileSystemDirectoryEntry).createReader();
        const children = await readAllDirectoryEntries(reader);
        const nested = await Promise.all(
            children.map((child) => traverseFileSystemEntry(child, entryFullPath, candidatePaths)),
        );
        return nested.flat();
    }

    return [];
}

interface DropSnapshot {
    rawFiles: File[];
    dtPaths: string[];
    entries: FileSystemEntry[];
}

/**
 * Must be called synchronously inside the drop handler: the browser empties the
 * DataTransfer (files, items and getData) as soon as the handler yields.
 */
function snapshotDataTransfer(dataTransfer: DataTransfer): DropSnapshot {
    const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
    return {
        rawFiles: Array.from(dataTransfer.files || []),
        dtPaths: extractFullPathsFromDataTransfer(dataTransfer),
        entries: items
            .filter((item) => item.kind === 'file' && typeof item.webkitGetAsEntry === 'function')
            .map((item) => item.webkitGetAsEntry())
            .filter((entry): entry is FileSystemEntry => Boolean(entry)),
    };
}

async function extractDroppedFilesWithFullPaths({
    rawFiles,
    dtPaths,
    entries,
}: DropSnapshot): Promise<FileWithPath[]> {
    const candidatePaths = [...dtPaths, ...recentNativeDropPaths];

    if (entries.length > 0) {
        const hasDirectory = entries.some((e) => e.isDirectory);
        if (hasDirectory) {
            const traversed = await Promise.all(
                entries.map((entry) => traverseFileSystemEntry(entry, '', candidatePaths)),
            );
            const flattened = traversed.flat();
            if (flattened.length > 0) {
                return flattened;
            }
        } else {
            return rawFiles.map((file, idx) => {
                const entry = entries[idx];
                const entryPath =
                    entry && typeof entry.fullPath === 'string' && entry.fullPath.trim()
                        ? entry.fullPath.replace(/^\/+/, '')
                        : undefined;
                const resolved = matchFullPathForFile(file, idx, candidatePaths, entryPath);
                return attachFullPathToFile(file, resolved);
            });
        }
    }

    return rawFiles.map((file, idx) => {
        const resolved = matchFullPathForFile(file, idx, candidatePaths);
        return attachFullPathToFile(file, resolved);
    });
}

function isPositionInsideElement(
    pos: { x: number; y: number } | undefined,
    el: HTMLElement | null,
): boolean {
    if (!pos || !el) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;

    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    // Check both CSS logical coordinates and physical pixel coordinates (scaled by DPR)
    const logicalMatch =
        pos.x >= rect.left &&
        pos.x <= rect.right &&
        pos.y >= rect.top &&
        pos.y <= rect.bottom;
    if (logicalMatch) return true;

    const scaledX = pos.x / dpr;
    const scaledY = pos.y / dpr;
    return (
        scaledX >= rect.left &&
        scaledX <= rect.right &&
        scaledY >= rect.top &&
        scaledY <= rect.bottom
    );
}

interface FileDropAreaProps {
    onDropFiles: (files: File[]) => void;
    acceptedTypes?: AcceptedFileCategory[];
    disabled?: boolean;
    children: React.ReactNode;
    overlayTitle?: string;
    overlaySubtitle?: string;
    className?: string;
    style?: React.CSSProperties;
}

export function FileDropArea({
    onDropFiles,
    acceptedTypes,
    disabled = false,
    children,
    overlayTitle = 'Drop Files to Assign',
    overlaySubtitle = 'Drop your files here',
    className,
    style,
}: FileDropAreaProps) {
    const [isDragging, setIsDragging] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);
    const [dimensions, setDimensions] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
    const htmlDropHandledAtRef = useRef<number>(0);

    const onDropFilesRef = useRef(onDropFiles);
    onDropFilesRef.current = onDropFiles;
    const acceptedTypesRef = useRef(acceptedTypes);
    acceptedTypesRef.current = acceptedTypes;
    const disabledRef = useRef(disabled);
    disabledRef.current = disabled;

    const refreshRectDimensions = useCallback(() => {
        if (containerRef.current) {
            const rect = containerRef.current.getBoundingClientRect();
            setDimensions({ width: rect.width, height: rect.height });
        }
    }, []);

    // Tauri v2 Native Drag-and-Drop Listener (when dragDropEnabled is true in tauri.conf.json)
    useEffect(() => {
        const isTauri =
            typeof window !== 'undefined' &&
            Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__);
        if (!isTauri) return;

        let unlisten: (() => void) | undefined;
        let cancelled = false;

        try {
            getCurrentWindow()
                .onDragDropEvent(async (event) => {
                    if (cancelled || disabledRef.current) return;
                    const payload = event.payload as {
                        type?: 'enter' | 'over' | 'drop' | 'leave' | 'cancel';
                        paths?: string[];
                        position?: { x: number; y: number };
                    };

                    if (Array.isArray(payload?.paths) && payload.paths.length > 0) {
                        recentNativeDropPaths = payload.paths;
                    }

                    const eventType = payload?.type;
                    if (eventType === 'enter' || eventType === 'over') {
                        const inside = isPositionInsideElement(payload.position, containerRef.current);
                        if (inside) {
                            refreshRectDimensions();
                        }
                        setIsDragging(inside);
                    } else if (eventType === 'leave' || eventType === 'cancel') {
                        setIsDragging(false);
                    } else if (eventType === 'drop') {
                        const inside = isPositionInsideElement(payload.position, containerRef.current);
                        setIsDragging(false);
                        if (!inside) return;

                        const paths = payload.paths || [];
                        if (paths.length === 0) return;

                        // Wait a micro-tick in case HTML5 onDrop also fires
                        await new Promise((r) => setTimeout(r, 30));
                        if (Date.now() - htmlDropHandledAtRef.current < 250) {
                            return;
                        }

                        const loadedFiles = (
                            await Promise.all(paths.map((p) => createFileFromTauriNativePath(p)))
                        ).filter((f): f is FileWithPath => f !== null);

                        if (loadedFiles.length > 0) {
                            const filtered = filterFilesByAcceptedTypes(
                                loadedFiles,
                                acceptedTypesRef.current,
                            );
                            if (filtered.length > 0) {
                                onDropFilesRef.current(filtered);
                            }
                        }
                    }
                })
                .then((fn) => {
                    if (cancelled) fn();
                    else unlisten = fn;
                })
                .catch((error) => console.debug('[FileDropArea] Could not register the Tauri drag-and-drop listener:', error));
        } catch (error) {
            // Standalone browser fallback
            console.debug('[FileDropArea] Tauri drag-and-drop unavailable (browser mode):', error);
        }

        return () => {
            cancelled = true;
            unlisten?.();
        };
    }, [refreshRectDimensions]);

    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;

        const updateDimensions = (w: number, h: number) => {
            setDimensions({ width: w, height: h });
        };

        const rect = el.getBoundingClientRect();
        updateDimensions(rect.width, rect.height);

        const ro = new ResizeObserver((entries) => {
            for (const entry of entries) {
                const { width, height } = entry.contentRect;
                updateDimensions(width, height);
            }
        });

        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    // Helper to check if the drag item is an actual OS file
    const isOsFileDrag = (e: React.DragEvent) => {
        // Older browsers expose a DOMStringList (contains) rather than an array (includes).
        const types: (ArrayLike<string> & {
            includes?: (value: string) => boolean;
            contains?: (value: string) => boolean;
        }) | undefined = e.dataTransfer?.types;
        if (!types) return false;
        if (typeof types.includes === 'function') return types.includes('Files');
        if (typeof types.contains === 'function') return types.contains('Files');
        return Array.from(types).includes('Files');
    };

    const handleDragOver = (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (disabled || !isOsFileDrag(e)) return;

        if (!isDragging) {
            refreshRectDimensions();
            setIsDragging(true);
        }
        if (e.dataTransfer) {
            e.dataTransfer.dropEffect = 'copy';
        }
    };

    const handleDragLeave = (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (disabled) return;
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setIsDragging(false);
    };

    const handleDrop = async (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(false);
        htmlDropHandledAtRef.current = Date.now();

        if (disabled || !isOsFileDrag(e)) return;

        // Read the DataTransfer before any await, or it will be empty.
        const snapshot = snapshotDataTransfer(e.dataTransfer);

        // Wait 15ms so Tauri's onDragDropEvent (if active alongside HTML5 drop) can populate recentNativeDropPaths
        await new Promise((r) => setTimeout(r, 15));

        const rawFiles = await extractDroppedFilesWithFullPaths(snapshot);
        recentNativeDropPaths = [];
        if (rawFiles.length === 0) return;

        const files = filterFilesByAcceptedTypes(rawFiles, acceptedTypes);

        if (files.length > 0) {
            onDropFiles(files);
        }
    };

    // Calculate dynamic scaling based on current container dimensions
    const width = dimensions.width || 300;
    const height = dimensions.height || 300;
    const minDim = Math.min(width, height);

    // Scale from 0.35 (for small <=90px slots) up to 1.0 (for >=350px full containers)
    const scale = Math.min(1, Math.max(0.35, minDim / 350));

    const iconFontSize = `${Math.max(1.2, 4 * scale)}rem`;
    const titleFontSize = `${Math.max(0.65, 1.4 * scale)}rem`;
    const subtitleFontSize = `${Math.max(0.55, 0.9 * scale)}rem`;
    const gap = `${Math.max(4, Math.round(16 * scale))}px`;
    const padding = `${Math.max(4, Math.round(16 * scale))}px`;
    const borderWidth = `${Math.max(1.5, Math.round(3 * scale * 10) / 10)}px`;
    const borderRadius = `${Math.max(4, Math.round(12 * scale))}px`;
    const showSubtitle = Boolean(overlaySubtitle) && height >= 120 && width >= 90;

    return (
        <div
            ref={containerRef}
            className={className}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            style={{
                position: 'relative',
                width: '100%',
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                minWidth: 0,
                minHeight: 0,
                flex: 1,
                overflow: 'hidden',
                boxSizing: 'border-box',
                ...style,
            }}
        >
            {isDragging && !disabled && (
                <div
                    style={{
                        position: 'absolute',
                        inset: 0,
                        backgroundColor: 'rgba(0, 0, 0, 0.75)',
                        backdropFilter: 'blur(4px)',
                        WebkitBackdropFilter: 'blur(4px)',
                        zIndex: 9999,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexDirection: 'column',
                        gap,
                        padding,
                        border: `${borderWidth} dashed var(--accent)`,
                        borderRadius,
                        pointerEvents: 'none',
                        boxSizing: 'border-box',
                        overflow: 'hidden',
                    }}
                >
                    <div style={{ fontSize: iconFontSize, lineHeight: 1, userSelect: 'none' }}>📥</div>
                    {overlayTitle && (
                        <h2
                            style={{
                                margin: 0,
                                color: '#fff',
                                fontSize: titleFontSize,
                                lineHeight: 1.2,
                                textAlign: 'center',
                                maxWidth: '100%',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                padding: '0 4px',
                                boxSizing: 'border-box',
                            }}
                        >
                            {overlayTitle}
                        </h2>
                    )}
                    {showSubtitle && (
                        <p
                            style={{
                                margin: 0,
                                fontSize: subtitleFontSize,
                                color: 'rgba(255,255,255,0.7)',
                                textAlign: 'center',
                                lineHeight: 1.2,
                                maxWidth: '100%',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                padding: '0 4px',
                                boxSizing: 'border-box',
                            }}
                        >
                            {overlaySubtitle}
                        </p>
                    )}
                </div>
            )}
            {children}
        </div>
    );
}