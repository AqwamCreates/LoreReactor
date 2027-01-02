// src/frontend_src/utilities/fileHistoryLogic.ts

import { v4 as uuidv4 } from 'uuid';
import { PDFParse } from 'pdf-parse';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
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
    isDocumentFile,
    isImageFile,
    isTextOrCodeMimeOrPath,
} from './fileTypeHelper';
import {
    loadRawFileContent,
    saveRawFileMessage,
} from '../storages/serverStorage';

if (typeof window !== 'undefined') {
    PDFParse.setWorker(pdfWorkerUrl);
}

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

/**
 * In-memory cache of extracted plain text from binary documents (.pdf, .docx, .odt, .rtf),
 * keyed by payload fingerprint so UI skill extraction and AI prompt building never re-parse the same file.
 */
const extractedDocumentTextCache = new Map<string, string>();

function buildDocumentCacheKey(rawContent: string, path: string): string {
    const len = rawContent.length;
    const head = rawContent.slice(0, 64);
    const tail = rawContent.slice(Math.max(0, len - 64));
    return `${path.toLowerCase()}::${len}::${head}::${tail}`;
}

function rememberExtractedDocumentText(key: string, text: string): void {
    if (!text) return;
    if (extractedDocumentTextCache.size > 128) {
        extractedDocumentTextCache.clear();
    }
    extractedDocumentTextCache.set(key, text);
}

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

export function isBinaryDocumentEntry(path: string, mimeType?: string): boolean {
    const fileName = getFileBaseName(path);
    return isDocumentFile({ name: fileName, type: mimeType || '' });
}

export function isTextFileEntry(path: string, mimeType?: string): boolean {
    if (isBinaryDocumentEntry(path, mimeType)) return false;
    const fileName = getFileBaseName(path);
    const resolvedMime = mimeType || inferMimeTypeFromPath(fileName, '');
    return isTextOrCodeMimeOrPath(resolvedMime, fileName);
}

export function isImageFileEntry(path: string, mimeType?: string): boolean {
    const fileName = getFileBaseName(path);
    return isImageFile({ name: fileName, type: mimeType || '' });
}

export function isPromptReadableFileEntry(path: string, mimeType?: string): boolean {
    return isTextFileEntry(path, mimeType) || isBinaryDocumentEntry(path, mimeType);
}

const STRICT_BASE64_PAYLOAD_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;

export function detectBase64ImageMimeType(base64Data: string): string | null {
    const trimmed = base64Data.trimStart();
    if (trimmed.startsWith('/9j/')) return 'image/jpeg';
    if (trimmed.startsWith('iVBOR')) return 'image/png';
    if (trimmed.startsWith('UklGR')) return 'image/webp';
    if (trimmed.startsWith('R0lGOD')) return 'image/gif';
    if (trimmed.startsWith('Qk') && trimmed.slice(8, 12) === 'AAAA') return 'image/bmp';
    if (trimmed.startsWith('AAABAA')) return 'image/x-icon';
    if (trimmed.startsWith('SUkqAA') || trimmed.startsWith('TU0AKg')) return 'image/tiff';
    if (trimmed.startsWith('AAAA') && trimmed.slice(5, 11) === 'GZ0eXA') return 'image/avif';
    if (trimmed.startsWith('PHN2Zy') || trimmed.startsWith('PD94bW')) return 'image/svg+xml';
    return null;
}

export function isLikelyRawBase64Image(raw: string, fallbackName = ''): boolean {
    const compact = raw.replace(/[\r\n]/g, '');
    if (compact.length < 16 || compact.length % 4 !== 0 || !STRICT_BASE64_PAYLOAD_REGEX.test(compact)) {
        return false;
    }
    if (detectBase64ImageMimeType(compact) !== null) {
        return true;
    }
    return isImageFileEntry(fallbackName);
}

export function inferImageMimeType(base64Data: string): string {
    return detectBase64ImageMimeType(base64Data) ?? 'image/jpeg';
}

/** SVG files, plus XML files that might hold an SVG (such as the Canvas view's `.svg.xml`). */
export function isSvgCandidateEntry(path: string, mimeType?: string): boolean {
    return /\.(svg|xml)$/i.test(path) || mimeType === 'image/svg+xml';
}

const SVG_ROOT_REGEX = /^\uFEFF?(?:\s|<\?[^>]*>|<!--(?:(?!-->)[\s\S])*-->|<!DOCTYPE[^>]*>)*<svg[\s/>]/i;

/** Returns the SVG markup from plain text or a data URL, or null if the root element is not `<svg>`. */
export function decodeSvgSource(content: string): string | null {
    let text = content;
    if (content.startsWith('data:')) {
        const commaIdx = content.indexOf(',');
        if (commaIdx === -1) return null;
        const payload = content.slice(commaIdx + 1);
        try {
            text = content.slice(0, commaIdx).includes(';base64')
                ? new TextDecoder().decode(base64ToUint8Array(payload))
                : decodeURIComponent(payload);
        } catch {
            return null;
        }
    }
    return SVG_ROOT_REGEX.test(text) ? text : null;
}

const SVG_PNG_MIN_SIDE = 512;
const SVG_PNG_MAX_SIDE = 1024;

/** Renders SVG markup to a PNG data URL. Returns null outside a browser or if the markup is invalid. */
export async function rasterizeSvgToPng(svg: string): Promise<string | null> {
    if (typeof document === 'undefined' || typeof DOMParser === 'undefined') return null;
    try {
        const namespaced = /<svg\b[^>]*\sxmlns=/i.test(svg)
            ? svg
            : svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
        const root = new DOMParser().parseFromString(namespaced, 'image/svg+xml').documentElement;

        // Without an absolute width and height, browsers disagree on the image size, so use the viewBox.
        const viewBox = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
        for (const [name, fallback] of [['width', viewBox[2]], ['height', viewBox[3]]] as const) {
            const value = root.getAttribute(name);
            if ((!value || value.trim().endsWith('%')) && fallback > 0) root.setAttribute(name, String(fallback));
        }

        const image = new Image();
        image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(root))}`;
        await image.decode();

        const longestSide = Math.max(image.naturalWidth, image.naturalHeight);
        if (!longestSide) return null;
        const scale = Math.min(Math.max(longestSide, SVG_PNG_MIN_SIDE), SVG_PNG_MAX_SIDE) / longestSide;

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext('2d');
        if (!context) return null;
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/png');
    } catch (error) {
        console.warn('[fileHistoryLogic] Could not render SVG to PNG:', error);
        return null;
    }
}

export function toDecisionImageInput(dataOrUrl: string, mimeType?: string): DecisionImageInput | null {
    if (!dataOrUrl) return null;
    if (dataOrUrl.startsWith('data:') || dataOrUrl.startsWith('http://') || dataOrUrl.startsWith('https://')) {
        return { dataUrl: dataOrUrl, ...(mimeType ? { mimeType } : {}) };
    }
    if (!isLikelyRawBase64Image(dataOrUrl)) return null;
    const compactB64 = dataOrUrl.replace(/[\r\n\s]/g, '');
    const inferredMime = mimeType || inferImageMimeType(compactB64);
    return {
        dataUrl: `data:${inferredMime};base64,${compactB64}`,
        mimeType: inferredMime,
    };
}

export function parseAttachmentDataUrl(rawDataUrl: string, fallbackName = 'attachment'): ParsedAttachment | null {
    if (!rawDataUrl || typeof rawDataUrl !== 'string') return null;

    if (!rawDataUrl.startsWith('data:')) {
        const isHttpUrl = rawDataUrl.startsWith('http://') || rawDataUrl.startsWith('https://');
        const inferredMime = inferMimeTypeFromPath(fallbackName, 'application/octet-stream');

        if (isHttpUrl) {
            const isImage = isImageFileEntry(fallbackName, inferredMime);
            const isText = isTextFileEntry(fallbackName, inferredMime);
            return {
                filename: fallbackName,
                mimeType: inferredMime,
                base64Data: rawDataUrl,
                isImage,
                isText,
                byteSize: rawDataUrl.length,
            };
        }

        if (isLikelyRawBase64Image(rawDataUrl, fallbackName)) {
            const compactB64 = rawDataUrl.replace(/[\r\n\s]/g, '');
            const imageMime =
                detectBase64ImageMimeType(compactB64) ||
                (inferredMime.startsWith('image/') ? inferredMime : 'image/png');
            return {
                filename: fallbackName,
                mimeType: imageMime,
                base64Data: compactB64,
                isImage: true,
                isText: false,
                byteSize: Math.floor((compactB64.length * 3) / 4),
            };
        }

        return {
            filename: fallbackName,
            mimeType: inferredMime,
            base64Data: '',
            isImage: false,
            isText: isTextFileEntry(fallbackName, inferredMime),
            byteSize: new TextEncoder().encode(rawDataUrl).length,
        };
    }

    const commaIdx = rawDataUrl.indexOf(',');
    if (commaIdx === -1) return null;

    const header = rawDataUrl.slice(5, commaIdx);
    const payload = rawDataUrl.slice(commaIdx + 1);
    const parts = header.split(';');
    const headerMime = (parts[0] || '').trim().toLowerCase();
    const isBase64 = parts.includes('base64');
    const cleanPayload = isBase64 ? payload.replace(/[\r\n\s]/g, '') : payload;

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

    let mimeType = headerMime || inferMimeTypeFromPath(filename || fallbackName, 'application/octet-stream');
    if (mimeType === 'application/octet-stream') {
        const fromPath = inferMimeTypeFromPath(filename || fallbackName, 'application/octet-stream');
        if (fromPath !== 'application/octet-stream') {
            mimeType = fromPath;
        } else if (isBase64 && cleanPayload.startsWith('JVBERi0')) {
            mimeType = 'application/pdf';
        } else if (isBase64) {
            const detectedImg = detectBase64ImageMimeType(cleanPayload);
            if (detectedImg) mimeType = detectedImg;
        }
    }

    if (!filename) {
        const hasExt = /\.[A-Za-z0-9]{1,8}$/.test(fallbackName);
        filename = hasExt ? fallbackName : `${fallbackName}.${inferExtensionFromMimeType(mimeType)}`;
    }

    const isImage = mimeType.startsWith('image/');
    const isText = isTextFileEntry(filename, mimeType);
    const byteSize = isBase64 ? Math.floor((cleanPayload.length * 3) / 4) : payload.length;

    return {
        filename,
        mimeType,
        base64Data: cleanPayload,
        isImage,
        isText,
        byteSize,
    };
}

function readFileAsDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(reader.error || new Error('Failed to read file as data URL'));
        reader.readAsDataURL(file);
    });
}

export function base64ToUint8Array(base64: string): Uint8Array {
    try {
        const binaryString = atob(base64);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }
        return bytes;
    } catch (error) {
        console.debug('[fileHistoryLogic] Using the fallback in base64ToUint8Array() after an error:', error);
        return new Uint8Array(0);
    }
}

async function inflateRawBytes(
    compressed: Uint8Array,
    format: 'deflate-raw' | 'deflate' = 'deflate-raw',
): Promise<Uint8Array | null> {
    if (typeof DecompressionStream === 'undefined' || compressed.length === 0) return null;
    try {
        const ds = new DecompressionStream(format);
        const writer = ds.writable.getWriter();
        void writer.write(compressed as unknown as BufferSource).catch((error) => console.debug('[fileHistoryLogic] Failed to write compressed data:', error));
        void writer.close().catch((error) => console.debug('[fileHistoryLogic] Failed to close the decompression writer:', error));
        const response = new Response(ds.readable);
        const ab = await response.arrayBuffer();
        return new Uint8Array(ab);
    } catch (error) {
        console.debug('[fileHistoryLogic] Using the fallback in inflateRawBytes() after an error:', error);
        return null;
    }
}

function parseXmlTextFromWordDocument(xml: string): string {
    const withBreaks = xml
        .replace(/<\/w:p>/gi, '\n')
        .replace(/<w:br[^>]*\/?>/gi, '\n')
        .replace(/<w:tab[^>]*\/?>/gi, '\t')
        .replace(/<\/text:p>/gi, '\n');

    const matches = withBreaks.match(
        /<(?:w:t|text:p|text:span)(?:\s[^>]*)?>([\s\S]*?)<\/(?:w:t|text:p|text:span)>|\n|\t/gi,
    );
    if (!matches) {
        return withBreaks.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    }

    let out = '';
    for (const token of matches) {
        if (token === '\n' || token === '\t') {
            out += token;
            continue;
        }
        const inner = token.replace(/^<[^>]+>|<\/[^>]+>$/g, '');
        out += inner
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&apos;/g, "'");
    }
    return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

async function extractTextFromZipDocumentBytes(bytes: Uint8Array): Promise<string> {
    if (bytes.length < 30 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return '';
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const decoder = new TextDecoder('utf-8', { fatal: false });

    let eocdOffset = -1;
    const minEocdSearch = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minEocdSearch; i--) {
        if (view.getUint32(i, true) === 0x06054b50) {
            eocdOffset = i;
            break;
        }
    }

    if (eocdOffset !== -1) {
        const cdEntries = view.getUint16(eocdOffset + 10, true);
        const cdOffset = view.getUint32(eocdOffset + 16, true);
        let ptr = cdOffset;

        for (let idx = 0; idx < cdEntries && ptr + 46 <= bytes.length; idx++) {
            if (view.getUint32(ptr, true) !== 0x02014b50) break;
            const compressionMethod = view.getUint16(ptr + 10, true);
            const compressedSize = view.getUint32(ptr + 20, true);
            const fileNameLen = view.getUint16(ptr + 28, true);
            const extraLen = view.getUint16(ptr + 30, true);
            const commentLen = view.getUint16(ptr + 32, true);
            const localHeaderOffset = view.getUint32(ptr + 42, true);

            const nameBytes = bytes.subarray(ptr + 46, ptr + 46 + fileNameLen);
            const entryName = decoder.decode(nameBytes);
            ptr += 46 + fileNameLen + extraLen + commentLen;

            if (entryName === 'word/document.xml' || entryName === 'content.xml') {
                if (localHeaderOffset + 30 > bytes.length) break;
                const localNameLen = view.getUint16(localHeaderOffset + 26, true);
                const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
                const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
                const dataEnd = Math.min(bytes.length, dataStart + compressedSize);
                const slice = bytes.subarray(dataStart, dataEnd);

                let xmlBytes: Uint8Array | null = null;
                if (compressionMethod === 0) xmlBytes = slice;
                else if (compressionMethod === 8) xmlBytes = await inflateRawBytes(slice, 'deflate-raw');

                if (xmlBytes && xmlBytes.length > 0) {
                    const parsed = parseXmlTextFromWordDocument(decoder.decode(xmlBytes));
                    if (parsed) return parsed;
                }
            }
        }
    }
    return '';
}

/**
 * Extracts text from a PDF byte buffer using `pdf-parse` v2 (`PDFParse`).
 * Passes a sliced copy so the worker transfer never detaches the caller's buffer.
 */
async function extractTextFromPdfBytes(bytes: Uint8Array): Promise<string> {
    if (bytes.length === 0) return '';
    const parser = new PDFParse({ data: bytes.slice() });
    try {
        const result = await parser.getText();
        return (result?.text ?? '').trim();
    } catch (err) {
        console.warn('[fileHistoryLogic] pdf-parse v2 text extraction failed:', err);
        return '';
    } finally {
        await parser.destroy().catch((error) => console.debug('[fileHistoryLogic] Failed to destroy PDF parser:', error));
    }
}

function stripRtfFormatting(rtf: string): string {
    return rtf
        .replace(/\\par\b/gi, '\n')
        .replace(/\\tab\b/gi, '\t')
        .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
        .replace(/\\[a-zA-Z]+-?\d*\s?/g, '')
        .replace(/[{}]/g, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

export async function extractReadableTextFromStoredDocument(
    rawStoredContent: string,
    path: string,
    mimeType?: string,
): Promise<string> {
    if (!rawStoredContent) return '';
    const lowerPath = (path || '').toLowerCase();
    const lowerMime = (mimeType || '').toLowerCase();

    if (isImageFileEntry(path, mimeType)) {
        return '';
    }

    if (!rawStoredContent.startsWith('data:')) {
        if (lowerPath.endsWith('.rtf') || lowerMime.includes('rtf') || rawStoredContent.startsWith('{\\rtf')) {
            return stripRtfFormatting(rawStoredContent);
        }
        return rawStoredContent;
    }

    const cacheKey = buildDocumentCacheKey(rawStoredContent, path || 'document');
    const cachedText = extractedDocumentTextCache.get(cacheKey);
    if (cachedText !== undefined) {
        return cachedText;
    }

    const parsed = parseAttachmentDataUrl(rawStoredContent, path || 'document');
    if (!parsed || !parsed.base64Data || parsed.isImage) return '';
    const bytes = base64ToUint8Array(parsed.base64Data);
    if (bytes.length === 0) return '';

    if (
        lowerPath.endsWith('.pdf') ||
        lowerMime === 'application/pdf' ||
        parsed.mimeType === 'application/pdf' ||
        parsed.base64Data.startsWith('JVBERi0')
    ) {
        const text = await extractTextFromPdfBytes(bytes);
        if (text) {
            rememberExtractedDocumentText(cacheKey, text);
            return text;
        }
        return '';
    }

    if (
        lowerPath.endsWith('.docx') ||
        lowerPath.endsWith('.odt') ||
        parsed.mimeType.includes('officedocument.wordprocessingml') ||
        parsed.mimeType.includes('opendocument.text')
    ) {
        const text = await extractTextFromZipDocumentBytes(bytes);
        if (text) {
            rememberExtractedDocumentText(cacheKey, text);
            return text;
        }
    }

    if (lowerPath.endsWith('.rtf') || parsed.mimeType.includes('rtf')) {
        const text = stripRtfFormatting(new TextDecoder('utf-8', { fatal: false }).decode(bytes));
        if (text) rememberExtractedDocumentText(cacheKey, text);
        return text;
    }

    const decodedUtf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const printable = decodedUtf8.match(/[A-Za-z0-9][A-Za-z0-9 ,.;:/@+#&()\-_'"\n]{8,}/g) || [];
    const fallback = printable.join('\n').trim();
    if (fallback) rememberExtractedDocumentText(cacheKey, fallback);
    return fallback;
}

export async function extractReadableTextFromDocumentFile(file: File): Promise<{
    storedPayload: string;
    readableText: string;
}> {
    const fileName = file.name || 'Resume.txt';
    const lowerName = fileName.toLowerCase();
    const mime = (file.type || inferMimeTypeFromPath(fileName, 'application/octet-stream')).toLowerCase();

    if (isImageFileEntry(fileName, mime)) {
        const dataUrl = await readFileAsDataUrl(file);
        return { storedPayload: dataUrl, readableText: '' };
    }

    if (!isBinaryDocumentEntry(fileName, mime) && isTextFileEntry(fileName, mime)) {
        const text = await file.text();
        return { storedPayload: text, readableText: text };
    }

    // Preserve binary documents (.pdf, .docx, .doc, .odt, .rtf, etc.) untouched as raw Data URLs
    const dataUrl = await readFileAsDataUrl(file);
    const cacheKey = buildDocumentCacheKey(dataUrl, getFileFullPath(file) || fileName);

    if (lowerName.endsWith('.rtf') || mime.includes('rtf')) {
        const raw = await file.text();
        const cleaned = stripRtfFormatting(raw);
        const readableText = cleaned || raw;
        rememberExtractedDocumentText(cacheKey, readableText);
        return { storedPayload: dataUrl, readableText };
    }

    const bytes = new Uint8Array(await file.arrayBuffer());

    if (lowerName.endsWith('.pdf') || mime === 'application/pdf') {
        const extracted = (await extractTextFromPdfBytes(bytes)).trim();
        if (extracted) rememberExtractedDocumentText(cacheKey, extracted);
        return {
            storedPayload: dataUrl,
            readableText: extracted,
        };
    }

    if (
        lowerName.endsWith('.docx') ||
        lowerName.endsWith('.odt') ||
        mime.includes('officedocument.wordprocessingml') ||
        mime.includes('opendocument.text')
    ) {
        const extracted = (await extractTextFromZipDocumentBytes(bytes)).trim();
        if (extracted) rememberExtractedDocumentText(cacheKey, extracted);
        return {
            storedPayload: dataUrl,
            readableText: extracted || `[Uploaded Document: ${fileName} (${Math.round(file.size / 1024)} KB)]`,
        };
    }

    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const printable = (decoded.match(/[A-Za-z0-9][A-Za-z0-9 ,.;:/@+#&()\-_'"\n]{8,}/g) || []).join('\n').trim();
    if (printable) rememberExtractedDocumentText(cacheKey, printable);
    const fallbackText = printable || `[Uploaded Document: ${fileName} (${Math.round(file.size / 1024)} KB)]`;
    return { storedPayload: dataUrl, readableText: fallbackText };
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
        const inferredMime = inferMimeTypeFromPath(fileName, 'application/octet-stream');
        const mimeType =
            latest.mimeType && latest.mimeType !== 'application/octet-stream'
                ? latest.mimeType
                : inferredMime;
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
        const isSvgCandidate = isSvgCandidateEntry(activeFile.path, activeFile.mimeType);
        if (!isSvgCandidate && !isImageFileEntry(activeFile.path, activeFile.mimeType)) continue;
        let content = await readFileContentSafe(activeFile);
        if (!content) continue;
        const svgSource = isSvgCandidate ? decodeSvgSource(content) : null;
        if (svgSource) {
            content = await rasterizeSvgToPng(svgSource);
            if (!content) continue;
        } else if (!isImageFileEntry(activeFile.path, activeFile.mimeType)) {
            continue;
        }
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
 * Checks whether `interactionData.fileHistories` has at least one active text, code, or document file.
 */
export function hasActiveTextOrCodeFile(
    interactionData: InteractionData | null | undefined,
): boolean {
    const active = getActiveFiles(interactionData);
    return active.some(f => isPromptReadableFileEntry(f.path, f.mimeType));
}

/**
 * Lazily loads and formats all active text/code/document files in `interactionData.fileHistories`
 * with `[File #Index] path` headers and `⟦1⟧..⟦N⟧` line markers for prompt injection.
 */
export async function buildActiveTextFilesPromptLines(
    interactionData: InteractionData | null | undefined,
): Promise<string[]> {
    const active = getActiveFiles(interactionData);
    const blocks: string[] = [];
    for (const entry of active) {
        // `.svg` counts as an image, not text, so its source has to be added here explicitly.
        const isSvgImage =
            isImageFileEntry(entry.path, entry.mimeType) && isSvgCandidateEntry(entry.path, entry.mimeType);
        if (!isSvgImage && !isPromptReadableFileEntry(entry.path, entry.mimeType)) continue;
        const rawContent = (await readFileContentSafe(entry)) ?? '';
        if (isSvgImage) {
            const svgSource = decodeSvgSource(rawContent);
            if (svgSource) {
                // Read-only: applyAllDifferenceCommandsToHistories rejects edits to image files.
                blocks.push(`[File #${entry.fileIndex}] ${entry.path} (Read-Only SVG Source)\n${formatFileContentWithLineMarkers(svgSource)}`);
            }
            continue;
        }
        const isBinaryDoc = isBinaryDocumentEntry(entry.path, entry.mimeType);
        const readableContent = isBinaryDoc
            ? await extractReadableTextFromStoredDocument(rawContent, entry.path, entry.mimeType)
            : rawContent;
        const lineMarked = formatFileContentWithLineMarkers(readableContent);
        const headerSuffix = isBinaryDoc ? ' (Read-Only Document — Extracted Text)' : '';
        blocks.push(`[File #${entry.fileIndex}] ${entry.path}${headerSuffix}\n${lineMarked}`);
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
    const inferredMime = inferMimeTypeFromPath(fileName, 'application/octet-stream');

    let mimeType = inferredMime;
    let byteSize = content.length;

    if (content.startsWith('data:')) {
        const parsed = parseAttachmentDataUrl(content, resolvedPath);
        if (parsed) {
            mimeType =
                parsed.mimeType && parsed.mimeType !== 'application/octet-stream'
                    ? parsed.mimeType
                    : inferredMime;
            byteSize = parsed.byteSize;
        }
    } else if (isLikelyRawBase64Image(content, fileName)) {
        const compactB64 = content.replace(/[\r\n\s]/g, '');
        mimeType =
            detectBase64ImageMimeType(compactB64) ||
            (inferredMime.startsWith('image/') ? inferredMime : 'image/png');
        byteSize = Math.floor((compactB64.length * 3) / 4);
    } else {
        byteSize = new TextEncoder().encode(content).length;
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

        const explicitPathOp = [...activeOps].reverse().find(op => op.newPath && op.newPath.trim() !== '');
        const targetPath =
            explicitPathOp?.newPath?.trim() ||
            (isExistingActive ? existingMsg!.path : `untitled_${fileIndex}.txt`);

        // Protect read-only binary documents (.pdf, .docx, etc.) and images from accidental in-place line corruption
        const isExistingReadOnlyBinary =
            isExistingActive &&
            (isBinaryDocumentEntry(existingMsg!.path, existingMsg!.mimeType) ||
                isImageFileEntry(existingMsg!.path, existingMsg!.mimeType));
        if (
            isExistingReadOnlyBinary &&
            !hasOnlyRenameOps &&
            (isBinaryDocumentEntry(targetPath) || isImageFileEntry(targetPath))
        ) {
            continue;
        }

        const needsExistingContent =
            isExistingActive && !activeOps.some(op => op.kind === 'overwrite');
        const baseContent = needsExistingContent
            ? (await readFileContentSafe(existingMsg!)) ?? ''
            : '';
        const updatedContent = applyDiffOperationsToFile(baseContent, activeOps);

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
        const mime = file.type || inferMimeTypeFromPath(filePath, 'application/octet-stream');
        const isText =
            !isBinaryDocumentEntry(filePath, mime) &&
            !isImageFileEntry(filePath, mime) &&
            isTextOrCodeMimeOrPath(mime, filePath);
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